import { Injectable, inject, signal } from '@angular/core';
import { MultiProductRow, OrderStatus, ProductCategory, ProductMediaItem } from '../models/store.model';
import { DevDemoService } from './dev-demo.service';
import { MediaCompressionService } from './media-compression.service';
import { SupabaseService } from './supabase.service';

export interface StoreOrderRow {
  id: string;
  order_code: string;
  customer_name: string;
  customer_phone: string;
  city: string;
  subtotal_cents: number;
  commission_cents: number;
  shipping_fee_cents: number;
  net_to_store_cents: number;
  status: OrderStatus;
  created_at: string;
}

export interface StoreSettlementRow {
  id: string;
  period_start: string;
  period_end: string;
  gross_cents: number;
  commission_cents: number;
  shipping_cents: number;
  net_paid_cents: number;
  status: 'PENDIENTE' | 'PAGADO';
  paid_at: string | null;
}

export interface CreateProductInput {
  category: ProductCategory;
  name: string;
  description: string;
  priceCop: number;
  stock: number;
  attributes: Record<string, unknown>;
  featured: boolean;
  images: File[];
  video: File | null;
}

const MT_PRODUCT_COLUMNS =
  'id, store_id, category, name, description, price_cents, stock, attributes, is_active, featured, created_at';
const ORDER_COLUMNS =
  'id, order_code, customer_name, customer_phone, city, subtotal_cents, commission_cents, shipping_fee_cents, net_to_store_cents, status, created_at';
const SETTLEMENT_COLUMNS =
  'id, period_start, period_end, gross_cents, commission_cents, shipping_cents, net_paid_cents, status, paid_at';

@Injectable({ providedIn: 'root' })
export class StoreAdminService {
  private readonly supabase = inject(SupabaseService);
  private readonly compressor = inject(MediaCompressionService);
  private readonly demo = inject(DevDemoService);

  private get isDemoMode(): boolean {
    return this.demo.enabled && this.demo.activeRole() === 'store_admin';
  }

  readonly storeId = signal<string | null>(null);
  readonly products = signal<MultiProductRow[]>([]);
  readonly mediaByProduct = signal<Record<string, ProductMediaItem[]>>({});
  readonly orders = signal<StoreOrderRow[]>([]);
  readonly settlements = signal<StoreSettlementRow[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  async loadDashboard(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);

    if (this.isDemoMode) {
      this.storeId.set('demo-store-1');
      this.products.set(this.demo.mtProducts().filter((p) => p.store_id === 'demo-store-1'));
      this.orders.set(this.demo.getStoreOrdersForDemo());
      this.settlements.set(this.demo.getStoreSettlementsForDemo());
      this.mediaByProduct.set({});
      this.loading.set(false);
      return;
    }

    try {
      const { storeId } = await this.supabase.getSessionRole();
      if (!storeId) {
        this.error.set('Tu sesión no tiene store_id asignado en app_metadata.');
        return;
      }
      this.storeId.set(storeId);

      const client = await this.supabase.getClient();
      const [productsRes, ordersRes, settlementsRes] = await Promise.all([
        client
          .from('mt_products')
          .select(MT_PRODUCT_COLUMNS)
          .eq('store_id', storeId)
          .order('created_at', { ascending: false })
          .limit(101),
        client
          .from('orders')
          .select(ORDER_COLUMNS)
          .eq('store_id', storeId)
          .order('created_at', { ascending: false })
          .limit(51),
        client
          .from('settlements')
          .select(SETTLEMENT_COLUMNS)
          .eq('store_id', storeId)
          .order('period_end', { ascending: false })
          .limit(25)
      ]);

      if (productsRes.error) throw productsRes.error;
      const productList = (productsRes.data ?? []) as MultiProductRow[];
      this.products.set(productList);

      if (productList.length) {
        const { data: mediaRows } = await client
          .from('product_media')
          .select('id, product_id, media_type, thumb_url, detail_url, duration_ms, sort_order')
          .in(
            'product_id',
            productList.map((p) => p.id)
          )
          .order('sort_order', { ascending: true });

        const grouped: Record<string, ProductMediaItem[]> = {};
        for (const m of (mediaRows ?? []) as Array<{
          id: string;
          product_id: string;
          media_type: 'image' | 'video';
          thumb_url: string | null;
          detail_url: string;
          duration_ms: number | null;
          sort_order: number;
        }>) {
          grouped[m.product_id] ??= [];
          grouped[m.product_id].push({
            id: m.id,
            productId: m.product_id,
            mediaType: m.media_type,
            thumbUrl: m.thumb_url,
            detailUrl: m.detail_url,
            durationMs: m.duration_ms,
            sortOrder: m.sort_order
          });
        }
        this.mediaByProduct.set(grouped);
      } else {
        this.mediaByProduct.set({});
      }

      this.orders.set((ordersRes.data ?? []) as StoreOrderRow[]);
      this.settlements.set((settlementsRes.data ?? []) as StoreSettlementRow[]);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Error cargando datos de la tienda.');
    } finally {
      this.loading.set(false);
    }
  }

