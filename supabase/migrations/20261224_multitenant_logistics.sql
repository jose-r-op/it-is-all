-- =====================================================================
-- IT IS ALL — Multi-Tenant Marketplace + Logística Propia (Idempotente)
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helpers de claims JWT inmutables (app_metadata.role y app_metadata.store_id)
CREATE OR REPLACE FUNCTION public.auth_role()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'role', '');
$$;

CREATE OR REPLACE FUNCTION public.auth_store_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN COALESCE(current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'store_id', '')
      ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN (current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'store_id')::uuid
    ELSE NULL
  END;
$$;

-- 1. Tiendas (Multi-Tenant)
CREATE TABLE IF NOT EXISTS public.stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  badge_label text,
  description text,
  style_tag text NOT NULL CHECK (
    style_tag IN ('URBANO', 'FORMAL / TRABAJO', 'PERFUMERÍA', 'RELOJERÍA', 'ACCESORIOS', 'DARK / GÓTICO')
  ),
  accent_preset text NOT NULL DEFAULT 'chrome' CHECK (
    accent_preset IN ('chrome', 'bone', 'champagne', 'steel_blue', 'dark_crimson')
  ),
  logo_url text,
  banner_url text,
  commission_bps integer NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 5000),
  shipping_fee_cents bigint NOT NULL DEFAULT 1200000 CHECK (shipping_fee_cents >= 0),
  settlement_cycle text NOT NULL DEFAULT 'weekly' CHECK (settlement_cycle IN ('direct', 'weekly', 'biweekly')),
  logistics_mode text NOT NULL DEFAULT 'LOGISTICA_PROPIA' CHECK (logistics_mode IN ('LOGISTICA_PROPIA', 'LOGISTICA_TIENDA')),
  is_own_store boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS badge_label text;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS logistics_mode text NOT NULL DEFAULT 'LOGISTICA_PROPIA';
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS is_own_store boolean NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'stores_logistics_mode_check'
      AND conrelid = 'public.stores'::regclass
  ) THEN
    ALTER TABLE public.stores
      ADD CONSTRAINT stores_logistics_mode_check CHECK (logistics_mode IN ('LOGISTICA_PROPIA', 'LOGISTICA_TIENDA'));
  END IF;
END $$;

