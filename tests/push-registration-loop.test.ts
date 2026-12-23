import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  removeToken: vi.fn(),
  storage: new Map<string, string>(),
  deviceToken: "fcm-1",
  listener: null as null | ((token: { data: string }) => void),
}));

vi.mock("react-native", () => ({ Platform: { OS: "android", select: (v: Record<string, unknown>) => v.android ?? v.default } }));
vi.mock("expo-constants", () => ({ default: { easConfig: { projectId: "p" } } }));
vi.mock("expo-device", () => ({ isDevice: true }));
vi.mock("expo-secure-store", () => ({ getItemAsync: async () => "install-1", setItemAsync: async () => undefined }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => state.storage.get(k) ?? null,
    setItem: async (k: string, v: string) => void state.storage.set(k, v),
    removeItem: async (k: string) => void state.storage.delete(k),
  },
}));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { MAX: 5, HIGH: 4, DEFAULT: 3 },
  AndroidNotificationVisibility: { PUBLIC: 1 },
  setNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => undefined,
  setNotificationCategoryAsync: async () => null,
  getPermissionsAsync: async () => ({ status: "granted" }),
  requestPermissionsAsync: async () => ({ status: "granted" }),
  getExpoPushTokenAsync: async () => ({ data: "ExponentPushToken[1]" }),
  // Igual que PushTokenModule.kt: pedir el token también lo emite al listener.
  getDevicePushTokenAsync: async () => {
    const data = state.deviceToken;
    setTimeout(() => state.listener?.({ data }), 0);
    return { type: "android", data };
  },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: state.rpc,
    from: () => ({ delete: () => ({ eq: state.removeToken }) }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

const settle = () => new Promise((done) => setTimeout(done, 60));

async function load(userId: string) {
  const push = await import("../lib/push-notifications");
  state.listener = ({ data }) => {
    if (push.claimNewDeviceToken(data)) void push.registerPushNotifications(userId, { force: true });
  };
  return push;
}

describe("registro push sin bucles", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    state.storage.clear();
    state.deviceToken = "fcm-1";
    state.rpc.mockReset().mockResolvedValue({ error: null });
    state.removeToken.mockReset().mockResolvedValue({ error: null });
  });

  it("si Supabase falla, hace un solo intento aunque el listener reemita el token", async () => {
    state.rpc.mockResolvedValue({ error: { message: "row-level security" } });
    const push = await load("a");
    await push.registerPushNotifications("a");
    await settle();
    await push.registerPushNotifications("a");
    await settle();
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });

  it("unifica llamadas simultáneas en un único RPC", async () => {
    const push = await load("a");
    await Promise.all([push.registerPushNotifications("a"), push.registerPushNotifications("a", { force: true })]);
    await settle();
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(state.rpc).toHaveBeenCalledWith("upsert_push_token", {
      p_installation_id: "install-1",
      p_expo_push_token: "ExponentPushToken[1]",
      p_fcm_token: "fcm-1",
      p_platform: "android",
    });
  });

  it("vuelve a registrar una vez cuando el token cambia de verdad", async () => {
    const push = await load("a");
    await push.registerPushNotifications("a");
    await settle();
    state.deviceToken = "fcm-2";
    state.listener?.({ data: "fcm-2" });
    await settle();
    expect(state.rpc).toHaveBeenCalledTimes(2);
  });

  it("borra el token al salir y registra de nuevo al volver a entrar", async () => {
    const push = await load("a");
    await push.registerPushNotifications("a");
    await settle();
    await push.clearPushTokenForLogout();
    expect(state.removeToken).toHaveBeenCalledWith("installation_id", "install-1");
    await push.registerPushNotifications("a");
    await settle();
    expect(state.rpc).toHaveBeenCalledTimes(2);
  });

  it("cerrar sesión a mitad del registro no vuelve a guardar el token", async () => {
    const push = await load("a");
    const pending = push.registerPushNotifications("a");
    await push.clearPushTokenForLogout();
    await pending;
    await settle();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("registra cada cambio de cuenta A, B, A", async () => {
    const push = await load("a");
    for (const user of ["a", "b", "a"]) {
      await push.registerPushNotifications(user);
      await settle();
    }
    expect(state.rpc).toHaveBeenCalledTimes(3);
  });
});
