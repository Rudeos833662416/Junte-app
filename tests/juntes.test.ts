import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => disk.get(key) ?? null,
    setItem: async (key: string, value: string) => void disk.set(key, value),
    removeItem: async (key: string) => void disk.delete(key),
    getAllKeys: async () => [...disk.keys()],
    multiRemove: async (keys: string[]) => keys.forEach((key) => disk.delete(key)),
  },
}));
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { onAuthStateChange: () => undefined } } }));

import * as model from "../lib/juntes/model";
import { routeForNotification } from "../lib/notification-routing";

const message = (id: string, minute: number, patch: Partial<model.JunteMessage> = {}): model.JunteMessage => ({
  id, junte_id: "j1", sender_id: "u1", kind: "text", body: id, poll_id: null, media_path: null, media_width: null, media_height: null,
  created_at: new Date(Date.UTC(2027, 0, 1, 10, minute)).toISOString(), deleted_at: null, ...patch,
});
const pending = (id: string) => message(id, 30, { local: { uri: null, state: "sending" } });

describe("modelo de Juntes", () => {
  it("une páginas y tiempo real sin duplicar ni resucitar mensajes eliminados", () => {
    const gone = message("a", 1, { deleted_at: "2027-01-01T11:00:00Z", body: "" });
    const merged = model.mergeMessages([message("b", 2), gone], [message("a", 1), message("c", 3), message("b", 2)]);
    expect(merged.map((item) => item.id)).toEqual(["c", "b", "a"]);
    expect(merged[2].deleted_at).toBeTruthy();
  });

  it("muestra lo pendiente al final y lo quita cuando el servidor lo confirma", () => {
    const list = model.withPending([message("a", 59)], [pending("x"), pending("y")]);
    expect(list.map((item) => item.id)).toEqual(["y", "x", "a"]);
    expect(model.withPending([message("x", 31)], [pending("x")])).toHaveLength(1);
  });

  it("cambiar de voto no suma dos veces y calcula porcentajes", () => {
    const poll: model.JuntePoll = { id: "p", kind: "attendance", question: "¿Vas?", options: [
      { id: "no", position: 1, label: "No voy", rsvp: "declined" }, { id: "yes", position: 0, label: "Voy", rsvp: "going" },
    ] };
    let votes = model.upsertVote([{ poll_id: "p", user_id: "u2", option_id: "yes" }], { poll_id: "p", user_id: "u1", option_id: "no" });
    votes = model.upsertVote(votes, { poll_id: "p", user_id: "u1", option_id: "yes" });
    const tally = model.tallyPoll(poll, votes, "u1");
    expect(tally.total).toBe(2);
    expect(tally.options.map((option) => [option.label, option.percent, option.selected])).toEqual([["Voy", 100, true], ["No voy", 0, false]]);
  });

  it("busca sin distinguir acentos, por nombre o lugar", () => {
    const juntes = [{ name: "Cumpleaños", place: "Café Ávila" }, { name: "Fútbol", place: null }] as model.Junte[];
    expect(model.filterJuntes(juntes, "avila")).toHaveLength(1);
    expect(model.filterJuntes(juntes, " FUTBOL ")).toHaveLength(1);
    expect(model.filterJuntes(juntes, "")).toHaveLength(2);
  });

  it("acepta el código suelto o dentro de un enlace", () => {
    expect(model.normalizeInviteCode(" abcdefgh23 ")).toBe("ABCDEFGH23");
    expect(model.normalizeInviteCode("https://x.supabase.co/functions/v1/junte-invite/ABCDEFGH23?web=1")).toBe("ABCDEFGH23");
    expect(model.normalizeInviteCode("ABC")).toBeNull();
    expect(model.normalizeInviteCode("ABCDEFGH01")).toBeNull();
  });

  it("dibuja el mes empezando en lunes", () => {
    const weeks = model.monthGrid(2027, 1); // febrero de 2027 empieza en lunes y tiene 28 días
    expect(weeks).toHaveLength(4);
    expect(weeks[0][0]).toBe(1);
    expect(model.monthGrid(2027, 0)[0]).toEqual([null, null, null, null, 1, 2, 3]);
  });

  it("la notificación abre el grupo y la invitación abre la lista", () => {
    expect(routeForNotification({ screen: "junte", junteId: "j1", activityType: "junte_message" })).toEqual({ pathname: "/juntes/j1" });
    expect(routeForNotification({ screen: "junte", junteId: "j1", activityType: "junte_invite" })).toEqual({ pathname: "/juntes" });
  });
});

