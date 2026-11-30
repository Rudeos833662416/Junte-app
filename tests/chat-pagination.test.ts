import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const chat = readFileSync("app/chat/[id].tsx", "utf8");

describe("Chat history pagination contract", () => {
  it("carga mensajes antiguos con un cursor de created_at al llegar al extremo de la lista", () => {
    expect(chat).toContain("loadOlderMessages");
    expect(chat).toContain('.lt("created_at"');
    expect(chat).toContain("onEndReached={loadOlderMessages}");
  });

  it("mantiene la lista invertida y evita recargar toda la conversación para cada página", () => {
    expect(chat).toContain("inverted");
    expect(chat).toContain("loadingOlder");
    expect(chat).toContain("hasMoreMessages");
  });
});
