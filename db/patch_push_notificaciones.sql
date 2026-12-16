-- Notificaciones push web: suscripciones, funciones RPC y disparo al crear una solicitud.
--
-- La app NO usa Supabase Auth (el login compara la clave en el cliente y todo el acceso es con la
-- llave anon a través de funciones SECURITY DEFINER), así que la RLS "cada usuario ve lo suyo" no
-- puede apoyarse en auth.uid(). En su lugar:
--   * data.push_subscriptions tiene RLS activada SIN políticas: nadie la toca directamente.
--   * push_registrar / push_estado / push_borrar verifican usuario + clave y solo operan sobre las
--     suscripciones de ese usuario.
--   * Las funciones de la Edge Function (destinatarios, secreto, limpieza) solo las puede ejecutar service_role.
--
-- Sin clave foránea a data.usuarios a propósito: put_app_state_v2 hace TRUNCATE de usuarios en cada
-- guardado, y una FK lo impediría (o borraría las suscripciones en cascada).
--
-- 1) pg_net, tabla y secreto compartido (Vault) entre el trigger y la Edge Function.
-- 2) RPC públicas del cliente y RPC internas para la Edge Function.
-- 3) Trigger AFTER INSERT en data.solicitudes: si la crea un solicitante/cliente y entra pendiente,
--    avisa a la Edge Function "notificar-solicitud" de forma asíncrona. Cualquier error se
--    ignora con un WARNING: nunca debe impedir que se cree la solicitud.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE TABLE IF NOT EXISTS data.push_subscriptions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      text NOT NULL,
  endpoint     text NOT NULL UNIQUE,
  p256dh       text NOT NULL,
  auth         text NOT NULL,
  user_agent   text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON data.push_subscriptions (user_id);
ALTER TABLE data.push_subscriptions ENABLE ROW LEVEL SECURITY;      -- sin políticas: acceso directo denegado
REVOKE ALL ON data.push_subscriptions FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'push_webhook_secret') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'push_webhook_secret', 'Secreto compartido: trigger de solicitudes -> Edge Function notificar-solicitud');
  END IF;
END $$;

-- ---------- RPC del cliente (usuario + clave) ----------
CREATE OR REPLACE FUNCTION public.push_registrar(
  p_usuario_id text, p_clave text, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text DEFAULT ''
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = data, public AS $$
DECLARE v_rol text;
BEGIN
  SELECT rol INTO v_rol FROM data.usuarios WHERE id = p_usuario_id AND clave = p_clave;
  IF v_rol IS NULL OR v_rol NOT IN ('admin', 'tecnico') THEN
    RAISE EXCEPTION 'no autorizado';
  END IF;
  IF COALESCE(p_endpoint, '') = '' OR COALESCE(p_p256dh, '') = '' OR COALESCE(p_auth, '') = '' THEN
    RAISE EXCEPTION 'suscripción incompleta';
  END IF;
  -- Un mismo dispositivo pertenece a quien inició sesión último
  INSERT INTO data.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, last_used_at)
  VALUES (p_usuario_id, p_endpoint, p_p256dh, p_auth, left(COALESCE(p_user_agent, ''), 300), now())
  ON CONFLICT (endpoint) DO UPDATE
    SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
        user_agent = EXCLUDED.user_agent, last_used_at = now();
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.push_estado(p_usuario_id text, p_clave text, p_endpoint text)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = data, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM data.push_subscriptions s
    JOIN data.usuarios u ON u.id = s.user_id
    WHERE s.endpoint = p_endpoint AND s.user_id = p_usuario_id AND u.clave = p_clave
  );
$$;

CREATE OR REPLACE FUNCTION public.push_borrar(p_usuario_id text, p_clave text, p_endpoint text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = data, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM data.usuarios WHERE id = p_usuario_id AND clave = p_clave) THEN
    RAISE EXCEPTION 'no autorizado';
  END IF;
  DELETE FROM data.push_subscriptions WHERE endpoint = p_endpoint AND user_id = p_usuario_id;
  RETURN true;
END $$;

