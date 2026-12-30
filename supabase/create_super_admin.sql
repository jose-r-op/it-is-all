-- =====================================================================
-- CREAR O ACTUALIZAR USUARIO SUPER ADMIN EN SUPABASE AUTH
-- Ejecutar en: Supabase Dashboard > SQL Editor > New query > Run
-- Cambia v_email y v_password por tu correo y contraseña reales.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
DECLARE
  v_email text := lower(btrim('admin@itisall.co'));       -- <--- CAMBIA POR TU CORREO
  v_password text := 'CambiaEstaClave2026!';              -- <--- CAMBIA POR TU CONTRASEÑA (min. 8 chars)
  v_user_id uuid;
  v_instance_id uuid;
BEGIN
  IF length(v_password) < 8 THEN
    RAISE EXCEPTION 'La contraseña debe tener al menos 8 caracteres.';
  END IF;

  SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = v_email;

  IF v_user_id IS NOT NULL THEN
    -- Si el usuario ya existe, actualiza su contraseña y garantiza rol super_admin
    UPDATE auth.users
    SET
      encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf')),
      email_confirmed_at = COALESCE(email_confirmed_at, now()),
      raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb)
        || '{"provider":"email","providers":["email"],"role":"super_admin"}'::jsonb,
      updated_at = now()
    WHERE id = v_user_id;

    RAISE NOTICE 'Usuario SuperAdmin actualizado: % (ID: %)', v_email, v_user_id;
  ELSE
    v_user_id := gen_random_uuid();
    SELECT COALESCE(
      (SELECT instance_id FROM auth.users LIMIT 1),
      '00000000-0000-0000-0000-000000000000'::uuid
    ) INTO v_instance_id;

    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      v_instance_id,
      v_user_id,
      'authenticated',
      'authenticated',
      v_email,
      extensions.crypt(v_password, extensions.gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"],"role":"super_admin"}'::jsonb,
      '{"display_name":"SuperAdmin IT IS ALL"}'::jsonb,
      now(),
      now(),
      '', '', '', ''
    );

    INSERT INTO auth.identities (
      id, user_id, provider_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(),
      v_user_id,
      v_user_id::text,
      jsonb_build_object(
        'sub', v_user_id::text,
        'email', v_email,
        'email_verified', true,
        'phone_verified', false
      ),
      'email',
      now(),
      now(),
      now()
    );

    RAISE NOTICE 'Usuario SuperAdmin creado: % (ID: %)', v_email, v_user_id;
  END IF;
END $$;
