-- Línea de tiempo de la orden en campos normales (no en extras) y fin del campo "Resolución".
--
-- 1) Columnas propias para el inicio de la orden (fecha y hora) en solicitudes y
--    órdenes, y la hora de cierre en órdenes. Antes vivían solo en el JSON extra.
--    Se rellenan desde lo ya guardado.
-- 2) get_app_state las devuelve y put_app_state_v2 las guarda.
-- 3) Lo que se escribía en "Resolución" pasa a la bitácora (observaciones) como una
--    anotación [Resolución] con la fecha y hora de cierre, para las solicitudes cuya
--    resolución aún no está en la bitácora. El campo resolucion no se borra.
--
-- Modifica las funciones existentes reemplazando solo los bloques necesarios,
-- y falla si algún bloque no se encuentra (no aplica cambios a medias).
BEGIN;

ALTER TABLE data.solicitudes
  ADD COLUMN IF NOT EXISTS fecha_inicio text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS hora_inicio  text NOT NULL DEFAULT '';
ALTER TABLE data.ordenes
  ADD COLUMN IF NOT EXISTS fecha_inicio    text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS hora_inicio     text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS hora_completada text NOT NULL DEFAULT '';

-- Rellenar desde lo que ya estaba en extras
UPDATE data.solicitudes
SET fecha_inicio = COALESCE(extras->>'fechaInicio', ''), hora_inicio = COALESCE(extras->>'horaInicio', '')
WHERE COALESCE(extras->>'fechaInicio', '') <> '' OR COALESCE(extras->>'horaInicio', '') <> '';
UPDATE data.ordenes
SET fecha_inicio = COALESCE(extras->>'fechaInicio', ''), hora_inicio = COALESCE(extras->>'horaInicio', ''),
    hora_completada = COALESCE(extras->>'horaCompletada', '')
WHERE COALESCE(extras->>'fechaInicio', '') <> '' OR COALESCE(extras->>'horaInicio', '') <> ''
   OR COALESCE(extras->>'horaCompletada', '') <> '';

DO $patch$
DECLARE
  d text;
  n text;
BEGIN
  -- Lectura
  d := pg_get_functiondef('api.get_app_state()'::regprocedure);
  n := replace(d,
$a$            'createdAt', o.created_at
          ),$a$,
$b$            'createdAt', o.created_at,
            'fechaInicio', o.fecha_inicio, 'horaInicio', o.hora_inicio, 'horaCompletada', o.hora_completada
          ),$b$);
  IF n = d THEN RAISE EXCEPTION 'get_app_state: no se encontró el bloque de órdenes'; END IF;
  d := n;
  n := replace(d,
$a$            'calificacion', s.calificacion, 'comentarioCalif', s.comentario_calif
          ),$a$,
