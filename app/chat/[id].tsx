import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Animated,
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { useAuth } from "@/hooks/use-auth";
import { useAppRefresh } from "@/lib/app-refresh";
import { useColors } from "@/hooks/use-colors";
import { supabase } from "@/lib/supabase";
import { Image } from "expo-image";
import { dismissChatNotificationsForPeer, setActiveChatId } from "@/lib/push-notifications";
import { friendlyChatError } from "@/lib/chat-errors";
import { MutationQueue } from "@/lib/mutation-queue";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialIcons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Location from "expo-location";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { chatMediaLocalUri, resolveCachedChatAudio, resolveCachedChatMedia, uploadUriToStorage } from "@/lib/media-upload";
import { getCachedSignedUrl } from "@/lib/signed-url-cache";
import { useChatMedia } from "@/hooks/use-chat-media";
import { ChatMediaViewer } from "@/components/chat-media-viewer";
import { JuntaVideoPlayer } from "@/components/junta-video-player";
import { ChatMessageActions } from "@/components/chat-message-actions";
import { ChatQuickCamera, type QuickCameraAsset } from "@/components/chat-quick-camera";
import { StoryVideoEditor, type StoryVideoEditorResult } from "@/components/story-video-editor";
import { SwipeableMessageBubble } from "@/components/swipeable-message-bubble";
import { VoiceRecordGestureButton } from "@/components/voice-record-gesture-button";
import {
  flushChatStorePersist,
  getCachedMessagesSync,
  getDraft,
  getNewestMessageTimestamp,
  hydrateChatStore,
  hydrateConversation,
  markInboxConversationRead,
  mergeCachedMessage,
  setCachedConversation,
  setDraft,
  clearDraft,
} from "@/lib/chat-store";
import { ChatComposerInput } from "@/components/chat-composer-input";
import { ChatMessageRow } from "@/components/chat-message-row";
import { ChatOfflineBanner } from "@/components/chat-offline-banner";
import { downloadIntoCache } from "@/lib/media-cache";
import { getChatMessageActionPolicy } from "@/lib/chat-message-actions-policy";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";
import { subscribeNetworkState } from "@/lib/network-state";
import type { ChatRowMessage } from "@/components/chat-message-row";
import {
  countMessageReactions,
  newClientMessageId,
  toChatMessage,
  type ChatMessage,
} from "@/lib/chat-message-model";
import { useChatUnreadScroll } from "@/hooks/use-chat-unread-scroll";
import { useChatNetworkFlush } from "@/hooks/use-chat-network-flush";

const MAX_VOICE_DURATION_MS = 15 * 60 * 1000;

type Message = ChatMessage;

function toMessage(row: ChatRowMessage): Message {
  return toChatMessage(row);
}

async function withSignedAudioUrl(message: Message) {
  if (!message.audio_path) return message;
  if (message.audio_url && (message.audio_url.startsWith("file:") || message.audio_url.startsWith("/"))) {
    return message;
  }
  const localOrSigned = await resolveCachedChatAudio(message.audio_path);
  if (localOrSigned) return { ...message, audio_url: localOrSigned };
  return message;
}

async function withSignedMediaUrl(message: Message) {
  if (!message.media_path) return message;
  if (message.media_url && (message.media_url.startsWith("file:") || message.media_url.startsWith("/"))) {
    return message;
  }
  const url = await resolveCachedChatMedia(message.media_path);
  if (url) return { ...message, media_url: url };
  return message;
}


async function prefetchChatMedia(rows: Message[]) {
  try {
    for (const row of rows) {
      if (row.media_path && row.media_url && row.media_url.startsWith("http")) {
        const local = chatMediaLocalUri("chat-media", row.media_path);
        if (local) void downloadIntoCache(row.media_url, local);
      }
      if (row.audio_path && row.audio_url && row.audio_url.startsWith("http")) {
        const local = chatMediaLocalUri("chat-audio", row.audio_path);
        if (local) void downloadIntoCache(row.audio_url, local);
      }
    }
  } catch {
    /* prefetch best-effort */
  }
}

