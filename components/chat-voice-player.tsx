import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, Text, View } from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useAudioPlayerStatus, type AudioPlayer } from "expo-audio";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import type { ChatMessage } from "@/lib/chat-message-model";
import { resolveCachedChatAudio } from "@/lib/media-upload";
import { useThemeContext } from "@/lib/theme-provider";
import { clampFraction, nextVoiceRate, remainingPlaybackMs, voicePalette, waveformBars, type VoiceRate } from "@/lib/voice-playback";

const BAR_WIDTH = 3;
const BAR_GAP = 2;
const BAR_COUNT = 28;
const WAVE_WIDTH = BAR_COUNT * (BAR_WIDTH + BAR_GAP) - BAR_GAP;
const WAVE_HEIGHT = 28;
/** Diferencia (en fracción) a partir de la cual se corrige la barra en vez de dejarla seguir. */
const DRIFT_TOLERANCE = 0.02;

/** La velocidad elegida vale para las siguientes notas, como en otras apps de mensajería. */
let preferredRate: VoiceRate = 1;

export function formatVoiceTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function Bars({ bars, color }: { bars: number[]; color: string }) {
  return (
    <View style={{ width: WAVE_WIDTH, height: WAVE_HEIGHT, flexDirection: "row", alignItems: "center", gap: BAR_GAP }}>
      {bars.map((level, index) => (
        <View key={index} style={{ width: BAR_WIDTH, height: Math.round(level * WAVE_HEIGHT), borderRadius: BAR_WIDTH / 2, backgroundColor: color }} />
      ))}
    </View>
  );
}

type Palette = ReturnType<typeof voicePalette>;

type LayoutProps = {
  seed: string;
  palette: Palette;
  playing: boolean;
  progress: SharedValue<number>;
  label: string;
  rate: VoiceRate | null;
  onRate?: () => void;
  onToggle: () => void;
  onLongPress: () => void;
  onScrub?: (fraction: number) => void;
  onSeek: (fraction: number) => void;
};

