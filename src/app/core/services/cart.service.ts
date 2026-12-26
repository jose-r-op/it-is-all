import { Injectable, computed, inject, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { CartItem, Product, cartItemKey } from '../models/product.model';
import { SupabaseService } from './supabase.service';

export const CART_STORAGE_KEY = 'clothing_store_cart_v1';
export const MAX_QTY_PER_ITEM = 99;
export const BASE_STORE_GROUP_KEY = '__base__';

export interface CartStoreGroup {
  key: string;
  storeId: string | null;
  storeName: string;
  storeSlug: string | null;
  isBaseStore: boolean;
  items: CartItem[];
  subtotal: number;
  shippingFee: number;
  total: number;
}

function isValidItem(value: unknown): value is CartItem {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<CartItem>;
  const p = v.product as Partial<Product> | undefined;
  return (
    typeof v.selectedSize === 'string' &&
    typeof v.quantity === 'number' &&
    Number.isInteger(v.quantity) &&
    v.quantity > 0 &&
    !!p &&
    typeof p.id === 'number' &&
    typeof p.name === 'string' &&
    typeof p.price === 'number' &&
    Number.isFinite(p.price) &&
    typeof p.imageUrl === 'string'
  );
}

@Injectable({ providedIn: 'root' })
export class CartService {
  private readonly supabase = inject(SupabaseService);

  private readonly _items = signal<CartItem[]>(this.restore());
  readonly items = this._items.asReadonly();

  /** Drawer del carrito abierto/cerrado. */
  readonly isOpen = signal(false);
  /** true mientras se verifica disponibilidad/precios con Supabase. */
  readonly isCartLoading = signal(false);
  /** Nombres de prendas eliminadas del carrito por no estar ya disponibles. */
  readonly removedNotice = signal<string[]>([]);
  /** Incrementa en cada adición (para animar el contador). */
  readonly addPulse = signal(0);

  readonly totalItems = computed(() => this._items().reduce((acc, i) => acc + i.quantity, 0));
  /** Subtotal de productos en el carrito (sin envíos). */
  readonly total = computed(() => this._items().reduce((acc, i) => acc + i.product.price * i.quantity, 0));
  readonly isEmpty = computed(() => this._items().length === 0);

  /** Agrupa el carrito único por tienda para identificar cada producto y calcular su envío. */
  readonly storeGroups = computed<CartStoreGroup[]>(() => {
    const groups = new Map<string, CartItem[]>();
    for (const item of this._items()) {
      const key = item.product.storeId ?? BASE_STORE_GROUP_KEY;
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }

    return Array.from(groups.entries()).map(([key, groupItems]) => {
      const sample = groupItems[0].product;
      const isBaseStore = !sample.storeId;
      const storeName = sample.storeName || environment.storeName;
      const subtotal = groupItems.reduce((acc, i) => acc + i.product.price * i.quantity, 0);
      const shippingCents = sample.storeShippingFeeCents ?? 0;
      const shippingFee = !isBaseStore && shippingCents > 0 ? Math.round(shippingCents / 100) : 0;

      return {
        key,
        storeId: sample.storeId ?? null,
        storeName,
        storeSlug: sample.storeSlug ?? null,
        isBaseStore,
        items: groupItems,
        subtotal,
        shippingFee,
        total: subtotal + shippingFee
      };
    });
  });

  readonly shippingTotal = computed(() => this.storeGroups().reduce((acc, g) => acc + g.shippingFee, 0));
  readonly grandTotal = computed(() => this.total() + this.shippingTotal());

  private refreshSeq = 0;

  constructor() {
    // Sincroniza entre pestañas abiertas de la tienda.
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === CART_STORAGE_KEY) this._items.set(this.restore());
      });
    }
  }

  subtotal(item: CartItem): number {
    return item.product.price * item.quantity;
  }

  addItem(product: Product, size: string, qty = 1): void {
    if (!product.available || !Number.isInteger(qty) || qty <= 0) return;
    const key = cartItemKey(product.id, size);
    const items = this._items();
    const existing = items.find((i) => i.key === key);
    const next = existing
      ? items.map((i) => (i.key === key ? { ...i, product, quantity: Math.min(MAX_QTY_PER_ITEM, i.quantity + qty) } : i))
      : [...items, { key, product, selectedSize: size, quantity: Math.min(MAX_QTY_PER_ITEM, qty) }];
    this.commit(next);
    this.addPulse.update((n) => n + 1);
  }

  updateQuantity(key: string, delta: number): void {
    const items = this._items();
    const item = items.find((i) => i.key === key);
    if (!item) return;
    const quantity = Math.min(MAX_QTY_PER_ITEM, item.quantity + delta);
    if (quantity <= 0) {
      this.removeItem(key);
      return;
    }
    this.commit(items.map((i) => (i.key === key ? { ...i, quantity } : i)));
  }

  removeItem(key: string): void {
    this.commit(this._items().filter((i) => i.key !== key));
  }

  clearCart(): void {
    this.commit([]);
    this.removedNotice.set([]);
  }

  open(): void {
    this.isOpen.set(true);
    void this.refreshFromServer();
  }

  close(): void {
    this.isOpen.set(false);
  }

  /**
   * Verifica con Supabase que las prendas sigan disponibles y actualiza precios/nombres/tiendas/envíos.
   * Las no disponibles se retiran del carrito y se avisa al cliente.
   */
  async refreshFromServer(): Promise<void> {
    const itemsSnapshot = this._items();
    const ids = itemsSnapshot.filter((i) => !i.product.uuid).map((i) => i.product.id);
    const uuids = itemsSnapshot.map((i) => i.product.uuid).filter((u): u is string => !!u);
    const trackedKeys = new Set(itemsSnapshot.map((i) => i.product.uuid ?? String(i.product.id)));
    if (!trackedKeys.size) return;
    const seq = ++this.refreshSeq;
    this.isCartLoading.set(true);
    try {
      const fresh = await this.supabase.fetchAvailableByIds(ids, uuids);
      if (fresh === null || seq !== this.refreshSeq) return; // sin verificación: conservar carrito
      const byKey = new Map(fresh.map((p) => [p.uuid ?? String(p.id), p]));
      const removed: string[] = [];
      // Usar el estado ACTUAL (el cliente pudo agregar prendas mientras tanto).
      const next: CartItem[] = [];
      for (const item of this._items()) {
        const lookup = item.product.uuid ?? String(item.product.id);
        const product = byKey.get(lookup);
        if (product) {
          next.push({
            ...item,
            product: {
              ...item.product,
              ...product,
              imageUrl: product.imageUrl || item.product.imageUrl,
              storeName: product.storeName ?? item.product.storeName,
              storeSlug: product.storeSlug ?? item.product.storeSlug,
              storeShippingFeeCents: product.storeShippingFeeCents ?? item.product.storeShippingFeeCents
            }
          });
        } else if (trackedKeys.has(lookup)) {
          const storeTag = item.product.storeName ? ` - ${item.product.storeName}` : '';
          removed.push(`${item.product.name} (${item.selectedSize}${storeTag})`);
        } else {
          next.push(item);
        }
      }
      this.commit(next);
      this.removedNotice.set(removed);
    } finally {
      if (seq === this.refreshSeq) this.isCartLoading.set(false);
    }
  }

  private commit(items: CartItem[]): void {
    this._items.set(items);
    this.persist(items);
  }

  private persist(items: CartItem[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      if (items.length) localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
      else localStorage.removeItem(CART_STORAGE_KEY);
    } catch {
      // Cuota llena o almacenamiento bloqueado (modo privado): el carrito sigue en memoria.
    }
  }

  private restore(): CartItem[] {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const merged = new Map<string, CartItem>();
      for (const entry of parsed) {
        if (!isValidItem(entry)) continue;
        const key = cartItemKey(entry.product.id, entry.selectedSize);
        const prev = merged.get(key);
        const quantity = Math.min(MAX_QTY_PER_ITEM, (prev?.quantity ?? 0) + entry.quantity);
        merged.set(key, { ...entry, key, quantity });
      }
      return Array.from(merged.values());
    } catch {
      return [];
    }
  }
}
