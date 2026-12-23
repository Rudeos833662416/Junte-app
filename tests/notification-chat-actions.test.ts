import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  claimed: new Set<string>(),
  invoke: vi.fn(),
  direct: vi.fn(),
  local: vi.fn(),
  localRead: vi.fn(),
  report: vi.fn(),
  dismiss: vi.fn(async () => undefined),
  schedule: vi.fn(async () => "id"),
}));

vi.mock("expo-notifications", () => ({ dismissNotificationAsync: m.dismiss, scheduleNotificationAsync: m.schedule }));
vi.mock("@/lib/supabase", () => {
  const query: Record<string, unknown> = {};
  for (const name of ["select", "or", "order", "update", "eq"]) query[name] = () => query;
  query.limit = async () => ({ data: [], error: null });
  query.is = async () => ({ error: null });
  return { supabase: { from: () => query } };
});
// Vitest no resuelve el alias "@/": se apunta a los módulos reales.
vi.mock("@/lib/chat-message-model", () => import("../lib/chat-message-model"));
vi.mock("@/lib/chat-store", () => import("../lib/chat-store"));
vi.mock("@/lib/notification-routing", () => import("../lib/notification-routing"));
vi.mock("@/lib/push-notifications", () => ({
  CHAT_PUSH_CHANNEL_ID: "direct-messages-v1",
  claimNotificationResponseKey: (key: string) => !m.claimed.has(key) && Boolean(m.claimed.add(key)),
  deterministicClientMessageId: (id: string, action: string) => `${id}:${action}`,
  quickBrindarMessage: (id: string) => (id === "BRINDAR_HEALTH" ? "Salud 🍻" : null),
  invokeNotificationAction: m.invoke,
  sendDirectMessage: m.direct,
  applyLocalOutboundChatMessage: m.local,
  applyLocalMarkChatRead: m.localRead,
  reportPushActionFailure: m.report,
}));

import { handleChatNotificationAction } from "../lib/notification-chat-actions";
import { clearChatStore, getDraft } from "../lib/chat-store";

// Formato real de Android en segundo plano: los datos llegan como texto en dataString.
const reply = (id: string, userText = " voy ") => ({
  actionIdentifier: "CHAT_REPLY",
  userText,
  notification: { request: { identifier: id, content: { title: "Ana", dataString: JSON.stringify({ senderId: "ana", actionToken: "tok", actorName: "Ana" }) } } },
});

describe("acciones de chat desde la notificación", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.claimed.clear();
    clearChatStore();
    m.invoke.mockResolvedValue({ ok: true });
    m.direct.mockResolvedValue({ error: null, data: { id: "1" } });
  });

  it("responde con la app cerrada, retira la notificación y marca como leído", async () => {
    await handleChatNotificationAction(reply("n1"), "yo");
    expect(m.invoke.mock.calls.map(([call]) => [call.action, call.actionToken])).toEqual([["reply", "tok"], ["mark_read", "tok"]]);
    expect(m.invoke.mock.calls[0][0]).toMatchObject({ body: "voy", clientMessageId: "n1:CHAT_REPLY" });
    expect(m.dismiss).toHaveBeenCalledWith("n1");
    expect(m.direct).not.toHaveBeenCalled();
    expect(m.schedule).not.toHaveBeenCalled();
  });

  it("no envía dos veces si la reciben la tarea y el listener", async () => {
    await Promise.all([handleChatNotificationAction(reply("n2"), "yo"), handleChatNotificationAction(reply("n2"), "yo")]);
    expect(m.invoke.mock.calls.filter(([call]) => call.action === "reply")).toHaveLength(1);
  });

  it("con el token caducado envía con la sesión guardada", async () => {
    m.invoke.mockResolvedValue({ ok: false });
    await handleChatNotificationAction(reply("n3"), "yo");
    expect(m.direct).toHaveBeenCalledWith("yo", "ana", "voy", "n3:CHAT_REPLY");
    expect(m.schedule).not.toHaveBeenCalled();
  });

  it("si no hay conexión avisa y deja un único mensaje pendiente, sin borrador que lo duplique", async () => {
    m.invoke.mockResolvedValue({ ok: false });
    m.direct.mockResolvedValue({ error: { message: "Network request failed" }, data: null });
    await handleChatNotificationAction(reply("n4"), "yo");
    expect(m.schedule).toHaveBeenCalledTimes(1);
    expect(m.local).toHaveBeenCalledTimes(1);
    expect(m.local).toHaveBeenCalledWith({ userId: "yo", peerId: "ana", body: "voy", clientMessageId: "n4:CHAT_REPLY" });
    expect(getDraft("ana")).toBe("");
  });

  it("no envía respuestas vacías ni procesa otras acciones", async () => {
    await handleChatNotificationAction(reply("n5", "  "), "yo");
    await handleChatNotificationAction({ ...reply("n6"), actionIdentifier: "ACCEPT_FRIEND" }, "yo");
    expect(m.invoke).not.toHaveBeenCalled();
  });
});
