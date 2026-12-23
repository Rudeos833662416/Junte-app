import { describe, expect, it, vi } from "vitest";
import { createVoiceGesture, VOICE_CANCEL_X, VOICE_LOCK_Y } from "../lib/voice-gesture";

function setup() {
  const handlers = { onStart: vi.fn(), onRelease: vi.fn(), onCancel: vi.fn(), onLock: vi.fn() };
  return { handlers, gesture: createVoiceGesture(() => handlers) };
}

describe("gesto de nota de voz", () => {
  it("al subir el dedo queda grabando y soltar no envía", () => {
    const { handlers, gesture } = setup();
    gesture.begin();
    gesture.move(-3, -15); // el gesto anterior ya terminaba aquí (10 dp)
    gesture.move(-6, -40);
    gesture.move(-8, VOICE_LOCK_Y - 1);
    gesture.move(0, 0);
    gesture.end();
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onLock).toHaveBeenCalledTimes(1);
    expect(handlers.onRelease).not.toHaveBeenCalled();
    expect(handlers.onCancel).not.toHaveBeenCalled();
  });

  it("soltar sin bloquear envía una vez, aunque el dedo se haya movido", () => {
    const { handlers, gesture } = setup();
    gesture.begin();
    gesture.move(-30, -30);
    gesture.end();
    gesture.end();
    expect(handlers.onRelease).toHaveBeenCalledTimes(1);
  });

  it("deslizar a la izquierda cancela y soltar después no envía", () => {
    const { handlers, gesture } = setup();
    gesture.begin();
    gesture.move(VOICE_CANCEL_X - 1, -10);
    gesture.move(-200, -200);
    gesture.end();
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    expect(handlers.onLock).not.toHaveBeenCalled();
    expect(handlers.onRelease).not.toHaveBeenCalled();
  });

  it("tras enviar la nota bloqueada se puede grabar otra", () => {
    const { handlers, gesture } = setup();
    gesture.begin();
    gesture.move(0, VOICE_LOCK_Y);
    gesture.end();
    gesture.reset();
    gesture.begin();
    gesture.end();
    expect(handlers.onStart).toHaveBeenCalledTimes(2);
    expect(handlers.onRelease).toHaveBeenCalledTimes(1);
  });
});
