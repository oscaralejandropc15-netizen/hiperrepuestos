-- ==============================================================================
-- IMPORTACIÓN DE FACTURAS, CONTROL ANTI-DUPLICADOS Y EQUIVALENCIAS DE PROVEEDOR
-- Hiper Repuestos Familycar C.A. - Supabase Free Tier (cero almacenamiento de archivos)
-- Fecha: 2026-12-03
-- ==============================================================================

-- 1. TABLA LIGERA DE RECEPCIONES (solo cabecera + JSON compacto de renglones)
CREATE TABLE IF NOT EXISTS public.recepciones_mercancia (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proveedor_norm TEXT NOT NULL,
  proveedor_nombre TEXT NOT NULL,
  numero_documento TEXT,
  fecha_documento DATE,
  moneda VARCHAR(10) NOT NULL DEFAULT 'USD',
  tasa_bcv NUMERIC(12, 4) NOT NULL DEFAULT 1.0000,
  monto_bruto_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  iva_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  total_usd NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  total_renglones INTEGER NOT NULL DEFAULT 0,
  total_piezas INTEGER NOT NULL DEFAULT 0,
  firma_hash TEXT,
  origen VARCHAR(30) NOT NULL DEFAULT 'manual' CHECK (origen IN ('manual', 'importada')),
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  estado VARCHAR(20) NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'anulada')),
  motivo_anulacion TEXT,
  stock_revertido BOOLEAN NOT NULL DEFAULT false,
  notas TEXT,
  usuario_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Índice único parcial: bloquea que distintos empleados carguen la misma factura activa
CREATE UNIQUE INDEX IF NOT EXISTS uq_recepciones_proveedor_doc_activa
  ON public.recepciones_mercancia (proveedor_norm, numero_documento)
  WHERE estado = 'activa' AND numero_documento IS NOT NULL AND numero_documento <> '';

-- Índice parcial para detectar duplicados por huella cuando no hay número visible
CREATE INDEX IF NOT EXISTS idx_recepciones_firma_hash_activa
  ON public.recepciones_mercancia (firma_hash)
  WHERE estado = 'activa' AND firma_hash IS NOT NULL;

-- Índice para consultar el histórico reciente ordenado sin escanear toda la tabla
CREATE INDEX IF NOT EXISTS idx_recepciones_estado_created
  ON public.recepciones_mercancia (estado, created_at DESC);

-- 2. TABLA DE EQUIVALENCIAS (código proveedor -> producto interno)
CREATE TABLE IF NOT EXISTS public.equivalencias_proveedor (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proveedor_norm TEXT NOT NULL,
  codigo_proveedor_norm TEXT NOT NULL,
  descripcion_proveedor TEXT,
  producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_equiv_prov_codigo
  ON public.equivalencias_proveedor (proveedor_norm, codigo_proveedor_norm);

CREATE INDEX IF NOT EXISTS idx_equiv_producto_id
  ON public.equivalencias_proveedor (producto_id);

-- 3. TRIGGER PARA updated_at AUTOMÁTICO
CREATE OR REPLACE FUNCTION public.fn_touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_touch_recepciones_mercancia ON public.recepciones_mercancia;
CREATE TRIGGER trg_touch_recepciones_mercancia
BEFORE UPDATE ON public.recepciones_mercancia
FOR EACH ROW
EXECUTE FUNCTION public.fn_touch_updated_at();

DROP TRIGGER IF EXISTS trg_touch_equivalencias_proveedor ON public.equivalencias_proveedor;
CREATE TRIGGER trg_touch_equivalencias_proveedor
BEFORE UPDATE ON public.equivalencias_proveedor
FOR EACH ROW
EXECUTE FUNCTION public.fn_touch_updated_at();

-- 4. ROW LEVEL SECURITY (RLS) SOLO PARA USUARIOS AUTENTICADOS
ALTER TABLE public.recepciones_mercancia ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equivalencias_proveedor ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "recepciones_mercancia_authenticated_all" ON public.recepciones_mercancia;
CREATE POLICY "recepciones_mercancia_authenticated_all"
  ON public.recepciones_mercancia
  FOR ALL
  TO authenticated
  USING ((select auth.uid()) IS NOT NULL)
  WITH CHECK ((select auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS "equivalencias_proveedor_authenticated_all" ON public.equivalencias_proveedor;
CREATE POLICY "equivalencias_proveedor_authenticated_all"
  ON public.equivalencias_proveedor
  FOR ALL
  TO authenticated
  USING ((select auth.uid()) IS NOT NULL)
  WITH CHECK ((select auth.uid()) IS NOT NULL);
