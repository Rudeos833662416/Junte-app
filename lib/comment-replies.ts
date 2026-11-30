export type CommentIdentity = {
  id: string;
  body: string;
  createdAt: string;
  userId?: string;
};

export type ConfirmedComment = CommentIdentity & {
  userId: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function resolveParentCommentId(
  value: string | null | undefined,
  optimisticToServer: ReadonlyMap<string, string>,
): { ok: true; parentCommentId: string } | { ok: true; parentCommentId: null } | { ok: false; reason: "pending" } {
  if (!value) return { ok: true, parentCommentId: null };
  if (isValidUuid(value)) return { ok: true, parentCommentId: value };
  const mapped = optimisticToServer.get(value);
  return isValidUuid(mapped) ? { ok: true, parentCommentId: mapped } : { ok: false, reason: "pending" };
}

export function reconcileCommentInsert(
  current: readonly CommentIdentity[],
  confirmed: ConfirmedComment,
  optimisticToServer: ReadonlyMap<string, string>,
): CommentIdentity[] {
  const optimisticId = [...optimisticToServer.entries()].find(([, serverId]) => serverId === confirmed.id)?.[0];
  const withoutOptimistic = current.filter((comment) => comment.id !== confirmed.id && comment.id !== optimisticId);
  return [...withoutOptimistic, confirmed];
}
