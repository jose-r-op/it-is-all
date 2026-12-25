import { Injectable, inject, signal } from '@angular/core';
import {
  OrderStatus,
  SettlementCycle,
  StoreAccentPreset,
  StoreProfile,
  StoreRow,
  StoreStyleTag,
  mapStoreRow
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
  slug: string;
  name: string;
  styleTag: StoreStyleTag;
  accentPreset: StoreAccentPreset;
  commissionPct: number;
  shippingFeeCop: number;
  settlementCycle: SettlementCycle;
  logoUrl?: string;
  bannerUrl?: string;
}

const STORE_COLUMNS =
  'id, slug, name, style_tag, accent_preset, logo_url, banner_url, commission_bps, shipping_fee_cents, settlement_cycle, is_active, created_at';
const ORDER_COLUMNS =
  'id, order_code, store_id, customer_name, customer_phone, shipping_address, city, subtotal_cents, commission_cents, shipping_fee_cents, net_to_store_cents, status, created_at';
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
        client.from('stores').select(STORE_COLUMNS).order('created_at', { ascending: false }).limit(101),
        client.from('orders').select(ORDER_COLUMNS).order('created_at', { ascending: false }).limit(101),
        client.from('settlements').select(SETTLEMENT_COLUMNS).order('created_at', { ascending: false }).limit(51)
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

    if (this.isDemoMode) {
      const cleanSlug = input.slug
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const newStore: StoreProfile = {
        id: `demo-${Date.now()}`,
        slug: cleanSlug,
        name: input.name.trim(),
        styleTag: input.styleTag,
        accentPreset: input.accentPreset,
        logoUrl: input.logoUrl?.trim() || '/assets/products/product-1.jpeg',
        bannerUrl: input.bannerUrl?.trim() || '/assets/products/product-5.jpeg',
        commissionBps: Math.round(Math.max(0, Math.min(50, input.commissionPct)) * 100),
        shippingFeeCents: Math.round(Math.max(0, input.shippingFeeCop) * 100),
        settlementCycle: input.settlementCycle,
        isActive: true
      };
      this.demo.stores.update((list) => [newStore, ...list]);
      await this.loadAll();
      this.busy.set(false);
      return;
    }

    try {
      const client = await this.supabase.getClient();
      const cleanSlug = input.slug
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');

      const { error } = await client.from('stores').insert({
        slug: cleanSlug,
        name: input.name.trim(),
        style_tag: input.styleTag,
        accent_preset: input.accentPreset,
        commission_bps: Math.round(Math.max(0, Math.min(50, input.commissionPct)) * 100),
        shipping_fee_cents: Math.round(Math.max(0, input.shippingFeeCop) * 100),
        settlement_cycle: input.settlementCycle,
        logo_url: input.logoUrl?.trim() || null,
        banner_url: input.bannerUrl?.trim() || null,
        is_active: true
      });

      if (error) throw error;
      await this.loadAll();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'No se pudo crear la tienda.');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleStoreActive(store: StoreProfile): Promise<void> {
    if (this.isDemoMode) {
      this.demo.stores.update((list) =>
        list.map((s) => (s.id === store.id ? { ...s, isActive: !s.isActive } : s))
      );
      this.stores.set(this.demo.stores());
      return;
    }
    const client = await this.supabase.getClient();
    const { error } = await client
      .from('stores')
      .update({ is_active: !store.isActive })
      .eq('id', store.id);
    if (error) {
      this.error.set(error.message);
      return;
    }
    this.stores.update((list) =>
      list.map((s) => (s.id === store.id ? { ...s, isActive: !s.isActive } : s))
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
    if (this.isDemoMode) {
      this.demo.superOrders.update((list) =>
        list.map((o) => (o.id === orderId ? { ...o, status } : o))
      );
      this.orders.set(this.demo.superOrders());
      return;
    }
    const client = await this.supabase.getClient();
    const { error } = await client.from('orders').update({ status }).eq('id', orderId);
    if (error) {
      this.error.set(error.message);
      return;
    }

    if (status === 'RECOGIDO_EN_TIENDA') {
      await client
        .from('shipments')
        .update({ picked_up_at: new Date().toISOString() })
        .eq('order_id', orderId);
    } else if (status === 'ENTREGADO') {
      await client
        .from('shipments')
        .update({ delivered_at: new Date().toISOString() })
        .eq('order_id', orderId);
    }

    this.orders.update((list) => list.map((o) => (o.id === orderId ? { ...o, status } : o)));
  }

  async generateSettlement(storeId: string, periodStart: string, periodEnd: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const eligible = this.orders().filter(
        (o) =>
          o.store_id === storeId &&
          o.status === 'ENTREGADO' &&
          o.created_at.slice(0, 10) >= periodStart &&
          o.created_at.slice(0, 10) <= periodEnd
      );

      if (!eligible.length) {
        this.error.set('No hay pedidos ENTREGADOS para esa tienda en el rango seleccionado.');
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

      if (this.isDemoMode) {
        const newSettlement: SuperSettlementRow = {
          id: `set-demo-${Date.now()}`,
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
        this.demo.superSettlements.update((list) => [newSettlement, ...list]);
        await this.loadAll();
        return;
      }

      const client = await this.supabase.getClient();
      const { error } = await client.from('settlements').insert({
        store_id: storeId,
        period_start: periodStart,
        period_end: periodEnd,
        gross_cents: totals.gross,
        commission_cents: totals.commission,
        shipping_cents: totals.shipping,
        net_paid_cents: totals.net,
        status: 'PENDIENTE'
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
