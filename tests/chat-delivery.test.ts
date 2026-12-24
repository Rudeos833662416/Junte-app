import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  task: null as null | ((body: { data: unknown; error: unknown }) => Promise<void>),
  getSession: vi.fn(),
  update: vi.fn(),
  filters: [] as unknown[][],
  result: vi.fn(),
  action: vi.fn(async () => undefined),
  categories: vi.fn(async () => undefined),
}));

vi.mock("react-native", () => ({ AppState: { addEventListener: vi.fn() }, Platform: { OS: "android" } }));
vi.mock("expo-notifications", () => ({ registerTaskAsync: vi.fn(async () => null) }));
vi.mock("expo-task-manager", () => ({ defineTask: (_name: string, task: typeof m.task) => { m.task = task; } }));
vi.mock("@/lib/realtime-manager", () => ({ createRealtimeTopic: (base: string) => base }));
vi.mock("@/lib/push-notifications", () => ({ registerNotificationCategories: m.categories, ensureAndroidNotificationChannel: vi.fn(async () => undefined) }));
vi.mock("@/lib/notification-chat-actions", () => ({
  handleChatNotificationAction: m.action,
  isChatNotificationAction: (id: string) => id === "CHAT_REPLY",
}));
vi.mock("@/lib/chat-delivery", () => import("../lib/chat-delivery"));
vi.mock("@/lib/supabase", () => {
  const query = {
    update: (values: unknown) => { m.update(values); return query; },
    eq: (...args: unknown[]) => { m.filters.push(args); return query; },
    is: (...args: unknown[]) => { m.filters.push(args); return m.result(); },
  };
  return { supabase: { auth: { getSession: m.getSession }, from: () => query } };
});

import { acknowledgeChatPush, readChatPush } from "../lib/chat-delivery";
import "../lib/notification-background-task";

// Formato real de RemoteMessageSerializer en Android.
const push = (activityType: string) => ({ notification: null, data: { title: "Ana", message: "hola", dataString: JSON.stringify({ activityType, senderId: "ana", directMessageId: "m1" }) } });
const session = { data: { session: { user: { id: "yo" } } }, error: null };

describe("segunda palomita con la app cerrada", () => {
  it("registra las categorías al arrancar, antes de cualquier evento", () => {
    expect(m.categories).toHaveBeenCalledTimes(1);
  });

  describe("al recibir un push", () => {
    beforeEach(() => {
      m.filters.length = 0;
      m.update.mockClear();
      m.action.mockClear();
      m.getSession.mockReset().mockResolvedValue(session);
      m.result.mockReset().mockResolvedValue({ error: null });
    });

    it("confirma primero el mensaje del push y luego los pendientes, sin marcar leído", async () => {
      await m.task!({ data: push("direct_message"), error: null });
      expect(m.update.mock.calls.map(([values]) => Object.keys(values as object))).toEqual([["delivered_at"], ["delivered_at"]]);
      expect(m.filters).toEqual([
        ["id", "m1"], ["recipient_id", "yo"], ["delivered_at", null],
        ["recipient_id", "yo"], ["delivered_at", null],
      ]);
      expect(m.action).not.toHaveBeenCalled();
    });

    it("ignora los push que no son mensajes y los datos rotos", async () => {
      await m.task!({ data: push("check_in"), error: null });
      expect(readChatPush({ data: { dataString: "{roto" } })).toBeNull();
      expect(readChatPush(null)).toBeNull();
      expect(m.update).not.toHaveBeenCalled();
    });

    it("una respuesta desde la notificación sigue su propio camino", async () => {
      await m.task!({ data: { actionIdentifier: "CHAT_REPLY" }, error: null });
      expect(m.action).toHaveBeenCalledWith({ actionIdentifier: "CHAT_REPLY" }, "yo");
      expect(m.update).not.toHaveBeenCalled();
    });

    it("reintenta si falla la red y no insiste sin sesión", async () => {
      m.result.mockResolvedValueOnce({ error: { message: "Network request failed" } });
      expect(await acknowledgeChatPush("m1", [0, 1])).toBe(true);
      expect(m.filters.filter(([column]) => column === "id")).toHaveLength(2);
      m.getSession.mockClear().mockResolvedValue({ data: { session: null }, error: null });
      expect(await acknowledgeChatPush("m1", [0, 1])).toBe(false);
      expect(m.getSession).toHaveBeenCalledTimes(1);
    });

    it("el mismo push repetido a la vez se confirma una sola vez", async () => {
      await Promise.all([acknowledgeChatPush("m1"), acknowledgeChatPush("m1")]);
      expect(m.filters.filter(([column]) => column === "id")).toHaveLength(1);
    });

    it("sin id en el push confirma todo lo pendiente", async () => {
      expect(await acknowledgeChatPush(null)).toBe(true);
      expect(m.filters).toEqual([["recipient_id", "yo"], ["delivered_at", null]]);
    });
  });
});

describe("contrato del push de chat", () => {
  const client = readFileSync("lib/push-notifications.ts", "utf8");
  const server = readFileSync("supabase/functions/notify-activity/index.ts", "utf8");

  it("el servidor usa la categoría y el canal que registra la app", () => {
    const category = server.match(/isDirectMessage \? "(CHAT_[A-Z0-9_]+)"/)?.[1];
    const channel = server.match(/CHAT_PUSH_CHANNEL_ID = "([^"]+)"/)?.[1];
    expect(category).toBeTruthy();
    expect(client).toContain(`safeSetNotificationCategory("${category}", chatCategory)`);
    expect(client).toContain(`CHAT_PUSH_CHANNEL_ID = "${channel}"`);
    expect(server).toContain("directMessageId:");
  });
});
