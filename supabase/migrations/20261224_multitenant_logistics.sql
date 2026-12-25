-- =====================================================================
-- IT IS ALL — Multi-Tenant Marketplace + Logística Propia
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helpers de claims JWT inmutables (app_metadata.role y app_metadata.store_id)
CREATE OR REPLACE FUNCTION public.auth_role()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'role', '');
$$;

CREATE OR REPLACE FUNCTION public.auth_store_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'store_id', '')::uuid;
$$;

-- 1. Tiendas (Multi-Tenant)
CREATE TABLE IF NOT EXISTS public.stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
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
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Usuarios de Tienda
CREATE TABLE IF NOT EXISTS public.store_users (
  user_id uuid PRIMARY KEY,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'store_admin' CHECK (role IN ('store_admin', 'store_staff')),
  created_at timestamptz NOT NULL DEFAULT now()
);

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
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  featured boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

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

-- 5. Pedidos centralizados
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
  net_to_store_cents bigint NOT NULL,
  status text NOT NULL DEFAULT 'PENDIENTE' CHECK (
    status IN ('PENDIENTE', 'CONFIRMADO', 'RECOGIDO_EN_TIENDA', 'EN_RUTA', 'ENTREGADO', 'CANCELADO')
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_orders_store_status
  ON public.orders (store_id, status, created_at DESC);

-- 6. Ítems de Pedido
CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.mt_products(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents > 0),
  selected_attributes jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- 7. Envíos / Logística
CREATE TABLE IF NOT EXISTS public.shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid UNIQUE NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  carrier text NOT NULL DEFAULT 'LOGISTICA_PROPIA',
  tracking_notes text,
  picked_up_at timestamptz,
  delivered_at timestamptz
);

-- 8. Liquidaciones
CREATE TABLE IF NOT EXISTS public.settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.stores(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  gross_cents bigint NOT NULL,
  commission_cents bigint NOT NULL,
  shipping_cents bigint NOT NULL,
  net_paid_cents bigint NOT NULL,
  status text NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'PAGADO')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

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

-- Lectura pública de catálogo activo
CREATE POLICY "public_read_active_stores" ON public.stores
  FOR SELECT TO anon, authenticated USING (is_active = true);

CREATE POLICY "public_read_active_mt_products" ON public.mt_products
  FOR SELECT TO anon, authenticated USING (is_active = true);

CREATE POLICY "public_read_product_media" ON public.product_media
  FOR SELECT TO anon, authenticated USING (true);

-- SuperAdmin: acceso total
CREATE POLICY "super_admin_all_stores" ON public.stores
  FOR ALL USING (public.auth_role() = 'super_admin');

CREATE POLICY "super_admin_all_mt_products" ON public.mt_products
  FOR ALL USING (public.auth_role() = 'super_admin');

CREATE POLICY "super_admin_all_orders" ON public.orders
  FOR ALL USING (public.auth_role() = 'super_admin');

CREATE POLICY "super_admin_all_shipments" ON public.shipments
  FOR ALL USING (public.auth_role() = 'super_admin');

CREATE POLICY "super_admin_all_settlements" ON public.settlements
  FOR ALL USING (public.auth_role() = 'super_admin');

-- Store Admin: aislado estrictamente por store_id
CREATE POLICY "store_admin_own_mt_products" ON public.mt_products
  FOR ALL
  USING (public.auth_role() = 'store_admin' AND store_id = public.auth_store_id())
  WITH CHECK (public.auth_role() = 'store_admin' AND store_id = public.auth_store_id());

CREATE POLICY "store_admin_own_media" ON public.product_media
  FOR ALL
  USING (public.auth_role() = 'store_admin' AND store_id = public.auth_store_id())
  WITH CHECK (public.auth_role() = 'store_admin' AND store_id = public.auth_store_id());

CREATE POLICY "store_admin_read_own_orders" ON public.orders
  FOR SELECT
  USING (public.auth_role() = 'store_admin' AND store_id = public.auth_store_id());

