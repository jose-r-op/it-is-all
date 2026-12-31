import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { StoreProfile } from '../../core/models/store.model';
import {
  StoreSaleRow,
  SuperAdminService,
  SuperOrderRow,
  SuperSettlementRow
} from '../../core/services/super-admin.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { SuperAdminComponent } from './super-admin.component';

function makeStore(overrides: Partial<StoreProfile>): StoreProfile {
  return {
    id: 'store-1',
    slug: 'tienda-aliada',
    name: 'Tienda Aliada',
    badgeLabel: null,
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
    isActive: true,
    ...overrides
  };
}

describe('SuperAdminComponent', () => {
  let fixture: ComponentFixture<SuperAdminComponent>;
  let component: SuperAdminComponent;
  let mockSuperAdmin: {
    stores: ReturnType<typeof signal<StoreProfile[]>>;
    orders: ReturnType<typeof signal<SuperOrderRow[]>>;
    sales: ReturnType<typeof signal<StoreSaleRow[]>>;
    settlements: ReturnType<typeof signal<SuperSettlementRow[]>>;
    loading: ReturnType<typeof signal<boolean>>;
    busy: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | null>>;
    successNotice: ReturnType<typeof signal<string | null>>;
    loadAll: jasmine.Spy;
    activateOfficialOwnStore: jasmine.Spy;
    createStore: jasmine.Spy;
    updateStore: jasmine.Spy;
    toggleStoreActive: jasmine.Spy;
    deleteStore: jasmine.Spy;
    confirmOrderAtomic: jasmine.Spy;
    updateOrderStatus: jasmine.Spy;
    updateOrderLogisticsMode: jasmine.Spy;
    generateSettlement: jasmine.Spy;
    markSettlementPaid: jasmine.Spy;
  };

  beforeEach(async () => {
    mockSuperAdmin = {
      stores: signal<StoreProfile[]>([]),
      orders: signal<SuperOrderRow[]>([]),
      sales: signal<StoreSaleRow[]>([]),
      settlements: signal<SuperSettlementRow[]>([]),
      loading: signal(false),
      busy: signal(false),
      error: signal<string | null>(null),
      successNotice: signal<string | null>(null),
      loadAll: jasmine.createSpy('loadAll').and.resolveTo(),
      activateOfficialOwnStore: jasmine.createSpy('activateOfficialOwnStore').and.resolveTo(null),
      createStore: jasmine.createSpy('createStore').and.resolveTo(true),
      updateStore: jasmine.createSpy('updateStore').and.resolveTo(true),
      toggleStoreActive: jasmine.createSpy('toggleStoreActive').and.resolveTo(),
      deleteStore: jasmine.createSpy('deleteStore').and.resolveTo(true),
      confirmOrderAtomic: jasmine.createSpy('confirmOrderAtomic').and.resolveTo(),
      updateOrderStatus: jasmine.createSpy('updateOrderStatus').and.resolveTo(),
      updateOrderLogisticsMode: jasmine.createSpy('updateOrderLogisticsMode').and.resolveTo(),
      generateSettlement: jasmine.createSpy('generateSettlement').and.resolveTo(),
      markSettlementPaid: jasmine.createSpy('markSettlementPaid').and.resolveTo()
    };

    await TestBed.configureTestingModule({
      imports: [SuperAdminComponent],
      providers: [
        provideRouter([]),
        { provide: SuperAdminService, useValue: mockSuperAdmin },
        { provide: SupabaseService, useValue: { signOut: jasmine.createSpy('signOut').and.resolveTo() } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(SuperAdminComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('defaults to Mi Tienda (IT IS ALL) tab and shows activation CTA when no own store exists', () => {
    expect(component.activeTab()).toBe('my_store');
    expect(component.managedStore()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Activar Mi Tienda Oficial IT IS ALL');
  });

  it('shows visible validation errors inside the Create Store modal for missing fields', async () => {
    component.openCreateModal(false);
    fixture.detectChanges();

    await component.submitStore();
    fixture.detectChanges();
    expect(component.modalError()).toContain('Nombre comercial');
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain('Nombre comercial');

    component.storeName = 'Nueva Tienda';
    component.adminEmail = 'correo-invalido';
    await component.submitStore();
    expect(component.modalError()).toContain('correo electrónico válido');

    component.adminEmail = 'tienda@test.com';
    component.adminPassword = '123';
    await component.submitStore();
    expect(component.modalError()).toContain('mínimo 8 caracteres');
    expect(mockSuperAdmin.createStore).not.toHaveBeenCalled();
  });

  it('allows creating an own store with 0% commission and without admin email/password', async () => {
    component.openCreateModal(true);
    component.storeName = 'IT IS ALL';
    await component.submitStore();

    expect(component.modalError()).toBeNull();
    expect(mockSuperAdmin.createStore).toHaveBeenCalledWith(
      jasmine.objectContaining({
        name: 'IT IS ALL',
        isOwnStore: true,
        commissionPct: 0
      })
    );
  });

  it('computes globalProfitStats separating own store profit, ally commission, own shipping, and ally net', () => {
    const ownStore = makeStore({ id: 's-own', slug: 'it-is-all', name: 'IT IS ALL', isOwnStore: true, commissionBps: 0 });
    const allyStore = makeStore({ id: 's-ally', slug: 'urban-co', name: 'Urban Co', isOwnStore: false, commissionBps: 1000 });
    mockSuperAdmin.stores.set([ownStore, allyStore]);

    mockSuperAdmin.sales.set([
      {
        id: 'sale-1',
        order_id: 'ord-1',
        order_code: 'ORD-261231-AAA111',
        store_id: 's-own',
        store_name: 'IT IS ALL',
        customer_name: 'Ana',
        items_snapshot: [],
        gross_cents: 20000000, // $200.000
        commission_cents: 0,
        shipping_fee_cents: 1200000, // $12.000 (propia)
        net_to_store_cents: 20000000,
        logistics_mode: 'LOGISTICA_PROPIA',
        sale_status: 'ENTREGADA',
        confirmed_by_role: 'super_admin',
        confirmed_at: '2026-12-30T10:00:00Z'
      },
      {
        id: 'sale-2',
        order_id: 'ord-2',
        order_code: 'ORD-261231-BBB222',
        store_id: 's-ally',
        store_name: 'Urban Co',
        customer_name: 'Luis',
        items_snapshot: [],
        gross_cents: 10000000, // $100.000
        commission_cents: 1000000, // $10.000
        shipping_fee_cents: 1200000, // $12.000 (propia)
        net_to_store_cents: 9000000, // $90.000
        logistics_mode: 'LOGISTICA_PROPIA',
        sale_status: 'CONFIRMADA',
        confirmed_by_role: 'super_admin',
        confirmed_at: '2026-12-30T12:00:00Z'
      },
      {
        id: 'sale-3',
        order_id: 'ord-3',
        order_code: 'ORD-261231-CCC333',
        store_id: 's-ally',
        store_name: 'Urban Co',
        customer_name: 'Cancelado',
        items_snapshot: [],
        gross_cents: 5000000,
        commission_cents: 500000,
        shipping_fee_cents: 1200000,
        net_to_store_cents: 4500000,
        logistics_mode: 'LOGISTICA_PROPIA',
        sale_status: 'ANULADA',
        confirmed_by_role: 'super_admin',
        confirmed_at: '2026-12-30T13:00:00Z'
      }
    ]);

    const stats = component.globalProfitStats();
    expect(stats.salesCount).toBe(2);
    expect(stats.grossCents).toBe(30000000);
    expect(stats.ownStoreNetCents).toBe(20000000);
    expect(stats.allyCommissionCents).toBe(1000000);
    expect(stats.ownLogisticsShippingCents).toBe(2400000);
    expect(stats.myTotalProfitCents).toBe(23400000); // $200k + $10k + $24k
    expect(stats.alliesNetCents).toBe(9000000); // $90k
    expect(stats.deliveredPct).toBe(50);
    expect(stats.barStoreShippingPct).toBe(0);

    const breakdown = component.storeProfitBreakdown();
    expect(breakdown.length).toBe(2);
    expect(breakdown[0].storeId).toBe('s-own');
    expect(breakdown[0].myProfitCents).toBe(21200000);
    expect(breakdown[1].storeId).toBe('s-ally');
    expect(breakdown[1].storeNetCents).toBe(9000000);
    expect(breakdown[1].myProfitCents).toBe(2200000);
  });

  it('requires inline confirmation before deleting a store', async () => {
    const store = makeStore({ id: 's-del', name: 'Tienda Prueba' });
    mockSuperAdmin.stores.set([store]);

    component.requestDeleteStore(store);
    expect(component.confirmDeleteStore()?.id).toBe('s-del');
    expect(mockSuperAdmin.deleteStore).not.toHaveBeenCalled();

    await component.confirmAndDeleteStore(store);
    expect(mockSuperAdmin.deleteStore).toHaveBeenCalledWith(store);
    expect(component.confirmDeleteStore()).toBeNull();
  });
});
