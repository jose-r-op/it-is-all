import { Injectable, signal } from '@angular/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';
import { DEMO_PRODUCTS } from '../data/demo-products';
import { DEFAULT_SIZE, OrderCheckoutForm, Product, ProductRow, mapProductRow } from '../models/product.model';
import {
  MultiProductRow,
  ProductMediaItem,
  StoreProfile,
  StoreRow,
  formatCategoryLabel,
  mapStoreRow,
  stableNumericIdFromUuid
} from '../models/store.model';

const PRODUCT_COLUMNS = 'id, name, description, price, category, sizes, image_url, available, featured, created_at';
const STORE_COLUMNS =
  'id, slug, name, badge_label, description, style_tag, accent_preset, logo_url, banner_url, commission_bps, shipping_fee_cents, settlement_cycle, logistics_mode, is_active, created_at';
const MT_PRODUCT_COLUMNS =
  'id, store_id, category, name, description, price_cents, stock, stock_type, delivery_time, attributes, is_active, featured, created_at';
const MEDIA_COLUMNS = 'id, product_id, media_type, thumb_url, detail_url, duration_ms, sort_order';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CreatedStoreOrder {
  storeId: string;
  storeName: string;
  orderId: string;
  orderCode: string;
  subtotalCop: number;
  shippingFeeCop: number;
  totalCop: number;
}

