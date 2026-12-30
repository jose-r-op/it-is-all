import { Injectable, inject, signal } from '@angular/core';
import {
  LogisticsMode,
  OrderStatus,
  SettlementCycle,
  StoreAccentPreset,
  StoreProfile,
  StoreRow,
  StoreStyleTag,
  mapStoreRow,
  slugifyStoreName
} from '../models/store.model';
import { DevDemoService } from './dev-demo.service';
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
  isActive?: boolean;
  logoUrl?: string;
  bannerUrl?: string;
}

const STORE_COLUMNS =
  'id, slug, name, badge_label, description, style_tag, accent_preset, logo_url, banner_url, commission_bps, shipping_fee_cents, settlement_cycle, logistics_mode, is_active, created_at';
const ORDER_COLUMNS =
  'id, order_code, store_id, customer_name, customer_phone, shipping_address, city, subtotal_cents, commission_cents, shipping_fee_cents, net_to_store_cents, status, logistics_mode, settlement_id, created_at';
const SETTLEMENT_COLUMNS =
  'id, store_id, period_start, period_end, gross_cents, commission_cents, shipping_cents, net_paid_cents, status, paid_at, created_at';

@Injectable({ providedIn: 'root' })
export class SuperAdminService {
  private readonly supabase = inject(SupabaseService);
  private readonly demo = inject(DevDemoService);

  private get isDemoMode(): boolean {
    return this.demo.enabled && this.demo.activeRole() === 'super_admin';
  }

  readonly stores = signal<StoreProfile[]>([]);
  readonly orders = signal<SuperOrderRow[]>([]);
  readonly settlements = signal<SuperSettlementRow[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  async loadAll(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);

    if (this.isDemoMode) {
      this.stores.set(this.demo.stores());
      this.orders.set(this.demo.superOrders());
      this.settlements.set(this.demo.superSettlements());
      this.loading.set(false);
      return;
    }

    try {
      const client = await this.supabase.getClient();
      const [storesRes, ordersRes, settlementsRes] = await Promise.all([
        client.from('stores').select(STORE_COLUMNS).order('created_at', { ascending: false }).limit(200),
        client.from('orders').select(ORDER_COLUMNS).order('created_at', { ascending: false }).limit(200),
        client.from('settlements').select(SETTLEMENT_COLUMNS).order('created_at', { ascending: false }).limit(100)
      ]);

      if (storesRes.error) throw storesRes.error;
      if (ordersRes.error) throw ordersRes.error;
      if (settlementsRes.error) throw settlementsRes.error;

      this.stores.set(((storesRes.data ?? []) as StoreRow[]).map(mapStoreRow));
      this.orders.set((ordersRes.data ?? []) as SuperOrderRow[]);
      this.settlements.set((settlementsRes.data ?? []) as SuperSettlementRow[]);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Error cargando panel SuperAdmin.');
    } finally {
      this.loading.set(false);
    }
  }

