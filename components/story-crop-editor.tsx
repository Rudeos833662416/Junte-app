import * as ImageManipulator from "expo-image-manipulator";
import { Image as ExpoImage } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, PanResponder, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type Rect = { x: number; y: number; w: number; h: number };
type Size = { width: number; height: number };
const MIN = 64;
const HANDLE = 36;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Recorte libre: se arrastra el marco para moverlo y las esquinas para cambiar su tamaño. */
export function StoryCropEditor({ uri, onCancel, onDone }: { uri: string; onCancel: () => void; onDone: (uri: string) => void }) {
  const insets = useSafeAreaInsets();
  const [source, setSource] = useState<Size | null>(null);
  const [box, setBox] = useState<Size | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const rectRef = useRef<Rect | null>(null);
  rectRef.current = rect;

  useEffect(() => {
    let active = true;
    void ImageManipulator.ImageManipulator.manipulate(uri).renderAsync()
      .then((image) => { if (active) setSource({ width: image.width, height: image.height }); })
      .catch(() => { Alert.alert("No se pudo abrir la imagen"); onCancel(); });
    return () => { active = false; };
    // onCancel cambia en cada render del padre; solo importa la imagen.
  }, [uri]); // eslint-disable-line react-hooks/exhaustive-deps

  // Área que ocupa la imagen (ajustada con "contain") dentro del hueco disponible.
  const frame = useMemo(() => {
    if (!source || !box) return null;
    const scale = Math.min(box.width / source.width, box.height / source.height);
    const w = source.width * scale;
    const h = source.height * scale;
    return { x: (box.width - w) / 2, y: (box.height - h) / 2, w, h, scale };
  }, [source, box]);
  const frameRef = useRef(frame);
  frameRef.current = frame;

  useEffect(() => {
    if (frame) setRect({ x: 0, y: 0, w: frame.w, h: frame.h });
  }, [frame]);

  const responders = useMemo(() => {
    const make = (sx: -1 | 0 | 1, sy: -1 | 0 | 1) => {
      let start: Rect | null = null;
      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => { start = rectRef.current; },
        onPanResponderMove: (_, g) => {
          const bounds = frameRef.current;
          if (!start || !bounds) return;
          if (!sx && !sy) {
            setRect({ ...start, x: clamp(start.x + g.dx, 0, bounds.w - start.w), y: clamp(start.y + g.dy, 0, bounds.h - start.h) });
            return;
          }
          const left = sx < 0 ? clamp(start.x + g.dx, 0, start.x + start.w - MIN) : start.x;
          const top = sy < 0 ? clamp(start.y + g.dy, 0, start.y + start.h - MIN) : start.y;
          const right = sx > 0 ? clamp(start.x + start.w + g.dx, left + MIN, bounds.w) : start.x + start.w;
          const bottom = sy > 0 ? clamp(start.y + start.h + g.dy, top + MIN, bounds.h) : start.y + start.h;
          setRect({ x: left, y: top, w: right - left, h: bottom - top });
        },
      });
    };
    return { move: make(0, 0), corners: ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([x, y]) => ({ x, y, pan: make(x, y) })) };
  }, []);

  const apply = async () => {
    if (!rect || !frame || !source || busy) return;
    setBusy(true);
    try {
      const originX = clamp(Math.round(rect.x / frame.scale), 0, source.width - 1);
      const originY = clamp(Math.round(rect.y / frame.scale), 0, source.height - 1);
      const width = clamp(Math.round(rect.w / frame.scale), 1, source.width - originX);
      const height = clamp(Math.round(rect.h / frame.scale), 1, source.height - originY);
      const image = await ImageManipulator.ImageManipulator.manipulate(uri).crop({ originX, originY, width, height }).renderAsync();
      const saved = await image.saveAsync({ compress: 0.95, format: ImageManipulator.SaveFormat.JPEG });
      onDone(saved.uri);
    } catch {
      setBusy(false);
      Alert.alert("No se pudo recortar", "Inténtalo de nuevo.");
    }
  };

  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 30, backgroundColor: "#000000", paddingTop: insets.top + 12, paddingBottom: Math.max(insets.bottom, 16) }}>
      <View style={{ flex: 1, margin: 20 }} onLayout={(e) => setBox({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
        {frame ? (
          <View style={{ position: "absolute", left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
            <ExpoImage source={{ uri }} style={{ width: frame.w, height: frame.h }} contentFit="fill" />
            {rect ? (
              <>
                <View {...responders.move.panHandlers} style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.w, height: rect.h, borderWidth: 2, borderColor: "#FFFFFF", backgroundColor: "rgba(252,76,2,0.14)" }} />
                {responders.corners.map(({ x, y, pan }) => (
                  <View key={`${x}${y}`} {...pan.panHandlers} style={{ position: "absolute", left: rect.x + (x > 0 ? rect.w : 0) - HANDLE / 2, top: rect.y + (y > 0 ? rect.h : 0) - HANDLE / 2, width: HANDLE, height: HANDLE, alignItems: "center", justifyContent: "center" }}>
                    <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: "#FC4C02", borderWidth: 2, borderColor: "#FFFFFF" }} />
                  </View>
                ))}
              </>
            ) : null}
          </View>
        ) : (
          <ActivityIndicator color="#FFFFFF" />
        )}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 24 }}>
        <Pressable onPress={onCancel} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: "#FFFFFF", fontSize: 16 }}>Cancelar</Text>
        </Pressable>
        <Pressable onPress={() => void apply()} disabled={busy || !rect} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: "#FC4C02", fontSize: 16, fontWeight: "800" }}>{busy ? "Recortando…" : "Recortar"}</Text>
        </Pressable>
      </View>
    </View>
  );
}