export function isSupabaseConfigured(
  url: string = environment.supabaseUrl,
  key: string = environment.supabaseAnonKey
): boolean {
  return /^https:\/\/.+/.test(url) && !!key && !key.startsWith('TU_');
}

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly products = signal<Product[]>([]);
  readonly activeStore = signal<StoreProfile | null>(null);
  readonly storesList = signal<StoreProfile[]>([]);
  readonly isLoading = signal(true);
  readonly error = signal<string | null>(null);
  readonly usingDemoData = signal(!isSupabaseConfigured());

  demoDelayMs = 400;

  private clientPromise: Promise<SupabaseClient> | null = null;
  private loadSeq = 0;
  private readonly authLockQueues = new Map<string, Promise<unknown>>();

  /** Carga perezosa del SDK para no inflar el bundle inicial. */
  async getClient(): Promise<SupabaseClient> {
    if (!this.clientPromise) {
      const cleanUrl = environment.supabaseUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
      const lock = async <R>(name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> => {
        const prev = this.authLockQueues.get(name) ?? Promise.resolve();
        let release!: () => void;
        const next = new Promise<void>((r) => (release = r));
        this.authLockQueues.set(name, prev.then(() => next));
        await prev;
        try {
          return await fn();
        } finally {
          release();
        }
      };
      this.clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
        createClient(cleanUrl, environment.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true, lock }
        })
      );
    }
    return this.clientPromise;
  }

  /** Verifica el usuario contra Supabase Auth (`getUser()`) y lee `app_metadata`. */
  async getSessionRole(): Promise<{ role: string | null; storeId: string | null }> {
    if (!isSupabaseConfigured()) return { role: null, storeId: null };
    const client = await this.getClient();
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) {
      return { role: null, storeId: null };
    }
    const appMeta = data.user.app_metadata as { role?: string; store_id?: string } | undefined;
    return {
      role: appMeta?.role ?? null,
      storeId: appMeta?.store_id ?? null
    };
  }

  async signIn(email: string, password: string): Promise<{ role: string | null; error: string | null }> {
    if (!isSupabaseConfigured()) {
      return { role: null, error: 'Supabase no está configurado en este entorno.' };
    }
    const client = await this.getClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) return { role: null, error: error.message };
    const role = (data.user?.app_metadata as { role?: string } | undefined)?.role ?? null;
    return { role, error: null };
  }

  async signOut(): Promise<void> {
    if (!isSupabaseConfigured()) return;
    const client = await this.getClient();
    await client.auth.signOut();
  }

  /** Registra pedidos multi-tienda en estado PENDIENTE de forma atómica (`create_pending_orders_batch`). */
  async createPendingOrders(
    form: OrderCheckoutForm,
    items: Array<{ product: Product; selectedSize: string; quantity: number }>,
    orderCode: string
  ): Promise<CreatedStoreOrder[]> {
    const mtItems = items.filter((i) => !!i.product.uuid && !!i.product.storeId);
    if (!mtItems.length) return [];
    if (!isSupabaseConfigured()) {
      throw new Error('Supabase no está configurado para registrar pedidos.');
    }

    const client = await this.getClient();
    const payloadItems = mtItems.map((i) => ({
      store_id: i.product.storeId,
      product_id: i.product.uuid,
      quantity: i.quantity,
      selected_attributes: { size: i.selectedSize }
    }));

    const { data, error } = await client.rpc('create_pending_orders_batch', {
      p_order_code_base: orderCode,
      p_customer_name: form.customerName.trim(),
      p_customer_phone: form.contactPhone.trim(),
      p_shipping_address: form.address.trim(),
      p_city: (form.city ?? '').trim(),
      p_items: payloadItems
    });

    if (error) throw error;

    const rows = (data ?? []) as Array<{
      store_id: string;
      store_name: string;
      order_id: string;
      order_code: string;
      subtotal_cents: number;
      shipping_fee_cents: number;
      total_cents: number;
    }>;

    return rows.map((r) => ({
      storeId: r.store_id,
      storeName: r.store_name,
      orderId: r.order_id,
      orderCode: r.order_code,
      subtotalCop: Math.round(Number(r.subtotal_cents) / 100),
      shippingFeeCop: Math.round(Number(r.shipping_fee_cents) / 100),
      totalCop: Math.round(Number(r.total_cents) / 100)
    }));
  }

  /** Descarga el catálogo global o el de una tienda específica (`/t/:storeSlug`) desde Supabase. */
  async loadProducts(storeSlug?: string): Promise<void> {
    const seq = ++this.loadSeq;
    const configured = isSupabaseConfigured();
    this.usingDemoData.set(!configured);
    this.isLoading.set(true);
    this.error.set(null);

    try {
      if (!configured) {
        await this.delay(this.demoDelayMs);
        if (seq !== this.loadSeq) return;
        this.activeStore.set(null);
        this.storesList.set([]);
        this.products.set(storeSlug ? [] : DEMO_PRODUCTS.filter((p) => p.available));
        if (storeSlug) this.error.set('Conecta Supabase para visualizar tiendas.');
        return;
      }

      const client = await this.getClient();

      if (storeSlug) {
        const { data: storeData, error: storeErr } = await this.withTimeout(
          Promise.resolve(
            client.from('stores').select(STORE_COLUMNS).eq('slug', storeSlug).eq('is_active', true).maybeSingle()
          ),
          6000
        );

        if (storeErr) throw storeErr;

        if (!storeData) {
          if (seq === this.loadSeq) {
            this.activeStore.set(null);
            this.products.set([]);
            this.error.set(`No encontramos una tienda activa con el enlace "/t/${storeSlug}".`);
          }
          return;
        }

        const store = mapStoreRow(storeData as StoreRow);
        if (seq === this.loadSeq) this.activeStore.set(store);

        const mtProducts = await this.withTimeout(this.fetchMultiProducts(client, store.id, store), 6000);
        if (seq === this.loadSeq) this.products.set(mtProducts);
        return;
      }

      // Marketplace global ('/'): solo tiendas reales de Supabase + catálogo base
      this.activeStore.set(null);
      const [{ data, error }, storesRes] = await this.withTimeout(
        Promise.all([
          client
            .from('products')
            .select(PRODUCT_COLUMNS)
            .eq('available', true)
            .order('featured', { ascending: false })
            .order('created_at', { ascending: false }),
          client.from('stores').select(STORE_COLUMNS).eq('is_active', true).order('created_at', { ascending: false })
        ]),
        6000
      );

      if (error) throw error;
      const baseList = ((data ?? []) as ProductRow[]).map(mapProductRow);

      const stores = storesRes.error ? [] : ((storesRes.data ?? []) as StoreRow[]).map(mapStoreRow);
      if (seq === this.loadSeq) {
        this.storesList.set(stores);
      }

      const storeById = new Map(stores.map((s) => [s.id, s]));
      const mtList = await this.withTimeout(
        this.fetchMultiProducts(client, undefined, undefined, storeById),
        6000
      );

      if (seq === this.loadSeq) this.products.set([...mtList, ...baseList]);
    } catch (err) {
      console.error('[SupabaseService] Error cargando productos', err);
      if (seq === this.loadSeq) {
        this.error.set('No pudimos cargar el catálogo. Revisa tu conexión e intenta de nuevo.');
      }
    } finally {
      if (seq === this.loadSeq) this.isLoading.set(false);
    }
  }

  /** Busca un producto individual por UUID (`mt_products`) o ID numérico (`products`) para `/p/:productId`. */
  async fetchProductById(productId: string): Promise<Product | null> {
    const cleanId = productId.trim();
    if (!cleanId) return null;

    if (!isSupabaseConfigured()) {
      const numId = Number(cleanId);
      return Number.isInteger(numId) ? DEMO_PRODUCTS.find((p) => p.id === numId && p.available) ?? null : null;
    }

    try {
      const client = await this.getClient();

      if (UUID_REGEX.test(cleanId)) {
        const { data: rowData, error } = await this.withTimeout(
          Promise.resolve(
            client
              .from('mt_products')
              .select(MT_PRODUCT_COLUMNS)
              .eq('id', cleanId)
              .eq('is_active', true)
              .or('stock_type.eq.BAJO_PEDIDO,stock.gt.0')
              .maybeSingle()
          ),
          6000
        );
        if (error || !rowData) return null;
        const row = rowData as MultiProductRow;

        const [{ data: storeRow }, { data: mediaRows }] = await Promise.all([
          client.from('stores').select(STORE_COLUMNS).eq('id', row.store_id).eq('is_active', true).maybeSingle(),
          client.from('product_media').select(MEDIA_COLUMNS).eq('product_id', row.id).order('sort_order', { ascending: true })
        ]);
        if (!storeRow) return null;
        const store = mapStoreRow(storeRow as StoreRow);
        const media = this.mapMediaRows(mediaRows ?? []);
        return this.mapMultiProductRow(row, media, store);
      }

      const numId = Number(cleanId);
      if (!Number.isInteger(numId) || numId <= 0) return null;
      const { data, error } = await this.withTimeout(
        Promise.resolve(
          client.from('products').select(PRODUCT_COLUMNS).eq('id', numId).eq('available', true).maybeSingle()
        ),
        6000
      );
      if (error || !data) return null;
      return mapProductRow(data as ProductRow);
    } catch {
      return null;
    }
  }

  private async fetchMultiProducts(
    client: SupabaseClient,
    storeId?: string,
    singleStore?: StoreProfile,
    storeMap?: Map<string, StoreProfile>
  ): Promise<Product[]> {
    let query = client
      .from('mt_products')
      .select(MT_PRODUCT_COLUMNS)
      .eq('is_active', true)
      .or('stock_type.eq.BAJO_PEDIDO,stock.gt.0')
      .order('featured', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(61);

    if (storeId) query = query.eq('store_id', storeId);

    const { data, error } = await query;
    if (error || !data?.length) return [];

    const rows = data as MultiProductRow[];
    const productIds = rows.map((r) => r.id);

    const { data: mediaData } = await client
      .from('product_media')
      .select(MEDIA_COLUMNS)
      .in('product_id', productIds)
      .order('sort_order', { ascending: true });

    const mediaByProduct = new Map<string, ProductMediaItem[]>();
    for (const item of this.mapMediaRows(mediaData ?? [])) {
      const list = mediaByProduct.get(item.productId) ?? [];
      list.push(item);
      mediaByProduct.set(item.productId, list);
    }

    return rows
      .filter((r) => !!(singleStore ?? storeMap?.get(r.store_id)))
      .map((r) => {
        const media = mediaByProduct.get(r.id) ?? [];
        const store = singleStore ?? storeMap?.get(r.store_id);
        return this.mapMultiProductRow(r, media, store);
      });
  }

  private mapMediaRows(rows: unknown[]): ProductMediaItem[] {
    return (
      rows as Array<{
        id: string;
        product_id: string;
        media_type: 'image' | 'video';
        thumb_url: string | null;
        detail_url: string;
        duration_ms: number | null;
        sort_order: number;
      }>
    ).map((m) => ({
      id: m.id,
      productId: m.product_id,
      mediaType: m.media_type,
      thumbUrl: m.thumb_url,
      detailUrl: m.detail_url,
      durationMs: m.duration_ms,
      sortOrder: m.sort_order
    }));
  }

  private mapMultiProductRow(r: MultiProductRow, media: ProductMediaItem[], store?: StoreProfile): Product {
    const firstImage = media.find((m) => m.mediaType === 'image');
    const attrs = r.attributes ?? {};
    const rawSizes = Array.isArray(attrs['sizes']) ? attrs['sizes'].map(String) : [];
    const stockType = r.stock_type === 'BAJO_PEDIDO' ? 'BAJO_PEDIDO' : 'EN_SITIO';

    return {
      id: stableNumericIdFromUuid(r.id),
      uuid: r.id,
      storeId: r.store_id,
      storeSlug: store?.slug,
      storeName: store?.name,
      storeBadgeLabel: store?.badgeLabel ?? store?.name,
      storeAccentPreset: store?.accentPreset,
      storeShippingFeeCents: store?.shippingFeeCents,
      name: r.name,
      description: r.description,
      price: Math.round(r.price_cents / 100),
      category: formatCategoryLabel(r.category),
      sizes: rawSizes.length ? rawSizes : [DEFAULT_SIZE],
      imageUrl: firstImage?.thumbUrl || firstImage?.detailUrl || '/assets/products/product-1.jpeg',
      available: r.is_active && (stockType === 'BAJO_PEDIDO' || r.stock > 0),
      featured: r.featured,
      badge: store ? store.styleTag : undefined,
      tagline: r.delivery_time || this.buildAttributesTagline(attrs),
      stock: r.stock,
      stockType,
      deliveryTime: r.delivery_time ?? undefined,
      attributes: attrs,
      media,
      createdAt: r.created_at
    };
  }

  private buildAttributesTagline(attrs: Record<string, unknown>): string | undefined {
    const parts: string[] = [];
    if (attrs['volume_ml']) parts.push(`${attrs['volume_ml']}ml`);
    if (attrs['concentration']) parts.push(String(attrs['concentration']));
    if (attrs['material']) parts.push(String(attrs['material']));
    if (attrs['diameter_mm']) parts.push(`${attrs['diameter_mm']}mm`);
    if (attrs['fit']) parts.push(String(attrs['fit']));
    return parts.length ? parts.join(' / ') : undefined;
  }

  /**
   * Devuelve las versiones actuales y DISPONIBLES de los productos indicados.
   * Un id ausente en la respuesta significa que ya no está disponible.
   * Devuelve `null` si no se pudo verificar (error de red), para no vaciar el carrito por error.
   */
  async fetchAvailableByIds(ids: number[], uuids: string[] = []): Promise<Product[] | null> {
    const unique = Array.from(new Set(ids));
    const uniqueUuids = Array.from(new Set(uuids.filter(Boolean)));
    if (!unique.length && !uniqueUuids.length) return [];

    try {
      if (!isSupabaseConfigured()) {
        await this.delay(Math.min(this.demoDelayMs, 400));
        return DEMO_PRODUCTS.filter((p) => p.available && unique.includes(p.id));
      }

      const client = await this.getClient();
      const results: Product[] = [];

      if (unique.length) {
        const { data, error } = await client
          .from('products')
          .select(PRODUCT_COLUMNS)
          .in('id', unique)
          .eq('available', true);
        if (error) throw error;
        results.push(...((data ?? []) as ProductRow[]).map(mapProductRow));
      }

      const remoteUuids = uniqueUuids.filter((u) => UUID_REGEX.test(u));
      if (remoteUuids.length) {
        const { data: mtData, error: mtErr } = await client
          .from('mt_products')
          .select(MT_PRODUCT_COLUMNS)
          .in('id', remoteUuids)
          .eq('is_active', true)
          .or('stock_type.eq.BAJO_PEDIDO,stock.gt.0');

        if (!mtErr && mtData?.length) {
          const rows = mtData as MultiProductRow[];
          const storeIds = Array.from(new Set(rows.map((r) => r.store_id)));
          const [{ data: storeRows }, { data: mediaRows }] = await Promise.all([
            client.from('stores').select(STORE_COLUMNS).in('id', storeIds).eq('is_active', true),
            client.from('product_media').select(MEDIA_COLUMNS).in('product_id', rows.map((r) => r.id)).order('sort_order', { ascending: true })
          ]);

          const storeMap = new Map(((storeRows ?? []) as StoreRow[]).map((s) => [s.id, mapStoreRow(s)]));
          const mediaByProduct = new Map<string, ProductMediaItem[]>();
          for (const item of this.mapMediaRows(mediaRows ?? [])) {
            const list = mediaByProduct.get(item.productId) ?? [];
            list.push(item);
            mediaByProduct.set(item.productId, list);
          }

          for (const r of rows) {
            const store = storeMap.get(r.store_id);
            if (!store) continue;
            results.push(this.mapMultiProductRow(r, mediaByProduct.get(r.id) ?? [], store));
          }
        }
      }

      return results;
    } catch (err) {
      console.error('[SupabaseService] Error verificando disponibilidad', err);
      return null;
    }
  }

  private delay(ms: number): Promise<void> {
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
  }

  private withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return Promise.race([
      promise,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Tiempo de espera agotado con Supabase')), ms))
    ]);
  }
}
