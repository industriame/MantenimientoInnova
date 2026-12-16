/**
 * Cliente PostgREST / Supabase para el estado de la app.
 * RPCs: has_app_data, get_app_state, put_app_state (schema api)
 * Storage: subida de imágenes (evidencias) vía Supabase Storage.
 *
 * Local:  VITE_POSTGREST_URL=/rest  (proxy Vite → PostgREST :3000)
 * Supabase:
 *   VITE_POSTGREST_URL=https://TU_REF.supabase.co/rest/v1
 *   VITE_SUPABASE_ANON_KEY=eyJ...
 *   VITE_SUPABASE_URL=https://TU_REF.supabase.co   (raíz del proyecto, sin /rest/v1 — la usa Storage)
 */

const BASE = (import.meta.env.VITE_POSTGREST_URL || "/rest").replace(/\/$/, "");
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const BUCKET_EVIDENCIAS = "evidencias";

function headers() {
  const h = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (ANON_KEY) {
    h.apikey = ANON_KEY;
    h.Authorization = `Bearer ${ANON_KEY}`;
  }
  return h;
}

async function rpc(name, body) {
  const res = await fetch(`${BASE}/rpc/${name}`, {
    method: "POST",
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`PostgREST ${name}: ${res.status} ${text}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

/** @returns {Promise<boolean>} */
export async function hasAppData() {
  return rpc("has_app_data");
}

/** @returns {Promise<object>} documento camelCase de la app */
export async function loadAppState() {
  return rpc("get_app_state");
}

/** @param {object} data documento completo de la app */
export async function saveAppState(data) {
  return rpc("put_app_state", { payload: data });
}

/**
 * Igual que saveAppState, pero para el payload de escritura selectiva:
 * las colecciones chicas (sedes, usuarios, planes, bodega, etc.) van
 * completas como siempre, y ordenes/solicitudes/servicios van como
 * *Upsert / *Delete — solo lo que realmente cambió desde el último guardado.
 * @param {object} payload ver construirPayloadDiff en App.jsx
 */
export async function saveAppStateV2(payload) {
  return rpc("put_app_state_v2", { payload });
}

/**
 * Sube un archivo al bucket de Storage y devuelve su URL pública.
 * El bucket debe existir y tener políticas de INSERT/SELECT para el rol anon
 * (ver instrucciones de configuración de Supabase Storage).
 * @param {string} path    ej. "solicitudes/foto_ab12c3d.jpg"
 * @param {Blob} blob       contenido ya comprimido
 * @param {string} [bucket] nombre del bucket (por defecto "evidencias")
 * @returns {Promise<string>} URL pública del archivo subido
 */
export async function uploadFile(path, blob, bucket = BUCKET_EVIDENCIAS) {
  if (!SUPABASE_URL) {
    throw new Error(
      "Falta VITE_SUPABASE_URL: no se puede subir la imagen a Storage.",
    );
  }
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: "POST",
    headers: {
      ...headers(),
      "Content-Type": blob.type || "application/octet-stream",
      "x-upsert": "true",
    },
    body: blob,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Storage upload: ${res.status} ${text}`);
  }
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
}

/**
 * Página de la bitácora de movimientos de bodega (más reciente primero).
 * @param {string[]} stockIds registros de stock del artículo (uno por sede)
 * @returns {Promise<{total:number, items:object[]}>}
 */
export async function getStockMovimientos(stockIds, limite = 10, desde = 0) {
  return rpc("get_stock_movimientos", { p_stock_ids: stockIds, p_limite: limite, p_desde: desde });
}

/* ---------- Notificaciones push (ver db/patch_push_notificaciones.sql) ---------- */
export const pushRegistrar = (usuarioId, clave, sub, userAgent = "") =>
  rpc("push_registrar", {
    p_usuario_id: usuarioId, p_clave: clave, p_endpoint: sub.endpoint,
    p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth, p_user_agent: userAgent,
  });
export const pushEstado = (usuarioId, clave, endpoint) =>
  rpc("push_estado", { p_usuario_id: usuarioId, p_clave: clave, p_endpoint: endpoint });
export const pushBorrar = (usuarioId, clave, endpoint) =>
  rpc("push_borrar", { p_usuario_id: usuarioId, p_clave: clave, p_endpoint: endpoint });

/** Envía una notificación de prueba solo al propio usuario (Edge Function notificar-solicitud). */
export async function pushPrueba(usuarioId, clave) {
  const base = SUPABASE_URL || BASE.replace(/\/rest\/v1$/, "");
  const res = await fetch(`${base}/functions/v1/notificar-solicitud`, {
    method: "POST", headers: headers(), body: JSON.stringify({ prueba: true, usuarioId, clave }),
  });
  if (!res.ok) throw new Error(`prueba push: ${res.status}`);
  return res.json();
}
