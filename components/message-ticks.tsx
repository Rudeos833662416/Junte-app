import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { View } from "react-native";
import { TICK_LABEL, type MessageStatus } from "@/lib/message-status";
import { useThemeContext } from "@/lib/theme-provider";

/**
 * Palomitas: una gris (enviado), dos grises (entregado), dos azules (leído).
 * Sobre la burbuja naranja llevan un fondo claro: el azul directo sobre naranja no se distingue.
 */
export function MessageTicks({ status, onBubble = false }: { status: MessageStatus; onBubble?: boolean }) {
  const { colorScheme } = useThemeContext();
  const light = onBubble || colorScheme === "light";
  const color = status === "read" ? (light ? "#0B63CE" : "#53BDEB") : light ? "#665A4D" : "#B9AA98";
  const icon = status === "sending" ? "schedule" : status === "sent" ? "done" : "done-all";
  if (status === "failed") return null;
  return (
    <View
      accessible
      accessibilityLabel={TICK_LABEL[status]}
      style={onBubble ? { paddingHorizontal: 4, height: 15, borderRadius: 8, justifyContent: "center", backgroundColor: "#FFF9EC" } : undefined}
    >
      <MaterialIcons name={icon} size={onBubble ? 13 : 15} color={color} />
    </View>
  );
}
