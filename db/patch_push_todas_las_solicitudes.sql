-- Notificaciones push: avisar por TODA solicitud nueva pendiente, no solo las que crea un solicitante/cliente.
-- (Reportar una novedad como técnico o supervisor también avisa a los técnicos de la sede y a los supervisores,
-- sin avisarle a quien la creó: eso lo filtra la Edge Function.)
-- Reemplaza solo la función del trigger creado en patch_push_notificaciones.sql; no toca datos.
-- Para volver al comportamiento anterior, restaurar la condición "rol del creador IN ('solicitante','cliente')".
BEGIN;
CREATE OR REPLACE FUNCTION data.trg_notificar_solicitud()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = data, public, vault AS $$
DECLARE
  v_secreto text;
BEGIN
  BEGIN
    IF NEW.estado = 'pendiente' THEN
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
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notificar_solicitud: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
COMMIT;