export default function ChatScreen() {

  const colors = useColors();
  const { user } = useAuth({ autoFetch: true });
  const { revision } = useAppRefresh();
  const { id: otherIdParam, name: routeName, avatarUrl: routeAvatar } = useLocalSearchParams<{ id: string; name?: string; avatarUrl?: string }>();
  const otherId = Array.isArray(otherIdParam) ? otherIdParam[0] : otherIdParam;
  const initialName = Array.isArray(routeName) ? routeName[0] : routeName;
  const initialAvatar = Array.isArray(routeAvatar) ? routeAvatar[0] : routeAvatar;
  const textMutationQueue = useMemo(
    () => user?.id && otherId ? new MutationQueue<{ body: string; replyToMessageId: string | null }>({ userId: user.id, entity: `chat:${otherId}` }) : null,
    [otherId, user?.id],
  );
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<Message[]>(() => (otherId ? (getCachedMessagesSync(otherId) as Message[]) : []));
  const [draft, setDraftState] = useState(() => (otherId ? getDraft(otherId) : ""));
  const [otherName, setOtherName] = useState(initialName || "Chat");
  const [otherAvatar, setOtherAvatar] = useState<string | null>(initialAvatar || null);
  const [loading, setLoading] = useState(() => !otherId || getCachedMessagesSync(otherId).length === 0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOtherTyping, setIsOtherTyping] = useState(false);
  const [isOtherOnline, setIsOtherOnline] = useState(false);
  const [voiceSending, setVoiceSending] = useState(false);
  const [voiceLocked, setVoiceLocked] = useState(false);
  const [playingAudioPath, setPlayingAudioPath] = useState<string | null>(null);
  const voicePlaybackSpeed = 1;
  const [voiceUiActive, setVoiceUiActive] = useState(false);
  const micPermissionGrantedRef = useRef(false);
  const holdCancelledEarlyRef = useRef(false);
  const isStoppingVoiceRef = useRef(false);
  const voiceRecordStartedAtRef = useRef<number | null>(null);
  const voiceUiActiveRef = useRef(false);
  const recorderPreparedRef = useRef(false);
  const hapticPromiseRef = useRef<Promise<void> | null>(null);
  const stopAndSendVoiceRecordingRef = useRef<() => Promise<void>>(async () => undefined);

  const triggerHaptic = (style: Haptics.ImpactFeedbackStyle) => {
    if (hapticPromiseRef.current) return;
    hapticPromiseRef.current = Haptics.impactAsync(style)
      .catch(() => undefined)
      .finally(() => {
        hapticPromiseRef.current = null;
      });
  };

  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [actionsMessage, setActionsMessage] = useState<Message | null>(null);
  const [quickCameraVisible, setQuickCameraVisible] = useState(false);
  const [attachmentSheetVisible, setAttachmentSheetVisible] = useState(false);
  const [videoEditor, setVideoEditor] = useState<{ asset: QuickCameraAsset; durationMs: number } | null>(null);
  const chatMedia = useChatMedia();
  const [viewer, setViewer] = useState<{ uri: string; kind: "image" | "video"; trimStartMs?: number | null; trimEndMs?: number | null; muted?: boolean; overlayText?: string | null } | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [pendingNewBelow, setPendingNewBelow] = useState(0);
  const showScrollToBottomRef = useRef(false);
  const loadMessagesRef = useRef<() => Promise<void>>(async () => undefined);
  const listRef = useRef<FlatList<Message>>(null);
  const { onScrollToIndexFailed } = useChatUnreadScroll({
    listRef,
    otherId,
    myUserId: user?.id,
    messagesLength: messages.length,
    loading,
  });

  const unreadMeta = useMemo(() => {
    if (!user?.id) return { index: -1, count: 0 };
    let count = 0;
    let index = -1;
    for (let i = 0; i < messages.length; i++) {
      const message = messages[i];
      if (
        message.sender_id !== user.id &&
        !message.read_at &&
        !message.pending &&
        !message.deleted_at
      ) {
        count += 1;
        index = i;
      }
    }
    return { index, count };
  }, [messages, user?.id]);

  const rowColors = useMemo(
    () => ({
      primary: colors.primary,
      background: colors.background,
      surface: colors.surface,
      muted: colors.muted,
      error: colors.error,
    }),
    [colors.primary, colors.background, colors.surface, colors.muted, colors.error],
  );

  const handlersRef = useRef({
    onReply: (_row: ChatRowMessage) => undefined as void,
    onLongPress: (_row: ChatRowMessage) => undefined as void,
    onRetry: (_row: ChatRowMessage) => undefined as void,
    renderBody: (_row: ChatRowMessage, _mine: boolean) => null as ReactNode,
  });
  const stableOnReply = useCallback((row: ChatRowMessage) => {
    handlersRef.current.onReply(row);
  }, []);
  const stableOnLongPress = useCallback((row: ChatRowMessage) => {
    handlersRef.current.onLongPress(row);
  }, []);
  const stableOnRetry = useCallback((row: ChatRowMessage) => {
    handlersRef.current.onRetry(row);
  }, []);
  const stableRenderBody = useCallback((row: ChatRowMessage, isMine: boolean) => {
    return handlersRef.current.renderBody(row, isMine);
  }, []);

  const replyPreviewOpacity = useRef(new Animated.Value(0)).current;
  const replyPreviewTranslateY = useRef(new Animated.Value(8)).current;
  const isMountedRef = useRef(true);
  const isRecordingRef = useRef(false);
  const isStartingRecordingRef = useRef(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 250);
  const audioPlayer = useAudioPlayer();
  const audioPlayerStatus = useAudioPlayerStatus(audioPlayer);

  useEffect(() => {
    void textMutationQueue?.hydrate();
  }, [textMutationQueue]);

  const warmupRecorder = useCallback(async () => {
    try {
      if (!micPermissionGrantedRef.current) {
        const perm = await requestRecordingPermissionsAsync();
        micPermissionGrantedRef.current = Boolean(perm?.granted);
        if (!perm?.granted) return false;
      }
      if (!recorderPreparedRef.current && !isRecordingRef.current && !isStoppingVoiceRef.current) {
        await recorder.prepareToRecordAsync();
        recorderPreparedRef.current = true;
      }
      return true;
    } catch {
      recorderPreparedRef.current = false;
      return false;
    }
  }, [recorder]);

  useEffect(() => {
    isRecordingRef.current = Boolean(recorderState.isRecording);
  }, [recorderState.isRecording]);
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingSendTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const onShow = (e: { endCoordinates?: { height?: number } }) => {
      if (isMountedRef.current) setKeyboardHeight(Math.max(0, e.endCoordinates?.height ?? 0));
    };
    const onHide = () => {
      if (isMountedRef.current) setKeyboardHeight(0);
    };
    const showSub = Keyboard.addListener(showEvent, onShow);
    const hideSub = Keyboard.addListener(hideEvent, onHide);
    return () => {
      isMountedRef.current = false;
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const markMessagesDelivered = useCallback(
    async (friendId: string) => {
      if (!user) return;
      const deliveredAt = new Date().toISOString();
      const { error } = await supabase
        .from("direct_messages")
        .update({ delivered_at: deliveredAt })
        .eq("sender_id", friendId)
        .eq("recipient_id", user.id)
        .is("delivered_at", null);
      if (error) {
        console.warn("Could not mark messages as delivered:", error.message);
        return;
      }
      setMessages((current) => {
        const next = current.map((message) =>
          message.sender_id === friendId && !message.delivered_at
            ? { ...message, delivered_at: deliveredAt }
            : message,
        );
        if (otherId) setCachedConversation(otherId, next);
        return next;
      });
    },
    [otherId, user],
  );

  const markMessageAsRead = useCallback(
    async (friendId: string) => {
      if (!user) return;
      const readAt = new Date().toISOString();
      const { error } = await supabase
        .from("direct_messages")
        .update({ read_at: readAt, delivered_at: readAt })
        .eq("sender_id", friendId)
        .eq("recipient_id", user.id)
        .is("read_at", null);
      if (error) {
        console.warn("Could not mark messages as read:", error.message);
        return;
      }
      void markMessagesDelivered(friendId);
      setMessages((current) => {
        const next = current.map((message) =>
          message.sender_id === friendId && !message.read_at
            ? { ...message, read_at: readAt, delivered_at: message.delivered_at ?? readAt }
            : message,
        );
        if (otherId) setCachedConversation(otherId, next);
        return next;
      });
      markInboxConversationRead(friendId);
    },
    [markMessagesDelivered, otherId, user],
  );

  const loadMessages = useCallback(async () => {
    if (!user || !otherId) return;
    const cached = getCachedMessagesSync(otherId) as Message[];
    const hasCache = cached.length > 0;
    if (!hasCache) setLoading(true);
    else setLoading(false);
    setLoadError(null);
    markInboxConversationRead(otherId);
    try {
      const newestLocal = getNewestMessageTimestamp(cached);
      let query = supabase
        .from("direct_messages")
        .select("id, sender_id, recipient_id, body, created_at, updated_at, read_at, delivered_at, client_message_id, story_id, kind, audio_path, media_path, media_type, duration_ms, reply_to_message_id, edited_at, deleted_at, reactions, location_payload, trim_start_ms, trim_end_ms, is_muted, overlay_text")
        .or(`and(sender_id.eq.${user.id},recipient_id.eq.${otherId}),and(sender_id.eq.${otherId},recipient_id.eq.${user.id})`)
        .order("created_at", { ascending: false });
      if (hasCache && newestLocal) {
        query = query.gt("updated_at", newestLocal).limit(40);
      } else {
        query = query.limit(50);
      }
      const { data, error } = await query;
      if (error) throw error;
      const rows = (data ?? []) as Message[];
      if (!hasCache) setHasMoreMessages(rows.length >= 50);
      const confirmed = rows.map((row) => {
        const local = cached.find((m) => m.id === row.id);
        return local ? { ...local, ...row, pending: false } : { ...row, pending: false };
      });
      // Los recibos antiguos pueden quedar fuera del delta por fecha: se consultan aparte.
      const awaiting = cached.filter((m) => m.sender_id === user.id && !m.read_at && !m.pending).slice(0, 50);
      if (awaiting.length > 0) {
        void supabase
          .from("direct_messages")
          .select("id, read_at, delivered_at")
          .in("id", awaiting.map((m) => m.id))
          .then(({ data: receipts }) => {
            if (!receipts?.length) return;
            const byId = new Map(receipts.map((row) => [row.id, row]));
            setMessages((current) => {
              const next = current.map((m) => {
                const receipt = byId.get(m.id);
                return receipt ? { ...m, delivered_at: receipt.delivered_at ?? m.delivered_at, read_at: receipt.read_at ?? m.read_at } : m;
              });
              setCachedConversation(otherId, next);
              return next;
            });
          });
      }
      const withReplies = confirmed.map((msg) => {
        if (!msg.reply_to_message_id || msg.reply_to_body) return msg;
        const parent = confirmed.find((m) => m.id === msg.reply_to_message_id) || cached.find((m) => m.id === msg.reply_to_message_id);
        return parent ? { ...msg, reply_to_body: parent.body, reply_to_sender_id: parent.sender_id } : msg;
      });
      void (async () => {
        const signed = await Promise.all(
          withReplies.map(async (base) => {
            const withAudio = base.audio_url || !base.audio_path ? base : await withSignedAudioUrl(base);
            const withMedia = withAudio.media_url || !withAudio.media_path ? withAudio : await withSignedMediaUrl(withAudio);
            return withMedia;
          }),
        );
        if (!otherId) return;
        setMessages((current) => {
          let next = current as Message[];
          for (const row of signed) next = mergeCachedMessage(next, row) as Message[];
          setCachedConversation(otherId, next);
          void prefetchChatMedia(signed.slice(0, 12));
          return next;
        });
      })();
      if (withReplies.length > 0 || !hasCache) {
        setMessages((current) => {
          const base = hasCache ? current : [];
          const confirmedIds = new Set(withReplies.map((message) => message.client_message_id).filter(Boolean));
          const pending = base.filter((message) => message.pending && !confirmedIds.has(message.client_message_id));
          let next = base;
          for (const row of withReplies) next = mergeCachedMessage(next, { ...row, pending: false }) as Message[];
          next = [...next.filter((m) => !m.pending), ...pending].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
          if (hasCache && next.length === current.length && next.every((msg, idx) => {
            const prev = current[idx];
            return prev && prev.id === msg.id && prev.read_at === msg.read_at && prev.delivered_at === msg.delivered_at && prev.body === msg.body && prev.deleted_at === msg.deleted_at && prev.edited_at === msg.edited_at && JSON.stringify(prev.reactions ?? {}) === JSON.stringify(msg.reactions ?? {});
          })) return current;
          setCachedConversation(otherId, next);
          return next;
        });
      }
      void markMessageAsRead(otherId);
      if (!initialName || !initialAvatar) {
        const profile = await supabase.from("public_profiles").select("name, avatar_url").eq("id", otherId).maybeSingle();
        if (profile.data?.name?.trim()) setOtherName(profile.data.name.trim());
        if (profile.data?.avatar_url) setOtherAvatar(profile.data.avatar_url);
      }
    } catch (error) {
      console.warn("Chat load failed:", error);
      const local = getCachedMessagesSync(otherId) as Message[];
      if (local.length > 0) {
        setMessages((current) => (current.length > 0 ? current : local));
        setLoadError("No se pudo actualizar la conversación. Conservamos los mensajes anteriores en este dispositivo.");
      } else if (!hasCache) {
        setLoadError("No se pudo actualizar la conversación. Revisa la conexión e inténtalo de nuevo.");
      }
    } finally {
      setLoading(false);
    }
  }, [initialAvatar, initialName, markMessageAsRead, otherId, user]);

  loadMessagesRef.current = loadMessages;

  const retryTextMessageRef = useRef<(message: Message) => Promise<void>>(async () => undefined);
  const retryMediaMessageRef = useRef<(message: Message) => Promise<void>>(async () => undefined);

  const flushPendingOutboundText = useCallback(async () => {
    if (!user?.id || !otherId) return;
    try {
      await textMutationQueue?.hydrate();
    } catch {
      /* ignore */
    }
    const local = getCachedMessagesSync(otherId) as Message[];
    const candidates = local.filter(
      (m) =>
        m.sender_id === user.id &&
        Boolean(m.client_message_id) &&
        (m.pending || m.mutationStatus === "failed"),
    );
    for (const message of candidates) {
      try {
        const looksMedia =
          Boolean(message.media_url?.startsWith("file:") || message.media_url?.startsWith("/") || message.audio_url?.startsWith("file:")) ||
          message.kind === "image" ||
          message.kind === "video" ||
          Boolean(message.media_path);
        if (looksMedia && (message.media_url || message.audio_url)) {
          await retryMediaMessageRef.current(message);
        } else {
          await retryTextMessageRef.current(message);
        }
      } catch (error) {
        console.warn("Auto-retry outbound message failed:", error);
      }
    }
  }, [otherId, textMutationQueue, user?.id]);

  const { isOffline } = useChatNetworkFlush({
    enabled: Boolean(user?.id && otherId),
    onOnline: () => {
      void loadMessagesRef.current();
      void flushPendingOutboundText();
    },
  });

  const loadOlderMessages = useCallback(async () => {
    if (!user || !otherId || loadingOlder || !hasMoreMessages || messages.length === 0) return;
    const oldestCreatedAt = messages[messages.length - 1]?.created_at;
    if (!oldestCreatedAt) return;
    setLoadingOlder(true);
    try {
      const { data, error } = await supabase
        .from("direct_messages")
        .select("id, sender_id, recipient_id, body, created_at, read_at, delivered_at, client_message_id, story_id, kind, audio_path, media_path, media_type, duration_ms, reply_to_message_id, edited_at, deleted_at, reactions, location_payload, trim_start_ms, trim_end_ms, is_muted, overlay_text")
        .or(`and(sender_id.eq.${user.id},recipient_id.eq.${otherId}),and(sender_id.eq.${otherId},recipient_id.eq.${user.id})`)
        .lt("created_at", oldestCreatedAt)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      setHasMoreMessages((data ?? []).length >= 100);
      const older = await Promise.all((data ?? []).map(async (row) => withSignedMediaUrl(await withSignedAudioUrl(row as Message))));
      if (older.length === 0) return;
      setMessages((current) => {
        const next = older.reduce((acc, message) => mergeCachedMessage(acc, { ...message, pending: false }) as Message[], current);
        setCachedConversation(otherId, next);
        return next;
      });
    } catch (error) {
      console.warn("Older chat messages load failed:", error);
    } finally {
      setLoadingOlder(false);
    }
  }, [hasMoreMessages, loadingOlder, messages, otherId, user]);

  useEffect(() => {
    if (!user?.id) return;
    void (async () => {
      await hydrateChatStore(user.id);
      if (!otherId) return;
      await hydrateConversation(user.id, otherId);
      const cached = getCachedMessagesSync(otherId) as Message[];
      if (cached.length === 0) return;
      const resolved = await Promise.all(
        cached.slice(0, 80).map(async (row) => withSignedMediaUrl(await withSignedAudioUrl(row))),
      );
      setMessages((current) => (current.length === 0 ? (resolved as Message[]) : current));
      void prefetchChatMedia(resolved.slice(0, 12) as Message[]);
      setLoading(false);
    })();
    return () => {
      void flushChatStorePersist();
    };
  }, [otherId, user?.id]);

  useEffect(() => {
    if (revision > 0) void loadMessages();
  }, [loadMessages, revision]);

  useFocusEffect(
    useCallback(() => {
      setActiveChatId(otherId ?? null);
      void dismissChatNotificationsForPeer(otherId);
      void loadMessages();
      return () => setActiveChatId(null);
    }, [loadMessages, otherId]),
  );

  useEffect(() => {
    if (!user || !otherId) return;
    const channel = supabase.channel(`direct-messages-${user.id}-${otherId}`);
    let hasSubscribed = false;
    const isCurrentChatRow = (row: Message) =>
      (row.sender_id === user.id && row.recipient_id === otherId) ||
      (row.sender_id === otherId && row.recipient_id === user.id);
    const upsertRow = async (row: Message, isInsert = false) => {
      if (!isCurrentChatRow(row)) return;
      if (isInsert && row.sender_id === otherId && showScrollToBottomRef.current) {
        setPendingNewBelow((n) => n + 1);
      }
      const hydrated = await withSignedMediaUrl(await withSignedAudioUrl(row));
      setMessages((current) => {
        const next = mergeCachedMessage(current, { ...hydrated, pending: false });
        setCachedConversation(otherId, next);
        return next as Message[];
      });
      if (row.sender_id === otherId) void markMessageAsRead(otherId);
    };
    channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${user.id}` }, (payload) => {
      const row = payload.new as Message;
      if (row.sender_id === otherId) void upsertRow(row, true);
    });
    channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `sender_id=eq.${user.id}` }, (payload) => {
      const row = payload.new as Message;
      if (row.recipient_id === otherId) void upsertRow(row);
    });
    channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${user.id}` }, (payload) => void upsertRow(payload.new as Message));
    channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "direct_messages", filter: `sender_id=eq.${user.id}` }, (payload) => void upsertRow(payload.new as Message));
    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      if (hasSubscribed) void loadMessagesRef.current();
      hasSubscribed = true;
    });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [markMessageAsRead, otherId, user]);

  useEffect(() => {
    if (!user || !otherId) return;
    const channel = supabase.channel(`typing:${[user.id, otherId].sort().join(":")}`, {
      config: { broadcast: { self: false }, presence: { key: user.id } },
    });
    typingChannelRef.current = channel;
    channel.on("broadcast", { event: "typing" }, ({ payload }) => {
      if (payload?.userId !== otherId) return;
      setIsOtherTyping(Boolean(payload.typing));
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (payload.typing) typingTimeoutRef.current = setTimeout(() => setIsOtherTyping(false), 2000);
    });
    channel.on("presence", { event: "sync" }, () => {
      const state = channel.presenceState();
      setIsOtherOnline(Boolean(state[otherId]?.length));
    });
    void channel.subscribe(async (status) => {
      if (status === "SUBSCRIBED") await channel.track({ userId: user.id });
    });
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (typingSendTimeoutRef.current) clearTimeout(typingSendTimeoutRef.current);
      typingChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [otherId, user]);

  const updateDraft = (value: string) => {
    setDraftState(value);
    if (otherId) setDraft(otherId, value);
    if (!typingChannelRef.current || !user) return;
    if (typingSendTimeoutRef.current) clearTimeout(typingSendTimeoutRef.current);
    typingSendTimeoutRef.current = setTimeout(() => {
      void typingChannelRef.current?.send({ type: "broadcast", event: "typing", payload: { userId: user.id, typing: Boolean(value.trim()) } });
    }, 80);
  };

  const cancelVoiceRecording = async () => {
    holdCancelledEarlyRef.current = true;
    voiceUiActiveRef.current = false;
    isRecordingRef.current = false;
    voiceRecordStartedAtRef.current = null;
    recorderPreparedRef.current = false;
    setVoiceUiActive(false);
    setVoiceLocked(false);
    try { await recorder.stop(); } catch { /* already stopped or released */ }
  };

  const sendLocationMessage = async () => {
    if (!user || !otherId) return;
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permiso de ubicación", "Activa la ubicación para compartir tu local actual.");
      return;
    }
    try {
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { data: nearby } = await supabase.rpc("find_pin_at_toast", {
        p_lat: position.coords.latitude,
        p_lng: position.coords.longitude,
        p_radius_meters: 35,
      });
      const pin = Array.isArray(nearby) ? nearby[0] as { id?: number; name?: string } | undefined : undefined;
      const locationPayload = {
        name: pin?.name ?? "Ubicación actual",
        address: "",
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        venue_id: pin?.id ?? null,
      };
      const clientMessageId = newClientMessageId();
      const { data, error } = await supabase.from("direct_messages").insert({
        sender_id: user.id,
        recipient_id: otherId,
        body: pin?.name ? `Estoy en ${pin.name}` : "Te comparto mi ubicación",
        kind: "location",
        location_payload: locationPayload,
        client_message_id: clientMessageId,
        reply_to_message_id: replyTarget?.id && !String(replyTarget.id).startsWith("local-") ? replyTarget.id : null,
      }).select("id, sender_id, recipient_id, body, created_at, read_at, delivered_at, client_message_id, story_id, kind, location_payload, reply_to_message_id, edited_at, deleted_at, reactions").single();
      if (error) throw error;
      if (data) {
        setMessages((current) => {
          const next = mergeCachedMessage(current, { ...(data as Message), pending: false });
          if (otherId) setCachedConversation(otherId, next);
          return next as Message[];
        });
        setReplyTarget(null);
      }
    } catch (error) {
      Alert.alert("No se pudo compartir la ubicación", friendlyChatError(error as { code?: string; message?: string }));
    }
  };

  const handleQuickCameraAsset = (asset: QuickCameraAsset) => {
    setQuickCameraVisible(false);
    if (asset.kind === "video") {
      setVideoEditor({ asset, durationMs: asset.durationMs ?? 90_000 });
      return;
    }
    chatMedia.setPendingMedia({ uri: asset.uri, kind: "image", mimeType: asset.mimeType, fileSize: asset.fileSize });
  };

  const publishEditedVideo = (result: StoryVideoEditorResult) => {
    if (!videoEditor) return;
    const { asset } = videoEditor;
    chatMedia.setPendingMedia({
      uri: asset.uri,
      kind: "video",
      mimeType: asset.mimeType,
      fileSize: asset.fileSize,
      durationMs: Math.max(1_000, result.endMs - result.startMs),
      trimStartMs: result.startMs,
      trimEndMs: result.endMs,
      isMuted: result.isMuted,
      overlayText: result.caption || result.overlayText,
    });
    setVideoEditor(null);
  };

  const editMessage = async (message: Message, body: string) => {
    if (!user || !otherId || !body.trim()) return;
    const policy = getChatMessageActionPolicy({
      id: message.id,
      senderId: message.sender_id,
      currentUserId: user.id,
      pending: Boolean(message.pending || message.mutationStatus === "failed"),
      deleted: Boolean(message.deleted_at),
      hasMedia: Boolean(message.media_path || message.audio_path || message.location_payload),
    });
    if (!policy.canEdit) {
      Alert.alert("No se puede editar", "Solo puedes editar un mensaje propio ya enviado.");
      return;
    }
    const previous = message;
    const editedAt = new Date().toISOString();
    const optimistic = { ...message, body: body.trim(), edited_at: editedAt };
    setMessages((current) => { const next = current.map((item) => item.id === message.id ? optimistic : item); setCachedConversation(otherId, next); return next; });
    const { error } = await supabase
      .from("direct_messages")
      .update({ body: body.trim(), edited_at: editedAt })
      .eq("id", message.id)
      .eq("sender_id", user.id);
    if (error) {
      setMessages((current) => { const next = current.map((item) => item.id === message.id ? previous : item); setCachedConversation(otherId, next); return next; });
      Alert.alert("No se pudo editar", friendlyChatError(error));
    }
  };

  const deleteMessage = async (message: Message) => {
    if (!user || !otherId) return;
    const policy = getChatMessageActionPolicy({
      id: message.id,
      senderId: message.sender_id,
      currentUserId: user.id,
      pending: Boolean(message.pending || message.mutationStatus === "failed"),
      deleted: Boolean(message.deleted_at),
      hasMedia: Boolean(message.media_path || message.audio_path || message.location_payload),
    });
    if (!policy.canDelete) {
      Alert.alert("No se puede eliminar", "Solo puedes eliminar un mensaje propio ya enviado.");
      return;
    }
    const deletedAt = new Date().toISOString();
    const optimistic = { ...message, body: "", deleted_at: deletedAt };
    setMessages((current) => { const next = current.map((item) => item.id === message.id ? optimistic : item); setCachedConversation(otherId, next); return next; });
    const { error } = await supabase
      .from("direct_messages")
      .update({ body: "", deleted_at: deletedAt })
      .eq("id", message.id)
      .eq("sender_id", user.id);
    if (error) {
      setMessages((current) => { const next = current.map((item) => item.id === message.id ? message : item); setCachedConversation(otherId, next); return next; });
      Alert.alert("No se pudo eliminar", friendlyChatError(error));
      return;
    }
    if (message.media_path) await supabase.storage.from("chat-media").remove([message.media_path]);
    if (message.audio_path) await supabase.storage.from("chat-audio").remove([message.audio_path]);
  };

  const reactToMessage = async (message: Message, emoji: string) => {
    if (!user || !otherId) return;
    const policy = getChatMessageActionPolicy({
      id: message.id,
      senderId: message.sender_id,
      currentUserId: user.id,
      pending: Boolean(message.pending || message.mutationStatus === "failed"),
      deleted: Boolean(message.deleted_at),
      hasMedia: Boolean(message.media_path || message.audio_path || message.location_payload),
    });
    if (!policy.canReact) {
      Alert.alert("No se puede reaccionar", "Espera a que el mensaje termine de enviarse.");
      return;
    }
    const previousReactions = message.reactions ?? {};
    const currentEmoji = previousReactions[user.id];
    const previousCounts = countMessageReactions(previousReactions);
    const nextReactions = { ...previousReactions };
    if (currentEmoji === emoji && previousCounts[emoji] >= 1) delete nextReactions[user.id];
    else nextReactions[user.id] = emoji;
    setMessages((current) => { const next = current.map((item) => item.id === message.id ? { ...item, reactions: nextReactions } : item); setCachedConversation(otherId, next); return next; });
    const { data, error } = await supabase.rpc("toggle_message_reaction", { p_message_id: message.id, p_emoji: emoji });
    if (error) {
      setMessages((current) => { const next = current.map((item) => item.id === message.id ? { ...item, reactions: previousReactions } : item); setCachedConversation(otherId, next); return next; });
      const raw = error.message ?? "";
      const looksLikeReadError = /marcar como le[ií]do|mark.*read/i.test(raw);
      Alert.alert("No se pudo reaccionar", looksLikeReadError ? "No se pudo guardar la reacción. Inténtalo de nuevo." : friendlyChatError(error));
      return;
    }
    if (data) setMessages((current) => { const next = mergeCachedMessage(current, data as Message); setCachedConversation(otherId, next); return next as Message[]; });
  };

  const openMessageActions = (message: Message) => {
    const policy = user ? getChatMessageActionPolicy({
      id: message.id,
      senderId: message.sender_id,
      currentUserId: user.id,
      pending: Boolean(message.pending || message.mutationStatus === "failed"),
      deleted: Boolean(message.deleted_at),
      hasMedia: Boolean(message.media_path || message.audio_path || message.location_payload),
    }) : null;
    if (!policy?.canReply && !policy?.canReact && !policy?.canEdit && !policy?.canDelete) {
      Alert.alert("Mensaje pendiente", "Espera a que el mensaje termine de enviarse antes de abrir sus acciones.");
      return;
    }
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    setActionsMessage(message);
  };

  useEffect(() => {
    Animated.parallel([
      Animated.timing(replyPreviewOpacity, { toValue: replyTarget ? 1 : 0, duration: replyTarget ? 180 : 120, useNativeDriver: true }),
      Animated.spring(replyPreviewTranslateY, { toValue: replyTarget ? 0 : 8, useNativeDriver: true, speed: 22, bounciness: 5 }),
    ]).start();
  }, [replyPreviewOpacity, replyPreviewTranslateY, replyTarget]);

  const playVoiceMessage = useCallback(async (message: Message) => {
    try {
      if (playingAudioPath === message.audio_path && audioPlayerStatus.playing) {
        try {
          audioPlayer.pause();
        } catch {
          /* SharedObject ya liberado */
        }
        return;
      }
      let uri = message.audio_url;
      if (!uri && message.audio_path) {
        uri = await resolveCachedChatAudio(message.audio_path);
      }
      if (!uri) {
        Alert.alert("Audio no disponible", "No se pudo obtener el audio privado de este mensaje.");
        return;
      }
      setPlayingAudioPath(message.audio_path ?? message.id);
      audioPlayer.replace(uri);
      try { audioPlayer.setPlaybackRate(voicePlaybackSpeed); } catch {}
      audioPlayer.play();
    } catch {
      /* SharedObject de expo-audio ya liberado o no listo */
    }
  }, [audioPlayer, audioPlayerStatus.playing, playingAudioPath, voicePlaybackSpeed]);

  const formatVoiceTimer = (ms: number) => {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const stopAndSendVoiceRecording = async () => {
    if (!user || !otherId || voiceSending || isStoppingVoiceRef.current) return;
    if (!recorderState.isRecording && !isRecordingRef.current && !voiceUiActiveRef.current && !voiceUiActive) {
      holdCancelledEarlyRef.current = true;
      return;
    }
    isStoppingVoiceRef.current = true;
    const durationMs = voiceRecordStartedAtRef.current ? Math.max(0, Date.now() - voiceRecordStartedAtRef.current) : 0;
    voiceRecordStartedAtRef.current = null;
    voiceUiActiveRef.current = false;
    isRecordingRef.current = false;
    recorderPreparedRef.current = false;
    setVoiceUiActive(false);
    setVoiceLocked(false);
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);

    if (isStartingRecordingRef.current) {
      holdCancelledEarlyRef.current = true;
      await recorder.stop().catch(() => undefined);
      isStoppingVoiceRef.current = false;
      return;
    }

    setVoiceSending(true);
    try {
      try {
        await recorder.stop();
      } catch {
        setVoiceSending(false);
        isStoppingVoiceRef.current = false;
        return;
      }
      if (durationMs < 350) {
        setVoiceSending(false);
        isStoppingVoiceRef.current = false;
        void warmupRecorder();
        return;
      }
      const uri = recorder.uri;
      if (!uri) throw new Error("La grabación no produjo un archivo de audio.");
      const clientMessageId = newClientMessageId();
      const optimisticId = `opt_voice_${clientMessageId}`;
      const optimisticMsg: Message = {
        id: optimisticId,
        sender_id: user.id,
        recipient_id: otherId,
        body: "Nota de voz",
        created_at: new Date().toISOString(),
        read_at: null,
        client_message_id: clientMessageId,
        kind: "voice_note",
        audio_path: null,
        audio_url: uri,
        duration_ms: Math.max(350, Math.round(durationMs)),
        pending: true,
      };
      setMessages((current) => [optimisticMsg, ...current]);

      const audioPath = `${user.id}/${otherId}/${clientMessageId}.m4a`;
      await uploadUriToStorage("chat-audio", audioPath, uri, "audio/mp4");
      const signedUrl = await getCachedSignedUrl("chat-audio", audioPath, 60 * 60 * 24);
      if (!signedUrl) throw new Error("No se pudo preparar el audio para enviarlo.");
      const { data, error } = await supabase
        .from("direct_messages")
        .insert({
          sender_id: user.id,
          recipient_id: otherId,
          body: "Nota de voz",
          client_message_id: clientMessageId,
          kind: "voice_note",
          audio_path: audioPath,
          duration_ms: Math.max(350, Math.round(durationMs)),
        })
        .select("id, sender_id, recipient_id, body, created_at, read_at, delivered_at, client_message_id, story_id, kind, audio_path, media_path, media_type, duration_ms, reply_to_message_id, edited_at, deleted_at, reactions, location_payload, trim_start_ms, trim_end_ms, is_muted, overlay_text")
        .single();
      if (error) throw error;
      if (data) {
        setMessages((current) => {
          const withoutOptimistic = current.filter((m) => m.id !== optimisticId);
          const next = mergeCachedMessage(withoutOptimistic, { ...(data as Message), audio_url: signedUrl, pending: false });
          setCachedConversation(otherId, next);
          return next as Message[];
        });
      }
      void warmupRecorder();
    } catch (error) {
      setMessages((current) => current.filter((m) => !m.id.startsWith("opt_voice_")));
      Alert.alert("No se pudo enviar el audio", friendlyChatError(error as { code?: string; message?: string }));
    } finally {
      setVoiceSending(false);
      isStoppingVoiceRef.current = false;
    }
  };

  stopAndSendVoiceRecordingRef.current = stopAndSendVoiceRecording;

  const startVoiceRecording = async () => {
    if (!user || !otherId || voiceSending || isStartingRecordingRef.current || isStoppingVoiceRef.current) return;
    if (recorderState.isRecording || isRecordingRef.current || voiceUiActiveRef.current) return;

    holdCancelledEarlyRef.current = false;
    voiceUiActiveRef.current = true;
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);

    if (!micPermissionGrantedRef.current) {
      const permission = await requestRecordingPermissionsAsync();
      micPermissionGrantedRef.current = Boolean(permission.granted);
      if (!permission.granted) {
        voiceUiActiveRef.current = false;
        setVoiceUiActive(false);
        Alert.alert("Permiso de micrófono", "Activa el micrófono en los ajustes para grabar notas de voz.");
        return;
      }
    }

    if (holdCancelledEarlyRef.current || !voiceUiActiveRef.current) {
      voiceUiActiveRef.current = false;
      setVoiceUiActive(false);
      return;
    }

    isStartingRecordingRef.current = true;
    try {
      if (!recorderPreparedRef.current) {
        await recorder.stop().catch(() => undefined);
        await recorder.prepareToRecordAsync();
      }
      recorderPreparedRef.current = false;
      if (holdCancelledEarlyRef.current || !voiceUiActiveRef.current) {
        await recorder.stop().catch(() => undefined);
        voiceUiActiveRef.current = false;
        setVoiceUiActive(false);
        return;
      }
      recorder.record();
      voiceRecordStartedAtRef.current = Date.now();
      isRecordingRef.current = true;
      setVoiceLocked(false);
      setVoiceUiActive(true);
    } catch {
      isRecordingRef.current = false;
      voiceUiActiveRef.current = false;
      recorderPreparedRef.current = false;
      setVoiceUiActive(false);
      Alert.alert("No se pudo grabar", "El micrófono no está disponible. Inténtalo de nuevo.");
    } finally {
      isStartingRecordingRef.current = false;
    }
  };

  useEffect(() => {
    if (
      recorderState.isRecording &&
      voiceRecordStartedAtRef.current &&
      Date.now() - voiceRecordStartedAtRef.current >= MAX_VOICE_DURATION_MS &&
      !voiceSending &&
      !isStoppingVoiceRef.current
    ) {
      void stopAndSendVoiceRecordingRef.current();
    }
  }, [recorderState.isRecording, recorderState.durationMillis, voiceSending]);

  useEffect(() => {
    return () => {
      // No llamar a SharedObjects de expo-audio si el runtime nativo ya los liberó
      // al desmontar la pantalla (crash: "Cannot use shared object that was already released").
      if (isRecordingRef.current) {
        try {
          void recorder.stop().catch(() => undefined);
        } catch {
          /* already released */
        }
        isRecordingRef.current = false;
      }
      voiceRecordStartedAtRef.current = null;
      voiceUiActiveRef.current = false;
      recorderPreparedRef.current = false;
      isStoppingVoiceRef.current = false;
      try {
        audioPlayer.pause();
      } catch {
        /* already released */
      }
    };
  }, [recorder, audioPlayer]);

  const sendPendingMedia = async () => {
    if (!user || !otherId || !chatMedia.pending) return;
    const pendingMedia = chatMedia.pending;
    const clientMessageId = newClientMessageId();
    const optimistic: Message = {
      id: `local-${clientMessageId}`,
      sender_id: user.id,
      recipient_id: otherId,
      body: chatMedia.caption.trim(),
      created_at: new Date().toISOString(),
      read_at: null,
      client_message_id: clientMessageId,
      kind: pendingMedia.kind,
      media_url: pendingMedia.uri,
      duration_ms: pendingMedia.durationMs ?? null,
      trim_start_ms: pendingMedia.trimStartMs ?? 0,
      trim_end_ms: pendingMedia.trimEndMs ?? pendingMedia.durationMs ?? null,
      is_muted: pendingMedia.isMuted,
      overlay_text: pendingMedia.overlayText ?? null,
      pending: true,
    };
    setMessages((current) => { const next = [optimistic, ...current]; setCachedConversation(otherId, next); return next; });
    chatMedia.clearPending();
    try {
      const fields = await chatMedia.uploadAndBuildFields(user.id, otherId, clientMessageId);
      if (!fields) throw new Error("No se pudo preparar el archivo multimedia.");
      const { data, error } = await supabase
        .from("direct_messages")
        .insert({
          sender_id: user.id, recipient_id: otherId, body: fields.body || "", kind: fields.kind,
          media_path: fields.media_path, media_type: fields.media_type, duration_ms: fields.duration_ms,
          trim_start_ms: fields.trim_start_ms, trim_end_ms: fields.trim_end_ms, is_muted: fields.is_muted,
          overlay_text: fields.overlay_text, client_message_id: clientMessageId,
          reply_to_message_id: replyTarget?.id && !String(replyTarget.id).startsWith("local-") ? replyTarget.id : null,
        })
        .select("id, sender_id, recipient_id, body, created_at, read_at, delivered_at, client_message_id, story_id, kind, audio_path, media_path, media_type, duration_ms, reply_to_message_id, edited_at, deleted_at, reactions, location_payload, trim_start_ms, trim_end_ms, is_muted, overlay_text")
        .single();
      if (error) throw error;
      if (data) {
        const hydrated = await withSignedMediaUrl(data as Message);
        setMessages((current) => { const next = mergeCachedMessage(current, hydrated); setCachedConversation(otherId, next); return next as Message[]; });
      }
      setReplyTarget(null);
    } catch (error) {
      setMessages((current) => {
        const next = current.map((item) =>
          item.client_message_id === clientMessageId
            ? { ...item, pending: false, mutationStatus: "failed" as const }
            : item,
        );
        setCachedConversation(otherId, next);
        return next;
      });
      Alert.alert("No se pudo enviar", friendlyChatError(error as { code?: string; message?: string }));
    }
  };

  const retryMediaMessage = async (message: Message) => {
    if (!user || !otherId || !message.client_message_id || message.sender_id !== user.id) return;
    const localUri = message.media_url || message.audio_url;
    if (!localUri || (!localUri.startsWith("file:") && !localUri.startsWith("/"))) return;
    const clientMessageId = message.client_message_id;
    setMessages((current) => {
      const next = current.map((item) =>
        item.client_message_id === clientMessageId ? { ...item, pending: true, mutationStatus: undefined } : item,
      );
      setCachedConversation(otherId, next);
      return next;
    });
    try {
      chatMedia.setPendingMedia({
        uri: localUri,
        kind: message.kind === "video" || message.media_type === "video" ? "video" : "image",
        mimeType: message.media_type || (message.kind === "video" ? "video/mp4" : "image/jpeg"),
        durationMs: message.duration_ms ?? undefined,
        trimStartMs: message.trim_start_ms ?? undefined,
        trimEndMs: message.trim_end_ms ?? undefined,
        isMuted: message.is_muted ?? undefined,
        overlayText: message.overlay_text ?? undefined,
      });
      const fields = await chatMedia.uploadAndBuildFields(user.id, otherId, clientMessageId);
      chatMedia.clearPending();
      if (!fields) throw new Error("No se pudo preparar el archivo multimedia.");
      const { data, error } = await supabase
        .from("direct_messages")
        .insert({
          sender_id: user.id,
          recipient_id: otherId,
          body: message.body || fields.body || "",
          kind: fields.kind,
          media_path: fields.media_path,
          media_type: fields.media_type,
          duration_ms: fields.duration_ms,
          trim_start_ms: fields.trim_start_ms,
          trim_end_ms: fields.trim_end_ms,
          is_muted: fields.is_muted,
          overlay_text: fields.overlay_text,
          client_message_id: clientMessageId,
          reply_to_message_id:
            message.reply_to_message_id && !String(message.reply_to_message_id).startsWith("local-")
              ? message.reply_to_message_id
              : null,
        })
        .select(
          "id, sender_id, recipient_id, body, created_at, read_at, delivered_at, client_message_id, story_id, kind, audio_path, media_path, media_type, duration_ms, reply_to_message_id, edited_at, deleted_at, reactions, location_payload, trim_start_ms, trim_end_ms, is_muted, overlay_text",
        )
        .single();
      if (error) {
        if (error.code === "23505") {
          void loadMessagesRef.current();
          return;
        }
        throw error;
      }
      if (data) {
        const hydrated = await withSignedMediaUrl({ ...(data as Message), media_url: message.media_url });
        setMessages((current) => {
          const next = mergeCachedMessage(current, { ...hydrated, pending: false, mutationStatus: undefined });
          setCachedConversation(otherId, next);
          return next as Message[];
        });
      }
    } catch (error) {
      chatMedia.clearPending();
      setMessages((current) => {
        const next = current.map((item) =>
          item.client_message_id === clientMessageId ? { ...item, pending: false, mutationStatus: "failed" as const } : item,
        );
        setCachedConversation(otherId, next);
        return next;
      });
      console.warn("retryMediaMessage failed:", error);
    }
  };
  retryMediaMessageRef.current = retryMediaMessage;

  const retryTextMessage = async (message: Message) => {
    if (!user || !otherId || !message.client_message_id || !textMutationQueue || message.sender_id !== user.id) return;
    const clientMessageId = message.client_message_id;
    await textMutationQueue.retry(clientMessageId);
    setMessages((current) => {
      const next = current.map((item) => item.client_message_id === clientMessageId ? { ...item, pending: true, mutationStatus: undefined } : item);
      setCachedConversation(otherId, next);
      return next;
    });
    const { data, error } = await supabase
      .from("direct_messages")
      .insert({
        sender_id: user.id,
        recipient_id: otherId,
        body: message.body,
        client_message_id: clientMessageId,
        reply_to_message_id: message.reply_to_message_id && !String(message.reply_to_message_id).startsWith("local-") ? message.reply_to_message_id : null,
      })
      .select("id, sender_id, recipient_id, body, created_at, read_at, delivered_at, client_message_id, story_id, kind, audio_path, media_path, media_type, duration_ms, reply_to_message_id, edited_at, deleted_at, reactions, location_payload, trim_start_ms, trim_end_ms, is_muted, overlay_text")
      .single();
    if (error) {
      await textMutationQueue.markFailed(clientMessageId, friendlyChatError(error));
      setMessages((current) => {
        const next = current.map((item) => item.client_message_id === clientMessageId ? { ...item, pending: false, mutationStatus: "failed" as const } : item);
        setCachedConversation(otherId, next);
        return next;
      });
      return;
    }
    await textMutationQueue.rollback(clientMessageId);
    if (data) {
      setMessages((current) => {
        const next = mergeCachedMessage(current, { ...(data as Message), pending: false, mutationStatus: undefined }) as Message[];
        setCachedConversation(otherId, next);
        return next;
      });
    }
  };
  retryTextMessageRef.current = retryTextMessage;

  const sendMessage = async () => {
    const body = draft.trim();
    if (!user || !otherId || !body) return;
    const clientMessageId = newClientMessageId();
    const replyingTo = replyTarget;
    const optimistic: Message = {
      id: `local-${clientMessageId}`,
      sender_id: user.id,
      recipient_id: otherId,
      body,
      created_at: new Date().toISOString(),
      read_at: null,
      delivered_at: null,
      client_message_id: clientMessageId,
      pending: true,
      reply_to_message_id: replyingTo?.id ?? null,
      reply_to_body: replyingTo?.body ?? null,
      reply_to_sender_id: replyingTo?.sender_id ?? null,
    };
    setDraftState("");
    clearDraft(otherId);
    setReplyTarget(null);
    setMessages((current) => {
      const next = [optimistic, ...current];
      setCachedConversation(otherId, next);
      return next;
    });
    await textMutationQueue?.register("send_text", { body, replyToMessageId: replyingTo?.id ?? null }, clientMessageId);
    const { data, error } = await supabase
      .from("direct_messages")
      .insert({
        sender_id: user.id,
        recipient_id: otherId,
        body,
        client_message_id: clientMessageId,
        reply_to_message_id: replyingTo && !String(replyingTo.id).startsWith("local-") ? replyingTo.id : null,
      })
      .select("id, sender_id, recipient_id, body, created_at, read_at, delivered_at, client_message_id, story_id, kind, audio_path, media_path, media_type, duration_ms, reply_to_message_id, edited_at, deleted_at, reactions, location_payload, trim_start_ms, trim_end_ms, is_muted, overlay_text")
      .single();
    if (error) {
      if (error.code === "23505") {
        await textMutationQueue?.rollback(clientMessageId);
        void loadMessages();
        return;
      }
      await textMutationQueue?.markFailed(clientMessageId, friendlyChatError(error));
      setMessages((current) => {
        const next = current.map((item) => item.client_message_id === clientMessageId ? { ...item, pending: false, mutationStatus: "failed" as const } : item);
        setCachedConversation(otherId, next);
        return next;
      });
      return;
    }
    await textMutationQueue?.rollback(clientMessageId);
    if (data) {
      setMessages((current) => {
        const next = mergeCachedMessage(current, { ...(data as Message), pending: false, mutationStatus: undefined, reply_to_body: replyingTo?.body ?? null });
        setCachedConversation(otherId, next);
        return next as Message[];
      });
    }
  };


  const renderMessageBody = useCallback((item: Message, mine: boolean) => {
    if (item.deleted_at) {
      return <Text style={{ color: colors.muted, fontStyle: "italic" }}>Mensaje eliminado</Text>;
    }
    if (item.kind === "image" || item.kind === "video") {
      return (
        <Pressable
          onPress={() => item.media_url && setViewer({ uri: item.media_url, kind: item.kind === "video" ? "video" : "image" })}
          accessibilityRole="button"
          accessibilityLabel={item.kind === "video" ? "Abrir vídeo" : "Abrir imagen"}
        >
          {item.media_url ? (
            <View>
              <Image source={{ uri: item.media_url }} style={{ width: 220, height: 220, borderRadius: 12 }} contentFit="cover" />
              {item.kind === "video" ? (
                <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
                  <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#00000088", alignItems: "center", justifyContent: "center" }}>
                    <MaterialIcons name="play-arrow" size={28} color="#FFFFFF" />
                  </View>
                </View>
              ) : null}
            </View>
          ) : (
            <Text style={{ color: mine ? colors.background : colors.muted }}>Media no disponible</Text>
          )}
          {item.body ? <Text selectable style={{ color: mine ? colors.background : colors.foreground, marginTop: 6 }}>{item.body}</Text> : null}
        </Pressable>
      );
    }
    if (item.kind === "audio" || item.audio_path || item.audio_url) {
      const voiceKey = item.audio_path ?? item.id;
      const isThisAudio = playingAudioPath === voiceKey;
      const isThisPlaying = isThisAudio && Boolean(audioPlayerStatus.playing);
      const totalSec = isThisAudio && Number(audioPlayerStatus.duration ?? 0) > 0
        ? Number(audioPlayerStatus.duration)
        : Math.max(1, (item.duration_ms ?? 1000) / 1000);
      const currentSec = isThisAudio ? Math.max(0, Number(audioPlayerStatus.currentTime ?? 0)) : 0;
      const progress = totalSec > 0 ? Math.max(0, Math.min(1, currentSec / totalSec)) : 0;
      const fg = mine ? colors.background : colors.foreground;
      return (
        <View style={{ minHeight: 44, minWidth: 200, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable
            onPress={() => void playVoiceMessage(item)}
            accessibilityRole="button"
            accessibilityLabel={isThisPlaying ? "Pausar nota de voz" : "Reproducir nota de voz"}
            style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: mine ? `${colors.background}24` : `${colors.primary}20`, alignItems: "center", justifyContent: "center" }}
          >
            <MaterialIcons name={isThisPlaying ? "pause" : "play-arrow"} size={22} color={fg} />
          </Pressable>
          <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: mine ? `${colors.background}38` : `${colors.primary}28` }}>
            <View style={{ width: `${Math.max(progress * 100, isThisPlaying ? 4 : 0)}%`, height: 4, borderRadius: 2, backgroundColor: mine ? colors.background : colors.primary }} />
          </View>
          <Text style={{ color: mine ? `${colors.background}CC` : colors.muted, fontSize: 11 }}>
            {`${Math.floor(currentSec / 60)}:${String(Math.floor(currentSec % 60)).padStart(2, "0")}`}
          </Text>
        </View>
      );
    }
    if (item.location_payload) {
      const name = typeof item.location_payload === "object" && item.location_payload && "name" in (item.location_payload as object)
        ? String((item.location_payload as { name?: string }).name || "Ubicación")
        : "Ubicación compartida";
      return <Text style={{ color: mine ? colors.background : colors.foreground }}>{name}</Text>;
    }
    return (
      <Text selectable style={{ color: mine ? colors.background : colors.foreground, flexShrink: 1, maxWidth: "100%" }}>
        {item.body}
      </Text>
    );
  }, [audioPlayerStatus.currentTime, audioPlayerStatus.duration, audioPlayerStatus.playing, colors.background, colors.foreground, colors.muted, colors.primary, playVoiceMessage, playingAudioPath]);



  handlersRef.current = {
    onReply: (row) => setReplyTarget(toMessage(row)),
    onLongPress: (row) => openMessageActions(toMessage(row)),
    onRetry: (row) => {
      const msg = toMessage(row);
      const looksMedia = Boolean(
        msg.media_url?.startsWith("file:") ||
          msg.media_url?.startsWith("/") ||
          msg.kind === "image" ||
          msg.kind === "video",
      );
      if (looksMedia) void retryMediaMessage(msg);
      else void retryTextMessage(msg);
    },
    renderBody: (row, isMine) => renderMessageBody(toMessage(row), isMine),
  };


  return (
    <ScreenContainer className="p-5">
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 8 : 0}>
        <View className="mb-4 flex-row items-center gap-3">
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Volver">
            <Text className="text-2xl" style={{ color: colors.primary }}>‹</Text>
          </Pressable>
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.border, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
              {otherAvatar ? (
                <Image source={avatarSource(otherAvatar)} style={{ width: 36, height: 36 }} contentFit="cover" cachePolicy={AVATAR_CACHE_POLICY} transition={0} recyclingKey={otherId} />
              ) : (
                <Text className="text-xs font-bold text-foreground">{(otherName || "?").slice(0, 1).toUpperCase()}</Text>
              )}
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-lg font-semibold text-foreground" numberOfLines={1}>{otherName}</Text>
              <Text className="text-xs" style={{ color: isOtherTyping ? colors.primary : colors.muted }}>
                {isOtherTyping ? "escribiendo…" : isOtherOnline ? "En línea" : ""}
              </Text>
            </View>
          </View>
        </View>

        <ChatOfflineBanner visible={isOffline} color={colors.muted} background={`${colors.surface}`} border={colors.border} />

        {loading && messages.length === 0 ? (
          <View className="flex-1 items-center justify-center" style={{ backgroundColor: colors.background }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <>
            {loadError ? (
              <View className="mb-3 rounded-xl border p-3" style={{ borderColor: `${colors.error}66`, backgroundColor: `${colors.error}12` }}>
                <Text className="text-sm text-foreground">{loadError}</Text>
                <Pressable onPress={() => void loadMessages()} accessibilityRole="button" accessibilityLabel="Reintentar envío" style={{ minHeight: 44, justifyContent: "center" }}>
                  <Text className="font-bold" style={{ color: colors.primary }}>Reintentar</Text>
                </Pressable>
              </View>
            ) : null}
            <FlatList
              ref={listRef}
              data={messages}
              inverted
              onEndReached={loadOlderMessages}
              onEndReachedThreshold={0.2}
              onScroll={(event) => {
                const away = event.nativeEvent.contentOffset.y > 180;
                showScrollToBottomRef.current = away;
                setShowScrollToBottom(away);
                if (!away && pendingNewBelow > 0) setPendingNewBelow(0);
              }}
              scrollEventThrottle={16}
              onScrollToIndexFailed={onScrollToIndexFailed}
              removeClippedSubviews={false}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingHorizontal: 2, paddingTop: 12, flexGrow: 1 }}
              ListFooterComponent={loadingOlder ? <ActivityIndicator color={colors.primary} style={{ paddingVertical: 12 }} /> : null}
              ListEmptyComponent={<View className="flex-1 items-center justify-center py-16"><Text className="text-sm text-muted">Escribe el primer mensaje</Text></View>}
              renderItem={({ item, index }) => {
                const mine = item.sender_id === user?.id;
                const previous = messages[index + 1] as Message | undefined;
                return (
                  <ChatMessageRow
                    item={item}
                    previous={previous}
                    mine={mine}
                    colors={rowColors}
                    onReply={stableOnReply}
                    onLongPress={stableOnLongPress}
                    onRetry={stableOnRetry}
                    renderBody={stableRenderBody}
                    Swipeable={SwipeableMessageBubble}
                    unreadSeparatorLabel={
                      index === unreadMeta.index && unreadMeta.count > 0
                        ? unreadMeta.count === 1
                          ? "1 mensaje sin leer"
                          : `${unreadMeta.count} mensajes sin leer`
                        : null
                    }
                    playbackHint={
                      (item.audio_path ?? item.id) === playingAudioPath
                        ? Number(audioPlayerStatus.currentTime ?? 0)
                        : 0
                    }
                  />
                );
              }}
            />
          </>
        )}

        <View style={{ paddingBottom: Math.max(keyboardHeight > 0 ? 8 : insets.bottom, 8) + (keyboardHeight > 0 ? keyboardHeight : 0), paddingTop: 8 }}>
          {replyTarget ? (
            <Animated.View style={{ opacity: replyPreviewOpacity, transform: [{ translateY: replyPreviewTranslateY }] }} className="mb-2 flex-row items-center gap-2 rounded-xl border px-3 py-2" >
              <View style={{ flex: 1, borderLeftWidth: 3, borderLeftColor: colors.primary, paddingLeft: 8 }}>
                <Text style={{ color: colors.primary, fontSize: 11, fontWeight: "800" }}>Respondiendo</Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{replyTarget.body}</Text>
              </View>
              <Pressable onPress={() => setReplyTarget(null)} accessibilityRole="button" accessibilityLabel="Cancelar cita" style={{ minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" }}>
                <MaterialIcons name="close" size={18} color={colors.muted} />
              </Pressable>
            </Animated.View>
          ) : null}
          {showScrollToBottom ? (
            <Pressable
              onPress={() => {
                listRef.current?.scrollToOffset({ offset: 0, animated: true });
                showScrollToBottomRef.current = false;
                setShowScrollToBottom(false);
                setPendingNewBelow(0);
              }}
              accessibilityRole="button"
              accessibilityLabel={pendingNewBelow > 0 ? `${pendingNewBelow} mensajes nuevos, bajar al final` : "Bajar al último mensaje"}
              style={{ position: "absolute", right: 8, bottom: 76, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", zIndex: 4 }}
            >
              <MaterialIcons name="keyboard-arrow-down" size={24} color={colors.primary} />
              {pendingNewBelow > 0 ? (
                <View style={{ position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: "#fff", fontSize: 10, fontWeight: "900" }}>{pendingNewBelow > 99 ? "99+" : pendingNewBelow}</Text>
                </View>
              ) : null}
            </Pressable>
          ) : null}
          {(recorderState.isRecording || voiceUiActive) ? (
            <View className="mb-2 flex-row items-center gap-2.5 rounded-2xl px-3 py-2" style={{ backgroundColor: colors.surface }}>
              <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.error }} />
              <Text className="text-xs font-extrabold" style={{ color: colors.foreground, fontVariant: ["tabular-nums"] }}>
                {formatVoiceTimer(recorderState.durationMillis)}
              </Text>
              <Text className="flex-1 text-xs font-semibold" style={{ color: recorderState.durationMillis >= MAX_VOICE_DURATION_MS - 30000 ? colors.primary : colors.muted }} numberOfLines={1}>
                {recorderState.durationMillis >= MAX_VOICE_DURATION_MS - 30000
                  ? `Quedan ${Math.max(1, Math.ceil((MAX_VOICE_DURATION_MS - recorderState.durationMillis) / 1000))}s…`
                  : voiceLocked
                    ? "Manos libres activo · envía o descarta"
                    : "← Desliza para cancelar · ↑ para bloquear"}
              </Text>
              <Pressable onPress={() => { triggerHaptic(Haptics.ImpactFeedbackStyle.Light); void cancelVoiceRecording(); }} accessibilityRole="button" accessibilityLabel="Cancelar nota de voz" style={{ minHeight: 34, paddingHorizontal: 10, justifyContent: "center" }}>
                <Text style={{ color: colors.error, fontWeight: "800", fontSize: 12 }}>Eliminar</Text>
              </Pressable>
            </View>
          ) : null}
          {chatMedia.pending ? (
            <Modal visible animationType="slide" onRequestClose={chatMedia.clearPending}>
              <View style={{ flex: 1, backgroundColor: "#0A0A0A", paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 8) + (keyboardHeight > 0 ? keyboardHeight : 0) }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 8 }}>
                  <Pressable onPress={chatMedia.clearPending} disabled={chatMedia.uploading} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><MaterialIcons name="close" size={28} color="#FFFFFF" /></Pressable>
                  <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 15 }}>{chatMedia.pending.kind === "video" ? "Enviar vídeo" : "Enviar foto"}</Text>
                  <Pressable onPress={() => void sendPendingMedia()} disabled={chatMedia.uploading} style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.primary, opacity: chatMedia.uploading ? 0.6 : 1 }}><Text style={{ color: colors.background, fontWeight: "800", fontSize: 14 }}>{chatMedia.uploading ? "Enviando…" : "Enviar"}</Text></Pressable>
                </View>
                <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>{chatMedia.pending.kind === "video" ? <JuntaVideoPlayer uri={chatMedia.pending.uri} variant="viewer" loop={true} style={{ width: "100%", height: "100%" }} /> : <Image source={{ uri: chatMedia.pending.uri }} style={{ width: "100%", height: "85%" }} contentFit="contain" cachePolicy="disk" />}</View>
                <TextInput value={chatMedia.caption} onChangeText={chatMedia.setCaption} placeholder="Añade un comentario…" placeholderTextColor="#9CA3AF" style={{ margin: 16, color: "#FFFFFF", backgroundColor: "rgba(255,255,255,0.12)", borderRadius: 24, paddingHorizontal: 18, paddingVertical: 12, fontSize: 15 }} />
              </View>
            </Modal>
          ) : null}
          <View className="flex-row items-end gap-2">
            <Pressable
              onPress={() => setAttachmentSheetVisible(true)}
              disabled={voiceSending || chatMedia.uploading}
              accessibilityRole="button"
              accessibilityLabel="Adjuntar foto o vídeo"
              style={{ width: 44, height: 48, alignItems: "center", justifyContent: "center" }}
            >
              <MaterialIcons name="add-circle-outline" size={26} color={colors.primary} />
            </Pressable>
            <ChatComposerInput
              accessibilityLabel="Mensaje"
              value={draft}
              onChangeText={updateDraft}
              editable={!recorderState.isRecording}
              placeholder={recorderState.isRecording ? "Grabando…" : "Mensaje…"}
              placeholderTextColor={colors.muted}
              multiline
              maxLength={2000}
              style={{ flex: 1, minHeight: 44, maxHeight: 120, borderWidth: 1, borderRadius: 18, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 12 }}
            />
            <VoiceRecordGestureButton
              recording={Boolean(recorderState.isRecording || voiceUiActive)}
              locked={voiceLocked}
              hasText={Boolean(draft.trim())}
              onPressSendText={() => void sendMessage()}
              onStartHold={() => void startVoiceRecording()}
              onReleaseSend={() => void stopAndSendVoiceRecording()}
              onCancel={() => { setVoiceUiActive(false);  triggerHaptic(Haptics.ImpactFeedbackStyle.Light); void cancelVoiceRecording(); }}
              onLock={() => { triggerHaptic(Haptics.ImpactFeedbackStyle.Medium); setVoiceLocked(true); }}
              disabled={voiceSending}
              accessibilityLabel={draft.trim() ? "Enviar mensaje" : recorderState.isRecording ? "Soltar para enviar nota de voz; desliza a la izquierda para cancelar o arriba para bloquear" : "Mantén presionado para grabar nota de voz"}
              style={({ pressed }) => ({ borderRadius: 18, backgroundColor: colors.primary, width: (recorderState.isRecording || voiceUiActive) && !voiceLocked ? 54 : 48, height: (recorderState.isRecording || voiceUiActive) && !voiceLocked ? 54 : 48, alignItems: "center", justifyContent: "center", opacity: pressed || voiceSending ? 0.72 : 1 })}
            >
              <MaterialIcons name={draft.trim() || voiceLocked ? "send" : recorderState.isRecording ? "mic" : "mic"} size={21} color={colors.background} />
            </VoiceRecordGestureButton>
          </View>
        </View>
      </KeyboardAvoidingView>
      <Modal visible={attachmentSheetVisible} transparent animationType="slide" onRequestClose={() => setAttachmentSheetVisible(false)}>
        <Pressable onPress={() => setAttachmentSheetVisible(false)} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.55)" }}>
          <Pressable onPress={(event) => event.stopPropagation()} style={{ padding: 18, paddingBottom: Math.max(insets.bottom, 12) + 8, borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: colors.surface }}>
            <Text style={{ color: colors.foreground, fontSize: 17, fontWeight: "800", marginBottom: 10 }}>Adjuntar</Text>
            {[
              ["photo-library", "Galería (Foto o vídeo)", () => void chatMedia.pickMedia("library")],
              ["photo-camera", "Cámara", () => void chatMedia.pickMedia("camera")],
              ["camera-alt", "Cámara rápida", () => setQuickCameraVisible(true)],
              ["location-on", "Compartir ubicación/local", () => void sendLocationMessage()],
              ["close", "Cancelar", () => undefined],
            ].map(([icon, label, action]) => <Pressable key={label as string} onPress={() => { setAttachmentSheetVisible(false); (action as () => void)(); }} style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 14 }}><MaterialIcons name={icon as "close"} size={23} color={colors.primary} /><Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600" }}>{label as string}</Text></Pressable>)}
          </Pressable>
        </Pressable>
      </Modal>
      <ChatQuickCamera visible={quickCameraVisible} onClose={() => setQuickCameraVisible(false)} onPick={handleQuickCameraAsset} />
      {videoEditor ? <StoryVideoEditor visible uri={videoEditor.asset.uri} durationMs={videoEditor.durationMs} fileSizeBytes={videoEditor.asset.fileSize} onCancel={() => setVideoEditor(null)} onPublish={publishEditedVideo} /> : null}
      {actionsMessage ? <ChatMessageActions
        visible
        messageId={actionsMessage.id}
        body={actionsMessage.body}
        mine={actionsMessage.sender_id === user?.id}
        deleted={Boolean(actionsMessage.deleted_at)}
        hasMedia={Boolean(actionsMessage.media_path || actionsMessage.audio_path || actionsMessage.location_payload)}
        onClose={() => setActionsMessage(null)}
        onReply={() => setReplyTarget(actionsMessage)}
        onCopy={() => void Clipboard.setStringAsync(actionsMessage.body)}
        onReact={(emoji) => void reactToMessage(actionsMessage, emoji)}
        onEdit={(body) => void editMessage(actionsMessage, body)}
        onDelete={() => void deleteMessage(actionsMessage)}
      /> : null}
      <ChatMediaViewer visible={!!viewer} uri={viewer?.uri ?? null} kind={viewer?.kind ?? null} trimStartMs={viewer?.trimStartMs} trimEndMs={viewer?.trimEndMs} muted={viewer?.muted} overlayText={viewer?.overlayText} onClose={() => setViewer(null)} />
    </ScreenContainer>
  );
}
