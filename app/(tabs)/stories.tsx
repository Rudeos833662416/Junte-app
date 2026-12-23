import Ionicons from "@expo/vector-icons/Ionicons";
import * as ImageManipulator from "expo-image-manipulator";
import * as VideoThumbnails from "expo-video-thumbnails";
import { KeyboardSafeView } from "@/components/keyboard-safe-view";
import { StoryCropEditor } from "@/components/story-crop-editor";
import { markStoryViewed, useViewedStoryIds } from "@/lib/viewed-stories";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, Alert, Animated, AppState, BackHandler, Easing, Keyboard, Modal, PanResponder, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, useWindowDimensions, View, type PanResponderGestureState } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardOverlap } from "@/hooks/use-keyboard-inset";
import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useVideoPlayer, VideoView } from "expo-video";
import { useStoryUploadQueue } from "@/lib/story-upload-queue";
import { pruneStoryStaging, removeStagedStoryMedia, stageStoryMedia, StoryMediaError } from "@/lib/story-media-staging";
import { StoryVideoEditor, type StoryVideoEditorResult } from "@/components/story-video-editor";
import { setActiveStoryUserId } from "@/lib/push-notifications";
import { resolveCachedVideoUri } from "@/lib/video-cache";
import { getCachedStoryGroups, hydrateStoryStore, setCachedStoryGroups, subscribeStoryGroups, type GroupedStoryUser, type StoryItem } from "@/lib/stories-store";
import { friendlyChatError } from "@/lib/chat-errors";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";
import { StoryPrivacySettingsModal, useStoryPrivacySettings } from "@/components/story-privacy-settings-modal";
import { storyVisibilityFromPrivacy } from "@/lib/story-privacy-settings";
import { storyDeleteQueue } from "@/lib/story-delete-queue";
import * as Haptics from "expo-haptics";
import Svg, { Circle } from "react-native-svg";

type SelectedMedia = {
  uri: string;
  mimeType: string;
  type: "image";
  name: string;
};

type ViewerState = {
  userId: string;
  storyId: number;
  /** Orden de reproducción de contactos, fijado al abrir el visor para que un refresco no lo altere. */
  queue: string[];
};

type GestureMode = "none" | "vertical" | "horizontal";

const OPTIMISTIC_MAX_AGE_MS = 15 * 60 * 1000;
const STAGING_PRUNE_DELAY_MS = 10_000;

