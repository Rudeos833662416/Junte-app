import { useEffect, useRef, type RefObject } from "react";
import type { FlatList } from "react-native";
import { findOldestUnreadIndex } from "@/lib/chat-message-model";
import { getCachedInbox, getCachedMessagesSync } from "@/lib/chat-store";

export function useChatUnreadScroll<T extends { id: string; sender_id: string; read_at: string | null; pending?: boolean }>(options: {
  listRef: RefObject<FlatList<T> | null>;
  otherId: string | undefined;
  myUserId: string | undefined;
  messagesLength: number;
  loading: boolean;
}) {
  const { listRef, otherId, myUserId, messagesLength, loading } = options;
  const targetIndexRef = useRef<number | null>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (!otherId || !myUserId || doneRef.current) return;
    if (targetIndexRef.current !== null) return;
    const unread = getCachedInbox().find((item) => item.otherId === otherId)?.unread ?? 0;
    if (unread <= 0) {
      targetIndexRef.current = -1;
      return;
    }
    const cached = getCachedMessagesSync(otherId) as unknown as T[];
    targetIndexRef.current = findOldestUnreadIndex(cached, myUserId);
  }, [otherId, myUserId]);

  useEffect(() => {
    if (doneRef.current || loading) return;
    const index = targetIndexRef.current;
    if (index == null || index < 0) return;
    if (messagesLength <= index) return;
    doneRef.current = true;
    const timer = setTimeout(() => {
      try {
        listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.2 });
      } catch {
        /* layout aún no listo */
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [listRef, loading, messagesLength]);

  return {
    onScrollToIndexFailed: (info: { index: number; averageItemLength: number }) => {
      const offset = Math.max(0, info.averageItemLength * info.index);
      listRef.current?.scrollToOffset({ offset, animated: false });
      setTimeout(() => {
        try {
          listRef.current?.scrollToIndex({ index: info.index, animated: false, viewPosition: 0.2 });
        } catch {
          /* ignore */
        }
      }, 100);
    },
  };
}