$b$            'calificacion', s.calificacion, 'comentarioCalif', s.comentario_calif,
            'fechaInicio', s.fecha_inicio, 'horaInicio', s.hora_inicio
          ),$b$);
  IF n = d THEN RAISE EXCEPTION 'get_app_state: no se encontró el bloque de solicitudes'; END IF;
  EXECUTE n;

  -- Escritura: órdenes
  d := pg_get_functiondef('api.put_app_state_v2(jsonb)'::regprocedure);
  n := replace(d,
$a$      materiales_estado, created_at, extras
    ) VALUES ($a$,
$b$      materiales_estado, created_at, fecha_inicio, hora_inicio, hora_completada, extras
    ) VALUES ($b$);
  IF n = d THEN RAISE EXCEPTION 'put_app_state_v2: columnas de órdenes'; END IF;
  d := n;
  n := replace(d,
$a$      COALESCE(o->>'createdAt', ''),
      (o - 'materiales'$a$,
$b$      COALESCE(o->>'createdAt', ''),
      COALESCE(o->>'fechaInicio', ''), COALESCE(o->>'horaInicio', ''), COALESCE(o->>'horaCompletada', ''),
      (o - 'materiales'$b$);
  IF n = d THEN RAISE EXCEPTION 'put_app_state_v2: valores de órdenes'; END IF;
  d := n;
  n := replace(d,
$a$      materiales_estado = EXCLUDED.materiales_estado, extras = EXCLUDED.extras;$a$,
$b$      materiales_estado = EXCLUDED.materiales_estado, fecha_inicio = EXCLUDED.fecha_inicio,
      hora_inicio = EXCLUDED.hora_inicio, hora_completada = EXCLUDED.hora_completada, extras = EXCLUDED.extras;$b$);
  IF n = d THEN RAISE EXCEPTION 'put_app_state_v2: actualización de órdenes'; END IF;
  d := n;
  -- Escritura: solicitudes
  n := replace(d,
$a$      materiales_estado, calificacion, comentario_calif, extras
    ) VALUES ($a$,
$b$      materiales_estado, calificacion, comentario_calif, fecha_inicio, hora_inicio, extras
    ) VALUES ($b$);
  IF n = d THEN RAISE EXCEPTION 'put_app_state_v2: columnas de solicitudes'; END IF;
  d := n;
  n := replace(d,
$a$      data.json_num(sol->>'calificacion', 0), COALESCE(sol->>'comentarioCalif', ''),
      (sol - 'materiales'$a$,
$b$      data.json_num(sol->>'calificacion', 0), COALESCE(sol->>'comentarioCalif', ''),
      COALESCE(sol->>'fechaInicio', ''), COALESCE(sol->>'horaInicio', ''),
      (sol - 'materiales'$b$);
  IF n = d THEN RAISE EXCEPTION 'put_app_state_v2: valores de solicitudes'; END IF;
  d := n;
  n := replace(d,
$a$      calificacion = EXCLUDED.calificacion, comentario_calif = EXCLUDED.comentario_calif,
      extras = EXCLUDED.extras;$a$,
$b$      calificacion = EXCLUDED.calificacion, comentario_calif = EXCLUDED.comentario_calif,
      fecha_inicio = EXCLUDED.fecha_inicio, hora_inicio = EXCLUDED.hora_inicio,
      extras = EXCLUDED.extras;$b$);
  IF n = d THEN RAISE EXCEPTION 'put_app_state_v2: actualización de solicitudes'; END IF;
  EXECUTE n;
END
$patch$;

-- Resolución → bitácora. La lectura de la app prefiere lo guardado en extras, así que
-- se actualizan observaciones y su copia en extras.
WITH c AS (
  SELECT s.id,
    to_char(to_date(COALESCE(NULLIF(s.fecha_completada, ''), s.fecha), 'YYYY-MM-DD'), 'DD/MM/YYYY') || ' '
      || CASE WHEN s.hora_completada ~ '^\d{2}:\d{2}$' THEN s.hora_completada ELSE '00:00' END || ' · '
      || COALESCE((SELECT u.nombre FROM data.usuarios u WHERE u.id = s.tecnico_id), 'Sistema') || ' · [Resolución] '
      || regexp_replace(btrim(s.resolucion), '\s*\n+\s*', ' ', 'g') AS linea,
    btrim(COALESCE(s.observaciones, ''), E'\n') AS obs
  FROM data.solicitudes s
  WHERE COALESCE(s.resolucion, '') <> ''
    AND position(s.resolucion IN COALESCE(s.observaciones, '')) = 0
    AND COALESCE(NULLIF(s.fecha_completada, ''), s.fecha) ~ '^\d{4}-\d{2}-\d{2}$'
), nuevo AS (
  SELECT id, CASE WHEN obs = '' THEN linea ELSE obs || E'\n' || linea END AS texto FROM c
)
UPDATE data.solicitudes s
SET observaciones = nuevo.texto,
    extras = jsonb_set(s.extras, '{observaciones}', to_jsonb(nuevo.texto))
FROM nuevo
WHERE nuevo.id = s.id;

COMMIT;
