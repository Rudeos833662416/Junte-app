import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fullKeyboardHeight, keyboardOverlap } from "../lib/keyboard-overlap";

const SCREEN = 800;
const KEYBOARD = 300; // desde el borde inferior de la pantalla
const overlapOn = (navBar: number, container: { height: number; bottom: number }, modal = false) =>
  keyboardOverlap({
    keyboardHeight: fullKeyboardHeight("android", KEYBOARD - navBar, navBar), // lo que informa React Native
    screenHeight: SCREEN,
    container,
    modal,
  });

describe("superposición del teclado", () => {
  it.each([["botones", 48], ["gestos", 16], ["sin barra", 0]])("deja libre todo el teclado con %s", (_name, navBar) => {
    expect(overlapOn(navBar, { height: 776, bottom: SCREEN })).toBe(KEYBOARD);
  });

  it("descuenta lo que ya queda por debajo del contenedor, como la barra de pestañas", () => {
    expect(overlapOn(48, { height: 680, bottom: 700 })).toBe(200);
    expect(overlapOn(48, { height: 300, bottom: 400 })).toBe(0);
  });

  it("no compensa dos veces un Modal que Android ya encogió", () => {
    expect(overlapOn(48, { height: SCREEN, bottom: SCREEN }, true)).toBe(KEYBOARD);
    expect(overlapOn(48, { height: 500, bottom: 500 }, true)).toBe(0);
    expect(overlapOn(48, { height: 476, bottom: 476 }, true)).toBe(0);
  });

  it("no añade nada con el teclado cerrado ni altera iOS", () => {
    expect(fullKeyboardHeight("android", 0, 48)).toBe(0);
    expect(fullKeyboardHeight("ios", 336, 34)).toBe(336);
  });
});

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sources(path) : path.endsWith(".tsx") ? [path] : [];
  });
}

describe("cobertura en toda la app", () => {
  const files = [...sources("app"), ...sources("components")].map((path) => ({ path, source: readFileSync(path, "utf8") }));

  it("toda pantalla con campo de texto usa la protección común", () => {
    // Campos sueltos: los protege la pantalla que los contiene.
    const fragments = ["components/chat-composer-input.tsx", "components/address-autocomplete.tsx"];
    const unprotected = files
      .filter(({ path, source }) => /<(TextInput|ChatComposerInput|AddressAutocomplete)\b/.test(source) && !fragments.includes(path))
      .filter(({ source }) => !/<KeyboardSafeView\b|\bkeyboardAware>/.test(source))
      .map(({ path }) => path);
    expect(unprotected).toEqual([]);
  });

  it("no vuelve a KeyboardAvoidingView", () => {
    expect(files.filter(({ source }) => source.includes("<KeyboardAvoidingView")).map(({ path }) => path)).toEqual([]);
  });
});

describe("instalación en EAS", () => {
  it("yarn.lock, el que usa EAS, incluye todas las dependencias de package.json", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as Record<string, Record<string, string>>;
    const locked = new Set(
      readFileSync("yarn.lock", "utf8").split("\n").filter((line) => /^\S.*:$/.test(line) && !line.startsWith("#"))
        .flatMap((line) => line.slice(0, -1).split(", ").map((key) => key.replace(/"/g, ""))),
    );
    const missing = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).map(([name, range]) => `${name}@${range}`).filter((key) => !locked.has(key));
    expect(missing).toEqual([]);
  });
});
