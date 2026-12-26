import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DEMO_PRODUCTS } from '../../core/data/demo-products';
import { Product } from '../../core/models/product.model';
import { CartService } from '../../core/services/cart.service';
import { CreatedStoreOrder, SupabaseService } from '../../core/services/supabase.service';
import { WhatsappService } from '../../core/services/whatsapp.service';
import { CartDrawerComponent } from './cart-drawer.component';

describe('CartDrawerComponent', () => {
  let fixture: ComponentFixture<CartDrawerComponent>;
  let cart: CartService;
  let openOrder: jasmine.Spy;
  let createPendingOrders: jasmine.Spy;
  let resolveFetch: (v: Product[] | null) => void;

  beforeEach(() => {
    localStorage.clear();
    openOrder = jasmine.createSpy('openOrder');
    createPendingOrders = jasmine.createSpy('createPendingOrders');
    TestBed.configureTestingModule({
      imports: [CartDrawerComponent],
      providers: [
        provideRouter([]),
        {
          provide: SupabaseService,
          useValue: {
            fetchAvailableByIds: () => new Promise<Product[] | null>((r) => (resolveFetch = r)),
            createPendingOrders
          }
        },
        {
          provide: WhatsappService,
          useValue: {
            generateOrderCode: () => 'ORD-261226-ABC123',
            openOrder
          }
        }
      ]
    });
    cart = TestBed.inject(CartService);
    fixture = TestBed.createComponent(CartDrawerComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    localStorage.clear();
    document.body.style.overflow = '';
  });

  const el = () => fixture.nativeElement as HTMLElement;

  it('shows cart skeletons while verifying with Supabase, then the items', fakeAsync(() => {
    cart.addItem(DEMO_PRODUCTS[0], 'M', 2);
    cart.open();
    fixture.detectChanges();
    expect(el().querySelectorAll('app-cart-item-skeleton').length).toBe(1);
    expect(el().querySelector('app-cart-summary-skeleton')).not.toBeNull();

    resolveFetch([DEMO_PRODUCTS[0]]);
    tick();
    fixture.detectChanges();
    expect(el().querySelector('app-cart-item-skeleton')).toBeNull();
    expect(el().textContent).toContain(DEMO_PRODUCTS[0].name);
    expect(el().textContent).toContain('TALLA: M');
  }));

  it('does not open WhatsApp when required fields are missing', fakeAsync(() => {
    cart.addItem(DEMO_PRODUCTS[0], 'M', 1);
    cart.open();
    resolveFetch([DEMO_PRODUCTS[0]]);
    tick();
    fixture.componentInstance.submit();
    fixture.detectChanges();
    expect(openOrder).not.toHaveBeenCalled();
    expect(el().textContent).toContain('Por favor completa todos los campos requeridos');
  }));

  it('opens WhatsApp with form data, items and total when valid', fakeAsync(() => {
    cart.addItem(DEMO_PRODUCTS[0], 'M', 2);
    cart.open();
    resolveFetch([DEMO_PRODUCTS[0]]);
    tick();
    const c = fixture.componentInstance;
    c.form.setValue({
      customerName: 'Ana',
      contactPhone: '3001234567',
      address: 'Calle 1 # 2-3',
      city: '',
      paymentMethod: c.paymentMethods[0],
      notes: ''
    });
    c.submit();
    expect(openOrder).toHaveBeenCalledTimes(1);
    const [form, items, total] = openOrder.calls.mostRecent().args;
    expect(form.customerName).toBe('Ana');
    expect(items.length).toBe(1);
    expect(total).toBe(DEMO_PRODUCTS[0].price * 2);
    expect(c.orderSent()).toBeTrue();
  }));

  it('displays unified multi-store cart sections, adds store shipping and passes per-store order codes', fakeAsync(() => {
    const p1: Product = {
      ...DEMO_PRODUCTS[0],
      id: 1001,
      uuid: '11111111-1111-1111-1111-111111111101',
      storeId: 'store-1',
      storeSlug: 'nocturne',
      storeName: 'NOCTURNE STUDIO',
      storeShippingFeeCents: 1200000,
      price: 200000
    };
    const p2: Product = {
      ...DEMO_PRODUCTS[1],
      id: 1002,
      uuid: '11111111-1111-1111-1111-111111111102',
      storeId: 'store-2',
      storeSlug: 'aura',
      storeName: 'AURA PARFUM',
      storeShippingFeeCents: 1500000,
      price: 150000
    };

    cart.addItem(p1, 'M', 1);
    cart.addItem(p2, '100ml', 1);
    cart.open();
    resolveFetch([p1, p2]);
    tick();
    fixture.detectChanges();

    expect(el().textContent).toContain('NOCTURNE STUDIO');
    expect(el().textContent).toContain('AURA PARFUM');

    const created: CreatedStoreOrder[] = [
      {
        storeId: 'store-1',
        storeName: 'NOCTURNE STUDIO',
        orderId: 'o1',
        orderCode: 'ORD-261226-ABC123-1',
        subtotalCop: 200000,
        shippingFeeCop: 12000,
        totalCop: 212000
      },
      {
        storeId: 'store-2',
        storeName: 'AURA PARFUM',
        orderId: 'o2',
        orderCode: 'ORD-261226-ABC123-2',
        subtotalCop: 150000,
        shippingFeeCop: 15000,
        totalCop: 165000
      }
    ];
    createPendingOrders.and.resolveTo(created);

    const c = fixture.componentInstance;
    c.form.setValue({
      customerName: 'Ana',
      contactPhone: '3001234567',
      address: 'Calle 1 # 2-3',
      city: 'Bogotá',
      paymentMethod: c.paymentMethods[0],
      notes: ''
    });
    c.submit();
    tick();

    expect(createPendingOrders).toHaveBeenCalledTimes(1);
    expect(openOrder).toHaveBeenCalledTimes(1);
    const [, , total, meta] = openOrder.calls.mostRecent().args;
    expect(total).toBe(377000);
    expect(meta.shippingTotal).toBe(27000);
    expect(meta.storeOrders.length).toBe(2);
    expect(c.orderSent()).toBeTrue();
  }));
});
