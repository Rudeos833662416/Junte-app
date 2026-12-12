import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const stories = readFileSync(resolve(root, "app/(tabs)/stories.tsx"), "utf8");
const processor = readFileSync(resolve(root, "lib/story-upload-processor.ts"), "utf8");

describe("visor de Estados: gestos, progreso y ciclo de vida", () => {
  it("limita la duración de vídeo y usa compositor a pantalla completa con precarga", () => {
    expect(stories).toContain("MAX_STORY_DURATION_SECONDS = 90");
    expect(stories).toContain("videoMaxDuration: MAX_STORY_DURATION_SECONDS");
    expect(processor).toContain("90 segundos");
    expect(stories).toContain('presentationStyle="fullScreen"');
    expect(stories).toContain("prefetch");
    expect(stories).toContain("MAX_PREFETCH_IMAGES = 12");
    expect(stories).not.toContain("videosToWarm");
  });

  it("gestos con PanResponder: toque, mantener, horizontal y vertical", () => {
    expect(stories).toContain("PanResponder.create");
    expect(stories).toContain("HOLD_TO_PAUSE_MS");
    expect(stories).toContain("moveToGroup(1)");
    expect(stories).toContain("moveToGroup(-1)");
    expect(stories).toContain("replyInputRef.current?.focus()");
  });

  it("el progreso conserva el avance al pausar y se pausa por todos los motivos", () => {
    expect(stories).toContain("const progressPaused = playbackPaused || isStoryMediaLoading");
    expect(stories).toContain("isHolding || isDragging || isReplyFocused || showViewers || !isAppActive");
    expect(stories).toContain("1 - progressRef.current");
  });

  it("aísla el ciclo de vida del reproductor y espera al primer frame", () => {
    expect(stories).toContain("onFirstFrameRender={onReady}");
    expect(stories).toContain("key={`story-video-${activeStory.id}-${replayNonce}`}");
    expect(stories).toContain("player.play()");
    expect(stories).toContain("player.pause()");
    expect(stories).toContain("currentTime >= trimEnd");
  });

  it("limpia el temporizador de pulsación larga y las suscripciones", () => {
    expect(stories).toContain("clearTimeout(holdTimerRef.current)");
    expect(stories).toContain("holdTimerRef.current = null");
    expect(stories).toContain("supabase.removeChannel(channel)");
    expect(stories).toContain("BackHandler");
  });

  it("el teclado enfoca/desenfoca la respuesta y se cierra con el sistema", () => {
    expect(stories).toContain("onFocus={() => setIsReplyFocused(true)}");
    expect(stories).toContain("onBlur={() => setIsReplyFocused(false)}");
    expect(stories).toContain("keyboardDidHide");
  });

  it("estado optimista, reconciliación y limpieza del fallido", () => {
    expect(stories).toContain("isOptimistic: true");
    expect(stories).toContain("optimisticStories");
    expect(stories).toContain("OPTIMISTIC_MAX_AGE_MS");
    expect(stories).toContain("setOptimisticStories((previous) => previous.filter((item) => item.id !== tempStory.id));");
    expect(stories).toContain("failedStoryIds.has(story.id)");
    expect(stories).toContain('if (showTextCreator) { setShowTextCreator(false); return true; }');
  });

  it("el texto viaja por la cola compartida y no se inserta directo desde la pantalla", () => {
    expect(stories).toContain('type: "text"');
    expect(stories).toContain("overlayText: text");
    expect(stories).not.toContain('.from("stories").insert');
    expect(processor).toContain('media_type: "text"');
    expect(processor).toContain("client_id: job.id");
  });

  it("repite un vídeo sin perder identidad y usa la caché de vídeo resuelta", () => {
    expect(stories).toContain("const resolvedVideoCache = new Map<string, string>()");
    expect(stories).toContain("resolvedVideoCache.get(uri) ?? uri");
    expect(stories).toContain("resolvedVideoCache.set(uri, resolved)");
    expect(stories).toContain("resolvedVideoCache.has(activeStory.media_url)");
    expect(stories).toContain("}, [activeStoryId]);");
  });

  it("avatar propio sin salto, tiempo de antigüedad y vistas", () => {
    expect(stories).toContain('.from("profiles")');
    expect(stories).toContain('.select("avatar_url")');
    expect(stories).toContain("Math.max(insets.top + 8, 20)");
    expect(stories).toContain("formatStoryAge(viewerRow.viewed_at, nowTick)");
    expect(stories).toContain("timeUpdate".length ? "videoMuted" : "");
  });

  it("cierra el visor al perder foco y consume el deep link una sola vez", () => {
    expect(stories).toContain("useFocusEffect");
    expect(stories).toContain("setViewer(null);");
    expect(stories).toContain("requestedUserConsumedRef");
    expect(stories).toContain('router.replace("/(tabs)/stories")');
  });

  it("la limpieza de temporales respeta la cola y lo que se está editando", () => {
    expect(stories).toContain("pruneStoryStaging");
    expect(stories).toContain("STAGING_PRUNE_DELAY_MS");
    expect(stories).toContain("selectedMediaRef.current");
    expect(stories).toContain("videoEditorUriRef.current");
  });
});