-- ---------- RPC internas (solo service_role: Edge Function) ----------
-- Técnicos a cargo de la sede + TODOS los supervisores (admin), sin repetir dispositivos
-- y sin avisarle a quien creó la solicitud.
CREATE OR REPLACE FUNCTION public.push_destinatarios(p_sede_id text, p_excluir text DEFAULT '')
RETURNS TABLE (user_id text, endpoint text, p256dh text, auth text)
LANGUAGE sql SECURITY DEFINER SET search_path = data, public AS $$
  SELECT DISTINCT ON (s.endpoint) s.user_id, s.endpoint, s.p256dh, s.auth
  FROM data.push_subscriptions s
  JOIN data.usuarios u ON u.id = s.user_id
  WHERE u.id <> COALESCE(p_excluir, '')
    AND (u.rol = 'admin' OR (u.rol = 'tecnico' AND COALESCE(u.sede_ids, '[]'::jsonb) ? p_sede_id));
$$;

CREATE OR REPLACE FUNCTION public.push_suscripciones_usuario(p_usuario_id text, p_clave text)
RETURNS TABLE (user_id text, endpoint text, p256dh text, auth text)
LANGUAGE sql SECURITY DEFINER SET search_path = data, public AS $$
  SELECT s.user_id, s.endpoint, s.p256dh, s.auth
  FROM data.push_subscriptions s
  JOIN data.usuarios u ON u.id = s.user_id
  WHERE s.user_id = p_usuario_id AND u.clave = p_clave;
$$;

CREATE OR REPLACE FUNCTION public.push_borrar_endpoint(p_endpoint text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = data, public AS $$
  DELETE FROM data.push_subscriptions WHERE endpoint = p_endpoint;
$$;

CREATE OR REPLACE FUNCTION public.push_marcar_usadas(p_endpoints text[])
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = data, public AS $$
  UPDATE data.push_subscriptions SET last_used_at = now() WHERE endpoint = ANY(p_endpoints);
$$;

CREATE OR REPLACE FUNCTION public.push_nombre_sede(p_sede_id text)
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = data, public AS $$
  SELECT nombre FROM data.sedes WHERE id = p_sede_id;
$$;

CREATE OR REPLACE FUNCTION public.push_secreto()
RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = vault, public AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'push_webhook_secret';
$$;

-- Permisos: las del cliente, para anon/authenticated; las internas, solo service_role
GRANT EXECUTE ON FUNCTION public.push_registrar(text, text, text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_estado(text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_borrar(text, text, text) TO anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.push_destinatarios(text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.push_suscripciones_usuario(text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.push_borrar_endpoint(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.push_marcar_usadas(text[]) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.push_nombre_sede(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.push_secreto() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_destinatarios(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_suscripciones_usuario(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_borrar_endpoint(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_marcar_usadas(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_nombre_sede(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_secreto() TO service_role;

-- ---------- Disparo al crear una solicitud ----------
CREATE OR REPLACE FUNCTION data.trg_notificar_solicitud()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = data, public, vault AS $$
DECLARE
  v_rol text;
  v_secreto text;
BEGIN
  BEGIN
    IF NEW.estado = 'pendiente' THEN
      SELECT rol INTO v_rol FROM data.usuarios WHERE id = NEW.solicitante_id;
      IF v_rol IN ('solicitante', 'cliente') THEN
        SELECT decrypted_secret INTO v_secreto FROM vault.decrypted_secrets WHERE name = 'push_webhook_secret';
        PERFORM net.http_post(
          url := 'https://odpgmxxtwvioyhgvecjz.supabase.co/functions/v1/notificar-solicitud',
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', COALESCE(v_secreto, '')),
          body := jsonb_build_object(
            'solicitudId', NEW.id, 'codigo', NEW.codigo, 'sedeId', NEW.sede_id,
            'descripcion', left(COALESCE(NEW.descripcion, ''), 160), 'criticidad', COALESCE(NEW.criticidad, ''),
            'solicitanteId', NEW.solicitante_id),
          timeout_milliseconds := 5000);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notificar_solicitud: %', SQLERRM;    -- jamás frena la creación de la solicitud
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS notificar_solicitud ON data.solicitudes;
CREATE TRIGGER notificar_solicitud
  AFTER INSERT ON data.solicitudes
  FOR EACH ROW EXECUTE FUNCTION data.trg_notificar_solicitud();

COMMIT;
