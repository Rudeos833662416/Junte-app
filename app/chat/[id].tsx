import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Keyboard,
  Linking,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { KeyboardSafeView } from "@/components/keyboard-safe-view";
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
import { useAudioPlayer } from "expo-audio";
import { resolveCachedChatAudio, uploadUriToStorage } from "@/lib/media-upload";
import { uploadChatMedia, useChatMedia, type PendingChatMedia } from "@/hooks/use-chat-media";
import { useVoiceRecorder } from "@/hooks/use-voice-recorder";
import { ChatMediaViewer } from "@/components/chat-media-viewer";
import { JuntaVideoPlayer } from "@/components/junta-video-player";
import { ChatMessageActions } from "@/components/chat-message-actions";
import { ChatVisualBody } from "@/components/chat-message-media";
import { ChatVoiceBody } from "@/components/chat-voice-player";
import { ConversationActions, confirmBlockChange } from "@/components/conversation-actions";
import { useBlockStates } from "@/lib/blocking";
import { ChatVoiceRecorderBar } from "@/components/chat-voice-recorder-bar";
import { ChatQuickCamera, type QuickCameraAsset } from "@/components/chat-quick-camera";
import { StoryVideoEditor, type StoryVideoEditorResult } from "@/components/story-video-editor";
import { SwipeableMessageBubble } from "@/components/swipeable-message-bubble";
import { VoiceRecordGestureButton } from "@/components/voice-record-gesture-button";
import {
  clearDraft,
  flushChatStorePersist,
  getCachedMessagesSync,
  getDraft,
  getNewestMessageTimestamp,
  hydrateChatStore,
  hydrateConversation,
  markInboxConversationRead,
  mergeCachedMessages,
  messagePreviewText,
  setCachedConversation,
  setDraft,
  syncInboxPreview,
} from "@/lib/chat-store";
import { ChatComposerInput } from "@/components/chat-composer-input";
import { ChatMessageRow, type ChatRowMessage } from "@/components/chat-message-row";
import { ChatOfflineBanner } from "@/components/chat-offline-banner";
import { getChatMessageActionPolicy } from "@/lib/chat-message-actions-policy";
import { AVATAR_CACHE_POLICY, avatarSource } from "@/lib/avatar-cache";
import {
  CHAT_MESSAGE_COLUMNS,
  findOldestUnreadIndex,
  newClientMessageId,
  reconcileLatestPage,
  toChatMessage,
  type ChatMessage,
} from "@/lib/chat-message-model";
import { useChatUnreadScroll } from "@/hooks/use-chat-unread-scroll";
import { useChatNetworkFlush } from "@/hooks/use-chat-network-flush";

const MAX_VOICE_DURATION_MS = 15 * 60 * 1000;
const PAGE_SIZE = 50;
const DELTA_LIMIT = 200;

type Message = ChatMessage;

/** Envíos en curso en toda la app: evita duplicar un mensaje al reintentar o reabrir el chat. */
const outboundInFlight = new Set<string>();
/** Conversaciones ya sincronizadas por completo en esta sesión; después basta con pedir los cambios. */
const syncedConversations = new Set<string>();

const isLocalUri = (uri?: string | null): uri is string => Boolean(uri && (uri.startsWith("file:") || uri.startsWith("/") || uri.startsWith("content:")));
const remoteReplyId = (id?: string | null) => (id && !id.startsWith("local-") ? id : null);

function withReplyPreviews(rows: Message[], known: readonly Message[]) {
  return rows.map((row) => {
    if (!row.reply_to_message_id || row.reply_to_body) return row;
    const parent = rows.find((item) => item.id === row.reply_to_message_id) ?? known.find((item) => item.id === row.reply_to_message_id);
    return parent ? { ...row, reply_to_body: messagePreviewText(parent), reply_to_sender_id: parent.sender_id } : row;
  });
}

function policyFor(message: Message, userId: string) {
  return getChatMessageActionPolicy({
    id: message.id,
    senderId: message.sender_id,
    currentUserId: userId,
    pending: Boolean(message.pending || message.mutationStatus === "failed"),
    deleted: Boolean(message.deleted_at),
    hasMedia: Boolean(message.media_path || message.audio_path || message.location_payload || message.media_url || message.audio_url),
    failed: message.mutationStatus === "failed",
  });
}

