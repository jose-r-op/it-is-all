import { Injectable, inject, signal } from '@angular/core';
import {
  LogisticsMode,
  OrderStatus,
  SettlementCycle,
  StoreAccentPreset,
  StoreProfile,
  StoreRow,
  StoreStyleTag,
  extractSupabaseError,
  mapStoreRow,
  slugifyStoreName
} from '../models/store.model';
import { SupabaseService } from './supabase.service';

export interface SuperOrderRow {
  id: string;
  order_code: string;
  store_id: string;
  customer_name: string;
  customer_phone: string;
  shipping_address: string;
  city: string;
  subtotal_cents: number;
  commission_cents: number;
  shipping_fee_cents: number;
  net_to_store_cents: number;
  status: OrderStatus;
  logistics_mode?: LogisticsMode;
  settlement_id?: string | null;
  created_at: string;
}

export interface SuperSettlementRow {
  id: string;
  store_id: string;
  period_start: string;
  period_end: string;
  gross_cents: number;
  commission_cents: number;
  shipping_cents: number;
  net_paid_cents: number;
  status: 'PENDIENTE' | 'PAGADO';
  paid_at: string | null;
  created_at: string;
}

export interface StoreSaleRow {
  id: string;
  order_id: string;
  order_code: string;
  store_id: string;
  store_name: string;
  customer_name: string;
  items_snapshot: Array<{
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price_cents: number;
  }>;
  gross_cents: number;
  commission_cents: number;
  shipping_fee_cents: number;
  net_to_store_cents: number;
  logistics_mode: LogisticsMode;
  sale_status: 'CONFIRMADA' | 'ENTREGADA' | 'ANULADA';
  confirmed_by_role: string;
  confirmed_at: string;
}

export interface CreateStoreInput {
  name: string;
  badgeLabel?: string;
  description?: string;
  styleTag: StoreStyleTag;
  accentPreset: StoreAccentPreset;
  commissionPct: number;
  shippingFeeCop: number;
  settlementCycle: SettlementCycle;
  logisticsMode?: LogisticsMode;
  isOwnStore?: boolean;
  isActive?: boolean;
  logoUrl?: string;
  bannerUrl?: string;
  /** Credenciales iniciales obligatorias al crear una tienda aliada (Supabase Auth). */
  adminEmail?: string;
  adminPassword?: string;
}

const STORE_COLUMNS =
  'id, slug, name, badge_label, description, style_tag, accent_preset, logo_url, banner_url, commission_bps, shipping_fee_cents, settlement_cycle, logistics_mode, is_own_store, is_active, created_at';
const STORE_COLUMNS_LEGACY =
  'id, slug, name, badge_label, description, style_tag, accent_preset, logo_url, banner_url, commission_bps, shipping_fee_cents, settlement_cycle, logistics_mode, is_active, created_at';
const ORDER_COLUMNS =
  'id, order_code, store_id, customer_name, customer_phone, shipping_address, city, subtotal_cents, commission_cents, shipping_fee_cents, net_to_store_cents, status, logistics_mode, settlement_id, created_at';
const SETTLEMENT_COLUMNS =
  'id, store_id, period_start, period_end, gross_cents, commission_cents, shipping_cents, net_paid_cents, status, paid_at, created_at';
const SALE_COLUMNS =
  'id, order_id, order_code, store_id, store_name, customer_name, items_snapshot, gross_cents, commission_cents, shipping_fee_cents, net_to_store_cents, logistics_mode, sale_status, confirmed_by_role, confirmed_at';

@Injectable({ providedIn: 'root' })
export class SuperAdminService {
  private readonly supabase = inject(SupabaseService);

  readonly stores = signal<StoreProfile[]>([]);
  readonly orders = signal<SuperOrderRow[]>([]);
  readonly sales = signal<StoreSaleRow[]>([]);
  readonly settlements = signal<SuperSettlementRow[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly successNotice = signal<string | null>(null);

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);

