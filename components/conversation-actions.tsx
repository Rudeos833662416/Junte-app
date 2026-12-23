import { Alert, Modal, Pressable, Text, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/hooks/use-colors";
import { blockErrorMessage, setUserBlocked, type BlockState } from "@/lib/blocking";
import { deleteConversation } from "@/lib/conversation-actions";

type Props = {
  otherId: string;
  name: string;
  blockState: BlockState;
  onClose: () => void;
  /** Se llama antes de borrar: el chat abierto deja de escribir en la caché. */
  onDelete?: () => void;
  onDeleteFailed?: () => void;
};

export function confirmBlockChange(otherId: string, name: string, block: boolean) {
  Alert.alert(
    block ? `¿Bloquear a ${name}?` : `¿Desbloquear a ${name}?`,
    block
      ? "No podrá enviarte mensajes ni ver tus Estados, y dejarán de ser amigos en Junta2."
      : "Podrá volver a escribirte. Para ser amigos tendrán que enviarse una nueva solicitud.",
    [
      { text: "Cancelar", style: "cancel" },
      {
        text: block ? "Bloquear" : "Desbloquear",
        style: block ? "destructive" : "default",
        onPress: () => {
          setUserBlocked(otherId, block)
            .then((state) => {
              if (!block && state === "them") Alert.alert("Desbloqueado", "Aún no pueden escribirse en este chat.");
            })
            .catch((error: unknown) => Alert.alert(block ? "No se pudo bloquear" : "No se pudo desbloquear", blockErrorMessage(error)));
        },
      },
    ],
  );
}

/** Menú de una conversación: se abre al mantenerla pulsada en la lista o desde el chat. */
export function ConversationActions({ otherId, name, blockState, onClose, onDelete, onDeleteFailed }: Props) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const blocked = blockState === "me";

  const confirmDelete = () => {
    onClose();
    Alert.alert("¿Eliminar conversación?", `Se eliminarán todos los mensajes con ${name} de tu cuenta. La otra persona conservará su copia.`, [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Eliminar",
        style: "destructive",
        onPress: () => {
          onDelete?.();
          deleteConversation(otherId).catch((error: unknown) => {
            onDeleteFailed?.();
            Alert.alert("No se pudo eliminar", `${blockErrorMessage(error)} La conversación se restauró.`);
          });
        },
      },
    ]);
  };

  const row = (icon: "block" | "lock-open" | "delete-outline", label: string, onPress: () => void, danger: boolean) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 8, borderRadius: 12, backgroundColor: pressed ? `${colors.muted}22` : "transparent" })}
    >
      <MaterialIcons name={icon} size={23} color={danger ? colors.error : colors.foreground} />
      <Text style={{ color: danger ? colors.error : colors.foreground, fontSize: 16 }}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal visible transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Cerrar" onPress={onClose} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" }}>
        <Pressable
          accessible={false}
          onPress={() => undefined}
          style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: Math.max(insets.bottom, 12) + 6, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surface }}
        >
          <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
            <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 17, fontWeight: "800" }}>{name}</Text>
            {blocked ? <Text style={{ color: colors.muted, fontSize: 13 }}>Bloqueaste a esta persona</Text> : null}
          </View>
          {row(blocked ? "lock-open" : "block", blocked ? "Desbloquear" : "Bloquear", () => {
            onClose();
            confirmBlockChange(otherId, name, !blocked);
          }, !blocked)}
          {row("delete-outline", "Eliminar conversación completa", confirmDelete, true)}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
