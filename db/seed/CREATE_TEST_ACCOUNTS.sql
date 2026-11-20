-- ============================================================
-- HYT FOUNDATION - CREATE WORKING TEST ACCOUNTS
-- Run in: Supabase Dashboard -> SQL Editor -> New query
-- Project: qlulnldctvcjlzflpupe
-- ============================================================
--
-- WHY THIS EXISTS
-- The old seed files (SIMPLE_USER_CREATION.sql, CREATE_AUTH_USER.sql,
-- COMPLETE_SEED_DATA.sql) only wrote into public.users. They never created a
-- matching auth.users row and never created the auth.identities row, so
-- GoTrue returns "Invalid login credentials" for every one of them.
-- This script writes all three pieces, so the logins actually work.
--
-- Safe to re-run: it deletes and recreates only the three test accounts below.
-- It does NOT touch any other account in your database.
--
-- AFTER RUNNING, LOG IN AT:  /login
--
--   ADMIN    admin@hyt.test      Admin123!
--   OJT      ojt@hyt.test        Ojt12345!
--   TRAINEE  trainee@hyt.test    Trainee123!
--
-- ============================================================

-- ---------- 0. make the role CHECK constraint accept every role the app knows ----------
-- The original schema only allowed ('ADMIN', 'OJT/Intern', 'Trainee'). The app
-- also normalises SUPERVISOR / TRAINEE / STUDENT, so widen it once, safely.
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
  CHECK (role IN ('ADMIN', 'SUPERVISOR', 'OJT/Intern', 'OJT/INTERN', 'Trainee', 'TRAINEE', 'STUDENT'));

DO $$
DECLARE
  rec   record;
  uid   uuid;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('11111111-1111-4111-8111-111111111111'::uuid, 'admin@hyt.test',   'Admin123!',   'HYT Administrator',  'ADMIN',      'admin',        'Administrator', 'HYT'),
      ('22222222-2222-4222-8222-222222222222'::uuid, 'ojt@hyt.test',     'Ojt12345!',   'Juan Dela Cruz',     'OJT/Intern', 'ojt-student',  'Juan',          'Dela Cruz'),
      ('33333333-3333-4333-8333-333333333333'::uuid, 'trainee@hyt.test', 'Trainee123!', 'Alyssa Mercado',     'Trainee',    'trainee',      'Alyssa',        'Mercado')
    ) AS t(id, email, pw, full_name, role, account_type, first_name, last_name)
  LOOP
    uid := rec.id;

    -- ---------- 1. clean slate for this one account ----------
    DELETE FROM auth.identities WHERE user_id = uid OR provider_id = uid::text;
    DELETE FROM auth.users      WHERE id = uid OR email = rec.email;
    DELETE FROM public.users    WHERE id = uid OR email = rec.email;

    -- ---------- 2. auth.users (this is what makes login work) ----------
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      '00000000-0000-0000-0000-000000000000',
      uid,
      'authenticated',
      'authenticated',
      rec.email,
      crypt(rec.pw, gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('full_name', rec.full_name, 'role', rec.role),
      '', '', '', ''
    );

    -- ---------- 3. auth.identities (required by newer GoTrue) ----------
    INSERT INTO auth.identities (
      id, provider_id, user_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(),
      uid::text,
      uid,
      jsonb_build_object('sub', uid::text, 'email', rec.email, 'email_verified', true),
      'email',
      now(), now(), now()
    );

    -- ---------- 4. public.users profile row ----------
    -- an auth trigger may have already created a bare profile row; clear it so
    -- the role / account_type below is the one that sticks
    DELETE FROM public.users WHERE id = uid OR email = rec.email;

    INSERT INTO public.users (
      id, email, password_hash, role, full_name, first_name, last_name,
      account_type, is_active, application_status, required_hours,
      created_at, updated_at
    ) VALUES (
      uid, rec.email, '', rec.role, rec.full_name, rec.first_name, rec.last_name,
      rec.account_type, true, 'APPROVED', 486,
      now(), now()
    );

    RAISE NOTICE 'created % (%)', rec.email, rec.role;
  END LOOP;
END $$;

-- ---------- 5. verify ----------
SELECT
  u.email,
  u.role,
  u.account_type,
  u.is_active,
  u.application_status,
  (a.id IS NOT NULL) AS has_auth_user,
  (i.user_id IS NOT NULL) AS has_identity
FROM public.users u
LEFT JOIN auth.users      a ON a.id = u.id
LEFT JOIN auth.identities i ON i.user_id = u.id
WHERE u.email IN ('admin@hyt.test', 'ojt@hyt.test', 'trainee@hyt.test')
ORDER BY u.role;
