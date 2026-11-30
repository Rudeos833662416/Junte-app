import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const chat = readFileSync("app/chat/[id].tsx", "utf8");

describe("Chat text mutation queue contract", () => {
  it("registra la mutación con client_message_id antes de insertar", () => {
    expect(chat).toContain("new MutationQueue");
    expect(chat).toContain('.register("send_text"');
    expect(chat).toContain("clientMessageId");
  });

  it("conserva el mensaje fallido y permite reintentarlo", () => {
    expect(chat).toContain("markFailed");
    expect(chat).toContain("retryTextMessage");
    expect(chat).toContain("Reintentar envío");
  });
});
