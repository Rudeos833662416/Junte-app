export const VOICE_RATES = [1, 1.5, 2] as const;
export type VoiceRate = (typeof VOICE_RATES)[number];

export function nextVoiceRate(rate: VoiceRate): VoiceRate {
  return VOICE_RATES[(VOICE_RATES.indexOf(rate) + 1) % VOICE_RATES.length];
}

export function clampFraction(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** Milisegundos reales que faltan para terminar a la velocidad indicada. */
export function remainingPlaybackMs(currentSec: number, totalSec: number, rate: number) {
  return Math.max(0, ((totalSec - currentSec) / Math.max(rate, 0.1)) * 1000);
}

/**
 * Los mensajes no guardan niveles de audio, así que la forma se deriva del id: es decorativa,
 * pero cada nota conserva siempre la suya.
 */
export function waveformBars(seed: string, count = 30): number[] {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i += 1) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  return Array.from({ length: count }, (_, index) => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) + index;
    const noise = ((state >>> 0) % 1000) / 1000;
    const swell = 0.6 + 0.4 * Math.sin((index / count) * Math.PI * 3 + (seed.length % 7));
    return Math.max(0.2, Math.min(1, 0.25 + noise * 0.75 * swell));
  });
}

/** Colores con contraste suficiente en la burbuja naranja y en las superficies oscura y clara. */
export function voicePalette(mine: boolean, scheme: "light" | "dark") {
  if (mine) return { strong: "#17120E", rest: "#17120E59", label: "#17120E", button: "#17120E22" };
  return scheme === "dark"
    ? { strong: "#FF7A3D", rest: "#8C8279", label: "#D8CFC2", button: "#FF7A3D26" }
    : { strong: "#B83600", rest: "#9A8F84", label: "#574C41", button: "#B836001F" };
}
