import { Injectable } from '@angular/core';
import { environment } from '../../../environments/environment';
import { CartItem, OrderCheckoutForm } from '../models/product.model';
import { formatPrice } from '../utils/format-price';

/** Elimina saltos de línea / espacios repetidos para que el usuario no rompa el formato del mensaje. */
function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

export interface WhatsappOrderMeta {
  orderCode?: string;
  storeName?: string;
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
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0');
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
    const storeLabel = clean(meta?.storeName) || environment.storeName;
    const orderCode = clean(meta?.orderCode);
    const lines = [
      `🛍️ *NUEVO PEDIDO - ${storeLabel}*`,
      ...(orderCode ? [`🧾 *Código:* ${orderCode}`] : []),
      '',
      `👤 *Cliente:* ${clean(form.customerName)}`,
      `📞 *Contacto:* ${clean(form.contactPhone)}`,
      `📍 *Dirección:* ${clean(form.address)}${city ? ' - ' + city : ''}`,
      `💳 *Método de pago:* ${clean(form.paymentMethod)}`,
      '',
      `👕 *PRENDAS:*`,
      ...items.map(
        (item) =>
          `• ${item.quantity}x ${item.product.name} (Talla: ${item.selectedSize}) — ${formatPrice(item.product.price * item.quantity)}`
      ),
      '',
      `💰 *TOTAL A PAGAR: ${formatPrice(total)}*`
    ];
    if (notes) lines.push('', `📝 *Notas:* ${notes}`);
    return lines.join('\n');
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
