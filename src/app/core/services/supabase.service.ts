import { Injectable, inject, signal } from '@angular/core';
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
import { DevDemoService } from './dev-demo.service';

const PRODUCT_COLUMNS = 'id, name, description, price, category, sizes, image_url, available, featured, created_at';
const STORE_COLUMNS =
  'id, slug, name, style_tag, accent_preset, logo_url, banner_url, commission_bps, shipping_fee_cents, settlement_cycle, is_active, created_at';
const MT_PRODUCT_COLUMNS =
  'id, store_id, category, name, description, price_cents, stock, attributes, is_active, featured, created_at';
const MEDIA_COLUMNS = 'id, product_id, media_type, thumb_url, detail_url, duration_ms, sort_order';

export function isSupabaseConfigured(url: string = environment.supabaseUrl, key: string = environment.supabaseAnonKey): boolean {
  return /^https:\/\/.+/.test(url) && !!key && !key.startsWith('TU_');
}

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  private readonly demo = inject(DevDemoService);
  readonly products = signal<Product[]>([]);
  readonly activeStore = signal<StoreProfile | null>(null);
  readonly storesList = signal<StoreProfile[]>([]);
  readonly isLoading = signal(true);
  readonly error = signal<string | null>(null);
  readonly usingDemoData = signal(!isSupabaseConfigured());

  /** Retardo artificial del modo demo (ms) para poder ver los skeletons. */
  demoDelayMs = 600;

  private clientPromise: Promise<SupabaseClient> | null = null;
  private loadSeq = 0;

  /** Carga perezosa del SDK para no inflar el bundle inicial. */
  async getClient(): Promise<SupabaseClient> {
    if (!this.clientPromise) {
      const cleanUrl = environment.supabaseUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
      this.clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
        createClient(cleanUrl, environment.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true }
        })
      );
    }
    return this.clientPromise;
  }

  async getSessionRole(): Promise<{ role: string | null; storeId: string | null }> {
    if (this.usingDemoData()) return { role: null, storeId: null };
    const client = await this.getClient();
    const { data } = await client.auth.getSession();
    const appMeta = data.session?.user?.app_metadata as { role?: string; store_id?: string } | undefined;
    return {
      role: appMeta?.role ?? null,
      storeId: appMeta?.store_id ?? null
    };
  }

  async signIn(email: string, password: string): Promise<{ role: string | null; error: string | null }> {
    if (this.usingDemoData()) {
      return { role: null, error: 'Supabase no está configurado en este entorno.' };
    }
    const client = await this.getClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) return { role: null, error: error.message };
    const role = (data.user?.app_metadata as { role?: string } | undefined)?.role ?? null;
    return { role, error: null };
  }

  async signOut(): Promise<void> {
    if (this.usingDemoData()) return;
    const client = await this.getClient();
    await client.auth.signOut();
  }

  /** Registra pedidos multi-tienda en estado PENDIENTE validando precios/stock en servidor. */
  async createPendingOrders(
    form: OrderCheckoutForm,
    items: Array<{ product: Product; selectedSize: string; quantity: number }>,
    orderCode: string
  ): Promise<void> {
    if (this.usingDemoData()) return;
    const mtItems = items.filter((i) => !!i.product.uuid && !!i.product.storeId);
    if (!mtItems.length) return;

    const byStore = new Map<string, typeof mtItems>();
    for (const item of mtItems) {
      const sid = item.product.storeId!;
      const list = byStore.get(sid) ?? [];
      list.push(item);
      byStore.set(sid, list);
    }

    const client = await this.getClient();
    let idx = 0;
    for (const [storeId, storeItems] of byStore.entries()) {
      const suffix = byStore.size > 1 ? `-${++idx}` : '';
      const { error } = await client.rpc('create_pending_order', {
        p_store_id: storeId,
        p_order_code: `${orderCode}${suffix}`,
        p_customer_name: form.customerName.trim(),
        p_customer_phone: form.contactPhone.trim(),
        p_shipping_address: form.address.trim(),
        p_city: (form.city ?? '').trim(),
        p_items: storeItems.map((i) => ({
          product_id: i.product.uuid,
          quantity: i.quantity,
          selected_attributes: { size: i.selectedSize }
        }))
      });
      if (error) throw error;
    }
  }

  /** Descarga el catálogo global o el de una tienda específica (`/t/:storeSlug`). */
  async loadProducts(storeSlug?: string): Promise<void> {
    const seq = ++this.loadSeq;
    this.isLoading.set(true);
    this.error.set(null);

    try {
      if (this.usingDemoData()) {
        await this.delay(this.demoDelayMs);
        if (storeSlug && this.demo.enabled) {
          const demoStore = this.demo.stores().find((s) => s.slug === storeSlug) ?? null;
          this.activeStore.set(demoStore);
          if (seq === this.loadSeq) this.products.set(this.mapDemoStoreProducts(demoStore));
          return;
        }
        this.activeStore.set(null);
        if (this.demo.enabled) this.storesList.set(this.demo.stores());
        const list = DEMO_PRODUCTS.filter((p) => p.available);
        if (seq === this.loadSeq) this.products.set(list);
        return;
      }

      const client = await this.getClient();

      if (storeSlug) {
        const { data: storeData, error: storeErr } = await client
          .from('stores')
          .select(STORE_COLUMNS)
          .eq('slug', storeSlug)
          .eq('is_active', true)
          .maybeSingle();

        if (!storeErr && storeData) {
          const store = mapStoreRow(storeData as StoreRow);
          if (seq === this.loadSeq) this.activeStore.set(store);

          const mtProducts = await this.fetchMultiProducts(client, store.id, store);
          if (seq === this.loadSeq) this.products.set(mtProducts);
          return;
        }

        // Fallback demo local en ng serve cuando la migración aún no existe en Supabase
        if (this.demo.enabled) {
          const demoStore = this.demo.stores().find((s) => s.slug === storeSlug) ?? null;
          if (demoStore) {
            if (seq === this.loadSeq) {
              this.activeStore.set(demoStore);
              this.products.set(this.mapDemoStoreProducts(demoStore));
            }
            return;
          }
        }

        if (storeErr) throw storeErr;
        if (seq === this.loadSeq) {
          this.activeStore.set(null);
          this.products.set([]);
          this.error.set(`No encontramos una tienda activa con el enlace "/t/${storeSlug}".`);
        }
        return;
      }

      // Marketplace global ('/'): mantiene catálogo base + tiendas activas disponibles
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
        this.storesList.set(stores.length || !this.demo.enabled ? stores : this.demo.stores());
      }

      const storeById = new Map(stores.map((s) => [s.id, s]));
      const mtList = await this.fetchMultiProducts(client, undefined, undefined, storeById);

      if (seq === this.loadSeq) this.products.set([...mtList, ...baseList]);
    } catch (err) {
      console.error('[SupabaseService] Error cargando productos', err);
      if (seq === this.loadSeq) {
        if (this.demo.enabled) {
          this.usingDemoData.set(true);
          if (storeSlug) {
            const demoStore = this.demo.stores().find((s) => s.slug === storeSlug) ?? null;
            this.activeStore.set(demoStore);
            this.products.set(this.mapDemoStoreProducts(demoStore));
          } else {
            this.activeStore.set(null);
            this.storesList.set(this.demo.stores());
            this.products.set(DEMO_PRODUCTS.filter((p) => p.available));
          }
          this.error.set(null);
        } else {
          this.error.set('No pudimos cargar el catálogo. Revisa tu conexión e intenta de nuevo.');
        }
      }
    } finally {
      if (seq === this.loadSeq) this.isLoading.set(false);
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
      .gt('stock', 0)
      .order('featured', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(61);

    if (storeId) query = query.eq('store_id', storeId);

    const { data, error } = await query;
    // Si la migración multi-tenant aún no se ejecuta en la DB, no rompe el storefront base
    if (error || !data?.length) return [];

    const rows = data as MultiProductRow[];
    const productIds = rows.map((r) => r.id);

    const { data: mediaData } = await client
      .from('product_media')
      .select(MEDIA_COLUMNS)
      .in('product_id', productIds)
      .order('sort_order', { ascending: true });

    const mediaByProduct = new Map<string, ProductMediaItem[]>();
    for (const m of (mediaData ?? []) as Array<{
      id: string;
      product_id: string;
      media_type: 'image' | 'video';
      thumb_url: string | null;
      detail_url: string;
      duration_ms: number | null;
      sort_order: number;
    }>) {
      const list = mediaByProduct.get(m.product_id) ?? [];
      list.push({
        id: m.id,
        productId: m.product_id,
        mediaType: m.media_type,
        thumbUrl: m.thumb_url,
        detailUrl: m.detail_url,
        durationMs: m.duration_ms,
        sortOrder: m.sort_order
      });
      mediaByProduct.set(m.product_id, list);
    }

    return rows.map((r) => {
      const media = mediaByProduct.get(r.id) ?? [];
      const firstImage = media.find((m) => m.mediaType === 'image');
      const attrs = r.attributes ?? {};
      const rawSizes = Array.isArray(attrs['sizes']) ? attrs['sizes'].map(String) : [];
      const store = singleStore ?? storeMap?.get(r.store_id);

      return {
        id: stableNumericIdFromUuid(r.id),
        uuid: r.id,
        storeId: r.store_id,
        storeSlug: store?.slug,
        storeName: store?.name,
        name: r.name,
        description: r.description,
        price: Math.round(r.price_cents / 100),
        category: formatCategoryLabel(r.category),
        sizes: rawSizes.length ? rawSizes : [DEFAULT_SIZE],
        imageUrl: firstImage?.thumbUrl || firstImage?.detailUrl || '/assets/products/product-1.jpeg',
        available: r.is_active && r.stock > 0,
        featured: r.featured,
        badge: store ? store.styleTag : undefined,
        tagline: this.buildAttributesTagline(attrs),
        stock: r.stock,
        attributes: attrs,
        media,
        createdAt: r.created_at
      };
    });
  }

  private mapDemoStoreProducts(store: StoreProfile | null): Product[] {
    if (!store) return [];
    return this.demo
      .mtProducts()
      .filter((p) => p.store_id === store.id && p.is_active)
      .map((r) => {
        const attrs = r.attributes ?? {};
        const rawSizes = Array.isArray(attrs['sizes']) ? attrs['sizes'].map(String) : [];
        return {
          id: stableNumericIdFromUuid(r.id),
          uuid: r.id,
          storeId: r.store_id,
          storeSlug: store.slug,
          storeName: store.name,
          name: r.name,
          description: r.description,
          price: Math.round(r.price_cents / 100),
          category: formatCategoryLabel(r.category),
          sizes: rawSizes.length ? rawSizes : [DEFAULT_SIZE],
          imageUrl: r.imageUrl,
          available: r.is_active && r.stock > 0,
          featured: r.featured,
          badge: store.styleTag,
          tagline: this.buildAttributesTagline(attrs),
          stock: r.stock,
          attributes: attrs,
          createdAt: r.created_at
        };
      });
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
      if (this.usingDemoData()) {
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

      if (uniqueUuids.length) {
        const { data: mtData } = await client
          .from('mt_products')
          .select(MT_PRODUCT_COLUMNS)
          .in('id', uniqueUuids)
          .eq('is_active', true)
          .gt('stock', 0);

        for (const r of (mtData ?? []) as MultiProductRow[]) {
          const attrs = r.attributes ?? {};
          const rawSizes = Array.isArray(attrs['sizes']) ? attrs['sizes'].map(String) : [];
          results.push({
            id: stableNumericIdFromUuid(r.id),
            uuid: r.id,
            storeId: r.store_id,
            name: r.name,
            description: r.description,
            price: Math.round(r.price_cents / 100),
            category: formatCategoryLabel(r.category),
            sizes: rawSizes.length ? rawSizes : [DEFAULT_SIZE],
            imageUrl: '/assets/products/product-1.jpeg',
            available: r.is_active && r.stock > 0,
            featured: r.featured,
            stock: r.stock,
            attributes: attrs,
            createdAt: r.created_at
          });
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

