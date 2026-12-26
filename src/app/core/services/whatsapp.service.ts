import { Injectable } from '@angular/core';
import { environment } from '../../../environments/environment';
import { CartItem, OrderCheckoutForm } from '../models/product.model';
import { formatPrice } from '../utils/format-price';

/** Elimina saltos de línea / espacios repetidos para que el usuario no rompa el formato del mensaje. */
function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

export interface StoreOrderBreakdown {
  storeId?: string | null;
  storeName: string;
  orderCode?: string;
  shippingFee?: number;
}

export interface WhatsappOrderMeta {
  orderCode?: string;
  storeName?: string;
  shippingTotal?: number;
  storeOrders?: StoreOrderBreakdown[];
}

interface GroupedMessageSection {
  key: string;
  storeName: string;
  orderCode?: string;
  shippingFee: number;
  items: CartItem[];
}

@Injectable({ providedIn: 'root' })
export class WhatsappService {
  /** Número destino con solo dígitos (wa.me no acepta +, espacios ni guiones). */
  get targetNumber(): string {
    return environment.whatsappNumber.replace(/\D/g, '');
  }

  /** Genera código único ORD-YYMMDD-XXXXXX para trazabilidad logística centralizada. */
  generateOrderCode(date: Date = new Date()): string {
    const yy = String(date.getFullYear()).slice(-2);
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let rand = '';

    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(6);
      crypto.getRandomValues(bytes);
      for (const b of bytes) rand += alphabet[b % alphabet.length];
    } else {
      rand = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0');
    }

    return `ORD-${yy}${mm}${dd}-${rand}`;
  }

  buildMessage(
    form: OrderCheckoutForm,
    items: CartItem[],
    total: number,
    meta?: WhatsappOrderMeta
  ): string {
    const city = clean(form.city);
    const notes = clean(form.notes);
    const sections = this.groupItemsByStore(items, meta);
    const isMultiSection = sections.length > 1;
    const storeLabel = isMultiSection
      ? environment.storeName
      : clean(meta?.storeName) || sections[0]?.storeName || environment.storeName;
    const headerOrderCode = !isMultiSection ? clean(sections[0]?.orderCode || meta?.orderCode) : '';
    const itemsSubtotal = items.reduce((acc, i) => acc + i.product.price * i.quantity, 0);
    const shippingTotal =
      meta?.shippingTotal ?? sections.reduce((acc, s) => acc + s.shippingFee, 0);

    const lines = [
      `🛍️ *NUEVO PEDIDO - ${storeLabel}*`,
      ...(headerOrderCode ? [`🧾 *Código:* ${headerOrderCode}`] : []),
      '',
      `👤 *Cliente:* ${clean(form.customerName)}`,
      `📞 *Contacto:* ${clean(form.contactPhone)}`,
      `📍 *Dirección:* ${clean(form.address)}${city ? ' - ' + city : ''}`,
      `💳 *Método de pago:* ${clean(form.paymentMethod)}`,
      ''
    ];

    if (isMultiSection || shippingTotal > 0 || (meta?.storeOrders?.length ?? 0) > 0) {
      lines.push('👕 *PRENDAS POR TIENDA:*');
      for (const sec of sections) {
        const codePart = sec.orderCode ? ` (Código: ${clean(sec.orderCode)})` : '';
        lines.push(`🏪 *${clean(sec.storeName)}*${codePart}`);
        for (const item of sec.items) {
          lines.push(
            `• ${item.quantity}x ${item.product.name} (Talla: ${item.selectedSize}) — ${formatPrice(item.product.price * item.quantity)}`
          );
        }
        const sub = sec.items.reduce((acc, i) => acc + i.product.price * i.quantity, 0);
        if (sec.shippingFee > 0) {
          lines.push(`   Subtotal: ${formatPrice(sub)} · Envío: ${formatPrice(sec.shippingFee)}`);
        } else if (isMultiSection) {
          lines.push(`   Subtotal: ${formatPrice(sub)}`);
        }
      }
      lines.push('');
      if (shippingTotal > 0) {
        lines.push(`📦 *Subtotal productos:* ${formatPrice(itemsSubtotal)}`);
        lines.push(`🚚 *Envío(s):* ${formatPrice(shippingTotal)}`);
      }
    } else {
      lines.push(
        '👕 *PRENDAS:*',
        ...items.map(
          (item) =>
            `• ${item.quantity}x ${item.product.name} (Talla: ${item.selectedSize}) — ${formatPrice(item.product.price * item.quantity)}`
        ),
        ''
      );
    }

    lines.push(`💰 *TOTAL A PAGAR: ${formatPrice(total)}*`);
    if (notes) lines.push('', `📝 *Notas:* ${notes}`);
    return lines.join('\n');
  }

  private groupItemsByStore(items: CartItem[], meta?: WhatsappOrderMeta): GroupedMessageSection[] {
    const byKey = new Map<string, CartItem[]>();
    for (const item of items) {
      const key = item.product.storeId ?? '__base__';
      const list = byKey.get(key) ?? [];
      list.push(item);
      byKey.set(key, list);
    }

    const orderMetaByStore = new Map<string, StoreOrderBreakdown>();
    for (const entry of meta?.storeOrders ?? []) {
      orderMetaByStore.set(entry.storeId ?? '__base__', entry);
    }

    return Array.from(byKey.entries()).map(([key, groupItems]) => {
      const sample = groupItems[0].product;
      const metaEntry = orderMetaByStore.get(key);
      const shippingFromProduct =
        sample.storeId && sample.storeShippingFeeCents
          ? Math.round(sample.storeShippingFeeCents / 100)
          : 0;
      const storeName =
        metaEntry?.storeName ||
        sample.storeName ||
        (byKey.size === 1 && meta?.storeName ? meta.storeName : environment.storeName);

      return {
        key,
        storeName,
        orderCode: metaEntry?.orderCode ?? (byKey.size === 1 ? meta?.orderCode : undefined),
        shippingFee: metaEntry?.shippingFee ?? shippingFromProduct,
        items: groupItems
      };
    });
  }

  buildWhatsAppUrl(
    form: OrderCheckoutForm,
    items: CartItem[],
    total: number,
    meta?: WhatsappOrderMeta
  ): string {
    return `https://wa.me/${this.targetNumber}?text=${encodeURIComponent(this.buildMessage(form, items, total, meta))}`;
  }

  /** Abre WhatsApp (app en móvil, Web en escritorio). Debe llamarse dentro de un evento de click. */
  openOrder(
    form: OrderCheckoutForm,
    items: CartItem[],
    total: number,
    meta?: WhatsappOrderMeta
  ): string {
    const url = this.buildWhatsAppUrl(form, items, total, meta);
    // Nota: con la feature 'noopener' window.open SIEMPRE devuelve null, por eso se anula opener a mano.
    const win = window.open(url, '_blank');
    if (win) win.opener = null;
    else window.location.href = url; // bloqueador de popups
    return url;
  }
}
