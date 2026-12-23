import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const screen = readFileSync(resolve(root, "app/(tabs)/stories.tsx"), "utf8");
const processor = readFileSync(resolve(root, "lib/story-upload-processor.ts"), "utf8");
const mediaUpload = readFileSync(resolve(root, "lib/media-upload.ts"), "utf8");

describe("Estados: copia local, validación y duplicados", () => {
  it("copia el archivo elegido a un directorio propio ANTES de encolarlo (galería y cámara)", () => {
    expect(screen).toContain('from "@/lib/story-media-staging"');
    expect(screen).toContain("const stageStoryMediaOrAlert = async");
    // La vista previa abre con la URI local; la copia se hace al publicar, antes de encolar.
    expect(screen).toContain('await stageStoryMediaOrAlert(media.uri, "image")');
    expect(screen).toContain('await stageStoryMediaOrAlert(media.uri, "video"');
    expect(screen.match(/uri: stagedUri,/g)).toHaveLength(2);
  });

  it("permite descartar un envío fallido y solo ofrece Reintentar cuando sirve", () => {
    expect(screen).toContain("void remove(failedUpload.id)");
    expect(screen).toContain("failedUpload.retryable !== false");
    expect(screen).toContain("Descartar");
  });

  it("el procesador valida el archivo antes de leerlo y limpia la copia al terminar", () => {
    expect(processor).toContain("await assertMediaReadable(job.uri)");
    expect(processor).toContain("removeStagedStoryMedia(job.uri)");
    expect(processor).toContain("normalizeStoryMediaError(error)");
  });

  it("trata «ya existe» como éxito, también cuando Storage responde HTTP 400", () => {
    expect(mediaUpload).toContain("isStorageDuplicate(status, body)");
    expect(mediaUpload).not.toContain("response.status !== 409");
    expect(processor).toContain('result.error.code !== "23505"');
  });
});