  async createStore(input: CreateStoreInput): Promise<void> {
    this.busy.set(true);
    this.error.set(null);

    const cleanSlug = slugifyStoreName(input.name);
    const active = input.isActive !== false;

    if (this.isDemoMode) {
      const uniqueSlug = this.demo.stores().some((s) => s.slug === cleanSlug)
        ? `${cleanSlug}-${Date.now().toString(36).slice(-4)}`
        : cleanSlug;
      const newStore: StoreProfile = {
        id: `demo-${Date.now()}`,
        slug: uniqueSlug,
        name: input.name.trim(),
        badgeLabel: input.badgeLabel?.trim() || null,
        description: input.description?.trim() || null,
        styleTag: input.styleTag,
        accentPreset: input.accentPreset,
        logoUrl: input.logoUrl?.trim() || '/assets/products/product-1.jpeg',
        bannerUrl: input.bannerUrl?.trim() || '/assets/products/product-5.jpeg',
        commissionBps: Math.round(Math.max(0, Math.min(50, input.commissionPct)) * 100),
        shippingFeeCents: Math.round(Math.max(0, input.shippingFeeCop) * 100),
        settlementCycle: input.settlementCycle,
        logisticsMode: input.logisticsMode ?? 'LOGISTICA_PROPIA',
        isActive: active
      };
      this.demo.stores.update((list) => [newStore, ...list]);
      await this.loadAll();
      this.busy.set(false);
      return;
    }

    try {
      const client = await this.supabase.getClient();

      const { error } = await client.from('stores').insert({
        slug: cleanSlug,
        name: input.name.trim(),
        badge_label: input.badgeLabel?.trim() || null,
        description: input.description?.trim() || null,
        style_tag: input.styleTag,
        accent_preset: input.accentPreset,
        commission_bps: Math.round(Math.max(0, Math.min(50, input.commissionPct)) * 100),
        shipping_fee_cents: Math.round(Math.max(0, input.shippingFeeCop) * 100),
        settlement_cycle: input.settlementCycle,
        logistics_mode: input.logisticsMode ?? 'LOGISTICA_PROPIA',
        logo_url: input.logoUrl?.trim() || null,
        banner_url: input.bannerUrl?.trim() || null,
        is_active: active
      });

      if (error) throw error;
      await this.loadAll();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'No se pudo crear la tienda.');
    } finally {
      this.busy.set(false);
    }
  }

  async updateStore(storeId: string, input: CreateStoreInput): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    const nextActive = input.isActive !== false;

    if (this.isDemoMode) {
      this.demo.stores.update((list) =>
        list.map((s) =>
          s.id === storeId
            ? {
                ...s,
                name: input.name.trim(),
                badgeLabel: input.badgeLabel !== undefined ? input.badgeLabel.trim() || null : s.badgeLabel,
                description: input.description?.trim() || null,
                styleTag: input.styleTag,
                accentPreset: input.accentPreset,
                logoUrl: input.logoUrl !== undefined ? input.logoUrl.trim() || null : s.logoUrl,
                bannerUrl: input.bannerUrl !== undefined ? input.bannerUrl.trim() || null : s.bannerUrl,
                commissionBps: Math.round(Math.max(0, Math.min(50, input.commissionPct)) * 100),
                shippingFeeCents: Math.round(Math.max(0, input.shippingFeeCop) * 100),
                settlementCycle: input.settlementCycle,
                logisticsMode: input.logisticsMode ?? s.logisticsMode,
                isActive: nextActive
              }
            : s
        )
      );
      this.cascadeDemoProductsActive(storeId, nextActive);
      this.stores.set(this.demo.stores());
      this.busy.set(false);
      return;
    }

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

      await this.loadAll();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'No se pudo actualizar la tienda.');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleStoreActive(store: StoreProfile): Promise<void> {
    const nextActive = !store.isActive;
    if (this.isDemoMode) {
      this.demo.stores.update((list) =>
        list.map((s) => (s.id === store.id ? { ...s, isActive: nextActive } : s))
      );
      this.cascadeDemoProductsActive(store.id, nextActive);
      this.stores.set(this.demo.stores());
      return;
    }
    const client = await this.supabase.getClient();
    const { error } = await client.rpc('set_store_active_cascade', {
      p_store_id: store.id,
      p_is_active: nextActive
    });
    if (error) {
      this.error.set(error.message);
      return;
    }
    this.stores.update((list) =>
      list.map((s) => (s.id === store.id ? { ...s, isActive: nextActive } : s))
    );
  }

  private cascadeDemoProductsActive(storeId: string, isActive: boolean): void {
    this.demo.mtProducts.update((list) =>
      list.map((p) => {
        if (p.store_id !== storeId) return p;
        return { ...p, is_active: isActive ? p.stock > 0 : false };
      })
    );
  }

  /** Descuenta stock atómicamente en PostgreSQL (ORDER BY product_id ASC FOR UPDATE). */
  async confirmOrderAtomic(orderId: string): Promise<void> {
    if (this.isDemoMode) {
      this.demo.superOrders.update((list) =>
        list.map((o) => (o.id === orderId ? { ...o, status: 'CONFIRMADO' } : o))
      );
      this.orders.set(this.demo.superOrders());
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const client = await this.supabase.getClient();
      const { error } = await client.rpc('confirm_order_atomic', { p_order_id: orderId });
      if (error) throw error;
      await this.loadAll();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Error confirmando pedido.');
    } finally {
      this.busy.set(false);
    }
  }

  async updateOrderStatus(orderId: string, status: OrderStatus): Promise<void> {
    this.error.set(null);
    if (this.isDemoMode) {
      const current = this.demo.superOrders().find((o) => o.id === orderId);
      if (current?.status === 'ENTREGADO' && status === 'CANCELADO') {
        this.error.set('No se puede cancelar un pedido ya ENTREGADO.');
        return;
      }
      this.demo.superOrders.update((list) =>
        list.map((o) => (o.id === orderId ? { ...o, status } : o))
      );
      this.orders.set(this.demo.superOrders());
      return;
    }

    this.busy.set(true);
    try {
      const client = await this.supabase.getClient();
      const { error } = await client.rpc('update_order_status_admin', {
        p_order_id: orderId,
        p_status: status
      });
      if (error) throw error;
      this.orders.update((list) => list.map((o) => (o.id === orderId ? { ...o, status } : o)));
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'No se pudo actualizar el estado del pedido.');
    } finally {
      this.busy.set(false);
    }
  }

  async updateOrderLogisticsMode(orderId: string, logisticsMode: LogisticsMode): Promise<void> {
    this.error.set(null);
    if (this.isDemoMode) {
      this.demo.superOrders.update((list) =>
        list.map((o) => (o.id === orderId ? { ...o, logistics_mode: logisticsMode } : o))
      );
      this.orders.set(this.demo.superOrders());
      return;
    }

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
      this.error.set(err instanceof Error ? err.message : 'No se pudo cambiar la modalidad logística.');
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

      if (this.isDemoMode) {
        const eligible = this.demo.superOrders().filter(
          (o) =>
            o.store_id === storeId &&
            o.status === 'ENTREGADO' &&
            !o.settlement_id &&
            o.created_at.slice(0, 10) >= periodStart &&
            o.created_at.slice(0, 10) <= periodEnd
        );

        if (!eligible.length) {
          this.error.set('No hay pedidos ENTREGADOS sin liquidar para esa tienda en el rango seleccionado.');
          return;
        }

        const totals = eligible.reduce(
          (acc, o) => ({
            gross: acc.gross + o.subtotal_cents,
            commission: acc.commission + o.commission_cents,
            shipping: acc.shipping + o.shipping_fee_cents,
            net: acc.net + o.net_to_store_cents
          }),
          { gross: 0, commission: 0, shipping: 0, net: 0 }
        );

        const settlementId = `set-demo-${Date.now()}`;
        const eligibleIds = new Set(eligible.map((o) => o.id));
        const newSettlement: SuperSettlementRow = {
          id: settlementId,
          store_id: storeId,
          period_start: periodStart,
          period_end: periodEnd,
          gross_cents: totals.gross,
          commission_cents: totals.commission,
          shipping_cents: totals.shipping,
          net_paid_cents: totals.net,
          status: 'PENDIENTE',
          paid_at: null,
          created_at: new Date().toISOString()
        };
        this.demo.superOrders.update((list) =>
          list.map((o) => (eligibleIds.has(o.id) ? { ...o, settlement_id: settlementId } : o))
        );
        this.demo.superSettlements.update((list) => [newSettlement, ...list]);
        await this.loadAll();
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
      this.error.set(err instanceof Error ? err.message : 'Error generando liquidación.');
    } finally {
      this.busy.set(false);
    }
  }

  async markSettlementPaid(settlementId: string): Promise<void> {
    const paidAt = new Date().toISOString();
    if (this.isDemoMode) {
      this.demo.superSettlements.update((list) =>
        list.map((s) => (s.id === settlementId ? { ...s, status: 'PAGADO', paid_at: paidAt } : s))
      );
      this.settlements.set(this.demo.superSettlements());
      return;
    }
    const client = await this.supabase.getClient();
    const { error } = await client
      .from('settlements')
      .update({ status: 'PAGADO', paid_at: paidAt })
      .eq('id', settlementId);
    if (error) {
      this.error.set(error.message);
      return;
    }
    this.settlements.update((list) =>
      list.map((s) => (s.id === settlementId ? { ...s, status: 'PAGADO', paid_at: paidAt } : s))
    );
  }
}
