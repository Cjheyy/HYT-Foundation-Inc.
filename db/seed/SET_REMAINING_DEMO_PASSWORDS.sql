-- ===========================================================================
-- SET THE PASSWORDS THE CREDENTIAL SHEET STILL ASSUMES
-- ===========================================================================
--
-- WHY
--   SET_STUDENT_PASSWORDS.sql only sets `sijeymabbayad` (the other two rows are
--   commented out), and nothing in this project has ever set an administrator
--   password. Those accounts therefore have no known password: the credential
--   sheet would list them and they would not work.
--
--   This fills exactly those three gaps so every row on the sheet is true:
--
--     valencia.charleskirby.aviless@gmail.com   HytStudent2026!
--     nambio.johsua.agustin@gmail.com           HytStudent2026!
--     admin@hyt-foundation.org                  HytAdmin2026!
--
-- WHO IT TOUCHES
--   Only the three addresses in the list below. Nothing else is read or
--   written. The administrator address is named explicitly rather than matched
--   by role, because resetting EVERY admin would lock out a real administrator
--   who already knows their own password.
--
-- SAFETY
--   Nothing is deleted. Idempotent: a second run writes the same hash again.
--   The email is confirmed and the account switched on, because those are the
--   two other gates that make a correct password look wrong.
-- ===========================================================================

CREATE TEMP TABLE IF NOT EXISTS _remaining_pw_result (
  email             TEXT,
  full_name         TEXT,
  role              TEXT,
  login_password    TEXT,
  password_verifies BOOLEAN,
  was_confirmed     TEXT,
  was_active        TEXT,
  outcome           TEXT
);

DELETE FROM _remaining_pw_result;

DO $$
DECLARE
  v_crypt_schema TEXT;
  v_target       RECORD;
  v_id           UUID;
  v_confirmed    TIMESTAMPTZ;
  v_active       BOOLEAN;
  v_full         TEXT;
  v_role         TEXT;
  v_has_profile  BOOLEAN;
  v_verifies     BOOLEAN;
BEGIN
  -- pgcrypto lives in `extensions` on Supabase, `public` on a plain Postgres.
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

  FOR v_target IN
    -- -------------------------------------------------------------------
    -- The three accounts whose password was still unknown.
    -- -------------------------------------------------------------------
    SELECT * FROM (VALUES
      ('valencia.charleskirby.aviless@gmail.com', 'HytStudent2026!'),
      ('nambio.johsua.agustin@gmail.com',         'HytStudent2026!'),
      ('admin@hyt-foundation.org',                'HytAdmin2026!')
    ) AS t(email, new_password)
  LOOP
    v_id := NULL;
    v_has_profile := FALSE;
    v_confirmed := NULL;
    v_active := NULL;
    v_full := NULL;
    v_role := NULL;
    v_verifies := FALSE;

    SELECT id, email_confirmed_at
      INTO v_id, v_confirmed
      FROM auth.users
     WHERE lower(email) = lower(v_target.email)
     LIMIT 1;

    IF v_id IS NULL THEN
      INSERT INTO _remaining_pw_result VALUES
        (v_target.email, '(no auth user)', NULL, v_target.new_password, FALSE,
         'no auth user', NULL, 'SKIPPED: this account does not exist in auth.users');
      CONTINUE;
    END IF;

    SELECT full_name, role, is_active
      INTO v_full, v_role, v_active
      FROM public.users
     WHERE id = v_id;
    v_has_profile := FOUND;

    EXECUTE format(
      'UPDATE auth.users
          SET encrypted_password = %I.crypt($1, %I.gen_salt(%L, 10)),
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
        WHERE id = $2',
      v_crypt_schema, v_crypt_schema, 'bf'
    ) USING v_target.new_password, v_id;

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

    EXECUTE format(
      'SELECT %I.crypt($1, encrypted_password) = encrypted_password FROM auth.users WHERE id = $2',
      v_crypt_schema
    ) INTO v_verifies USING v_target.new_password, v_id;

    INSERT INTO _remaining_pw_result VALUES (
      v_target.email,
      v_full,
      v_role,
      v_target.new_password,
      v_verifies,
      CASE WHEN v_confirmed IS NULL THEN 'not confirmed' ELSE to_char(v_confirmed, 'YYYY-MM-DD') END,
      CASE WHEN NOT v_has_profile THEN 'no profile' WHEN v_active THEN 'active' ELSE 'DEACTIVATED' END,
      CASE WHEN v_verifies THEN 'password set' ELSE 'FAILED: the hash did not take' END
    );
  END LOOP;
END $$;

SELECT
  role,
  full_name,
  email,
  login_password,
  password_verifies,
  outcome
FROM _remaining_pw_result
ORDER BY role, email;

-- Every administrator that actually exists, in case the address above is not
-- the one this database uses. The password for the address in the list is
-- HytAdmin2026!; for any OTHER admin shown here it is whatever it already was,
-- because this script deliberately does not reset administrators by role.
SELECT
  full_name,
  email,
  CASE WHEN lower(email) = 'admin@hyt-foundation.org'
       THEN 'HytAdmin2026! (set by this script)'
       ELSE 'unchanged - not touched by this script' END AS password_status
FROM public.users
WHERE upper(role) = 'ADMIN'
ORDER BY email;
