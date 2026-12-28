import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAppRefresh } from "@/lib/app-refresh";
import * as api from "@/lib/juntes/api";
import { mergeMessages, upsertVote, withPending, type JunteMessage, type JuntePerson, type JuntePoll, type JunteVote } from "@/lib/juntes/model";
import * as store from "@/lib/juntes/store";
import { dismissChatNotificationsForPeer, setActiveJunteId } from "@/lib/push-notifications";
import { createDebouncedHandler, createRealtimeManager } from "@/lib/realtime-manager";

const OUTBOX_RETRY_MS = 30_000;

export function useJuntesList(userId: string | undefined) {
  return useSyncExternalStore(store.subscribeJuntes, () => store.peekJuntes(userId));
}

/** Lista de juntes: copia local al instante, servidor al enfocar y cambios en vivo mientras está abierta. */
export function useJuntes(userId: string | undefined) {
  const juntes = useJuntesList(userId);
  const { revision } = useAppRefresh();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const next = await api.fetchJuntes();
      await store.saveJuntes(userId, next);
      setError(null);
    } catch (cause) {
      setError(api.junteErrorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      void store.loadJuntes(userId).then((cached) => {
        if (cached.length) setLoading(false);
      });
      void refresh();
      const refreshSoon = createDebouncedHandler(() => void refresh(), 400);
      const manager = createRealtimeManager(`juntes:${userId}`);
      // Los permisos de la tabla ya limitan lo que llega a los juntes propios.
      manager.onPostgresChanges({ event: "INSERT", schema: "public", table: "junte_messages" }, refreshSoon);
      manager.onPostgresChanges({ event: "*", schema: "public", table: "junte_members", filter: `user_id=eq.${userId}` }, refreshSoon);
      manager.onPostgresChanges({ event: "UPDATE", schema: "public", table: "juntes" }, refreshSoon);
      void manager.subscribe();
      return () => {
        refreshSoon.cancel();
        void manager.unsubscribe();
      };
    }, [refresh, userId]),
  );

  useEffect(() => {
    if (revision > 0) void refresh();
  }, [refresh, revision]);

  return { juntes, loading, error, refresh };
}

/** Número para el menú: invitaciones sin responder más juntes con mensajes sin leer. */
export function useJuntesBadge(userId: string | undefined, active: boolean) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!userId || !active) return;
    let disposed = false;
    void api.fetchJuntesBadge().then((value) => {
      if (!disposed) setCount(value ?? 0);
    }).catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [active, userId]);
  return count;
}

type Room = store.JunteRoomCache;
const EMPTY_ROOM: Room = { messages: [], polls: [], votes: [], people: [] };

