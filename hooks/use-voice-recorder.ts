import { useCallback, useEffect, useRef, useState } from "react";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";

export const MIN_VOICE_DURATION_MS = 700;
const KEEP_AWAKE_TAG = "chat-voice-recording";

type Options = {
  onRecorded: (uri: string, durationMs: number) => void;
  onTooShort: () => void;
  onPermissionDenied: () => void;
  onError: () => void;
};

/**
 * Grabadora de notas de voz. No sondea al grabador: solo cambia de estado al empezar,
 * bloquear y terminar, para no repintar el chat mientras se graba.
 */
export function useVoiceRecorder(options: Options) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [active, setActive] = useState(false);
  const [locked, setLocked] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  /** Sesión en curso; 0 = ninguna. Cambiarla invalida cualquier paso pendiente. */
  const sessionRef = useRef(0);
  const counterRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  // Las llamadas nativas van en serie: un stop nunca se cruza con un prepare.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(<T,>(task: () => Promise<T>) => {
    const next = queueRef.current.then(task, task);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const closeSession = useCallback(() => {
    sessionRef.current = 0;
    startedAtRef.current = null;
    if (mountedRef.current) {
      setActive(false);
      setLocked(false);
      setStartedAt(null);
    }
    void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
  }, []);

  const stopNative = useCallback(async () => {
    try {
      await recorder.stop();
    } catch {
      /* no estaba grabando o ya se liberó */
    }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
  }, [recorder]);

  const start = useCallback(() => {
    if (sessionRef.current) return;
    const session = ++counterRef.current;
    sessionRef.current = session;
    setActive(true);
    setLocked(false);
    void enqueue(async () => {
      const alive = () => sessionRef.current === session;
      if (!alive()) return;
      try {
        const permission = await requestRecordingPermissionsAsync();
        if (!permission.granted) {
          if (alive()) closeSession();
          optionsRef.current.onPermissionDenied();
          return;
        }
        if (!alive()) return;
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        if (!alive()) {
          await stopNative();
          return;
        }
        recorder.record();
        startedAtRef.current = Date.now();
        setStartedAt(startedAtRef.current);
        void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
      } catch {
        await stopNative();
        if (alive()) {
          closeSession();
          optionsRef.current.onError();
        }
      }
    });
  }, [closeSession, enqueue, recorder, stopNative]);

  const cancel = useCallback(() => {
    if (!sessionRef.current) return;
    const wasRecording = startedAtRef.current !== null;
    closeSession();
    if (wasRecording) void enqueue(stopNative);
  }, [closeSession, enqueue, stopNative]);

  const finish = useCallback(() => {
    if (!sessionRef.current) return;
    const began = startedAtRef.current;
    const durationMs = began ? Date.now() - began : 0;
    if (durationMs < MIN_VOICE_DURATION_MS) {
      cancel();
      optionsRef.current.onTooShort();
      return;
    }
    closeSession();
    void enqueue(async () => {
      await stopNative();
      const uri = recorder.uri;
      if (uri) optionsRef.current.onRecorded(uri, durationMs);
      else optionsRef.current.onError();
    });
  }, [cancel, closeSession, enqueue, recorder, stopNative]);

  const lock = useCallback(() => {
    if (sessionRef.current) setLocked(true);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (sessionRef.current) {
        const wasRecording = startedAtRef.current !== null;
        closeSession();
        if (wasRecording) void stopNative();
      }
    };
  }, [closeSession, stopNative]);

  return { active, locked, startedAt, start, finish, cancel, lock };
}
