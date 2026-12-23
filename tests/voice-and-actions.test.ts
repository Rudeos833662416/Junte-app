import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { blockStatesFromRows } from "../lib/blocking";
import { clampFraction, nextVoiceRate, remainingPlaybackMs, voicePalette, waveformBars } from "../lib/voice-playback";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/app-refresh", () => ({ useAppRefresh: () => ({ revision: 0 }) }));

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("notas de voz", () => {
  it("recorre 1x, 1.5x y 2x", () => {
    expect(nextVoiceRate(1)).toBe(1.5);
    expect(nextVoiceRate(1.5)).toBe(2);
    expect(nextVoiceRate(2)).toBe(1);
  });

  it("ajusta el tiempo restante a la velocidad", () => {
    expect(remainingPlaybackMs(2, 10, 1)).toBe(8000);
    expect(remainingPlaybackMs(2, 10, 2)).toBe(4000);
    expect(remainingPlaybackMs(11, 10, 1)).toBe(0);
    expect(clampFraction(Number.NaN)).toBe(0);
    expect(clampFraction(1.4)).toBe(1);
  });

  it("cada nota conserva su forma", () => {
    expect(waveformBars("a")).toEqual(waveformBars("a"));
    expect(waveformBars("a")).not.toEqual(waveformBars("b"));
    expect(waveformBars("a").every((bar) => bar >= 0.2 && bar <= 1)).toBe(true);
  });

  it("tiene contraste en las superficies pedidas", () => {
    for (const surface of ["#1F1E1D", "#151515"]) {
      expect(contrast(voicePalette(false, "dark").strong, surface)).toBeGreaterThan(4.5);
      expect(contrast(voicePalette(false, "dark").label, surface)).toBeGreaterThan(4.5);
    }
    for (const surface of ["#E9E6E1", "#FFF9EC"]) {
      expect(contrast(voicePalette(false, "light").strong, surface)).toBeGreaterThan(4.5);
      expect(contrast(voicePalette(false, "light").label, surface)).toBeGreaterThan(4.5);
    }
    expect(contrast(voicePalette(true, "dark").strong, "#FC4C02")).toBeGreaterThan(4.5);
  });

  it("al salir del chat se detiene el audio y una descarga tardía no suena", () => {
    const chat = readFileSync("app/chat/[id].tsx", "utf8");
    expect(chat).toContain("if (request !== voiceRequestRef.current) return;");
    expect(chat.match(/useAudioPlayer\(\)/g)).toHaveLength(1);
  });
});

describe("palomitas azules", () => {
  const source = readFileSync("components/message-ticks.tsx", "utf8");
  it("el azul se distingue en burbuja y lista", () => {
    for (const color of ["#0B63CE", "#53BDEB", "#665A4D", "#B9AA98", "#FFF9EC"]) expect(source).toContain(color);
    expect(contrast("#0B63CE", "#FFF9EC")).toBeGreaterThan(4.5);
    expect(contrast("#53BDEB", "#1F1E1D")).toBeGreaterThan(4.5);
  });
});

describe("bloqueo", () => {
  it("distingue quién bloqueó y prioriza el propio", () => {
    const states = blockStatesFromRows([
      { user_id: "me", friend_id: "a", blocked_by: "me" },
      { user_id: "b", friend_id: "me", blocked_by: "b" },
      { user_id: "c", friend_id: "me" },
      { user_id: "me", friend_id: "d", blocked_by: "d" },
      { user_id: "d", friend_id: "me", blocked_by: "me" },
    ], "me");
    expect(Object.fromEntries(states)).toEqual({ a: "me", b: "them", c: "me", d: "me" });
  });

  it("la lista abre el menú al mantener pulsado", () => {
    expect(readFileSync("app/messages/index.tsx", "utf8")).toContain("onLongPress");
    expect(readFileSync("components/conversation-actions.tsx", "utf8")).toContain("Eliminar conversación completa");
  });
});

describe("migración 0079", () => {
  const sql = readFileSync("supabase/migrations/0079_story_views_blocking_and_conversations.sql", "utf8");
  it("can_view_story conoce todos los modos que publica la app", () => {
    for (const mode of ["everyone", "public", "friends", "all_friends", "close_friends", "friends_except", "only_share_with"]) expect(sql).toContain(`'${mode}'`);
  });
});
