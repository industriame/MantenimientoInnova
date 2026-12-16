# Notificaciones push web

Avisa a los **técnicos de la sede** y a **todos los supervisores** (`rol = admin`) cuando un solicitante o cliente crea una solicitud. Funciona en Android (Chrome) y en iPhone (iOS 16.4+, app instalada en la pantalla de inicio).

## Piezas
| Qué | Dónde |
|---|---|
| PWA (manifest, íconos, meta iOS) | `app/public/manifest.webmanifest`, `icon-*.png`, `apple-touch-icon.png`, `app/index.html` |
| Service worker (push + clic en el aviso) | `app/public/sw.js` (se registra en `app/src/main.jsx`) |
| Botón "Activar notificaciones" | `app/src/ActivarPush.jsx` (en el encabezado, solo técnicos y supervisores) |
| Tabla, RPC y trigger | `db/patch_push_notificaciones.sql` (deshacer: `db/rollback_push_notificaciones.sql`) |
| Edge Function | `supabase/functions/notificar-solicitud/index.ts` |

## Puesta en marcha (en este orden)
1. **Llaves VAPID** (en tu computador, una sola vez): `npx web-push generate-vapid-keys`. Guarda la privada en un lugar seguro; no va en el repositorio.
2. **Secretos de la Edge Function** (Supabase → Edge Functions → Secrets, o por CLI):
   `supabase secrets set VAPID_PUBLIC_KEY=<pública> VAPID_PRIVATE_KEY=<privada> VAPID_SUBJECT=mailto:<tu correo> --project-ref odpgmxxtwvioyhgvecjz`
3. **Desplegar la función:** `supabase functions deploy notificar-solicitud --project-ref odpgmxxtwvioyhgvecjz` (el `config.toml` ya desactiva la verificación de JWT: la función se autentica con un secreto propio).
4. **Base de datos y función:** ya están aplicadas en producción (migración `push_notificaciones` y función `notificar-solicitud` desplegada). Para repetirlo en otro proyecto: `db/patch_push_notificaciones.sql` en el SQL Editor + `supabase functions deploy`. Solo agrega objetos nuevos; no modifica ni borra datos existentes.
5. **Llave pública en el frontend:** ya está en `app/.env.production` (`VITE_VAPID_PUBLIC_KEY`); es pública por diseño. Si cambias las llaves, actualiza ese archivo y los secretos. Sin ella el botón no aparece.

## Pruebas
**Prueba a uno mismo (sin crear solicitud):** inicia sesión como técnico o supervisor → botón "Activar notificaciones" → "Enviar prueba".

**Android (app cerrada):** abre la app en Chrome → activa → acepta el permiso → cierra Chrome por completo → desde otro usuario cliente crea una solicitud en esa sede → debe llegar el aviso → tócalo: abre la app en esa solicitud.

**iPhone:** Safari → Compartir → Agregar a pantalla de inicio → abre la app **desde el ícono** → inicia sesión → activa y acepta → cierra la app → crea una solicitud como cliente → llega el aviso → tócalo: abre la solicitud.

**Quién recibe:** técnicos con esa sede en su lista de sedes y todos los supervisores; nadie recibe el aviso de una solicitud que creó él mismo; un dispositivo recibe un solo aviso aunque cumpla las dos condiciones.
