import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { keyboardPadding, modalShrankItself } from "../lib/keyboard-overlap";

const KEYBOARD = 300; // desde el borde inferior de la ventana, barra de navegación incluida
const padding = (over: Partial<Parameters<typeof keyboardPadding>[0]> = {}) =>
  keyboardPadding({ keyboardHeight: KEYBOARD, gapBelow: 0, gap: 0, bottomInset: 0, ...over });

describe("espacio para el teclado", () => {
  it("deja libre todo el teclado, sea cual sea la barra de navegación", () => {
    expect(padding()).toBe(KEYBOARD);
    expect(padding({ gap: 8, bottomInset: 48 })).toBe(KEYBOARD + 8);
  });

  it("descuenta lo que ya queda por debajo del contenedor, como la barra de pestañas", () => {
    expect(padding({ gapBelow: 100 })).toBe(200);
    expect(padding({ gapBelow: 400 })).toBe(0);
  });

  it("con el teclado cerrado solo queda el margen de reposo", () => {
    expect(padding({ keyboardHeight: 0, gap: 8, bottomInset: 48 })).toBe(48);
    expect(padding({ keyboardHeight: 0, gap: 8 })).toBe(0);
  });

  it("acompaña la animación sin bajar ni dar saltos", () => {
    const frames = Array.from({ length: KEYBOARD + 1 }, (_, keyboardHeight) => padding({ keyboardHeight, gap: 8, bottomInset: 48 }));
    frames.slice(1).forEach((value, index) => {
      expect(value - frames[index]).toBeGreaterThanOrEqual(0);
      expect(value - frames[index]).toBeLessThanOrEqual(2);
    });
  });

  it("solo omite el espacio en un Modal que Android ya encogió, también en pantalla dividida", () => {
    expect(modalShrankItself({ modalHeight: 800, windowHeight: 800, keyboardHeight: KEYBOARD })).toBe(false);
    expect(modalShrankItself({ modalHeight: 500, windowHeight: 800, keyboardHeight: KEYBOARD })).toBe(true);
    // Media pantalla: la ventana mide 400, no los 800 del teléfono.
    expect(modalShrankItself({ modalHeight: 400, windowHeight: 400, keyboardHeight: 200 })).toBe(false);
    expect(modalShrankItself({ modalHeight: 800, windowHeight: 800, keyboardHeight: 0 })).toBe(false);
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
    const fragments = ["components/chat-composer-input.tsx", "components/address-autocomplete.tsx", "components/form-text-input.tsx", "components/juntes/junte-form.tsx"];
    // <Sheet> (components/juntes/ui.tsx) es una hoja modal que ya lleva KeyboardSafeView dentro.
    expect(readFileSync("components/juntes/ui.tsx", "utf8")).toContain("<KeyboardSafeView modal");
    const unprotected = files
      .filter(({ path, source }) => /<(TextInput|FormTextInput|ChatComposerInput|AddressAutocomplete)\b/.test(source) && !fragments.includes(path))
      .filter(({ source }) => !/<KeyboardSafeView\b|<FormScrollView\b|<Sheet\b|\bkeyboardAware>/.test(source))
      .map(({ path }) => path);
    expect(unprotected).toEqual([]);
  });

  it("mide el teclado con keyboard-controller y su proveedor envuelve la app", () => {
    const hook = readFileSync("hooks/use-keyboard-inset.ts", "utf8");
    expect(hook).toContain('from "react-native-keyboard-controller"');
    expect(hook).not.toMatch(/\bKeyboard\.addListener/);
    expect(readFileSync("app/_layout.tsx", "utf8")).toMatch(/<KeyboardProvider>\s*<KeyboardRoot>/);
  });

  it("no compensa el teclado dos veces en la misma pantalla", () => {
    expect(files.filter(({ source }) => source.includes("<FormScrollView") && /\bkeyboardAware>/.test(source)).map(({ path }) => path)).toEqual([]);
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
