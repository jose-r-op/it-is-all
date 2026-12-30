import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'Método no permitido' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return json(500, { error: 'Faltan variables del servidor en la Edge Function.' });
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return json(401, { error: 'Token de autorización faltante.' });

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 1. Verificar que quien llama es realmente super_admin
  const { data: callerData, error: callerErr } = await admin.auth.getUser(jwt);
  if (callerErr || !callerData.user) return json(401, { error: 'Sesión inválida.' });
  if (callerData.user.app_metadata?.['role'] !== 'super_admin') {
    return json(403, { error: 'Solo super_admin puede crear tiendas y usuarios.' });
  }

  const body = (await req.json()) as {
    store: {
      slug: string;
      name: string;
      badge_label?: string | null;
      description?: string | null;
      style_tag: string;
      accent_preset: string;
      commission_bps: number;
      shipping_fee_cents: number;
      settlement_cycle: string;
      logistics_mode: string;
      logo_url?: string | null;
      banner_url?: string | null;
      is_active: boolean;
    };
    adminEmail: string;
    adminPassword: string;
  };

  const email = (body.adminEmail || '').trim().toLowerCase();
  const password = body.adminPassword || '';
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return json(400, { error: 'Correo inválido para la tienda.' });
  }
  if (password.length < 8) {
    return json(400, { error: 'La contraseña debe tener al menos 8 caracteres.' });
  }

  // 2. Insertar la tienda
  const { data: createdStore, error: storeErr } = await admin
    .from('stores')
    .insert(body.store)
    .select('id, slug, name')
    .single();

  if (storeErr || !createdStore) {
    return json(400, { error: storeErr?.message || 'No se pudo crear la tienda.' });
  }

  // 3. Crear usuario real en Supabase Auth con app_metadata inmutable
  const { data: createdUser, error: userErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      role: 'store_admin',
      store_id: createdStore.id
    },
    user_metadata: {
      store_name: createdStore.name
    }
  });

  if (userErr || !createdUser.user) {
    await admin.from('stores').delete().eq('id', createdStore.id);
    return json(400, { error: userErr?.message || 'No se pudo crear el usuario de la tienda.' });
  }

  // 4. Vincular en public.store_users
  const { error: linkErr } = await admin.from('store_users').insert({
    user_id: createdUser.user.id,
    store_id: createdStore.id,
    role: 'store_admin'
  });

  if (linkErr) {
    await admin.auth.admin.deleteUser(createdUser.user.id);
    await admin.from('stores').delete().eq('id', createdStore.id);
    return json(400, { error: linkErr.message });
  }

  return json(200, {
    store_id: createdStore.id,
    user_id: createdUser.user.id,
    admin_email: email
  });
});