  async createProduct(input: CreateProductInput): Promise<void> {
    const sid = this.storeId();
    if (!sid) throw new Error('store_id no disponible.');
    if (input.images.length > 5) throw new Error('Máximo 5 fotos por producto.');

    let videoDurationMs: number | null = null;
    if (input.video) {
      videoDurationMs = await this.compressor.validateVideoDuration(input.video, 6);
    }

    this.saving.set(true);
    this.error.set(null);

    if (this.isDemoMode) {
      const demoRow: MultiProductRow & { imageUrl: string } = {
        id: crypto.randomUUID(),
        store_id: sid,
        category: input.category,
        name: input.name.trim(),
        description: input.description.trim() || null,
        price_cents: Math.round(input.priceCop * 100),
        stock: Math.max(0, Math.floor(input.stock)),
        attributes: input.attributes,
        is_active: true,
        featured: input.featured,
        created_at: new Date().toISOString(),
        imageUrl: '/assets/products/product-1.jpeg'
      };
      this.demo.mtProducts.update((list) => [demoRow, ...list]);
      await this.loadDashboard();
      this.saving.set(false);
      return;
    }

    try {
      const client = await this.supabase.getClient();
      const priceCents = Math.round(input.priceCop * 100);

      const { data: created, error: insertErr } = await client
        .from('mt_products')
        .insert({
          store_id: sid,
          category: input.category,
          name: input.name.trim(),
          description: input.description.trim() || null,
          price_cents: priceCents,
          stock: Math.max(0, Math.floor(input.stock)),
          attributes: input.attributes,
          featured: input.featured,
          is_active: true
        })
        .select(MT_PRODUCT_COLUMNS)
        .single();

      if (insertErr) throw insertErr;
      const product = created as MultiProductRow;

      const mediaInserts: Array<{
        product_id: string;
        store_id: string;
        media_type: 'image' | 'video';
        thumb_url: string | null;
        detail_url: string;
        duration_ms: number | null;
        sort_order: number;
      }> = [];

      // Comprimir a WebP (480px y 960px) y subir cada imagen
      for (let i = 0; i < input.images.length; i++) {
        const pair = await this.compressor.compressProductImage(input.images[i]);
        const stamp = `${Date.now()}-${i}`;
        const thumbPath = `${sid}/${product.id}/thumb-${stamp}.webp`;
        const detailPath = `${sid}/${product.id}/detail-${stamp}.webp`;

        const [thumbUp, detailUp] = await Promise.all([
          client.storage.from('products').upload(thumbPath, pair.thumb, {
            contentType: 'image/webp',
            cacheControl: '31536000',
            upsert: false
          }),
          client.storage.from('products').upload(detailPath, pair.detail, {
            contentType: 'image/webp',
            cacheControl: '31536000',
            upsert: false
          })
        ]);

        if (thumbUp.error) throw thumbUp.error;
        if (detailUp.error) throw detailUp.error;

        const thumbUrl = client.storage.from('products').getPublicUrl(thumbPath).data.publicUrl;
        const detailUrl = client.storage.from('products').getPublicUrl(detailPath).data.publicUrl;

        mediaInserts.push({
          product_id: product.id,
          store_id: sid,
          media_type: 'image',
          thumb_url: thumbUrl,
          detail_url: detailUrl,
          duration_ms: null,
          sort_order: i
        });
      }

      // Subir video <= 6s
      if (input.video && videoDurationMs !== null) {
        const ext = input.video.name.split('.').pop()?.toLowerCase() || 'mp4';
        const videoPath = `${sid}/${product.id}/clip-${Date.now()}.${ext}`;
        const videoUp = await client.storage.from('products').upload(videoPath, input.video, {
          contentType: input.video.type || 'video/mp4',
          cacheControl: '31536000',
          upsert: false
        });
        if (videoUp.error) throw videoUp.error;

        const videoUrl = client.storage.from('products').getPublicUrl(videoPath).data.publicUrl;
        mediaInserts.push({
          product_id: product.id,
          store_id: sid,
          media_type: 'video',
          thumb_url: null,
          detail_url: videoUrl,
          duration_ms: videoDurationMs,
          sort_order: input.images.length
        });
      }

      if (mediaInserts.length) {
        const { error: mediaErr } = await client.from('product_media').insert(mediaInserts);
        if (mediaErr) throw mediaErr;
      }

      await this.loadDashboard();
    } finally {
      this.saving.set(false);
    }
  }

  async toggleProductActive(product: MultiProductRow): Promise<void> {
    if (this.isDemoMode) {
      this.products.update((list) =>
        list.map((p) => (p.id === product.id ? { ...p, is_active: !p.is_active } : p))
      );
      return;
    }
    const client = await this.supabase.getClient();
    const { error } = await client
      .from('mt_products')
      .update({ is_active: !product.is_active })
      .eq('id', product.id);
    if (error) {
      this.error.set(error.message);
      return;
    }
    this.products.update((list) =>
      list.map((p) => (p.id === product.id ? { ...p, is_active: !p.is_active } : p))
    );
  }

  async updateStock(product: MultiProductRow, stock: number): Promise<void> {
    const safeStock = Math.max(0, Math.floor(stock));
    if (this.isDemoMode) {
      this.products.update((list) =>
        list.map((p) => (p.id === product.id ? { ...p, stock: safeStock } : p))
      );
      return;
    }
    const client = await this.supabase.getClient();
    const { error } = await client
      .from('mt_products')
      .update({ stock: safeStock })
      .eq('id', product.id);
    if (error) {
      this.error.set(error.message);
      return;
    }
    this.products.update((list) =>
      list.map((p) => (p.id === product.id ? { ...p, stock: safeStock } : p))
    );
  }
}