    try {
      const client = await this.supabase.getClient();
      const firstStoresRes = await client
        .from('stores')
        .select(STORE_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(200);

      let rawStores: StoreRow[] = (firstStoresRes.data ?? []) as StoreRow[];
      let storesError: unknown = firstStoresRes.error;

      // Compatibilidad automática si aún no se ejecutó la columna is_own_store en Supabase
      if (firstStoresRes.error && String(firstStoresRes.error.message ?? '').includes('is_own_store')) {
        const legacyRes = await client
          .from('stores')
          .select(STORE_COLUMNS_LEGACY)
          .order('created_at', { ascending: false })
          .limit(200);
        rawStores = (legacyRes.data ?? []) as StoreRow[];
        storesError = legacyRes.error;
      }

      const [ordersRes, settlementsRes, salesRes] = await Promise.all([
        client.from('orders').select(ORDER_COLUMNS).order('created_at', { ascending: false }).limit(200),
        client.from('settlements').select(SETTLEMENT_COLUMNS).order('created_at', { ascending: false }).limit(100),
        client.from('store_sales').select(SALE_COLUMNS).order('confirmed_at', { ascending: false }).limit(200)
      ]);

      if (storesError) throw storesError;
      if (ordersRes.error) throw ordersRes.error;
      if (settlementsRes.error) throw settlementsRes.error;

      this.stores.set(rawStores.map(mapStoreRow));
      this.orders.set((ordersRes.data ?? []) as SuperOrderRow[]);
      this.settlements.set((settlementsRes.data ?? []) as SuperSettlementRow[]);
      this.sales.set(salesRes.error ? [] : ((salesRes.data ?? []) as StoreSaleRow[]));
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'Error cargando panel SuperAdmin.'));
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Activa o recupera la tienda oficial propia del SuperAdmin ("IT IS ALL") sin crear un usuario externo.
   */
  async activateOfficialOwnStore(): Promise<StoreProfile | null> {
    this.busy.set(true);
    this.error.set(null);
    this.successNotice.set(null);

    try {
      const existing = this.stores().find((s) => s.isOwnStore || s.slug === 'it-is-all');
      if (existing) return existing;

      const client = await this.supabase.getClient();
      const basePayload = {
        slug: 'it-is-all',
        name: 'IT IS ALL',
        badge_label: 'IT IS ALL',
        description: 'Tienda oficial IT IS ALL — streetwear sombrío, confección pesada y prendas exclusivas.',
        style_tag: 'DARK / GÓTICO' as const,
        accent_preset: 'dark_crimson' as const,
        commission_bps: 0,
        shipping_fee_cents: 1200000,
        settlement_cycle: 'direct' as const,
        logistics_mode: 'LOGISTICA_PROPIA' as const,
        is_active: true
      };

      const firstInsert = await client
        .from('stores')
        .insert({ ...basePayload, is_own_store: true })
        .select(STORE_COLUMNS)
        .single();

      let insertedData: StoreRow | null = (firstInsert.data as StoreRow | null) ?? null;
      let insertError: unknown = firstInsert.error;

      if (firstInsert.error && String(firstInsert.error.message ?? '').includes('is_own_store')) {
        const legacyInsert = await client
          .from('stores')
          .insert(basePayload)
          .select(STORE_COLUMNS_LEGACY)
          .single();
        insertedData = (legacyInsert.data as StoreRow | null) ?? null;
        insertError = legacyInsert.error;
      }

      if (insertError || !insertedData) throw insertError ?? new Error('No se recibió respuesta al crear la tienda oficial.');

      const created = mapStoreRow(insertedData);
      this.successNotice.set('Tu tienda oficial "IT IS ALL" quedó activa (0% comisión). Ya puedes subir tus prendas.');
      await this.loadAll();
      return created;
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'No se pudo activar la tienda oficial IT IS ALL.'));
      return null;
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Crea una tienda propia (operada por SuperAdmin) o una tienda aliada con su usuario `store_admin` real en Supabase Auth.
   */
  async createStore(input: CreateStoreInput): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.successNotice.set(null);

    const cleanName = input.name.trim();
    if (!cleanName) {
      this.error.set('Ingresa el nombre comercial de la tienda.');
      this.busy.set(false);
      return false;
    }

    const cleanSlug = slugifyStoreName(cleanName);
    const active = input.isActive !== false;
    const isOwn = input.isOwnStore === true;
    const commissionBps = isOwn ? 0 : Math.round(Math.max(0, Math.min(50, input.commissionPct)) * 100);
    const shippingFeeCents = Math.round(Math.max(0, input.shippingFeeCop) * 100);
    const logisticsMode = input.logisticsMode ?? 'LOGISTICA_PROPIA';

