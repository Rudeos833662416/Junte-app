import { ScreenContainer } from "@/components/screen-container";
import { SecureMediaViewer } from "@/components/secure-media-viewer";
import { ChatMediaViewer } from "@/components/chat-media-viewer";
import { OfficialVideo } from "@/components/official-video";
import { useAuth } from "@/hooks/use-auth";
import { useColors } from "@/hooks/use-colors";
import {
  type OfficialAuthor,
  type OfficialPost,
  type CommentRow,
  formatDate,
} from "@/lib/events-shared";
import { publishOfficialPost } from "@/lib/events-admin";
import { isValidUuid, resolveParentCommentId } from "@/lib/comment-replies";
import { normalizeVenueUrl, normalizeWhatsAppUrl } from "@/lib/venue-contacts";
import { reportError } from "@/lib/report";
import { supabase } from "@/lib/supabase";
import { Image as ExpoImage } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import MapView, { Marker } from "react-native-maps";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  ScrollView,
  Modal,
  Pressable,
  Share,
  Text,
  TextInput,
  View,
  LayoutAnimation,
  Platform,
  UIManager,
  KeyboardAvoidingView,
  Keyboard,
  Linking,
  type ViewToken,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const EDIT_WINDOW_MS = 10 * 60 * 1000;
const CARD_W = 268;
const CARD_GAP = 12;

function canEditComment(createdAt: string) {
  return Date.now() - new Date(createdAt).getTime() < EDIT_WINDOW_MS;
}

