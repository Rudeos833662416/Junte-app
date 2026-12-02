import type { User } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { mapUser, reuseUserIfUnchanged } from "../lib/auth-user";

function supabaseUser(overrides: Record<string, unknown> = {}) {
  return {
    id: "user-1",
    email: "ana@example.com",
    user_metadata: { name: "Ana" },
    last_sign_in_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as unknown as User;
}

describe("identidad estable del usuario autenticado", () => {
  it("conserva la misma referencia cuando solo se refresca el token", () => {
    const first = mapUser(supabaseUser());
    const afterTokenRefresh = mapUser(supabaseUser({ last_sign_in_at: "2026-01-02T00:00:00.000Z" }));
    expect(reuseUserIfUnchanged(first, afterTokenRefresh)).toBe(first);
  });

  it("devuelve un objeto nuevo si cambia el usuario, el correo o el nombre", () => {
    const first = mapUser(supabaseUser());
    expect(reuseUserIfUnchanged(first, mapUser(supabaseUser({ id: "user-2" })))?.id).toBe("user-2");
    expect(reuseUserIfUnchanged(first, mapUser(supabaseUser({ email: "otra@example.com" })))?.email).toBe(
      "otra@example.com",
    );
    expect(reuseUserIfUnchanged(first, mapUser(supabaseUser({ user_metadata: { name: "Bea" } })))?.name).toBe("Bea");
  });

  it("devuelve null al cerrar sesión y el usuario nuevo cuando no había uno previo", () => {
    const first = mapUser(supabaseUser());
    expect(reuseUserIfUnchanged(first, null)).toBeNull();
    expect(reuseUserIfUnchanged(null, first)).toBe(first);
  });
});
