import { memo } from "react";
import { TextInput, type TextInputProps } from "react-native";

type Props = TextInputProps & {
  value: string;
  onChangeText: (text: string) => void;
};

function ChatComposerInputImpl({ value, onChangeText, ...rest }: Props) {
  return <TextInput value={value} onChangeText={onChangeText} {...rest} />;
}

export const ChatComposerInput = memo(ChatComposerInputImpl);
