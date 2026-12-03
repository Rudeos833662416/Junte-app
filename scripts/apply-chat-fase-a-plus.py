#!/usr/bin/env python3
"""Aplica parches Fase A/A+ sobre app/chat/[id].tsx (idempotente)."""
from pathlib import Path

p = Path("app/chat/[id].tsx")
t = p.read_text()
if "hydrateConversation" in t and "ChatOfflineBanner" in t and "prefetchChatMedia" in t:
    print("OK: chat ya tiene Fase A/A+")
    raise SystemExit(0)

imp_old = '''import {
  formatChatDateLabel,
  getCachedMessagesSync,
  getDraft,
  getNewestMessageTimestamp,
  hydrateChatStore,
  isSameMessageGroup,
  markInboxConversationRead,
  mergeCachedMessage,
  setCachedConversation,
  setDraft,
  clearDraft,
} from "@/lib/chat-store";'''
imp_new = '''import {
  formatChatDateLabel,
  flushChatStorePersist,
  getCachedMessagesSync,
  getDraft,
  getNewestMessageTimestamp,
  hydrateChatStore,
  hydrateConversation,
  isSameMessageGroup,
  markInboxConversationRead,
  mergeCachedMessage,
  setCachedConversation,
  setDraft,
  clearDraft,
} from "@/lib/chat-store";
import { ChatComposerInput } from "@/components/chat-composer-input";
import { ChatOfflineBanner } from "@/components/chat-offline-banner";
import { downloadIntoCache, ensureCacheDir } from "@/lib/media-cache";'''
if imp_old not in t:
    raise SystemExit("FAIL: import chat-store no encontrado")
t = t.replace(imp_old, imp_new, 1)

if "function prefetchChatMedia" not in t:
    t = t.replace(
        "export default function ChatScreen() {",
        '''async function prefetchChatMedia(rows: Message[]) {
  try {
    const dir = await ensureCacheDir("chat-media");
    if (!dir) return;
    for (const row of rows) {
      const url = row.media_url || row.audio_url;
      if (!url || !url.startsWith("http")) continue;
      const name = `${row.id}-${row.media_type || row.kind || "bin"}`.replace(/[^a-zA-Z0-9._-]/g, "_");
      void downloadIntoCache(url, `${dir}${name}`);
    }
  } catch {
    /* prefetch best-effort */
  }
}

export default function ChatScreen() {
''',
        1,
    )

if "isOffline" not in t:
    t = t.replace(
        "const [showScrollToBottom, setShowScrollToBottom] = useState(false);",
        "const [showScrollToBottom, setShowScrollToBottom] = useState(false);\n  const [unseenWhileUp, setUnseenWhileUp] = useState(0);\n  const [isOffline, setIsOffline] = useState(false);",
        1,
    )

old_h = '''    void hydrateChatStore(user.id).then(() => {
      if (!otherId) return;
      const cached = getCachedMessagesSync(otherId) as Message[];
      if (cached.length === 0) return;
      setMessages((current) => (current.length === 0 ? cached : current));
      setLoading(false);
    });
  }, [otherId, user?.id]);
'''
new_h = '''    void (async () => {
      await hydrateChatStore(user.id);
      if (!otherId) return;
      await hydrateConversation(user.id, otherId);
      const cached = getCachedMessagesSync(otherId) as Message[];
      if (cached.length === 0) return;
      setMessages((current) => (current.length === 0 ? cached : current));
      setLoading(false);
    })();
    return () => {
      void flushChatStorePersist();
    };
  }, [otherId, user?.id]);
'''
if old_h in t:
    t = t.replace(old_h, new_h, 1)

old_m = '''      const confirmed = await Promise.all(
        rows.map(async (row) => {
          const local = cached.find((m) => m.id === row.id);
          const base = local ? { ...local, ...row, pending: false } : row;
          const withAudio = base.audio_url || !base.audio_path ? base : await withSignedAudioUrl(base);
          const withMedia = withAudio.media_url || !withAudio.media_path ? withAudio : await withSignedMediaUrl(withAudio);
          return withMedia;
        }),
      );
      const withReplies = confirmed.map((msg) => {
        if (!msg.reply_to_message_id || msg.reply_to_body) return msg;
        const parent = confirmed.find((m) => m.id === msg.reply_to_message_id) || cached.find((m) => m.id === msg.reply_to_message_id);
        return parent ? { ...msg, reply_to_body: parent.body, reply_to_sender_id: parent.sender_id } : msg;
      });
'''
new_m = '''      const confirmed = rows.map((row) => {
        const local = cached.find((m) => m.id === row.id);
        return local ? { ...local, ...row, pending: false } : { ...row, pending: false };
      });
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
'''
if old_m in t:
    t = t.replace(old_m, new_m, 1)

if "ChatOfflineBanner visible" not in t:
    t = t.replace(
        "</View>\n\n        {loading && messages.length === 0 ? (",
        "</View>\n\n        <ChatOfflineBanner visible={isOffline} color={colors.muted} background={`${colors.surface}`} border={colors.border} />\n\n        {loading && messages.length === 0 ? (",
        1,
    )

if "ChatComposerInput" not in t.split("from")[0]:
    pass
old_ti = '''            <TextInput
              accessibilityLabel="Mensaje"
              value={draft}
              onChangeText={updateDraft}'''
if old_ti in t:
    t = t.replace(old_ti, '''            <ChatComposerInput
              accessibilityLabel="Mensaje"
              value={draft}
              onChangeText={updateDraft}''', 1)

p.write_text(t)
print("OK chat parcheado", {
  "hydrateConversation": t.count("hydrateConversation"),
  "offline": t.count("ChatOfflineBanner"),
  "prefetch": t.count("prefetchChatMedia"),
})