function VoiceLayout({ seed, palette, playing, progress, label, rate, onRate, onToggle, onLongPress, onScrub, onSeek }: LayoutProps) {
  const bars = useMemo(() => waveformBars(seed, BAR_COUNT), [seed]);
  const played = useAnimatedStyle(() => ({ width: progress.value * WAVE_WIDTH }));
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: progress.value * WAVE_WIDTH - 5 }] }));

  const callbacks = useRef({ onScrub, onSeek });
  useEffect(() => {
    callbacks.current = { onScrub, onSeek };
  }, [onScrub, onSeek]);
  const startX = useRef(0);
  // Solo captura el arrastre horizontal: la lista sigue desplazándose y no se activa "deslizar para responder".
  const [responder] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, g) => Math.abs(g.dx) > 3 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_event, g) => callbacks.current.onScrub?.(clampFraction((startX.current + g.dx) / WAVE_WIDTH)),
      onPanResponderRelease: (_event, g) => callbacks.current.onSeek(clampFraction((startX.current + g.dx) / WAVE_WIDTH)),
      onPanResponderTerminate: (_event, g) => callbacks.current.onSeek(clampFraction((startX.current + g.dx) / WAVE_WIDTH)),
    }),
  );

  return (
    <View style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Pressable
        onPress={onToggle}
        onLongPress={onLongPress}
        delayLongPress={280}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={playing ? "Pausar nota de voz" : "Reproducir nota de voz"}
        style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: palette.button, alignItems: "center", justifyContent: "center" }}
      >
        <MaterialIcons name={playing ? "pause" : "play-arrow"} size={25} color={palette.strong} />
      </Pressable>
      <View>
        <View {...responder.panHandlers}>
          <Pressable
            onPressIn={(event) => { startX.current = event.nativeEvent.locationX; }}
            onPress={(event) => onSeek(clampFraction(event.nativeEvent.locationX / WAVE_WIDTH))}
            onLongPress={onLongPress}
            delayLongPress={280}
            accessibilityRole="adjustable"
            accessibilityLabel="Posición de la nota de voz. Toca o arrastra para moverte"
            style={{ width: WAVE_WIDTH, height: 34, justifyContent: "center" }}
          >
            <View pointerEvents="none">
              <Bars bars={bars} color={palette.rest} />
              <Animated.View style={[{ position: "absolute", left: 0, top: 0, height: WAVE_HEIGHT, overflow: "hidden" }, played]}>
                <Bars bars={bars} color={palette.strong} />
              </Animated.View>
              <Animated.View style={[{ position: "absolute", left: 0, top: WAVE_HEIGHT / 2 - 5, width: 10, height: 10, borderRadius: 5, backgroundColor: palette.strong }, thumb]} />
            </View>
          </Pressable>
        </View>
        <Text style={{ color: palette.label, fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{label}</Text>
      </View>
      {rate && onRate ? (
        <Pressable
          onPress={onRate}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Velocidad ${rate}x. Toca para cambiar`}
          style={{ minWidth: 40, height: 28, borderRadius: 14, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", backgroundColor: palette.button }}
        >
          <Text style={{ color: palette.strong, fontSize: 12, fontWeight: "800" }}>{`${rate}x`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type SharedProps = Pick<LayoutProps, "seed" | "palette" | "onToggle" | "onLongPress">;

function ActiveVoice({ player, durationMs, ...rest }: SharedProps & { player: AudioPlayer; durationMs: number }) {
  // Solo la nota que suena escucha al reproductor; el resto del chat no se repinta.
  const status = useAudioPlayerStatus(player);
  const [rate, setRate] = useState<VoiceRate>(preferredRate);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const progress = useSharedValue(0);
  const total = status.duration > 0 ? status.duration : Math.max(1, durationMs / 1000);
  const current = Math.min(total, status.currentTime ?? 0);
  const isScrubbing = scrubbing !== null;

  // `replace` puede restablecer la velocidad: se aplica al cargar y en cada cambio, sin tocar la posición.
  useEffect(() => {
    if (!status.isLoaded) return;
    try {
      player.shouldCorrectPitch = true;
      player.setPlaybackRate(rate);
    } catch {
      /* reproductor ya liberado */
    }
  }, [player, rate, status.isLoaded]);

  // El reproductor informa cada medio segundo; entre avisos la barra avanza sola a velocidad constante.
  useEffect(() => {
    if (isScrubbing) return;
    const actual = clampFraction(current / total);
    if (!status.playing) {
      cancelAnimation(progress);
      progress.value = withTiming(actual, { duration: 120 });
      return;
    }
    if (Math.abs(progress.value - actual) > DRIFT_TOLERANCE) progress.value = actual;
    progress.value = withTiming(1, { duration: remainingPlaybackMs(progress.value * total, total, rate), easing: Easing.linear });
  }, [current, isScrubbing, progress, rate, status.playing, total]);

  useEffect(() => () => cancelAnimation(progress), [progress]);

  const seek = (fraction: number) => {
    cancelAnimation(progress);
    progress.value = fraction;
    // Se mantiene la posición elegida hasta que el reproductor confirma el salto.
    setScrubbing(fraction);
    void Promise.resolve()
      .then(() => player.seekTo(fraction * total))
      .catch(() => undefined)
      .finally(() => setScrubbing(null));
  };

  const shown = scrubbing !== null ? scrubbing * total : current;
  return (
    <VoiceLayout
      {...rest}
      playing={status.playing}
      progress={progress}
      label={formatVoiceTime(status.playing || shown > 0 ? shown : total)}
      rate={rate}
      onRate={() => {
        preferredRate = nextVoiceRate(rate);
        setRate(preferredRate);
      }}
      onScrub={(fraction) => {
        cancelAnimation(progress);
        progress.value = fraction;
        setScrubbing(fraction);
      }}
      onSeek={seek}
    />
  );
}

function IdleVoice({ durationMs, onStartAt, ...rest }: SharedProps & { durationMs: number; onStartAt: (fraction: number) => void }) {
  const progress = useSharedValue(0);
  return (
    <VoiceLayout
      {...rest}
      playing={false}
      progress={progress}
      label={formatVoiceTime(durationMs / 1000)}
      rate={null}
      onScrub={(fraction) => { progress.value = fraction; }}
      onSeek={onStartAt}
    />
  );
}

const isLocalUri = (uri?: string | null) => Boolean(uri && (uri.startsWith("file:") || uri.startsWith("/")));

export function ChatVoiceBody({
  item,
  mine,
  active,
  player,
  onToggle,
  onStartAt,
  onLongPress,
}: {
  item: ChatMessage;
  mine: boolean;
  active: boolean;
  player: AudioPlayer;
  onToggle: () => void;
  /** Empieza a reproducir esta nota (que no estaba cargada) desde la fracción indicada. */
  onStartAt: (fraction: number) => void;
  onLongPress: () => void;
}) {
  const { colorScheme } = useThemeContext();
  useEffect(() => {
    // Descarga anticipada al hacerse visible: al pulsar play suena al momento.
    if (item.audio_path && !isLocalUri(item.audio_url)) void resolveCachedChatAudio(item.audio_path).catch(() => null);
  }, [item.audio_path, item.audio_url]);
  const shared = {
    seed: item.client_message_id ?? item.id,
    palette: voicePalette(mine, colorScheme),
    onToggle,
    onLongPress,
  };
  const durationMs = item.duration_ms ?? 1000;
  return active ? <ActiveVoice {...shared} player={player} durationMs={durationMs} /> : <IdleVoice {...shared} durationMs={durationMs} onStartAt={onStartAt} />;
}
