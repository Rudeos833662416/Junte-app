// Supabase Edge Function: junte-invite
// verify_jwt: false — es el enlace https que se comparte: /functions/v1/junte-invite/<CÓDIGO>
// En Android abre la app; sin la app (o en otro sistema) muestra el código y cómo entrar.
// Responde texto plano porque Supabase no sirve HTML en su dominio de funciones.
// @ts-nocheck
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
const downloadUrl = Deno.env.get("JUNTA2_DOWNLOAD_URL") ?? "";

function text(body: string, status = 200) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

Deno.serve(async (request: Request) => {
  if (request.method !== "GET" && request.method !== "HEAD") return text("Method not allowed", 405);
  const url = new URL(request.url);
  const code = (url.pathname.split("/").filter(Boolean).pop() ?? "").toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{10}$/.test(code)) return text("Esta invitación no es válida.", 404);

  const { data, error } = await supabase.from("junte_invite_links").select("juntes(name, status)").eq("code", code).maybeSingle();
  if (error) return text("No se pudo abrir la invitación. Inténtalo de nuevo.", 503);
  if (!data?.juntes || data.juntes.status !== "active") return text("Esta invitación ya no es válida. Pide un enlace nuevo.", 404);

  if (/android/i.test(request.headers.get("user-agent") ?? "") && !url.searchParams.has("web")) {
    const fallback = `${Deno.env.get("SUPABASE_URL")}/functions/v1/junte-invite/${code}?web=1`;
    const location = `intent://juntes/unirse/${code}#Intent;scheme=socialsip;package=app.junta2;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  }

  return text([
    `Te invitaron a «${data.juntes.name}» en Junta2.`,
    "",
    downloadUrl ? `1. Descarga Junta2: ${downloadUrl}` : "1. Instala Junta2 y crea tu cuenta.",
    "2. Abre el Menú → Juntes → Unirme con código.",
    `3. Escribe este código: ${code}`,
  ].join("\n"));
});
