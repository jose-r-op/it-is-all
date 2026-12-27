import { Injectable, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import {
  LogisticsMode,
  MultiProductRow,
  OrderStatus,
  ProductCategory,
  ProductMediaItem
} from '../models/store.model';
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
  logistics_mode?: LogisticsMode;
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
  'id, order_code, customer_name, customer_phone, city, subtotal_cents, commission_cents, shipping_fee_cents, net_to_store_cents, status, logistics_mode, created_at';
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
          .limit(200),
        client
          .from('orders')
          .select(ORDER_COLUMNS)
          .eq('store_id', storeId)
          .order('created_at', { ascending: false })
          .limit(200),
        client
          .from('settlements')
          .select(SETTLEMENT_COLUMNS)
          .eq('store_id', storeId)
          .order('period_end', { ascending: false })
          .limit(50)
      ]);

      if (productsRes.error) throw productsRes.error;
      if (ordersRes.error) throw ordersRes.error;
      if (settlementsRes.error) throw settlementsRes.error;

      const productList = (productsRes.data ?? []) as MultiProductRow[];
      this.products.set(productList);

      if (productList.length) {
        const { data: mediaRows, error: mediaErr } = await client
          .from('product_media')
          .select('id, product_id, media_type, thumb_url, detail_url, duration_ms, sort_order')
          .in(
            'product_id',
            productList.map((p) => p.id)
          )
          .order('sort_order', { ascending: true });

        if (mediaErr) throw mediaErr;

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
    if (!input.name.trim()) throw new Error('El nombre del producto es obligatorio.');
    if (!Number.isFinite(input.priceCop) || input.priceCop <= 0) {
      throw new Error('El precio debe ser mayor a 0.');
    }
    if (!Number.isFinite(input.stock) || input.stock < 0) {
      throw new Error('El stock debe ser un entero mayor o igual a 0.');
    }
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

    const client = await this.supabase.getClient();
    const productId = crypto.randomUUID();
    const uploadedPaths: string[] = [];
    let productInserted = false;

    try {
      const mediaInserts: Array<{
        product_id: string;
        store_id: string;
        media_type: 'image' | 'video';
        thumb_url: string | null;
        detail_url: string;
        duration_ms: number | null;
        sort_order: number;
      }> = [];

      // 1. Comprimir y subir imágenes primero para evitar productos activos sin fotos si falla la subida
      for (let i = 0; i < input.images.length; i++) {
        const pair = await this.compressor.compressProductImage(input.images[i]);
        const stamp = `${Date.now()}-${i}`;
        const thumbPath = `${sid}/${productId}/thumb-${stamp}.webp`;
        const detailPath = `${sid}/${productId}/detail-${stamp}.webp`;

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

        if (!thumbUp.error) uploadedPaths.push(thumbPath);
        if (!detailUp.error) uploadedPaths.push(detailPath);
        if (thumbUp.error) throw thumbUp.error;
        if (detailUp.error) throw detailUp.error;

        const thumbUrl = client.storage.from('products').getPublicUrl(thumbPath).data.publicUrl;
        const detailUrl = client.storage.from('products').getPublicUrl(detailPath).data.publicUrl;

        mediaInserts.push({
          product_id: productId,
          store_id: sid,
          media_type: 'image',
          thumb_url: thumbUrl,
          detail_url: detailUrl,
          duration_ms: null,
          sort_order: i
        });
      }

      // 2. Comprimir video opcional con worker FFmpeg si está configurado (fallback a archivo original)
      if (input.video && videoDurationMs !== null) {
        const compressedVideo = environment.ffmpegWorkerUrl
          ? await this.compressor.compressVideoWithWorker(input.video, environment.ffmpegWorkerUrl)
          : null;
        const fileToUpload = compressedVideo ?? input.video;
        const ext = fileToUpload.name.split('.').pop()?.toLowerCase() || 'mp4';
        const videoPath = `${sid}/${productId}/clip-${Date.now()}.${ext}`;

        const videoUp = await client.storage.from('products').upload(videoPath, fileToUpload, {
          contentType: fileToUpload.type || 'video/mp4',
          cacheControl: '31536000',
          upsert: false
        });
        if (videoUp.error) throw videoUp.error;
        uploadedPaths.push(videoPath);

        const videoUrl = client.storage.from('products').getPublicUrl(videoPath).data.publicUrl;
        mediaInserts.push({
          product_id: productId,
          store_id: sid,
          media_type: 'video',
          thumb_url: null,
          detail_url: videoUrl,
          duration_ms: videoDurationMs,
          sort_order: input.images.length
        });
      }

      // 3. Insertar producto y registros de media; si falla media, limpiar producto y archivos subidos
      const priceCents = Math.round(input.priceCop * 100);
      const { error: insertErr } = await client.from('mt_products').insert({
        id: productId,
        store_id: sid,
        category: input.category,
        name: input.name.trim(),
        description: input.description.trim() || null,
        price_cents: priceCents,
        stock: Math.max(0, Math.floor(input.stock)),
        attributes: input.attributes,
        featured: input.featured,
        is_active: true
      });
      if (insertErr) throw insertErr;
      productInserted = true;

      if (mediaInserts.length) {
        const { error: mediaErr } = await client.from('product_media').insert(mediaInserts);
        if (mediaErr) throw mediaErr;
      }

      await this.loadDashboard();
    } catch (err) {
      if (productInserted) {
        await client.from('mt_products').delete().eq('id', productId);
      }
      if (uploadedPaths.length) {
        await client.storage.from('products').remove(uploadedPaths);
      }
      throw err;
    } finally {
      this.saving.set(false);
    }
  }

  async toggleProductActive(product: MultiProductRow): Promise<void> {
    if (this.isDemoMode) {
      const next = !product.is_active;
      this.demo.mtProducts.update((list) =>
        list.map((p) => (p.id === product.id ? { ...p, is_active: next } : p))
      );
      this.products.update((list) =>
        list.map((p) => (p.id === product.id ? { ...p, is_active: next } : p))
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
    if (!Number.isFinite(stock)) {
      this.error.set('Ingresa un valor numérico válido para el stock.');
      return;
    }
    const safeStock = Math.max(0, Math.floor(stock));
    if (this.isDemoMode) {
      this.demo.mtProducts.update((list) =>
        list.map((p) => (p.id === product.id ? { ...p, stock: safeStock } : p))
      );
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

  /** Permite a la tienda confirmar y despachar sus propios pedidos con LOGISTICA_TIENDA. */
  async manageOwnLogisticsOrder(
    orderId: string,
    nextStatus: 'CONFIRMADO' | 'EN_RUTA' | 'ENTREGADO' | 'CANCELADO'
  ): Promise<void> {
    this.error.set(null);

    if (this.isDemoMode) {
      const target = this.demo.superOrders().find((o) => o.id === orderId);
      if (!target || target.logistics_mode !== 'LOGISTICA_TIENDA') {
        this.error.set('Este pedido pertenece a la logística de la plataforma.');
        return;
      }
      if (target.status === 'ENTREGADO' && nextStatus === 'CANCELADO') {
        this.error.set('No se puede cancelar un pedido ya ENTREGADO.');
        return;
      }
      this.demo.superOrders.update((list) =>
        list.map((o) => (o.id === orderId ? { ...o, status: nextStatus } : o))
      );
      this.orders.set(this.demo.getStoreOrdersForDemo());
      return;
    }

    this.saving.set(true);
    try {
      const client = await this.supabase.getClient();
      const { error } = await client.rpc('store_manage_own_order_logistics', {
        p_order_id: orderId,
        p_next_status: nextStatus
      });
      if (error) throw error;
      this.orders.update((list) =>
        list.map((o) => (o.id === orderId ? { ...o, status: nextStatus } : o))
      );
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'No se pudo actualizar el pedido particular.');
    } finally {
      this.saving.set(false);
    }
  }
}
