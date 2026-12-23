import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Animated, Pressable, type StyleProp, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { createVoiceGesture, VOICE_LOCK_Y } from "@/lib/voice-gesture";

type Props = {
  children: ReactNode;
  recording: boolean;
  locked?: boolean;
  hasText?: boolean;
  onPressSendText: () => void;
  onStartHold: () => void;
  onReleaseSend: () => void;
  onCancel: () => void;
  onLock: () => void;
  /** Lector de pantalla: no puede mantener y deslizar, así que graba en manos libres. */
  onAccessibilityRecord: () => void;
  style?: StyleProp<ViewStyle>;
  hintColor: string;
  hintBackground: string;
  accessibilityLabel: string;
};

export function VoiceRecordGestureButton({
  children,
  recording,
  locked = false,
  hasText = false,
  onPressSendText,
  onStartHold,
  onReleaseSend,
  onCancel,
  onLock,
  onAccessibilityRecord,
  style,
  hintColor,
  hintBackground,
  accessibilityLabel,
}: Props) {
  const handlersRef = useRef({ onStart: onStartHold, onRelease: onReleaseSend, onCancel, onLock });
  useEffect(() => {
    handlersRef.current = { onStart: onStartHold, onRelease: onReleaseSend, onCancel, onLock };
  }, [onCancel, onLock, onReleaseSend, onStartHold]);

  const drag = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const machine = useMemo(() => createVoiceGesture(() => handlersRef.current), []);

  const wasRecordingRef = useRef(false);
  useEffect(() => {
    if (wasRecordingRef.current && !recording) machine.reset();
    wasRecordingRef.current = recording;
    if (!recording || locked) drag.setValue({ x: 0, y: 0 });
  }, [drag, locked, machine, recording]);

  // Un solo Pan: el LongPress anterior se cancelaba al mover el dedo 10 dp y daba
  // la nota por terminada antes de llegar a bloquear o cancelar.
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .maxPointers(1)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onBegin(() => machine.begin())
        .onUpdate((event) => drag.setValue(machine.move(event.translationX, event.translationY)))
        .onFinalize(() => {
          drag.setValue({ x: 0, y: 0 });
          machine.end();
        }),
    [drag, machine],
  );

  if (hasText || locked) {
    return (
      <Pressable
        onPress={hasText ? onPressSendText : onReleaseSend}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [style, { opacity: pressed ? 0.72 : 1 }]}
      >
        {children}
      </Pressable>
    );
  }

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={onAccessibilityRecord}
        style={[style, { transform: [{ translateX: drag.x }, { translateY: drag.y }, { scale: recording ? 1.15 : 1 }] }]}
      >
        {recording ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: "absolute",
              bottom: 58,
              width: 36,
              paddingVertical: 8,
              borderRadius: 18,
              alignItems: "center",
              backgroundColor: hintBackground,
              opacity: drag.y.interpolate({ inputRange: [VOICE_LOCK_Y, 0], outputRange: [1, 0.85], extrapolate: "clamp" }),
            }}
          >
            <MaterialIcons name="lock-open" size={18} color={hintColor} />
            <MaterialIcons name="keyboard-arrow-up" size={18} color={hintColor} />
          </Animated.View>
        ) : null}
        {children}
      </Animated.View>
    </GestureDetector>
  );
}
