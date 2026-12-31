export type StoreAccentPreset = 'chrome' | 'bone' | 'champagne' | 'steel_blue' | 'dark_crimson';

export type StoreStyleTag =
  | 'URBANO'
  | 'FORMAL / TRABAJO'
  | 'PERFUMERÍA'
  | 'RELOJERÍA'
  | 'ACCESORIOS'
  | 'DARK / GÓTICO';

export type ProductCategory =
  | 'ropa'
  | 'sneakers'
  | 'lociones'
  | 'relojes'
  | 'gorras'
  | 'gafas'
  | 'accesorios';

export type OrderStatus =
  | 'PENDIENTE'
  | 'CONFIRMADO'
  | 'RECOGIDO_EN_TIENDA'
  | 'EN_RUTA'
  | 'ENTREGADO'
  | 'CANCELADO';

export type SettlementCycle = 'direct' | 'weekly' | 'biweekly';

export type LogisticsMode = 'LOGISTICA_PROPIA' | 'LOGISTICA_TIENDA';

export type StockType = 'EN_SITIO' | 'BAJO_PEDIDO';

export function accentHexForPreset(preset?: StoreAccentPreset | null): string {
  switch (preset) {
    case 'bone':
      return '#f5f5f0';
    case 'champagne':
      return '#d4af37';
    case 'steel_blue':
      return '#60a5fa';
    case 'dark_crimson':
      return '#e11d48';
    default:
      return '#d4d4d8';
  }
}

export interface StoreRow {
  id: string;
  slug: string;
  name: string;
  badge_label?: string | null;
  description?: string | null;
  style_tag: StoreStyleTag;
  accent_preset: StoreAccentPreset;
  logo_url: string | null;
  banner_url: string | null;
  commission_bps: number;
  shipping_fee_cents: number;
  settlement_cycle: SettlementCycle;
  logistics_mode?: LogisticsMode;
  is_own_store?: boolean;
  is_active: boolean;
  created_at: string;
}

export interface StoreProfile {
  id: string;
  slug: string;
  name: string;
  badgeLabel: string | null;
  description: string | null;
  styleTag: StoreStyleTag;
  accentPreset: StoreAccentPreset;
  logoUrl: string | null;
  bannerUrl: string | null;
  commissionBps: number;
  shippingFeeCents: number;
  settlementCycle: SettlementCycle;
  logisticsMode: LogisticsMode;
  isOwnStore: boolean;
  isActive: boolean;
}

export interface ProductMediaItem {
  id: string;
  productId: string;
  mediaType: 'image' | 'video';
  thumbUrl: string | null;
  detailUrl: string;
  durationMs: number | null;
  sortOrder: number;
}

export interface MultiProductRow {
  id: string;
  store_id: string;
  category: ProductCategory;
  name: string;
  description: string | null;
  price_cents: number;
  stock: number;
  stock_type?: StockType;
  delivery_time?: string | null;
  attributes: Record<string, unknown> | null;
  is_active: boolean;
  featured: boolean;
  created_at: string;
}

export function mapStoreRow(row: StoreRow): StoreProfile {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    badgeLabel: row.badge_label?.trim() || null,
    description: row.description ?? null,
    styleTag: row.style_tag,
    accentPreset: row.accent_preset,
    logoUrl: row.logo_url,
    bannerUrl: row.banner_url,
    commissionBps: Number(row.commission_bps ?? 1000),
    shippingFeeCents: Number(row.shipping_fee_cents ?? 0),
    settlementCycle: row.settlement_cycle ?? 'weekly',
    logisticsMode: row.logistics_mode === 'LOGISTICA_TIENDA' ? 'LOGISTICA_TIENDA' : 'LOGISTICA_PROPIA',
    isOwnStore: row.is_own_store === true || row.slug === 'it-is-all',
    isActive: row.is_active !== false
  };
}

/** Extrae el mensaje real de errores de PostgREST / Supabase (que son objetos planos, no instanceof Error). */
export function extractSupabaseError(err: unknown, fallback: string): string {
  let raw = '';
  let code = '';
  let details = '';

  if (err instanceof Error) {
    raw = err.message;
  } else if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    if (typeof obj.message === 'string') raw = obj.message;
    if (typeof obj.details === 'string') details = obj.details;
    if (typeof obj.code === 'string') code = obj.code;
  } else if (typeof err === 'string') {
    raw = err;
  }

  const lower = `${raw} ${details} ${code}`.toLowerCase();
  if (lower.includes('could not find the function') || code === 'PGRST202') {
    return 'Falta ejecutar el SQL actualizado (supabase/migrations/20261224_multitenant_logistics.sql) en Supabase SQL Editor para habilitar esta función.';
  }
  if (lower.includes('could not find the table') || code === '42P01') {
    return 'Las tablas multi-tienda aún no existen en Supabase. Ejecuta supabase/migrations/20261224_multitenant_logistics.sql en el SQL Editor.';
  }
  if (code === '42501' || lower.includes('row-level security')) {
    return `Permiso denegado por RLS (${raw || code}). Verifica que tu usuario tenga role = "super_admin" en app_metadata.`;
  }
  if (code === '23505' || lower.includes('duplicate key')) {
    return `Ya existe un registro con ese nombre/identificador o correo (${raw || details}).`;
  }

  if (raw) {
    return details && !raw.includes(details) ? `${raw} (${details})` : raw;
  }
  return fallback;
}

/** Genera un identificador interno de URL a partir del nombre de la tienda. */
export function slugifyStoreName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `tienda-${Date.now().toString(36)}`;
}

/** Convierte un UUID en un entero positivo estable para mantener compatibilidad con CartItem.key. */
export function stableNumericIdFromUuid(uuid: string): number {
  let hash = 2166136261;
  for (let i = 0; i < uuid.length; i++) {
    hash ^= uuid.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) + 100000;
}

export function formatCategoryLabel(category: ProductCategory): string {
  const labels: Record<ProductCategory, string> = {
    ropa: 'ROPA',
    sneakers: 'SNEAKERS',
    lociones: 'LOCIONES',
    relojes: 'RELOJES',
    gorras: 'GORRAS',
    gafas: 'GAFAS',
    accesorios: 'ACCESORIOS'
  };
  return labels[category] ?? String(category).toUpperCase();
}