CREATE POLICY "store_admin_read_own_settlements" ON public.settlements
  FOR SELECT
  USING (public.auth_role() = 'store_admin' AND store_id = public.auth_store_id());

-- ==========================================
-- RPC ATÓMICO DE CONFIRMACIÓN (SIN DEADLOCKS)
-- ==========================================
CREATE OR REPLACE FUNCTION public.confirm_order_atomic(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_status text;
  v_item record;
BEGIN
  IF public.auth_role() <> 'super_admin' THEN
    RAISE EXCEPTION 'Solo super_admin puede confirmar pedidos';
  END IF;

  SELECT status INTO v_status FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;
  IF v_status <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'El pedido ya fue procesado (%)', v_status;
  END IF;

  FOR v_item IN
    SELECT oi.product_id, oi.quantity, p.stock
    FROM public.order_items oi
    JOIN public.mt_products p ON p.id = oi.product_id
    WHERE oi.order_id = p_order_id
    ORDER BY oi.product_id ASC
    FOR UPDATE OF p
  LOOP
    IF v_item.stock < v_item.quantity THEN
      RAISE EXCEPTION 'Stock insuficiente para producto %', v_item.product_id;
    END IF;

    UPDATE public.mt_products
    SET stock = stock - v_item.quantity
    WHERE id = v_item.product_id;
  END LOOP;

  UPDATE public.orders SET status = 'CONFIRMADO' WHERE id = p_order_id;
  INSERT INTO public.shipments (order_id) VALUES (p_order_id) ON CONFLICT (order_id) DO NOTHING;
END;
$$;

-- ==========================================
-- RPC PÚBLICO PARA REGISTRAR PEDIDO PENDIENTE (VALIDADO EN SERVIDOR)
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
AS $$
DECLARE
  v_store record;
  v_elem jsonb;
  v_product record;
  v_qty integer;
  v_subtotal bigint := 0;
  v_commission bigint := 0;
  v_net bigint := 0;
  v_order_id uuid;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El pedido no contiene productos';
  END IF;

  SELECT id, commission_bps, shipping_fee_cents, is_active
  INTO v_store
  FROM public.stores
  WHERE id = p_store_id;

  IF NOT FOUND OR NOT v_store.is_active THEN
    RAISE EXCEPTION 'Tienda no disponible';
  END IF;

  -- Validar stock y calcular subtotal desde precios reales del servidor
  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_elem ->> 'quantity')::integer, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Cantidad inválida';
    END IF;

    SELECT id, price_cents, stock, is_active
    INTO v_product
    FROM public.mt_products
    WHERE id = (v_elem ->> 'product_id')::uuid AND store_id = p_store_id;

    IF NOT FOUND OR NOT v_product.is_active THEN
      RAISE EXCEPTION 'Producto no disponible en esta tienda';
    END IF;
    IF v_product.stock < v_qty THEN
      RAISE EXCEPTION 'Stock insuficiente para producto %', v_product.id;
    END IF;

    v_subtotal := v_subtotal + (v_product.price_cents * v_qty);
  END LOOP;

  v_commission := (v_subtotal * v_store.commission_bps) / 10000;
  v_net := v_subtotal - v_commission - v_store.shipping_fee_cents;

  INSERT INTO public.orders (
    order_code, store_id, customer_name, customer_phone,
    shipping_address, city, subtotal_cents, commission_cents,
    shipping_fee_cents, net_to_store_cents, status
  ) VALUES (
    p_order_code, p_store_id, p_customer_name, p_customer_phone,
    p_shipping_address, COALESCE(NULLIF(trim(p_city), ''), 'Colombia'),
    v_subtotal, v_commission, v_store.shipping_fee_cents, v_net, 'PENDIENTE'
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
  JOIN public.mt_products p ON p.id = (elem ->> 'product_id')::uuid;

  RETURN QUERY SELECT v_order_id, p_order_code, (v_subtotal + v_store.shipping_fee_cents);
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_pending_order(uuid, text, text, text, text, text, jsonb) TO anon, authenticated;
