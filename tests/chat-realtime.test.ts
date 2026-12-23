import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const chat = readFileSync("app/chat/[id].tsx", "utf8");

describe("Chat Realtime incremental contract", () => {
  it("filtra INSERT y UPDATE al interlocutor de la conversación activa", () => {
    expect(chat).toContain("isCurrentChatRow");
    expect(chat).toContain("if (!isCurrentChatRow(row)) return");
  });

  it("aplica read_at como actualización incremental sin recargar la conversación", () => {
    expect(chat).toContain("mergeCachedMessages(current");
    expect(chat).toContain('event: "UPDATE"');
    expect(chat).toContain("read_at");
  });
});
