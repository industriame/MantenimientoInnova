// Edge Function "notificar-solicitud": envía avisos push web.
//
// Dos usos:
//  1) Aviso de solicitud nueva (lo llama el trigger de data.solicitudes con el header x-push-secret):
//     body = { solicitudId, codigo, sedeId, descripcion, criticidad, solicitanteId }
//     Destinatarios: técnicos a cargo de esa sede + TODOS los supervisores (admin), sin repetir dispositivos
//     y sin avisarle a quien creó la solicitud.
//  2) Prueba a uno mismo (la llama el botón "Enviar prueba" de la app):
//     body = { prueba: true, usuarioId, clave }  -> envía solo a las suscripciones de ese usuario.
//
// Secretos de la función (Supabase > Edge Functions > Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT.
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase solos.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

// Las llaves VAPID se cargan al primer envío: si faltan, la función arranca igual y responde un error claro
let vapidListo = false;
function prepararVapid(): boolean {
  if (vapidListo) return true;
  const pub = Deno.env.get("VAPID_PUBLIC_KEY"), priv = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return false;
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com", pub, priv);
  vapidListo = true;
  return true;
}

type Suscripcion = { user_id: string; endpoint: string; p256dh: string; auth: string };

const CRITICIDAD: Record<string, string> = { critico: "Crítica", alta: "Alta", media: "Media", baja: "Baja" };
const corto = (t: string, n: number) => (t.length > n ? `${t.slice(0, n).trim()}…` : t);

// Envía a cada suscripción por separado: una falla no frena a las demás. 404/410 = suscripción muerta, se borra.
async function enviar(suscripciones: Suscripcion[], payload: Record<string, unknown>) {
  if (!prepararVapid()) throw new Error("faltan los secretos VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY");
  const texto = JSON.stringify(payload);
  const resultados = await Promise.allSettled(suscripciones.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, texto, { TTL: 60 * 60 * 24, urgency: "high" });
      return { endpoint: s.endpoint, ok: true };
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      // 404/410: el dispositivo ya no existe. 401/403: la suscripción se creó con otra llave VAPID (se vuelve a crear al activar)
      const llaveVieja = /VapidPkHashMismatch/.test(String((e as { body?: unknown }).body ?? ""));   // Apple: suscripción de una instalación o llave anterior
      if (status === 404 || status === 410 || status === 401 || status === 403 || llaveVieja) {
        await supabase.rpc("push_borrar_endpoint", { p_endpoint: s.endpoint });
      } else {
        console.error("Falló un envío push", status, (e as Error).message);
      }
      return { endpoint: s.endpoint, ok: false, status, mensaje: (e as Error).message, cuerpo: String((e as { body?: unknown }).body ?? "").slice(0, 300) };
    }
  }));
  const hechos = resultados.map((r) => (r.status === "fulfilled" ? r.value : { endpoint: "", ok: false }));
  const buenos = hechos.filter((h) => h.ok).map((h) => h.endpoint);
  if (buenos.length) await supabase.rpc("push_marcar_usadas", { p_endpoints: buenos });
  const errores = hechos.filter((h) => !h.ok).map((h) => ({ status: (h as { status?: number }).status ?? null, mensaje: (h as { mensaje?: string }).mensaje ?? "", cuerpo: (h as { cuerpo?: string }).cuerpo ?? "", servicio: new URL((h as { endpoint: string }).endpoint || "https://desconocido").host }));
  return { enviados: buenos.length, fallidos: hechos.length - buenos.length, errores, eliminados: hechos.filter((h) => !h.ok && (h as { status?: number }).status && [404, 410, 401, 403].includes((h as { status: number }).status) || /VapidPkHashMismatch/.test((h as { cuerpo?: string }).cuerpo ?? "")).length };
}

Deno.serve(async (req) => {
  try {
    return await atender(req);
  } catch (e) {
    console.error("notificar-solicitud", (e as Error).message);
    return json({ error: (e as Error).message }, 503);
  }
});

async function atender(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "método no permitido" }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }

  // ---- Prueba a uno mismo ----
  if (body.prueba) {
    const usuarioId = String(body.usuarioId ?? ""), clave = String(body.clave ?? "");
    if (!usuarioId || !clave) return json({ error: "faltan datos" }, 400);
    const { data, error } = await supabase.rpc("push_suscripciones_usuario", { p_usuario_id: usuarioId, p_clave: clave });
    if (error) return json({ error: "no se pudo leer las suscripciones" }, 500);
    const subs = (data ?? []) as Suscripcion[];
    if (!subs.length) return json({ error: "no autorizado o sin suscripciones" }, 403);
    const r = await enviar(subs, {
      title: "Notificación de prueba", body: "Si ves esto, las notificaciones funcionan en este dispositivo.",
      tag: "prueba", url: "/",
    });
    // La llave pública no es secreta: se devuelve para poder comprobar que coincide con la de la app
    return json({ ok: true, ...r, llavePublicaServidor: (Deno.env.get("VAPID_PUBLIC_KEY") ?? "").trim().replace(/^["']+|["']+$/g, "") });
  }

  // ---- Solicitud nueva (viene del trigger) ----
  const { data: secreto } = await supabase.rpc("push_secreto");
  const recibido = req.headers.get("x-push-secret") ?? "";
  if (!secreto || recibido !== secreto) return json({ error: "no autorizado" }, 401);

  const solicitudId = String(body.solicitudId ?? ""), sedeId = String(body.sedeId ?? "");
  if (!solicitudId || !sedeId) return json({ error: "faltan datos" }, 400);

  const { data: dest, error } = await supabase.rpc("push_destinatarios", { p_sede_id: sedeId, p_excluir: String(body.solicitanteId ?? "") });
  if (error) { console.error("push_destinatarios", error.message); return json({ error: "no se pudo leer destinatarios" }, 500); }
  const subs = (dest ?? []) as Suscripcion[];
  if (!subs.length) return json({ ok: true, enviados: 0, destinatarios: 0 });

  const { data: sede } = await supabase.rpc("push_nombre_sede", { p_sede_id: sedeId });
  const crit = CRITICIDAD[String(body.criticidad ?? "")] ?? "";
  const r = await enviar(subs, {
    title: `Nueva solicitud ${body.codigo ?? ""}`.trim(),
    body: [sede ?? "", crit, corto(String(body.descripcion ?? ""), 110)].filter(Boolean).join(" · "),
    tag: `sol-${solicitudId}`, solicitudId, url: `/?sol=${encodeURIComponent(solicitudId)}`,
  });
  return json({ ok: true, destinatarios: subs.length, ...r });
}
