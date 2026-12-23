import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const layout = readFileSync(resolve(root, "app/_layout.tsx"), "utf8");

describe("auth startup guard", () => {
  it("keeps the authenticated tree behind a visible error boundary", () => {
    expect(layout).toContain("class StartupErrorBoundary");
    expect(layout).toContain("<StartupErrorBoundary>");
    expect(layout).toContain("No se pudo abrir Junta2");
  });

  it("does not register push notifications synchronously during login navigation", () => {
    expect(layout).toContain("setTimeout(registerPush, 1500)");
    expect(layout).toContain("const pushAttemptedForRef = useRef<string | null>(null)");
    expect(layout).toContain("const registerPush = () => {");
    expect(layout).toContain("if (disposed || pushAttemptedForRef.current === userId) return;");
  });
});