-- 2. Usuarios de Tienda
CREATE TABLE IF NOT EXISTS public.store_users (
  user_id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'store_admin' CHECK (role IN ('store_admin', 'store_staff')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_store_users_store_id
  ON public.store_users (store_id);

-- 3. Productos Multi-Categoría (atributos dinámicos en jsonb)
CREATE TABLE IF NOT EXISTS public.mt_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (
    category IN ('ropa', 'sneakers', 'lociones', 'relojes', 'gorras', 'gafas', 'accesorios')
  ),
  name text NOT NULL,
  description text,
  price_cents bigint NOT NULL CHECK (price_cents > 0),
  stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  stock_type text NOT NULL DEFAULT 'EN_SITIO' CHECK (stock_type IN ('EN_SITIO', 'BAJO_PEDIDO')),
  delivery_time text,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  featured boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mt_products ADD COLUMN IF NOT EXISTS stock_type text NOT NULL DEFAULT 'EN_SITIO';
ALTER TABLE public.mt_products ADD COLUMN IF NOT EXISTS delivery_time text;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'mt_products_stock_type_check'
      AND conrelid = 'public.mt_products'::regclass
  ) THEN
    ALTER TABLE public.mt_products
      ADD CONSTRAINT mt_products_stock_type_check CHECK (stock_type IN ('EN_SITIO', 'BAJO_PEDIDO'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_mt_products_store_active
  ON public.mt_products (store_id, is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mt_products_category
  ON public.mt_products (category)
  WHERE is_active = true;

-- 4. Media de Productos (hasta 5 fotos WebP + 1 video <= 6s)
CREATE TABLE IF NOT EXISTS public.product_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.mt_products(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  media_type text NOT NULL CHECK (media_type IN ('image', 'video')),
  thumb_url text,
  detail_url text NOT NULL,
  duration_ms integer CHECK (media_type = 'image' OR (duration_ms > 0 AND duration_ms <= 6000)),
  sort_order smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_product_media_product
  ON public.product_media (product_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_product_media_store_id
  ON public.product_media (store_id);

-- 5. Liquidaciones (declarada antes de orders para poder referenciarla)
CREATE TABLE IF NOT EXISTS public.settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  gross_cents bigint NOT NULL CHECK (gross_cents >= 0),
  commission_cents bigint NOT NULL CHECK (commission_cents >= 0),
  shipping_cents bigint NOT NULL CHECK (shipping_cents >= 0),
  net_paid_cents bigint NOT NULL CHECK (net_paid_cents >= 0),
  status text NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'PAGADO')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_settlements_store_period
  ON public.settlements (store_id, period_end DESC);

-- 6. Pedidos centralizados (el cliente paga subtotal + shipping_fee_cents; neto tienda = subtotal - commission)
CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code text UNIQUE NOT NULL,
  store_id uuid NOT NULL REFERENCES public.stores(id),
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  shipping_address text NOT NULL,
  city text NOT NULL,
  subtotal_cents bigint NOT NULL CHECK (subtotal_cents >= 0),
  commission_cents bigint NOT NULL CHECK (commission_cents >= 0),
  shipping_fee_cents bigint NOT NULL CHECK (shipping_fee_cents >= 0),
  net_to_store_cents bigint NOT NULL CHECK (net_to_store_cents >= 0),
  status text NOT NULL DEFAULT 'PENDIENTE' CHECK (
    status IN ('PENDIENTE', 'CONFIRMADO', 'RECOGIDO_EN_TIENDA', 'EN_RUTA', 'ENTREGADO', 'CANCELADO')
  ),
  logistics_mode text NOT NULL DEFAULT 'LOGISTICA_PROPIA' CHECK (
    logistics_mode IN ('LOGISTICA_PROPIA', 'LOGISTICA_TIENDA')
  ),
  settlement_id uuid REFERENCES public.settlements(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS settlement_id uuid REFERENCES public.settlements(id) ON DELETE SET NULL;
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS logistics_mode text NOT NULL DEFAULT 'LOGISTICA_PROPIA';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_logistics_mode_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_logistics_mode_check CHECK (logistics_mode IN ('LOGISTICA_PROPIA', 'LOGISTICA_TIENDA'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_net_to_store_non_negative'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_net_to_store_non_negative CHECK (net_to_store_cents >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_store_status
  ON public.orders (store_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_settlement_id
  ON public.orders (settlement_id);

-- 7. Ítems de Pedido
CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.mt_products(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents > 0),
  selected_attributes jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id
  ON public.order_items (product_id);

-- 8. Envíos / Logística
CREATE TABLE IF NOT EXISTS public.shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid UNIQUE NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  carrier text NOT NULL DEFAULT 'LOGISTICA_PROPIA',
  tracking_notes text,
  picked_up_at timestamptz,
  delivered_at timestamptz
);

-- 9. Registro de Ventas Confirmadas por Tienda (trazabilidad tienda <-> venta)
CREATE TABLE IF NOT EXISTS public.store_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid UNIQUE NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_code text NOT NULL,
  store_id uuid NOT NULL REFERENCES public.stores(id),
  store_name text NOT NULL,
  customer_name text NOT NULL,
  items_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  gross_cents bigint NOT NULL CHECK (gross_cents >= 0),
  commission_cents bigint NOT NULL CHECK (commission_cents >= 0),
  shipping_fee_cents bigint NOT NULL CHECK (shipping_fee_cents >= 0),
  net_to_store_cents bigint NOT NULL CHECK (net_to_store_cents >= 0),
  logistics_mode text NOT NULL DEFAULT 'LOGISTICA_PROPIA' CHECK (logistics_mode IN ('LOGISTICA_PROPIA', 'LOGISTICA_TIENDA')),
  sale_status text NOT NULL DEFAULT 'CONFIRMADA' CHECK (sale_status IN ('CONFIRMADA', 'ENTREGADA', 'ANULADA')),
  confirmed_by_role text NOT NULL DEFAULT 'super_admin',
  confirmed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_store_sales_store_confirmed
  ON public.store_sales (store_id, confirmed_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_sales_status
  ON public.store_sales (sale_status, confirmed_at DESC);

-- ==========================================
-- PERMISOS EXPLÍCITOS DATA API (LEAST PRIVILEGE)
-- ==========================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.stores, public.mt_products, public.product_media TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.stores,
  public.store_users,
  public.mt_products,
  public.product_media,
  public.orders,
  public.order_items,
  public.shipments,
  public.settlements,
  public.store_sales
TO authenticated;

-- ==========================================
-- RLS BLINDADO POR ROL Y STORE_ID
-- ==========================================
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mt_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_sales ENABLE ROW LEVEL SECURITY;

-- Lectura pública de catálogo activo
DROP POLICY IF EXISTS "public_read_active_stores" ON public.stores;
CREATE POLICY "public_read_active_stores" ON public.stores
  FOR SELECT TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "public_read_active_mt_products" ON public.mt_products;
CREATE POLICY "public_read_active_mt_products" ON public.mt_products
  FOR SELECT TO anon, authenticated
  USING (
    is_active = true
    AND EXISTS (
      SELECT 1 FROM public.stores s
      WHERE s.id = mt_products.store_id AND s.is_active = true
    )
  );

DROP POLICY IF EXISTS "public_read_product_media" ON public.product_media;
CREATE POLICY "public_read_product_media" ON public.product_media
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.mt_products p
      JOIN public.stores s ON s.id = p.store_id
      WHERE p.id = product_media.product_id
        AND p.is_active = true
        AND s.is_active = true
    )
  );

-- SuperAdmin: acceso total
DROP POLICY IF EXISTS "super_admin_all_stores" ON public.stores;
CREATE POLICY "super_admin_all_stores" ON public.stores
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_store_users" ON public.store_users;
CREATE POLICY "super_admin_all_store_users" ON public.store_users
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_mt_products" ON public.mt_products;
CREATE POLICY "super_admin_all_mt_products" ON public.mt_products
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_product_media" ON public.product_media;
CREATE POLICY "super_admin_all_product_media" ON public.product_media
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_orders" ON public.orders;
CREATE POLICY "super_admin_all_orders" ON public.orders
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_order_items" ON public.order_items;
CREATE POLICY "super_admin_all_order_items" ON public.order_items
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_shipments" ON public.shipments;
CREATE POLICY "super_admin_all_shipments" ON public.shipments
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_settlements" ON public.settlements;
CREATE POLICY "super_admin_all_settlements" ON public.settlements
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

DROP POLICY IF EXISTS "super_admin_all_store_sales" ON public.store_sales;
CREATE POLICY "super_admin_all_store_sales" ON public.store_sales
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'super_admin')
  WITH CHECK ((SELECT public.auth_role()) = 'super_admin');

-- Store Admin: aislado estrictamente por store_id
DROP POLICY IF EXISTS "store_admin_read_own_store" ON public.stores;
CREATE POLICY "store_admin_read_own_store" ON public.stores
  FOR SELECT TO authenticated
  USING ((SELECT public.auth_role()) = 'store_admin' AND id = (SELECT public.auth_store_id()));

DROP POLICY IF EXISTS "store_admin_read_own_store_users" ON public.store_users;
CREATE POLICY "store_admin_read_own_store_users" ON public.store_users
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()))
  );

DROP POLICY IF EXISTS "store_admin_own_mt_products" ON public.mt_products;
CREATE POLICY "store_admin_own_mt_products" ON public.mt_products
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()))
  WITH CHECK ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()));

