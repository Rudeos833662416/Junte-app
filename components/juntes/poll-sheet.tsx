import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Button, IconButton, Sheet, useInputStyle } from "@/components/juntes/ui";
import { useColors } from "@/hooks/use-colors";
import { newClientMessageId } from "@/lib/chat-message-model";
import { createPoll, junteErrorMessage } from "@/lib/juntes/api";

export function PollSheet({ visible, junteId, onClose, onCreated }: { visible: boolean; junteId: string; onClose: () => void; onCreated: () => void }) {
  const colors = useColors();
  const input = useInputStyle();
  const [id, setId] = useState(newClientMessageId);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [busy, setBusy] = useState(false);
  const filled = options.map((option) => option.trim()).filter(Boolean);
  const repeated = new Set(filled.map((option) => option.toLowerCase())).size !== filled.length;
  const valid = question.trim().length > 0 && filled.length >= 2 && !repeated;

  const create = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await createPoll(id, junteId, question, filled);
      setId(newClientMessageId());
      setQuestion("");
      setOptions(["", ""]);
      onCreated();
      onClose();
    } catch (error) {
      Alert.alert("No se creó la encuesta", junteErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title="Nueva encuesta" onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 10, paddingBottom: 14 }}>
        <TextInput value={question} onChangeText={setQuestion} maxLength={200} placeholder="¿A qué hora nos vemos?" placeholderTextColor={colors.muted} accessibilityLabel="Pregunta" style={input} />
        {options.map((option, index) => (
          <View key={index} style={{ flexDirection: "row", alignItems: "center" }}>
            <TextInput value={option} onChangeText={(text) => setOptions((current) => current.map((item, position) => (position === index ? text : item)))} maxLength={80} placeholder={`Opción ${index + 1}`} placeholderTextColor={colors.muted} accessibilityLabel={`Opción ${index + 1}`} style={[input, { flex: 1 }]} />
            {options.length > 2 ? <IconButton icon="close-circle-outline" label={`Quitar opción ${index + 1}`} color={colors.muted} onPress={() => setOptions((current) => current.filter((_, position) => position !== index))} /> : null}
          </View>
        ))}
        {options.length < 10 ? (
          <Pressable onPress={() => setOptions((current) => [...current, ""])} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
            <Text style={{ fontWeight: "800", color: colors.primary }}>＋ Agregar opción</Text>
          </Pressable>
        ) : null}
        {repeated ? <Text style={{ fontSize: 13, color: colors.error }}>Hay opciones repetidas.</Text> : null}
      </ScrollView>
      <Button label="Crear encuesta" busy={busy} disabled={!valid} onPress={() => void create()} />
    </Sheet>
  );
}
