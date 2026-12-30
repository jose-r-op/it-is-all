import { Injectable, isDevMode, signal } from '@angular/core';
import { MultiProductRow, StoreProfile } from '../models/store.model';
import { StoreOrderRow, StoreSettlementRow } from './store-admin.service';
import { SuperOrderRow, SuperSettlementRow } from './super-admin.service';

export type DemoRole = 'super_admin' | 'store_admin' | null;

const DEMO_STORES: StoreProfile[] = [
  {
    id: 'demo-store-1',
    slug: 'nocturne-studio',
    name: 'NOCTURNE STUDIO',
    badgeLabel: 'NOCTURNE',
    description: 'Prendas heavyweight y siluetas darkwear diseñadas en tirajes limitados.',
    styleTag: 'DARK / GÓTICO',
    accentPreset: 'chrome',
    logoUrl: '/assets/products/product-1.jpeg',
    bannerUrl: '/assets/products/product-5.jpeg',
    commissionBps: 1000,
    shippingFeeCents: 1200000,
    settlementCycle: 'weekly',
    logisticsMode: 'LOGISTICA_PROPIA',
    isActive: true
  },
  {
    id: 'demo-store-2',
    slug: 'aura-parfum',
    name: 'AURA PARFUM',
    badgeLabel: 'AURA PARFUM',
    description: 'Alta perfumería árabe y nicho con extracción EDP de larga fijación.',
    styleTag: 'PERFUMERÍA',
    accentPreset: 'champagne',
    logoUrl: '/assets/products/product-4.jpeg',
    bannerUrl: '/assets/products/product-9.jpeg',
    commissionBps: 1200,
    shippingFeeCents: 1200000,
    settlementCycle: 'biweekly',
    logisticsMode: 'LOGISTICA_TIENDA',
    isActive: true
  },
  {
    id: 'demo-store-3',
    slug: 'chronos-vault',
    name: 'CHRONOS VAULT',
    badgeLabel: 'CHRONOS',
    description: 'Relojería sobria en acero 316L y cristal zafiro para uso diario y ejecutivo.',
    styleTag: 'RELOJERÍA',
    accentPreset: 'steel_blue',
    logoUrl: '/assets/products/product-8.jpeg',
    bannerUrl: '/assets/products/product-12.jpeg',
    commissionBps: 800,
    shippingFeeCents: 1500000,
    settlementCycle: 'direct',
    logisticsMode: 'LOGISTICA_PROPIA',
    isActive: true
  }
];

const DEMO_MT_PRODUCTS: Array<MultiProductRow & { imageUrl: string }> = [
  {
    id: '11111111-1111-1111-1111-111111111101',
    store_id: 'demo-store-1',
    category: 'ropa',
    name: 'CHAQUETA OVERSIZE NOCTURNE',
    description: 'Algodón pesado 480GSM con corte drop-shoulder.',
    price_cents: 26500000,
    stock: 1,
    stock_type: 'EN_SITIO',
    delivery_time: 'Entrega inmediata (1 prenda única)',
    attributes: { sizes: ['S', 'M', 'L', 'XL'], fit: 'Oversize' },
    is_active: true,
    featured: true,
    created_at: '2026-12-20T10:00:00Z',
    imageUrl: '/assets/products/product-5.jpeg'
  },
  {
    id: '11111111-1111-1111-1111-111111111102',
    store_id: 'demo-store-2',
    category: 'lociones',
    name: 'AURA OUD NOIR 100ML',
    description: 'Notas de oud ahumado, ámbar oscuro y pimienta negra.',
    price_cents: 18500000,
    stock: 0,
    stock_type: 'BAJO_PEDIDO',
    delivery_time: 'Bajo pedido · 2 a 4 días hábiles',
    attributes: { volume_ml: 100, concentration: 'EDP', sizes: ['100ml EDP'] },
    is_active: true,
    featured: true,
    created_at: '2026-12-21T10:00:00Z',
    imageUrl: '/assets/products/product-4.jpeg'
  },
  {
    id: '11111111-1111-1111-1111-111111111103',
    store_id: 'demo-store-3',
    category: 'relojes',
    name: 'CHRONOS STEALTH 42MM',
    description: 'Caja en acero cepillado negro mate y cristal zafiro.',
    price_cents: 42000000,
    stock: 0,
    stock_type: 'BAJO_PEDIDO',
    delivery_time: 'Bajo pedido · 2 a 3 días hábiles',
    attributes: { diameter_mm: 42, material: 'Acero 316L', water_resistance: '10ATM', sizes: ['42mm'] },
    is_active: true,
    featured: true,
    created_at: '2026-12-22T10:00:00Z',
    imageUrl: '/assets/products/product-8.jpeg'
  }
];

