import { describe, expect, it } from "vitest";
import {
  isValidUuid,
  reconcileCommentInsert,
  resolveParentCommentId,
  type CommentIdentity,
} from "../lib/comment-replies";

describe("respuestas de comentarios y UUID", () => {
  it("rechaza un ID temporal como parent_comment_id", () => {
    expect(isValidUuid("temp-1796073216749")).toBe(false);
    expect(resolveParentCommentId("temp-1796073216749", new Map())).toEqual({
      ok: false,
      reason: "pending",
    });
  });

  it("resuelve el UUID confirmado de un comentario optimista", () => {
    const mapping = new Map([[
      "temp-1796073216749",
      "8f3c2a1e-7b6d-4c90-9d41-2a8e5f6b7c10",
    ]]);

    expect(resolveParentCommentId("temp-1796073216749", mapping)).toEqual({
      ok: true,
      parentCommentId: "8f3c2a1e-7b6d-4c90-9d41-2a8e5f6b7c10",
    });
  });

  it("reconcilia el comentario confirmado sin duplicar la burbuja optimista", () => {
    const optimistic: CommentIdentity[] = [
      { id: "temp-1", body: "Hola", createdAt: "2026-11-30T18:00:00.000Z" },
    ];
    const confirmed = {
      id: "8f3c2a1e-7b6d-4c90-9d41-2a8e5f6b7c10",
      body: "Hola",
      createdAt: "2026-11-30T18:00:00.000Z",
      userId: "user-1",
    };

    expect(reconcileCommentInsert(optimistic, confirmed, new Map([["temp-1", confirmed.id]]))).toEqual([
      {
        id: confirmed.id,
        body: "Hola",
        createdAt: confirmed.createdAt,
        userId: "user-1",
      },
    ]);
  });
});
