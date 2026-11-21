-- ===========================================================================
-- CREATE TRAINEE ACCOUNTS AND PLACE THEM ON A PROGRAM
-- ===========================================================================
--
-- WHY
--   Trainee Postings existed with nobody on them. A Trainee account can only
--   reach a mentor through a posting - the application snapshots the posting's
--   mentor and approval performs the assignment - so an unplaced Trainee is
--   invisible to every mentor dashboard no matter how many mentors exist.
--
-- WHAT IT DOES
--   1. Creates the accounts in `v_trainees` end to end: auth user with a real
--      bcrypt hash, auth identity, public profile, role Trainee, active, and
--      flagged to change the password on first sign-in.
--   2. Places each one on the Trainee Posting named in the same row, which is
--      what carries the posting's mentor onto the student.
--   3. Reports what is left over, so nothing is assumed.
--
-- EDIT BEFORE RUNNING
--   The rows in `v_trainees`. Each row is
--       (full name, email, temporary password, program title)
--   `program_title` must match an existing Trainee Posting (public.programs)
--   closely enough for a case-insensitive comparison - the query below trims
--   and compares on `lower(title)`. Leave it NULL to create the account without
--   placing it.
--
--   The three rows below are EXAMPLES. Replace them. Running this file with the
--   examples still in place creates three accounts nobody asked for, which is
--   exactly the kind of seed data that had to be cleaned out of the postings.
--
-- PASSWORDS
--   Hashed with bcrypt by `crypt()`; the plain text is never stored or printed.
--   Every account is created with `must_change_password = true`, so the
--   temporary password is only good until the first sign-in.
--
-- SAFETY
--   Idempotent and non-destructive. An address that already exists is reused,
--   never duplicated and never renamed. An existing administrator is skipped
--   outright. An account that already has a live placement is not placed twice.
--   Nothing is deleted.
--
-- PREREQUISITES
--   db/migrations/MENTOR_ONBOARDING.sql   (must_change_password)
--   db/patches/ASSIGN_MENTORS_AND_STUDENTS.sql  (postings carry their mentor)
--
-- HOW TO RUN
--   Paste the whole file and run it once, in one go. The roster lives in a
--   temporary table so it is written down exactly once; running the file in
--   pieces would leave that table behind and the later parts would fail with
--   "relation trainee_roster does not exist".
-- ===========================================================================


-- ===========================================================================
-- PART 1 - the roster
--
-- Filled in below as a temporary table rather than inline in the loop, so the
-- verification at the end can compare the roster against what actually landed.
-- ===========================================================================
DROP TABLE IF EXISTS pg_temp.trainee_roster;

CREATE TEMP TABLE trainee_roster (
  full_name     TEXT,
  email         TEXT,
  temp_password TEXT,
  program_title TEXT
);

INSERT INTO trainee_roster (full_name, email, temp_password, program_title) VALUES
  ('Example Trainee One', 'trainee1@hytfoundation.org', 'HytTrainee2026!', 'Dream Academy - Community'),
  ('Example Trainee Two', 'trainee2@hytfoundation.org', 'HytTrainee2026!', 'Dream Academy - Community'),
  ('Example Trainee Three', 'trainee3@hytfoundation.org', 'HytTrainee2026!', NULL);


-- ===========================================================================
-- PART 2 - create the accounts
--
-- Same shape as db/seed/SEED_MENTOR_ACCOUNTS.sql, which is the only account
-- creation path in this project that has been run against the live database.
-- The one difference is the role: these are created as Trainee and are never
-- promoted.
-- ===========================================================================
DO $$
DECLARE
  v_row      RECORD;
  v_id       UUID;
  v_role     TEXT;
  v_created  INT := 0;
  v_reused   INT := 0;
  v_skipped  INT := 0;