DROP POLICY IF EXISTS "store_admin_own_media" ON public.product_media;
CREATE POLICY "store_admin_own_media" ON public.product_media
  FOR ALL TO authenticated
  USING ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()))
  WITH CHECK ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()));

DROP POLICY IF EXISTS "store_admin_read_own_orders" ON public.orders;
CREATE POLICY "store_admin_read_own_orders" ON public.orders
  FOR SELECT TO authenticated
  USING ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()));

DROP POLICY IF EXISTS "store_admin_read_own_order_items" ON public.order_items;
CREATE POLICY "store_admin_read_own_order_items" ON public.order_items
  FOR SELECT TO authenticated
  USING (
    (SELECT public.auth_role()) = 'store_admin'
    AND EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.store_id = (SELECT public.auth_store_id())
    )
  );

DROP POLICY IF EXISTS "store_admin_read_own_shipments" ON public.shipments;
CREATE POLICY "store_admin_read_own_shipments" ON public.shipments
  FOR SELECT TO authenticated
  USING (
    (SELECT public.auth_role()) = 'store_admin'
    AND EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = shipments.order_id
        AND o.store_id = (SELECT public.auth_store_id())
    )
  );

DROP POLICY IF EXISTS "store_admin_read_own_settlements" ON public.settlements;
CREATE POLICY "store_admin_read_own_settlements" ON public.settlements
  FOR SELECT TO authenticated
  USING ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()));

DROP POLICY IF EXISTS "store_admin_read_own_sales" ON public.store_sales;
CREATE POLICY "store_admin_read_own_sales" ON public.store_sales
  FOR SELECT TO authenticated
  USING ((SELECT public.auth_role()) = 'store_admin' AND store_id = (SELECT public.auth_store_id()));

-- ==========================================
-- STORAGE BUCKET & POLÍTICAS RLS (products)
-- ==========================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('products', 'products', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Lectura pública de imágenes de productos" ON storage.objects;
CREATE POLICY "Lectura pública de imágenes de productos"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'products');

DROP POLICY IF EXISTS "store_admin_manage_own_products_media" ON storage.objects;
CREATE POLICY "store_admin_manage_own_products_media"
  ON storage.objects FOR ALL
  TO authenticated
  USING (
    bucket_id = 'products'
    AND (SELECT public.auth_role()) = 'store_admin'
    AND (storage.foldername(name))[1] = (SELECT public.auth_store_id())::text
  )
  WITH CHECK (
    bucket_id = 'products'
    AND (SELECT public.auth_role()) = 'store_admin'
    AND (storage.foldername(name))[1] = (SELECT public.auth_store_id())::text
  );

DROP POLICY IF EXISTS "super_admin_manage_products_media" ON storage.objects;
CREATE POLICY "super_admin_manage_products_media"
  ON storage.objects FOR ALL
  TO authenticated
  USING (
    bucket_id = 'products'
    AND (SELECT public.auth_role()) = 'super_admin'
  )
  WITH CHECK (
    bucket_id = 'products'
    AND (SELECT public.auth_role()) = 'super_admin'
  );

