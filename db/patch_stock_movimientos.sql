-- Bitácora de movimientos de bodega en su propia tabla (data.stock_movimientos).
--
-- Una fila por movimiento (compra/ingreso, consumo, devolución, ajuste manual,
-- creación), solo de lectura una vez escrita. Antes la bitácora del material se
-- reconstruía al vuelo desde las órdenes, y los ajustes manuales viajaban en el
-- JSON extra de cada artículo (crecía sin límite y se reenviaba completo en cada
-- guardado).
--
-- 1) Tabla + índice por artículo y fecha.
-- 2) Relleno del historial ya existente (consumos de órdenes/solicitudes y compras
--    entregadas a bodega). Idempotente: ids determinísticos + ON CONFLICT DO NOTHING.
-- 3) put_app_state_v2 guarda lo nuevo que manda la app (payload->'stockMovUpsert').
-- 4) api/public.get_stock_movimientos(ids, limite, desde): página de movimientos
--    de uno o varios registros de stock, del más reciente al más antiguo.
--
-- Modifica put_app_state_v2 reemplazando solo el bloque de stock, y falla si no
-- lo encuentra (no aplica cambios a medias).
BEGIN;

CREATE TABLE IF NOT EXISTS data.stock_movimientos (
  id           text PRIMARY KEY,
  stock_id     text NOT NULL,
  sede_id      text NOT NULL DEFAULT '',
  fecha        text NOT NULL DEFAULT '',
  hora         text NOT NULL DEFAULT '',
  tipo         text NOT NULL,                 -- creado | ingreso | consumo | devolucion | ajuste
  delta        numeric NOT NULL DEFAULT 0,    -- + entra a bodega, - sale
  antes        numeric,                       -- existencia antes (null en lo rellenado del pasado)
  despues      numeric,
  orden_id     text NOT NULL DEFAULT '',
  orden_codigo text NOT NULL DEFAULT '',
  detalle      text NOT NULL DEFAULT '',
  usuario_id   text NOT NULL DEFAULT '',
  creado       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_movimientos_articulo_idx
  ON data.stock_movimientos (stock_id, fecha DESC, hora DESC, creado DESC);

-- Consumos ya registrados en órdenes y solicitudes
INSERT INTO data.stock_movimientos (id, stock_id, sede_id, fecha, hora, tipo, delta, orden_id, orden_codigo, detalle)
SELECT 'mov:con:' || c.id, c.stock_id, COALESCE(s.sede_id, ''), COALESCE(c.fecha, ''), '', 'consumo', -c.cantidad,
       COALESCE(NULLIF(c.solicitud_id, ''), NULLIF(c.orden_id, ''), ''),
       COALESCE(sol.codigo, o.codigo, ''),
       'Consumo · ' || COALESCE(sol.codigo, o.codigo, 'orden')
FROM data.consumos c
LEFT JOIN data.stock s ON s.id = c.stock_id
LEFT JOIN data.solicitudes sol ON sol.id = c.solicitud_id
LEFT JOIN data.ordenes o ON o.id = c.orden_id
WHERE COALESCE(c.stock_id, '') <> ''
ON CONFLICT (id) DO NOTHING;

-- Compras entregadas a bodega (una compra conjunta de varias órdenes es un solo ingreso)
INSERT INTO data.stock_movimientos (id, stock_id, sede_id, fecha, hora, tipo, delta, orden_codigo, detalle, usuario_id)
SELECT 'mov:ing:' || k || ':' || stock_id, stock_id, sede_id, fecha, hora,
       CASE WHEN nuevo THEN 'creado' ELSE 'ingreso' END, SUM(cant),
       string_agg(DISTINCT codigo, ', '),
       'Compra · ' || string_agg(DISTINCT codigo, ', '),
       COALESCE(MAX(usr), '')
FROM (
  SELECT COALESCE(NULLIF(n->>'ingresoId', ''), n->>'id') AS k,
         n->>'stockId' AS stock_id, t.sede_id,
         COALESCE(n->>'fechaEstado', '') AS fecha, COALESCE(n->>'horaEstado', '') AS hora,
         COALESCE((n->>'ingresoNuevo')::boolean, false) AS nuevo,
         COALESCE(data.json_num(n->>'cantidadComprada', NULL), data.json_num(n->>'cantidad', 0)) AS cant,
         t.codigo, COALESCE(n->>'actualizadoPor', '') AS usr
  FROM (
    SELECT sede_id, codigo, extras FROM data.solicitudes
    UNION ALL SELECT sede_id, codigo, extras FROM data.ordenes
    UNION ALL SELECT sede_id, codigo, extras FROM data.servicios
  ) t,
  LATERAL jsonb_array_elements(COALESCE(t.extras->'necesidades', '[]'::jsonb)) n
  WHERE n->>'estado' = 'entregado'
    AND COALESCE(n->>'stockId', '') <> ''
    AND COALESCE(n->>'nombreBodega', '') <> ''
) x
GROUP BY k, stock_id, sede_id, fecha, hora, nuevo
ON CONFLICT (id) DO NOTHING;

DO $patch$
DECLARE
  d text;
  n text;
BEGIN
  d := pg_get_functiondef('api.put_app_state_v2(jsonb)'::regprocedure);
  n := replace(d,
$a$  FOR st IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'stock', '[]'::jsonb))$a$,
$b$  -- Movimientos nuevos de bodega: solo se agregan, nunca se modifican
  INSERT INTO data.stock_movimientos (
    id, stock_id, sede_id, fecha, hora, tipo, delta, antes, despues, orden_id, orden_codigo, detalle, usuario_id
  )
  SELECT m->>'id', m->>'stockId', COALESCE(m->>'sedeId', ''), COALESCE(m->>'fecha', ''), COALESCE(m->>'hora', ''),
         COALESCE(m->>'tipo', 'ajuste'), data.json_num(m->>'delta', 0),
         data.json_num(m->>'antes', NULL), data.json_num(m->>'despues', NULL),
         COALESCE(m->>'ordenId', ''), COALESCE(m->>'ordenCodigo', ''), COALESCE(m->>'detalle', ''),
         COALESCE(m->>'usuarioId', '')
  FROM jsonb_array_elements(COALESCE(payload->'stockMovUpsert', '[]'::jsonb)) m
  WHERE COALESCE(m->>'id', '') <> '' AND COALESCE(m->>'stockId', '') <> ''
  ON CONFLICT (id) DO NOTHING;

  FOR st IN SELECT * FROM jsonb_array_elements(COALESCE(payload->'stock', '[]'::jsonb))$b$);
  IF n = d THEN
    RAISE EXCEPTION 'put_app_state_v2: no se encontró el bloque de stock';
  END IF;
  EXECUTE n;
