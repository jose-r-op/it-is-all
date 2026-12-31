-- =====================================================================
-- CREAR O REPARAR USUARIO SUPER ADMIN EN SUPABASE AUTH (GoTrue v2 SAFE)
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

  -- 1. Reparar cualquier fila previa con tokens NULL (causa típica de error 500 GoTrue v2)
  UPDATE auth.users
  SET
    confirmation_token         = COALESCE(confirmation_token, ''),
    recovery_token             = COALESCE(recovery_token, ''),
    email_change               = COALESCE(email_change, ''),
    email_change_token_new     = COALESCE(email_change_token_new, ''),
    email_change_token_current = COALESCE(email_change_token_current, ''),
    phone_change               = COALESCE(phone_change, ''),
    phone_change_token         = COALESCE(phone_change_token, ''),
    reauthentication_token     = COALESCE(reauthentication_token, '')
  WHERE
    confirmation_token IS NULL
    OR recovery_token IS NULL
    OR email_change IS NULL
    OR email_change_token_new IS NULL
    OR email_change_token_current IS NULL
    OR phone_change IS NULL
    OR phone_change_token IS NULL
    OR reauthentication_token IS NULL;

  SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = v_email;

  IF v_user_id IS NOT NULL THEN
    -- Si el usuario ya existe, actualiza su contraseña, confirma correo y garantiza rol super_admin
    UPDATE auth.users
    SET
      encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf')),
      email_confirmed_at = COALESCE(email_confirmed_at, now()),
      raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb)
        || '{"provider":"email","providers":["email"],"role":"super_admin"}'::jsonb,
      confirmation_token         = COALESCE(confirmation_token, ''),
      recovery_token             = COALESCE(recovery_token, ''),
      email_change               = COALESCE(email_change, ''),
      email_change_token_new     = COALESCE(email_change_token_new, ''),
      email_change_token_current = COALESCE(email_change_token_current, ''),
      phone_change               = COALESCE(phone_change, ''),
      phone_change_token         = COALESCE(phone_change_token, ''),
      reauthentication_token     = COALESCE(reauthentication_token, ''),
      updated_at = now()
    WHERE id = v_user_id;

    -- Garantizar fila de identidad email si faltaba
    IF NOT EXISTS (
      SELECT 1 FROM auth.identities WHERE user_id = v_user_id AND provider = 'email'
    ) THEN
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
    END IF;

    RAISE NOTICE 'Usuario SuperAdmin actualizado y reparado: % (ID: %)', v_email, v_user_id;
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
      confirmation_token, recovery_token, email_change, email_change_token_new,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token,
      email_change_confirm_status, is_sso_user, is_anonymous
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
      '', '', '', '',
      '', '', '', '',
      0, false, false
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

-- Verificación rápida (debe mostrar tu correo, role = super_admin y confirmed = true)
SELECT
  email,
  raw_app_meta_data ->> 'role' AS app_role,
  (email_confirmed_at IS NOT NULL) AS confirmed,
  (email_change_token_current IS NOT NULL AND reauthentication_token IS NOT NULL AND phone_change IS NOT NULL) AS tokens_ok
FROM auth.users
WHERE raw_app_meta_data ->> 'role' = 'super_admin';
