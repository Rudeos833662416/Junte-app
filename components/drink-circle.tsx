import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { DrinkGlass } from "@/components/drink-glass";
import { useColors } from "@/hooks/use-colors";
import { stepDrink, stepDrinkCategory, type Drink } from "@/lib/drinks";

type Props = {
  drink: Drink;
  onDrinkChange: (drink: Drink) => void;
  active: boolean;
  /** Inicio y fin del brindis en curso: el aro muestra el tiempo que queda. */
  startedAt: number | null;
  expiresAt: number | null;
  disabled?: boolean;
  onToggle: () => void;
};

const SWIPE_THRESHOLD = 36;
const RING_WIDTH = 5;

function remainingFraction(startedAt: number | null, expiresAt: number | null) {
  if (startedAt == null || expiresAt == null || expiresAt <= startedAt) return 1;
  return Math.min(1, Math.max(0, (expiresAt - Date.now()) / (expiresAt - startedAt)));
}

export function DrinkCircle({ drink, onDrinkChange, active, startedAt, expiresAt, disabled, onToggle }: Props) {
  const colors = useColors();
  const { width: screenWidth } = useWindowDimensions();
  // Diámetro proporcional a la referencia (285 de 672 px de ancho).
  const SIZE = Math.round((Math.min(screenWidth, 500) * 285) / 672);
  const RING = SIZE + 34;
  const radius = (RING - RING_WIDTH) / 2;
  const circumference = 2 * Math.PI * radius;
  const [remaining, setRemaining] = useState(1);
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) return;
    const update = () => setRemaining(remainingFraction(startedAt, expiresAt));
    update();
    const timer = setInterval(update, 15_000);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => {
      clearInterval(timer);
      loop.stop();
    };
  }, [active, expiresAt, pulse, startedAt]);

  const panResponder = useMemo(() => {
    const change = (next: Drink) => {
      onDrinkChange(next);
      if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !disabled,
      onStartShouldSetPanResponderCapture: () => !disabled,
      onMoveShouldSetPanResponder: (_, g) => !disabled && (Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6),
      onMoveShouldSetPanResponderCapture: (_, g) => !disabled && (Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6),
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (event, g) => {
        const absX = Math.abs(g.dx);
        const absY = Math.abs(g.dy);
        if (absX > SWIPE_THRESHOLD && absX > absY) return change(stepDrink(drink, g.dx < 0 ? 1 : -1));
        if (absY > SWIPE_THRESHOLD && absY > absX) return change(stepDrinkCategory(drink, g.dy < 0 ? 1 : -1));
        if (absX > 12 || absY > 12) return;
        // Los hijos no reciben toques, así que locationX siempre es relativo al círculo.
        const x = event.nativeEvent.locationX;
        if (x < SIZE * 0.22) return change(stepDrink(drink, -1));
        if (x > SIZE * 0.78) return change(stepDrink(drink, 1));
        onToggle();
      },
    });
  }, [SIZE, disabled, drink, onDrinkChange, onToggle]);

  return (
    <View style={{ alignItems: "center" }}>
      <View style={{ width: RING, height: RING, alignItems: "center", justifyContent: "center" }}>
        {active ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: "absolute",
              width: SIZE + 16,
              height: SIZE + 16,
              borderRadius: (SIZE + 16) / 2,
              backgroundColor: colors.primary,
              opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.2, 0.5] }),
              transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.05] }) }],
            }}
          />
        ) : null}
        <Svg width={RING} height={RING} pointerEvents="none" style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
          <Circle cx={RING / 2} cy={RING / 2} r={radius} stroke={colors.primary} strokeOpacity={0.25} strokeWidth={RING_WIDTH} fill="none" />
          <Circle
            cx={RING / 2}
            cy={RING / 2}
            r={radius}
            stroke={colors.primary}
            strokeWidth={RING_WIDTH}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - (active ? remaining : 1))}
          />
        </Svg>

        <View
          {...panResponder.panHandlers}
          accessible
          accessibilityRole="button"
          accessibilityState={{ disabled: Boolean(disabled), selected: active }}
          accessibilityLabel={active ? `Brindando con ${drink.categoryLabel} ${drink.variant}` : `Brindar con ${drink.categoryLabel} ${drink.variant}`}
          accessibilityHint="Usa aumentar o disminuir para cambiar de bebida"
          accessibilityActions={[{ name: "activate" }, { name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (disabled) return;
            if (nativeEvent.actionName === "activate") onToggle();
            else onDrinkChange(stepDrink(drink, nativeEvent.actionName === "increment" ? 1 : -1));
          }}
          style={{ width: SIZE, height: SIZE, borderRadius: SIZE / 2, backgroundColor: colors.primary, opacity: disabled ? 0.85 : 1 }}
        >
          <View pointerEvents="none" style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="chevron-back" size={22} color="rgba(255,255,255,0.75)" style={{ position: "absolute", left: 10 }} />
            <Ionicons name="chevron-forward" size={22} color="rgba(255,255,255,0.75)" style={{ position: "absolute", right: 10 }} />
            <DrinkGlass variant={drink.variant} filled={active} height={Math.round(SIZE * 0.6)} />
            <Text numberOfLines={1} style={{ marginTop: 2, maxWidth: SIZE - 56, textAlign: "center", color: "#FFFFFF", fontWeight: "800", fontSize: 16 }}>
              {drink.variant}
            </Text>
            <Text style={{ marginTop: 1, color: "#FFFFFF", fontSize: 12, fontWeight: "600" }}>{drink.categoryLabel}</Text>
          </View>
        </View>
      </View>

      {active ? (
        <Pressable onPress={onToggle} disabled={disabled} accessibilityRole="button" hitSlop={10} style={{ marginTop: 10 }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.foreground }}>Terminar brindis</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