describe("cola de mensajes del junte", () => {
  beforeEach(() => {
    disk.clear();
    vi.resetModules();
  });
  const offline = async () => {
    throw new Error("Network request failed");
  };

  it("sin internet el mensaje sobrevive a cerrar la app y se envía una vez, en orden", async () => {
    const before = await import("../lib/juntes/store");
    await before.enqueueMessage("u1", pending("m1"), offline);
    await before.enqueueMessage("u1", pending("m2"), offline);
    vi.resetModules();
    const after = await import("../lib/juntes/store");
    const sent: string[] = [];
    const send = async (item: model.JunteMessage) => {
      sent.push(item.id);
      return item;
    };
    await Promise.all([after.flushOutbox("u1", send), after.flushOutbox("u1", send)]);
    expect(sent).toEqual(["m1", "m2"]);
    expect(after.peekOutbox("u1")).toHaveLength(0);
  });

  it("un rechazo del servidor queda marcado y no frena a los demás", async () => {
    const store = await import("../lib/juntes/store");
    const send = async (item: model.JunteMessage) => {
      if (item.id === "bad") throw Object.assign(new Error("new row violates row-level security policy"), { code: "42501" });
      return item;
    };
    await store.enqueueMessage("u1", pending("bad"), send);
    await store.enqueueMessage("u1", pending("ok"), send);
    expect(store.peekOutbox("u1").map((item) => [item.id, item.local?.state])).toEqual([["bad", "failed"]]);
  });

  it("al cerrar sesión no quedan copias", async () => {
    const store = await import("../lib/juntes/store");
    await store.enqueueMessage("u1", pending("m1"), offline);
    await store.clearJuntesCache();
    expect([...disk.keys()]).toEqual([]);
    expect(store.peekOutbox("u1")).toHaveLength(0);
  });
});

describe("selector de fecha y hora", () => {
  it("cambia hora, minutos y a. m./p. m. sin mover el día", () => {
    const base = new Date(2027, 0, 31, 20, 30);
    expect(model.withTime(base, { hour: 12 })).toEqual(new Date(2027, 0, 31, 12, 30));
    expect(model.withTime(base, { pm: false })).toEqual(new Date(2027, 0, 31, 8, 30));
    expect(model.withTime(new Date(2027, 0, 31, 0, 5), { pm: true })).toEqual(new Date(2027, 0, 31, 12, 5));
    expect(model.withTime(base, { minute: 55 })).toEqual(new Date(2027, 0, 31, 20, 55));
    expect(model.withDay(base, new Date(2027, 1, 1))).toEqual(new Date(2027, 1, 1, 20, 30));
    expect(model.formatClock(new Date(2027, 0, 1, 0, 5))).toBe("12:05 a. m.");
    expect(model.formatClock(base)).toBe("8:30 p. m.");
  });
  it("ofrece el sábado solo si no coincide con hoy o mañana", () => {
    const labels = (day: number) => model.quickDates(new Date(2027, 0, day, 23)).map((item) => item.label);
    expect(labels(1)).toEqual(["Hoy", "Mañana"]); // viernes
    expect(labels(2)).toEqual(["Hoy", "Mañana"]); // sábado
    expect(labels(3)).toEqual(["Hoy", "Mañana", "Sábado"]);
    expect(model.quickDates(new Date(2027, 0, 3))[2].date).toEqual(new Date(2027, 0, 9));
  });
});

describe("contratos de Juntes", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  it("el menú abre Juntes y no se escriben colores fuera del tema", () => {
    expect(read("components/side-menu.tsx")).toContain('router.push("/juntes" as never)');
    for (const file of ["app/juntes/index.tsx", "app/juntes/[id].tsx", "app/juntes/nuevo.tsx", "components/juntes/ui.tsx", "components/juntes/junte-card.tsx", "components/juntes/message-row.tsx"]) {
      expect(read(file), file).not.toMatch(/#[0-9A-Fa-f]{6}/);
    }
  });
  it("no crea locales ni llena la campana de actividades", () => {
    const sql = read("supabase/migrations/0080_juntes.sql");
    expect(sql).not.toMatch(/insert into public\.(venues|activities)\b/);
    expect(read("lib/juntes/api.ts")).toContain('.neq("source", "device")');
  });
  it("el código de invitación coincide en base de datos, función y app", () => {
    const pattern = "[A-HJ-NP-Z2-9]{10}";
    for (const file of ["supabase/migrations/0080_juntes.sql", "supabase/functions/junte-invite/index.ts", "lib/juntes/model.ts"]) expect(read(file), file).toContain(pattern);
  });
});
