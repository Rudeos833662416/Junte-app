import { View, type ViewProps } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { cn } from "@/lib/utils";
import { KeyboardSafeView } from "@/components/keyboard-safe-view";

export interface ScreenContainerProps extends ViewProps {
  /**
   * SafeArea edges to apply. Defaults to ["top", "left", "right"].
   * Bottom is typically handled by Tab Bar.
   */
  edges?: Edge[];
  /**
   * Tailwind className for the content area.
   */
  className?: string;
  /**
   * Additional className for the outer container (background layer).
   */
  containerClassName?: string;
  /**
   * Additional className for the SafeAreaView (content layer).
   */
  safeAreaClassName?: string;
  /**
   * Keeps the content above the software keyboard. Required on every screen with a TextInput.
   */
  keyboardAware?: boolean;
}

/**
 * A container component that properly handles SafeArea and background colors.
 */
export function ScreenContainer({
  children,
  edges = ["top", "left", "right"],
  className,
  containerClassName,
  safeAreaClassName,
  keyboardAware = false,
  style,
  ...props
}: ScreenContainerProps) {
  const content = <View className={cn("flex-1", className)}>{children}</View>;
  return (
    <View
      className={cn(
        "flex-1",
        "bg-background",
        containerClassName
      )}
      {...props}
    >
      <SafeAreaView
        edges={edges}
        className={cn("flex-1", safeAreaClassName)}
        style={style}
      >
        {keyboardAware ? <KeyboardSafeView>{content}</KeyboardSafeView> : content}
      </SafeAreaView>
    </View>
  );
}
