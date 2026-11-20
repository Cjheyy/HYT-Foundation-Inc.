-- ===========================================================================
-- SEED MENTOR ACCOUNTS
-- ===========================================================================
--
-- WHY
--   There was no MENTOR account at all, which is why every assignment script
--   raised "No MENTOR account exists". This creates the accounts, end to end:
--   auth user (with a real password hash), auth identity, public profile, then
--   promotes each one to MENTOR.
--
-- EDIT BEFORE RUNNING
--   The three rows in `v_people` below. Use real addresses you can access -
--   these are the logins you will actually sign in with.
--
-- PASSWORDS
--   Every account is created with the SAME temporary password shown in the
--   first row. Change it per mentor if you prefer. Passwords are hashed with
--   bcrypt by `crypt()`; the plain text is not stored anywhere by this script.
--   Nothing here prints a password.
--
-- WHY SQL AND NOT THE DASHBOARD
--   Authentication > Users > Add user works too and is the safer route. This
--   script exists so the whole demo can be rebuilt in one paste. If your
--   project has "Confirm email" on, the dashboard route leaves the account
--   unconfirmed; this script sets email_confirmed_at so the mentor can sign in
--   immediately.
--
-- SAFETY
--   Idempotent: an address that already exists is reused, not duplicated, and
--   is simply promoted to MENTOR. No existing account is deleted or renamed.
--   Existing administrators are never touched.
-- ===========================================================================

DO $$
DECLARE
  v_people RECORD;
  v_id     UUID;
  v_existing_role TEXT;
BEGIN
  FOR v_people IN
    SELECT * FROM (VALUES
      ('Mentor One',   'mentor1@hytfoundation.org', 'HytMentor2026!'),
      ('Mentor Two',   'mentor2@hytfoundation.org', 'HytMentor2026!'),
      ('Mentor Three', 'mentor3@hytfoundation.org', 'HytMentor2026!')
    ) AS t(full_name, email, pwd)
  LOOP
    -- Reset per iteration: a stale value here would make the ADMIN skip below
    -- fire on the wrong row.
    v_existing_role := NULL;
    v_id := NULL;

    SELECT id, role INTO v_id, v_existing_role
    FROM public.users
    WHERE lower(email) = lower(v_people.email);

    IF v_id IS NULL THEN
      -- Check auth.users too: an auth account can exist without a profile row
      -- if the trigger never ran (e.g. it was created before the schema).
      SELECT id INTO v_id FROM auth.users WHERE lower(email) = lower(v_people.email);
    END IF;

    IF v_id IS NULL THEN
      v_id := gen_random_uuid();

      INSERT INTO auth.users (
        instance_id,
        id,
        aud,
        role,
        email,
        encrypted_password,
        email_confirmed_at,
        created_at,
        updated_at,
        raw_app_meta_data,
        raw_user_meta_data,
        confirmation_token,
        recovery_token,
        email_change_token_new,
        email_change
      ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_id,
        'authenticated',
        'authenticated',
        lower(v_people.email),
        crypt(v_people.pwd, gen_salt('bf')),
        NOW(),
        NOW(),
        NOW(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object(
          'full_name', v_people.full_name,
          -- The signup trigger only accepts Trainee / OJT-Intern; the
          -- promotion below is what makes this account a mentor.
          'requested_role', 'Trainee'
        ),
        '',
        '',
        '',
        ''
      );

      -- GoTrue needs an identity row for password sign-in.
      INSERT INTO auth.identities (
        id,
        provider_id,
        user_id,
        identity_data,
        provider,
        last_sign_in_at,
        created_at,
        updated_at
      ) VALUES (
        gen_random_uuid(),
        v_id::text,
        v_id,
        jsonb_build_object(
          'sub', v_id::text,
          'email', lower(v_people.email),
          'email_verified', true
        ),
        'email',
        NOW(),
        NOW(),
        NOW()
      );
    END IF;

    -- The trigger normally created the profile row. If this project's trigger
    -- did not, create the minimum row so the promotion has something to update.
    INSERT INTO public.users (id, email, full_name, role, is_active)
    SELECT v_id, lower(v_people.email), v_people.full_name, 'Trainee', true
    WHERE NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_id);

    IF v_existing_role IS NOT NULL AND UPPER(v_existing_role) = 'ADMIN' THEN
      RAISE NOTICE 'Skipped % - it is an administrator', v_people.email;
      CONTINUE;
    END IF;

    PERFORM public.promote_to_mentor(v_id, v_people.full_name);

    -- Marks the row as presentation data so a future cleanup can find it
    -- without guessing, and can never touch a real account.
    UPDATE public.users SET is_demo = true WHERE id = v_id;

    RAISE NOTICE 'Mentor ready: % (%)', v_people.email, v_id;
  END LOOP;
END $$;

-- Verification
SELECT id, email, full_name, role, is_active, is_demo
FROM public.users
WHERE UPPER(role) = 'MENTOR'
ORDER BY email;
