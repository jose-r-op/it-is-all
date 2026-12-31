import {
  StoreRow,
  accentHexForPreset,
  extractSupabaseError,
  mapStoreRow,
  slugifyStoreName
} from './store.model';

describe('store.model helpers', () => {
  it('maps StoreRow with is_own_store and badge_label', () => {
    const row: StoreRow = {
      id: 'st-1',
      slug: 'mi-marca',
      name: 'Mi Marca',
      badge_label: '  MI MARCA  ',
      description: 'Desc',
      style_tag: 'DARK / GÓTICO',
      accent_preset: 'dark_crimson',
      logo_url: null,
      banner_url: null,
      commission_bps: 0,
      shipping_fee_cents: 1200000,
      settlement_cycle: 'direct',
      logistics_mode: 'LOGISTICA_PROPIA',
      is_own_store: true,
      is_active: true,
      created_at: '2026-12-30T00:00:00Z'
    };

    const mapped = mapStoreRow(row);
    expect(mapped.isOwnStore).toBeTrue();
    expect(mapped.badgeLabel).toBe('MI MARCA');
    expect(mapped.logisticsMode).toBe('LOGISTICA_PROPIA');
  });

  it('detects it-is-all slug as own store even when is_own_store column is omitted', () => {
    const row: StoreRow = {
      id: 'st-own',
      slug: 'it-is-all',
      name: 'IT IS ALL',
      style_tag: 'DARK / GÓTICO',
      accent_preset: 'dark_crimson',
      logo_url: null,
      banner_url: null,
      commission_bps: 0,
      shipping_fee_cents: 1200000,
      settlement_cycle: 'direct',
      is_active: true,
      created_at: '2026-12-30T00:00:00Z'
    };

    expect(mapStoreRow(row).isOwnStore).toBeTrue();
  });

  it('extracts plain PostgREST error objects and translates known codes', () => {
    expect(
      extractSupabaseError({ code: 'PGRST202', message: 'Could not find the function public.foo' }, 'fallback')
    ).toContain('20261224_multitenant_logistics.sql');

    expect(
      extractSupabaseError({ code: '42P01', message: 'relation "public.stores" does not exist' }, 'fallback')
    ).toContain('tablas multi-tienda');

    expect(
      extractSupabaseError({ code: '42501', message: 'new row violates row-level security policy' }, 'fallback')
    ).toContain('RLS');

    expect(
      extractSupabaseError({ code: '23505', message: 'duplicate key value violates unique constraint' }, 'fallback')
    ).toContain('Ya existe un registro');

    expect(
      extractSupabaseError({ message: 'Ya existe un usuario registrado', details: 'email dup' }, 'fallback')
    ).toBe('Ya existe un usuario registrado (email dup)');

    expect(extractSupabaseError(new Error('Fallo de red'), 'fallback')).toBe('Fallo de red');
    expect(extractSupabaseError(null, 'Error genérico')).toBe('Error genérico');
  });

  it('slugifies store names and resolves accent hex presets', () => {
    expect(slugifyStoreName('Perfumería Árabe #1')).toBe('perfumeria-arabe-1');
    expect(accentHexForPreset('dark_crimson')).toBe('#e11d48');
    expect(accentHexForPreset('champagne')).toBe('#d4af37');
    expect(accentHexForPreset(undefined)).toBe('#d4d4d8');
  });
});