    try {
      const client = await this.supabase.getClient();

      // Tienda propia operada por el SuperAdmin (no necesita crear otro usuario en auth.users)
      if (isOwn) {
        const basePayload = {
          slug: cleanSlug,
          name: cleanName,
          badge_label: input.badgeLabel?.trim() || null,
          description: input.description?.trim() || null,
          style_tag: input.styleTag,
          accent_preset: input.accentPreset,
          commission_bps: commissionBps,
          shipping_fee_cents: shippingFeeCents,
          settlement_cycle: input.settlementCycle,
          logistics_mode: logisticsMode,
          logo_url: input.logoUrl?.trim() || null,
          banner_url: input.bannerUrl?.trim() || null,
          is_active: active
        };

        let insertRes = await client.from('stores').insert({ ...basePayload, is_own_store: true });
        if (insertRes.error && String(insertRes.error.message ?? '').includes('is_own_store')) {
          insertRes = await client.from('stores').insert(basePayload);
        }
        if (insertRes.error) throw insertRes.error;

        this.successNotice.set(`Tienda propia "${cleanName}" creada. Ya puedes montar tus prendas desde Mi Tienda.`);
        await this.loadAll();
        return true;
      }

      // Tienda aliada: requiere correo y contraseña real para su administrador
      const adminEmail = (input.adminEmail ?? '').trim().toLowerCase();
      const adminPassword = input.adminPassword ?? '';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(adminEmail)) {
        this.error.set('Ingresa un correo electrónico válido para el administrador de la tienda.');
        return false;
      }
      if (adminPassword.length < 8) {
        this.error.set('La contraseña de la tienda debe tener al menos 8 caracteres.');
        return false;
      }

      // 1. Intentar Edge Function oficial (supabase.auth.admin.createUser)
      try {
        const fnRes = await client.functions.invoke('create-store-with-admin', {
          body: {
            store: {
              slug: cleanSlug,
              name: cleanName,
              badge_label: input.badgeLabel?.trim() || null,
              description: input.description?.trim() || null,
              style_tag: input.styleTag,
              accent_preset: input.accentPreset,
              commission_bps: commissionBps,
              shipping_fee_cents: shippingFeeCents,
              settlement_cycle: input.settlementCycle,
              logistics_mode: logisticsMode,
              logo_url: input.logoUrl?.trim() || null,
              banner_url: input.bannerUrl?.trim() || null,
              is_active: active
            },
            adminEmail,
            adminPassword
          }
        });

        if (!fnRes.error) {
          this.successNotice.set(`Tienda "${cleanName}" creada con acceso real para ${adminEmail}.`);
          await this.loadAll();
          return true;
        }
      } catch {
        // Si la Edge Function no está desplegada aún, continuamos con el RPC transaccional
      }

      // 2. Fallback transaccional en PostgreSQL (`super_admin_create_store_with_user`)
      const { error: rpcErr } = await client.rpc('super_admin_create_store_with_user', {
        p_slug: cleanSlug,
        p_name: cleanName,
        p_badge_label: input.badgeLabel?.trim() || null,
        p_description: input.description?.trim() || null,
        p_style_tag: input.styleTag,
        p_accent_preset: input.accentPreset,
        p_commission_bps: commissionBps,
        p_shipping_fee_cents: shippingFeeCents,
        p_settlement_cycle: input.settlementCycle,
        p_logistics_mode: logisticsMode,
        p_logo_url: input.logoUrl?.trim() || null,
        p_banner_url: input.bannerUrl?.trim() || null,
        p_is_active: active,
        p_admin_email: adminEmail,
        p_admin_password: adminPassword
      });

      if (rpcErr) throw rpcErr;