-- ==========================================
-- RPC ATÓMICO DE CONFIRMACIÓN (SIN DEADLOCKS)
-- ==========================================
CREATE OR REPLACE FUNCTION public.confirm_order_atomic(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
  v_logistics text;
  v_item record;
  v_stock integer;
  v_stock_type text;
BEGIN
  IF (SELECT public.auth_role()) <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede confirmar pedidos';
  END IF;

  SELECT status, logistics_mode INTO v_status, v_logistics FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;
  IF v_status <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'El pedido ya fue procesado (%)', v_status;
  END IF;

  -- Agregar cantidades por product_id en orden determinista y bloquear cada fila sin GROUP BY + FOR UPDATE
  FOR v_item IN
    SELECT oi.product_id, SUM(oi.quantity)::integer AS total_qty
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
    GROUP BY oi.product_id
    ORDER BY oi.product_id ASC
  LOOP
    SELECT p.stock, p.stock_type INTO v_stock, v_stock_type
    FROM public.mt_products p
    WHERE p.id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Producto % no encontrado', v_item.product_id;
    END IF;
    IF COALESCE(v_stock_type, 'EN_SITIO') = 'EN_SITIO' THEN
      IF v_stock < v_item.total_qty THEN
        RAISE EXCEPTION 'Stock insuficiente para producto %', v_item.product_id;
      END IF;

      UPDATE public.mt_products
      SET stock = stock - v_item.total_qty
      WHERE id = v_item.product_id;
    END IF;
  END LOOP;

  UPDATE public.orders SET status = 'CONFIRMADO' WHERE id = p_order_id;
  INSERT INTO public.shipments (order_id, carrier)
  VALUES (p_order_id, COALESCE(v_logistics, 'LOGISTICA_PROPIA'))
  ON CONFLICT (order_id) DO UPDATE SET carrier = EXCLUDED.carrier;

  -- Registrar venta oficial en public.store_sales (identifica tienda y detalle vendido)
  INSERT INTO public.store_sales (
    order_id, order_code, store_id, store_name, customer_name,
    items_snapshot, gross_cents, commission_cents, shipping_fee_cents,
    net_to_store_cents, logistics_mode, sale_status, confirmed_by_role
  )
  SELECT
    o.id,
    o.order_code,
    o.store_id,
    s.name,
    o.customer_name,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'product_id', oi.product_id,
          'product_name', p.name,
          'quantity', oi.quantity,
          'unit_price_cents', oi.unit_price_cents,
          'attributes', oi.selected_attributes
        )
      )
      FROM public.order_items oi
      JOIN public.mt_products p ON p.id = oi.product_id
      WHERE oi.order_id = o.id
    ), '[]'::jsonb),
    o.subtotal_cents,
    o.commission_cents,
    o.shipping_fee_cents,
    o.net_to_store_cents,
    COALESCE(o.logistics_mode, 'LOGISTICA_PROPIA'),
    'CONFIRMADA',
    'super_admin'
  FROM public.orders o
  JOIN public.stores s ON s.id = o.store_id
  WHERE o.id = p_order_id
  ON CONFLICT (order_id) DO UPDATE SET sale_status = 'CONFIRMADA';
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_order_atomic(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirm_order_atomic(uuid) TO authenticated;

-- ==========================================
-- RPC PÚBLICO PARA REGISTRAR PEDIDO PENDIENTE (VALIDADO EN SERVIDOR)
-- Cliente paga subtotal + envío; tienda recibe subtotal - comisión.
-- ==========================================
CREATE OR REPLACE FUNCTION public.create_pending_order(
  p_store_id uuid,
  p_order_code text,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address text,
  p_city text,
  p_items jsonb
)
RETURNS TABLE (order_id uuid, order_code text, total_cents bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_store record;
  v_item record;
  v_product record;
  v_subtotal bigint := 0;
  v_commission bigint := 0;
  v_net bigint := 0;
  v_order_id uuid;
  v_clean_code text := NULLIF(btrim(COALESCE(p_order_code, '')), '');
  v_clean_name text := NULLIF(btrim(COALESCE(p_customer_name, '')), '');
  v_clean_phone text := NULLIF(btrim(COALESCE(p_customer_phone, '')), '');
  v_clean_addr text := NULLIF(btrim(COALESCE(p_shipping_address, '')), '');
BEGIN
  IF v_clean_code IS NULL OR v_clean_name IS NULL OR v_clean_phone IS NULL OR v_clean_addr IS NULL THEN
    RAISE EXCEPTION 'Faltan datos obligatorios del cliente o código de pedido';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El pedido no contiene productos';
  END IF;

  SELECT id, commission_bps, shipping_fee_cents, logistics_mode, is_active
  INTO v_store
  FROM public.stores
  WHERE id = p_store_id;

  IF NOT FOUND OR NOT v_store.is_active THEN
    RAISE EXCEPTION 'Tienda no disponible';
  END IF;

  -- Validar cantidades positivas en cada línea
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS elem
    WHERE COALESCE((elem ->> 'quantity')::integer, 0) <= 0
       OR (elem ->> 'product_id') IS NULL
  ) THEN
    RAISE EXCEPTION 'Cantidad o producto inválido en el pedido';
  END IF;

  -- Validar stock agregado por product_id (evita evadir stock dividiendo tallas)
  FOR v_item IN
    SELECT
      (elem ->> 'product_id')::uuid AS product_id,
      SUM((elem ->> 'quantity')::integer)::integer AS total_qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem ->> 'product_id')::uuid
    ORDER BY (elem ->> 'product_id')::uuid ASC
  LOOP
    SELECT id, price_cents, stock, stock_type, is_active
    INTO v_product
    FROM public.mt_products
    WHERE id = v_item.product_id AND store_id = p_store_id;

    IF NOT FOUND OR NOT v_product.is_active THEN
      RAISE EXCEPTION 'Producto no disponible en esta tienda';
    END IF;
    IF COALESCE(v_product.stock_type, 'EN_SITIO') = 'EN_SITIO' AND v_product.stock < v_item.total_qty THEN
      RAISE EXCEPTION 'Stock insuficiente para producto %', v_product.id;
    END IF;

    v_subtotal := v_subtotal + (v_product.price_cents * v_item.total_qty);
  END LOOP;

  v_commission := ROUND((v_subtotal * v_store.commission_bps)::numeric / 10000.0)::bigint;
  v_net := v_subtotal - v_commission;

  INSERT INTO public.orders (
    order_code, store_id, customer_name, customer_phone,
    shipping_address, city, subtotal_cents, commission_cents,
    shipping_fee_cents, net_to_store_cents, status, logistics_mode
  ) VALUES (
    v_clean_code, p_store_id, v_clean_name, v_clean_phone,
    v_clean_addr, COALESCE(NULLIF(btrim(COALESCE(p_city, '')), ''), 'Colombia'),
    v_subtotal, v_commission, v_store.shipping_fee_cents, v_net, 'PENDIENTE',
    COALESCE(v_store.logistics_mode, 'LOGISTICA_PROPIA')
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.order_items (order_id, product_id, quantity, unit_price_cents, selected_attributes)
  SELECT
    v_order_id,
    p.id,
    (elem ->> 'quantity')::integer,
    p.price_cents,
    COALESCE(elem -> 'selected_attributes', '{}'::jsonb)
  FROM jsonb_array_elements(p_items) AS elem
  JOIN public.mt_products p
    ON p.id = (elem ->> 'product_id')::uuid
   AND p.store_id = p_store_id;

  RETURN QUERY SELECT v_order_id, v_clean_code, (v_subtotal + v_store.shipping_fee_cents);
END;
$$;

REVOKE ALL ON FUNCTION public.create_pending_order(uuid, text, text, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pending_order(uuid, text, text, text, text, text, jsonb) TO anon, authenticated;

-- ==========================================
-- RPC ATÓMICO MULTI-TIENDA PARA CARRITO UNIFICADO
-- ==========================================
CREATE OR REPLACE FUNCTION public.create_pending_orders_batch(
  p_order_code_base text,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address text,
  p_city text,
  p_items jsonb
)
RETURNS TABLE (
  store_id uuid,
  store_name text,
  order_id uuid,
  order_code text,
  subtotal_cents bigint,
  shipping_fee_cents bigint,
  total_cents bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_store_count integer;
  v_idx integer := 0;
  v_grp record;
  v_created record;
  v_clean_base text := NULLIF(btrim(COALESCE(p_order_code_base, '')), '');
  v_code text;
BEGIN
  IF v_clean_base IS NULL THEN
    RAISE EXCEPTION 'Código base de pedido inválido';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El pedido no contiene productos';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS elem
    WHERE COALESCE(elem ->> 'store_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) THEN
    RAISE EXCEPTION 'Cada ítem del pedido multi-tienda requiere un store_id válido';
  END IF;

  SELECT COUNT(DISTINCT (elem ->> 'store_id')::uuid)
  INTO v_store_count
  FROM jsonb_array_elements(p_items) AS elem;

  FOR v_grp IN
    SELECT
      (elem ->> 'store_id')::uuid AS sid,
      jsonb_agg(
        jsonb_build_object(
          'product_id', elem ->> 'product_id',
          'quantity', (elem ->> 'quantity')::integer,
          'selected_attributes', COALESCE(elem -> 'selected_attributes', '{}'::jsonb)
        )
      ) AS items_json
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem ->> 'store_id')::uuid
    ORDER BY (elem ->> 'store_id')::uuid ASC
  LOOP
    v_idx := v_idx + 1;
    v_code := CASE WHEN v_store_count > 1 THEN v_clean_base || '-' || v_idx ELSE v_clean_base END;

    SELECT r.order_id, r.order_code, r.total_cents
    INTO v_created
    FROM public.create_pending_order(
      v_grp.sid,
      v_code,
      p_customer_name,
      p_customer_phone,
      p_shipping_address,
      p_city,
      v_grp.items_json
    ) AS r;

    SELECT o.store_id, s.name, o.id, o.order_code, o.subtotal_cents, o.shipping_fee_cents, v_created.total_cents
    INTO store_id, store_name, order_id, order_code, subtotal_cents, shipping_fee_cents, total_cents
    FROM public.orders o
    JOIN public.stores s ON s.id = o.store_id
    WHERE o.id = v_created.order_id;

    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pending_orders_batch(text, text, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pending_orders_batch(text, text, text, text, text, jsonb) TO anon, authenticated;

-- ==========================================
-- RPC ATÓMICO PARA ACTUALIZAR ESTADO DE PEDIDO Y REPONER STOCK AL CANCELAR
-- ==========================================
CREATE OR REPLACE FUNCTION public.update_order_status_admin(p_order_id uuid, p_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prev_status text;
  v_item record;
BEGIN
  IF (SELECT public.auth_role()) <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede actualizar estados logísticos';
  END IF;

  IF p_status NOT IN ('CONFIRMADO', 'RECOGIDO_EN_TIENDA', 'EN_RUTA', 'ENTREGADO', 'CANCELADO') THEN
    RAISE EXCEPTION 'Estado logístico inválido: %', p_status;
  END IF;

  SELECT status INTO v_prev_status FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;

  IF v_prev_status = 'PENDIENTE' AND p_status <> 'CANCELADO' THEN
    RAISE EXCEPTION 'Usa confirm_order_atomic para confirmar un pedido PENDIENTE';
  END IF;

  IF v_prev_status = 'ENTREGADO' AND p_status = 'CANCELADO' THEN
    RAISE EXCEPTION 'No se puede cancelar un pedido ya ENTREGADO';
  END IF;

  -- Si se cancela un pedido que ya había descontado inventario, reponer stock atómicamente
  IF p_status = 'CANCELADO' AND v_prev_status IN ('CONFIRMADO', 'RECOGIDO_EN_TIENDA', 'EN_RUTA') THEN
    FOR v_item IN
      SELECT oi.product_id, SUM(oi.quantity)::integer AS total_qty
      FROM public.order_items oi
      WHERE oi.order_id = p_order_id
      GROUP BY oi.product_id
      ORDER BY oi.product_id ASC
    LOOP
      PERFORM 1 FROM public.mt_products p WHERE p.id = v_item.product_id FOR UPDATE;

      UPDATE public.mt_products
      SET stock = stock + v_item.total_qty
      WHERE id = v_item.product_id
        AND COALESCE(stock_type, 'EN_SITIO') = 'EN_SITIO';
    END LOOP;
  END IF;

  UPDATE public.orders SET status = p_status WHERE id = p_order_id;

  IF p_status = 'RECOGIDO_EN_TIENDA' THEN
    INSERT INTO public.shipments (order_id, picked_up_at)
    VALUES (p_order_id, now())
    ON CONFLICT (order_id) DO UPDATE SET picked_up_at = COALESCE(public.shipments.picked_up_at, EXCLUDED.picked_up_at);
  ELSIF p_status = 'ENTREGADO' THEN
    INSERT INTO public.shipments (order_id, delivered_at)
    VALUES (p_order_id, now())
    ON CONFLICT (order_id) DO UPDATE SET delivered_at = COALESCE(public.shipments.delivered_at, EXCLUDED.delivered_at);
    UPDATE public.store_sales SET sale_status = 'ENTREGADA' WHERE order_id = p_order_id;
  ELSIF p_status = 'CANCELADO' THEN
    UPDATE public.store_sales SET sale_status = 'ANULADA' WHERE order_id = p_order_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_status_admin(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_order_status_admin(uuid, text) TO authenticated;

-- ==========================================
-- RPC TRANSACCIONAL DE LIQUIDACIÓN POR TIENDA (EVITA DUPLICADOS Y TRUNCADO)
-- ==========================================
CREATE OR REPLACE FUNCTION public.generate_store_settlement(
  p_store_id uuid,
  p_period_start date,
  p_period_end date
)
RETURNS public.settlements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_gross bigint := 0;
  v_commission bigint := 0;
  v_shipping bigint := 0;
  v_net bigint := 0;
  v_count integer := 0;
  v_settlement public.settlements;
  v_order_ids uuid[];
BEGIN
  IF (SELECT public.auth_role()) <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede generar liquidaciones';
  END IF;

  IF p_period_end < p_period_start THEN
    RAISE EXCEPTION 'El rango de fechas es inválido';
  END IF;

  SELECT
    array_agg(o.id),
    COUNT(*)::integer,
    COALESCE(SUM(o.subtotal_cents), 0),
    COALESCE(SUM(o.commission_cents), 0),
    COALESCE(SUM(o.shipping_fee_cents), 0),
    COALESCE(SUM(o.net_to_store_cents), 0)
  INTO v_order_ids, v_count, v_gross, v_commission, v_shipping, v_net
  FROM (
    SELECT id, subtotal_cents, commission_cents, shipping_fee_cents, net_to_store_cents
    FROM public.orders
    WHERE store_id = p_store_id
      AND status = 'ENTREGADO'
      AND settlement_id IS NULL
      AND (created_at AT TIME ZONE 'UTC')::date BETWEEN p_period_start AND p_period_end
    ORDER BY id ASC
    FOR UPDATE
  ) o;

  IF COALESCE(v_count, 0) = 0 THEN
    RAISE EXCEPTION 'No hay pedidos ENTREGADOS sin liquidar para esa tienda en el rango seleccionado.';
  END IF;

  INSERT INTO public.settlements (
    store_id, period_start, period_end,
    gross_cents, commission_cents, shipping_cents, net_paid_cents, status
  ) VALUES (
    p_store_id, p_period_start, p_period_end,
    v_gross, v_commission, v_shipping, v_net, 'PENDIENTE'
  )
  RETURNING * INTO v_settlement;

  UPDATE public.orders
  SET settlement_id = v_settlement.id
  WHERE id = ANY(v_order_ids);

  RETURN v_settlement;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_store_settlement(uuid, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_store_settlement(uuid, date, date) TO authenticated;

-- ==========================================
-- RPC PARA ACTIVAR/DESACTIVAR TIENDA + CASCADA EN PRENDAS
-- ==========================================
CREATE OR REPLACE FUNCTION public.set_store_active_cascade(p_store_id uuid, p_is_active boolean)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_affected integer := 0;
BEGIN
  IF (SELECT public.auth_role()) <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede cambiar el estado de una tienda';
  END IF;

  UPDATE public.stores
  SET is_active = p_is_active
  WHERE id = p_store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tienda no encontrada';
  END IF;

  -- Al inactivar una tienda, desactiva automáticamente todas sus prendas;
  -- al reactivarla, reactiva solo prendas con stock > 0.
  IF NOT p_is_active THEN
    UPDATE public.mt_products
    SET is_active = false
    WHERE store_id = p_store_id AND is_active = true;
    GET DIAGNOSTICS v_affected = ROW_COUNT;
  ELSE
    UPDATE public.mt_products
    SET is_active = true
    WHERE store_id = p_store_id
      AND (COALESCE(stock_type, 'EN_SITIO') = 'BAJO_PEDIDO' OR stock > 0)
      AND is_active = false;
    GET DIAGNOSTICS v_affected = ROW_COUNT;
  END IF;

  RETURN v_affected;
END;
$$;

REVOKE ALL ON FUNCTION public.set_store_active_cascade(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_store_active_cascade(uuid, boolean) TO authenticated;

-- ==========================================
-- RPC PARA CAMBIAR RESPONSABLE LOGÍSTICO (SUPER_ADMIN)
-- ==========================================
CREATE OR REPLACE FUNCTION public.update_order_logistics_mode_admin(p_order_id uuid, p_logistics_mode text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT public.auth_role()) <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede cambiar la modalidad logística';
  END IF;

  IF p_logistics_mode NOT IN ('LOGISTICA_PROPIA', 'LOGISTICA_TIENDA') THEN
    RAISE EXCEPTION 'Modalidad logística inválida: %', p_logistics_mode;
  END IF;

  UPDATE public.orders
  SET logistics_mode = p_logistics_mode
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;

  UPDATE public.shipments
  SET carrier = p_logistics_mode
  WHERE order_id = p_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_logistics_mode_admin(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_order_logistics_mode_admin(uuid, text) TO authenticated;

-- ==========================================
-- RPC PARA QUE LA TIENDA GESTIONE SUS VENTAS CON LOGÍSTICA PARTICULAR
-- ==========================================
CREATE OR REPLACE FUNCTION public.store_manage_own_order_logistics(p_order_id uuid, p_next_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order record;
  v_item record;
  v_stock integer;
  v_stock_type text;
BEGIN
  IF (SELECT public.auth_role()) <> 'store_admin' THEN
    RAISE EXCEPTION 'Solo el administrador de la tienda puede usar esta acción';
  END IF;

  IF p_next_status NOT IN ('CONFIRMADO', 'EN_RUTA', 'ENTREGADO', 'CANCELADO') THEN
    RAISE EXCEPTION 'Estado no permitido para logística particular: %', p_next_status;
  END IF;

  SELECT id, store_id, status, logistics_mode
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.store_id <> (SELECT public.auth_store_id()) THEN
    RAISE EXCEPTION 'Pedido no encontrado para tu tienda';
  END IF;

  IF v_order.logistics_mode <> 'LOGISTICA_TIENDA' THEN
    RAISE EXCEPTION 'Este pedido usa logística de la plataforma y solo puede gestionarlo SuperAdmin';
  END IF;

  IF v_order.status = 'ENTREGADO' AND p_next_status = 'CANCELADO' THEN
    RAISE EXCEPTION 'No se puede cancelar un pedido ya ENTREGADO';
  END IF;

  -- Confirmar venta particular: descuenta stock atómicamente
  IF v_order.status = 'PENDIENTE' AND p_next_status = 'CONFIRMADO' THEN
    FOR v_item IN
      SELECT oi.product_id, SUM(oi.quantity)::integer AS total_qty
      FROM public.order_items oi
      WHERE oi.order_id = p_order_id
      GROUP BY oi.product_id
      ORDER BY oi.product_id ASC
    LOOP
      SELECT p.stock, p.stock_type INTO v_stock, v_stock_type FROM public.mt_products p WHERE p.id = v_item.product_id FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Producto % no encontrado', v_item.product_id;
      END IF;
      IF COALESCE(v_stock_type, 'EN_SITIO') = 'EN_SITIO' THEN
        IF v_stock < v_item.total_qty THEN
          RAISE EXCEPTION 'Stock insuficiente para producto %', v_item.product_id;
        END IF;
        UPDATE public.mt_products SET stock = stock - v_item.total_qty WHERE id = v_item.product_id;
      END IF;
    END LOOP;

    UPDATE public.orders SET status = 'CONFIRMADO' WHERE id = p_order_id;
    INSERT INTO public.shipments (order_id, carrier)
    VALUES (p_order_id, 'LOGISTICA_TIENDA')
    ON CONFLICT (order_id) DO UPDATE SET carrier = 'LOGISTICA_TIENDA';

    INSERT INTO public.store_sales (
      order_id, order_code, store_id, store_name, customer_name,
      items_snapshot, gross_cents, commission_cents, shipping_fee_cents,
      net_to_store_cents, logistics_mode, sale_status, confirmed_by_role
    )
    SELECT
      o.id, o.order_code, o.store_id, s.name, o.customer_name,
      COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'product_id', oi.product_id,
            'product_name', p.name,
            'quantity', oi.quantity,
            'unit_price_cents', oi.unit_price_cents,
            'attributes', oi.selected_attributes
          )
        )
        FROM public.order_items oi
        JOIN public.mt_products p ON p.id = oi.product_id
        WHERE oi.order_id = o.id
      ), '[]'::jsonb),
      o.subtotal_cents, o.commission_cents, o.shipping_fee_cents,
      o.net_to_store_cents, 'LOGISTICA_TIENDA', 'CONFIRMADA', 'store_admin'
    FROM public.orders o
    JOIN public.stores s ON s.id = o.store_id
    WHERE o.id = p_order_id
    ON CONFLICT (order_id) DO UPDATE SET sale_status = 'CONFIRMADA';
    RETURN;
  END IF;

  IF v_order.status = 'PENDIENTE' AND p_next_status <> 'CANCELADO' THEN
    RAISE EXCEPTION 'Primero debes confirmar la venta antes de despacharla';
  END IF;

  -- Cancelar tras haber descontado stock: reponer atómicamente
  IF p_next_status = 'CANCELADO' AND v_order.status IN ('CONFIRMADO', 'RECOGIDO_EN_TIENDA', 'EN_RUTA') THEN
    FOR v_item IN
      SELECT oi.product_id, SUM(oi.quantity)::integer AS total_qty
      FROM public.order_items oi
      WHERE oi.order_id = p_order_id
      GROUP BY oi.product_id
      ORDER BY oi.product_id ASC
    LOOP
      PERFORM 1 FROM public.mt_products p WHERE p.id = v_item.product_id FOR UPDATE;
      UPDATE public.mt_products
      SET stock = stock + v_item.total_qty
      WHERE id = v_item.product_id
        AND COALESCE(stock_type, 'EN_SITIO') = 'EN_SITIO';
    END LOOP;
  END IF;

  UPDATE public.orders SET status = p_next_status WHERE id = p_order_id;

  IF p_next_status = 'ENTREGADO' THEN
    INSERT INTO public.shipments (order_id, carrier, delivered_at)
    VALUES (p_order_id, 'LOGISTICA_TIENDA', now())
    ON CONFLICT (order_id) DO UPDATE
      SET carrier = 'LOGISTICA_TIENDA',
          delivered_at = COALESCE(public.shipments.delivered_at, EXCLUDED.delivered_at);
    UPDATE public.store_sales SET sale_status = 'ENTREGADA' WHERE order_id = p_order_id;
  ELSIF p_next_status = 'CANCELADO' THEN
    UPDATE public.store_sales SET sale_status = 'ANULADA' WHERE order_id = p_order_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.store_manage_own_order_logistics(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.store_manage_own_order_logistics(uuid, text) TO authenticated;

-- ==========================================
-- RPC PARA QUE CADA TIENDA PERSONALICE SOLO SU ETIQUETA VISIBLE (BADGE_LABEL)
-- ==========================================
CREATE OR REPLACE FUNCTION public.store_update_own_badge_label(p_badge_label text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean text := NULLIF(left(btrim(COALESCE(p_badge_label, '')), 32), '');
BEGIN
  IF (SELECT public.auth_role()) <> 'store_admin' THEN
    RAISE EXCEPTION 'Solo el administrador de la tienda puede actualizar su etiqueta';
  END IF;

  UPDATE public.stores
  SET badge_label = v_clean
  WHERE id = (SELECT public.auth_store_id());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tienda no encontrada';
  END IF;

  RETURN v_clean;
END;
$$;

REVOKE ALL ON FUNCTION public.store_update_own_badge_label(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.store_update_own_badge_label(text) TO authenticated;

-- ==========================================
-- RPC TRANSACCIONAL: CREAR TIENDA + USUARIO ADMIN EN SUPABASE AUTH (SOLO SUPER_ADMIN)
-- ==========================================
CREATE OR REPLACE FUNCTION public.super_admin_create_store_with_user(
  p_slug text,
  p_name text,
  p_badge_label text,
  p_description text,
  p_style_tag text,
  p_accent_preset text,
  p_commission_bps integer,
  p_shipping_fee_cents bigint,
  p_settlement_cycle text,
  p_logistics_mode text,
  p_logo_url text,
  p_banner_url text,
  p_is_active boolean,
  p_admin_email text,
  p_admin_password text
)
RETURNS TABLE (store_id uuid, user_id uuid, admin_email text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_store_id uuid;
  v_user_id uuid := gen_random_uuid();
  v_existing_user_id uuid;
  v_existing_role text;
  v_email text := lower(btrim(COALESCE(p_admin_email, '')));
  v_pass text := COALESCE(p_admin_password, '');
  v_instance_id uuid;
BEGIN
  IF (SELECT public.auth_role()) <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede crear tiendas y usuarios de tienda';
  END IF;

  IF v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Correo electrónico inválido para el administrador de la tienda';
  END IF;

  IF length(v_pass) < 8 THEN
    RAISE EXCEPTION 'La contraseña de la tienda debe tener al menos 8 caracteres';
  END IF;

  IF EXISTS (SELECT 1 FROM public.stores s WHERE lower(s.slug) = lower(p_slug)) THEN
    RAISE EXCEPTION 'Ya existe una tienda registrada con el identificador "%". Usa otro nombre comercial.', p_slug;
  END IF;

  SELECT u.id, COALESCE(u.raw_app_meta_data ->> 'role', '')
  INTO v_existing_user_id, v_existing_role
  FROM auth.users u
  WHERE lower(u.email) = v_email
  LIMIT 1;

  IF v_existing_user_id IS NOT NULL THEN
    IF v_existing_role = 'super_admin'
       OR EXISTS (SELECT 1 FROM public.store_users su WHERE su.user_id = v_existing_user_id) THEN
      RAISE EXCEPTION 'Ya existe un usuario activo registrado con el correo %', v_email;
    END IF;
    -- Usuario huérfano de una tienda eliminada previamente: limpiar para reutilizar el correo sin sesiones viejas
    DELETE FROM auth.users WHERE id = v_existing_user_id;
  END IF;

  INSERT INTO public.stores (
    slug, name, badge_label, description, style_tag, accent_preset,
    commission_bps, shipping_fee_cents, settlement_cycle, logistics_mode,
    logo_url, banner_url, is_active
  ) VALUES (
    p_slug,
    btrim(p_name),
    NULLIF(btrim(COALESCE(p_badge_label, '')), ''),
    NULLIF(btrim(COALESCE(p_description, '')), ''),
    p_style_tag,
    p_accent_preset,
    p_commission_bps,
    p_shipping_fee_cents,
    p_settlement_cycle,
    COALESCE(p_logistics_mode, 'LOGISTICA_PROPIA'),
    NULLIF(btrim(COALESCE(p_logo_url, '')), ''),
    NULLIF(btrim(COALESCE(p_banner_url, '')), ''),
    COALESCE(p_is_active, true)
  )
  RETURNING id INTO v_store_id;

  SELECT COALESCE(
    (SELECT u.instance_id FROM auth.users u LIMIT 1),
    '00000000-0000-0000-0000-000000000000'::uuid
  ) INTO v_instance_id;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token,
    email_change_confirm_status, is_sso_user, is_anonymous
  ) VALUES (
    v_instance_id,
    v_user_id,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(v_pass, extensions.gen_salt('bf')),
    now(),
    jsonb_build_object(
      'provider', 'email',
      'providers', jsonb_build_array('email'),
      'role', 'store_admin',
      'store_id', v_store_id::text
    ),
    jsonb_build_object('store_name', btrim(p_name)),
    now(),
    now(),
    '', '', '', '',
    '', '', '', '',
    0, false, false
  );

  INSERT INTO auth.identities (
    id, user_id, provider_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(),
    v_user_id,
    v_user_id::text,
    jsonb_build_object(
      'sub', v_user_id::text,
      'email', v_email,
      'email_verified', true,
      'phone_verified', false
    ),
    'email',
    now(),
    now(),
    now()
  );

  INSERT INTO public.store_users (user_id, store_id, role)
  VALUES (v_user_id, v_store_id, 'store_admin');

  RETURN QUERY SELECT v_store_id, v_user_id, v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.super_admin_create_store_with_user(text, text, text, text, text, text, integer, bigint, text, text, text, text, boolean, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.super_admin_create_store_with_user(text, text, text, text, text, text, integer, bigint, text, text, text, text, boolean, text, text) TO authenticated;

-- ==========================================
-- RPC TRANSACCIONAL: ELIMINAR TIENDA Y SUS USUARIOS STORE_ADMIN (SOLO SUPER_ADMIN)
-- ==========================================
CREATE OR REPLACE FUNCTION public.super_admin_delete_store(
  p_store_id uuid,
  p_force boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_ids uuid[];
  v_has_orders boolean;
BEGIN
  IF (SELECT public.auth_role()) <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede eliminar tiendas';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.orders WHERE store_id = p_store_id)
  INTO v_has_orders;

  IF v_has_orders AND NOT COALESCE(p_force, false) THEN
    RAISE EXCEPTION 'La tienda tiene pedidos registrados. Usa eliminación forzada si es una tienda de prueba.';
  END IF;

  -- Recolectar únicamente usuarios store_admin/store_staff vinculados a esta tienda (nunca super_admin)
  SELECT array_agg(su.user_id)
  INTO v_user_ids
  FROM public.store_users su
  WHERE su.store_id = p_store_id;

  IF COALESCE(p_force, false) THEN
    DELETE FROM public.store_sales WHERE store_id = p_store_id;
    DELETE FROM public.orders WHERE store_id = p_store_id;
    DELETE FROM public.settlements WHERE store_id = p_store_id;
  END IF;

  DELETE FROM public.stores WHERE id = p_store_id;

  IF v_user_ids IS NOT NULL AND array_length(v_user_ids, 1) > 0 THEN
    DELETE FROM auth.users
    WHERE id = ANY(v_user_ids)
      AND COALESCE(raw_app_meta_data ->> 'role', '') <> 'super_admin';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.super_admin_delete_store(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.super_admin_delete_store(uuid, boolean) TO authenticated;
