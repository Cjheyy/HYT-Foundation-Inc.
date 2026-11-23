-- ===========================================================================
-- FIX A STUDENT LOGIN (password + the three other gates)
-- ===========================================================================
--
-- WHY
--   A failed sign-in in this app is only ever one of four things, and three of
--   them look identical from the outside ("it just won't let me in"):
--
--     1. wrong password                 -> Supabase says "Invalid login credentials"
--     2. email never confirmed          -> "This account has not confirmed its
--                                          email address yet"
--     3. account switched off           -> "Your account has been deactivated"
--     4. application was rejected       -> "Your application was not approved"
--
--   A password hash cannot be read back, so "I forgot the password" can only be
--   fixed by writing a new one. This does that, then repairs whichever of the
--   other three is also in the way, so you get one working login instead of
--   four separate attempts.
--
-- HOW TO USE
--   Change `v_email` below, run it, and read the single result row. The
--   `what_was_wrong` column tells you which gate was actually closed.
--
-- SAFETY
--   Touches exactly one account, matched by email. Nothing is deleted. The
--   application status is only rewritten when it is REJECTED or empty, so an
--   account that is legitimately pending stays pending.
-- ===========================================================================

CREATE TEMP TABLE IF NOT EXISTS _login_fix (
  email             TEXT,
  full_name         TEXT,
  role              TEXT,
  profile_row       TEXT,
  was_confirmed     TEXT,
  was_active        TEXT,
  was_status        TEXT,
  password_verifies BOOLEAN,
  login_password    TEXT
);

DELETE FROM _login_fix;

DO $$
DECLARE
  -- ---------------------------------------------------------------------
  -- EDIT THESE TWO LINES
  -- ---------------------------------------------------------------------
  v_email    TEXT := 'sijeymabbayad.dreamacademy@gmail.com';
  v_password TEXT := 'HytStudent2026!';

  v_id           UUID;
  v_crypt_schema TEXT;
  v_confirmed    TIMESTAMPTZ;
  v_active       BOOLEAN;
  v_status       TEXT;
  v_full         TEXT;
  v_role         TEXT;
  v_has_profile  BOOLEAN := FALSE;
  v_verifies     BOOLEAN := FALSE;
BEGIN
  SELECT n.nspname
    INTO v_crypt_schema
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.proname = 'crypt'
     AND p.pronargs = 2
   ORDER BY (n.nspname = 'extensions') DESC
   LIMIT 1;

  IF v_crypt_schema IS NULL THEN
    RAISE EXCEPTION 'pgcrypto is not installed. Enable it under Database > Extensions, then run again.';
  END IF;

  SELECT id, email_confirmed_at
    INTO v_id, v_confirmed
    FROM auth.users
   WHERE lower(email) = lower(v_email)
   LIMIT 1;

  IF v_id IS NULL THEN
    INSERT INTO _login_fix VALUES (v_email, NULL, NULL, 'NO AUTH USER', NULL, NULL, NULL, FALSE, v_password);
    RETURN;
  END IF;

  SELECT full_name, role, is_active, application_status
    INTO v_full, v_role, v_active, v_status
    FROM public.users
   WHERE id = v_id;
  v_has_profile := FOUND;

  -- Gate 1 and 2: a new password, and a confirmed address.
  EXECUTE format(
    'UPDATE auth.users
        SET encrypted_password = %I.crypt($1, %I.gen_salt(%L, 10)),
            email_confirmed_at = COALESCE(email_confirmed_at, now()),
            updated_at = now()
      WHERE id = $2',
    v_crypt_schema, v_crypt_schema, 'bf'
  ) USING v_password, v_id;

  -- Gate 3 and 4: the administrator switch, and a rejection nobody lifted.
  IF v_has_profile THEN
    UPDATE public.users
       SET is_active = TRUE,
           application_status = CASE
             WHEN upper(COALESCE(application_status, '')) IN ('REJECTED', 'DECLINED', 'DENIED') THEN 'APPROVED'
             WHEN COALESCE(trim(application_status), '') = '' THEN 'APPROVED'
             ELSE application_status
           END,
           updated_at = now()
     WHERE id = v_id;
  END IF;

  -- Prove the hash actually accepts the password before claiming it works.
  EXECUTE format(
    'SELECT %I.crypt($1, encrypted_password) = encrypted_password FROM auth.users WHERE id = $2',
    v_crypt_schema
  ) INTO v_verifies USING v_password, v_id;

  INSERT INTO _login_fix VALUES (
    v_email,
    v_full,
    v_role,
    CASE WHEN v_has_profile THEN 'present' ELSE 'MISSING' END,
    CASE WHEN v_confirmed IS NULL THEN 'not confirmed' ELSE to_char(v_confirmed, 'YYYY-MM-DD') END,
    CASE WHEN v_active IS NULL THEN 'no profile' WHEN v_active THEN 'active' ELSE 'DEACTIVATED' END,
    COALESCE(v_status, '(none)'),
    v_verifies,
    v_password
  );
END $$;

-- More than one gate is often closed at once (a rejected account is usually
-- also switched off), so every closed gate is listed instead of just the
-- first one found. That way nothing gets "fixed" silently.
SELECT
  email,
  full_name,
  role,
  login_password,
  password_verifies,
  was_confirmed,
  was_active,
  was_status,
  CASE
    WHEN profile_row = 'NO AUTH USER' THEN 'No auth account with that email. Check the spelling, or create the account.'
    WHEN profile_row = 'MISSING' THEN 'The auth account exists but has no profile row, so login stops at "profile incomplete".'
    ELSE concat_ws(' ',
      'Password reset.',
      CASE WHEN was_confirmed = 'not confirmed' THEN 'Email was never confirmed; now confirmed.' END,
      CASE WHEN was_active = 'DEACTIVATED' THEN 'Account was switched off; now active.' END,
      CASE WHEN upper(was_status) IN ('REJECTED', 'DECLINED', 'DENIED') THEN 'Application was rejected; now approved.' END,
      CASE WHEN was_confirmed <> 'not confirmed'
             AND was_active <> 'DEACTIVATED'
             AND upper(was_status) NOT IN ('REJECTED', 'DECLINED', 'DENIED')
           THEN 'No other gate was closed, so the old password was simply wrong or forgotten.'
      END
    )
  END AS what_was_wrong
FROM _login_fix;
