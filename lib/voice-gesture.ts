/** Distancias (dp) para cancelar deslizando a la izquierda o bloquear deslizando hacia arriba. */
export const VOICE_CANCEL_X = -90;
export const VOICE_LOCK_Y = -70;

export type VoiceGestureHandlers = {
  onStart: () => void;
  onRelease: () => void;
  onCancel: () => void;
  onLock: () => void;
};

/**
 * Máquina de estados de "mantén pulsado para grabar". Un único gesto decide:
 * soltar envía, izquierda cancela, arriba bloquea. Tras cancelar o bloquear,
 * levantar el dedo ya no hace nada.
 */
export function createVoiceGesture(getHandlers: () => VoiceGestureHandlers) {
  let phase: "idle" | "holding" | "locked" | "done" = "idle";
  return {
    begin() {
      if (phase === "locked") return;
      phase = "holding";
      getHandlers().onStart();
    },
    /** Devuelve el desplazamiento visual del botón. */
    move(dx: number, dy: number) {
      if (phase !== "holding") return { x: 0, y: 0 };
      if (dy <= VOICE_LOCK_Y && Math.abs(dy) >= Math.abs(dx)) {
        phase = "locked";
        getHandlers().onLock();
        return { x: 0, y: 0 };
      }
      if (dx <= VOICE_CANCEL_X) {
        phase = "done";
        getHandlers().onCancel();
        return { x: 0, y: 0 };
      }
      // Solo se mueve en el eje dominante, para que el gesto se entienda.
      return Math.abs(dy) >= Math.abs(dx) ? { x: 0, y: Math.min(0, dy) } : { x: Math.min(0, dx), y: 0 };
    },
    end() {
      if (phase === "holding") {
        phase = "idle";
        getHandlers().onRelease();
      } else if (phase === "done") {
        phase = "idle";
      }
    },
    /** La grabación terminó por otra vía (enviar, descartar, duración máxima). */
    reset() {
      phase = "idle";
    },
    get phase() {
      return phase;
    },
  };
}
