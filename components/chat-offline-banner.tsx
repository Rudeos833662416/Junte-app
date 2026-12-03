import { memo } from "react";
import { Text, View } from "react-native";

type Props = {
  visible: boolean;
  color: string;
  background: string;
  border: string;
};

function ChatOfflineBannerImpl({ visible, color, background, border }: Props) {
  if (!visible) return null;
  return (
    <View
      style={{
        marginBottom: 8,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: background,
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
    >
      <Text style={{ color, fontSize: 12, fontWeight: "700" }}>
        Sin conexión · tus mensajes se enviarán al reconectar
      </Text>
    </View>
  );
}

export const ChatOfflineBanner = memo(ChatOfflineBannerImpl);