      this.successNotice.set(`Tienda "${cleanName}" creada con acceso real para ${adminEmail}.`);
      await this.loadAll();
      return true;
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'No se pudo crear la tienda.'));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async updateStore(storeId: string, input: CreateStoreInput): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.successNotice.set(null);
    const nextActive = input.isActive !== false;

    try {
      const client = await this.supabase.getClient();
      const { error } = await client
        .from('stores')
        .update({
          name: input.name.trim(),
          ...(input.badgeLabel !== undefined ? { badge_label: input.badgeLabel.trim() || null } : {}),
          description: input.description?.trim() || null,
          style_tag: input.styleTag,
          accent_preset: input.accentPreset,
          ...(input.logoUrl !== undefined ? { logo_url: input.logoUrl.trim() || null } : {}),
          ...(input.bannerUrl !== undefined ? { banner_url: input.bannerUrl.trim() || null } : {}),
          commission_bps: Math.round(Math.max(0, Math.min(50, input.commissionPct)) * 100),
          shipping_fee_cents: Math.round(Math.max(0, input.shippingFeeCop) * 100),
          settlement_cycle: input.settlementCycle,
          ...(input.logisticsMode ? { logistics_mode: input.logisticsMode } : {})
        })
        .eq('id', storeId);

      if (error) throw error;

      const { error: cascadeErr } = await client.rpc('set_store_active_cascade', {
        p_store_id: storeId,
        p_is_active: nextActive
      });
      if (cascadeErr) throw cascadeErr;

      this.successNotice.set(`Cambios guardados para "${input.name.trim()}".`);
      await this.loadAll();
      return true;
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'No se pudo actualizar la tienda.'));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async toggleStoreActive(store: StoreProfile): Promise<void> {
    const nextActive = !store.isActive;
    const client = await this.supabase.getClient();
    const { error } = await client.rpc('set_store_active_cascade', {
      p_store_id: store.id,
      p_is_active: nextActive
    });
    if (error) {
      this.error.set(extractSupabaseError(error, 'No se pudo cambiar el estado de la tienda.'));
      return;
    }
    this.stores.update((list) =>
      list.map((s) => (s.id === store.id ? { ...s, isActive: nextActive } : s))
    );
  }

  /** Elimina una tienda (y su usuario store_admin si el RPC `super_admin_delete_store` está activo). */
  async deleteStore(store: StoreProfile): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.successNotice.set(null);

    try {
      const client = await this.supabase.getClient();
      const { error: rpcErr } = await client.rpc('super_admin_delete_store', {
        p_store_id: store.id,
        p_force: true
      });

      if (rpcErr) {
        const msg = String(rpcErr.message ?? '').toLowerCase();
        // Si aún no se ha ejecutado el RPC en Supabase, intentamos borrado directo (funciona en tiendas sin pedidos)
        if (rpcErr.code === 'PGRST202' || msg.includes('could not find the function')) {
          const { error: delErr } = await client.from('stores').delete().eq('id', store.id);
          if (delErr) throw delErr;
        } else {
          throw rpcErr;
        }
      }

      this.stores.update((list) => list.filter((s) => s.id !== store.id));
      this.orders.update((list) => list.filter((o) => o.store_id !== store.id));
      this.sales.update((list) => list.filter((s) => s.store_id !== store.id));
      this.settlements.update((list) => list.filter((s) => s.store_id !== store.id));
      this.successNotice.set(`Tienda "${store.name}" eliminada definitivamente.`);
      return true;
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'No se pudo eliminar la tienda.'));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** Confirma venta, descuenta stock atómicamente y registra la venta en `public.store_sales`. */
  async confirmOrderAtomic(orderId: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const client = await this.supabase.getClient();
      const { error } = await client.rpc('confirm_order_atomic', { p_order_id: orderId });
      if (error) throw error;
      await this.loadAll();
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'Error confirmando venta.'));
    } finally {
      this.busy.set(false);
    }
  }

  async updateOrderStatus(orderId: string, status: OrderStatus): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      const client = await this.supabase.getClient();
      const { error } = await client.rpc('update_order_status_admin', {
        p_order_id: orderId,
        p_status: status
      });
      if (error) throw error;
      await this.loadAll();
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'No se pudo actualizar el estado del pedido.'));
    } finally {
      this.busy.set(false);
    }
  }

  async updateOrderLogisticsMode(orderId: string, logisticsMode: LogisticsMode): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      const client = await this.supabase.getClient();
      const { error } = await client.rpc('update_order_logistics_mode_admin', {
        p_order_id: orderId,
        p_logistics_mode: logisticsMode
      });
      if (error) throw error;
      this.orders.update((list) =>
        list.map((o) => (o.id === orderId ? { ...o, logistics_mode: logisticsMode } : o))
      );
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'No se pudo cambiar la modalidad logística.'));
    } finally {
      this.busy.set(false);
    }
  }

  async generateSettlement(storeId: string, periodStart: string, periodEnd: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      if (periodEnd < periodStart) {
        this.error.set('La fecha final debe ser igual o posterior a la fecha inicial.');
        return;
      }

      const client = await this.supabase.getClient();
      const { error } = await client.rpc('generate_store_settlement', {
        p_store_id: storeId,
        p_period_start: periodStart,
        p_period_end: periodEnd
      });
      if (error) throw error;
      await this.loadAll();
    } catch (err) {
      this.error.set(extractSupabaseError(err, 'Error generando liquidación.'));
    } finally {
      this.busy.set(false);
    }
  }

  async markSettlementPaid(settlementId: string): Promise<void> {
    const paidAt = new Date().toISOString();
    const client = await this.supabase.getClient();
    const { error } = await client
      .from('settlements')
      .update({ status: 'PAGADO', paid_at: paidAt })
      .eq('id', settlementId);
    if (error) {
      this.error.set(extractSupabaseError(error, 'No se pudo marcar el lote como pagado.'));
      return;
    }
    this.settlements.update((list) =>
      list.map((s) => (s.id === settlementId ? { ...s, status: 'PAGADO', paid_at: paidAt } : s))
    );
  }
}