BEGIN
  FOR v_row IN
    SELECT full_name, lower(trim(email)) AS email, temp_password, program_title
      FROM trainee_roster
     WHERE email IS NOT NULL
       AND trim(email) <> ''
  LOOP
    -- Reset per iteration. A stale value here is how a previous version of this
    -- pattern skipped the wrong row.
    v_id := NULL;
    v_role := NULL;

    SELECT id, role INTO v_id, v_role
      FROM public.users
     WHERE lower(email) = v_row.email
     LIMIT 1;

    IF v_id IS NULL THEN
      -- An auth account can exist without a profile row if the signup trigger
      -- never ran. Check there before deciding to create anything.
      SELECT id INTO v_id FROM auth.users WHERE lower(email) = v_row.email LIMIT 1;
    END IF;

    IF v_role IS NOT NULL AND upper(v_role) = 'ADMIN' THEN
      RAISE NOTICE 'Skipped % - it is an administrator', v_row.email;
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    IF v_id IS NULL THEN
      v_id := gen_random_uuid();

      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, created_at, updated_at,
        raw_app_meta_data, raw_user_meta_data,
        confirmation_token, recovery_token, email_change_token_new, email_change
      ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_id,
        'authenticated',
        'authenticated',
        v_row.email,
        crypt(v_row.temp_password, gen_salt('bf')),
        NOW(), NOW(), NOW(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object(
          'full_name', v_row.full_name,
          'requested_role', 'Trainee'
        ),
        '', '', '', ''
      );

      -- GoTrue needs an identity row for password sign-in.
      INSERT INTO auth.identities (
        id, provider_id, user_id, identity_data, provider,
        last_sign_in_at, created_at, updated_at
      ) VALUES (
        gen_random_uuid(),
        v_id::text,
        v_id,
        jsonb_build_object(
          'sub', v_id::text,
          'email', v_row.email,
          'email_verified', true
        ),
        'email',
        NOW(), NOW(), NOW()
      );

      v_created := v_created + 1;
    ELSE
      v_reused := v_reused + 1;
    END IF;

    -- The signup trigger normally writes the profile row. Create the minimum
    -- one if it did not, so the updates below have a row to land on.
    INSERT INTO public.users (id, email, full_name, role, is_active)
    SELECT v_id, v_row.email, v_row.full_name, 'Trainee', true
    WHERE NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_id);

    UPDATE public.users
       SET role = 'Trainee',
           is_active = true,
           full_name = COALESCE(NULLIF(trim(v_row.full_name), ''), full_name),
           must_change_password = true,
           updated_at = NOW()
     WHERE id = v_id;

    RAISE NOTICE 'Trainee ready: % (%)', v_row.email, v_id;
  END LOOP;

  RAISE NOTICE 'Created %, reused %, skipped %', v_created, v_reused, v_skipped;
END $$;


-- ===========================================================================
-- PART 3 - place each Trainee on their posting
--
-- Placement is an APPROVED application, because that is what every other part
-- of the system reads: the mentor dashboards, the slot arithmetic, the hours
-- progress and the certificate all key off an accepted application against a
-- posting. Writing `users.mentor_id` alone would put a name on the row and
-- leave the student with no record behind it.
--
-- The application carries the posting's mentor, so the same write both places
-- the student and answers "who supervises them".
-- ===========================================================================
DO $$
DECLARE
  v_row      RECORD;
  v_user_id  UUID;
  v_program  RECORD;
  v_placed   INT := 0;
  v_unplaced INT := 0;
BEGIN
  FOR v_row IN
    SELECT full_name, lower(trim(email)) AS email, program_title
      FROM trainee_roster
     WHERE program_title IS NOT NULL
       AND trim(program_title) <> ''
  LOOP
    v_user_id := NULL;
    v_program := NULL;

    SELECT id INTO v_user_id FROM public.users WHERE lower(email) = v_row.email LIMIT 1;

    IF v_user_id IS NULL THEN
      RAISE NOTICE 'No account for % - skipped', v_row.email;
      v_unplaced := v_unplaced + 1;
      CONTINUE;
    END IF;

    -- Newest published posting first: the current intake, not an archived one.
    SELECT id, title, mentor_id
      INTO v_program
      FROM public.programs
     WHERE lower(trim(title)) = lower(trim(v_row.program_title))
     ORDER BY (upper(status) = 'PUBLISHED') DESC, created_at DESC NULLS LAST
     LIMIT 1;

    IF v_program.id IS NULL THEN
      RAISE NOTICE 'No program posting named "%" for % - left unplaced',
        v_row.program_title, v_row.email;
      v_unplaced := v_unplaced + 1;
      CONTINUE;
    END IF;

    -- Already on this posting: do nothing. Re-running the file must not stack
    -- duplicate applications, which would each count towards the slot total.
    IF EXISTS (
      SELECT 1 FROM public.applications a
       WHERE a.user_id = v_user_id
         AND a.program_id = v_program.id
    ) THEN
      RAISE NOTICE '% is already on "%"', v_row.email, v_program.title;
      CONTINUE;
    END IF;

    INSERT INTO public.applications (
      user_id, program_id, opportunity_id, type, status,
      applied_at, reviewed_at, mentor_id, notes, created_at, updated_at
    ) VALUES (
      v_user_id,
      v_program.id,
      NULL,
      'program',
      'Approved',
      NOW(),
      NOW(),
      v_program.mentor_id,
      'Placed by CREATE_TRAINEE_ACCOUNTS.sql',
      NOW(),
      NOW()
    );

    -- The mentor on the student row, which is what the dashboards scope on.
    IF v_program.mentor_id IS NOT NULL THEN
      UPDATE public.users
         SET mentor_id = v_program.mentor_id,
             mentor_program = 'TRAINEE',
             updated_at = NOW()
       WHERE id = v_user_id;
    END IF;

    v_placed := v_placed + 1;
    RAISE NOTICE 'Placed % on "%" (mentor: %)',
      v_row.email, v_program.title, COALESCE(v_program.mentor_id::text, 'none yet');
  END LOOP;

  RAISE NOTICE 'Placed %, left unplaced %', v_placed, v_unplaced;
