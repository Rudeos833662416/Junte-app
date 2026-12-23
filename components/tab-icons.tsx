import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

const PATHS = {
  home: ["M3 11 12 3.5 21 11", "M5.5 9.5V20h4.5v-5.5h4V20h4.5V9.5"],
  friends: ["M2.5 19.5c0-3.3 2.9-5 6.5-5s6.5 1.7 6.5 5Z", "M16 5.2a3 3 0 0 1 0 5.8", "M18 14.8c2.2.6 3.5 2.2 3.5 4.7H18.5"],
  chat: ["M12 3.5a8.5 8.5 0 0 0-7.4 12.7L3.5 20.5l4.4-1.1A8.5 8.5 0 1 0 12 3.5Z", "M8 12h.01M12 12h.01M16 12h.01"],
  events: ["M3 5h18v4.5a2.5 2.5 0 0 0 0 5V19H3v-4.5a2.5 2.5 0 0 0 0-5Z", "m12 8.4 1.1 2.3 2.5.3-1.9 1.7.5 2.5-2.2-1.3-2.2 1.3.5-2.5-1.9-1.7 2.5-.3Z"],
  pin: ["M12 21.5s-7-6.1-7-11.5a7 7 0 0 1 14 0c0 5.4-7 11.5-7 11.5Z"],
} as const;

/** Iconos de la barra con trazo grueso (las fuentes de iconos no permiten cambiarlo). */
export function TabIcon({ name, color, size = 26 }: { name: keyof typeof PATHS; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name].map((d) => (
        <Path key={d} d={d} />
      ))}
      {name === "friends" ? <Circle cx={9} cy={8} r={3.5} /> : null}
      {name === "pin" ? <Circle cx={12} cy={10} r={2.5} /> : null}
    </Svg>
  );
}

/** Botón "Mapa" como burbuja de pensamiento: círculo elevado con dos burbujas escalonadas. */
export function MapThoughtButton({ color, halo }: { color: string; halo: string }) {
  const bubble = (size: number, left: number, bottom: number) => (
    <View style={{ position: "absolute", left, bottom, width: size, height: size, borderRadius: size / 2, backgroundColor: color, borderWidth: 1.5, borderColor: halo }} />
  );
  return (
    <View style={{ width: 54, height: 54, marginTop: -28 }}>
      <View style={{ width: 54, height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center", backgroundColor: color, borderWidth: 4, borderColor: halo, elevation: 8, shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 3 } }}>
        <TabIcon name="pin" color="#17120E" size={26} />
      </View>
      {bubble(14, -4, 2)}
      {bubble(8, -10, -3)}
    </View>
  );
}
