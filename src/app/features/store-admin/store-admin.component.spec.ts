import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MultiProductRow, ProductMediaItem, StoreProfile } from '../../core/models/store.model';
import { MediaCompressionService } from '../../core/services/media-compression.service';
import {
  StoreAdminService,
  StoreOrderRow,
  StoreSettlementRow
} from '../../core/services/store-admin.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { StoreAdminComponent } from './store-admin.component';

describe('StoreAdminComponent', () => {
  let fixture: ComponentFixture<StoreAdminComponent>;
  let component: StoreAdminComponent;
  let mockAdmin: {
    storeId: ReturnType<typeof signal<string | null>>;
    storeProfile: ReturnType<typeof signal<StoreProfile | null>>;
    managedAsSuperAdmin: ReturnType<typeof signal<boolean>>;
    products: ReturnType<typeof signal<MultiProductRow[]>>;
    mediaByProduct: ReturnType<typeof signal<Record<string, ProductMediaItem[]>>>;
    orders: ReturnType<typeof signal<StoreOrderRow[]>>;
    settlements: ReturnType<typeof signal<StoreSettlementRow[]>>;
    loading: ReturnType<typeof signal<boolean>>;
    saving: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | null>>;
    loadDashboard: jasmine.Spy;
    createProduct: jasmine.Spy;
    toggleProductActive: jasmine.Spy;
    updateStock: jasmine.Spy;
    manageOwnLogisticsOrder: jasmine.Spy;
    updateStoreBadgeLabel: jasmine.Spy;
    importProductsFromRows: jasmine.Spy;
  };

  beforeEach(async () => {
    mockAdmin = {
      storeId: signal<string | null>('s-1'),
      storeProfile: signal<StoreProfile | null>({
        id: 's-1',
        slug: 'urban-co',
        name: 'Urban Co',
        badgeLabel: 'URBAN',
        description: null,
        styleTag: 'URBANO',
        accentPreset: 'chrome',
        logoUrl: null,
        bannerUrl: null,
        commissionBps: 1000,
        shippingFeeCents: 1200000,
        settlementCycle: 'weekly',
        logisticsMode: 'LOGISTICA_PROPIA',
        isOwnStore: false,
        isActive: true
      }),
      managedAsSuperAdmin: signal(false),
      products: signal<MultiProductRow[]>([]),
      mediaByProduct: signal<Record<string, ProductMediaItem[]>>({}),
      orders: signal<StoreOrderRow[]>([]),
      settlements: signal<StoreSettlementRow[]>([]),
      loading: signal(false),
      saving: signal(false),
      error: signal<string | null>(null),
      loadDashboard: jasmine.createSpy('loadDashboard').and.resolveTo(),
      createProduct: jasmine.createSpy('createProduct').and.resolveTo(),
      toggleProductActive: jasmine.createSpy('toggleProductActive').and.resolveTo(),
      updateStock: jasmine.createSpy('updateStock').and.resolveTo(),
      manageOwnLogisticsOrder: jasmine.createSpy('manageOwnLogisticsOrder').and.resolveTo(),
      updateStoreBadgeLabel: jasmine.createSpy('updateStoreBadgeLabel').and.resolveTo(),
      importProductsFromRows: jasmine.createSpy('importProductsFromRows').and.resolveTo(2)
    };

    await TestBed.configureTestingModule({
      imports: [StoreAdminComponent],
      providers: [
        provideRouter([]),
        { provide: StoreAdminService, useValue: mockAdmin },
        { provide: MediaCompressionService, useValue: { validateVideoDuration: jasmine.createSpy().and.resolveTo(3000) } },
        { provide: SupabaseService, useValue: { signOut: jasmine.createSpy('signOut').and.resolveTo() } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(StoreAdminComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('displays the prominent Importar Excel / Sheets (.csv) button and opens the import panel', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Importar Excel / Sheets (.csv)');
    expect(component.importPanelOpen()).toBeFalse();

    component.openImportPanel();
    fixture.detectChanges();
    expect(component.importPanelOpen()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Seleccionar archivo .CSV');
  });

  it('computes accurate Store vs Platform profit stats without ghost store-shipping percentages', () => {
    mockAdmin.orders.set([
      {
        id: 'o-1',
        order_code: 'ORD-1',
        customer_name: 'Carlos',
        customer_phone: '3001112233',
        city: 'Bogotá',
        subtotal_cents: 15000000, // $150.000
        commission_cents: 1500000, // $15.000
        shipping_fee_cents: 1200000, // $12.000 (propia)
        net_to_store_cents: 13500000, // $135.000
        status: 'ENTREGADO',
        logistics_mode: 'LOGISTICA_PROPIA',
        created_at: '2026-12-30T10:00:00Z'
      },
      {
        id: 'o-2',
        order_code: 'ORD-2',
        customer_name: 'Maria',
        customer_phone: '3004445566',
        city: 'Bogotá',
        subtotal_cents: 10000000, // $100.000
        commission_cents: 1000000, // $10.000
        shipping_fee_cents: 1200000, // $12.000 (propia)
        net_to_store_cents: 9000000, // $90.000
        status: 'CONFIRMADO',
        logistics_mode: 'LOGISTICA_PROPIA',
        created_at: '2026-12-30T12:00:00Z'
      },
      {
        id: 'o-3',
        order_code: 'ORD-3',
        customer_name: 'Pendiente',
        customer_phone: '3007778899',
        city: 'Bogotá',
        subtotal_cents: 8000000,
        commission_cents: 800000,
        shipping_fee_cents: 1200000,
        net_to_store_cents: 7200000,
        status: 'PENDIENTE',
        logistics_mode: 'LOGISTICA_PROPIA',
        created_at: '2026-12-30T14:00:00Z'
      }
    ]);

    mockAdmin.settlements.set([
      {
        id: 'set-1',
        period_start: '2026-12-01',
        period_end: '2026-12-30',
        gross_cents: 15000000,
        commission_cents: 1500000,
        shipping_cents: 1200000,
        net_paid_cents: 13500000,
        status: 'PAGADO',
        paid_at: '2026-12-30T16:00:00Z'
      }
    ]);

    const stats = component.financeStats();
    expect(stats.confirmedCount).toBe(2);
    expect(stats.grossCents).toBe(25000000);
    expect(stats.storeNetCents).toBe(22500000);
    expect(stats.commissionCents).toBe(2500000);
    expect(stats.ownLogisticsShippingCents).toBe(2400000);
    expect(stats.platformTotalCents).toBe(4900000);
    expect(stats.paidSettlementsCents).toBe(13500000);
    expect(stats.pendingBalanceCents).toBe(9000000);
    expect(stats.deliveryRatePct).toBe(50);
    expect(stats.pendingOrdersCount).toBe(1);
    expect(stats.barStoreShippingPct).toBe(0);
    expect(stats.barStorePct + stats.barCommissionPct + stats.barOwnShippingPct).toBe(100);

    const bars = component.dailyProfitBars();
    expect(bars.length).toBe(1);
    expect(bars[0].storeNetCents).toBe(22500000);
    expect(bars[0].platformCents).toBe(4900000);
  });
});
