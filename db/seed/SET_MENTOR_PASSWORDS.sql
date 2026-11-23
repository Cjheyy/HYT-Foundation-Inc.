-- ===========================================================================
-- SET A KNOWN PASSWORD ON EVERY MENTOR ACCOUNT
-- ===========================================================================
--
-- WHY
--   Supabase stores passwords as bcrypt hashes, and a hash cannot be turned
--   back into the password. If nobody wrote the mentor passwords down, the
--   accounts are effectively locked: the address was just renamed, and the
--   password is unknowable.
--
--   This sets all three mentors to ONE known password so you can hand out a
--   complete credential sheet:
--
--     james.borja@hytfoundation.org    HytMentor2026!
--     jian.librero@hytfoundation.org   HytMentor2026!
--     thea.tabao@hytfoundation.org     HytMentor2026!
--
--   Change it after the first sign-in (the app has a Change Password screen).
--
-- WHY SQL AND NOT THE DASHBOARD
--   Authentication > Users > Reset password works too, one account at a time.
--   This does all of them in one paste and also repairs `email_confirmed_at`,
--   which a dashboard-created account can leave NULL. A NULL confirmation is
--   the reason a brand-new account sometimes refuses to sign in with the
--   correct password.
--
-- SAFETY
--   Only rows with role MENTOR are touched. Nothing is deleted, and no name,
--   address or attendance record is modified. The bcrypt work factor is the
--   same one Supabase uses ('bf'), so the hash is indistinguishable from one
--   the dashboard would write.
-- ===========================================================================

DO $$
DECLARE
  v_mentor       RECORD;
  v_crypt_schema TEXT;
  v_new_password TEXT := 'HytMentor2026!';
BEGIN
  -- pgcrypto lives in `extensions` on Supabase and in `public` on a plain
  -- Postgres, so the schema is looked up instead of assumed.
  SELECT n.nspname
    INTO v_crypt_schema
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.proname = 'crypt'
     AND p.pronargs = 2
   ORDER BY (n.nspname = 'extensions') DESC
   LIMIT 1;

  IF v_crypt_schema IS NULL THEN
    RAISE EXCEPTION 'pgcrypto is not installed. Enable it under Database > Extensions, then run this again.';
  END IF;

  FOR v_mentor IN
    SELECT id, email, full_name
      FROM public.users
     WHERE upper(role) = 'MENTOR'
     ORDER BY full_name NULLS LAST
  LOOP
    EXECUTE format(
      'UPDATE auth.users
          SET encrypted_password = %I.crypt($1, %I.gen_salt(%L, 10)),
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
        WHERE id = $2',
      v_crypt_schema, v_crypt_schema, 'bf'
    ) USING v_new_password, v_mentor.id;

    RAISE NOTICE 'password set for % (%)', v_mentor.full_name, v_mentor.email;
  END LOOP;
END $$;

-- One grid. This is the credential sheet: what to type, and where.
SELECT
  full_name,
  email        AS login_email,
  'HytMentor2026!' AS login_password,
  'MENTOR'     AS role
FROM public.users
WHERE upper(role) = 'MENTOR'
ORDER BY full_name;