export default function ChatScreen() {
  const colors = useColors();
  const { user } = useAuth({ autoFetch: true });
  const userId = user?.id;
  const { revision } = useAppRefresh();
  const { id: otherIdParam, name: routeName, avatarUrl: routeAvatar } = useLocalSearchParams<{ id: string; name?: string; avatarUrl?: string }>();
  const otherId = Array.isArray(otherIdParam) ? otherIdParam[0] : otherIdParam;
  const initialName = Array.isArray(routeName) ? routeName[0] : routeName;
  const initialAvatar = Array.isArray(routeAvatar) ? routeAvatar[0] : routeAvatar;
  const textMutationQueue = useMemo(
    () => (userId && otherId ? new MutationQueue<{ body: string; replyToMessageId: string | null }>({ userId, entity: `chat:${otherId}` }) : null),
    [otherId, userId],
  );
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<Message[]>(() => (otherId ? (getCachedMessagesSync(otherId) as Message[]) : []));
  const messagesRef = useRef(messages);
  const [draft, setDraftState] = useState(() => (otherId ? getDraft(otherId) : ""));
  const [otherName, setOtherName] = useState(initialName || "Chat");
  const [otherAvatar, setOtherAvatar] = useState<string | null>(initialAvatar || null);
  const [loading, setLoading] = useState(() => !otherId || getCachedMessagesSync(otherId).length === 0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadingOlderRef = useRef(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOtherTyping, setIsOtherTyping] = useState(false);
  const [isOtherOnline, setIsOtherOnline] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [voiceHint, setVoiceHint] = useState(false);
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [actionsMessage, setActionsMessage] = useState<Message | null>(null);
  const [chatMenuVisible, setChatMenuVisible] = useState(false);
  const blockState = useBlockStates(userId).get(otherId ?? "") ?? "none";
  const [quickCameraVisible, setQuickCameraVisible] = useState(false);
  const [attachmentSheetVisible, setAttachmentSheetVisible] = useState(false);
  const [videoEditor, setVideoEditor] = useState<{ asset: QuickCameraAsset; durationMs: number } | null>(null);
  const chatMedia = useChatMedia();
  const [viewer, setViewer] = useState<{ uri: string; kind: "image" | "video"; trimStartMs?: number | null; trimEndMs?: number | null; muted?: boolean; overlayText?: string | null } | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [pendingNewBelow, setPendingNewBelow] = useState(0);
  // Se fija al abrir el chat: el separador no salta con cada mensaje nuevo.
  const [unreadAnchor, setUnreadAnchor] = useState<{ id: string; count: number } | null>(null);
  const unreadAnchorDoneRef = useRef(false);
  const showScrollToBottomRef = useRef(false);
  const focusedRef = useRef(false);
  const hiddenIdsRef = useRef(new Set<string>());
  const loadMessagesRef = useRef<() => Promise<void>>(async () => undefined);
  const flushOutboundRef = useRef<() => Promise<void>>(async () => undefined);
  const autoRetriedRef = useRef(false);
  const listRef = useRef<FlatList<Message>>(null);
  /** Al eliminar la conversación, una carga en curso no debe volver a guardarla. */
  const deletedRef = useRef(false);
  const voiceRequestRef = useRef(0);
  const audioPlayer = useAudioPlayer();
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingSendTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { onScrollToIndexFailed } = useChatUnreadScroll({ listRef, otherId, myUserId: userId, messagesLength: messages.length, loading });

  const triggerHaptic = (style: Haptics.ImpactFeedbackStyle) => void Haptics.impactAsync(style).catch(() => undefined);

  /** Única vía para cambiar los mensajes: mantiene pantalla y caché idénticas. */
  const commit = useCallback((update: (current: Message[]) => Message[]) => {
    if (deletedRef.current) return;
    const next = update(messagesRef.current);
    if (next === messagesRef.current) return;
    messagesRef.current = next;
    setMessages(next);
    if (otherId) setCachedConversation(otherId, next);
  }, [otherId]);

  const applyRows = useCallback((rows: Message[]) => {
    const visible = rows.filter((row) => !hiddenIdsRef.current.has(row.id));
    commit((current) => mergeCachedMessages(current, withReplyPreviews(visible, current)));
  }, [commit]);

  const patchMessage = useCallback((id: string, patch: Partial<Message>) => {
    commit((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, [commit]);

  useEffect(() => {
    void textMutationQueue?.hydrate();
  }, [textMutationQueue]);

  const markMessageAsRead = useCallback(async () => {
    // Un chat tapado por otra pantalla o con la app en segundo plano no se ha leído.
    if (!userId || !otherId || !focusedRef.current || AppState.currentState !== "active") return;
    const readAt = new Date().toISOString();
    const { error } = await supabase
      .from("direct_messages")
      .update({ read_at: readAt, delivered_at: readAt })
      .eq("sender_id", otherId)
      .eq("recipient_id", userId)
      .is("read_at", null);
    if (error) {
      console.warn("Could not mark messages as read:", error.message);
      return;
    }
    commit((current) => {
      if (!current.some((item) => item.sender_id === otherId && !item.read_at)) return current;
      return current.map((item) => (item.sender_id === otherId && !item.read_at ? { ...item, read_at: readAt, delivered_at: item.delivered_at ?? readAt } : item));
    });
    markInboxConversationRead(otherId);
  }, [commit, otherId, userId]);

  const loadMessages = useCallback(async () => {
    if (!userId || !otherId) return;
    setLoadError(null);
    markInboxConversationRead(otherId);
    try {
      // 1) Lo guardado en el teléfono se pinta ya, sin esperar red ni adjuntos.
      await hydrateChatStore(userId);
      await hydrateConversation(userId, otherId);
      if (messagesRef.current.length === 0) {
        const cached = getCachedMessagesSync(otherId) as Message[];
        if (cached.length > 0) {
          messagesRef.current = cached;
          setMessages(cached);
        }
      }
      const known = messagesRef.current;
      setLoading(known.length === 0);

      // 2) La primera vez se sincroniza la última página; luego solo los cambios.
      const syncKey = `${userId}:${otherId}`;
      const newest = getNewestMessageTimestamp(known.filter((item) => !item.pending && !item.mutationStatus));
      const conversation = () =>
        supabase
          .from("direct_messages")
          .select(CHAT_MESSAGE_COLUMNS)
          .or(`and(sender_id.eq.${userId},recipient_id.eq.${otherId}),and(sender_id.eq.${otherId},recipient_id.eq.${userId})`)
          .order("created_at", { ascending: false });
      let full = !newest || !syncedConversations.has(syncKey);
      let rows: Message[] = [];
      if (!full && newest) {
        const { data, error } = await conversation().gt("updated_at", newest).limit(DELTA_LIMIT);
        if (error) throw error;
        rows = (data ?? []) as Message[];
        full = rows.length >= DELTA_LIMIT;
      }
      if (full) {
        const { data, error } = await conversation().limit(PAGE_SIZE);
        if (error) throw error;
        rows = (data ?? []) as Message[];
        setHasMoreMessages(rows.length >= PAGE_SIZE);
        commit((current) => reconcileLatestPage(current, rows, PAGE_SIZE));
        syncedConversations.add(syncKey);
      }
      applyRows(rows);

      if (!unreadAnchorDoneRef.current) {
        unreadAnchorDoneRef.current = true;
        const oldest = findOldestUnreadIndex(messagesRef.current, userId);
        if (oldest >= 0) {
          const count = messagesRef.current.slice(0, oldest + 1).filter((item) => item.sender_id === otherId && !item.read_at && !item.deleted_at).length;
          if (count > 0) setUnreadAnchor({ id: messagesRef.current[oldest].id, count });
        }
      }
      setLoading(false);
      void markMessageAsRead();
      if (!autoRetriedRef.current) {
        autoRetriedRef.current = true;
        void flushOutboundRef.current();
      }
      if (!initialName || !initialAvatar) {
        const profile = await supabase.from("public_profiles").select("name, avatar_url").eq("id", otherId).maybeSingle();
        if (profile.data?.name?.trim()) setOtherName(profile.data.name.trim());
        if (profile.data?.avatar_url) setOtherAvatar(profile.data.avatar_url);
      }
    } catch (error) {
      console.warn("Chat load failed:", error);
      setLoadError(
        messagesRef.current.length > 0
          ? "No se pudo actualizar la conversación. Conservamos los mensajes anteriores en este dispositivo."
          : "No se pudo actualizar la conversación. Revisa la conexión e inténtalo de nuevo.",
      );
    } finally {
      setLoading(false);
    }
  }, [applyRows, commit, initialAvatar, initialName, markMessageAsRead, otherId, userId]);

  const loadOlderMessages = useCallback(async () => {
    if (!userId || !otherId || loadingOlderRef.current || !hasMoreMessages) return;
    const oldest = [...messagesRef.current].reverse().find((item) => !item.pending && !item.mutationStatus);
    if (!oldest) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const { data, error } = await supabase
        .from("direct_messages")
        .select(CHAT_MESSAGE_COLUMNS)
        .or(`and(sender_id.eq.${userId},recipient_id.eq.${otherId}),and(sender_id.eq.${otherId},recipient_id.eq.${userId})`)
        .lt("created_at", oldest.created_at)
        .order("created_at", { ascending: false })
        .limit(PAGE_SIZE);
      if (error) throw error;
      const rows = (data ?? []) as Message[];
      setHasMoreMessages(rows.length >= PAGE_SIZE);
      applyRows(rows);
    } catch (error) {
      console.warn("Older chat messages load failed:", error);
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [applyRows, hasMoreMessages, otherId, userId]);

  useEffect(() => () => void flushChatStorePersist(), []);

  useEffect(() => {
    if (revision > 0) void loadMessages();
  }, [loadMessages, revision]);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      setActiveChatId(otherId ?? null);
      void dismissChatNotificationsForPeer(otherId);
      void loadMessages();
      return () => {
        focusedRef.current = false;
        setActiveChatId(null);
        // Al salir del chat no queda ningún audio sonando ni una descarga a punto de sonar.
        voiceRequestRef.current += 1;
        setPlayingKey(null);
        try {
          audioPlayer.pause();
        } catch {
          /* reproductor ya liberado */
        }
      };
    }, [audioPlayer, loadMessages, otherId]),
  );

  useEffect(() => {
    if (!userId || !otherId) return;
    const channel = supabase.channel(`direct-messages-${userId}-${otherId}`);
    let hasSubscribed = false;
    const isCurrentChatRow = (row: Message) =>
      (row.sender_id === userId && row.recipient_id === otherId) || (row.sender_id === otherId && row.recipient_id === userId);
    const upsertRow = (row: Message, isInsert = false) => {
      if (!isCurrentChatRow(row)) return;
      const incoming = isInsert && row.sender_id === otherId;
      if (incoming && showScrollToBottomRef.current) setPendingNewBelow((count) => count + 1);
      if (incoming) setIsOtherTyping(false);
      applyRows([row]);
      if (incoming) void markMessageAsRead();
    };
    channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${userId}` }, (payload) => upsertRow(payload.new as Message, true));
    channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `sender_id=eq.${userId}` }, (payload) => upsertRow(payload.new as Message, true));
    channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${userId}` }, (payload) => upsertRow(payload.new as Message));
    channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "direct_messages", filter: `sender_id=eq.${userId}` }, (payload) => upsertRow(payload.new as Message));
    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      if (hasSubscribed) void loadMessagesRef.current();
      hasSubscribed = true;
    });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [applyRows, markMessageAsRead, otherId, userId]);

  useEffect(() => {
    if (!userId || !otherId) return;
    const channel = supabase.channel(`typing:${[userId, otherId].sort().join(":")}`, {
      config: { broadcast: { self: false }, presence: { key: userId } },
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
      if (status === "SUBSCRIBED") await channel.track({ userId: userId });
    });
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (typingSendTimeoutRef.current) clearTimeout(typingSendTimeoutRef.current);
      typingChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [otherId, userId]);

  const updateDraft = (value: string) => {
    setDraftState(value);
    if (otherId) setDraft(otherId, value);
    if (!typingChannelRef.current || !userId) return;
    if (typingSendTimeoutRef.current) clearTimeout(typingSendTimeoutRef.current);
    typingSendTimeoutRef.current = setTimeout(() => {
      void typingChannelRef.current?.send({ type: "broadcast", event: "typing", payload: { userId: userId, typing: Boolean(value.trim()) } });
    }, 80);
  };

  // ---------- Envío ----------

  const markOutbound = (clientMessageId: string, state: "sending" | "failed") =>
    commit((current) =>
      current.map((item) =>
        item.client_message_id === clientMessageId
          ? { ...item, pending: state === "sending", mutationStatus: state === "failed" ? ("failed" as const) : undefined }
          : item,
      ),
    );

  /** Envía una vez. Si el servidor ya lo tenía (respuesta perdida), recupera la fila en vez de fallar. */
  const deliver = async (message: Message, insert: () => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>) => {
    const clientMessageId = message.client_message_id;
    if (!clientMessageId || outboundInFlight.has(clientMessageId)) return true;
    outboundInFlight.add(clientMessageId);
    markOutbound(clientMessageId, "sending");
    try {
      let { data, error } = await insert();
      if (error?.code === "23505") {
        const existing = await supabase.from("direct_messages").select(CHAT_MESSAGE_COLUMNS).eq("client_message_id", clientMessageId).maybeSingle();
        data = existing.data;
        error = existing.error;
      }
      if (error) throw error;
      await textMutationQueue?.rollback(clientMessageId);
      if (data) applyRows([data as Message]);
      return true;
    } catch (error) {
      const reason = friendlyChatError(error as { code?: string; message?: string });
      console.warn("Chat send failed:", reason);
      await textMutationQueue?.markFailed(clientMessageId, reason);
      markOutbound(clientMessageId, "failed");
      return reason;
    } finally {
      outboundInFlight.delete(clientMessageId);
    }
  };

  const buildOutbound = (fields: Partial<Message> & { body: string }): Message | null => {
    if (!user || !otherId) return null;
    const clientMessageId = newClientMessageId();
    return {
      id: `local-${clientMessageId}`,
      sender_id: user.id,
      recipient_id: otherId,
      created_at: new Date().toISOString(),
      read_at: null,
      delivered_at: null,
      client_message_id: clientMessageId,
      pending: true,
      reply_to_message_id: replyTarget?.id ?? null,
      reply_to_body: replyTarget ? messagePreviewText(replyTarget) : null,
      reply_to_sender_id: replyTarget?.sender_id ?? null,
      ...fields,
    };
  };

  const showOutbound = (message: Message) => {
    commit((current) => [message, ...current]);
    setReplyTarget(null);
    if (showScrollToBottomRef.current) listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const baseInsert = (message: Message) => ({
    sender_id: message.sender_id,
    recipient_id: message.recipient_id,
    client_message_id: message.client_message_id,
    reply_to_message_id: remoteReplyId(message.reply_to_message_id),
  });

  const retryTextMessage = (message: Message) =>
    deliver(message, () => supabase.from("direct_messages").insert({ ...baseInsert(message), body: message.body }).select(CHAT_MESSAGE_COLUMNS).single());

  const retryVoiceMessage = (message: Message) =>
    deliver(message, async () => {
      if (!isLocalUri(message.audio_url)) throw new Error("La grabación ya no está en el teléfono.");
      const audioPath = `${message.sender_id}/${message.recipient_id}/${message.client_message_id}.m4a`;
      await uploadUriToStorage("chat-audio", audioPath, message.audio_url, "audio/mp4");
      return supabase
        .from("direct_messages")
        .insert({ ...baseInsert(message), body: message.body, kind: "voice_note", audio_path: audioPath, duration_ms: message.duration_ms })
        .select(CHAT_MESSAGE_COLUMNS)
        .single();
    });

  const retryMediaMessage = (message: Message, source?: PendingChatMedia) =>
    deliver(message, async () => {
      if (!isLocalUri(message.media_url)) throw new Error("El archivo ya no está en el teléfono.");
      const isVideo = message.kind === "video";
      const media: PendingChatMedia = source ?? {
        uri: message.media_url,
        kind: isVideo ? "video" : "image",
        mimeType: message.media_type || (isVideo ? "video/mp4" : "image/jpeg"),
        durationMs: message.duration_ms ?? undefined,
        trimStartMs: message.trim_start_ms ?? undefined,
        trimEndMs: message.trim_end_ms ?? undefined,
        isMuted: message.is_muted ?? undefined,
        overlayText: message.overlay_text,
      };
      const fields = await uploadChatMedia(media, message.body, message.sender_id, message.recipient_id, message.client_message_id!);
      return supabase.from("direct_messages").insert({ ...baseInsert(message), ...fields }).select(CHAT_MESSAGE_COLUMNS).single();
    });

  const retryMessage = async (message: Message) => {
    if (!user || message.sender_id !== user.id) return;
    if (message.kind === "voice_note") return retryVoiceMessage(message);
    if (message.kind === "image" || message.kind === "video") return retryMediaMessage(message);
    return retryTextMessage(message);
  };

  const flushOutbound = async () => {
    await textMutationQueue?.hydrate();
    const waiting = messagesRef.current.filter((item) => item.sender_id === userId && item.client_message_id && (item.mutationStatus === "failed" || (item.pending && !outboundInFlight.has(item.client_message_id))));
    // Del más antiguo al más nuevo, de uno en uno, para conservar el orden.
    for (const message of waiting.reverse()) await retryMessage(message);
  };

  const sendMessage = async () => {
    const body = draft.trim();
    if (!otherId || !body) return;
    const message = buildOutbound({ body });
    if (!message) return;
    setDraftState("");
    clearDraft(otherId);
    showOutbound(message);
    await textMutationQueue?.register("send_text", { body, replyToMessageId: message.reply_to_message_id ?? null }, message.client_message_id!);
    await retryTextMessage(message);
  };

  const sendPendingMedia = async () => {
    const media = chatMedia.pending;
    if (!media) return;
    const message = buildOutbound({
      body: chatMedia.caption.trim(),
      kind: media.kind,
      media_url: media.uri,
      media_type: media.mimeType,
      duration_ms: media.durationMs ?? null,
      trim_start_ms: media.trimStartMs ?? 0,
      trim_end_ms: media.trimEndMs ?? media.durationMs ?? null,
      is_muted: media.isMuted,
      overlay_text: media.overlayText ?? null,
    });
    if (!message) return;
    showOutbound(message);
    chatMedia.clearPending();
    const result = await retryMediaMessage(message, media);
    if (typeof result === "string") Alert.alert("No se pudo enviar", result);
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
      const { latitude, longitude } = position.coords;
      const { data: nearby } = await supabase.rpc("find_pin_at_toast", { p_lat: latitude, p_lng: longitude, p_radius_meters: 35 });
      const pin = Array.isArray(nearby) ? (nearby[0] as { id?: number; name?: string } | undefined) : undefined;
      const { data, error } = await supabase
        .from("direct_messages")
        .insert({
          sender_id: user.id,
          recipient_id: otherId,
          body: pin?.name ? `Estoy en ${pin.name}` : "Te comparto mi ubicación",
          kind: "location",
          location_payload: { name: pin?.name ?? "Ubicación actual", address: "", lat: latitude, lng: longitude, venue_id: pin?.id ?? null },
          client_message_id: newClientMessageId(),
          reply_to_message_id: remoteReplyId(replyTarget?.id),
        })
        .select(CHAT_MESSAGE_COLUMNS)
        .single();
      if (error) throw error;
      applyRows([data as Message]);
      setReplyTarget(null);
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

  // ---------- Notas de voz ----------

  const voiceHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (voiceHintTimerRef.current) clearTimeout(voiceHintTimerRef.current);
  }, []);

  const voice = useVoiceRecorder({
    onRecorded: (uri, durationMs) => {
      const message = buildOutbound({ body: "Nota de voz", kind: "voice_note", audio_url: uri, duration_ms: Math.round(durationMs) });
      if (!message) return;
      showOutbound(message);
      void retryVoiceMessage(message);
    },
    onTooShort: () => {
      setVoiceHint(true);
      if (voiceHintTimerRef.current) clearTimeout(voiceHintTimerRef.current);
      voiceHintTimerRef.current = setTimeout(() => setVoiceHint(false), 2500);
    },
    onPermissionDenied: () => Alert.alert("Permiso de micrófono", "Activa el micrófono en los ajustes para grabar notas de voz."),
    onError: () => Alert.alert("No se pudo grabar", "El micrófono no está disponible. Inténtalo de nuevo."),
  });

  const startVoice = () => {
    voiceRequestRef.current += 1;
    try {
      audioPlayer.pause();
    } catch {
      /* reproductor ya liberado */
    }
    setVoiceHint(false);
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    voice.start();
  };

  /** Un solo reproductor para todo el chat: cargar otra nota detiene la anterior. */
  const toggleVoicePlayback = async (message: Message, startAt = 0) => {
    const key = message.client_message_id ?? message.id;
    const request = ++voiceRequestRef.current;
    try {
      if (playingKey === key) {
        if (audioPlayer.playing) {
          audioPlayer.pause();
          return;
        }
        if (audioPlayer.duration > 0 && audioPlayer.currentTime >= audioPlayer.duration - 0.1) await audioPlayer.seekTo(0);
        audioPlayer.play();
        return;
      }
      audioPlayer.pause();
      const uri = (message.audio_path ? await resolveCachedChatAudio(message.audio_path) : null) ?? message.audio_url;
      // Mientras se descargaba se tocó otra nota, se empezó a grabar o se salió del chat.
      if (request !== voiceRequestRef.current) return;
      if (!uri) {
        Alert.alert("Audio no disponible", "Revisa tu conexión e inténtalo de nuevo.");
        return;
      }
      audioPlayer.replace(uri);
      setPlayingKey(key);
      if (startAt > 0) await audioPlayer.seekTo((startAt * (message.duration_ms ?? 0)) / 1000);
      if (request !== voiceRequestRef.current) return;
      audioPlayer.play();
    } catch {
      /* SharedObject de expo-audio ya liberado o no listo */
    }
  };

  // ---------- Acciones sobre mensajes ----------

  const refreshInboxPreview = () => {
    if (otherId && userId) syncInboxPreview(otherId, messagesRef.current, userId);
  };

  const editMessage = async (message: Message, body: string) => {
    if (!user || !body.trim() || !policyFor(message, user.id).canEdit) return;
    const editedAt = new Date().toISOString();
    patchMessage(message.id, { body: body.trim(), edited_at: editedAt });
    const { error } = await supabase
      .from("direct_messages")
      .update({ body: body.trim(), edited_at: editedAt })
      .eq("id", message.id)
      .eq("sender_id", user.id);
    if (error) {
      patchMessage(message.id, { body: message.body, edited_at: message.edited_at ?? null });
      Alert.alert("No se pudo editar", friendlyChatError(error));
    }
    refreshInboxPreview();
  };

  const deleteForEveryone = async (message: Message) => {
    if (!user || !policyFor(message, user.id).canDelete) return;
    const deletedAt = new Date().toISOString();
    patchMessage(message.id, { body: "", deleted_at: deletedAt, reactions: {} });
    refreshInboxPreview();
    const { data, error } = await supabase
      .from("direct_messages")
      .update({ body: "", deleted_at: deletedAt })
      .eq("id", message.id)
      .eq("sender_id", user.id)
      .select("id");
    if (error || !data?.length) {
      patchMessage(message.id, { body: message.body, deleted_at: null, reactions: message.reactions });
      refreshInboxPreview();
      Alert.alert("No se pudo eliminar", error ? friendlyChatError(error) : "Inténtalo de nuevo.");
      return;
    }
    if (message.media_path) void supabase.storage.from("chat-media").remove([message.media_path]);
    if (message.audio_path) void supabase.storage.from("chat-audio").remove([message.audio_path]);
  };

  const deleteForMe = async (message: Message) => {
    if (!user || !policyFor(message, user.id).canDeleteForMe) return;
    hiddenIdsRef.current.add(message.id);
    commit((current) => current.filter((item) => item.id !== message.id));
    refreshInboxPreview();
    if (message.mutationStatus === "failed") {
      if (message.client_message_id) await textMutationQueue?.rollback(message.client_message_id);
      return;
    }
    const { error } = await supabase.rpc("hide_direct_messages", { p_message_ids: [message.id] });
    if (error) {
      hiddenIdsRef.current.delete(message.id);
      applyRows([message]);
      refreshInboxPreview();
      Alert.alert("No se pudo eliminar", friendlyChatError(error));
    }
  };

  const reactToMessage = async (message: Message, emoji: string) => {
    if (!user || !policyFor(message, user.id).canReact) return;
    const previousReactions = messagesRef.current.find((item) => item.id === message.id)?.reactions ?? {};
    const nextReactions = { ...previousReactions };
    if (previousReactions[user.id] === emoji) delete nextReactions[user.id];
    else nextReactions[user.id] = emoji;
    patchMessage(message.id, { reactions: nextReactions });
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    const { data, error } = await supabase.rpc("toggle_message_reaction", { p_message_id: message.id, p_emoji: emoji });
    if (error) {
      patchMessage(message.id, { reactions: previousReactions });
      Alert.alert("No se pudo reaccionar", friendlyChatError(error));
      return;
    }
    if (data) applyRows([data as Message]);
  };

  const openMessageActions = (message: Message) => {
    if (!user) return;
    const policy = policyFor(message, user.id);
    if (!policy.canReply && !policy.canDeleteForMe) return;
    Keyboard.dismiss();
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    setActionsMessage(message);
  };

  const renderMessageBody = (item: Message, mine: boolean): ReactNode => {
    const textColor = mine ? colors.background : colors.foreground;
    if (item.deleted_at) {
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <MaterialIcons name="block" size={15} color={mine ? `${colors.background}CC` : colors.muted} />
          <Text style={{ color: mine ? `${colors.background}CC` : colors.muted, fontStyle: "italic" }}>{mine ? "Eliminaste este mensaje" : "Mensaje eliminado"}</Text>
        </View>
      );
    }
    const onLongPress = () => openMessageActions(item);
    if (item.kind === "image" || item.kind === "video") {
      const kind = item.kind;
      return (
        <ChatVisualBody
          item={item}
          mine={mine}
          colors={colors}
          onLongPress={onLongPress}
          onOpen={(uri) => setViewer({ uri, kind, trimStartMs: item.trim_start_ms, trimEndMs: item.trim_end_ms, muted: Boolean(item.is_muted), overlayText: item.overlay_text })}
        />
      );
    }
    if (item.kind === "voice_note" || item.audio_path || item.audio_url) {
      return (
        <ChatVoiceBody
          item={item}
          mine={mine}
          active={playingKey === (item.client_message_id ?? item.id)}
          player={audioPlayer}
          onToggle={() => void toggleVoicePlayback(item)}
          onStartAt={(fraction) => void toggleVoicePlayback(item, fraction)}
          onLongPress={onLongPress}
        />
      );
    }
    if (item.location_payload) {
      const { lat, lng, name } = item.location_payload;
      return (
        <Pressable
          onPress={() => {
            if (lat != null && lng != null) void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(() => undefined);
          }}
          onLongPress={onLongPress}
          delayLongPress={280}
          accessibilityRole="button"
          accessibilityLabel={`Abrir ubicación ${name || ""}`}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40 }}
        >
          <MaterialIcons name="location-on" size={24} color={mine ? colors.background : colors.primary} />
          <Text style={{ color: textColor, flexShrink: 1, fontSize: 15 }}>{name || "Ubicación compartida"}</Text>
        </Pressable>
      );
    }
    // Sin `selectable`: en Android se quedaba con la pulsación larga y el menú no se abría. Copiar está en el menú.
    return <Text style={{ color: textColor, flexShrink: 1, fontSize: 15, lineHeight: 21 }}>{item.body}</Text>;
  };

  const handlers = {
    onReply: (row: ChatRowMessage) => {
      if (user && policyFor(toChatMessage(row), user.id).canReply) setReplyTarget(toChatMessage(row));
    },
    onLongPress: (row: ChatRowMessage) => openMessageActions(toChatMessage(row)),
    onRetry: (row: ChatRowMessage) => void retryMessage(toChatMessage(row)),
    onToggleReaction: (row: ChatRowMessage, emoji: string) => void reactToMessage(toChatMessage(row), emoji),
    renderBody: (row: ChatRowMessage, isMine: boolean) => renderMessageBody(toChatMessage(row), isMine),
  };
  // Referencias estables: una fila solo se repinta si cambia su mensaje.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  loadMessagesRef.current = loadMessages;
  flushOutboundRef.current = flushOutbound;
  const stableOnReply = useCallback((row: ChatRowMessage) => handlersRef.current.onReply(row), []);
  const stableOnLongPress = useCallback((row: ChatRowMessage) => handlersRef.current.onLongPress(row), []);
  const stableOnRetry = useCallback((row: ChatRowMessage) => handlersRef.current.onRetry(row), []);
  const stableOnToggleReaction = useCallback((row: ChatRowMessage, emoji: string) => handlersRef.current.onToggleReaction(row, emoji), []);
  const stableRenderBody = useCallback((row: ChatRowMessage, isMine: boolean) => handlersRef.current.renderBody(row, isMine), []);

  const onOnline = useCallback(() => {
    void loadMessagesRef.current().then(() => flushOutboundRef.current());
  }, []);
  const { isOffline } = useChatNetworkFlush({ enabled: Boolean(userId && otherId), onOnline });

  const rowColors = useMemo(
    () => ({ primary: colors.primary, background: colors.background, surface: colors.surface, muted: colors.muted, error: colors.error }),
    [colors.primary, colors.background, colors.surface, colors.muted, colors.error],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: Message; index: number }) => (
      <ChatMessageRow
        item={item}
        previous={messages[index + 1]}
        // No depende de la sesión: mientras carga, los mensajes propios salían como recibidos.
        mine={otherId ? item.sender_id !== otherId : item.sender_id === userId}
        myUserId={userId}
        otherName={otherName}
        colors={rowColors}
        onReply={stableOnReply}
        onLongPress={stableOnLongPress}
        onRetry={stableOnRetry}
        onToggleReaction={stableOnToggleReaction}
        renderBody={stableRenderBody}
        Swipeable={SwipeableMessageBubble}
        voiceActive={playingKey === (item.client_message_id ?? item.id)}
        unreadSeparatorLabel={
          unreadAnchor?.id === item.id ? (unreadAnchor.count === 1 ? "1 mensaje sin leer" : `${unreadAnchor.count} mensajes sin leer`) : null
        }
      />
    ),
    [messages, otherId, otherName, playingKey, rowColors, stableOnLongPress, stableOnReply, stableOnRetry, stableOnToggleReaction, stableRenderBody, unreadAnchor, userId],
  );

  const hasText = Boolean(draft.trim());
  const actionsPolicy = actionsMessage && userId ? policyFor(actionsMessage, userId) : null;

  return (
    <ScreenContainer className="px-3 pt-2">
      <KeyboardSafeView gap={8} bottomInset={Math.max(insets.bottom, 8)}>
        <View className="mb-2 flex-row items-center gap-1">
          <Pressable onPress={() => router.back()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Volver" style={{ width: 40, height: 44, alignItems: "center", justifyContent: "center" }}>
            <MaterialIcons name="arrow-back" size={24} color={colors.primary} />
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
              {isOtherTyping || isOtherOnline ? (
                <Text className="text-xs" style={{ color: isOtherTyping ? colors.primary : colors.muted }}>
                  {isOtherTyping ? "escribiendo…" : "En línea"}
                </Text>
              ) : null}
            </View>
          </View>
          <Pressable
            onPress={() => {
              Keyboard.dismiss();
              setChatMenuVisible(true);
            }}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Opciones de la conversación"
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
          >
            <MaterialIcons name="more-vert" size={24} color={colors.foreground} />
          </Pressable>
        </View>

        <ChatOfflineBanner visible={isOffline} color={colors.muted} background={colors.surface} border={colors.border} />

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
              renderItem={renderItem}
              // El id local y el definitivo comparten clave: al confirmarse, la burbuja no parpadea.
              keyExtractor={(item) => item.client_message_id ?? item.id}
              onEndReached={loadOlderMessages}
              onEndReachedThreshold={0.6}
              onScroll={(event) => {
                const away = event.nativeEvent.contentOffset.y > 180;
                showScrollToBottomRef.current = away;
                setShowScrollToBottom(away);
                if (!away && pendingNewBelow > 0) setPendingNewBelow(0);
              }}
              scrollEventThrottle={32}
              onScrollToIndexFailed={onScrollToIndexFailed}
              removeClippedSubviews={false}
              initialNumToRender={16}
              maxToRenderPerBatch={12}
              windowSize={11}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingHorizontal: 2, paddingTop: 12, flexGrow: 1 }}
              ListFooterComponent={loadingOlder ? <ActivityIndicator color={colors.primary} style={{ paddingVertical: 12 }} /> : null}
              ListEmptyComponent={
                <View className="flex-1 items-center justify-center py-16">
                  <Text className="text-sm text-muted">Escribe el primer mensaje</Text>
                </View>
              }
            />
          </>
        )}

        <View style={{ paddingTop: 8 }}>
          {replyTarget ? (
            <View className="mb-2 flex-row items-center gap-2 rounded-2xl px-3 py-1" style={{ backgroundColor: colors.surface }}>
              <View style={{ flex: 1, borderLeftWidth: 3, borderLeftColor: colors.primary, paddingLeft: 8 }}>
                <Text style={{ color: colors.primary, fontSize: 12, fontWeight: "800" }}>{replyTarget.sender_id === userId ? "Tú" : otherName}</Text>
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 13 }}>{messagePreviewText(replyTarget)}</Text>
              </View>
              <Pressable onPress={() => setReplyTarget(null)} accessibilityRole="button" accessibilityLabel="Cancelar cita" style={{ minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" }}>
                <MaterialIcons name="close" size={18} color={colors.muted} />
              </Pressable>
            </View>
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
              style={{ position: "absolute", right: 8, bottom: 68, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", zIndex: 4 }}
            >
              <MaterialIcons name="keyboard-arrow-down" size={24} color={colors.primary} />
              {pendingNewBelow > 0 ? (
                <View style={{ position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: "#fff", fontSize: 10, fontWeight: "900" }}>{pendingNewBelow > 99 ? "99+" : pendingNewBelow}</Text>
                </View>
              ) : null}
            </Pressable>
          ) : null}
          {voiceHint ? (
            <View accessibilityLiveRegion="polite" className="mb-2 self-end rounded-full px-4 py-2" style={{ backgroundColor: colors.surface }}>
              <Text style={{ color: colors.foreground, fontSize: 13 }}>Mantén pulsado para grabar; sube para no sostener</Text>
            </View>
          ) : null}
          {chatMedia.pending ? (
            <Modal visible animationType="slide" onRequestClose={chatMedia.clearPending}>
              <KeyboardSafeView modal bottomInset={Math.max(insets.bottom, 8)} style={{ backgroundColor: "#0A0A0A", paddingTop: insets.top + 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 8 }}>
                  <Pressable onPress={chatMedia.clearPending} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><MaterialIcons name="close" size={28} color="#FFFFFF" /></Pressable>
                  <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 15 }}>{chatMedia.pending.kind === "video" ? "Enviar vídeo" : "Enviar foto"}</Text>
                  <Pressable onPress={() => void sendPendingMedia()} style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.primary }}><Text style={{ color: colors.background, fontWeight: "800", fontSize: 14 }}>Enviar</Text></Pressable>
                </View>
                <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>{chatMedia.pending.kind === "video" ? <JuntaVideoPlayer uri={chatMedia.pending.uri} variant="viewer" loop={true} style={{ width: "100%", height: "100%" }} /> : <Image source={{ uri: chatMedia.pending.uri }} style={{ width: "100%", height: "85%" }} contentFit="contain" cachePolicy="disk" />}</View>
                <TextInput value={chatMedia.caption} onChangeText={chatMedia.setCaption} returnKeyType="send" onSubmitEditing={() => void sendPendingMedia()} placeholder="Añade un comentario…" placeholderTextColor="#9CA3AF" style={{ margin: 16, color: "#FFFFFF", backgroundColor: "rgba(255,255,255,0.12)", borderRadius: 24, paddingHorizontal: 18, paddingVertical: 12, fontSize: 15 }} />
              </KeyboardSafeView>
            </Modal>
          ) : null}
          {blockState !== "none" ? (
            <View style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
              <Text style={{ flex: 1, color: colors.foreground, fontSize: 14 }}>
                {blockState === "me" ? `Bloqueaste a ${otherName}.` : "No puedes enviar mensajes en este chat."}
              </Text>
              {blockState === "me" && otherId ? (
                <Pressable onPress={() => confirmBlockChange(otherId, otherName, false)} accessibilityRole="button" accessibilityLabel={`Desbloquear a ${otherName}`} style={{ minHeight: 44, justifyContent: "center" }}>
                  <Text style={{ color: colors.primary, fontWeight: "800" }}>Desbloquear</Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
          <View className="flex-row items-end gap-2">
            {voice.active ? (
              <ChatVoiceRecorderBar
                startedAt={voice.startedAt}
                locked={voice.locked}
                maxDurationMs={MAX_VOICE_DURATION_MS}
                colors={colors}
                onDiscard={() => {
                  triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
                  voice.cancel();
                }}
                onMaxDuration={voice.finish}
              />
            ) : (
              <>
                <Pressable
                  onPress={() => setAttachmentSheetVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Adjuntar foto o vídeo"
                  style={{ width: 40, height: 48, alignItems: "center", justifyContent: "center" }}
                >
                  <MaterialIcons name="add-circle-outline" size={26} color={colors.primary} />
                </Pressable>
                <ChatComposerInput
                  accessibilityLabel="Mensaje"
                  value={draft}
                  onChangeText={updateDraft}
                  placeholder="Mensaje…"
                  placeholderTextColor={colors.muted}
                  multiline
                  maxLength={2000}
                  style={{ flex: 1, minHeight: 48, maxHeight: 120, borderWidth: 1, borderRadius: 24, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface, paddingHorizontal: 16, paddingVertical: 12, fontSize: 15 }}
                />
              </>
            )}
            <VoiceRecordGestureButton
              recording={voice.active}
              locked={voice.locked}
              hasText={hasText && !voice.active}
              onPressSendText={() => void sendMessage()}
              onStartHold={startVoice}
              onReleaseSend={voice.finish}
              onCancel={() => {
                triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
                voice.cancel();
              }}
              onLock={() => {
                triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
                voice.lock();
              }}
              onAccessibilityRecord={() => {
                startVoice();
                voice.lock();
              }}
              hintColor={colors.foreground}
              hintBackground={colors.surface}
              accessibilityLabel={voice.locked ? "Enviar nota de voz" : hasText ? "Enviar mensaje" : "Grabar nota de voz"}
              style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }}
            >
              <MaterialIcons name={(hasText && !voice.active) || voice.locked ? "send" : "mic"} size={22} color={colors.background} />
            </VoiceRecordGestureButton>
          </View>
          )}
        </View>
      </KeyboardSafeView>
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
      {chatMenuVisible && otherId ? (
        <ConversationActions
          otherId={otherId}
          name={otherName}
          blockState={blockState}
          onClose={() => setChatMenuVisible(false)}
          onDelete={() => {
            deletedRef.current = true;
            router.back();
          }}
        />
      ) : null}
      {actionsMessage && actionsPolicy ? (
        <ChatMessageActions
          key={actionsMessage.id}
          body={actionsMessage.deleted_at || actionsMessage.kind === "voice_note" ? "" : actionsMessage.body}
          policy={actionsPolicy}
          failed={actionsMessage.mutationStatus === "failed"}
          myReaction={userId ? actionsMessage.reactions?.[userId] : undefined}
          colors={colors}
          onClose={() => setActionsMessage(null)}
          onReply={() => setReplyTarget(actionsMessage)}
          onCopy={() => void Clipboard.setStringAsync(actionsMessage.body)}
          onRetry={() => void retryMessage(actionsMessage)}
          onReact={(emoji) => void reactToMessage(actionsMessage, emoji)}
          onEdit={(body) => void editMessage(actionsMessage, body)}
          onDeleteForAll={() => void deleteForEveryone(actionsMessage)}
          onDeleteForMe={() => void deleteForMe(actionsMessage)}
        />
      ) : null}
      <ChatMediaViewer visible={!!viewer} uri={viewer?.uri ?? null} kind={viewer?.kind ?? null} trimStartMs={viewer?.trimStartMs} trimEndMs={viewer?.trimEndMs} muted={viewer?.muted} overlayText={viewer?.overlayText} onClose={() => setViewer(null)} />
    </ScreenContainer>
  );
}
