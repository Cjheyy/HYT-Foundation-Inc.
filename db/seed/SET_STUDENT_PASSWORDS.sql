-- ===========================================================================
-- SET THE PASSWORD FOR ONE STUDENT
-- ===========================================================================
--
-- WHY
--   Passwords are stored as bcrypt hashes, so they can never be read back. If
--   a password is lost, the only repair is to write a new one. This does that.
--
-- WHO IT TOUCHES
--   Only the emails listed in the VALUES block below. Right now that is one
--   account. Uncomment a line to add another; leave it commented and that
--   account is not touched at all.
--
-- WHAT IT ALSO CLEARS
--   A login can be blocked by three other gates besides the password, and all
--   three look identical from the outside ("it just won't let me in"):
--
--     - email never confirmed   -> "This account has not confirmed its email"
--     - account switched off    -> "Your account has been deactivated"
--     - application rejected    -> "Your application was not approved"
--
--   So the account also gets a confirmed email and is switched back on. The
--   application status is only rewritten when it is REJECTED or empty, so an
--   account that is legitimately pending stays pending.
--
-- SAFETY
--   Matches by email, so it touches at most the rows listed below. Nothing is
--   deleted. Safe to run twice: the second run just re-writes the same hash.
-- ===========================================================================

CREATE TEMP TABLE IF NOT EXISTS _student_pw_result (
  email             TEXT,
  full_name         TEXT,
  role              TEXT,
  login_password    TEXT,
  password_verifies BOOLEAN,
  was_confirmed     TEXT,
  was_active        TEXT,
  was_status        TEXT
);

DELETE FROM _student_pw_result;

DO $$
DECLARE
  -- ---------------------------------------------------------------------
  -- EDIT THIS ONE LINE to change the password.
  -- ---------------------------------------------------------------------
  v_password TEXT := 'HytStudent2026!';

  v_crypt_schema TEXT;
  v_student      RECORD;
  v_id           UUID;
  v_confirmed    TIMESTAMPTZ;
  v_active       BOOLEAN;
  v_status       TEXT;
  v_full         TEXT;
  v_role         TEXT;
  v_has_profile  BOOLEAN;
  v_verifies     BOOLEAN;
BEGIN
  -- pgcrypto lives in `extensions` on Supabase but in `public` on a plain
  -- Postgres install, so the schema is looked up rather than assumed.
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

  FOR v_student IN
    -- -------------------------------------------------------------------
    -- THE ACCOUNTS TO CHANGE. One per line. Comment a line out to skip it.
    -- -------------------------------------------------------------------
    SELECT * FROM (VALUES
      ('sijeymabbayad.dreamacademy@gmail.com')
      -- , ('valencia.charleskirby.aviless@gmail.com')
      -- , ('nambio.johsua.agustin@gmail.com')
    ) AS t(email)
  LOOP
    v_id := NULL;
    v_has_profile := FALSE;
    v_confirmed := NULL;
    v_active := NULL;
    v_status := NULL;
    v_full := NULL;
    v_role := NULL;
    v_verifies := FALSE;

    SELECT id, email_confirmed_at
      INTO v_id, v_confirmed
      FROM auth.users
     WHERE lower(email) = lower(v_student.email)
     LIMIT 1;

    IF v_id IS NULL THEN
      INSERT INTO _student_pw_result VALUES
        (v_student.email, '(no auth user)', NULL, v_password, FALSE, 'no auth user', NULL, NULL);
      CONTINUE;
    END IF;

    SELECT full_name, role, is_active, application_status
      INTO v_full, v_role, v_active, v_status
      FROM public.users
     WHERE id = v_id;
    v_has_profile := FOUND;

    -- New password, cost 10 to match what Supabase writes, plus a confirmed
    -- address so the "confirm your email" gate cannot bite later.
    EXECUTE format(
      'UPDATE auth.users
          SET encrypted_password = %I.crypt($1, %I.gen_salt(%L, 10)),
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
        WHERE id = $2',
      v_crypt_schema, v_crypt_schema, 'bf'
    ) USING v_password, v_id;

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

    -- Prove the stored hash accepts the password instead of assuming it does.
    EXECUTE format(
      'SELECT %I.crypt($1, encrypted_password) = encrypted_password FROM auth.users WHERE id = $2',
      v_crypt_schema
    ) INTO v_verifies USING v_password, v_id;

    INSERT INTO _student_pw_result VALUES (
      v_student.email,
      v_full,
      v_role,
      v_password,
      v_verifies,
      CASE WHEN v_confirmed IS NULL THEN 'not confirmed' ELSE to_char(v_confirmed, 'YYYY-MM-DD') END,
      CASE WHEN NOT v_has_profile THEN 'no profile' WHEN v_active THEN 'active' ELSE 'DEACTIVATED' END,
      COALESCE(v_status, '(none)')
    );
  END LOOP;
END $$;

-- The grid you copy into a note. `password_verifies` must read `t` on every
-- row; an `f` means the hash did not take and the password will not work.
SELECT
  full_name,
  role,
  email,
  login_password,
  password_verifies
FROM _student_pw_result
ORDER BY email;