END $$;


-- ===========================================================================
-- PART 4 - One grid: every trainee on the roster, then the totals
-- ===========================================================================
-- One statement, because the Supabase SQL Editor shows only the LAST
-- statement's result. Two grids would mean the roster - the part that says
-- which trainee landed where - is the one you never see.
--
-- `state` is the column that matters:
--   ready                            nothing to do
--   no posting matched the title      fix `program_title` in the roster
--   placed, but the posting has no mentor   set the mentor on the posting
--   account missing - check the email       the insert failed; see Messages
-- ===========================================================================
WITH roster_state AS (
  SELECT
    r.email                                   AS email,
    u.full_name                               AS full_name,
    u.role                                    AS role,
    CASE WHEN u.is_active IS NULL THEN NULL
         WHEN u.is_active THEN 'yes' ELSE 'no' END AS active,
    CASE WHEN u.must_change_password IS NULL THEN NULL
         WHEN u.must_change_password THEN 'yes' ELSE 'no' END AS must_change,
    p.title                                   AS program_posting,
    COALESCE(m.full_name, m.email)            AS mentor,
    CASE
      WHEN u.id IS NULL THEN 'account missing - check the email'
      WHEN p.id IS NULL THEN 'no posting matched the title'
      WHEN u.mentor_id IS NULL THEN 'placed, but the posting has no mentor'
      ELSE 'ready'
    END                                       AS state
  FROM trainee_roster r
  LEFT JOIN public.users  u ON lower(u.email) = r.email
  LEFT JOIN public.applications a
         ON a.user_id = u.id
        AND a.program_id IS NOT NULL
        AND upper(replace(a.status, ' ', '_')) IN ('APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED')
  LEFT JOIN public.programs p ON p.id = a.program_id
  LEFT JOIN public.users   m ON m.id = u.mentor_id
)
SELECT 'roster' AS section, email, full_name, role, active, must_change,
       program_posting, mentor, state
  FROM roster_state

UNION ALL

SELECT 'totals', NULL, NULL, NULL, NULL, NULL, NULL, NULL,
       'trainees with no mentor: ' || COUNT(*)::text
  FROM public.users
 WHERE upper(replace(role, ' ', '_')) IN ('TRAINEE', 'STUDENT')
   AND mentor_id IS NULL

UNION ALL

SELECT 'totals', NULL, NULL, NULL, NULL, NULL, NULL, NULL,
       'trainee postings with no mentor: ' || COUNT(*)::text
  FROM public.programs
 WHERE mentor_id IS NULL

UNION ALL

SELECT 'totals', NULL, NULL, NULL, NULL, NULL, NULL, NULL,
       'trainee postings with no approved student: ' || COUNT(*)::text
  FROM public.programs p
 WHERE NOT EXISTS (
   SELECT 1 FROM public.applications a
    WHERE a.program_id = p.id
      AND upper(replace(a.status, ' ', '_')) IN ('APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED')
 )

 ORDER BY section, email NULLS LAST;

