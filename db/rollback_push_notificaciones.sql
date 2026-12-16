-- Deshace patch_push_notificaciones.sql. Solo quita lo que esa migración agregó; no toca ninguna tabla ni dato existente.
-- (pg_net se deja instalada: no estorba y otras cosas podrían usarla. Si quieres quitarla: DROP EXTENSION pg_net;)
BEGIN;
DROP TRIGGER IF EXISTS notificar_solicitud ON data.solicitudes;
DROP FUNCTION IF EXISTS data.trg_notificar_solicitud();
DROP FUNCTION IF EXISTS public.push_registrar(text, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.push_estado(text, text, text);
DROP FUNCTION IF EXISTS public.push_borrar(text, text, text);
DROP FUNCTION IF EXISTS public.push_destinatarios(text, text);
DROP FUNCTION IF EXISTS public.push_suscripciones_usuario(text, text);
DROP FUNCTION IF EXISTS public.push_borrar_endpoint(text);
DROP FUNCTION IF EXISTS public.push_marcar_usadas(text[]);
DROP FUNCTION IF EXISTS public.push_nombre_sede(text);
DROP FUNCTION IF EXISTS public.push_secreto();
DROP TABLE IF EXISTS data.push_subscriptions;
DELETE FROM vault.secrets WHERE name = 'push_webhook_secret';
COMMIT;
