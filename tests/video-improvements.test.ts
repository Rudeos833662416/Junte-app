import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const friends = readFileSync(resolve(root, "app/(tabs)/friends.tsx"), "utf8");
const profile = readFileSync(resolve(root, "app/profile/[id].tsx"), "utf8");
const drinkCircle = readFileSync(resolve(root, "components/drink-circle.tsx"), "utf8");
const videoCache = readFileSync(resolve(root, "lib/video-cache.ts"), "utf8");
const mediaCache = readFileSync(resolve(root, "lib/media-cache.ts"), "utf8");
const collageAdmin = readFileSync(resolve(root, "components/home-collage-admin.tsx"), "utf8");
const eventsAdmin = readFileSync(resolve(root, "lib/events-admin.ts"), "utf8");

// Los contratos del visor de Estados viven ahora en tests/stories-viewer-contract.test.ts.
describe("mejoras confirmadas fuera del visor de Estados", () => {
  it("no bloquea la reproducción: usa el archivo local si existe y descarga en segundo plano de forma atómica", () => {
    expect(videoCache).toContain("void downloadIntoCache");
    expect(videoCache).not.toContain("return pending");
    expect(videoCache).toContain("return remoteUrl;");
    expect(videoCache).toContain("cacheKey?: string");
    expect(videoCache).toContain("parsed.search = \"\"");
    expect(mediaCache).toContain(".part");
    expect(mediaCache).toContain("result.status >= 200 && result.status < 300");
  });

  it("aplica tope de tamaño a la caché de vídeo y no descarga rutas locales", () => {
    expect(videoCache).toContain("MAX_VIDEO_CACHE_FILE_BYTES");
    expect(videoCache).toContain("isRemoteVideoUrl");
    expect(mediaCache).toContain("maxBytes");
  });

  it("comprime imágenes administrativas antes de subirlas a Storage", () => {
    expect(collageAdmin).toContain("compressImageForUpload");
    expect(eventsAdmin).toContain("compressImageForUpload");
  });

  it("elimina la acción QR redundante y conserva una acción explícita para escanear", () => {
    expect(friends).toContain("Escanear QR");
    expect(friends).not.toContain("Mostrar mi QR");
  });

  it("verifica que bloquear haya sido persistido por Supabase", () => {
    expect(profile).toContain("set_friendship_status");
    expect(profile).toContain("status: \"blocked\"");
    expect(profile).toContain("friendship_not_found_or_forbidden");
    expect(profile).toContain("La amistad ya no está disponible");
  });

  it("mantiene contraste explícito en el control principal de Inicio", () => {
    expect(drinkCircle).toContain("colors.onPrimary");
  });
});
