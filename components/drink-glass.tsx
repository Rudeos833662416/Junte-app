import { Image } from "expo-image";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, { Easing, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { drinkArt } from "@/components/drink-art";

/** Las imágenes son de 256 × 320 y el vaso ocupa lo mismo vacío que lleno. */
const ASPECT = 256 / 320;

/** Vaso vacío que se llena desde el fondo al brindar y se vacía al terminar. */
export function DrinkGlass({ variant, filled, height }: { variant: string; filled: boolean; height: number }) {
  const { empty, full, bottom, level } = drinkArt(variant);
  const width = Math.round(height * ASPECT);
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(filled ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) progress.value = filled ? 1 : 0;
    else if (filled) progress.value = withDelay(180, withTiming(1, { duration: 1_350, easing: Easing.inOut(Easing.quad) }));
    else progress.value = withTiming(0, { duration: 450, easing: Easing.in(Easing.quad) });
  }, [filled, progress, reduceMotion]);

  // Primero sube el líquido hasta su nivel; al final aparecen la espuma y el adorno.
  const fullClip = useAnimatedStyle(() => ({
    height: height * interpolate(progress.value, [0, 0.01, 0.8, 1], [0, 1 - bottom, 1 - level, 1]),
  }));
  const emptyClip = useAnimatedStyle(() => ({
    height: height * interpolate(progress.value, [0, 0.01, 0.8, 1], [1, bottom, level, 0]),
  }));

  return (
    <View style={{ width, height }}>
      <Animated.View style={[{ position: "absolute", top: 0, left: 0, width, overflow: "hidden" }, emptyClip]}>
        <Image source={empty} style={{ position: "absolute", top: 0, width, height }} contentFit="contain" />
      </Animated.View>
      <Animated.View style={[{ position: "absolute", bottom: 0, left: 0, width, overflow: "hidden" }, fullClip]}>
        <Image source={full} style={{ position: "absolute", bottom: 0, width, height }} contentFit="contain" />
      </Animated.View>
    </View>
  );
}