END
$patch$;

-- Consulta paginada (más reciente primero). total sirve para "Mostrar más".
CREATE OR REPLACE FUNCTION api.get_stock_movimientos(p_stock_ids text[], p_limite int DEFAULT 10, p_desde int DEFAULT 0)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'api', 'data', 'public'
AS $fn$
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM data.stock_movimientos WHERE stock_id = ANY(p_stock_ids)),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'stockId', stock_id, 'sedeId', sede_id, 'fecha', fecha, 'hora', hora, 'tipo', tipo,
        'delta', delta, 'antes', antes, 'despues', despues, 'ordenId', orden_id, 'ordenCodigo', orden_codigo,
        'detalle', detalle, 'usuarioId', usuario_id) ORDER BY fecha DESC, hora DESC, creado DESC)
      FROM (
        SELECT * FROM data.stock_movimientos WHERE stock_id = ANY(p_stock_ids)
        ORDER BY fecha DESC, hora DESC, creado DESC
        LIMIT GREATEST(p_limite, 1) OFFSET GREATEST(p_desde, 0)
      ) q
    ), '[]'::jsonb)
  );
$fn$;
GRANT EXECUTE ON FUNCTION api.get_stock_movimientos(text[], int, int) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_stock_movimientos(p_stock_ids text[], p_limite int DEFAULT 10, p_desde int DEFAULT 0)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'api', 'data', 'public'
AS $fn$
  SELECT api.get_stock_movimientos(p_stock_ids, p_limite, p_desde);
$fn$;
GRANT EXECUTE ON FUNCTION public.get_stock_movimientos(text[], int, int) TO anon, authenticated;

COMMIT;