export function useJunteRoom(junteId: string, userId: string | undefined) {
  const { revision } = useAppRefresh();
  const [room, setRoom] = useState<Room>(EMPTY_ROOM);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasOlder, setHasOlder] = useState(true);
  const loadingOlder = useRef(false);
  const focused = useRef(false);
  const outbox = useSyncExternalStore(store.subscribeJuntes, () => store.peekOutbox(userId));

  const patch = useCallback((change: (current: Room) => Partial<Room>) => setRoom((current) => ({ ...current, ...change(current) })), []);

  const markRead = useCallback(() => {
    if (!userId || !focused.current) return;
    void store.patchJunte(userId, junteId, { unread: 0 });
    void api.markRead(junteId).catch(() => undefined);
  }, [junteId, userId]);

  const loadPolls = useCallback(async () => {
    const next = await api.fetchPolls(junteId);
    patch(() => next);
  }, [junteId, patch]);

  const loadPeople = useCallback(async () => {
    const people: JuntePerson[] = await api.fetchPeople(junteId);
    if (people.length) patch(() => ({ people }));
  }, [junteId, patch]);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      const [juntes, messages] = await Promise.all([api.fetchJuntes(), api.fetchMessages(junteId), loadPolls(), loadPeople()]);
      await store.saveJuntes(userId, juntes);
      patch((current) => {
        // Si entre lo guardado y lo nuevo falta un tramo, se descarta lo viejo y se vuelve a paginar.
        const overlaps = messages.length < api.JUNTE_PAGE || current.messages.some((message) => messages.some((item) => item.id === message.id));
        return { messages: overlaps ? mergeMessages(current.messages, messages) : messages };
      });
      setHasOlder(messages.length >= api.JUNTE_PAGE);
      setError(null);
      markRead();
    } catch (cause) {
      setError(api.junteErrorMessage(cause));
    } finally {
      setReady(true);
    }
  }, [junteId, loadPeople, loadPolls, markRead, patch, userId]);

  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    void store.loadRoom(userId, junteId).then((cached) => {
      if (disposed) return;
      if (cached) {
        setRoom((current) => (current.messages.length ? current : cached));
        setReady(true);
      }
      void refresh();
    });
    return () => {
      disposed = true;
    };
  }, [junteId, refresh, userId]);

  useEffect(() => {
    if (revision > 0) void refresh();
  }, [refresh, revision]);

  useEffect(() => {
    if (!userId || !room.messages.length) return;
    const timer = setTimeout(() => void store.saveRoom(userId, junteId, room), 500);
    return () => clearTimeout(timer);
  }, [junteId, room, userId]);

  useEffect(() => store.onMessageConfirmed((message) => {
    if (message.junte_id === junteId) patch((current) => ({ messages: mergeMessages([message], current.messages) }));
  }), [junteId, patch]);

  useEffect(() => {
    if (!userId) return;
    const filter = `junte_id=eq.${junteId}`;
    const peopleSoon = createDebouncedHandler(() => void loadPeople().catch(() => undefined), 300);
    const refreshSoon = createDebouncedHandler(() => void refresh(), 300);
    const manager = createRealtimeManager(`junte:${junteId}`);
    manager.onPostgresChanges({ event: "*", schema: "public", table: "junte_messages", filter }, (payload) => {
      const message = payload.new as JunteMessage | undefined;
      if (!message?.id) return;
      patch((current) => ({ messages: mergeMessages(current.messages, [message]) }));
      if (payload.eventType !== "INSERT") return;
      if (message.kind === "poll") void loadPolls().catch(() => undefined);
      if (message.kind === "system") peopleSoon();
      if (message.sender_id !== userId) markRead();
    });
    manager.onPostgresChanges({ event: "*", schema: "public", table: "junte_poll_votes", filter }, (payload) => {
      const vote = payload.new as JunteVote | undefined;
      if (vote?.option_id) patch((current) => ({ votes: upsertVote(current.votes, vote) }));
    });
    manager.onPostgresChanges({ event: "UPDATE", schema: "public", table: "juntes", filter: `id=eq.${junteId}` }, refreshSoon);
    // Tras reconectar el canal pudo perderse algo: se vuelve a pedir.
    let connectedOnce = false;
    void manager.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      if (connectedOnce) refreshSoon();
      connectedOnce = true;
    });
    return () => {
      peopleSoon.cancel();
      refreshSoon.cancel();
      void manager.unsubscribe();
    };
  }, [junteId, loadPeople, loadPolls, markRead, patch, refresh, userId]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      setActiveJunteId(junteId);
      void dismissChatNotificationsForPeer(junteId);
      markRead();
      return () => {
        focused.current = false;
        setActiveJunteId(null);
      };
    }, [junteId, markRead]),
  );

  const loadOlder = useCallback(async () => {
    const oldest = room.messages[room.messages.length - 1];
    if (!oldest || !hasOlder || loadingOlder.current) return;
    loadingOlder.current = true;
    try {
      const older = await api.fetchMessages(junteId, oldest.created_at);
      setHasOlder(older.length >= api.JUNTE_PAGE);
      patch((current) => ({ messages: mergeMessages(current.messages, older) }));
    } catch {
      // Se reintenta al volver a llegar arriba.
    } finally {
      loadingOlder.current = false;
    }
  }, [hasOlder, junteId, patch, room.messages]);

  const vote = useCallback(async (pollId: string, optionId: string) => {
    if (!userId) return;
    const previous = room.votes.find((item) => item.poll_id === pollId && item.user_id === userId);
    if (previous?.option_id === optionId) return;
    patch((current) => ({ votes: upsertVote(current.votes, { poll_id: pollId, user_id: userId, option_id: optionId }) }));
    try {
      await api.votePoll(pollId, optionId);
    } catch (cause) {
      patch((current) => {
        const others = current.votes.filter((item) => item.poll_id !== pollId || item.user_id !== userId);
        return { votes: previous ? [...others, previous] : others };
      });
      throw cause;
    }
  }, [patch, room.votes, userId]);

  const remove = useCallback(async (message: JunteMessage) => {
    await api.deleteMessage(message.id);
    patch((current) => ({ messages: mergeMessages(current.messages, [{ ...message, body: "", media_path: null, deleted_at: new Date().toISOString() }]) }));
  }, [patch]);

  const polls = new Map<string, JuntePoll>(room.polls.map((poll) => [poll.id, poll]));
  const people = new Map<string, JuntePerson>(room.people.map((person) => [person.id, person]));
  const messages = withPending(room.messages, outbox.filter((message) => message.junte_id === junteId));
  return { messages, polls, votes: room.votes, people, ready, error, refresh, loadPeople, loadPolls, loadOlder, vote, remove };
}

/** Montado una vez en la raíz: reintenta lo pendiente al abrir, al volver la red y cada 30 s. */
export function useJunteOutbox(userId: string | undefined) {
  const { revision } = useAppRefresh();
  useEffect(() => {
    if (!userId) return;
    void store.flushOutbox(userId, api.sendMessage);
    const timer = setInterval(() => {
      if (store.peekOutbox(userId).some((message) => message.local?.state === "sending")) void store.flushOutbox(userId, api.sendMessage);
    }, OUTBOX_RETRY_MS);
    return () => clearInterval(timer);
  }, [revision, userId]);
}

/** Quien abre un enlace sin cuenta o sin sesión vuelve a la invitación después de entrar. */
export function usePendingJunteInvite(userId: string | undefined) {
  const router = useRouter();
  useEffect(() => {
    if (!userId) return;
    const timer = setTimeout(() => {
      void store.takePendingInvite().then((code) => {
        if (code) router.push(`/juntes/unirse/${code}` as never);
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [router, userId]);
}