@Injectable({ providedIn: 'root' })
export class DevDemoService {
  readonly enabled = isDevMode();
  readonly activeRole = signal<DemoRole>(null);

  readonly stores = signal<StoreProfile[]>([...DEMO_STORES]);
  readonly mtProducts = signal<Array<MultiProductRow & { imageUrl: string }>>([...DEMO_MT_PRODUCTS]);

  readonly superOrders = signal<SuperOrderRow[]>([
    {
      id: 'ord-demo-1',
      order_code: 'ORD-261224-A1B2C3',
      store_id: 'demo-store-1',
      customer_name: 'Carlos Mendoza',
      customer_phone: '3001112233',
      shipping_address: 'Cra 43A # 10-20',
      city: 'Medellín',
      subtotal_cents: 26500000,
      commission_cents: 2650000,
      shipping_fee_cents: 1200000,
      net_to_store_cents: 23850000,
      status: 'PENDIENTE',
      logistics_mode: 'LOGISTICA_PROPIA',
      settlement_id: null,
      created_at: '2026-12-24T18:00:00Z'
    },
    {
      id: 'ord-demo-3',
      order_code: 'ORD-261225-P7Q8R9',
      store_id: 'demo-store-1',
      customer_name: 'Sofía Ramírez',
      customer_phone: '3159998877',
      shipping_address: 'Calle 33 # 65-12',
      city: 'Medellín',
      subtotal_cents: 26500000,
      commission_cents: 2650000,
      shipping_fee_cents: 0,
      net_to_store_cents: 23850000,
      status: 'PENDIENTE',
      logistics_mode: 'LOGISTICA_TIENDA',
      settlement_id: null,
      created_at: '2026-12-25T16:30:00Z'
    },
    {
      id: 'ord-demo-2',
      order_code: 'ORD-261224-Z9Y8X7',
      store_id: 'demo-store-2',
      customer_name: 'Laura Gómez',
      customer_phone: '3104445566',
      shipping_address: 'Calle 85 # 15-40',
      city: 'Bogotá',
      subtotal_cents: 18500000,
      commission_cents: 2220000,
      shipping_fee_cents: 1200000,
      net_to_store_cents: 16280000,
      status: 'ENTREGADO',
      logistics_mode: 'LOGISTICA_TIENDA',
      settlement_id: 'set-demo-1',
      created_at: '2026-12-22T15:00:00Z'
    }
  ]);

  readonly superSettlements = signal<SuperSettlementRow[]>([
    {
      id: 'set-demo-1',
      store_id: 'demo-store-2',
      period_start: '2026-12-15',
      period_end: '2026-12-24',
      gross_cents: 18500000,
      commission_cents: 2220000,
      shipping_cents: 1200000,
      net_paid_cents: 16280000,
      status: 'PENDIENTE',
      paid_at: null,
      created_at: '2026-12-24T20:00:00Z'
    }
  ]);

  activateDemoRole(role: Exclude<DemoRole, null>): void {
    if (!this.enabled) return;
    this.activeRole.set(role);
  }

  clearDemoRole(): void {
    this.activeRole.set(null);
  }

  getStoreOrdersForDemo(): StoreOrderRow[] {
    return this.superOrders()
      .filter((o) => o.store_id === 'demo-store-1')
      .map((o) => ({
        id: o.id,
        order_code: o.order_code,
        customer_name: o.customer_name,
        customer_phone: o.customer_phone,
        city: o.city,
        subtotal_cents: o.subtotal_cents,
        commission_cents: o.commission_cents,
        shipping_fee_cents: o.shipping_fee_cents,
        net_to_store_cents: o.net_to_store_cents,
        status: o.status,
        logistics_mode: o.logistics_mode,
        created_at: o.created_at
      }));
  }

  getStoreSettlementsForDemo(): StoreSettlementRow[] {
    return this.superSettlements()
      .filter((s) => s.store_id === 'demo-store-1')
      .map((s) => ({
        id: s.id,
        period_start: s.period_start,
        period_end: s.period_end,
        gross_cents: s.gross_cents,
        commission_cents: s.commission_cents,
        shipping_cents: s.shipping_cents,
        net_paid_cents: s.net_paid_cents,
        status: s.status,
        paid_at: s.paid_at
      }));
  }
}
