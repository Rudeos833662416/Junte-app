import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { Platform } from "react-native";

const SOUND_MS = 2_000;

/** Choque de vasos y vertido al brindar. Suena sobre la música de la persona, sin pausarla. */
export async function playToastSound() {
  if (Platform.OS === "web") return;
  try {
    await setAudioModeAsync({ interruptionMode: "mixWithOthers", playsInSilentMode: false });
    const player = createAudioPlayer(require("@/assets/sounds/brindis.wav"));
    player.volume = 0.6;
    player.play();
    setTimeout(() => {
      player.remove();
      // Las notas de voz del chat sí deben pausar lo que esté sonando.
      void setAudioModeAsync({ interruptionMode: "doNotMix", playsInSilentMode: true }).catch(() => undefined);
    }, SOUND_MS + 500);
  } catch (error) {
    console.warn("[brindis] Sonido no disponible:", error);
  }
}
