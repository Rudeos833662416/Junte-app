import { useState } from "react";
import { Keyboard, Modal, Pressable, Text, TextInput, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardSafeView } from "@/components/keyboard-safe-view";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { dismissKeyboardOr } from "@/lib/dismiss-keyboard";
import type { ChatMessageActionPolicy } from "@/lib/chat-message-actions-policy";

export const CHAT_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;

type IconName = React.ComponentProps<typeof MaterialIcons>["name"];

type Props = {
  body: string;
  policy: ChatMessageActionPolicy;
  failed: boolean;
  myReaction?: string;
  colors: { surface: string; border: string; foreground: string; muted: string; primary: string; background: string; error: string };
  onClose: () => void;
  onReply: () => void;
  onCopy: () => void;
  onRetry: () => void;
  onReact: (emoji: string) => void;
  onEdit: (body: string) => void;
  onDeleteForAll: () => void;
  onDeleteForMe: () => void;
};

export function ChatMessageActions({ body, policy, failed, myReaction, colors, onClose, onReply, onCopy, onRetry, onReact, onEdit, onDeleteForAll, onDeleteForMe }: Props) {
  const insets = useSafeAreaInsets();
  const { isKeyboardVisible } = useKeyboardInset();
  const [step, setStep] = useState<"menu" | "edit" | "delete">("menu");
  const [draft, setDraft] = useState(body);

  const run = (action: () => void) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onClose();
    action();
  };

  const row = (icon: IconName, label: string, onPress: () => void, danger = false) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 8, borderRadius: 12, backgroundColor: pressed ? `${colors.muted}22` : "transparent" })}
    >
      <MaterialIcons name={icon} size={22} color={danger ? colors.error : colors.foreground} />
      <Text style={{ color: danger ? colors.error : colors.foreground, fontSize: 16 }}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal visible transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={step === "menu" ? onClose : () => setStep("menu")}>
      <KeyboardSafeView modal>
        <Pressable accessibilityLabel="Cerrar" style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" }} onPress={() => dismissKeyboardOr(onClose)}>
          <Pressable
            accessible={false}
            onPress={() => Keyboard.dismiss()}
            style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: isKeyboardVisible ? 12 : Math.max(insets.bottom, 12) + 6, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surface }}
          >
            {step === "menu" ? (
              <>
                {policy.canReact ? (
                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 10 }}>
                    {CHAT_REACTIONS.map((emoji) => {
                      const selected = myReaction === emoji;
                      return (
                        <Pressable
                          key={emoji}
                          onPress={() => run(() => onReact(emoji))}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          accessibilityLabel={selected ? `Quitar reacción ${emoji}` : `Reaccionar ${emoji}`}
                          style={({ pressed }) => ({ width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: 24, backgroundColor: selected ? `${colors.primary}44` : `${colors.muted}22`, transform: [{ scale: pressed ? 1.15 : 1 }] })}
                        >
                          <Text style={{ fontSize: 25 }}>{emoji}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
                {failed ? row("refresh", "Reintentar", () => run(onRetry)) : null}
                {policy.canReply ? row("reply", "Responder", () => run(onReply)) : null}
                {body ? row("content-copy", "Copiar", () => run(onCopy)) : null}
                {policy.canEdit ? row("edit", "Editar", () => setStep("edit")) : null}
                {policy.canDelete || policy.canDeleteForMe
                  ? row("delete-outline", policy.canDelete ? "Eliminar" : "Eliminar para mí", () => (policy.canDelete ? setStep("delete") : run(onDeleteForMe)), true)
                  : null}
              </>
            ) : null}
            {step === "delete" ? (
              <>
                <Text style={{ color: colors.foreground, fontSize: 17, fontWeight: "700", paddingHorizontal: 8, marginBottom: 6 }}>¿Eliminar mensaje?</Text>
                {row("delete-forever", "Eliminar para todos", () => run(onDeleteForAll), true)}
                {row("delete-outline", "Eliminar para mí", () => run(onDeleteForMe), true)}
                {row("close", "Cancelar", onClose)}
              </>
            ) : null}
            {step === "edit" ? (
              <View style={{ gap: 10 }}>
                <Text style={{ color: colors.foreground, fontSize: 17, fontWeight: "700" }}>Editar mensaje</Text>
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  autoFocus
                  multiline
                  maxLength={2000}
                  accessibilityLabel="Texto del mensaje"
                  style={{ minHeight: 48, maxHeight: 160, borderRadius: 16, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.foreground, backgroundColor: colors.background }}
                />
                <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                  <Pressable onPress={() => setStep("menu")} accessibilityRole="button" style={{ minHeight: 44, paddingHorizontal: 16, justifyContent: "center" }}>
                    <Text style={{ color: colors.muted, fontWeight: "700" }}>Cancelar</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => run(() => onEdit(draft.trim()))}
                    disabled={!draft.trim() || draft.trim() === body.trim()}
                    accessibilityRole="button"
                    style={{ minHeight: 44, paddingHorizontal: 20, justifyContent: "center", borderRadius: 22, backgroundColor: colors.primary, opacity: !draft.trim() || draft.trim() === body.trim() ? 0.4 : 1 }}
                  >
                    <Text style={{ color: colors.background, fontWeight: "800" }}>Guardar</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </KeyboardSafeView>
    </Modal>
  );
}
