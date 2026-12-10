-- Tarifario de servicios (data.catalogo_servicios): lista de servicios conocidos
-- con tipo, descripción, unidad y costo de referencia. Sin stock.
-- Lo usa el módulo Servicios y el formulario "Agregar servicio" de cada orden.
--
-- · get_app_state lo devuelve como "catalogoServicios".
-- · put_app_state_v2 lo guarda completo cuando el payload trae "catalogoServicios"
--   (si la clave no viene, no se toca: un cliente viejo no borra el tarifario).
--
-- Modifica las funciones existentes reemplazando solo los bloques necesarios,
-- y falla si algún bloque no se encuentra (no aplica cambios a medias).
BEGIN;

CREATE TABLE IF NOT EXISTS data.catalogo_servicios (
  id          text PRIMARY KEY,
  tipo        text    NOT NULL DEFAULT '',
  descripcion text    NOT NULL DEFAULT '',
  unidad      text    NOT NULL DEFAULT 'servicio',
  costo       numeric NOT NULL DEFAULT 0,
  orden_pos   integer NOT NULL DEFAULT 0,
  extras      jsonb   NOT NULL DEFAULT '{}'::jsonb
);

DO $patch$
DECLARE
  d text;
  n text;
BEGIN
  -- Lectura
  d := pg_get_functiondef('api.get_app_state()'::regprocedure);
  n := replace(d,
$a$    'categorias', COALESCE((
$a$,
$b$    'catalogoServicios', COALESCE((
      SELECT jsonb_agg(
        data.merge_row(jsonb_build_object(
          'id', cs.id, 'tipo', cs.tipo, 'desc', cs.descripcion,
          'unidad', cs.unidad, 'costo', cs.costo
        ), cs.extras) ORDER BY cs.orden_pos, cs.tipo, cs.descripcion
      ) FROM data.catalogo_servicios cs
    ), '[]'::jsonb),

    'categorias', COALESCE((
$b$);
  IF n = d THEN
    RAISE EXCEPTION 'get_app_state: no se encontró el bloque de categorías';
  END IF;
  EXECUTE n;

  -- Escritura
  d := pg_get_functiondef('api.put_app_state_v2(jsonb)'::regprocedure);
  n := replace(d,
$a$  cat   jsonb;
$a$,
$b$  cat   jsonb;
  csv   jsonb;
  cspos integer;
$b$);
  IF n = d THEN
    RAISE EXCEPTION 'put_app_state_v2: no se encontró la declaración de variables';
  END IF;
  d := n;
  n := replace(d,
$a$  FOR u IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'usuarios', '[]'::jsonb))
$a$,
$b$  IF payload ? 'catalogoServicios' AND jsonb_typeof(payload->'catalogoServicios') = 'array' THEN
    cspos := 0;
    FOR csv IN SELECT * FROM jsonb_array_elements(payload->'catalogoServicios')
    LOOP
      INSERT INTO data.catalogo_servicios (id, tipo, descripcion, unidad, costo, orden_pos, extras)
      VALUES (
        csv->>'id', COALESCE(csv->>'tipo', ''), COALESCE(csv->>'desc', ''),
        COALESCE(NULLIF(csv->>'unidad', ''), 'servicio'),
        data.json_num(csv->>'costo', 0), cspos,
        (csv - 'id' - 'tipo' - 'desc' - 'unidad' - 'costo')
      )
      ON CONFLICT (id) DO UPDATE SET
        tipo = EXCLUDED.tipo, descripcion = EXCLUDED.descripcion, unidad = EXCLUDED.unidad,
        costo = EXCLUDED.costo, orden_pos = EXCLUDED.orden_pos, extras = EXCLUDED.extras;
      cspos := cspos + 1;
    END LOOP;

    DELETE FROM data.catalogo_servicios c
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(payload->'catalogoServicios') elem
      WHERE elem->>'id' = c.id
    );
  END IF;

  FOR u IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'usuarios', '[]'::jsonb))
$b$);
  IF n = d THEN
    RAISE EXCEPTION 'put_app_state_v2: no se encontró el bloque de usuarios';
  END IF;
  EXECUTE n;
END
$patch$;

COMMIT;