const MAX_STORY_VIDEO_BYTES = 45_000_000;
const MAX_STORY_DURATION_SECONDS = 90;
const MAX_PREFETCH_IMAGES = 12;
const STORY_IMAGE_DURATION_MS = 5000;
const HOLD_TO_PAUSE_MS = 200;
const toolStyle = { width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center" as const, justifyContent: "center" as const };
const TEXT_STORY_BACKGROUNDS = ["#FF6B00", "#1E88E5", "#8E24AA", "#00897B", "#D81B60", "#212121"];
// Estos valores se guardan en la base de datos (text_font_family); no cambiarlos.
const TEXT_STORY_FONTS = ["System", "serif", "monospace"];
const resolvedVideoCache = new Map<string, string>();

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

/** "Justo ahora", "hace 12 min", "Hoy, 14:32", "Ayer, 22:05", "03/12, 09:10". */
function formatStoryAge(createdAt: string, now: number = Date.now()) {
  const created = new Date(createdAt);
  const createdMs = created.getTime();
  if (!Number.isFinite(createdMs)) return "";
  const minutes = Math.floor(Math.max(0, now - createdMs) / 60000);
  if (minutes < 1) return "Justo ahora";
  if (minutes < 60) return `hace ${minutes} min`;
  const clock = `${pad2(created.getHours())}:${pad2(created.getMinutes())}`;
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (createdMs >= startOfToday) return `Hoy, ${clock}`;
  if (createdMs >= startOfToday - 24 * 60 * 60 * 1000) return `Ayer, ${clock}`;
  return `${pad2(created.getDate())}/${pad2(created.getMonth() + 1)}, ${clock}`;
}

function resolveStoryFont(name?: string | null) {
  if (!name || name === "System") return undefined;
  if (Platform.OS === "ios") {
    if (name === "serif") return "Georgia";
    if (name === "monospace") return "Menlo";
  }
  return name;
}

function storyTextFontSize(length: number) {
  if (length <= 40) return 38;
  if (length <= 100) return 30;
  if (length <= 220) return 24;
  return 20;
}

function storyDurationMs(story: StoryItem | null) {
  if (!story) return STORY_IMAGE_DURATION_MS;
  if (story.media_type === "text") return STORY_IMAGE_DURATION_MS + Math.min(6000, (story.text_content?.length ?? 0) * 60);
  return STORY_IMAGE_DURATION_MS;
}

function sortStoriesAscending(stories: StoryItem[]) {
  return [...stories].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
}

/** WhatsApp empieza por el primer estado sin ver (o por el primero si ya se vieron todos). */
function firstUnseenIndex(stories: StoryItem[], viewed: Set<number>) {
  const index = stories.findIndex((story) => story.id > 0 && !viewed.has(story.id));
  return index >= 0 ? index : 0;
}

function StoryVideo({ uri, muted, paused, trimStart = 0, trimEnd, onReady, onTimeUpdate }: { uri: string; muted: boolean; paused: boolean; trimStart?: number; trimEnd?: number | null; onReady: () => void; onTimeUpdate: (currentTime: number, duration: number) => void }) {
  const [sourceUri, setSourceUri] = useState(() => resolvedVideoCache.get(uri) ?? uri);
  const player = useVideoPlayer(sourceUri, (videoPlayer) => {
    videoPlayer.loop = true;
    videoPlayer.muted = muted;
    videoPlayer.timeUpdateEventInterval = 0.1;
  });
  useEffect(() => {
    if (resolvedVideoCache.has(uri)) return;
    let cancelled = false;
    void resolveCachedVideoUri(uri).then((resolved) => {
      resolvedVideoCache.set(uri, resolved);
      if (!cancelled) setSourceUri(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [uri]);
  useEffect(() => {
    const subscription = player.addListener("sourceLoad", ({ duration }) => {
      if (trimStart > 0 && Number.isFinite(duration) && duration > 0) player.currentTime = Math.min(trimStart, Math.max(0, duration - 0.05));
    });
    if (trimStart > 0 && player.duration > trimStart) player.currentTime = trimStart;
    return () => subscription.remove();
  }, [player, trimStart]);
  useEffect(() => {
    try {
      if (paused) player.pause();
      else player.play();
    }
    catch { /* El player puede estar liberándose durante un cambio de historia. */ }
    return () => {
      try { player.pause(); }
      catch { /* El player nativo ya fue liberado. */ }
    };
  }, [paused, player]);
  useEffect(() => {
    player.muted = muted;
  }, [muted, player]);
  useEffect(() => {
    const subscription = player.addListener("timeUpdate", ({ currentTime }) => {
      const duration = player.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      const effectiveStart = Math.min(trimStart, Math.max(0, duration - 0.05));
      const effectiveEnd = trimEnd != null ? Math.min(trimEnd, duration) : duration;
      if (trimEnd != null && currentTime >= effectiveEnd) {
        player.currentTime = effectiveStart;
        if (!paused) player.play();
        onTimeUpdate(effectiveEnd, duration);
        return;
      }
      onTimeUpdate(currentTime, duration);
    });
    return () => subscription.remove();
  }, [onTimeUpdate, paused, player, trimEnd, trimStart]);
  return <VideoView player={player} style={{ width: "100%", height: "100%" }} contentFit="contain" nativeControls={false} onFirstFrameRender={onReady} />;
}

/** Vista previa circular del Estado actual: foto, fotograma del vídeo o fondo del texto. */
function StoryThumb({ story, size }: { story: StoryItem; size: number }) {
  const [frame, setFrame] = useState<string | null>(null);
  const videoUri = story.media_type === "video" ? story.media_url : null;
  useEffect(() => {
    setFrame(null);
    if (!videoUri) return;
    let active = true;
    void VideoThumbnails.getThumbnailAsync(videoUri, { time: Math.round((story.trim_start_sec ?? 0) * 1000) })
      .then((result) => { if (active) setFrame(result.uri); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [videoUri, story.trim_start_sec]);
  const circle = { width: size, height: size, borderRadius: size / 2 };
  const uri = story.media_type === "image" ? story.media_url : frame;
  if (uri) return <ExpoImage source={{ uri }} style={circle} contentFit="cover" cachePolicy="memory-disk" />;
  return (
    <View style={{ ...circle, alignItems: "center", justifyContent: "center", overflow: "hidden", padding: 4, backgroundColor: story.text_background_color ?? "#17120E" }}>
      <Text numberOfLines={2} style={{ color: "#FFFFFF", fontSize: 9, fontWeight: "700", textAlign: "center" }}>{story.media_type === "video" ? "▶" : story.text_content}</Text>
    </View>
  );
}

function SegmentedStoryRing({ stories, avatarUrl, initial, colors, viewedStoryIds, empty = false, failed = false, uploading = false, size = 60, preview }: { preview?: StoryItem; stories: StoryItem[]; avatarUrl: string | null; initial: string; colors: ReturnType<typeof useColors>; viewedStoryIds: Set<number>; empty?: boolean; failed?: boolean; uploading?: boolean; size?: number }) {
  const strokeWidth = 2.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const avatarSize = size - 10;
  const realStories = stories.filter((story) => story.id > 0);
  const count = Math.max(realStories.length, 1);
  const gap = count > 1 ? Math.min(8, (360 / count) * 0.4) : 0;
  const segment = 360 / count - gap;
  const ringColor = failed ? colors.error : colors.primary;
  const showSolidRing = realStories.length === 0 && (failed || uploading);
  const showSegments = realStories.length > 0 && !empty;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        {showSolidRing ? (
          <Circle cx={size / 2} cy={size / 2} r={radius} fill="transparent" stroke={ringColor} strokeWidth={strokeWidth} />
        ) : null}
        {showSegments ? realStories.map((story, index) => (
          <Circle key={story.id} cx={size / 2} cy={size / 2} r={radius} fill="transparent" stroke={viewedStoryIds.has(story.id) ? "#9CA3AF" : ringColor} strokeWidth={strokeWidth} strokeDasharray={`${(segment / 360) * circumference} ${circumference}`} strokeLinecap={count > 1 ? "round" : "butt"} transform={`rotate(${index * (360 / count) - 90 + gap / 2} ${size / 2} ${size / 2})`} />
        )) : null}
      </Svg>
      {preview ? <StoryThumb story={preview} size={avatarSize} /> : avatarUrl ? <ExpoImage source={avatarSource(avatarUrl)} style={{ width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2 }} contentFit="cover" cachePolicy={AVATAR_CACHE_POLICY} /> : <View style={{ width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary }}><Text style={{ color: "#FFFFFF", fontSize: 18, fontWeight: "800" }}>{initial}</Text></View>}
    </View>
  );
}

export default function StoriesScreen({ embedded = false, bar = false, viewerOnly = false, requestedUserId: embeddedUserId, requestedStoryId: embeddedStoryId, onViewerClose, onUnseenCountChange }: { embedded?: boolean; bar?: boolean; viewerOnly?: boolean; requestedUserId?: string | null; requestedStoryId?: string | null; onViewerClose?: () => void; onUnseenCountChange?: (count: number) => void }) {
  const colors = useColors();
  const { user } = useAuth({ autoFetch: true });
  const { userId: routeUserId, storyId: routeStoryId, shareText: routeShareText } = useLocalSearchParams<{ userId?: string; storyId?: string; shareText?: string }>();
  const requestedUserId = bar ? undefined : embeddedUserId ?? routeUserId;
  const requestedStoryId = bar ? undefined : embeddedStoryId ?? routeStoryId;
  const shareText = typeof routeShareText === "string" ? routeShareText : undefined;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { ref: viewerRef, onLayout: onViewerLayout, overlap: viewerOverlap, isKeyboardVisible } = useKeyboardOverlap({ modal: true });
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [groupedStories, setGroupedStories] = useState<GroupedStoryUser[]>(() => getCachedStoryGroups());
  const groupedStoriesCountRef = useRef(groupedStories.length);
  groupedStoriesCountRef.current = groupedStories.length;
  const [isLoading, setIsLoading] = useState(() => getCachedStoryGroups().length === 0);
  const hasLoadedStoriesOnce = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { jobs, enqueue, retry, remove } = useStoryUploadQueue();
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const userUploadJobs = useMemo(() => jobs.filter((job) => job.userId === user?.id), [jobs, user?.id]);
  const optimisticJobIdsRef = useRef(new Map<number, string>());
  const activeUpload = userUploadJobs.find((job) => job.status === "queued" || job.status === "uploading");
  const failedUpload = userUploadJobs.find((job) => job.status === "failed");
  const isUploading = Boolean(activeUpload);

  const [selectedMedia, setSelectedMedia] = useState<SelectedMedia | null>(null);
  const [videoEditor, setVideoEditor] = useState<{
    uri: string;
    durationMs: number;
    fileSizeBytes: number;
    autoTrimBanner: boolean;
  } | null>(null);
  const selectedMediaRef = useRef<SelectedMedia | null>(null);
  selectedMediaRef.current = selectedMedia;
  const videoEditorUriRef = useRef<string | null>(null);
  videoEditorUriRef.current = videoEditor?.uri ?? null;
  const optimisticStoriesRef = useRef<StoryItem[]>([]);
  const [optimisticStories, setOptimisticStories] = useState<StoryItem[]>([]);
  optimisticStoriesRef.current = optimisticStories;
  const [selfAvatarUrl, setSelfAvatarUrl] = useState<string | null>(null);
  const [showComposeSheet, setShowComposeSheet] = useState(false);
  const [showTextCreator, setShowTextCreator] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [textBackgroundColor, setTextBackgroundColor] = useState(TEXT_STORY_BACKGROUNDS[0]);
  const [textFontFamily, setTextFontFamily] = useState(TEXT_STORY_FONTS[0]);
  const [isPublishingText, setIsPublishingText] = useState(false);
  const [failedMediaStoryId, setFailedMediaStoryId] = useState<number | null>(null);
  const [caption, setCaption] = useState("");
  const [isCropping, setIsCropping] = useState(false);
  const [isEditingImage, setIsEditingImage] = useState(false);
  const storyPrivacy = useStoryPrivacySettings(user?.id);
  const privacySettings = storyPrivacy.settings;
  const [reactionByStory, setReactionByStory] = useState<Record<number, string | null>>({});
  const viewedStoryIds = useViewedStoryIds(user?.id);
  const viewedStoryIdsRef = useRef(viewedStoryIds);
  viewedStoryIdsRef.current = viewedStoryIds;
  const [storyReply, setStoryReply] = useState("");
  const [replyToast, setReplyToast] = useState<string | null>(null);
  const [isStoryMediaLoading, setIsStoryMediaLoading] = useState(false);
  const [videoMuted, setVideoMuted] = useState(false);
  const [viewers, setViewers] = useState<{ viewer_id: string; name: string; avatar_url: string | null; viewed_at: string; emoji?: string | null }[]>([]);
  const [isLoadingViewers, setIsLoadingViewers] = useState(false);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<number>>(() => new Set());
  const [deleteFeedback, setDeleteFeedback] = useState<"deleting" | "deleted" | null>(null);
  const [viewerCountByStory, setViewerCountByStory] = useState<Record<number, number>>({});
  const [showViewers, setShowViewers] = useState(false);
  const [flyingEmojis, setFlyingEmojis] = useState<{ id: number; emoji: string; translateY: Animated.Value; opacity: Animated.Value }[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [isAppActive, setIsAppActive] = useState(AppState.currentState !== "background" && AppState.currentState !== "inactive");

  // Visor
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const [replayNonce, setReplayNonce] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isReplyFocused, setIsReplyFocused] = useState(false);

  const fetchStoriesRef = useRef<() => Promise<void>>(async () => undefined);
  const scheduleStoriesRefreshRef = useRef<() => void>(() => undefined);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchInFlightRef = useRef(false);
  const refetchQueuedRef = useRef(false);
  const submitLockRef = useRef(false);
  const isMountedRef = useRef(true);
  const channelSubscribedOnceRef = useRef(false);
  const lastFetchAtRef = useRef(0);
  const storiesRequestIdRef = useRef(0);
  const prefetchedStoryMediaRef = useRef(new Set<string>());
  const requestedUserConsumedRef = useRef<string | null>(null);
  const sharedPostConsumedRef = useRef<string | null>(null);
  const videoAdvancedStoryRef = useRef<number | null>(null);
  const lastStoryIndexRef = useRef(0);
  const replyInputRef = useRef<TextInput | null>(null);
  const replyToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Animaciones del visor
  const progress = useRef(new Animated.Value(0)).current;
  const progressRef = useRef(0);
  const dragY = useRef(new Animated.Value(0)).current;
  const enterAnim = useRef(new Animated.Value(1)).current;
  const enterDirRef = useRef(0);
  const chromeOpacity = useRef(new Animated.Value(1)).current;
  const viewerSheetTouchStartY = useRef<number | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gestureModeRef = useRef<GestureMode>("none");
  const heldRef = useRef(false);

  // ───────────────────────── Datos derivados ─────────────────────────
  const displayGroups = useMemo(() => {
    const groups: GroupedStoryUser[] = [];
    const selfReal = groupedStories.find((group) => group.isSelf);
    const mergedSelf = [
      ...optimisticStories.filter((optimistic) => !(selfReal?.stories ?? []).some((story) => story.id === optimistic.id)),
      ...(selfReal?.stories ?? []),
    ].filter((story) => !pendingDeleteIds.has(story.id) && (story.id < 0 || new Date(story.expires_at).getTime() > nowTick));
    if (user && mergedSelf.length > 0) {
      groups.push({
        userId: user.id,
        userName: "Mi estado",
        avatarUrl: selfReal?.avatarUrl ?? selfAvatarUrl ?? null,
        isSelf: true,
        stories: sortStoriesAscending(mergedSelf),
        latestCreatedAt: mergedSelf.reduce((latest, story) => (story.created_at > latest ? story.created_at : latest), mergedSelf[0].created_at),
      });
    }
    for (const group of groupedStories) {
      if (group.isSelf || group.userId === user?.id) continue;
      const stories = sortStoriesAscending(group.stories.filter((story) => !pendingDeleteIds.has(story.id) && new Date(story.expires_at).getTime() > nowTick));
      if (stories.length === 0) continue;
      groups.push({ ...group, stories });
    }
    return groups;
  }, [groupedStories, nowTick, optimisticStories, pendingDeleteIds, selfAvatarUrl, user]);

  const selfGroup = useMemo(() => displayGroups.find((group) => group.isSelf) ?? null, [displayGroups]);
  const friendGroups = useMemo(() => displayGroups.filter((group) => !group.isSelf), [displayGroups]);
  const recentFriendGroups = useMemo(
    () => friendGroups.filter((group) => group.stories.some((story) => !viewedStoryIds.has(story.id))).sort((a, b) => (a.latestCreatedAt < b.latestCreatedAt ? 1 : -1)),
    [friendGroups, viewedStoryIds],
  );
  const viewedFriendGroups = useMemo(
    () => friendGroups.filter((group) => group.stories.every((story) => viewedStoryIds.has(story.id))).sort((a, b) => (a.latestCreatedAt < b.latestCreatedAt ? 1 : -1)),
    [friendGroups, viewedStoryIds],
  );

  const activeGroup = viewer ? displayGroups.find((group) => group.userId === viewer.userId) ?? null : null;
  const rawStoryIndex = viewer && activeGroup ? activeGroup.stories.findIndex((story) => story.id === viewer.storyId) : -1;
  const activeStoryIndex = activeGroup ? (rawStoryIndex >= 0 ? rawStoryIndex : Math.max(0, Math.min(lastStoryIndexRef.current, activeGroup.stories.length - 1))) : 0;
  const activeStory = activeGroup ? activeGroup.stories[activeStoryIndex] ?? null : null;
  const activeStoryId = activeStory?.id ?? null;
  const isActiveVideo = activeStory?.media_type === "video";
  const activeDurationMs = storyDurationMs(activeStory);

  const playbackPaused = isHolding || isDragging || isReplyFocused || showViewers || !isAppActive || deleteFeedback !== null;
  const progressPaused = playbackPaused || isStoryMediaLoading;

  useEffect(() => {
    lastStoryIndexRef.current = activeStoryIndex;
  }, [activeStoryIndex]);

  // Si el estado visible desaparece (borrado/expirado/refresco), el visor continúa en el más cercano.
  useEffect(() => {
    if (!viewer) return;
    if (!activeGroup || activeGroup.stories.length === 0) {
      closeStoryViewer();
      return;
    }
    if (activeStory && activeStory.id !== viewer.storyId) {
      setViewer((current) => (current ? { ...current, storyId: activeStory.id } : current));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGroup, activeStory, viewer]);

  // ───────────────────────── Cierre / navegación del visor ─────────────────────────
  const closeStoryViewer = useCallback(() => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    heldRef.current = false;
    gestureModeRef.current = "none";
    setViewer(null);
    setIsHolding(false);
    setIsDragging(false);
    setIsReplyFocused(false);
    setShowViewers(false);
    setStoryReply("");
    Keyboard.dismiss();
    onViewerClose?.();
  }, [onViewerClose]);

  const playGroupEnter = useCallback((direction: number) => {
    enterDirRef.current = direction;
    enterAnim.setValue(0);
    Animated.timing(enterAnim, { toValue: 1, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [enterAnim]);

  const openViewer = useCallback((group: GroupedStoryUser, options?: { storyId?: number; preferUnseen?: boolean }) => {
    const stories = group.stories;
    if (stories.length === 0) return;
    let startIndex = 0;
    if (options?.storyId !== undefined) {
      const found = stories.findIndex((story) => story.id === options.storyId);
      startIndex = found >= 0 ? found : 0;
    } else if (options?.preferUnseen !== false && !group.isSelf) {
      startIndex = firstUnseenIndex(stories, viewedStoryIdsRef.current);
    }
    const queue = group.isSelf ? [group.userId] : [...recentFriendGroups, ...viewedFriendGroups].map((candidate) => candidate.userId);
    dragY.setValue(0);
    enterAnim.setValue(1);
    lastStoryIndexRef.current = startIndex;
    setReplayNonce(0);
    setViewer({ userId: group.userId, storyId: stories[startIndex].id, queue: queue.includes(group.userId) ? queue : [group.userId, ...queue] });
  }, [dragY, enterAnim, recentFriendGroups, viewedFriendGroups]);

  const moveToGroup = useCallback((direction: 1 | -1, options?: { lastStory?: boolean }) => {
    if (!viewer) return false;
    const currentIndex = viewer.queue.indexOf(viewer.userId);
    for (let i = currentIndex + direction; i >= 0 && i < viewer.queue.length; i += direction) {
      const group = displayGroups.find((candidate) => candidate.userId === viewer.queue[i]);
      if (!group || group.stories.length === 0) continue;
      const index = options?.lastStory ? group.stories.length - 1 : firstUnseenIndex(group.stories, viewedStoryIdsRef.current);
      playGroupEnter(direction);
      setStoryReply("");
      setViewer({ ...viewer, userId: group.userId, storyId: group.stories[index].id });
      return true;
    }
    return false;
  }, [displayGroups, playGroupEnter, viewer]);

  const nextStory = useCallback(() => {
    if (!viewer || !activeGroup) return;
    if (activeStoryIndex < activeGroup.stories.length - 1) {
      setViewer({ ...viewer, storyId: activeGroup.stories[activeStoryIndex + 1].id });
      return;
    }
    if (!moveToGroup(1)) closeStoryViewer();
  }, [activeGroup, activeStoryIndex, closeStoryViewer, moveToGroup, viewer]);

  const previousStory = useCallback(() => {
    if (!viewer || !activeGroup) return;
    if (activeStoryIndex > 0) {
      setViewer({ ...viewer, storyId: activeGroup.stories[activeStoryIndex - 1].id });
      return;
    }
    if (!moveToGroup(-1, { lastStory: true })) setReplayNonce((value) => value + 1);
  }, [activeGroup, activeStoryIndex, moveToGroup, viewer]);

  const advanceRef = useRef(nextStory);
  advanceRef.current = nextStory;

  // ───────────────────────── Deep links y arranque ─────────────────────────
  useEffect(() => {
    if (!shareText || sharedPostConsumedRef.current === shareText) return;
    sharedPostConsumedRef.current = shareText;
    setTextDraft(shareText);
    setShowTextCreator(true);
  }, [shareText]);

  useEffect(() => {
    if (!shareText) sharedPostConsumedRef.current = null;
  }, [shareText]);

  useEffect(() => {
    setActiveStoryUserId(viewer ? viewer.userId : null);
    return () => setActiveStoryUserId(null);
  }, [viewer]);

  useEffect(() => subscribeStoryGroups((groups) => setGroupedStories(groups)), []);

  useEffect(() => {
    if (!user?.id) {
      setPendingDeleteIds(new Set());
      return;
    }
    let cancelled = false;
    const syncDeletes = async () => {
      await storyDeleteQueue.load(user.id);
      if (cancelled) return;
      setPendingDeleteIds(storyDeleteQueue.pending(user.id));
      const result = await storyDeleteQueue.flush(user.id);
      if (cancelled) return;
      setPendingDeleteIds(storyDeleteQueue.pending(user.id));
      if (result.rejected.length) {
        setDeleteFeedback(null);
        Alert.alert("No se pudo eliminar", "El servidor rechazó el borrado. El estado se restauró.");
        void fetchStoriesRef.current();
      }
    };
    void syncDeletes();
    const unsubscribe = storyDeleteQueue.subscribe(() => setPendingDeleteIds(storyDeleteQueue.pending(user.id)));
    return () => { cancelled = true; unsubscribe(); };
  }, [user?.id]);

  useEffect(() => {
    if (user?.id) void hydrateStoryStore(user.id);
  }, [user?.id]);

  useEffect(() => {
    const requestKey = `${requestedUserId ?? ""}:${requestedStoryId ?? ""}`;
    if ((!requestedUserId && !requestedStoryId) || requestedUserConsumedRef.current === requestKey) return;
    const group = displayGroups.find((candidate) => requestedUserId ? candidate.userId === requestedUserId : candidate.stories.some((story) => String(story.id) === requestedStoryId));
    if (!group) return;
    const requestedStory = requestedStoryId ? group.stories.find((story) => String(story.id) === requestedStoryId) : undefined;
    requestedUserConsumedRef.current = requestKey;
    openViewer(group, { storyId: requestedStory?.id });
    // Consumir el deep link: no debe quedar en la URL para reabrir el mismo Estado
    // después de Realtime, AppState o una navegación.
    if (!embedded) router.replace("/(tabs)/stories");
  }, [displayGroups, embedded, openViewer, requestedStoryId, requestedUserId, router]);

  useEffect(() => {
    if (!requestedUserId && !requestedStoryId) requestedUserConsumedRef.current = null;
  }, [requestedStoryId, requestedUserId]);

  useEffect(() => {
    prefetchedStoryMediaRef.current.clear();
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    void supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.avatar_url) setSelfAvatarUrl(data.avatar_url);
      });
  }, [user?.id]);


  useEffect(() => {
    const onBack = () => {
      if (showViewers) { closeViewers(); return true; }
      if (viewer) { closeStoryViewer(); return true; }
      if (showComposeSheet) { setShowComposeSheet(false); return true; }
      if (selectedMedia) { setSelectedMedia(null); return true; }
      if (showTextCreator) { setShowTextCreator(false); return true; }
      return false;
    };
    const subscription = BackHandler.addEventListener("hardwareBackPress", onBack);
    return () => subscription.remove();
  }, [closeStoryViewer, selectedMedia, showComposeSheet, showTextCreator, showViewers, viewer]);

  useFocusEffect(
    useCallback(() => {
      return () => {
        // Tabs se congelan fuera de foco; cerrar el visor evita que un refresh
        // Realtime/AppState lo vuelva a presentar al regresar a la app.
        setViewer(null);
        setIsHolding(false);
        setIsDragging(false);
        setIsReplyFocused(false);
        setShowViewers(false);
      };
    }, []),
  );

  // Reloj ligero para refrescar "hace X min" y ocultar estados expirados (solo con el visor cerrado).
  useEffect(() => {
    if (viewer) return;
    setNowTick(Date.now());
    const interval = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, [viewer]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      setIsAppActive(active);
      if (!active) return;
      if (Date.now() - lastFetchAtRef.current > 20_000) scheduleStoriesRefreshRef.current();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    onUnseenCountChange?.(recentFriendGroups.length);
  }, [onUnseenCountChange, recentFriendGroups.length, viewedStoryIds]);

  useEffect(() => {
    const failedJobIds = new Set(userUploadJobs.filter((job) => job.status === "failed").map((job) => job.id));
    if (failedJobIds.size === 0) return;
    const failedStoryIds = new Set<number>();
    optimisticJobIdsRef.current.forEach((jobId, storyId) => {
      if (failedJobIds.has(jobId)) failedStoryIds.add(storyId);
    });
    if (failedStoryIds.size === 0) return;
    // Se suelta el vínculo para que un reintento posterior vuelva a mostrar el estado optimista.
    failedStoryIds.forEach((storyId) => optimisticJobIdsRef.current.delete(storyId));
    setOptimisticStories((previous) => previous.filter((story) => !failedStoryIds.has(story.id)));
    setGroupedStories((previous) => previous
      .map((group) => group.isSelf ? { ...group, stories: group.stories.filter((story) => !failedStoryIds.has(story.id)) } : group)
      .filter((group) => !group.isSelf || group.stories.length > 0));
  }, [userUploadJobs]);

  // ───────────────────────── Carga de datos ─────────────────────────
  const fetchStories = useCallback(async () => {
    if (fetchInFlightRef.current) {
      // Un evento llegó durante una carga: se repite al terminar para no quedarse con datos viejos.
      refetchQueuedRef.current = true;
      return;
    }
    fetchInFlightRef.current = true;
    const requestId = ++storiesRequestIdRef.current;
    if (!user) {
      setGroupedStories([]);
      setIsLoading(false);
      fetchInFlightRef.current = false;
      return;
    }

    try {
      setLoadError(null);
      if (!hasLoadedStoriesOnce.current) setIsLoading(true);
      const { data, error } = await supabase
        .from("stories")
        .select("id, user_id, media_url, media_type, audio_url, audio_name, music_title, caption, visibility, privacy, excluded_user_ids, included_user_ids, created_at, expires_at, text_content, text_background_color, text_font_family, trim_start_sec, trim_end_sec, is_muted")
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(300);

      if (error) throw error;
      if (requestId !== storiesRequestIdRef.current) return;
      const rows = ((data ?? []) as StoryItem[]).filter((row) => !pendingDeleteIds.has(row.id));
      const userIds = [...new Set(rows.map((r) => r.user_id))];

      const { data: profiles } = userIds.length
        ? await supabase.rpc("get_visible_profiles", { p_ids: userIds })
        : { data: [] };

      const profileMap = new Map(
        ((profiles ?? []) as { id: string; name: string | null; avatar_url: string | null }[]).map((p) => [
          p.id,
          { name: p.name?.trim() || "", avatarUrl: p.avatar_url },
        ]),
      );
      const ownAvatarUrl = profileMap.get(user.id)?.avatarUrl;
      if (ownAvatarUrl !== undefined) setSelfAvatarUrl(ownAvatarUrl || null);

      const map = new Map<string, StoryItem[]>();
      for (const row of rows) {
        const list = map.get(row.user_id) || [];
        list.push({
          ...row,
          user_name: row.user_id === user.id ? user.name : profileMap.get(row.user_id)?.name || "Usuario",
          avatar_url: row.user_id === user.id ? null : profileMap.get(row.user_id)?.avatarUrl,
        });
        map.set(row.user_id, list);
      }

      const groups: GroupedStoryUser[] = [];
      const selfList = map.get(user.id);
      const resolvedSelfAvatar = profileMap.get(user.id)?.avatarUrl || selfAvatarUrl || null;
      if (selfList) {
        groups.push({
          userId: user.id,
          userName: "Mi estado",
          avatarUrl: resolvedSelfAvatar,
          isSelf: true,
          stories: selfList,
          latestCreatedAt: selfList[0]?.created_at || new Date().toISOString(),
        });
        map.delete(user.id);
      }

      for (const [uId, list] of map.entries()) {
        const info = profileMap.get(uId);
        groups.push({
          userId: uId,
          userName: info?.name || "Contacto",
          avatarUrl: info?.avatarUrl || null,
          isSelf: false,
          stories: list,
          latestCreatedAt: list[0]?.created_at || new Date().toISOString(),
        });
      }

      const unmatchedRealIds = new Set((selfList ?? []).map((story) => story.id));
      const activeJobIds = new Set(jobsRef.current.filter((job) => job.status === "queued" || job.status === "uploading").map((job) => job.id));
      const pendingOptimistic = optimisticStoriesRef.current.filter((optimistic) => {
        // Un optimista sin envío vivo y más viejo que la ventana de conciliación ya no representa nada real.
        const tiedJobId = optimisticJobIdsRef.current.get(optimistic.id);
        const hasLiveSend = tiedJobId !== undefined && activeJobIds.has(tiedJobId);
        if (!hasLiveSend && Date.now() - new Date(optimistic.created_at).getTime() > OPTIMISTIC_MAX_AGE_MS) return false;
        const match = (selfList ?? []).find((real) => {
          if (!unmatchedRealIds.has(real.id) || real.media_type !== optimistic.media_type) return false;
          const sameText = real.media_type !== "text" || (
            real.text_content === optimistic.text_content &&
            real.text_background_color === optimistic.text_background_color
          );
          const sameCaption = real.caption === optimistic.caption;
          const closeInTime = Math.abs(new Date(real.created_at).getTime() - new Date(optimistic.created_at).getTime()) < 10 * 60 * 1000;
          return sameText && sameCaption && closeInTime;
        });
        if (!match) return true;
        unmatchedRealIds.delete(match.id);
        return false;
      });
      if (pendingOptimistic.length) {
        const optimisticSelf = groups.find((group) => group.isSelf);
        if (optimisticSelf) optimisticSelf.stories = [...pendingOptimistic.filter((item) => !optimisticSelf.stories.some((story) => story.id === item.id)), ...optimisticSelf.stories];
        else groups.unshift({ userId: user.id, userName: "Mi estado", avatarUrl: resolvedSelfAvatar, isSelf: true, stories: pendingOptimistic, latestCreatedAt: pendingOptimistic[0].created_at });
      }
      setOptimisticStories((previous) => previous.length === pendingOptimistic.length && previous.every((item, index) => item.id === pendingOptimistic[index]?.id) ? previous : pendingOptimistic);
      setCachedStoryGroups(groups);
      setGroupedStories(groups);
      lastFetchAtRef.current = Date.now();
      const urlsToPrefetch = [...new Set(groups.flatMap((group) => group.stories.filter((story) => story.media_type === "image").map((story) => story.media_url).filter((url): url is string => Boolean(url))))].slice(0, MAX_PREFETCH_IMAGES);
      const imageUrlsToPrefetch = urlsToPrefetch.filter((url) => !prefetchedStoryMediaRef.current.has(url));
      void Promise.all(imageUrlsToPrefetch.map(async (url) => {
        const ready = await ExpoImage.prefetch(url, "memory-disk").catch(() => false);
        if (ready) prefetchedStoryMediaRef.current.add(url);
        return ready;
      }));
    } catch (err) {
      console.error("Error fetching stories:", err);
      // Sin red se conserva lo que ya hay en pantalla (o la caché local) en vez de vaciar la lista.
      const cachedGroups = getCachedStoryGroups();
      setGroupedStories((current) => (current.length > 0 ? current : cachedGroups));
      const hasContent = cachedGroups.length > 0 || groupedStoriesCountRef.current > 0;
      setLoadError(hasContent ? "Sin conexión. Mostrando estados guardados." : (err instanceof Error ? err.message : "No se pudieron cargar los estados."));
    } finally {
      hasLoadedStoriesOnce.current = true;
      setIsLoading(false);
      fetchInFlightRef.current = false;
      if (refetchQueuedRef.current && isMountedRef.current) {
        refetchQueuedRef.current = false;
        scheduleStoriesRefreshRef.current();
      }
    }
  }, [pendingDeleteIds, selfAvatarUrl, user]);

  const handleRefresh = useCallback(async () => { setIsRefreshing(true); try { await fetchStories(); } finally { setIsRefreshing(false); } }, [fetchStories]);

  const scheduleStoriesRefresh = useCallback(() => {
    if (refreshTimerRef.current) return;
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      void fetchStories();
    }, 350);
  }, [fetchStories]);

  fetchStoriesRef.current = fetchStories;
  scheduleStoriesRefreshRef.current = scheduleStoriesRefresh;
  const storyUserId = user?.id;

  useEffect(() => {
    void fetchStoriesRef.current();
    if (!storyUserId) return;
    // Solo `stories`: las reacciones se leen al abrir "Visto por" y los perfiles se
    // actualizan al volver a la app o con pull-to-refresh (evita recargas por cada cambio ajeno).
    const channel = supabase
      .channel(`tragos-sociales-stories-${storyUserId}-${bar ? "bar" : viewerOnly ? "viewer" : "list"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "stories" }, () => scheduleStoriesRefreshRef.current())
      .subscribe((status) => {
        // Al (re)conectar se pierden los eventos ocurridos sin red: se concilia con una carga.
        if (status !== "SUBSCRIBED") return;
        if (!channelSubscribedOnceRef.current) { channelSubscribedOnceRef.current = true; return; }
        scheduleStoriesRefreshRef.current();
      });
    return () => {
      channelSubscribedOnceRef.current = false;
      void supabase.removeChannel(channel);
    };
  }, [bar, storyUserId, viewerOnly]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  useEffect(() => () => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = null;
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    if (replyToastTimerRef.current) clearTimeout(replyToastTimerRef.current);
    replyToastTimerRef.current = null;
  }, []);

  useEffect(() => {
    // Se borran las copias temporales que ya no necesita ningún envío. Se espera a que la cola
    // local termine de hidratarse y se leen las referencias EN ese momento (no al montar) para no
    // borrar medios en cola/reintento, ni el que se está editando o publicando ahora mismo.
    const timer = setTimeout(() => {
      const keep = new Set<string>(jobsRef.current.map((job) => job.uri));
      for (const story of optimisticStoriesRef.current) if (story.media_url) keep.add(story.media_url);
      if (selectedMediaRef.current) keep.add(selectedMediaRef.current.uri);
      if (videoEditorUriRef.current) keep.add(videoEditorUriRef.current);
      void Promise.resolve(pruneStoryStaging({ keep: [...keep] })).catch(() => undefined);
    }, STAGING_PRUNE_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  // ───────────────────────── Composición ─────────────────────────
  // Copia el archivo elegido a un directorio propio de la app ANTES de encolarlo y comprueba que
  // existe y se puede leer. El selector deja los archivos en cache/ImagePicker/…, que el sistema
  // puede vaciar; si el envío se reintenta después, la decodificación fallaba con
  // "Loading bitmap failed". Devuelve null (con un aviso claro) si no se pudo preparar.
  const stageStoryMediaOrAlert = async (sourceUri: string, kind: "image" | "video", maxBytes?: number) => {
    try {
      return (await stageStoryMedia(sourceUri, kind, { maxBytes })).uri;
    } catch (error) {
      Alert.alert(
        "No se pudo preparar el archivo",
        error instanceof StoryMediaError ? error.message : "No pudimos leer el archivo. Vuelve a elegirlo.",
      );
      return null;
    }
  };

  const openCameraForStory = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Permiso requerido", "Necesitamos acceso a la cámara.", [
          { text: "Galería", onPress: () => void pickMedia() },
          { text: "Cancelar", style: "cancel" },
        ]);
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images", "videos"],
        quality: 1,
        videoMaxDuration: MAX_STORY_DURATION_SECONDS,
      });
      if (res.canceled || !res.assets[0]) return;
      const a = res.assets[0];
      if (a.type === "video") {
        const d = a.duration ?? 90_000;
        setVideoEditor({
          uri: a.uri,
          durationMs: d,
          fileSizeBytes: a.fileSize ?? 0,
          autoTrimBanner: d > MAX_STORY_DURATION_SECONDS * 1000,
        });
        return;
      }
      setSelectedMedia({
        uri: a.uri,
        mimeType: a.mimeType ?? "image/jpeg",
        type: "image",
        name: a.fileName ?? `story_${Date.now()}.jpg`,
      });
    } catch {
      Alert.alert("Error", "No se pudo abrir la cámara.");
    }
  };

  const pickMedia = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images", "videos"],
        allowsEditing: false,
        quality: 1,
        videoMaxDuration: MAX_STORY_DURATION_SECONDS,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        const isVideo = asset.type === "video";
        const uri = asset.uri;
        if (isVideo) {
          const durationMsSafe = asset.duration ?? 90_000;
          const fileSize = asset.fileSize ?? undefined;
          if (fileSize !== undefined && fileSize > MAX_STORY_VIDEO_BYTES * 3) {
            Alert.alert("Vídeo demasiado pesado", "El archivo supera el límite práctico del servidor. Elige un clip más ligero.");
            return;
          }
          setVideoEditor({
            uri,
            durationMs: durationMsSafe,
            fileSizeBytes: fileSize ?? 0,
            autoTrimBanner: durationMsSafe > MAX_STORY_DURATION_SECONDS * 1000,
          });
          return;
        }
        const filename = uri.split("/").pop() ?? `story_${Date.now()}.jpg`;
        setSelectedMedia({ uri, mimeType: "image/jpeg", type: "image", name: filename });
      }
    } catch {
      Alert.alert("Error", "No se pudo seleccionar el archivo multimedia.");
    }
  };

  const replaceSelectedImage = (uri: string) =>
    setSelectedMedia((current) => (current ? { ...current, uri, mimeType: "image/jpeg", name: `story_${Date.now()}.jpg` } : current));

  const rotateSelected = async () => {
    if (!selectedMedia || isEditingImage) return;
    setIsEditingImage(true);
    try {
      const image = await ImageManipulator.ImageManipulator.manipulate(selectedMedia.uri).rotate(90).renderAsync();
      const saved = await image.saveAsync({ compress: 0.95, format: ImageManipulator.SaveFormat.JPEG });
      replaceSelectedImage(saved.uri);
    } catch {
      Alert.alert("No se pudo girar", "Vuelve a elegir la imagen e inténtalo de nuevo.");
    } finally {
      setIsEditingImage(false);
    }
  };

  // En iOS no se puede presentar el selector/otro Modal mientras el anterior aún se descarta.
  const runAfterModalCloses = (action: () => void) => {
    setTimeout(action, Platform.OS === "ios" ? 420 : 60);
  };

  const openComposeSheet = () => setShowComposeSheet(true);

  const chooseComposeOption = (option: "camera" | "gallery" | "text") => {
    if (isUploading) {
      Alert.alert("Subida en curso", "Espera a que termine la publicación actual para crear otro estado.");
      return;
    }
    setShowComposeSheet(false);
    runAfterModalCloses(() => {
      if (option === "camera") void openCameraForStory();
      else if (option === "gallery") void pickMedia();
      else setShowTextCreator(true);
    });
  };

  const publishFromVideoEditor = async (result: StoryVideoEditorResult) => {
    if (!user || !videoEditor || isUploading || submitLockRef.current) return;
    submitLockRef.current = true;
    const media = {
      uri: videoEditor.uri,
      mimeType: "video/mp4" as const,
      type: "video" as const,
      name: `story_${Date.now()}.mp4`,
    };
    const trimStart = result.startMs / 1000;
    const trimEnd = result.endMs / 1000;
    const tempStory: StoryItem = {
      id: -Date.now(),
      user_id: user.id,
      media_url: media.uri,
      media_type: "video",
      audio_url: null,
      audio_name: null,
      caption: result.caption || null,
      visibility: storyVisibilityFromPrivacy(privacySettings.mode),
      privacy: privacySettings.mode,
      excluded_user_ids: privacySettings.excludedUserIds,
      included_user_ids: privacySettings.includedUserIds,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      user_name: "Mi estado",
      isOptimistic: true,
      trim_start_sec: trimStart,
      trim_end_sec: trimEnd,
      is_muted: result.isMuted,
      text_content: result.overlayText,
    };
    setOptimisticStories((p) => [tempStory, ...p]);
    setVideoEditor(null);
    try {
      const stagedUri = await stageStoryMediaOrAlert(media.uri, "video", MAX_STORY_VIDEO_BYTES * 3);
      if (!stagedUri) {
        setOptimisticStories((p) => p.filter((s) => s.id !== tempStory.id));
        return;
      }
      const job = await enqueue({
        userId: user.id,
        uri: stagedUri,
        mimeType: media.mimeType,
        type: "video",
        caption: result.caption,
        privacy: privacySettings.mode,
        excludedUserIds: privacySettings.excludedUserIds,
        includedUserIds: privacySettings.includedUserIds,
        trimStart,
        trimEnd,
        isMuted: result.isMuted,
        overlayText: result.overlayText,
      });
      optimisticJobIdsRef.current.set(tempStory.id, job.id);
    } catch {
      setOptimisticStories((p) => p.filter((s) => s.id !== tempStory.id));
      Alert.alert("No se pudo publicar", "No se pudo publicar el Estado. Inténtalo nuevamente.");
    } finally {
      submitLockRef.current = false;
    }
  };

  const publishStory = async () => {
    if (!user || !selectedMedia || isUploading || submitLockRef.current) return;
    submitLockRef.current = true;
    const media = selectedMedia;
    const mode = privacySettings.mode;
    const tempStory: StoryItem = {
      id: -Date.now(),
      user_id: user.id,
      media_url: media.uri,
      media_type: media.type,
      audio_url: null,
      audio_name: null,
      caption: caption.trim() || null,
      visibility: storyVisibilityFromPrivacy(mode),
      privacy: mode,
      excluded_user_ids: privacySettings.excludedUserIds,
      included_user_ids: privacySettings.includedUserIds,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      user_name: "Mi estado",
      isOptimistic: true,
      trim_start_sec: 0,
      trim_end_sec: null,
    };
    setOptimisticStories((previous) => [tempStory, ...previous]);
    setSelectedMedia(null);
    setCaption("");
    try {
      const stagedUri = await stageStoryMediaOrAlert(media.uri, "image");
      if (!stagedUri) {
        setOptimisticStories((previous) => previous.filter((item) => item.id !== tempStory.id));
        return;
      }
      const job = await enqueue({
        userId: user.id,
        uri: stagedUri,
        mimeType: media.mimeType,
        type: media.type,
        caption: tempStory.caption ?? "",
        privacy: mode,
        excludedUserIds: privacySettings.excludedUserIds,
        includedUserIds: privacySettings.includedUserIds,
        trimStart: 0,
        trimEnd: null,
      });
      optimisticJobIdsRef.current.set(tempStory.id, job.id);
    } catch {
      setOptimisticStories((previous) => previous.filter((item) => item.id !== tempStory.id));
      Alert.alert("No se pudo publicar", "No se pudo publicar el Estado. Inténtalo nuevamente.");
    } finally {
      submitLockRef.current = false;
    }
  };

  // Estados de texto: pasan por la MISMA cola persistente que fotos y vídeos (lib/story-upload-queue),
  // así comparten estado optimista, reintentos, detección de red e idempotencia por client_id.
  const publishTextStory = async () => {
    const text = textDraft.trim();
    if (!user || !text || isPublishingText || isUploading || submitLockRef.current) return;
    submitLockRef.current = true;
    setIsPublishingText(true);
    const mode = privacySettings.mode;
    const tempStory: StoryItem = {
      id: -Date.now(),
      user_id: user.id,
      media_url: null,
      media_type: "text",
      audio_url: null,
      audio_name: null,
      caption: null,
      visibility: storyVisibilityFromPrivacy(mode),
      privacy: mode,
      excluded_user_ids: privacySettings.excludedUserIds,
      included_user_ids: privacySettings.includedUserIds,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      user_name: "Mi estado",
      isOptimistic: true,
      text_content: text,
      text_background_color: textBackgroundColor,
      text_font_family: textFontFamily,
    };
    setOptimisticStories((previous) => [tempStory, ...previous]);
    try {
      const job = await enqueue({
        userId: user.id,
        uri: "",
        mimeType: "text/plain",
        type: "text",
        caption: "",
        privacy: mode,
        excludedUserIds: privacySettings.excludedUserIds,
        includedUserIds: privacySettings.includedUserIds,
        overlayText: text,
        textBackgroundColor,
        textFontFamily,
      });
      optimisticJobIdsRef.current.set(tempStory.id, job.id);
      setTextDraft("");
      setShowTextCreator(false);
    } catch {
      setOptimisticStories((previous) => previous.filter((item) => item.id !== tempStory.id));
      Alert.alert("No se pudo publicar", "No se pudo publicar el Estado. Inténtalo nuevamente.");
    } finally {
      submitLockRef.current = false;
      setIsPublishingText(false);
    }
  };

  // Tras reiniciar la app, los envíos que siguen en la cola vuelven a mostrarse como optimistas.
  useEffect(() => {
    if (!user) return;
    const mappedJobIds = new Set(optimisticJobIdsRef.current.values());
    const restored: StoryItem[] = [];
    for (const job of userUploadJobs) {
      if ((job.status !== "queued" && job.status !== "uploading") || mappedJobIds.has(job.id)) continue;
      const story: StoryItem = {
        id: -job.createdAt,
        user_id: user.id,
        media_url: job.type === "text" ? null : job.uri,
        media_type: job.type,
        audio_url: null,
        audio_name: null,
        caption: job.caption || null,
        visibility: storyVisibilityFromPrivacy(job.privacy === "public" ? "everyone" : "friends"),
        privacy: job.privacy,
        excluded_user_ids: job.excludedUserIds ?? [],
        included_user_ids: job.includedUserIds ?? [],
        created_at: new Date(job.createdAt).toISOString(),
        expires_at: new Date(job.createdAt + 24 * 60 * 60 * 1000).toISOString(),
        user_name: "Mi estado",
        isOptimistic: true,
        trim_start_sec: job.trimStart ?? 0,
        trim_end_sec: job.trimEnd ?? null,
        is_muted: job.isMuted ?? false,
        text_content: job.overlayText ?? null,
        text_background_color: job.textBackgroundColor ?? null,
        text_font_family: job.textFontFamily ?? null,
      };
      optimisticJobIdsRef.current.set(story.id, job.id);
      restored.push(story);
    }
    if (restored.length) setOptimisticStories((previous) => [...restored.filter((item) => !previous.some((story) => story.id === item.id)), ...previous]);
  }, [user, userUploadJobs]);

  // Cuando un envío termina, se concilia con el servidor sin esperar a Realtime.
  const completedJobIdsRef = useRef(new Set<string>());
  useEffect(() => {
    let newlyCompleted = false;
    for (const job of userUploadJobs) {
      if (job.status === "completed" && !completedJobIdsRef.current.has(job.id)) {
        completedJobIdsRef.current.add(job.id);
        newlyCompleted = true;
      }
    }
    if (newlyCompleted) scheduleStoriesRefreshRef.current();
  }, [userUploadJobs]);

  // ───────────────────────── Vistas, reacciones y respuestas ─────────────────────────
  const recordStoryView = useCallback(async (storyId: number) => {
    if (!user || storyId <= 0) return;
    markStoryViewed(storyId);
    const { error } = await supabase.from("story_views").insert({ story_id: storyId, viewer_id: user.id });
    if (error && error.code !== "23505") console.warn("Story view unavailable:", error.message);
  }, [user]);

  const loadReaction = useCallback(async (storyId: number) => {
    if (!user || storyId <= 0) return;
    const { data, error } = await supabase
      .from("story_reactions")
      .select("emoji")
      .eq("story_id", storyId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) {
      console.warn("Story reactions unavailable:", error.message);
      return;
    }
    setReactionByStory((previous) => ({ ...previous, [storyId]: data?.emoji ?? null }));
  }, [user]);

  const animateQuickReaction = (emoji: string) => {
    const id = Date.now() + Math.random();
    const translateY = new Animated.Value(0);
    const opacity = new Animated.Value(1);
    setFlyingEmojis((current) => [...current, { id, emoji, translateY, opacity }]);
    Animated.parallel([
      Animated.timing(translateY, { toValue: -140, duration: 900, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 900, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start(() => setFlyingEmojis((current) => current.filter((item) => item.id !== id)));
  };

  const toggleReaction = async (storyId: number, emoji: string) => {
    if (!user || activeGroup?.isSelf || storyId <= 0) return;
    const current = reactionByStory[storyId] ?? null;
    const next = current === emoji ? null : emoji;
    setReactionByStory((previous) => ({ ...previous, [storyId]: next }));
    if (next) {
      animateQuickReaction(next);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
    const result = next
      ? await supabase.from("story_reactions").upsert(
          { story_id: storyId, user_id: user.id, emoji: next },
          { onConflict: "story_id,user_id" },
        )
      : await supabase.from("story_reactions").delete().eq("story_id", storyId).eq("user_id", user.id);
    if (result.error) {
      setReactionByStory((previous) => ({ ...previous, [storyId]: current }));
      Alert.alert("No se pudo guardar la reacción", friendlyChatError(result.error));
      return;
    }
    // La reacción ya genera una actividad/notificación deduplicada en Supabase.
    // No insertamos otro mensaje de chat para evitar inflar el historial.
  };

  const isDuplicateStoryActivityError = (err: { code?: string; message?: string } | null | undefined) =>
    Boolean(err && (err.code === "23505" || err.message?.includes("activities_reaction_story_unique")));

  const showReplyToast = (message: string) => {
    setReplyToast(message);
    if (replyToastTimerRef.current) clearTimeout(replyToastTimerRef.current);
    replyToastTimerRef.current = setTimeout(() => setReplyToast(null), 1600);
  };

  const sendQuickReaction = async (emoji: string) => {
    if (!user || !activeGroup || activeGroup.isSelf || !activeStory || activeStory.id <= 0) return;
    animateQuickReaction(emoji);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const { error } = await supabase.from("direct_messages").insert({ sender_id: user.id, recipient_id: activeGroup.userId, body: emoji, story_id: activeStory.id, kind: "story_quick_reaction" });
    if (error && !isDuplicateStoryActivityError(error)) {
      Alert.alert("No se pudo enviar la reacción", friendlyChatError(error as { code?: string | null; message?: string | null }));
    }
  };

  const sendStoryReply = async () => {
    const body = storyReply.trim();
    if (!user || !activeGroup || activeGroup.isSelf || !body || !activeStory || activeStory.id <= 0) return;
    const { error } = await supabase.from("direct_messages").insert({ sender_id: user.id, recipient_id: activeGroup.userId, body, story_id: activeStory.id, kind: "story_reply" });
    if (error && !isDuplicateStoryActivityError(error)) {
      Alert.alert("No se pudo enviar la respuesta", friendlyChatError(error));
      return;
    }
    setStoryReply("");
    Keyboard.dismiss();
    showReplyToast("Respuesta enviada");
  };

  const loadViewerCount = useCallback(async (storyId: number) => {
    if (storyId <= 0) return;
    const { count, error } = await supabase.from("story_views").select("story_id", { count: "exact", head: true }).eq("story_id", storyId);
    if (!error) setViewerCountByStory((current) => ({ ...current, [storyId]: count ?? 0 }));
  }, []);

  const closeViewers = () => {
    setShowViewers(false);
  };

  // Solo la cabecera de la hoja cierra con deslizamiento: así la lista puede desplazarse sin cerrarse.
  const handleViewerSheetTouchStart = (event: { nativeEvent: { pageY: number } }) => {
    viewerSheetTouchStartY.current = event.nativeEvent.pageY;
  };

  const handleViewerSheetTouchEnd = (event: { nativeEvent: { pageY: number } }) => {
    const startY = viewerSheetTouchStartY.current;
    viewerSheetTouchStartY.current = null;
    if (startY === null) return;
    if (event.nativeEvent.pageY - startY > 40) closeViewers();
  };

  const stopEventPropagation = (event: { stopPropagation?: () => void }) => {
    event.stopPropagation?.();
  };

  const loadViewers = async (storyId: number) => {
    if (storyId <= 0) return;
    setIsLoadingViewers(true);
    setViewers([]);
    setShowViewers(true);
    try {
      const { data, error } = await supabase
        .from("story_views")
        .select("viewer_id, viewed_at")
        .eq("story_id", storyId)
        .order("viewed_at", { ascending: false });
      if (error) throw error;
      const uniqueRows = [...new Map(((data ?? []) as { viewer_id: string; viewed_at: string }[]).map((row) => [row.viewer_id, row])).values()];
      const ids = uniqueRows.map((row) => row.viewer_id);
      const [{ data: profiles }, { data: reactions }] = await Promise.all([
        ids.length ? supabase.rpc("get_visible_profiles", { p_ids: ids }) : Promise.resolve({ data: [] as { id: string; name: string | null; avatar_url: string | null }[] }),
        ids.length ? supabase.from("story_reactions").select("user_id, emoji").eq("story_id", storyId).in("user_id", ids) : Promise.resolve({ data: [] as { user_id: string; emoji: string }[] }),
      ]);
      const profileMap = new Map(((profiles ?? []) as { id: string; name: string | null; avatar_url: string | null }[]).map((profile) => [profile.id, profile]));
      const reactionMap = new Map(((reactions ?? []) as { user_id: string; emoji: string }[]).map((row) => [row.user_id, row.emoji]));
      setViewerCountByStory((current) => ({ ...current, [storyId]: uniqueRows.length }));
      setViewers(uniqueRows.map((row) => ({ viewer_id: row.viewer_id, viewed_at: row.viewed_at, name: profileMap.get(row.viewer_id)?.name?.trim() || "Usuario", avatar_url: profileMap.get(row.viewer_id)?.avatar_url ?? null, emoji: reactionMap.get(row.viewer_id) ?? null })));
    } catch (error) {
      Alert.alert("Vistas no disponibles", friendlyChatError(error as { code?: string | null; message?: string | null }));
    } finally {
      setIsLoadingViewers(false);
    }
  };

  const deleteStory = async (storyId: number) => {
    if (!user || storyId <= 0 || deleteFeedback) return;
    Alert.alert("Eliminar estado", "¿Quieres eliminar este estado?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Eliminar",
        style: "destructive",
        onPress: () => {
          void (async () => {
            setDeleteFeedback("deleting");
            await storyDeleteQueue.add(user.id, storyId);
            setPendingDeleteIds(storyDeleteQueue.pending(user.id));
            setGroupedStories((previous) => {
              const next = previous.map((group) => group.isSelf ? { ...group, stories: group.stories.filter((story) => story.id !== storyId) } : group).filter((group) => !group.isSelf || group.stories.length > 0);
              setCachedStoryGroups(next);
              return next;
            });
            const result = await storyDeleteQueue.flush(user.id);
            setPendingDeleteIds(storyDeleteQueue.pending(user.id));
            if (result.rejected.includes(storyId)) {
              setDeleteFeedback(null);
              Alert.alert("No se pudo eliminar", "El servidor rechazó el borrado. El estado se restauró.");
              await fetchStories();
              return;
            }
            setDeleteFeedback("deleted");
            const remaining = activeGroup?.stories.filter((story) => story.id !== storyId) ?? [];
            if (!viewer || remaining.length === 0) closeStoryViewer();
            else setViewer({ ...viewer, storyId: remaining[Math.min(activeStoryIndex, remaining.length - 1)].id });
            setTimeout(() => { setDeleteFeedback(null); }, 700);
            void fetchStories();
          })();
        },
      },
    ]);
  };

  // ───────────────────────── Progreso y reproducción ─────────────────────────
  useEffect(() => {
    const id = progress.addListener(({ value }) => { progressRef.current = value; });
    return () => progress.removeListener(id);
  }, [progress]);

  // Reinicia la barra al cambiar de estado (o al repetirlo). Se declara antes que el efecto que la anima.
  useEffect(() => {
    progress.stopAnimation();
    progress.setValue(0);
    progressRef.current = 0;
    videoAdvancedStoryRef.current = null;
  }, [activeStoryId, progress, replayNonce]);

  // Imágenes y texto: la barra avanza por tiempo y, al pausar (mantener pulsado, teclado, hoja de vistas,
  // app en segundo plano, carga), CONSERVA el progreso y continúa desde ahí. Los vídeos la mueven por su reloj.
  useEffect(() => {
    if (activeStoryId === null || isActiveVideo || progressPaused) {
      progress.stopAnimation();
      return;
    }
    const remaining = Math.max(0, 1 - progressRef.current) * activeDurationMs;
    const animation = Animated.timing(progress, { toValue: 1, duration: remaining, easing: Easing.linear, useNativeDriver: false });
    animation.start(({ finished }) => {
      if (finished) advanceRef.current();
    });
    return () => animation.stop();
  }, [activeDurationMs, activeStoryId, isActiveVideo, progress, progressPaused, replayNonce]);

  // Carga del contenido del estado visible, vista, reacción y contador.
  useEffect(() => {
    if (activeStoryId === null || !activeStory) return;
    const isCachedVideo = activeStory.media_type === "video" && Boolean(activeStory.media_url && resolvedVideoCache.has(activeStory.media_url));
    setIsStoryMediaLoading(
      (activeStory.media_type === "video" && !isCachedVideo)
      || (activeStory.media_type === "image" && Boolean(activeStory.media_url)),
    );
    setVideoMuted(false);
    setStoryReply("");
    const loadingFallback = activeStory.media_type === "text"
      ? null
      : setTimeout(() => setIsStoryMediaLoading(false), activeStory.media_type === "video" ? 12000 : 8000);
    if (activeStory.media_type === "text") setIsStoryMediaLoading(false);
    if (activeGroup && !activeGroup.isSelf) {
      void loadReaction(activeStoryId);
      void recordStoryView(activeStoryId);
    }
    if (activeGroup?.isSelf) void loadViewerCount(activeStoryId);
    return () => {
      if (loadingFallback) clearTimeout(loadingFallback);
    };
    // El ciclo de carga pertenece a una historia concreta; Realtime puede reemplazar
    // activeStory por otro objeto con el mismo id sin cambiar el contenido visible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStoryId]);

  // Precarga del siguiente estado para que el avance sea instantáneo.
  useEffect(() => {
    if (!viewer || !activeGroup) return;
    const upcoming = activeGroup.stories[activeStoryIndex + 1] ?? displayGroups.find((group) => group.userId === viewer.queue[viewer.queue.indexOf(viewer.userId) + 1])?.stories[0];
    if (!upcoming?.media_url || upcoming.id <= 0) return;
    const url = upcoming.media_url;
    if (upcoming.media_type === "image") {
      if (prefetchedStoryMediaRef.current.has(url)) return;
      void ExpoImage.prefetch(url, "memory-disk").then((ready) => { if (ready) prefetchedStoryMediaRef.current.add(url); }).catch(() => undefined);
    } else if (upcoming.media_type === "video" && !resolvedVideoCache.has(url)) {
      void resolveCachedVideoUri(url).then((resolved) => { resolvedVideoCache.set(url, resolved); }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStoryId]);

  const handleVideoTimeUpdate = useCallback((currentTime: number, duration: number) => {
    if (!activeStory || activeStory.media_type !== "video" || !duration || !Number.isFinite(duration) || isStoryMediaLoading) return;
    const trimStart = Math.max(0, activeStory.trim_start_sec ?? 0);
    const trimEnd = Math.min(duration, activeStory.trim_end_sec ?? duration);
    const visibleDuration = Math.max(trimEnd - trimStart, 0.1);
    progress.setValue(Math.min(1, Math.max(0, (currentTime - trimStart) / visibleDuration)));
    if (currentTime >= trimEnd - 0.15 && videoAdvancedStoryRef.current !== activeStory.id) {
      videoAdvancedStoryRef.current = activeStory.id;
      advanceRef.current();
    }
  }, [activeStory, isStoryMediaLoading, progress]);

  // Si el teclado se cierra por el sistema (atrás/gesto), el input no debe quedarse "enfocado" pausando el visor.
  useEffect(() => {
    const subscription = Keyboard.addListener("keyboardDidHide", () => {
      replyInputRef.current?.blur();
      setIsReplyFocused(false);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    Animated.timing(chromeOpacity, { toValue: isHolding ? 0 : 1, duration: 140, useNativeDriver: true }).start();
  }, [chromeOpacity, isHolding]);

  useEffect(() => {
    const storyId = activeStoryId;
    if (!storyId || storyId <= 0 || !user || !activeGroup?.isSelf) return;
    const channel = supabase.channel(`story-view-count-${user.id}-${storyId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "story_views", filter: `story_id=eq.${storyId}` }, () => void loadViewerCount(storyId))
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [activeGroup?.isSelf, activeStoryId, loadViewerCount, user]);

  // ───────────────────────── Gestos del visor (estilo WhatsApp) ─────────────────────────
  // Toque izquierdo/derecho = anterior/siguiente · mantener = pausa y oculta la interfaz ·
  // deslizar abajo = cerrar · deslizar arriba = ver quién lo vio (mío) o responder (ajeno) ·
  // deslizar a los lados = cambiar de contacto.
  const clearHoldTimer = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
  };

  const gestureHandlers = {
    grant: () => {
      clearHoldTimer();
      heldRef.current = false;
      gestureModeRef.current = "none";
      holdTimerRef.current = setTimeout(() => {
        heldRef.current = true;
        setIsHolding(true);
      }, HOLD_TO_PAUSE_MS);
    },
    move: (g: PanResponderGestureState) => {
      if (gestureModeRef.current === "none" && (Math.abs(g.dx) > 12 || Math.abs(g.dy) > 12)) {
        gestureModeRef.current = Math.abs(g.dy) > Math.abs(g.dx) ? "vertical" : "horizontal";
        if (!heldRef.current) clearHoldTimer();
        if (gestureModeRef.current === "vertical") setIsDragging(true);
      }
      if (gestureModeRef.current === "vertical" && g.dy > 0) dragY.setValue(g.dy);
    },
    release: (g: PanResponderGestureState) => {
      clearHoldTimer();
      const mode = gestureModeRef.current;
      const wasHeld = heldRef.current;
      gestureModeRef.current = "none";
      heldRef.current = false;
      setIsHolding(false);
      if (mode === "vertical") {
        setIsDragging(false);
        if (g.dy > 110 || (g.vy > 1 && g.dy > 40)) {
          Animated.timing(dragY, { toValue: screenHeight, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(() => {
            closeStoryViewer();
            dragY.setValue(0);
          });
          return;
        }
        Animated.spring(dragY, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
        if (g.dy < -70 || (g.vy < -0.8 && g.dy < -40)) {
          if (activeGroup?.isSelf && activeStory) void loadViewers(activeStory.id);
          else if (activeGroup && !activeGroup.isSelf) replyInputRef.current?.focus();
        }
        return;
      }
      if (mode === "horizontal") {
        if (g.dx < -60 || (g.vx < -0.5 && g.dx < -30)) moveToGroup(1);
        else if (g.dx > 60 || (g.vx > 0.5 && g.dx > 30)) moveToGroup(-1);
        return;
      }
      if (wasHeld) return;
      if (isKeyboardVisible) {
        Keyboard.dismiss();
        return;
      }
      if (g.x0 < screenWidth * 0.3) previousStory();
      else nextStory();
    },
    terminate: () => {
      clearHoldTimer();
      gestureModeRef.current = "none";
      heldRef.current = false;
      setIsHolding(false);
      setIsDragging(false);
      Animated.spring(dragY, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    },
  };
  const gestureRef = useRef(gestureHandlers);
  gestureRef.current = gestureHandlers;

  const panResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => gestureRef.current.grant(),
    onPanResponderMove: (_event, gestureState) => gestureRef.current.move(gestureState),
    onPanResponderRelease: (_event, gestureState) => gestureRef.current.release(gestureState),
    onPanResponderTerminate: () => gestureRef.current.terminate(),
  })).current;

  // ───────────────────────── Lista (estilo pestaña Estados de WhatsApp) ─────────────────────────
  const handleSelfRowPress = () => {
    if (failedUpload) {
      const buttons: { text: string; style?: "cancel" | "destructive"; onPress?: () => void }[] = [
        { text: "Descartar", style: "destructive", onPress: () => void remove(failedUpload.id) },
        { text: "Cancelar", style: "cancel" },
      ];
      if (failedUpload.retryable !== false) {
        buttons.unshift({ text: "Reintentar", onPress: () => void retry(failedUpload.id) });
      }
      Alert.alert("No se pudo publicar", failedUpload.error || "Inténtalo de nuevo.", buttons);
      return;
    }
    if (selfGroup && selfGroup.stories.some((story) => story.id > 0)) {
      openViewer(selfGroup, { preferUnseen: false });
      return;
    }
    openComposeSheet();
  };

  const renderSelfRow = () => {
    const hasRealStories = Boolean(selfGroup?.stories.some((story) => story.id > 0));
    const latest = selfGroup?.stories[selfGroup.stories.length - 1];
    const ringGroup: GroupedStoryUser = selfGroup ?? { userId: user?.id ?? "self", userName: "Mi estado", avatarUrl: selfAvatarUrl, isSelf: true, stories: [], latestCreatedAt: new Date().toISOString() };
    const hasFailure = Boolean(failedUpload);
    const subtitle = hasFailure
      ? "No se pudo publicar · Toca para reintentar"
      : activeUpload
        ? `${activeUpload.status === "queued" ? "En cola" : "Subiendo"}… ${Math.round(activeUpload.progress * 100)}%`
        : hasRealStories && latest
          ? formatStoryAge(latest.created_at, nowTick)
          : "Toca para añadir una actualización";
    return (
      <Pressable
        onPress={handleSelfRowPress}
        onLongPress={openComposeSheet}
        accessibilityRole="button"
        accessibilityLabel="Mi estado"
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 10, opacity: pressed ? 0.7 : 1 })}
      >
        <View style={{ position: "relative" }}>
          <SegmentedStoryRing
            stories={ringGroup.stories}
            preview={latest}
            avatarUrl={ringGroup.avatarUrl ?? selfAvatarUrl}
            initial={(user?.name?.[0] ?? "Y").toUpperCase()}
            colors={colors}
            viewedStoryIds={viewedStoryIds}
            empty={!hasRealStories && !activeUpload && !hasFailure}
            failed={hasFailure}
            uploading={Boolean(activeUpload)}
          />
          <Pressable
            onPress={(event) => {
              stopEventPropagation(event);
              if (hasFailure) { handleSelfRowPress(); return; }
              openComposeSheet();
            }}
            accessibilityRole="button"
            accessibilityLabel="Añadir estado"
            hitSlop={10}
            style={{ position: "absolute", right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: hasFailure ? colors.error : colors.primary, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.background }}
          >
            <IconSymbol name={hasFailure ? "xmark" : "plus"} size={12} color="#FFFFFF" />
          </Pressable>
        </View>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: "700", color: colors.foreground }}>Mi estado</Text>
          <Text numberOfLines={1} style={{ marginTop: 2, fontSize: 13, color: hasFailure ? colors.error : colors.muted }}>{subtitle}</Text>
          {activeUpload ? (
            <View style={{ marginTop: 6, height: 3, borderRadius: 2, overflow: "hidden", backgroundColor: `${colors.border}99` }}>
              <View style={{ height: "100%", width: `${Math.round(Math.min(1, Math.max(0.03, activeUpload.progress)) * 100)}%`, backgroundColor: colors.primary }} />
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const renderFriendRow = (group: GroupedStoryUser, viewedSection: boolean) => {
    const latest = group.stories[group.stories.length - 1];
    return (
      <Pressable
        key={`status-${group.userId}`}
        onPress={() => openViewer(group, { preferUnseen: true })}
        accessibilityRole="button"
        accessibilityLabel={`Ver estados de ${group.userName}`}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 10, opacity: pressed ? 0.7 : 1 })}
      >
        <SegmentedStoryRing stories={group.stories} avatarUrl={group.avatarUrl} initial={(group.userName[0] ?? "?").toUpperCase()} colors={colors} viewedStoryIds={viewedStoryIds} />
        <View style={{ flex: 1, borderBottomWidth: 0.5, borderBottomColor: `${colors.border}88`, paddingBottom: 12, marginBottom: -12 }}>
          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: viewedSection ? "600" : "700", color: viewedSection ? colors.muted : colors.foreground }}>{group.userName}</Text>
          <Text numberOfLines={1} style={{ marginTop: 2, fontSize: 13, color: colors.muted }}>{latest ? formatStoryAge(latest.created_at, nowTick) : ""}</Text>
        </View>
      </Pressable>
    );
  };

  const sectionTitle = (label: string) => (
    <Text style={{ marginTop: 18, marginBottom: 4, fontSize: 13, fontWeight: "700", color: colors.muted }}>{label}</Text>
  );

  // ───────────────────────── Barra horizontal (Inicio) ─────────────────────────
  const renderBarItem = (key: string, label: string, ring: React.ReactNode, onPress: () => void, caption?: string) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ width: 72, alignItems: "center", opacity: pressed ? 0.7 : 1 })}>
      {ring}
      <Text numberOfLines={1} style={{ marginTop: 6, fontSize: 12, color: colors.foreground }}>{label}</Text>
      {caption ? <Text numberOfLines={1} style={{ fontSize: 11, color: colors.muted }}>{caption}</Text> : null}
    </Pressable>
  );

  const renderBar = () => {
    const hasRealStories = Boolean(selfGroup?.stories.some((story) => story.id > 0));
    const caption = failedUpload ? "Reintentar" : activeUpload ? `${Math.round(activeUpload.progress * 100)}%` : undefined;
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
        {renderBarItem("self", "Tu historia", (
          <View>
            <SegmentedStoryRing stories={selfGroup?.stories ?? []} preview={selfGroup?.stories[selfGroup.stories.length - 1]} avatarUrl={selfGroup?.avatarUrl ?? selfAvatarUrl} initial={(user?.name?.[0] ?? "Y").toUpperCase()} colors={colors} viewedStoryIds={viewedStoryIds} empty={!hasRealStories} failed={Boolean(failedUpload)} uploading={!hasRealStories} size={64} />
            <Pressable onPress={failedUpload ? handleSelfRowPress : openComposeSheet} accessibilityRole="button" accessibilityLabel="Añadir estado" hitSlop={10} style={{ position: "absolute", right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.background }}>
              <IconSymbol name={failedUpload ? "xmark" : "plus"} size={12} color="#FFFFFF" />
            </Pressable>
          </View>
        ), handleSelfRowPress, caption)}
        {[...recentFriendGroups, ...viewedFriendGroups].map((group) =>
          renderBarItem(group.userId, group.userName.split(" ")[0], (
            <SegmentedStoryRing stories={group.stories} avatarUrl={group.avatarUrl} initial={(group.userName[0] ?? "?").toUpperCase()} colors={colors} viewedStoryIds={viewedStoryIds} size={64} />
          ), () => openViewer(group, { preferUnseen: true })),
        )}
      </ScrollView>
    );
  };

  // ───────────────────────── Render ─────────────────────────
  const barProgressWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });
  const dragScale = dragY.interpolate({ inputRange: [0, 400], outputRange: [1, 0.86], extrapolate: "clamp" });
  const backdropOpacity = dragY.interpolate({ inputRange: [0, 320], outputRange: [1, 0.15], extrapolate: "clamp" });
  const enterTranslateX = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [enterDirRef.current * 48, 0] });
  const enterOpacity = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0.25, 1] });
  const topBarsOffset = insets.top + 8;
  const footerBottom = isKeyboardVisible ? viewerOverlap + 8 : Math.max(insets.bottom + 10, 20);
  const activeFont = resolveStoryFont(activeStory?.text_font_family);

  // Dentro del compositor o del editor, el selector va anidado (iOS no apila dos Modales hermanos).
  const privacyModal = (
    <StoryPrivacySettingsModal userId={user?.id} visible={storyPrivacy.visible} settings={privacySettings} onClose={storyPrivacy.close} onSaved={storyPrivacy.setSettings} />
  );
  const privacyRestricted = privacySettings.mode === "friends_except" || privacySettings.mode === "only_share_with";

  const Container = bar || viewerOnly ? View : ScreenContainer;

  return (
    <Container {...(bar || viewerOnly ? {} : { className: embedded ? "flex-1" : "px-5 pt-3" })}>
      {viewerOnly ? null : bar ? renderBar() : (
      <ScrollView contentContainerStyle={{ paddingBottom: embedded ? 32 : 120 }} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} tintColor={colors.primary} colors={[colors.primary]} />}>
        <View className="mb-3 flex-row items-start justify-between">
          <View>
            {!embedded ? <Text className="text-2xl font-black text-foreground">Estados</Text> : null}
            {!embedded ? <Text className="text-xs text-muted">Comparte momentos que desaparecen en 24 horas</Text> : null}
            {embedded ? <Text className="text-base font-black text-foreground">Estados</Text> : null}
          </View>
          <Pressable onPress={storyPrivacy.open} accessibilityRole="button" accessibilityLabel="Configurar privacidad global de Estados" style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
            <IconSymbol name="gear" size={22} color={colors.primary} />
          </Pressable>
        </View>

        {renderSelfRow()}

        {loadError ? (
          <Pressable onPress={() => void handleRefresh()} accessibilityRole="button" accessibilityLabel="Reintentar cargar estados" style={{ marginTop: 10, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, borderColor: `${colors.error}55`, backgroundColor: `${colors.error}12` }}>
            <Text style={{ fontSize: 13, color: colors.foreground }}>{loadError}</Text>
            <Text style={{ marginTop: 2, fontSize: 13, fontWeight: "700", color: colors.primary }}>Reintentar</Text>
          </Pressable>
        ) : null}

        {isLoading ? (
          <View accessibilityLabel="Cargando estados" style={{ marginTop: 22, gap: 18 }}>
            {[0, 1, 2].map((index) => (
              <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: `${colors.border}66` }} />
                <View style={{ flex: 1, gap: 8 }}>
                  <View style={{ width: "45%", height: 12, borderRadius: 6, backgroundColor: `${colors.border}66` }} />
                  <View style={{ width: "28%", height: 10, borderRadius: 5, backgroundColor: `${colors.border}44` }} />
                </View>
              </View>
            ))}
          </View>
        ) : (
          <>
            {recentFriendGroups.length > 0 ? sectionTitle("Recientes") : null}
            {recentFriendGroups.map((group) => renderFriendRow(group, false))}
            {viewedFriendGroups.length > 0 ? sectionTitle("Vistos") : null}
            {viewedFriendGroups.map((group) => renderFriendRow(group, true))}
            {friendGroups.length === 0 && !loadError ? (
              <View style={{ marginTop: 40, alignItems: "center", paddingHorizontal: 24 }}>
                <Text style={{ textAlign: "center", fontSize: 15, fontWeight: "700", color: colors.foreground }}>No hay actualizaciones recientes</Text>
                <Text style={{ marginTop: 6, textAlign: "center", fontSize: 13, color: colors.muted }}>Cuando tus amigos publiquen estados, los verás aquí.</Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      )}

      {!embedded && !bar ? (
        <View pointerEvents="box-none" style={{ position: "absolute", right: 4, bottom: 20, alignItems: "center", gap: 14 }}>
          <Pressable onPress={() => chooseComposeOption("text")} accessibilityRole="button" accessibilityLabel="Crear estado de texto" style={{ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 4 }}>
            <Text style={{ fontSize: 20 }}>✏️</Text>
          </Pressable>
          <Pressable onPress={() => chooseComposeOption("camera")} accessibilityRole="button" accessibilityLabel="Abrir cámara para un estado" style={{ width: 58, height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 6 }}>
            <Text style={{ fontSize: 24 }}>📷</Text>
          </Pressable>
        </View>
      ) : null}

      {!selectedMedia && !videoEditor ? privacyModal : null}

      {/* Hoja para elegir cómo crear un estado */}
      <Modal visible={showComposeSheet} transparent animationType="fade" onRequestClose={() => setShowComposeSheet(false)}>
        <View style={{ flex: 1, justifyContent: "flex-end" }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setShowComposeSheet(false)} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.55)" }} />
          <View style={{ borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 10, paddingBottom: Math.max(insets.bottom + 12, 24), backgroundColor: colors.surface }}>
            <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 14, backgroundColor: `${colors.border}` }} />
            <Text style={{ fontSize: 17, fontWeight: "800", color: colors.foreground, marginBottom: 6 }}>Nuevo estado</Text>
            {([
              { key: "camera", emoji: "📷", label: "Cámara", hint: "Foto o vídeo al momento" },
              { key: "gallery", emoji: "🖼️", label: "Galería", hint: "Elige una foto o un vídeo" },
              { key: "text", emoji: "✏️", label: "Texto", hint: "Escribe sobre un fondo de color" },
            ] as const).map((option) => (
              <Pressable key={option.key} onPress={() => chooseComposeOption(option.key)} accessibilityRole="button" accessibilityLabel={option.label} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12, opacity: pressed ? 0.6 : 1 })}>
                <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: `${colors.primary}22` }}>
                  <Text style={{ fontSize: 20 }}>{option.emoji}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: colors.foreground }}>{option.label}</Text>
                  <Text style={{ fontSize: 12, color: colors.muted }}>{option.hint}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>

      {/* Creador de estado de texto */}
      <Modal visible={showTextCreator} animationType="fade" presentationStyle="fullScreen" onRequestClose={() => setShowTextCreator(false)}>
        <KeyboardSafeView modal gap={8} style={{ backgroundColor: textBackgroundColor, paddingTop: Math.max(insets.top, 16), paddingBottom: isKeyboardVisible ? 8 : Math.max(insets.bottom, 16) }}>
          <View className="flex-row items-center justify-between px-5">
            <Pressable onPress={() => setShowTextCreator(false)} accessibilityRole="button" accessibilityLabel="Volver" style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><IconSymbol name="chevron.left" size={24} color="#FFFFFF" /></Pressable>
            <Pressable onPress={() => setTextFontFamily((current) => TEXT_STORY_FONTS[(TEXT_STORY_FONTS.indexOf(current) + 1) % TEXT_STORY_FONTS.length])} accessibilityRole="button" accessibilityLabel="Cambiar tipografía" style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: "rgba(0,0,0,0.22)" }}><Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 18 }}>T</Text></Pressable>
          </View>
          <View className="flex-1 items-center justify-center px-8">
            <TextInput value={textDraft} onChangeText={setTextDraft} maxLength={500} multiline autoFocus placeholder="Escribe un estado…" placeholderTextColor="rgba(255,255,255,0.65)" style={{ width: "100%", color: "#FFFFFF", fontFamily: resolveStoryFont(textFontFamily), fontSize: storyTextFontSize(textDraft.length), fontWeight: "800", textAlign: "center", maxHeight: 280 }} />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, alignItems: "center", paddingRight: 12 }} style={{ flex: 1 }}>
              {TEXT_STORY_BACKGROUNDS.map((color) => (
                <Pressable key={color} onPress={() => setTextBackgroundColor(color)} accessibilityRole="button" accessibilityLabel={`Fondo ${color}`} hitSlop={6} style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: color, borderWidth: color === textBackgroundColor ? 3 : 2, borderColor: color === textBackgroundColor ? "#FFFFFF" : "rgba(255,255,255,0.45)" }} />
              ))}
            </ScrollView>
            <Pressable onPress={() => void publishTextStory()} disabled={!textDraft.trim() || isPublishingText || isUploading} accessibilityRole="button" accessibilityLabel="Publicar estado de texto" style={{ width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: "#17120E", opacity: textDraft.trim() && !isPublishingText && !isUploading ? 1 : 0.5 }}>
              {isPublishingText ? <ActivityIndicator color="#FFFFFF" /> : <IconSymbol name="paperplane.fill" size={22} color="#FFFFFF" />}
            </Pressable>
          </View>
        </KeyboardSafeView>
      </Modal>

      {/* Compositor de foto */}
      <Modal visible={Boolean(selectedMedia)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => (isCropping ? setIsCropping(false) : setSelectedMedia(null))}>
        <KeyboardSafeView modal style={{ backgroundColor: "#000000" }}>
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
            {selectedMedia ? <ExpoImage source={{ uri: selectedMedia.uri }} style={{ width: "100%", height: "100%" }} contentFit="contain" cachePolicy="disk" /> : null}
          </View>
          <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0.62)", "rgba(0,0,0,0)"]} style={{ position: "absolute", top: 0, left: 0, right: 0, height: 180 }} />
          <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0)", "rgba(0,0,0,0.84)"]} style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 240 }} />
          <View style={{ zIndex: 10, paddingTop: Math.max(insets.top + 8, 20), paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Pressable onPress={() => setSelectedMedia(null)} accessibilityRole="button" accessibilityLabel="Volver" style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}><IconSymbol name="chevron.left" size={24} color="#FFFFFF" /></Pressable>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable onPress={() => void rotateSelected()} disabled={isEditingImage} accessibilityRole="button" accessibilityLabel="Girar imagen" style={toolStyle}>
                <Ionicons name="refresh-outline" size={22} color="#FFFFFF" />
              </Pressable>
              <Pressable onPress={() => setIsCropping(true)} disabled={isEditingImage} accessibilityRole="button" accessibilityLabel="Recortar imagen" style={toolStyle}>
                <Ionicons name="crop-outline" size={22} color="#FFFFFF" />
              </Pressable>
              <Pressable onPress={storyPrivacy.open} accessibilityRole="button" accessibilityLabel={privacyRestricted ? "Privacidad: restringida" : "Privacidad del estado"} style={[toolStyle, privacyRestricted && { backgroundColor: colors.primary }]}>
                <Ionicons name={privacyRestricted ? "lock-closed" : "lock-open-outline"} size={22} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>
          <View style={{ zIndex: 10, marginTop: "auto", paddingHorizontal: 14, paddingBottom: isKeyboardVisible ? 12 : Math.max(insets.bottom + 12, 24), paddingTop: 12, flexDirection: "row", alignItems: "center", gap: 10 }}>
            <TextInput value={caption} onChangeText={setCaption} placeholder="Añade un comentario…" placeholderTextColor="rgba(255,255,255,0.65)" maxLength={200} multiline style={{ maxHeight: 110, paddingVertical: 12, flex: 1, minHeight: 48, borderRadius: 24, paddingHorizontal: 18, color: "#FFFFFF", fontSize: 15, backgroundColor: "rgba(28,28,30,0.88)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" }} />
            <Pressable onPress={() => void publishStory()} disabled={isUploading} accessibilityRole="button" accessibilityLabel="Publicar estado" style={{ width: 50, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, opacity: isUploading ? 0.6 : 1 }}><IconSymbol name="paperplane.fill" size={21} color="#FFFFFF" /></Pressable>
          </View>
          {isCropping && selectedMedia ? (
            <StoryCropEditor uri={selectedMedia.uri} onCancel={() => setIsCropping(false)} onDone={(uri) => { replaceSelectedImage(uri); setIsCropping(false); }} />
          ) : null}
          {selectedMedia ? privacyModal : null}
        </KeyboardSafeView>
      </Modal>

      {/* Visor inmersivo */}
      <Modal visible={activeGroup !== null && activeStory !== null} animationType="fade" transparent statusBarTranslucent onRequestClose={closeStoryViewer}>
        {activeGroup && activeStory ? (
          <View ref={viewerRef} onLayout={onViewerLayout} style={{ flex: 1 }}>
            <Animated.View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#000000", opacity: backdropOpacity }} />
            <Animated.View style={{ flex: 1, backgroundColor: "#000000", opacity: enterOpacity, transform: [{ translateY: dragY }, { translateX: enterTranslateX }, { scale: dragScale }] }}>
              {/* Contenido */}
              <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 1, alignItems: "center", justifyContent: "center" }}>
                {activeStory.media_type === "video" && activeStory.media_url ? (
                  <>
                    <StoryVideo key={`story-video-${activeStory.id}-${replayNonce}`} uri={activeStory.media_url} muted={videoMuted || Boolean(activeStory.is_muted)} paused={playbackPaused} trimStart={activeStory.trim_start_sec ?? 0} trimEnd={activeStory.trim_end_sec} onReady={() => setIsStoryMediaLoading(false)} onTimeUpdate={handleVideoTimeUpdate} />
                    {activeStory.text_content ? <View style={{ position: "absolute", left: 24, right: 24, top: "42%", alignItems: "center" }}><Text style={{ color: "#FFFFFF", fontSize: 26, fontWeight: "800", textAlign: "center", textShadowColor: "rgba(0,0,0,0.7)", textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6 }}>{activeStory.text_content}</Text></View> : null}
                  </>
                ) : activeStory.media_type === "text" ? (
                  <View style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center", paddingHorizontal: 32, backgroundColor: activeStory.text_background_color || colors.primary }}>
                    <Text style={{ color: "#FFFFFF", fontFamily: activeFont, fontSize: storyTextFontSize(activeStory.text_content?.length ?? 0), fontWeight: "800", textAlign: "center" }}>{activeStory.text_content}</Text>
                  </View>
                ) : activeStory.media_url ? (
                  <ExpoImage key={`story-image-${activeStory.id}`} source={{ uri: activeStory.media_url }} style={{ width: "100%", height: "100%" }} contentFit="contain" cachePolicy="disk" transition={0} onLoad={() => { setIsStoryMediaLoading(false); setFailedMediaStoryId(null); }} onError={() => { setIsStoryMediaLoading(false); setFailedMediaStoryId(activeStory.id); }} />
                ) : null}
                {failedMediaStoryId === activeStory.id && activeStory.media_type === "image" ? <Text style={{ position: "absolute", color: "rgba(255,255,255,0.8)", fontSize: 14, fontWeight: "600" }}>No se pudo cargar el estado</Text> : null}
                {isStoryMediaLoading ? <View style={{ position: "absolute", alignItems: "center", justifyContent: "center" }}><ActivityIndicator color="#FFFFFF" size="large" /></View> : null}
              </View>

              <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0.7)", "rgba(0,0,0,0)"]} style={{ position: "absolute", top: 0, left: 0, right: 0, height: 170, zIndex: 2 }} />
              <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0)", "rgba(0,0,0,0.72)"]} style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 230, zIndex: 2 }} />

              {/* Capa de gestos: debajo de los controles, encima del contenido */}
              <View {...panResponder.panHandlers} accessibilityLabel="Zona de gestos del estado" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 3 }} />

              {/* Barras de progreso */}
              <Animated.View pointerEvents="none" style={{ position: "absolute", top: topBarsOffset, left: 10, right: 10, zIndex: 5, flexDirection: "row", gap: 4, opacity: chromeOpacity }}>
                {activeGroup.stories.map((story, index) => {
                  const isPassed = index < activeStoryIndex;
                  const isCurrent = index === activeStoryIndex;
                  return (
                    <View key={story.id} style={{ flex: 1, height: 3, overflow: "hidden", borderRadius: 2, backgroundColor: "rgba(255,255,255,0.32)" }}>
                      {isCurrent
                        ? <Animated.View style={{ height: "100%", width: barProgressWidth, backgroundColor: "#FFFFFF" }} />
                        : <View style={{ height: "100%", width: isPassed ? "100%" : "0%", backgroundColor: "#FFFFFF" }} />}
                    </View>
                  );
                })}
              </Animated.View>

              {/* Cabecera */}
              <Animated.View pointerEvents="box-none" style={{ position: "absolute", top: topBarsOffset + 12, left: 4, right: 8, zIndex: 5, flexDirection: "row", alignItems: "center", justifyContent: "space-between", opacity: chromeOpacity }}>
                <View pointerEvents="box-none" style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                  <Pressable onPress={closeStoryViewer} hitSlop={8} accessibilityRole="button" accessibilityLabel="Cerrar estados" style={{ minWidth: 40, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
                    <IconSymbol name="chevron.left" size={24} color="#FFFFFF" />
                  </Pressable>
                  <View style={{ width: 38, height: 38, borderRadius: 19, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: colors.primary }}>
                    {activeGroup.avatarUrl ? (
                      <ExpoImage source={avatarSource(activeGroup.avatarUrl)} style={{ width: 38, height: 38, borderRadius: 19 }} contentFit="cover" cachePolicy={AVATAR_CACHE_POLICY} />
                    ) : (
                      <Text style={{ color: "#FFFFFF", fontWeight: "800" }}>{activeGroup.userName[0]?.toUpperCase() ?? "?"}</Text>
                    )}
                  </View>
                  <View pointerEvents="none" style={{ marginLeft: 10, flexShrink: 1 }}>
                    <Text numberOfLines={1} style={{ color: "#FFFFFF", fontSize: 15, fontWeight: "800" }}>{activeGroup.userName}</Text>
                    <Text style={{ color: "rgba(255,255,255,0.78)", fontSize: 12 }}>{formatStoryAge(activeStory.created_at, nowTick)}</Text>
                  </View>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  {activeStory.media_type === "video" ? <Pressable onPress={() => setVideoMuted((muted) => !muted)} hitSlop={8} accessibilityRole="button" accessibilityLabel={videoMuted ? "Activar sonido" : "Silenciar vídeo"} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><IconSymbol name={videoMuted ? "speaker.slash.fill" : "speaker.wave.2.fill"} size={20} color="#FFFFFF" /></Pressable> : null}
                  {activeGroup.isSelf && activeStory.id > 0 ? (
                    <Pressable onPress={() => void deleteStory(activeStory.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Eliminar estado" style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
                      <IconSymbol name="trash.fill" size={20} color="#FF6B6B" />
                    </Pressable>
                  ) : null}
                </View>
              </Animated.View>

              {/* Reacciones flotantes */}
              <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 130, alignItems: "center", zIndex: 6 }}>
                {flyingEmojis.map((item) => <Animated.Text key={item.id} style={{ position: "absolute", fontSize: 38, transform: [{ translateY: item.translateY }], opacity: item.opacity }}>{item.emoji}</Animated.Text>)}
              </View>

              {replyToast ? (
                <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: footerBottom + 70, alignItems: "center", zIndex: 6 }}>
                  <View style={{ borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: "rgba(40,40,40,0.92)" }}>
                    <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "700" }}>{replyToast}</Text>
                  </View>
                </View>
              ) : null}

              {/* Pie: leyenda + responder / vistas */}
              <Animated.View pointerEvents="box-none" style={{ position: "absolute", left: 14, right: 14, bottom: footerBottom, zIndex: 5, opacity: chromeOpacity }}>
                {activeStory.caption ? <Text pointerEvents="none" style={{ marginBottom: 12, paddingHorizontal: 10, color: "#FFFFFF", textAlign: "center", fontSize: 15, fontWeight: "600", textShadowColor: "rgba(0,0,0,0.6)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 }}>{activeStory.caption}</Text> : null}
                {activeGroup.isSelf ? (
                  <View style={{ alignItems: "center" }}>
                    <Pressable onPress={(event) => { stopEventPropagation(event); void loadViewers(activeStory.id); }} disabled={activeStory.id <= 0} accessibilityRole="button" accessibilityLabel="Ver quién vio este estado" style={{ minWidth: 180, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 24, paddingHorizontal: 18, backgroundColor: "rgba(0,0,0,0.6)", opacity: activeStory.id <= 0 ? 0.5 : 1 }}>
                      <IconSymbol name="eye" size={17} color="#FFFFFF" />
                      <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "800" }}>{activeStory.id <= 0 ? "Publicando…" : `Visto por ${viewerCountByStory[activeStory.id] ?? 0}`}</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={{ flex: 1, minHeight: 46, flexDirection: "row", alignItems: "center", borderRadius: 24, paddingLeft: 16, paddingRight: 6, backgroundColor: "rgba(0,0,0,0.6)", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)" }}>
                      <TextInput ref={replyInputRef} value={storyReply} onChangeText={setStoryReply} placeholder="Responder" placeholderTextColor="rgba(255,255,255,0.7)" style={{ flex: 1, minHeight: 40, color: "#FFFFFF", fontSize: 14 }} returnKeyType="send" maxLength={500} onFocus={() => setIsReplyFocused(true)} onBlur={() => setIsReplyFocused(false)} onSubmitEditing={() => void sendStoryReply()} />
                      {storyReply.trim() ? (
                        <Pressable onPress={(event) => { stopEventPropagation(event); void sendStoryReply(); }} hitSlop={6} accessibilityRole="button" accessibilityLabel="Enviar respuesta" style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary }}>
                          <IconSymbol name="paperplane.fill" size={16} color="#FFFFFF" />
                        </Pressable>
                      ) : (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 1 }}>
                          {["😍", "😂", "😮"].map((emoji) => <Pressable key={emoji} onPress={(event) => { stopEventPropagation(event); void sendQuickReaction(emoji); }} hitSlop={5} accessibilityRole="button" accessibilityLabel={`Reaccionar ${emoji}`} style={{ padding: 5 }}><Text style={{ fontSize: 19 }}>{emoji}</Text></Pressable>)}
                        </View>
                      )}
                    </View>
                    <Pressable onPress={(event) => { stopEventPropagation(event); void toggleReaction(activeStory.id, "❤️"); }} accessibilityRole="button" accessibilityLabel="Me gusta" style={{ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: reactionByStory[activeStory.id] === "❤️" ? "#2F80ED" : "rgba(0,0,0,0.6)" }}>
                      <IconSymbol name="heart.fill" size={21} color="#FFFFFF" />
                    </Pressable>
                  </View>
                )}
              </Animated.View>
            </Animated.View>
          </View>
        ) : null}
      </Modal>

      {deleteFeedback ? (
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", zIndex: 100 }}>
          <View style={{ minWidth: 170, alignItems: "center", borderRadius: 20, paddingHorizontal: 24, paddingVertical: 20, backgroundColor: "rgba(20,20,20,0.92)" }}>
            {deleteFeedback === "deleting" ? <ActivityIndicator color="#FFFFFF" style={{ marginBottom: 10 }} /> : <IconSymbol name="checkmark.circle.fill" size={26} color="#FFFFFF" />}
            <Text style={{ color: "#FFFFFF", fontSize: 15, fontWeight: "800" }}>{deleteFeedback === "deleting" ? "Eliminando" : "Eliminado"}</Text>
          </View>
        </View>
      ) : null}

      {/* Quién vio el estado */}
      <Modal visible={showViewers} transparent animationType="slide" onRequestClose={closeViewers}>
        <View className="flex-1 justify-end">
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar vistas del Estado" onPress={closeViewers} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.7)" }} />
          <View className="max-h-[70%] rounded-t-3xl px-6 pb-6" style={{ backgroundColor: colors.surface }}>
            <View onTouchStart={handleViewerSheetTouchStart} onTouchEnd={handleViewerSheetTouchEnd} style={{ paddingTop: 10 }}>
              <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 12, backgroundColor: colors.border }} />
              <View className="mb-3 flex-row items-center justify-between">
                <View>
                  <Text className="text-lg font-black text-foreground">Vistas del Estado</Text>
                  <Text className="text-xs text-muted">{viewers.length} persona{viewers.length === 1 ? "" : "s"} lo ha visto</Text>
                </View>
                <Pressable onPress={(event) => { stopEventPropagation(event); closeViewers(); }} className="p-2" accessibilityRole="button" accessibilityLabel="Cerrar">
                  <IconSymbol name="xmark" size={22} color={colors.muted} />
                </Pressable>
              </View>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              {isLoadingViewers ? (
                <View style={{ paddingVertical: 32, alignItems: "center" }}><ActivityIndicator color={colors.primary} /><Text className="mt-3 text-sm text-muted">Cargando vistas…</Text></View>
              ) : viewers.length === 0 ? (
                <Text className="py-8 text-center text-sm text-muted">Todavía nadie ha abierto este Estado.</Text>
              ) : viewers.map((viewerRow) => (
                <View key={viewerRow.viewer_id} className="mb-3 flex-row items-center gap-3 rounded-2xl border p-3" style={{ borderColor: colors.border }}>
                  {viewerRow.avatar_url ? (
                    <ExpoImage source={avatarSource(viewerRow.avatar_url)} style={{ width: 40, height: 40, borderRadius: 20 }} className="h-10 w-10 rounded-full" contentFit="cover" cachePolicy={AVATAR_CACHE_POLICY} />
                  ) : (
                    <View className="h-10 w-10 items-center justify-center rounded-full" style={{ backgroundColor: colors.primary }}>
                      <Text className="font-bold text-white">{viewerRow.name[0]?.toUpperCase() ?? "?"}</Text>
                    </View>
                  )}
                  <View className="flex-1">
                    <Text className="text-sm font-bold text-foreground">{viewerRow.name}</Text>
                    <Text className="text-xs text-muted">{formatStoryAge(viewerRow.viewed_at, nowTick)}</Text>
                  </View>
                  {viewerRow.emoji ? <Text style={{ fontSize: 20 }}>{viewerRow.emoji}</Text> : <IconSymbol name="checkmark.circle.fill" size={18} color={colors.success} />}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {videoEditor ? (
        <StoryVideoEditor
          onPrivacyPress={storyPrivacy.open}
          privacyRestricted={privacyRestricted}
          extraOverlay={privacyModal}
          visible
          uri={videoEditor.uri}
          durationMs={videoEditor.durationMs}
          fileSizeBytes={videoEditor.fileSizeBytes}
          initialStartMs={0}
          initialEndMs={Math.min(videoEditor.durationMs, 90_000)}
          autoTrimBanner={videoEditor.autoTrimBanner}
          onCancel={() => { void removeStagedStoryMedia(videoEditor.uri); setVideoEditor(null); }}
          onPublish={(r) => void publishFromVideoEditor(r)}
        />
      ) : null}
    </Container>
  );
}