function VenueContactButton({
  label,
  icon,
  color,
  onPress,
}: {
  label: string;
  icon: "facebook" | "instagram" | "tiktok" | "whatsapp" | "web";
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Abrir ${label}`}
      style={({ pressed }) => ({
        minWidth: 44,
        minHeight: 44,
        paddingHorizontal: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: `${color}55`,
        backgroundColor: `${color}14`,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 7,
        opacity: pressed ? 0.72 : 1,
      })}
    >
      {icon === "tiktok" ? (
        <MaterialIcons name="tiktok" size={19} color={color} />
      ) : (
        <MaterialCommunityIcons name={icon} size={19} color={color} />
      )}
      <Text style={{ color, fontWeight: "800", fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

type FeaturedVenue = {
  id: number;
  name: string;
  address: string | null;
  description: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  admin_rank: number | null;
  admin_photo_url: string | null;
  website_url: string | null;
  facebook_url: string | null;
  instagram_url: string | null;
  tiktok_url: string | null;
  whatsapp_number: string | null;
  category?: string;
  opening_hours?: string | null;
  venue_status?: "open" | "closed" | "unknown";
  rating?: number | null;
  active_promotion?: string | null;
};

export function EventsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { keyboardHeight, isKeyboardVisible } = useKeyboardInset();
  const { user } = useAuth({ autoFetch: true });
  const { postId: requestedPostId, venueId: requestedVenueId } = useLocalSearchParams<{ postId?: string; venueId?: string }>();
  const postId = typeof requestedPostId === "string" ? requestedPostId : undefined;
  const venueId = typeof requestedVenueId === "string" ? requestedVenueId : undefined;
  const [posts, setPosts] = useState<OfficialPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [commentFor, setCommentFor] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [comment, setComment] = useState("");
  const [replyTo, setReplyTo] = useState<CommentRow | null>(null);
  const [editingComment, setEditingComment] = useState<CommentRow | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [fullVideo, setFullVideo] = useState<string | null>(null);
  const [fullImage, setFullImage] = useState<string | null>(null);
  const [fullVenueImage, setFullVenueImage] = useState<string | null>(null);
  const [venueProfile, setVenueProfile] = useState<FeaturedVenue | null>(null);
  const [visiblePostIds, setVisiblePostIds] = useState<Set<string>>(new Set());
  const [screenFocused, setScreenFocused] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");
  const deletedPostIdsRef = useRef(new Set<string>());
  const [featuredVenues, setFeaturedVenues] = useState<FeaturedVenue[]>([]);
  const venueCarouselRef = useRef<ScrollView>(null);
  const venueCarouselIndex = useRef(0);
  const venueCarouselPaused = useRef(false);
  const commentsListRef = useRef<FlatList<CommentRow>>(null);
  const postsListRef = useRef<FlatList<OfficialPost>>(null);
  const commentsRef = useRef<CommentRow[]>([]);
  const optimisticCommentIdsRef = useRef(new Map<string, string>());
  const mediaTapAtRef = useRef<number | null>(null);
  const pendingPostDeltasRef = useRef(new Map<string, { likes: number; comments: number }>());
  const postDeltaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commentRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  commentsRef.current = comments;


  useFocusEffect(
    useCallback(() => {
      setScreenFocused(true);
      return () => {
        setScreenFocused(false);
        setFullVideo(null);
        setFullImage(null);
        setFullVenueImage(null);
        setVenueProfile(null);
      };
    }, []),
  );

  const loadComments = useCallback(
    async (postId: string, opts?: { silent?: boolean }) => {
      const silent = Boolean(opts?.silent);
      if (!silent) setCommentsLoading(true);
      try {
        const rpc = await supabase.rpc("get_official_post_comments_for_viewer", { p_post_id: postId });
        let data: unknown = null;
        let error: { message: string } | null = null;
        if (!rpc.error && rpc.data) {
          data = Array.isArray(rpc.data)
            ? rpc.data
            : (rpc.data as { comments?: unknown }).comments ?? rpc.data;
        } else {
          const direct = await supabase
            .from("official_post_comments")
            .select("id, body, created_at, user_id, parent_comment_id, edited_at")
            .eq("post_id", postId)
            .order("created_at", { ascending: true });
          data = direct.data;
          error = direct.error;
        }
        if (error) throw error;
        const rows = (data ?? []) as {
          id: string;
          body: string;
          created_at: string;
          user_id: string;
          parent_comment_id: string | null;
          edited_at?: string | null;
        }[];
        const ids = [...new Set(rows.map((row) => row.user_id))];
        const { data: profiles } = ids.length
          ? await supabase.from("profiles").select("id, name, avatar_url").in("id", ids)
          : { data: [] as { id: string; name: string | null; avatar_url: string | null }[] };
        const profileMap = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
        const commentIds = rows.map((row) => row.id);
        const reactionCountMap = new Map<string, number>();
        const reactedSet = new Set<string>();
        if (commentIds.length) {
          const { data: reactions } = await supabase
            .from("official_post_comment_reactions")
            .select("comment_id, user_id")
            .in("comment_id", commentIds)
            .eq("reaction", "heart");
          for (const r of (reactions ?? []) as { comment_id: string; user_id: string }[]) {
            reactionCountMap.set(r.comment_id, (reactionCountMap.get(r.comment_id) ?? 0) + 1);
            if (user && r.user_id === user.id) reactedSet.add(r.comment_id);
          }
        }
        setComments(
          rows.map((row) => ({
            ...row,
            name: profileMap.get(row.user_id)?.name?.trim() || "Usuario",
            avatar_url: profileMap.get(row.user_id)?.avatar_url ?? null,
            reactionCount: reactionCountMap.get(row.id) ?? 0,
            reacted: reactedSet.has(row.id),
          })),
        );
      } catch (err) {
        reportError(err, { screen: "events", action: "loadComments" });
        if (!silent) setComments([]);
      } finally {
        if (!silent) setCommentsLoading(false);
      }
    },
    [user],
  );

  const loadData = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!user) return;
      const silent = Boolean(opts?.silent);
      if (!silent) setLoading(true);
      if (!silent) setLoadError(null);
      const cacheKey = `junta2:events-feed:v1:${user.id}`;
      const cachedPromise = AsyncStorage.getItem(cacheKey);
      try {
        const [postsResult, adminResult] = await Promise.all([
          supabase
            .from("official_posts")
            .select(
              "id, media_url, media_type, caption, created_at, created_by, media_width, media_height, likes_count, comments_count",
            )
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .limit(50),
          supabase.from("profiles").select("is_admin").eq("id", user.id).maybeSingle(),
        ]);
        if (postsResult.error) throw postsResult.error;
        if (adminResult.error) throw adminResult.error;
        const postRows = postsResult.data;
        const adminRow = adminResult.data;
        const rawPosts = ((postRows ?? []) as unknown as (Omit<
          OfficialPost,
          "likeCount" | "commentCount" | "liked" | "authorName" | "authorAvatarUrl"
        > & { likes_count?: number | null; comments_count?: number | null })[]).filter(
          (post) => !deletedPostIdsRef.current.has(post.id),
        );
        const authorIds = [...new Set(rawPosts.map((post) => post.created_by))];
        let authorRows: OfficialAuthor[] = [];
        if (authorIds.length) {
          const authorResult = await supabase.rpc("get_official_post_authors", { p_post_ids: authorIds });
          if (!authorResult.error && authorResult.data) {
            authorRows = (authorResult.data ?? []) as OfficialAuthor[];
          }
          if (!authorRows.length) {
            const { data: profileRows } = await supabase
              .from("profiles")
              .select("id, name, avatar_url")
              .in("id", authorIds);
            authorRows = ((profileRows ?? []) as { id: string; name: string | null; avatar_url: string | null }[]).map(
              (row) => ({ id: row.id, name: row.name, username: null, avatar_url: row.avatar_url }),
            );
          }
        }
        const authorMap = new Map(authorRows.map((row) => [row.id, row]));
        const postIds = rawPosts.map((post) => post.id);
        let countsByPost = new Map<string, { likes: number; comments: number }>();
        if (postIds.length) {
          const countsResult = await supabase.rpc("get_official_post_counts", { p_post_ids: postIds });
          if (!countsResult.error) {
            countsByPost = new Map(
              ((countsResult.data ?? []) as { post_id: string; like_count: number; comment_count: number }[]).map(
                (row) => [row.post_id, { likes: Number(row.like_count ?? 0), comments: Number(row.comment_count ?? 0) }],
              ),
            );
          }
        }
        let likedSet = new Set<string>();
        if (postIds.length) {
          const { data: ownLikes } = await supabase
            .from("official_post_likes")
            .select("post_id")
            .in("post_id", postIds)
            .eq("user_id", user.id);
          likedSet = new Set(((ownLikes ?? []) as { post_id: string }[]).map((row) => row.post_id));
        }
        const nextPosts = rawPosts.map((post) => {
            const author = authorMap.get(post.created_by);
            const counts = countsByPost.get(post.id);
            return {
              ...post,
              likeCount: counts?.likes ?? Number(post.likes_count ?? 0),
              commentCount: counts?.comments ?? Number(post.comments_count ?? 0),
              liked: likedSet.has(post.id),
              authorName: author?.name?.trim() || author?.username?.trim() || "Usuario",
              authorAvatarUrl: author?.avatar_url ?? null,
            };
          });
        setPosts(nextPosts);
        setIsAdmin(Boolean(adminRow?.is_admin));
        const { data: venueRows, error: venuesError } = await supabase
          .from("venues")
          .select("id, name, address, description, city, website_url, facebook_url, instagram_url, tiktok_url, whatsapp_number, latitude, longitude, admin_rank, admin_photo_url, category, opening_hours, venue_status, rating, active_promotion")
          .neq("source", "device")
          .order("admin_rank", { ascending: true, nullsFirst: false })
          .order("id", { ascending: false })
          .limit(5);
        if (venuesError) throw venuesError;
        setFeaturedVenues((venueRows ?? []) as FeaturedVenue[]);
        if (venueId) {
          const { data: requestedVenue, error: requestedVenueError } = await supabase
            .from("venues")
            .select("id, name, address, description, city, website_url, facebook_url, instagram_url, tiktok_url, whatsapp_number, latitude, longitude, admin_rank, admin_photo_url, category, opening_hours, venue_status, rating, active_promotion")
            .neq("source", "device")
            .eq("id", Number(venueId))
            .maybeSingle();
          if (requestedVenueError) throw requestedVenueError;
          if (requestedVenue) setVenueProfile(requestedVenue as FeaturedVenue);
        }
        void AsyncStorage.setItem(cacheKey, JSON.stringify({ posts: nextPosts, featuredVenues: venueRows ?? [] })).catch(() => undefined);
      } catch (err) {
        reportError(err, { screen: "events", action: "loadData" });
        try {
          const raw = await cachedPromise;
          if (raw) {
            const cached = JSON.parse(raw) as { posts?: OfficialPost[]; featuredVenues?: FeaturedVenue[] };
            if (Array.isArray(cached.posts)) setPosts(cached.posts);
            if (Array.isArray(cached.featuredVenues)) setFeaturedVenues(cached.featuredVenues);
          }
        } catch { /* El snapshot corrupto no debe bloquear Eventos. */ }
        if (!silent) setLoadError("No se pudo actualizar Eventos. Conservamos el contenido anterior; inténtalo de nuevo.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [user, venueId],
  );

  const schedulePostCountDelta = useCallback((postId: string, kind: "likes" | "comments", delta: number) => {
    const current = pendingPostDeltasRef.current.get(postId) ?? { likes: 0, comments: 0 };
    pendingPostDeltasRef.current.set(postId, { ...current, [kind]: current[kind] + delta });
    if (postDeltaTimerRef.current) clearTimeout(postDeltaTimerRef.current);
    postDeltaTimerRef.current = setTimeout(() => {
      const deltas = new Map(pendingPostDeltasRef.current);
      pendingPostDeltasRef.current.clear();
      postDeltaTimerRef.current = null;
      setPosts((current) => current.map((post) => {
        const deltaForPost = deltas.get(post.id);
        if (!deltaForPost?.likes && !deltaForPost?.comments) return post;
        return {
          ...post,
          likeCount: Math.max(0, post.likeCount + deltaForPost.likes),
          commentCount: Math.max(0, post.commentCount + deltaForPost.comments),
        };
      }));
    }, 120);
  }, []);

  const scheduleCommentRefresh = useCallback((postId: string) => {
    if (commentFor !== postId) return;
    if (commentRefreshTimerRef.current) clearTimeout(commentRefreshTimerRef.current);
    commentRefreshTimerRef.current = setTimeout(() => {
      commentRefreshTimerRef.current = null;
      void loadComments(postId, { silent: true });
    }, 180);
  }, [commentFor, loadComments]);

  useEffect(() => () => {
    if (postDeltaTimerRef.current) clearTimeout(postDeltaTimerRef.current);
    if (commentRefreshTimerRef.current) clearTimeout(commentRefreshTimerRef.current);
    pendingPostDeltasRef.current.clear();
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!venueId || !featuredVenues.length) return;
    const requested = featuredVenues.find((venue) => String(venue.id) === venueId);
    if (requested) setVenueProfile(requested);
  }, [featuredVenues, venueId]);

  useEffect(() => {
    if (!postId || !posts.length) return;
    const index = posts.findIndex((post) => post.id === postId);
    if (index < 0) return;
    const timer = setTimeout(() => {
      postsListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.12 });
    }, 250);
    return () => clearTimeout(timer);
  }, [postId, posts]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`events-live-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "official_posts" }, (payload) => {
        const row = payload.new as {
          id?: string;
          likes_count?: number;
          comments_count?: number;
          deleted_at?: string | null;
        } | null;
        if (payload.eventType === "UPDATE" && row?.id) {
          if (row.deleted_at) {
            setPosts((current) => current.filter((p) => p.id !== row.id));
            return;
          }
          setPosts((current) =>
            current.map((p) =>
              p.id === row.id
                ? {
                    ...p,
                    likeCount: Number(row.likes_count ?? p.likeCount),
                    commentCount: Number(row.comments_count ?? p.commentCount),
                  }
                : p,
            ),
          );
          return;
        }
        void loadData({ silent: true });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "official_post_likes" }, (payload) => {
        const row = (payload.new ?? payload.old) as { post_id?: string; user_id?: string };
        if (!row.post_id || row.user_id === user?.id || payload.eventType === "UPDATE") return;
        schedulePostCountDelta(row.post_id, "likes", payload.eventType === "DELETE" ? -1 : 1);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "official_post_comments" }, (payload) => {
        const row = (payload.new ?? payload.old) as {
          id?: string;
          post_id?: string;
          user_id?: string;
          body?: string;
          created_at?: string;
          parent_comment_id?: string | null;
        };
        if (!row.post_id) return;
        if (payload.eventType === "INSERT" && row.id && row.user_id === user?.id) {
          const serverId = row.id;
          const optimistic = [...optimisticCommentIdsRef.current.entries()].find(([, mappedId]) => mappedId === serverId);
          const pendingTempId = optimistic?.[0] ?? commentsRef.current.find((item) =>
            item.id.startsWith("temp-") && item.user_id === row.user_id && item.body === row.body,
          )?.id;
          if (pendingTempId) {
            const tempId = pendingTempId;
            optimisticCommentIdsRef.current.set(tempId, serverId);
            setComments((current) =>
              current
                .map((item) => item.id === tempId ? { ...item, id: serverId, parent_comment_id: row.parent_comment_id ?? item.parent_comment_id } : item)
                .filter((item, index, all) => all.findIndex((candidate) => candidate.id === item.id) === index),
            );
          }
        }
        if (payload.eventType === "INSERT" && row.user_id !== user?.id) schedulePostCountDelta(row.post_id, "comments", 1);
        if (payload.eventType === "DELETE") schedulePostCountDelta(row.post_id, "comments", -1);
        scheduleCommentRefresh(row.post_id);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles" }, () => {
        void loadData({ silent: true });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "venues" }, () => {
        void loadData({ silent: true });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, loadData, loadComments, commentFor, scheduleCommentRefresh, schedulePostCountDelta]);

  const openVenueOnMap = (venue: { id?: number; name: string; latitude: number | null; longitude: number | null }) => {
    const params: Record<string, string> = {};
    if (venue.latitude != null && venue.longitude != null) {
      params.focusLat = String(venue.latitude);
      params.focusLng = String(venue.longitude);
      params.focusName = venue.name;
      if ("id" in venue && venue.id != null) params.focusVenueId = String(venue.id);
    }
    router.push({ pathname: "/(tabs)/map", params });
  };
  const openAuthorChat = (post: OfficialPost) => {
    if (!user || post.created_by === user.id) return;
    router.push({ pathname: "/chat/[id]", params: { id: post.created_by, name: post.authorName, ...(post.authorAvatarUrl ? { avatarUrl: post.authorAvatarUrl } : {}) } });
  };

  const toggleLike = async (post: OfficialPost) => {
    if (!user) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    const nextLiked = !post.liked;
    setPosts((current) =>
      current.map((item) =>
        item.id === post.id
          ? { ...item, liked: nextLiked, likeCount: Math.max(0, item.likeCount + (nextLiked ? 1 : -1)) }
          : item,
      ),
    );
    const result = nextLiked
      ? await supabase.from("official_post_likes").upsert({ post_id: post.id, user_id: user.id })
      : await supabase.from("official_post_likes").delete().eq("post_id", post.id).eq("user_id", user.id);
    if (result.error) {
      setPosts((current) =>
        current.map((item) => (item.id === post.id ? { ...item, liked: post.liked, likeCount: post.likeCount } : item)),
      );
    }
  };

  const handlePostImagePress = (post: OfficialPost) => {
    const now = Date.now();
    if (mediaTapAtRef.current !== null && now - mediaTapAtRef.current <= 280) {
      mediaTapAtRef.current = null;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      void toggleLike(post);
      return;
    }
    mediaTapAtRef.current = now;
    setFullImage(post.media_url);
  };

  const toggleCommentReaction = async (item: CommentRow) => {
    if (!user || !commentFor) return;
    if (!isValidUuid(item.id)) {
      Alert.alert("Espera un momento", "Este comentario todavía se está publicando.");
      return;
    }
    const next = !item.reacted;
    setComments((current) =>
      current.map((c) =>
        c.id === item.id
          ? { ...c, reacted: next, reactionCount: Math.max(0, c.reactionCount + (next ? 1 : -1)) }
          : c,
      ),
    );
    if (next) {
      const { error } = await supabase
        .from("official_post_comment_reactions")
        .upsert({ comment_id: item.id, user_id: user.id, reaction: "heart" });
      if (error) void loadComments(commentFor, { silent: true });
    } else {
      const { error } = await supabase
        .from("official_post_comment_reactions")
        .delete()
        .eq("comment_id", item.id)
        .eq("user_id", user.id)
        .eq("reaction", "heart");
      if (error) void loadComments(commentFor, { silent: true });
    }
  };

  const sharePost = async (post: OfficialPost) => {
    try {
      await Share.share({
        message: `${post.authorName}${post.caption ? `: ${post.caption}` : ""}\n${post.media_url}`,
        url: post.media_url,
      });
    } catch (err) {
      reportError(err, { action: "sharePost" });
    }
  };

  const softDelete = async (postId: string) => {
    if (!user || !isAdmin) return;
    Alert.alert("Eliminar publicación", "¿Seguro que quieres eliminarla?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Eliminar",
        style: "destructive",
        onPress: async () => {
          const { error } = await supabase.rpc("admin_soft_delete_official_post", { p_post_id: postId });
          if (error) {
            Alert.alert("No se pudo eliminar", error.message);
            return;
          }
          deletedPostIdsRef.current.add(postId);
          setPosts((current) => current.filter((post) => post.id !== postId));
        },
      },
    ]);
  };

  const sendComment = async () => {
    if (!user || !commentFor || !comment.trim()) return;
    const body = comment.trim();
    const parentResult = resolveParentCommentId(replyTo?.id, optimisticCommentIdsRef.current);
    if (!parentResult.ok) {
      Alert.alert("Espera un momento", "Espera a que se publique el comentario antes de responderle.");
      return;
    }
    setComment("");
    Keyboard.dismiss();

    if (editingComment) {
      if (!canEditComment(editingComment.created_at) && !isAdmin) {
        Alert.alert("Tiempo agotado", "Solo puedes editar durante 10 minutos.");
        setEditingComment(null);
        return;
      }
      const prevBody = editingComment.body;
      setComments((current) =>
        current.map((c) => (c.id === editingComment.id ? { ...c, body } : c)),
      );
      setEditingComment(null);
      const { error } = await supabase
        .from("official_post_comments")
        .update({ body, edited_at: new Date().toISOString() })
        .eq("id", editingComment.id);
      if (error) {
        setComments((current) =>
          current.map((c) => (c.id === editingComment.id ? { ...c, body: prevBody } : c)),
        );
        setComment(body);
        Alert.alert("No se pudo editar", "No se pudo editar el comentario. Inténtalo nuevamente.");
        return;
      }
      return;
    }

    const tempId = `temp-${Date.now()}`;
    const optimistic: CommentRow = {
      id: tempId,
      body,
      created_at: new Date().toISOString(),
      user_id: user.id,
      name: "Tú",
      avatar_url: null,
      parent_comment_id: parentResult.parentCommentId,
      reactionCount: 0,
      reacted: false,
    };
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setComments((current) => [...current, optimistic]);
    setPosts((current) =>
      current.map((post) =>
        post.id === commentFor ? { ...post, commentCount: post.commentCount + 1 } : post,
      ),
    );
    setReplyTo(null);
    requestAnimationFrame(() => {
      commentsListRef.current?.scrollToEnd({ animated: true });
    });

    const payload: { post_id: string; user_id: string; body: string; parent_comment_id?: string } = {
      post_id: commentFor,
      user_id: user.id,
      body,
    };
    if (parentResult.parentCommentId) payload.parent_comment_id = parentResult.parentCommentId;
    const { data: inserted, error } = await supabase
      .from("official_post_comments")
      .insert(payload)
      .select("id")
      .single();
    if (error) {
      setComments((current) => current.filter((c) => c.id !== tempId));
      setPosts((current) =>
        current.map((post) =>
          post.id === commentFor
            ? { ...post, commentCount: Math.max(0, post.commentCount - 1) }
            : post,
        ),
      );
      setComment(body);
      Alert.alert("No se pudo enviar", "No se pudo enviar el comentario. Inténtalo nuevamente.");
      return;
    }
    const serverId = (inserted as { id?: unknown } | null)?.id;
    if (isValidUuid(serverId)) {
      optimisticCommentIdsRef.current.set(tempId, serverId);
      setComments((current) =>
        current
          .map((item) => item.id === tempId ? { ...item, id: serverId } : item)
          .filter((item, index, all) => all.findIndex((candidate) => candidate.id === item.id) === index),
      );
    }
    scheduleCommentRefresh(commentFor);
  };

  const deleteComment = (item: CommentRow) => {
    if (!user || !commentFor) return;
    if (!isValidUuid(item.id)) {
      Alert.alert("Espera un momento", "Este comentario todavía se está publicando.");
      return;
    }
    const isOwner = item.user_id === user.id;
    if (!isOwner && !isAdmin) return;
    Alert.alert("Borrar comentario", "¿Eliminar este comentario?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Borrar",
        style: "destructive",
        onPress: async () => {
          setComments((current) => current.filter((c) => c.id !== item.id));
          const { error } = await supabase.from("official_post_comments").delete().eq("id", item.id);
          if (error) {
            Alert.alert("No se pudo borrar", "No se pudo borrar el comentario. Inténtalo nuevamente.");
            void loadComments(commentFor, { silent: true });
            return;
          }
          void loadData({ silent: true });
        },
      },
    ]);
  };

  const publishMedia = async () => {
    if (!user || !isAdmin) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      quality: 0.85,
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setPublishing(true);
    try {
      const isVideo = (asset.type ?? "").includes("video") || Boolean(asset.duration);
      await publishOfficialPost({
        userId: user.id,
        uri: asset.uri,
        mediaType: isVideo ? "video" : "image",
        caption: captionDraft,
        width: asset.width,
        height: asset.height,
      });
      setCaptionDraft("");
      void loadData({ silent: true });
      Alert.alert("Publicado", "La publicación oficial ya está en el feed.");
    } catch (err) {
      reportError(err, { action: "publishOfficialPost" });
      Alert.alert("Error", err instanceof Error ? err.message : "No se pudo publicar");
    } finally {
      setPublishing(false);
    }
  };

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    setVisiblePostIds(new Set(viewableItems.map((item) => String(item.item?.id ?? ""))));
  }).current;

  if (loading) {
    return (
      <ScreenContainer className="p-6">
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.primary} />
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer className="p-4">
      <View className="mb-3 flex-row items-center justify-between">
        <Text className="text-3xl font-bold text-foreground">Eventos</Text>
        {isAdmin ? (
          <View className="flex-row gap-2">
            <Pressable
              onPress={() => router.push("/admin/venues")}
              style={{
                borderRadius: 999,
                borderWidth: 1,
                borderColor: colors.border,
                paddingHorizontal: 10,
                paddingVertical: 6,
              }}
            >
              <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "700" }}>Locales</Text>
            </Pressable>
            <Pressable
              onPress={() => void publishMedia()}
              disabled={publishing}
              style={{
                borderRadius: 999,
                backgroundColor: colors.primary,
                paddingHorizontal: 10,
                paddingVertical: 6,
                opacity: publishing ? 0.6 : 1,
              }}
            >
              <Text style={{ color: colors.background, fontSize: 12, fontWeight: "700" }}>
                {publishing ? "…" : "Publicar"}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {isAdmin ? (
        <TextInput
          value={captionDraft}
          onChangeText={setCaptionDraft}
          placeholder="Pie de foto opcional antes de Publicar"
          placeholderTextColor={colors.muted}
          style={{
            marginBottom: 10,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 12,
            paddingHorizontal: 12,
            paddingVertical: 10,
            color: colors.foreground,
          }}
        />
      ) : null}

      {loadError ? (
        <View
          accessibilityRole="alert"
          style={{ marginBottom: 10, borderRadius: 14, borderWidth: 1, borderColor: `${colors.error}66`, backgroundColor: `${colors.error}12`, padding: 12 }}
        >
          <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 18 }}>{loadError}</Text>
          <Pressable onPress={() => void loadData()} accessibilityRole="button" accessibilityLabel="Reintentar cargar Eventos" style={{ minHeight: 44, justifyContent: "center" }}>
            <Text style={{ color: colors.primary, fontWeight: "800" }}>Reintentar</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        ref={postsListRef}
        data={posts}
        onScrollToIndexFailed={({ index }) => {
          setTimeout(() => postsListRef.current?.scrollToIndex({ index, animated: true }), 300);
        }}
        ListHeaderComponent={() => (
<View
        style={{
          marginBottom: 4,
          paddingBottom: 8,
        }}
      >
        <Text className="mb-2 text-xs font-black uppercase tracking-widest" style={{ color: colors.muted }}>
          BARES Y DISCOTECAS
        </Text>
        <ScrollView
          ref={venueCarouselRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: CARD_GAP, paddingBottom: 4, paddingRight: 8 }}
          onScrollBeginDrag={() => {
            venueCarouselPaused.current = true;
          }}
          onScrollEndDrag={() => {
            venueCarouselPaused.current = false;
          }}
          onMomentumScrollEnd={(e) => {
            const x = e.nativeEvent.contentOffset.x;
            venueCarouselIndex.current = Math.round(x / (CARD_W + CARD_GAP));
            venueCarouselPaused.current = false;
          }}
          decelerationRate="fast"
          snapToInterval={CARD_W + CARD_GAP}
          snapToAlignment="start"
        >
          {featuredVenues.map((venue) => (
            <View
              key={venue.id}
              style={{
                width: CARD_W,
                borderRadius: 20,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                overflow: "hidden",
              }}
            >
              <Pressable
                onPress={() => {
                  if (venue.admin_photo_url) setFullVenueImage(venue.admin_photo_url);
                }}
                style={{ width: "100%", height: 140, backgroundColor: "#000" }}
              >
                {venue.admin_photo_url ? (
                  <ExpoImage
                    source={{ uri: venue.admin_photo_url }}
                    style={{ width: "100%", height: "100%" }}
                    contentFit="cover"
                    cachePolicy="disk"
                  />
                ) : (
                  <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                    <MaterialIcons name="nightlife" size={40} color={colors.primary} />
                  </View>
                )}
              </Pressable>
              <View style={{ padding: 12, minHeight: 132, justifyContent: "space-between" }}>
                <View>
                  <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 15, fontWeight: "800" }}>
                    {venue.name}
                  </Text>
                  <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 4 }}>
                    {venue.address || venue.city || "Dirección por confirmar"}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                  <Pressable
                    onPress={() => setVenueProfile(venue)}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: colors.border,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: colors.background,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontWeight: "700", fontSize: 12 }}>Ver Perfil</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => openVenueOnMap(venue)}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: 10,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: colors.primary,
                    }}
                  >
                    <Text style={{ color: colors.background, fontWeight: "700", fontSize: 12 }}>Ubicar en Mapa</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ))}
          {featuredVenues.length === 0 ? (
            <View
              style={{
                width: CARD_W,
                minHeight: 160,
                borderRadius: 20,
                borderWidth: 1,
                borderColor: colors.border,
                padding: 20,
                justifyContent: "center",
              }}
            >
              <Text style={{ color: colors.muted, fontSize: 13 }}>
                El administrador todavía no ha configurado locales destacados.
              </Text>
            </View>
          ) : null}
        </ScrollView>
      </View>

              )}
        keyExtractor={(item) => item.id}
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 14, paddingBottom: 28, paddingTop: 8 }}
        viewabilityConfig={{ itemVisiblePercentThreshold: 55 }}
        onViewableItemsChanged={onViewableItemsChanged}
        ListEmptyComponent={<Text className="text-muted">Sin publicaciones oficiales todavía.</Text>}
        renderItem={({ item }) => {
          const ratio =
            item.media_width && item.media_height && item.media_height > 0
              ? item.media_width / item.media_height
              : item.media_type === "video"
                ? 9 / 16
                : 4 / 5;
          return (
            <View
              className="rounded-2xl border p-3"
              style={{ borderColor: colors.border, backgroundColor: colors.surface }}
            >
              <View className="mb-2 flex-row items-center gap-2">
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    overflow: "hidden",
                    backgroundColor: `${colors.primary}22`,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {item.authorAvatarUrl ? (
                    <ExpoImage source={{ uri: item.authorAvatarUrl }} style={{ width: 40, height: 40 }} contentFit="cover" />
                  ) : (
                    <Text style={{ color: colors.primary, fontWeight: "700" }}>
                      {(item.authorName[0] ?? "U").toUpperCase()}
                    </Text>
                  )}
                </View>
                <View className="flex-1">
                  <Text className="font-semibold text-foreground">{item.authorName}</Text>
                  <Text className="text-xs text-muted">{formatDate(item.created_at)}</Text>
                </View>
              </View>
              {item.caption ? <Text className="mb-2 text-sm text-muted">{item.caption}</Text> : null}
              {item.media_type === "image" ? (
                <Pressable onPress={() => handlePostImagePress(item)} accessibilityLabel="Abrir imagen o reaccionar con doble toque">
                  <ExpoImage
                    source={{ uri: item.media_url }}
                    style={{ width: "100%", aspectRatio: ratio, borderRadius: 12 }}
                    contentFit="contain"
                  />
                </Pressable>
              ) : (
                <OfficialVideo
                  uri={item.media_url}
                  aspectRatio={ratio}
                  isVisible={screenFocused && visiblePostIds.has(item.id) && !fullVideo}
                  onOpenFullscreen={() => setFullVideo(item.media_url)}
                  onDoubleTap={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                    void toggleLike(item);
                  }}
                />
              )}
              <View className="mt-3 flex-row items-center gap-4">
                <Pressable onPress={() => void toggleLike(item)} className="flex-row items-center gap-1" hitSlop={8}>
                  <MaterialIcons
                    name={item.liked ? "favorite" : "favorite-border"}
                    size={20}
                    color={item.liked ? "#ef4444" : colors.muted}
                  />
                  <Text style={{ color: colors.foreground }}>{item.likeCount}</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setCommentFor(item.id);
                    setReplyTo(null);
                    setEditingComment(null);
                    void loadComments(item.id);
                  }}
                  className="flex-row items-center gap-1"
                  hitSlop={8}
                >
                  <MaterialIcons name="chat-bubble-outline" size={20} color={colors.muted} />
                  <Text style={{ color: colors.foreground }}>{item.commentCount}</Text>
                </Pressable>
                {item.created_by !== user?.id ? (
                  <Pressable onPress={() => openAuthorChat(item)} accessibilityRole="button" accessibilityLabel={`Abrir chat con ${item.authorName}`} hitSlop={8} className="flex-row items-center gap-1">
                    <MaterialIcons name="message" size={20} color={colors.muted} />
                    <Text style={{ color: colors.foreground }}>Chat</Text>
                  </Pressable>
                ) : null}
                <Pressable onPress={() => void sharePost(item)} hitSlop={8}>
                  <MaterialIcons name="share" size={20} color={colors.muted} />
                </Pressable>
                {isAdmin ? (
                  <Pressable onPress={() => void softDelete(item.id)} className="ml-auto" hitSlop={8}>
                    <MaterialIcons name="delete-outline" size={20} color="#ef4444" />
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        }}
      />

      <Modal
        visible={Boolean(commentFor)}
        animationType="slide"
        onRequestClose={() => {
          setCommentFor(null);
          setEditingComment(null);
          setReplyTo(null);
        }}
      >
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: colors.background }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}
        >
          <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: insets.top + 16 }}>
            {commentsLoading && comments.length === 0 ? (
              <ActivityIndicator color={colors.primary} style={{ marginTop: 24 }} />
            ) : (
              <FlatList
                ref={commentsListRef}
                data={comments}
                keyExtractor={(item) => item.id}
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingBottom: 12 }}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="interactive"
                ListEmptyComponent={<Text className="text-muted">Sé el primero en comentar</Text>}
                renderItem={({ item }) => {
                  const isOwner = item.user_id === user?.id;
                  const showEdit = isOwner && canEditComment(item.created_at);
                  const showDelete = isOwner || isAdmin;
                  return (
                    <View
                      style={{
                        marginBottom: 14,
                        marginLeft: item.parent_comment_id ? 18 : 0,
                        flexDirection: "row",
                        gap: 10,
                      }}
                    >
                      <View
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 18,
                          overflow: "hidden",
                          backgroundColor: `${colors.primary}22`,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {item.avatar_url ? (
                          <ExpoImage
                            source={{ uri: item.avatar_url }}
                            style={{ width: 36, height: 36 }}
                            contentFit="cover"
                          />
                        ) : (
                          <Text style={{ color: colors.primary, fontWeight: "700" }}>
                            {(item.name[0] ?? "U").toUpperCase()}
                          </Text>
                        )}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.foreground, fontWeight: "700" }}>{item.name}</Text>
                        <Text style={{ color: colors.muted }}>{item.body}</Text>
                        <View style={{ flexDirection: "row", gap: 12, marginTop: 4, alignItems: "center" }}>
                          <Pressable
                            onPress={() => void toggleCommentReaction(item)}
                            className="flex-row items-center gap-1"
                            hitSlop={8}
                          >
                            <MaterialIcons
                              name={item.reacted ? "favorite" : "favorite-border"}
                              size={16}
                              color={item.reacted ? "#ef4444" : colors.muted}
                            />
                            <Text style={{ color: colors.muted, fontSize: 12 }}>{item.reactionCount}</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              if (!isValidUuid(item.id)) {
                                Alert.alert("Espera un momento", "Espera a que se publique el comentario antes de responderle.");
                                return;
                              }
                              setReplyTo(item);
                            }}
                          >
                            <Text
                              style={{
                                color: colors.primary,
                                fontSize: 12,
                                fontWeight: "600",
                                opacity: isValidUuid(item.id) ? 1 : 0.55,
                              }}
                            >
                              Responder
                            </Text>
                          </Pressable>
                          {showEdit ? (
                            <Pressable
                              onPress={() => {
                                setEditingComment(item);
                                setComment(item.body);
                                setReplyTo(null);
                              }}
                            >
                              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: "600" }}>Editar</Text>
                            </Pressable>
                          ) : null}
                          {showDelete ? (
                            <Pressable onPress={() => deleteComment(item)}>
                              <Text style={{ color: "#ef4444", fontSize: 12, fontWeight: "600" }}>Borrar</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    </View>
                  );
                }}
              />
            )}
            {replyTo ? (
              <Text className="mb-1 text-xs text-muted">
                Respondiendo a {replyTo.name}{" "}
                <Text style={{ color: colors.primary }} onPress={() => setReplyTo(null)}>
                  (cancelar)
                </Text>
              </Text>
            ) : null}
            {editingComment ? (
              <Text className="mb-1 text-xs text-muted">
                Editando comentario{" "}
                <Text
                  style={{ color: colors.primary }}
                  onPress={() => {
                    setEditingComment(null);
                    setComment("");
                  }}
                >
                  (cancelar)
                </Text>
              </Text>
            ) : null}
            <View
              style={{
                flexDirection: "row",
                gap: 8,
                alignItems: "flex-end",
                paddingBottom: isKeyboardVisible ? keyboardHeight + 8 : Math.max(insets.bottom, 12),
                borderTopWidth: 1,
                borderTopColor: colors.border,
                paddingTop: 10,
                backgroundColor: colors.background,
              }}
            >
              <TextInput
                value={comment}
                onChangeText={setComment}
                placeholder={
                  editingComment
                    ? "Edita tu comentario"
                    : replyTo
                      ? "Escribe una respuesta"
                      : "Escribe un comentario"
                }
                placeholderTextColor={colors.muted}
                multiline
                style={{
                  flex: 1,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  color: colors.foreground,
                  maxHeight: 100,
                }}
              />
              <Pressable
                onPress={() => void sendComment()}
                style={{
                  backgroundColor: colors.primary,
                  borderRadius: 12,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                }}
              >
                <Text style={{ color: colors.background, fontWeight: "700" }}>
                  {editingComment ? "Guardar" : "Enviar"}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <SecureMediaViewer uri={fullImage} onClose={() => setFullImage(null)} secure />
      <SecureMediaViewer uri={fullVenueImage} onClose={() => setFullVenueImage(null)} secure={false} />

      <Modal visible={Boolean(venueProfile)} animationType="slide" onRequestClose={() => setVenueProfile(null)}>
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ height: 250 + insets.top, paddingTop: insets.top, backgroundColor: colors.surface }}>
          {venueProfile?.admin_photo_url ? (
            <Pressable onPress={() => setFullVenueImage(venueProfile.admin_photo_url)}>
              <ExpoImage
                source={{ uri: venueProfile.admin_photo_url }}
                style={{ width: "100%", height: 250 }}
                contentFit="cover"
                cachePolicy="disk"
              />
            </Pressable>
          ) : <View style={{ flex: 1, backgroundColor: colors.primary }} />}
          <Pressable onPress={() => setVenueProfile(null)} accessibilityRole="button" accessibilityLabel="Cerrar perfil del local" style={{ position: "absolute", top: insets.top + 8, left: 18, minWidth: 44, minHeight: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "#00000088" }}><MaterialIcons name="arrow-back" size={22} color="#FFFFFF" /></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 28 }}>
          <Text style={{ color: colors.foreground, fontSize: 27, fontWeight: "900", marginTop: 2 }}>
            {venueProfile?.name}
          </Text>
          <Text style={{ color: colors.muted, marginTop: 7, lineHeight: 20 }}>
            {venueProfile?.address || venueProfile?.city || "Dirección por confirmar"}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
            <View style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: `${colors.primary}18` }}><Text style={{ color: colors.primary, fontWeight: "900", fontSize: 12 }}>{venueProfile?.venue_status === "open" ? "Abierto ahora" : venueProfile?.venue_status === "closed" ? "Cerrado ahora" : "Horario pendiente"}</Text></View>
            {venueProfile?.rating != null ? <View style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: colors.surface }}><Text style={{ color: colors.foreground, fontWeight: "900", fontSize: 12 }}>★ {venueProfile.rating.toFixed(1)}</Text></View> : null}
          </View>
          {venueProfile?.active_promotion ? <View style={{ marginTop: 16, borderRadius: 18, padding: 15, backgroundColor: `${colors.primary}16`, borderWidth: 1, borderColor: `${colors.primary}44` }}><Text style={{ color: colors.primary, fontSize: 12, fontWeight: "900", textTransform: "uppercase" }}>Oferta activa</Text><Text style={{ color: colors.foreground, fontSize: 17, fontWeight: "900", marginTop: 5 }}>{venueProfile.active_promotion}</Text></View> : null}
          {venueProfile?.opening_hours ? <View style={{ marginTop: 14, borderRadius: 18, padding: 15, backgroundColor: colors.surface }}><Text style={{ color: colors.muted, fontSize: 12, fontWeight: "800" }}>HORARIO</Text><Text style={{ color: colors.foreground, fontSize: 16, fontWeight: "800", marginTop: 5 }}>{venueProfile.opening_hours}</Text></View> : null}
          {venueProfile?.latitude != null && venueProfile.longitude != null ? <View style={{ marginTop: 14, borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface }}><Text style={{ color: colors.muted, fontSize: 12, fontWeight: "800", paddingHorizontal: 15, paddingTop: 15 }}>UBICACIÓN</Text><Pressable onPress={() => { const v = venueProfile; setVenueProfile(null); openVenueOnMap(v); }} accessibilityRole="button" accessibilityLabel={`Abrir ${venueProfile.name} en el mapa`}><MapView style={{ height: 142, marginTop: 10 }} initialRegion={{ latitude: venueProfile.latitude, longitude: venueProfile.longitude, latitudeDelta: 0.008, longitudeDelta: 0.008 }} scrollEnabled={false} zoomEnabled={false} rotateEnabled={false} pitchEnabled={false} showsPointsOfInterest={false} showsUserLocation={false}><Marker coordinate={{ latitude: venueProfile.latitude, longitude: venueProfile.longitude }} /></MapView><Text style={{ color: colors.primary, fontWeight: "900", padding: 13 }}>Abrir mapa centrado →</Text></Pressable></View> : null}
          {venueProfile?.description ? (
            <View style={{ marginTop: 14, borderRadius: 18, padding: 15, backgroundColor: colors.surface }}><Text style={{ color: colors.muted, fontSize: 12, fontWeight: "800" }}>SOBRE EL LOCAL</Text><Text style={{ color: colors.foreground, marginTop: 7, lineHeight: 22 }}>
              {venueProfile.description}
            </Text></View>
          ) : null}
          <View style={{ marginTop: 14, borderRadius: 18, padding: 15, backgroundColor: colors.surface }}><Text style={{ color: colors.muted, fontSize: 12, fontWeight: "800" }}>CONTACTO Y REDES</Text><View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
            {normalizeVenueUrl(venueProfile?.website_url) ? (
              <VenueContactButton
                label="Web"
                icon="web"
                color={colors.primary}
                onPress={() => void Linking.openURL(normalizeVenueUrl(venueProfile?.website_url)!)}
              />
            ) : null}
            {normalizeVenueUrl(venueProfile?.facebook_url) ? (
              <VenueContactButton
                label="Facebook"
                icon="facebook"
                color="#1877F2"
                onPress={() => void Linking.openURL(normalizeVenueUrl(venueProfile?.facebook_url)!)}
              />
            ) : null}
            {normalizeVenueUrl(venueProfile?.instagram_url) ? (
              <VenueContactButton
                label="Instagram"
                icon="instagram"
                color="#E4405F"
                onPress={() => void Linking.openURL(normalizeVenueUrl(venueProfile?.instagram_url)!)}
              />
            ) : null}
            {normalizeVenueUrl(venueProfile?.tiktok_url) ? (
              <VenueContactButton
                label="TikTok"
                icon="tiktok"
                color={colors.foreground}
                onPress={() => void Linking.openURL(normalizeVenueUrl(venueProfile?.tiktok_url)!)}
              />
            ) : null}
            {normalizeWhatsAppUrl(venueProfile?.whatsapp_number) ? (
              <VenueContactButton
                label="WhatsApp"
                icon="whatsapp"
                color="#25D366"
                onPress={() => void Linking.openURL(normalizeWhatsAppUrl(venueProfile?.whatsapp_number)!)}
              />
            ) : null}
          </View></View>
          </ScrollView>
        </View>
      </Modal>

      <ChatMediaViewer visible={Boolean(fullVideo)} uri={fullVideo} kind="video" onClose={() => setFullVideo(null)} />
    </ScreenContainer>
  );
}

export default EventsScreen;
