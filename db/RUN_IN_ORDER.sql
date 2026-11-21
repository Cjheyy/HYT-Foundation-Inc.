-- ============================================================================
-- HYT FOUNDATION - EVERYTHING, IN ORDER, ONE PASTE
-- ============================================================================
--
-- EVERY STEP IS RE-RUNNABLE. Paste the whole thing again on a database where
-- some steps already ran and nothing doubles up:
--
--   Columns   -> ADD COLUMN IF NOT EXISTS
--   Policies  -> DROP POLICY IF EXISTS, then CREATE
--   Demo rows -> NOT EXISTS / ON CONFLICT guards
--   Mentors   -> the program is re-derived, not appended
--   Demo users-> looked up by email first, created only when missing
--
-- WHERE
--   Supabase dashboard > your project > SQL Editor > New query.
--   Select all of this file, paste, Run. One go.
--
-- READING THE RESULT
--   Each step prints verification tables. A result table = the step ran.
--   A red error = stop and send it to me; do not paste the next step.
--
-- NOT INCLUDED
--   db/seed/DEMO_90_CLEANUP.sql. Only needed if you already ran the OLD seed
--   that used @hytfoundation.org STUDENT addresses. See the very bottom.
-- ============================================================================


-- ############################################################################
-- ##
-- ##  STEP 1 of 7   -   DEMO_DATA_FLAGS.sql
-- ##
-- ##  Adds is_demo to 8 tables. Re-runnable.
-- ##
-- ############################################################################

-- ===========================================================================
-- DEMO DATA FLAGS
-- ===========================================================================
--
-- WHY
--   `users.is_demo` already exists (added by MENTOR_ROLE_MIGRATION.sql), which
--   is enough to mark a demo *account*.  It is not enough to mark a demo *row*:
--   once a demo student has attendance, reports, absences and certificates,
--   "delete the demo data" has to mean "delete exactly these rows" - not
--   "delete everything that looks like it might be fake".
--
--   This adds the same flag to every table the demo seeder writes into, so a
--   cleanup can be a single, reviewable `WHERE is_demo = true` per table
--   instead of a pile of heuristics.  Real rows keep the default (false) and
--   can never be selected by that predicate.
--
-- SAFETY
--   Additive and idempotent.  No existing row is updated, no column is dropped,
--   no policy changes.  Adding a NOT NULL column with a DEFAULT on PostgreSQL
--   11+ does not rewrite the table.
--
-- RUN ORDER
--   1. this file
--   2. db/seed/DEMO_10_SEED.sql        (create the demo cohort + activity)
--   3. db/seed/DEMO_90_CLEANUP.sql     (remove it again, when you want to)
-- ===========================================================================

BEGIN;

ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.ojt_records
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.daily_reports
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.absence_requests
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.ot_requests
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.certificates
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

-- Partial indexes: the cleanup filters on this column, and every real query
-- filters on everything except it.  A partial index keeps the demo rows cheap
-- to find without growing the index for the 99% of rows that are false.
CREATE INDEX IF NOT EXISTS idx_opportunities_demo      ON public.opportunities(is_demo)      WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_applications_demo       ON public.applications(is_demo)       WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_ojt_records_demo        ON public.ojt_records(is_demo)        WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_attendance_logs_demo    ON public.attendance_logs(is_demo)    WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_daily_reports_demo      ON public.daily_reports(is_demo)      WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_absence_requests_demo   ON public.absence_requests(is_demo)   WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_ot_requests_demo        ON public.ot_requests(is_demo)        WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_certificates_demo       ON public.certificates(is_demo)       WHERE is_demo;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: every table below must report has_is_demo = true.
-- ---------------------------------------------------------------------------
SELECT
  t.table_name,
  EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = t.table_name
      AND c.column_name = 'is_demo'
  ) AS has_is_demo
FROM (VALUES
  ('users'), ('opportunities'), ('applications'), ('ojt_records'),
  ('attendance_logs'), ('daily_reports'), ('absence_requests'),
  ('ot_requests'), ('certificates')
) AS t(table_name)
ORDER BY t.table_name;


-- ############################################################################
-- ##
-- ##  STEP 2 of 7   -   PATCH_MENTOR_RECORDS_RLS.sql
-- ##
-- ##  Gap fix. certificates and ojt_records had NO mentor SELECT policy.
--   Re-runnable (DROP POLICY IF EXISTS first).
-- ##
-- ############################################################################

-- ===========================================================================
-- PATCH - let a mentor read their own students' certificates and OJT records
-- ===========================================================================
--
-- WHY
--   MENTOR_ROLE_MIGRATION.sql added mentor SELECT policies for users,
--   attendance_logs, daily_reports and absence_requests, and
--   PATCH_MENTOR_APPLICATIONS_RLS.sql covered applications.  Two tables were
--   left behind:
--
--     certificates  - only "Users can view own certificates" (student_id =
--                     auth.uid()) and the admin policy exist, so a mentor's
--                     Certificates screen comes back empty forever.
--     ojt_records   - same story, and this one also feeds the "Building /
--                     Office" column of the printable DTR, so a mentor's DTR
--                     prints a blank station.
--
--   Both failures are silent: RLS filters rows out, it does not raise, so the
--   screens just look empty instead of broken.
--
-- WHAT IT ADDS
--   One permissive SELECT policy per table, scoped by hyt_is_mentor_of().
--   Read-only on purpose - issuing a certificate and editing an OJT record stay
--   administrative acts.
--
-- SAFETY
--   * RLS is not enabled here. If the table already has RLS on, these policies
--     take effect; if it is off, they are inert.
--   * No existing policy is dropped.
--   * A mentor cannot see another mentor's student: hyt_is_mentor_of() is
--     false for them and the policy simply does not match.
--
-- HOW TO RUN
--   SQL Editor -> paste -> Run. Safe to run twice.
-- ===========================================================================

BEGIN;

DROP POLICY IF EXISTS certificates_select_mentor ON public.certificates;
CREATE POLICY certificates_select_mentor ON public.certificates
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(student_id));

DROP POLICY IF EXISTS ojt_records_select_mentor ON public.ojt_records;
CREATE POLICY ojt_records_select_mentor ON public.ojt_records
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(student_id));

COMMIT;

-- Verification: each row should report rls_enabled = true and mentor_policies = 1.
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  (SELECT COUNT(*) FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = c.relname
      AND p.policyname IN ('certificates_select_mentor', 'ojt_records_select_mentor')
  ) AS mentor_policies
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('certificates', 'ojt_records')
ORDER BY c.relname;


-- ############################################################################
-- ##
-- ##  STEP 3 of 7   -   PATCH_OT_REQUESTS_RLS.sql
-- ##
-- ##  Gap fix. ot_requests had RLS OFF entirely. Re-runnable.
-- ##
-- ############################################################################

-- ===========================================================================
-- PATCH - row level security for ot_requests
-- ===========================================================================
--
-- WHY
--   `ot_requests` is the only table the OJT tracking migration created without
--   enabling RLS or defining a single policy.  In practice that means any
--   signed-in account can read every overtime request in the database - and,
--   once the mentor OT Approvals screen ships, a mentor would see every
--   student's requests rather than only their own students'.  It also means a
--   trainee could update someone else's request directly through the API.
--
--   The screen is not the security boundary; the policy is.
--
-- WHAT IT DOES
--   Turns RLS on and adds the six policies the app actually needs:
--
--     own SELECT / INSERT   the trainee files and reads their own requests
--     admin ALL             the administrator reviews every request
--     mentor SELECT/UPDATE  a mentor reads and decides their own students'
--
--   There is deliberately no "update own" policy: a trainee cannot flip their
--   own request to APPROVED, which is the whole point of the approval.
--
-- SAFETY
--   * Idempotent: every policy is dropped before it is created.
--   * Enabling RLS on a table with no policies would have locked everyone out;
--     the policies are created in the same transaction, before the commit.
--   * Existing rows are untouched.
--
-- HOW TO RUN
--   SQL Editor -> paste -> Run. Safe to run twice.
-- ===========================================================================

BEGIN;

ALTER TABLE public.ot_requests ENABLE ROW LEVEL SECURITY;

-- Owner -----------------------------------------------------------------
DROP POLICY IF EXISTS ot_requests_select_own ON public.ot_requests;
CREATE POLICY ot_requests_select_own ON public.ot_requests
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS ot_requests_insert_own ON public.ot_requests;
CREATE POLICY ot_requests_insert_own ON public.ot_requests
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- Administrator ---------------------------------------------------------
DROP POLICY IF EXISTS ot_requests_select_admin ON public.ot_requests;
CREATE POLICY ot_requests_select_admin ON public.ot_requests
  FOR SELECT TO authenticated
  USING (public.is_hyt_admin());

DROP POLICY IF EXISTS ot_requests_admin_all ON public.ot_requests;
CREATE POLICY ot_requests_admin_all ON public.ot_requests
  FOR ALL TO authenticated
  USING (public.is_hyt_admin())
  WITH CHECK (public.is_hyt_admin());

-- Mentor ----------------------------------------------------------------
DROP POLICY IF EXISTS ot_requests_select_mentor ON public.ot_requests;
CREATE POLICY ot_requests_select_mentor ON public.ot_requests
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(user_id));

DROP POLICY IF EXISTS ot_requests_update_mentor ON public.ot_requests;
CREATE POLICY ot_requests_update_mentor ON public.ot_requests
  FOR UPDATE TO authenticated
  USING (public.hyt_is_mentor_of(user_id))
  WITH CHECK (public.hyt_is_mentor_of(user_id));

COMMIT;

-- Verification: rls_enabled must be true and all six policies present.
SELECT
  c.relrowsecurity AS rls_enabled,
  (SELECT COUNT(*) FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'ot_requests') AS policy_count,
  (SELECT string_agg(p.policyname, ', ' ORDER BY p.policyname) FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'ot_requests') AS policies
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'ot_requests';


-- ############################################################################
-- ##
-- ##  STEP 4 of 7   -   DEMO_10_SEED.sql
-- ##
-- ##  The demo cohort: 3 demo OJT mentors, 9 OJT/Intern students, 21 weekdays
--   of attendance, daily reports, absences, OT requests, 1 certificate.
--
--   Section 0b creates its own demo mentors (demo.mentor1/2/3) scoped to
--   OJT, and the students inherit that program. The REAL mentor1/2/3
--   accounts and their Trainee students are not touched.
--
--   Re-runnable: every insert is guarded by NOT EXISTS / ON CONFLICT, and
--   existing demo rows are updated in place.
-- ##
-- ############################################################################

-- ===========================================================================
-- DEMO COHORT SEED
-- ===========================================================================
--
-- WHAT THIS DOES
--   Creates a self-contained demo cohort so every screen has something real to
--   show: nine OJT/Intern students spread across three demo mentors, one
--   published OJT posting, an OJT record each, about a month of attendance,
--   daily reports, absence requests, OT requests and one issued certificate.
--
--   THE DEMO COHORT IS ISOLATED.
--   Section 0b creates its own three OJT mentors (demo.mentor1/2/3). The real
--   mentor1/2/3 accounts are never read, written or reassigned, so a real
--   supervisor's roster stays exactly as it is.
--
--   THE PROGRAM IS INHERITED FROM THE MENTOR.
--   A mentor is scoped to one program (users.mentor_program, set by
--   db/migrations/MENTOR_PROGRAM_SCOPING.sql) and assign_student_to_mentor()
--   refuses a cross-program pair. So each demo student is created with the
--   role that matches the mentor they are assigned to:
--
--     mentor_program = 'TRAINEE'  ->  student role 'Trainee'
--     mentor_program = 'OJT'      ->  student role 'OJT/Intern'
--
--   Section 0b scopes the demo mentors to OJT, so the cohort comes out
--   OJT/Intern. An earlier draft hard-coded the same role AND reused the real
--   mentors, which put every demo student into the mismatch report once those
--   mentors were correctly scoped to TRAINEE.
--
-- WHAT THIS DOES NOT DO
--   It never reads, updates or deletes a row that is not flagged `is_demo`.
--   Real accounts are invisible to every statement below - each one is scoped
--   by `is_demo = true` or by the exact email in the `v_people` list.
--
-- PREREQUISITES
--   None. Section 0 adds every column the seed writes and section 0b creates
--   its own mentors, so this file does not need DEMO_DATA_FLAGS.sql,
--   SUPABASE_SLOT_CERTIFICATE_MIGRATION.sql or SEED_MENTOR_ACCOUNTS.sql to
--   have been run first. Two earlier runs failed on exactly that assumption.
--
-- LOGINS CREATED
--   demo.andrea.villanueva@gmail.com     HytDemo2026!   (OJT/Intern)
--   ... one address per person below, same password.
--
--   demo.mentor1@hytfoundation.org        HytDemo2026!   (MENTOR, OJT)
--   demo.mentor2@hytfoundation.org        HytDemo2026!
--   demo.mentor3@hytfoundation.org        HytDemo2026!
--
--   The student addresses are @gmail.com on purpose: RegisterWizard.jsx refuses
--   anything that does not end in "@gmail.com", so a demo student on another
--   domain would be a record the app itself would never have accepted.
--
-- RE-RUNNABLE
--   Every insert is guarded by NOT EXISTS, so running it twice does not
--   duplicate anything - including attendance and daily reports, which are
--   guarded in the query rather than only by the unique (user_id, date) index
--   that a migration would have created.
--
-- TO REMOVE IT AGAIN
--   db/seed/DEMO_90_CLEANUP.sql
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. SCHEMA GUARDS
--
--    Every column this script writes is declared here with ADD COLUMN IF NOT
--    EXISTS.  Two runs in a row failed on a column that a file in db/migrations
--    would have added but that this database never received:
--
--      ERROR 42703: column "is_demo" of relation "opportunities" does not exist
--      ERROR 42703: column "recipient_name" of relation "certificates" ...
--
--    Neither was a bug in the seed; both were a schema that was older than the
--    repository.  Declaring the columns here makes this one paste that cannot
--    depend on which migrations were run first, and every statement is a no-op
--    on a database that is already up to date.
--
--    Nothing is dropped, renamed or narrowed.  The canonical definitions still
--    live in db/migrations/DEMO_DATA_FLAGS.sql and
--    db/migrations/SUPABASE_SLOT_CERTIFICATE_MIGRATION.sql; this is the same
--    DDL, repeated so the seeder can stand on its own.
-- ---------------------------------------------------------------------------
ALTER TABLE public.users ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS first_name VARCHAR(100),
  ADD COLUMN IF NOT EXISTS last_name VARCHAR(100),
  ADD COLUMN IF NOT EXISTS school VARCHAR(255),
  ADD COLUMN IF NOT EXISTS course VARCHAR(100),
  ADD COLUMN IF NOT EXISTS year_level VARCHAR(20),
  ADD COLUMN IF NOT EXISTS required_hours INTEGER,
  ADD COLUMN IF NOT EXISTS rendered_hours NUMERIC(8, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS application_status VARCHAR(30) DEFAULT 'PENDING_APPROVAL',
  ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  -- Read by section 1 to decide each demo student's role. Declared here so the
  -- seed does not require MENTOR_PROGRAM_SCOPING.sql to have run first; that
  -- file is still the one that adds the CHECK constraint and the guard.
  ADD COLUMN IF NOT EXISTS mentor_program TEXT,
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS total_slots INTEGER,
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.ojt_records
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS latitude NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS longitude NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS location_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS pending_end_time TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS duration_seconds INTEGER,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS requested_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS admin_note TEXT,
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.daily_reports
  ADD COLUMN IF NOT EXISTS accomplishments TEXT,
  ADD COLUMN IF NOT EXISTS admin_note TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.absence_requests
  ADD COLUMN IF NOT EXISTS admin_note TEXT,
  ADD COLUMN IF NOT EXISTS noted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.ot_requests
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.certificates
  ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS recipient_email VARCHAR(255),
  ADD COLUMN IF NOT EXISTS certificate_type VARCHAR(100),
  ADD COLUMN IF NOT EXISTS hours_completed INTEGER,
  ADD COLUMN IF NOT EXISTS signatory_one_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS signatory_one_title VARCHAR(255),
  ADD COLUMN IF NOT EXISTS signatory_two_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS signatory_two_title VARCHAR(255),
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 0b. DEMO OJT MENTORS
--
--     The demo cohort is OJT, so it needs OJT mentors. Reusing the real
--     mentor1/2/3 accounts was wrong twice over:
--
--       * their real students are all Trainees, so mentor_program = 'TRAINEE';
--         an OJT demo student under a TRAINEE mentor is exactly the mismatch
--         that assign_student_to_mentor() refuses;
--       * it pushed nine demo rows into a real supervisor's roster.
--
--     These three are separate accounts, flagged is_demo, scoped to OJT. The
--     real mentors are not read, written or reassigned by this block.
--
--     promote_to_mentor() is NOT used: it is guarded by is_hyt_admin() and
--     auth.uid() is NULL in the SQL Editor. This writes the same four columns
--     that function writes (role, is_active, application_status, full_name),
--     plus mentor_program and is_demo.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_mentor RECORD;
  v_id     UUID;
BEGIN
  FOR v_mentor IN
    SELECT * FROM (VALUES
      ('Demo OJT Mentor One',   'demo.mentor1@hytfoundation.org'),
      ('Demo OJT Mentor Two',   'demo.mentor2@hytfoundation.org'),
      ('Demo OJT Mentor Three', 'demo.mentor3@hytfoundation.org')
    ) AS t(full_name, email)
  LOOP
    v_id := NULL;

    SELECT id INTO v_id FROM public.users WHERE lower(email) = lower(v_mentor.email);
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM auth.users WHERE lower(email) = lower(v_mentor.email);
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
        v_id, 'authenticated', 'authenticated',
        lower(v_mentor.email),
        crypt('HytDemo2026!', gen_salt('bf')),
        NOW(), NOW(), NOW(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        -- The signup trigger only accepts Trainee / OJT-Intern; the promotion
        -- below is what actually makes this account a mentor.
        jsonb_build_object('full_name', v_mentor.full_name, 'requested_role', 'Trainee'),
        '', '', '', ''
      );

      INSERT INTO auth.identities (
        id, provider_id, user_id, identity_data, provider,
        last_sign_in_at, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), v_id::text, v_id,
        jsonb_build_object('sub', v_id::text, 'email', lower(v_mentor.email), 'email_verified', true),
        'email', NOW(), NOW(), NOW()
      );
    END IF;

    INSERT INTO public.users (id, email, full_name, role, is_active, application_status, is_demo)
    SELECT v_id, lower(v_mentor.email), v_mentor.full_name, 'Trainee', true, 'APPROVED', true
    WHERE NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_id);

    UPDATE public.users
    SET role = 'MENTOR',
        full_name = v_mentor.full_name,
        is_active = true,
        application_status = 'APPROVED',
        mentor_program = 'OJT',
        is_demo = true,
        updated_at = NOW()
    WHERE id = v_id;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 1. The demo students
--
--    The first person is deliberately "nearly finished": a shorter requirement
--    (120 h instead of 486 h) and, in section 4, an OJT record already marked
--    Completed. That is what makes the issued certificate in section 9 rest on
--    real numbers instead of being decorative.
--
--    Section 4 keys "who is completed" off `required_hours <= 120`, not off an
--    email address, so renaming a demo account cannot move the certificate.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_person   RECORD;
  v_mentor   UUID;
  v_admin    UUID;
  v_id       UUID;
  v_program  TEXT;
  v_role     TEXT;
BEGIN
  SELECT id INTO v_admin
  FROM public.users
  WHERE UPPER(role) = 'ADMIN'
  ORDER BY created_at
  LIMIT 1;

  FOR v_person IN
    SELECT * FROM (VALUES
      (1, 'Andrea Villanueva', 'demo.andrea.villanueva@gmail.com', 'Andrea', 'Villanueva',
       'Polytechnic University of the Philippines', 'BS Information Technology', '3rd Year', 120,
       'demo.mentor1@hytfoundation.org'),
      (2, 'Mark Joseph Santos', 'demo.mark.santos@gmail.com', 'Mark Joseph', 'Santos',
       'Quezon City University', 'BS Computer Science', '4th Year', 486,
       'demo.mentor1@hytfoundation.org'),
      (3, 'Nicole Ramos', 'demo.nicole.ramos@gmail.com', 'Nicole', 'Ramos',
       'University of the East', 'BS Business Administration', '3rd Year', 486,
       'demo.mentor1@hytfoundation.org'),
      (4, 'Kevin Delos Reyes', 'demo.kevin.delosreyes@gmail.com', 'Kevin', 'Delos Reyes',
       'Technological University of the Philippines', 'BS Information Systems', '4th Year', 486,
       'demo.mentor2@hytfoundation.org'),
      (5, 'Jasmine Cruz', 'demo.jasmine.cruz@gmail.com', 'Jasmine', 'Cruz',
       'Far Eastern University', 'BS Accountancy', '3rd Year', 486,
       'demo.mentor2@hytfoundation.org'),
      (6, 'Paolo Mendoza', 'demo.paolo.mendoza@gmail.com', 'Paolo', 'Mendoza',
       'Mapua University', 'BS Computer Engineering', '4th Year', 486,
       'demo.mentor2@hytfoundation.org'),
      (7, 'Aira Bautista', 'demo.aira.bautista@gmail.com', 'Aira', 'Bautista',
       'Centro Escolar University', 'BS Office Administration', '2nd Year', 486,
       'demo.mentor3@hytfoundation.org'),
      (8, 'Rico Navarro', 'demo.rico.navarro@gmail.com', 'Rico', 'Navarro',
       'STI College', 'BS Information Technology', '3rd Year', 486,
       'demo.mentor3@hytfoundation.org'),
      (9, 'Trisha Lim', 'demo.trisha.lim@gmail.com', 'Trisha', 'Lim',
       'San Beda University', 'BS Marketing Management', '4th Year', 486,
       'demo.mentor3@hytfoundation.org')
    ) AS t(ordinal, full_name, email, first_name, last_name, school, course, year_level, req_hours, mentor_email)
  LOOP
    v_id := NULL;

    -- Resolve the mentor FIRST, because the demo student's program follows the
    -- mentor's program. A mentor is scoped to exactly one program
    -- (users.mentor_program, see MENTOR_PROGRAM_SCOPING.sql) and
    -- assign_student_to_mentor() refuses a cross-program assignment. Hard-coding
    -- these nine as OJT/Intern put every one of them in the mismatch report the
    -- moment the mentors were correctly scoped to TRAINEE.
    --
    -- A mentor with no row here leaves v_mentor and v_program NULL; the role
    -- then falls back to OJT/Intern and the assignment block below reports the
    -- missing mentor instead of failing.
    SELECT id, UPPER(COALESCE(mentor_program, 'OJT'))
      INTO v_mentor, v_program
    FROM public.users
    WHERE lower(email) = lower(v_person.mentor_email)
      AND UPPER(role) = 'MENTOR';

    v_role := CASE WHEN v_program = 'TRAINEE' THEN 'Trainee' ELSE 'OJT/Intern' END;

    SELECT id INTO v_id FROM public.users WHERE lower(email) = lower(v_person.email);
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM auth.users WHERE lower(email) = lower(v_person.email);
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
        v_id, 'authenticated', 'authenticated',
        lower(v_person.email),
        crypt('HytDemo2026!', gen_salt('bf')),
        NOW(), NOW(), NOW(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object(
          'full_name', v_person.full_name,
          'requested_role', v_role
        ),
        '', '', '', ''
      );

      INSERT INTO auth.identities (
        id, provider_id, user_id, identity_data, provider,
        last_sign_in_at, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), v_id::text, v_id,
        jsonb_build_object('sub', v_id::text, 'email', lower(v_person.email), 'email_verified', true),
        'email', NOW(), NOW(), NOW()
      );
    END IF;

    -- Profile row. The signup trigger usually made one already, so this is an
    -- upsert-ish: insert only when missing, then set the demo fields on the row
    -- that exists.
    INSERT INTO public.users (
      id, email, full_name, first_name, last_name, role,
      school, course, year_level, required_hours,
      is_active, application_status, is_demo
    )
    SELECT
      v_id, lower(v_person.email), v_person.full_name, v_person.first_name, v_person.last_name,
      v_role, v_person.school, v_person.course, v_person.year_level, v_person.req_hours,
      true, 'APPROVED', true
    WHERE NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_id);

    UPDATE public.users
    SET full_name = v_person.full_name,
        first_name = v_person.first_name,
        last_name = v_person.last_name,
        role = v_role,
        school = v_person.school,
        course = v_person.course,
        year_level = v_person.year_level,
        required_hours = v_person.req_hours,
        is_active = true,
        application_status = 'APPROVED',
        is_demo = true,
        updated_at = NOW()
    WHERE id = v_id;

    -- Assignment. Done directly rather than through assign_student_to_mentor()
    -- because that RPC is guarded by is_hyt_admin() and auth.uid() is NULL in
    -- the SQL Editor. This writes exactly what the RPC would have written -
    -- v_mentor was already resolved at the top of the loop, and the role was
    -- derived from that mentor's program, so the pair is consistent by
    -- construction.
    IF v_mentor IS NULL THEN
      RAISE NOTICE 'Skipped assignment for % - mentor % not found', v_person.email, v_person.mentor_email;
    ELSE
      IF NOT EXISTS (
        SELECT 1 FROM public.mentor_assignments
        WHERE student_id = v_id AND unassigned_at IS NULL
      ) THEN
        INSERT INTO public.mentor_assignments (student_id, mentor_id, assigned_by, note)
        VALUES (v_id, v_mentor, v_admin, 'Seeded demo cohort');
      END IF;

      UPDATE public.users SET mentor_id = v_mentor WHERE id = v_id;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. One published OJT posting for the cohort to sit in
-- ---------------------------------------------------------------------------
INSERT INTO public.opportunities (
  title, organization, description, category, location, setup, duration,
  required_hours, total_slots, available_slots, application_deadline, status, is_demo
)
SELECT
  'Web Development Intern (Demo Cohort)',
  'HYT Foundation Inc.',
  'Sample posting used by the demo cohort. Front-end and back-end tasks under the '
    || 'Foundation''s digital programs team: page builds, content updates, and '
    || 'attendance/report tooling.',
  'OJT',
  'HYT Building, Natividad, Quezon City',
  'On-site',
  '3 months',
  486,
  12,
  3,
  CURRENT_DATE + 30,
  'Published',
  true
WHERE NOT EXISTS (
  SELECT 1 FROM public.opportunities
  WHERE is_demo AND title = 'Web Development Intern (Demo Cohort)'
);

-- ---------------------------------------------------------------------------
-- 3. Applications into that posting
-- ---------------------------------------------------------------------------
INSERT INTO public.applications (
  user_id, opportunity_id, type, status, applied_at, reviewed_at, reviewed_by, notes, is_demo
)
SELECT
  s.id,
  o.id,
  'opportunity',
  'Accepted',
  NOW() - INTERVAL '32 days',
  NOW() - INTERVAL '31 days',
  s.mentor_id,
  'Accepted for the demo cohort.',
  true
FROM public.users s
CROSS JOIN public.opportunities o
WHERE s.is_demo
  AND UPPER(s.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
  AND o.is_demo
  AND o.title = 'Web Development Intern (Demo Cohort)'
  AND NOT EXISTS (
    SELECT 1 FROM public.applications a
    WHERE a.user_id = s.id AND a.opportunity_id = o.id
  );

-- ---------------------------------------------------------------------------
-- 4. OJT records (this is what makes the DTR "Building / Office" column fill)
--
--    completed_hours is recomputed in section 10 from the seeded attendance,
--    so it is inserted as 0 here rather than guessed.
-- ---------------------------------------------------------------------------
INSERT INTO public.ojt_records (
  student_id, opportunity_id, status, start_date, end_date,
  required_hours, completed_hours, workplace, supervisor, is_demo
)
SELECT
  s.id,
  o.id,
  -- The student seeded with the short requirement (120 h) is the one whose
  -- record is already Completed, which is what the issued certificate in
  -- section 9 rests on. Keyed on a data property, not on an email address, so
  -- renaming a demo account cannot silently move the certificate.
  CASE WHEN COALESCE(s.required_hours, 0) <= 120 THEN 'Completed' ELSE 'Active' END,
  CURRENT_DATE - 30,
  CASE WHEN COALESCE(s.required_hours, 0) <= 120 THEN CURRENT_DATE - 1 ELSE NULL END,
  CASE WHEN COALESCE(s.required_hours, 0) <= 120 THEN 120 ELSE 486 END,
  0,
  'HYT Building, Natividad, Quezon City',
  COALESCE(m.full_name, 'Mentor'),
  true
FROM (
  SELECT u.id, u.mentor_id, u.required_hours
  FROM public.users u
  WHERE u.is_demo AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
) s
CROSS JOIN public.opportunities o
LEFT JOIN public.users m ON m.id = s.mentor_id
WHERE o.is_demo
  AND o.title = 'Web Development Intern (Demo Cohort)'
  AND NOT EXISTS (
    SELECT 1 FROM public.ojt_records r
    WHERE r.student_id = s.id AND r.opportunity_id = o.id
  );

-- ---------------------------------------------------------------------------
-- 5. Attendance: the 21 most recent weekdays before today
--
--    Mix per student, deterministic (no random()) so a re-run produces the same
--    picture:
--      every 11th student-day        REJECTED  (no hours, has a note)
--      the newest day, every 3rd     PENDING_CLOCK_OUT  (sits in the mentor queue)
--      everything else               APPROVED
-- ---------------------------------------------------------------------------
WITH demo_students AS (
  SELECT u.id, u.mentor_id, ROW_NUMBER() OVER (ORDER BY u.email) AS rn
  FROM public.users u
  WHERE u.is_demo
    AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
),
days AS (
  SELECT g.ts::date AS day
  FROM generate_series(
    (CURRENT_DATE - INTERVAL '29 days')::date,
    (CURRENT_DATE - INTERVAL '1 day')::date,
    INTERVAL '1 day'
  ) AS g(ts)
  WHERE EXTRACT(ISODOW FROM g.ts) BETWEEN 1 AND 5
  ORDER BY g.ts DESC
  LIMIT 21
),
grid AS (
  SELECT
    s.id AS user_id,
    s.mentor_id,
    s.rn,
    d.day,
    ROW_NUMBER() OVER (PARTITION BY s.id ORDER BY d.day DESC) AS recency,
    ((s.rn * 7 + EXTRACT(DAY FROM d.day)::int) % 11) AS v
  FROM demo_students s
  CROSS JOIN days d
),
calc AS (
  SELECT
    g.*,
    ((g.day + TIME '09:00') AT TIME ZONE 'Asia/Manila') + (((g.v % 5)::int) * INTERVAL '1 minute') AS in_ts,
    ((g.day + TIME '17:00') AT TIME ZONE 'Asia/Manila') + ((((g.v * 3) % 30)::int) * INTERVAL '1 minute') AS out_ts,
    CASE
      WHEN g.v = 0 THEN 'REJECTED'
      WHEN g.recency = 1 AND (g.rn % 3) = 1 THEN 'PENDING_CLOCK_OUT'
      ELSE 'APPROVED'
    END AS st
  FROM grid g
)
INSERT INTO public.attendance_logs (
  user_id, date, time_in, time_out, rendered_hours, status,
  latitude, longitude, location_name,
  pending_end_time, duration_seconds, admin_note,
  approved_at, approved_by, requested_at, created_at, updated_at, is_demo
)
SELECT
  c.user_id,
  c.day,
  c.in_ts,
  CASE WHEN c.st = 'APPROVED' THEN c.out_ts ELSE NULL END,
  CASE WHEN c.st = 'REJECTED' THEN 0
       ELSE ROUND(EXTRACT(EPOCH FROM (c.out_ts - c.in_ts)) / 3600.0, 4) END,
  c.st,
  CASE WHEN (c.rn % 2) = 1 THEN 14.642625282062204 ELSE 14.604736146553744 END,
  CASE WHEN (c.rn % 2) = 1 THEN 121.02453106633574  ELSE 121.05314663304407  END,
  CASE WHEN (c.rn % 2) = 1 THEN 'HYT Building, Natividad, Quezon City'
       ELSE 'Atlanta San Juan Building, San Juan City' END,
  -- pending_end_time and duration_seconds are filled for the rows that are
  -- still waiting too: approve_attendance_request() reads pending_end_time to
  -- settle time_out, and hyt_freeze_attendance_timer() reads duration_seconds
  -- to settle rendered_hours. Leaving them NULL would make the mentor's own
  -- "Accept" button credit the wrong number of hours.
  CASE WHEN c.st IN ('APPROVED', 'PENDING_CLOCK_OUT') THEN c.out_ts ELSE NULL END,
  CASE WHEN c.st IN ('APPROVED', 'PENDING_CLOCK_OUT')
       THEN EXTRACT(EPOCH FROM (c.out_ts - c.in_ts))::int ELSE NULL END,
  CASE WHEN c.st = 'REJECTED'
       THEN 'Time-out was not recorded on site. File an OT request if you were working.'
       ELSE NULL END,
  CASE WHEN c.st = 'APPROVED' THEN c.out_ts + INTERVAL '25 minutes' ELSE NULL END,
  CASE WHEN c.st = 'APPROVED' THEN c.mentor_id ELSE NULL END,
  c.in_ts,
  c.in_ts,
  NOW(),
  true
FROM calc c
-- Guarded in the query as well as by ON CONFLICT: the unique (user_id, date)
-- index is created by a migration, and this database has already shown that not
-- every migration in the repository was applied. Without this, a second run on
-- a database missing that index would silently double every day.
WHERE NOT EXISTS (
  SELECT 1 FROM public.attendance_logs al
  WHERE al.user_id = c.user_id AND al.date = c.day
)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 6. Daily reports for every approved day
--    The two most recent approved days stay PENDING so the mentor queue is not
--    empty on a fresh database.
-- ---------------------------------------------------------------------------
WITH approved AS (
  SELECT
    al.user_id,
    al.date,
    al.approved_by,
    ROW_NUMBER() OVER (PARTITION BY al.user_id ORDER BY al.date DESC) AS recency,
    EXTRACT(DAY FROM al.date)::int AS dom
  FROM public.attendance_logs al
  WHERE al.is_demo
    AND UPPER(al.status) = 'APPROVED'
)
INSERT INTO public.daily_reports (
  user_id, report_date, accomplishments, status, admin_note,
  reviewed_by, reviewed_at, created_at, updated_at, is_demo
)
SELECT
  a.user_id,
  a.date,
  (ARRAY[
    'Updated the program pages and fixed the broken registration links. Attended the team stand-up.',
    'Encoded beneficiary records from the field visit and cross-checked them against the master list.',
    'Prepared the attendance summary for the week and flagged three incomplete logs.',
    'Drafted social media captions for the upcoming community activity and scheduled the posts.',
    'Reviewed pull requests, cleaned up the stylesheet, and documented the deployment steps.',
    'Assisted walk-in applicants at the office and answered enquiries about the OJT program.'
  ])[1 + (a.dom % 6)] AS accomplishments,
  CASE WHEN a.recency <= 2 THEN 'PENDING' ELSE 'APPROVED' END,
  NULL,
  CASE WHEN a.recency <= 2 THEN NULL ELSE a.approved_by END,
  CASE WHEN a.recency <= 2 THEN NULL ELSE (a.date + TIME '18:00') AT TIME ZONE 'Asia/Manila' END,
  (a.date + TIME '17:10') AT TIME ZONE 'Asia/Manila',
  NOW(),
  true
FROM approved a
WHERE NOT EXISTS (
  SELECT 1 FROM public.daily_reports dr
  WHERE dr.user_id = a.user_id AND dr.report_date = a.date
)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 7. Absence requests
--    Odd-numbered students: one upcoming day still waiting (Submitted).
--    Even-numbered: one past day already seen (Noted).
--    'Noted' is legal on both the original and the patched CHECK constraint,
--    so this script does not depend on db/patches/PATCH_ABSENCE_REVIEW.sql.
-- ---------------------------------------------------------------------------
WITH demo_students AS (
  SELECT u.id, ROW_NUMBER() OVER (ORDER BY u.email) AS rn
  FROM public.users u
  WHERE u.is_demo AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
)
INSERT INTO public.absence_requests (
  user_id, absence_date, reason, status, admin_note, noted_at, is_demo
)
SELECT
  s.id,
  CASE WHEN (s.rn % 2) = 1 THEN CURRENT_DATE + (2 + (s.rn % 4))::int
       ELSE CURRENT_DATE - (3 + (s.rn % 5))::int END,
  CASE WHEN (s.rn % 2) = 1
       THEN 'Medical check-up at the university clinic. I can send the certificate after the visit.'
       ELSE 'Family emergency. Informed the supervisor on the day itself.' END,
  CASE WHEN (s.rn % 2) = 1 THEN 'Submitted' ELSE 'Noted' END,
  CASE WHEN (s.rn % 2) = 1 THEN NULL ELSE 'Noted. Coordinate with your mentor for the make-up day.' END,
  CASE WHEN (s.rn % 2) = 1 THEN NULL ELSE NOW() - INTERVAL '2 days' END,
  true
FROM demo_students s
WHERE NOT EXISTS (
  SELECT 1 FROM public.absence_requests ar
  WHERE ar.user_id = s.id AND ar.is_demo
);

-- ---------------------------------------------------------------------------
-- 8. OT / extension requests
--    Every 4th student has one waiting; the next one has one already approved
--    (which is why their rendered hours are slightly higher than their logs).
-- ---------------------------------------------------------------------------
WITH demo_students AS (
  SELECT u.id, ROW_NUMBER() OVER (ORDER BY u.email) AS rn
  FROM public.users u
  WHERE u.is_demo AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
)
INSERT INTO public.ot_requests (
  user_id, requested_hours, reason, status, admin_note, created_at, updated_at, is_demo
)
SELECT
  s.id,
  CASE WHEN (s.rn % 4) = 1 THEN 2.0 ELSE 1.5 END,
  CASE WHEN (s.rn % 4) = 1
       THEN 'Stayed late to finish the beneficiary master list before the deadline.'
       ELSE 'Extended hours to cover the weekend outreach preparation.' END,
  CASE WHEN (s.rn % 4) = 1 THEN 'PENDING' ELSE 'APPROVED' END,
  CASE WHEN (s.rn % 4) = 1 THEN NULL ELSE 'Approved. Hours credited.' END,
  NOW() - ((s.rn % 6) + 1)::int * INTERVAL '1 day',
  NOW(),
  true
FROM demo_students s
WHERE (s.rn % 4) IN (1, 2)
  AND NOT EXISTS (
    SELECT 1 FROM public.ot_requests ot
    WHERE ot.user_id = s.id AND ot.is_demo
  );

-- ---------------------------------------------------------------------------
-- 9. One issued certificate for the student whose OJT record is Completed
--    Number format matches the app: HYT-YYYY-XXXXXX.
-- ---------------------------------------------------------------------------
INSERT INTO public.certificates (
  student_id, ojt_id, type, title, description,
  certificate_number, issue_date, status, issued_by,
  recipient_name, recipient_email, certificate_type, hours_completed,
  signatory_one_name, signatory_one_title,
  is_demo
)
SELECT
  r.student_id,
  r.id,
  'OJT Completion',
  'Certificate of Completion - On-the-Job Training',
  'Awarded for the successful completion of the required training hours under HYT Foundation Inc.',
  'HYT-2026-DEMO01',
  CURRENT_DATE - 1,
  'Issued',
  r.supervisor_id,
  r.student_name,
  r.student_email,
  'OJT Completion',
  r.completed_hours,
  r.supervisor_name,
  'Mentor / Supervisor',
  true
FROM (
  SELECT
    r.id,
    r.student_id,
    -- Derived here rather than read off the row: section 10 recomputes
    -- ojt_records.completed_hours, and this insert runs before it.
    COALESCE((
      SELECT FLOOR(SUM(al.rendered_hours))::int
      FROM public.attendance_logs al
      WHERE al.user_id = r.student_id AND UPPER(al.status) = 'APPROVED'
    ), 0) AS completed_hours,
    u.full_name  AS student_name,
    u.email      AS student_email,
    u.mentor_id  AS supervisor_id,
    m.full_name  AS supervisor_name
  FROM public.ojt_records r
  JOIN public.users u ON u.id = r.student_id
  LEFT JOIN public.users m ON m.id = u.mentor_id
  WHERE r.is_demo AND r.status = 'Completed'
) r
ON CONFLICT (certificate_number) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 10. Recompute the derived totals
--
--    The credit triggers on attendance_logs / ot_requests fire on UPDATE only,
--    so a direct INSERT does not move users.rendered_hours.  Rather than guess,
--    both totals are derived from the rows that now exist - the same formula the
--    triggers use, so the seeded state and a real approved day agree.
-- ---------------------------------------------------------------------------
UPDATE public.users u
SET rendered_hours = COALESCE((
      SELECT SUM(al.rendered_hours)
      FROM public.attendance_logs al
      WHERE al.user_id = u.id AND UPPER(al.status) = 'APPROVED'
    ), 0)
    + COALESCE((
      SELECT SUM(ot.requested_hours)
      FROM public.ot_requests ot
      WHERE ot.user_id = u.id AND UPPER(ot.status) = 'APPROVED'
    ), 0),
    updated_at = NOW()
WHERE u.is_demo
  AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT');

UPDATE public.ojt_records r
SET completed_hours = COALESCE((
      SELECT FLOOR(SUM(al.rendered_hours))::int
      FROM public.attendance_logs al
      WHERE al.user_id = r.student_id AND UPPER(al.status) = 'APPROVED'
    ), 0),
    updated_at = NOW()
WHERE r.is_demo;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification. Expect: 9 students over 3 mentors, and a non-zero count in
-- every column on the right.
-- ---------------------------------------------------------------------------
SELECT
  m.full_name AS mentor,
  COUNT(DISTINCT s.id) AS students,
  COUNT(DISTINCT al.id) FILTER (WHERE UPPER(al.status) = 'APPROVED') AS approved_logs,
  COUNT(DISTINCT al.id) FILTER (WHERE UPPER(al.status) LIKE 'PENDING%') AS pending_logs,
  COUNT(DISTINCT dr.id) AS reports,
  COUNT(DISTINCT ab.id) AS absences,
  COUNT(DISTINCT ot.id) AS ot_requests
FROM public.users m
LEFT JOIN public.users s
  ON s.mentor_id = m.id AND s.is_demo
LEFT JOIN public.attendance_logs al ON al.user_id = s.id AND al.is_demo
LEFT JOIN public.daily_reports dr   ON dr.user_id = s.id AND dr.is_demo
LEFT JOIN public.absence_requests ab ON ab.user_id = s.id AND ab.is_demo
LEFT JOIN public.ot_requests ot     ON ot.user_id = s.id AND ot.is_demo
WHERE UPPER(m.role) = 'MENTOR'
GROUP BY m.full_name
ORDER BY m.full_name;

SELECT email, full_name, required_hours, rendered_hours, mentor_id IS NOT NULL AS assigned
FROM public.users
WHERE is_demo AND UPPER(role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
ORDER BY email;


-- ############################################################################
-- ##
-- ##  STEP 5 of 7   -   PATCH_EVENT_EM_DASHES.sql
-- ##
-- ##  Replaces em dashes in event titles/descriptions. Re-runnable.
-- ##
-- ############################################################################

-- ===========================================================================
-- REMOVE EM DASHES FROM THE EVENT CONTENT
-- ===========================================================================
--
-- WHY
--   The four community events were seeded with em dashes. They read heavy in
--   the card layout and are inconsistent with the rest of the site's copy.
--
-- HOW
--   A targeted replace, not a blanket punctuation swap: the em dash in these
--   sentences introduces an explanation, so a colon is the natural substitute.
--   "bringing Hatid Kalinga, Mula sa Puso to life: a humanitarian initiative"
--   reads correctly; a comma there would read as a list item.
--
-- SAFETY
--   Only the four seeded events are touched (matched by title). No other row,
--   column or table is modified. Running it twice changes nothing the second
--   time, because the first run removes the character being matched.
-- ===========================================================================

BEGIN;

UPDATE public.events
SET description = replace(description, ' — ', ': '),
    updated_at = NOW()
WHERE description LIKE '%—%'
  AND (
    lower(title) IN (
      lower('Assembly of Dreamers'),
      lower('Typhoon Relief Donation Drive by HYT'),
      lower('HATID KALINGA, MULA SA PUSO')
    )
    OR lower(title) LIKE '%united for a cause%'
  );

UPDATE public.events
SET title = replace(title, ' — ', ': '),
    updated_at = NOW()
WHERE title LIKE '%—%'
  AND lower(title) LIKE '%united for a cause%';

COMMIT;

-- Verification: any em dash left in the four events?
SELECT title,
       (description LIKE '%—%') AS description_has_em_dash,
       (title LIKE '%—%') AS title_has_em_dash
FROM public.events
WHERE lower(title) IN (
  lower('Assembly of Dreamers'),
  lower('Typhoon Relief Donation Drive by HYT'),
  lower('HATID KALINGA, MULA SA PUSO')
)
OR lower(title) LIKE '%united for a cause%'
ORDER BY title;


-- ############################################################################
-- ##
-- ##  STEP 6 of 7   -   MENTOR_PROGRAM_SCOPING.sql  +  PATCH_MENTOR_PROGRAM_BACKFILL_FIX.sql
-- ##
-- ##  Adds users.mentor_program and the program guard. The second half re-derives
--   each mentor's program from the students they actually hold - the first
--   draft blanket-set everyone to OJT, which was wrong for this roster.
--   Re-runnable.
-- ##
-- ############################################################################

-- ===========================================================================
-- MENTOR PROGRAM SCOPING
-- ===========================================================================
--
-- WHY
--   HYT has exactly two student programs: Trainee and OJT/Intern
--   (src/data/accountTypes.js - "the two HYT account types"). A mentor was
--   treated as interchangeable, so a mentor who supervises Trainees could be
--   handed an OJT student and nothing objected. The two programs run different
--   workflows, different required hours and different approvals, so the
--   assignment has to respect the program.
--
-- WHAT THIS ADDS
--   1. `users.mentor_program` - 'TRAINEE' or 'OJT', set on mentor rows only.
--   2. A backfill so existing mentors keep working: each one inherits the
--      program of the students they already supervise (majority wins). A
--      mentor with no students defaults to OJT.
--   3. A rewrite of assign_student_to_mentor() that refuses a cross-program
--      assignment with a readable error instead of silently allowing it.
--
-- WHAT THIS DOES NOT DO
--   * No student row is touched.
--   * No existing assignment is closed or moved. If a mentor already holds a
--     student from the other program, that assignment stays exactly as it is -
--     this migration only guards NEW assignments. Fixing history is a data
--     decision, not a migration.
--   * `users.role` is unchanged. A student's program is derived from their
--     role, not stored twice:
--
--       role Trainee / STUDENT  -> 'TRAINEE'
--       role OJT/Intern         -> 'OJT'
--
-- RUN ORDER
--   After db/migrations/MENTOR_ROLE_MIGRATION.sql. Idempotent - safe to run
--   twice.
-- ===========================================================================

BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS mentor_program TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_mentor_program_check'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_mentor_program_check
      CHECK (mentor_program IS NULL OR mentor_program IN ('TRAINEE', 'OJT'));
  END IF;
END $$;

COMMENT ON COLUMN public.users.mentor_program IS
  'Which program a mentor supervises: TRAINEE or OJT. NULL on student and admin rows.';

-- Backfill from evidence, not from a guess.
--
-- An earlier draft set every existing mentor to 'OJT' on the assumption the
-- roster was OJT-heavy. On this database that was backwards: the students
-- those mentors actually hold are all Trainees, so every assignment landed in
-- the mismatch report and the admin "Assign student" dropdown offered the
-- wrong program. The rule is now: a mentor inherits the program of the
-- students they already supervise.
--
--   * mentor with students      -> the majority program among them
--   * mentor with no students   -> 'OJT' (the default a new mentor gets)
--   * exact tie (both programs) -> 'OJT', and reported for manual review
--
-- db/migrations/PATCH_MENTOR_PROGRAM_BACKFILL_FIX.sql re-runs exactly this
-- derivation, for a database where the first draft already ran.
WITH evidence AS (
  SELECT
    s.mentor_id,
    CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS program,
    COUNT(*) AS students
  FROM public.users s
  JOIN public.users m ON m.id = s.mentor_id
  WHERE UPPER(m.role) = 'MENTOR'
    -- Never-students are not evidence. Blacklist, not whitelist: the signup
    -- trigger stores the ROLE label ('OJT/Intern') as account_type, so a
    -- whitelist would drop every real student it did not happen to list.
    -- Full reasoning in db/migrations/PATCH_MENTOR_PROGRAM_BACKFILL_FIX.sql.
    AND LOWER(TRANSLATE(COALESCE(s.account_type, ''), ' _-/', ''))
        NOT IN ('admin', 'mentor', 'staff', 'training')
  GROUP BY 1, 2
),
winner AS (
  SELECT DISTINCT ON (mentor_id) mentor_id, program
  FROM evidence
  ORDER BY mentor_id, students DESC, program
)
UPDATE public.users u
SET mentor_program = COALESCE(w.program, 'OJT'),
    updated_at = NOW()
FROM (
  SELECT u2.id AS mentor_id, win.program
  FROM public.users u2
  LEFT JOIN winner win ON win.mentor_id = u2.id
  WHERE UPPER(u2.role) = 'MENTOR'
) w
WHERE u.id = w.mentor_id
  AND u.mentor_program IS NULL;

-- ---------------------------------------------------------------------------
-- assign_student_to_mentor(), now program-aware.
--
-- Body is the MENTOR_ROLE_MIGRATION.sql version plus the program guard; the
-- guard is the only behavioural change.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_student_to_mentor(
  p_student_id UUID,
  p_mentor_id  UUID,
  p_note       TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  student      public.users%ROWTYPE;
  mentor       public.users%ROWTYPE;
  previous_id  UUID;
  previous_name TEXT;
  student_program TEXT;
  mentor_program  TEXT;
BEGIN
  IF NOT public.is_hyt_admin() THEN
    RAISE EXCEPTION 'Only administrators may assign students';
  END IF;

  SELECT * INTO student FROM public.users WHERE id = p_student_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student % not found', p_student_id;
  END IF;

  SELECT * INTO mentor FROM public.users WHERE id = p_mentor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mentor % not found', p_mentor_id;
  END IF;

  IF UPPER(mentor.role) <> 'MENTOR' THEN
    RAISE EXCEPTION 'Account % is not a mentor', p_mentor_id;
  END IF;

  IF COALESCE(mentor.is_active, true) = false THEN
    RAISE EXCEPTION 'Mentor % is disabled; enable the account first', p_mentor_id;
  END IF;

  IF UPPER(student.role) = 'ADMIN' OR UPPER(student.role) = 'MENTOR' THEN
    RAISE EXCEPTION 'Only students can be assigned to a mentor';
  END IF;

  -- Program check. Derived from the role rather than a second column, so the
  -- two can never disagree.
  student_program := CASE
    WHEN UPPER(student.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE'
    ELSE 'OJT'
  END;
  mentor_program := UPPER(COALESCE(mentor.mentor_program, 'OJT'));

  IF mentor_program <> student_program THEN
    RAISE EXCEPTION
      'Program mismatch: % is a % mentor and % is a % student. Assign a % mentor instead.',
      mentor.full_name, mentor_program, student.full_name, student_program, student_program;
  END IF;

  previous_id := student.mentor_id;
  IF previous_id = p_mentor_id THEN
    RETURN jsonb_build_object(
      'success', true,
      'student_id', p_student_id,
      'mentor_id', p_mentor_id,
      'changed', false
    );
  END IF;

  IF previous_id IS NOT NULL THEN
    SELECT full_name INTO previous_name FROM public.users WHERE id = previous_id;
  END IF;

  -- Close the open assignment, if any.
  UPDATE public.mentor_assignments
  SET unassigned_at = NOW()
  WHERE student_id = p_student_id
    AND unassigned_at IS NULL;

  -- Open the new one.
  INSERT INTO public.mentor_assignments (student_id, mentor_id, assigned_by, note)
  VALUES (
    p_student_id,
    p_mentor_id,
    auth.uid(),
    NULLIF(TRIM(COALESCE(p_note, '')), '')
  );

  UPDATE public.users
  SET mentor_id = p_mentor_id,
      updated_at = NOW()
  WHERE id = p_student_id;

  RETURN jsonb_build_object(
    'success', true,
    'student_id', p_student_id,
    'mentor_id', p_mentor_id,
    'program', student_program,
    'previous_mentor_id', previous_id,
    'previous_mentor_name', previous_name,
    'changed', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_student_to_mentor(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_student_to_mentor(UUID, UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- set_mentor_program() - lets the admin console change a mentor's program.
--
-- A plain UPDATE would work (admins can write users), but this keeps the
-- "is this account really a mentor" check in one place.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_mentor_program(
  p_mentor_id UUID,
  p_program   TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target public.users%ROWTYPE;
  next_program TEXT;
BEGIN
  IF NOT public.is_hyt_admin() THEN
    RAISE EXCEPTION 'Only administrators may change a mentor program';
  END IF;

  next_program := UPPER(TRIM(COALESCE(p_program, '')));
  IF next_program NOT IN ('TRAINEE', 'OJT') THEN
    RAISE EXCEPTION 'Program must be TRAINEE or OJT, got %', p_program;
  END IF;

  SELECT * INTO target FROM public.users WHERE id = p_mentor_id FOR UPDATE;
  IF NOT FOUND OR UPPER(target.role) <> 'MENTOR' THEN
    RAISE EXCEPTION 'Account % is not a mentor', p_mentor_id;
  END IF;

  UPDATE public.users
  SET mentor_program = next_program,
      updated_at = NOW()
  WHERE id = p_mentor_id;

  RETURN jsonb_build_object(
    'success', true,
    'mentor_id', p_mentor_id,
    'mentor_program', next_program
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_mentor_program(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_mentor_program(UUID, TEXT) TO authenticated;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------

-- 1. Column + constraint present.
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'mentor_program'
  ) AS has_mentor_program,
  EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_mentor_program_check'
  ) AS has_check;

-- 2. Every mentor has a program.
SELECT mentor_program, COUNT(*) AS mentors
FROM public.users
WHERE UPPER(role) = 'MENTOR'
GROUP BY mentor_program
ORDER BY mentor_program;

-- 3. Any assignment that already crosses programs. Expected: 0 rows on a fresh
--    setup. A row here is history, not an error - it is listed so it can be
--    reviewed, not deleted automatically.
SELECT
  s.full_name AS student,
  s.role AS student_role,
  m.full_name AS mentor,
  m.mentor_program,
  CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS student_program
FROM public.users s
JOIN public.users m ON m.id = s.mentor_id
WHERE UPPER(m.role) = 'MENTOR'
  -- Real students only. An 'admin' or legacy 'Training' row sitting on a
  -- student role is reported by verification query 5, not here - otherwise
  -- this list can never reach zero rows no matter how correct the scoping is.
  AND LOWER(TRANSLATE(COALESCE(s.account_type, ''), ' _-/', ''))
      NOT IN ('admin', 'mentor', 'staff', 'training')
  AND UPPER(COALESCE(m.mentor_program, 'OJT'))
      <> CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END
ORDER BY s.full_name;



-- ----------------------------------------------------------------------------
-- (continued) PATCH_MENTOR_PROGRAM_BACKFILL_FIX.sql
-- ----------------------------------------------------------------------------

-- ===========================================================================
-- PATCH - MENTOR PROGRAM BACKFILL CORRECTION
-- ===========================================================================
--
-- WHY
--   An earlier version of MENTOR_PROGRAM_SCOPING.sql set every existing mentor
--   to mentor_program = 'OJT'. That was a guess about the roster, and on this
--   database the guess was wrong: the students those mentors actually supervise
--   are all Trainees.
--
--   The result was every assignment sitting in the mismatch report:
--
--     Alyssa Mercado          Trainee   Mentor One     OJT  <- mismatch
--     ...                     Trainee   Mentor Two     OJT  <- mismatch
--
--   Nothing is broken by that today - the guard only blocks NEW assignments -
--   but it does break two things:
--
--     1. Admin > Mentors > "Assign student" now offers a Trainee mentor's
--        assignable list as OJT students only, so the right student is not
--        in the dropdown at all.
--     2. Every new Trainee assignment to these mentors raises
--        "Program mismatch".
--
-- WHAT THIS DOES
--   Reads the students each mentor already holds and sets mentor_program from
--   that evidence, instead of from a guess. A mentor supervising 3 Trainees
--   becomes a TRAINEE mentor. A mentor with no students is left as it is.
--
-- WHAT THIS DOES NOT DO
--   * No student row is touched. No assignment is created, closed or moved.
--   * No account is deleted. Duplicate and test accounts are REPORTED at the
--     bottom, not removed - that is your call, not a migration's.
--
-- RUN ORDER
--   After db/migrations/MENTOR_PROGRAM_SCOPING.sql. Idempotent - running it
--   twice changes nothing the second time.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- NO TEMP TABLES, ON PURPOSE
--   The first version built two TEMP tables with `ON COMMIT DROP` and the SQL
--   Editor dropped them before the next statement could read them:
--
--     ERROR 42P01: relation "mentor_program_evidence" does not exist
--
--   `ON COMMIT DROP` ties the table's life to the transaction, and the editor
--   does not guarantee that the next statement is still inside it. A single
--   CTE-backed UPDATE needs no shared state at all, so the failure mode is
--   gone rather than worked around.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Evidence -> majority winner -> UPDATE, in one statement.
--
--   * mentor with students      -> the majority program among them
--   * mentor with no students   -> not in `winner`, so not matched, unchanged
--   * exact tie (both programs) -> 'OJT' via the ORDER BY tie-break, and
--                                  listed by verification query 3
-- ---------------------------------------------------------------------------
WITH evidence AS (
  SELECT
    s.mentor_id,
    CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS program,
    COUNT(*) AS students
  FROM public.users s
  JOIN public.users m ON m.id = s.mentor_id
  WHERE UPPER(m.role) = 'MENTOR'
    -- Never-students are not evidence. Blacklist, not whitelist: the signup
    -- trigger stores the ROLE label ('OJT/Intern') as account_type, so a
    -- whitelist would drop every real student it did not happen to list.
    -- Full reasoning in db/migrations/PATCH_MENTOR_PROGRAM_BACKFILL_FIX.sql.
    AND LOWER(TRANSLATE(COALESCE(s.account_type, ''), ' _-/', ''))
        NOT IN ('admin', 'mentor', 'staff', 'training')
  GROUP BY 1, 2
),
winner AS (
  SELECT DISTINCT ON (mentor_id) mentor_id, program
  FROM evidence
  ORDER BY mentor_id, students DESC, program
)
UPDATE public.users u
SET mentor_program = w.program,
    updated_at = NOW()
FROM winner w
WHERE u.id = w.mentor_id
  AND UPPER(COALESCE(u.mentor_program, '')) <> w.program;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------

-- 1. Assignments that still cross programs. EXPECTED: 0 ROWS.
--    A row here means the mentor has students from both programs, so no single
--    value can be right - fix those by hand with:
--      SELECT public.set_mentor_program('<mentor uuid>', 'TRAINEE');
SELECT
  s.full_name AS student,
  s.role AS student_role,
  m.full_name AS mentor,
  m.mentor_program,
  CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS student_program
FROM public.users s
JOIN public.users m ON m.id = s.mentor_id
WHERE UPPER(m.role) = 'MENTOR'
  -- Real students only. An 'admin' or legacy 'Training' row sitting on a
  -- student role is reported by verification query 5, not here - otherwise
  -- this list can never reach zero rows no matter how correct the scoping is.
  AND LOWER(TRANSLATE(COALESCE(s.account_type, ''), ' _-/', ''))
      NOT IN ('admin', 'mentor', 'staff', 'training')
  AND UPPER(COALESCE(m.mentor_program, 'OJT'))
      <> CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END
ORDER BY s.full_name;

-- 2. Mentor roster after the correction.
SELECT
  u.full_name AS mentor,
  u.email,
  u.mentor_program,
  COUNT(s.id) AS students,
  COUNT(s.id) FILTER (WHERE UPPER(s.role) IN ('TRAINEE', 'STUDENT')) AS trainees,
  COUNT(s.id) FILTER (WHERE UPPER(s.role) NOT IN ('TRAINEE', 'STUDENT')) AS ojt
FROM public.users u
LEFT JOIN public.users s ON s.mentor_id = u.id
WHERE UPPER(u.role) = 'MENTOR'
GROUP BY u.id, u.full_name, u.email, u.mentor_program
ORDER BY u.full_name;

-- 3. Mixed mentors - holds BOTH programs. REPORT ONLY. Each one needs a manual
--    decision (split the students, or give them a second mentor).
SELECT
  m.full_name AS mentor,
  m.mentor_program AS current_program,
  COUNT(*) FILTER (WHERE UPPER(s.role) IN ('TRAINEE', 'STUDENT')) AS trainees,
  COUNT(*) FILTER (WHERE UPPER(s.role) NOT IN ('TRAINEE', 'STUDENT')) AS ojt
FROM public.users m
JOIN public.users s ON s.mentor_id = m.id
WHERE UPPER(m.role) = 'MENTOR'
GROUP BY m.id, m.full_name, m.mentor_program
HAVING COUNT(*) FILTER (WHERE UPPER(s.role) IN ('TRAINEE', 'STUDENT')) > 0
   AND COUNT(*) FILTER (WHERE UPPER(s.role) NOT IN ('TRAINEE', 'STUDENT')) > 0
ORDER BY m.full_name;

-- 4. Duplicate student accounts - same full_name, more than one row.
--    REPORT ONLY. This is what put "Charles Kirby Valencia" on the list twice:
--    two separate user rows, not a duplicate assignment.
--    Decide which row is real before deleting anything - one of them may own
--    attendance, reports or a certificate.
SELECT
  u.full_name,
  COUNT(*) AS accounts,
  STRING_AGG(u.email, '  |  ' ORDER BY u.email) AS emails,
  STRING_AGG(u.id::TEXT, '  |  ' ORDER BY u.email) AS ids,
  STRING_AGG(COALESCE(u.mentor_id::TEXT, '(none)'), '  |  ' ORDER BY u.email) AS mentors
FROM public.users u
WHERE UPPER(u.role) IN ('TRAINEE', 'STUDENT', 'OJT/INTERN')
GROUP BY u.full_name
HAVING COUNT(*) > 1
ORDER BY u.full_name;

-- 5. Accounts on a student ROLE whose TYPE is never a student. REPORT ONLY.
--
--    Key on account_type, never on the name or the email. The first version
--    filtered `email ILIKE '%test%'`, which matches every account on the
--    @hyt.test dev domain - it returned six rows when only one was real and
--    buried the one that mattered under five false positives.
--
--    The second version whitelisted ('trainee', 'ojt-student') and that was
--    worse: the signup trigger stores the ROLE label as account_type, so all
--    nine demo students came back looking like impostors. Three vocabularies
--    share this column:
--
--      'trainee' | 'ojt-student'  the registration wizard (accountTypes.js)
--      'OJT/Intern' | 'Trainee'   the signup trigger fallback - the ROLE label
--      'Training' | 'admin'       the old seed and the test accounts
--
--    Only the last group is flagged here. "HYT Test Admin" is the example:
--    role = Trainee, account_type = 'admin'.
--
--    These are excluded from the mentor-program scoping on purpose - they are
--    not evidence of who a mentor serves. They are NOT deleted here.
SELECT
  u.id,
  u.full_name,
  u.email,
  u.role,
  u.account_type,
  u.is_demo,
  u.application_status,
  u.is_active,
  u.mentor_id,
  u.created_at
FROM public.users u
WHERE UPPER(u.role) IN ('TRAINEE', 'STUDENT', 'OJT/INTERN')
  AND LOWER(TRANSLATE(COALESCE(u.account_type, ''), ' _-/', ''))
      IN ('admin', 'mentor', 'staff', 'training')
ORDER BY u.full_name;


-- ############################################################################
-- ##
-- ##  STEP 7 of 7   -   SUPABASE_SLOT_CERTIFICATE_MIGRATION.sql
-- ##
-- ##  Certificate recipient/signatory columns. Without this, Admin > Issue
--   Certificate fails. Re-runnable.
-- ##
-- ############################################################################

-- HYT Foundation: slots + certificates hardening
-- Run this in Supabase SQL editor. All statements are idempotent.

-- 1. Total slots tracking for programs / opportunities
ALTER TABLE programs ADD COLUMN IF NOT EXISTS total_slots INTEGER;
ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS total_slots INTEGER;
-- Backfill total_slots from the legacy available_slots column.
UPDATE programs SET total_slots = available_slots WHERE total_slots IS NULL AND available_slots IS NOT NULL;
UPDATE opportunities SET total_slots = available_slots WHERE total_slots IS NULL AND available_slots IS NOT NULL;

-- 2. Certificates: recipient email + issuance metadata.
-- The app stores the recipient email so a certificate issued by email
-- appears on the matching dashboard even before student_id linkage is known.
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(255);
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS recipient_email VARCHAR(255);
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS certificate_type VARCHAR(100);
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS hours_completed INTEGER;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS signatory_one_name VARCHAR(255);
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS signatory_one_title VARCHAR(255);
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS signatory_two_name VARCHAR(255);
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS signatory_two_title VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_certificates_recipient_email ON certificates(recipient_email);

-- 3. Helpful indexes for slot + dashboard queries
CREATE INDEX IF NOT EXISTS idx_programs_available_slots ON programs(available_slots);
CREATE INDEX IF NOT EXISTS idx_opportunities_available_slots ON opportunities(available_slots);
CREATE INDEX IF NOT EXISTS idx_applications_type_status ON applications(type, status);

-- 4. Atomic slot decrement helper (prevents overselling when two trainees apply at once).
CREATE OR REPLACE FUNCTION decrement_event_slots(p_table TEXT, p_id UUID)
RETURNS TABLE (available_slots INTEGER, total_slots INTEGER) AS $$
DECLARE
  v_available INTEGER;
  v_total INTEGER;
BEGIN
  IF p_table = 'programs' THEN
    UPDATE programs
    SET available_slots = GREATEST(0, COALESCE(available_slots, 0) - 1),
        updated_at = NOW()
    WHERE id = p_id AND COALESCE(available_slots, 0) > 0
    RETURNING programs.available_slots, programs.total_slots INTO v_available, v_total;
  ELSIF p_table = 'opportunities' THEN
    UPDATE opportunities
    SET available_slots = GREATEST(0, COALESCE(available_slots, 0) - 1),
        updated_at = NOW()
    WHERE id = p_id AND COALESCE(available_slots, 0) > 0
    RETURNING opportunities.available_slots, opportunities.total_slots INTO v_available, v_total;
  ELSE
    RAISE EXCEPTION 'Unknown event table: %', p_table;
  END IF;

  IF v_available IS NULL THEN
    RAISE EXCEPTION 'No slots available';
  END IF;

  RETURN QUERY SELECT v_available, v_total;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;


-- ############################################################################
-- ##
-- ##  DONE.
-- ##
-- ############################################################################
--
-- ----------------------------------------------------------------------------
-- AFTER RUNNING - three checks
-- ----------------------------------------------------------------------------
--
-- 1. Program mismatches. EXPECTED: 0 rows.
--    SELECT s.full_name AS student, s.role AS student_role,
--           m.full_name AS mentor, m.mentor_program,
--           CASE WHEN UPPER(s.role) IN ('TRAINEE','STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS student_program
--    FROM public.users s
--    JOIN public.users m ON m.id = s.mentor_id
--    WHERE UPPER(m.role) = 'MENTOR'
--      AND UPPER(COALESCE(m.mentor_program,'OJT'))
--          <> CASE WHEN UPPER(s.role) IN ('TRAINEE','STUDENT') THEN 'TRAINEE' ELSE 'OJT' END;
--
-- 2. Demo cohort. EXPECTED: 9 rows, role OJT/Intern, assigned = true.
--    SELECT u.full_name, u.email, u.role, m.full_name AS mentor
--    FROM public.users u
--    LEFT JOIN public.users m ON m.id = u.mentor_id
--    WHERE u.is_demo AND UPPER(u.role) IN ('OJT/INTERN','TRAINEE','STUDENT')
--    ORDER BY u.email;
--
-- 3. Mentors and their programs. EXPECTED: 6 rows - 3 real (TRAINEE) and
--    3 demo (OJT).
--    SELECT full_name, email, mentor_program, is_demo
--    FROM public.users WHERE UPPER(role) = 'MENTOR' ORDER BY is_demo, full_name;
--
-- ----------------------------------------------------------------------------
-- LOGINS THIS CREATES  (password for every one:  HytDemo2026! )
-- ----------------------------------------------------------------------------
--   demo.mentor1@hytfoundation.org     MENTOR, OJT
--   demo.mentor2@hytfoundation.org     MENTOR, OJT
--   demo.mentor3@hytfoundation.org     MENTOR, OJT
--
--   demo.andrea.villanueva@gmail.com   OJT/Intern   (120 h, already Completed)
--   demo.mark.santos@gmail.com         OJT/Intern
--   demo.nicole.ramos@gmail.com        OJT/Intern
--   demo.kevin.delosreyes@gmail.com    OJT/Intern
--   demo.jasmine.cruz@gmail.com        OJT/Intern
--   demo.paolo.mendoza@gmail.com       OJT/Intern
--   demo.aira.bautista@gmail.com       OJT/Intern
--   demo.rico.navarro@gmail.com        OJT/Intern
--   demo.trisha.lim@gmail.com          OJT/Intern
--
-- ----------------------------------------------------------------------------
-- CONDITIONAL - ONLY IF YOU ALREADY RAN THE OLD @hytfoundation.org SEED
-- ----------------------------------------------------------------------------
-- Symptom: 18 demo students instead of 9, because both cohorts are present.
--
--   1. Open  db/seed/DEMO_90_CLEANUP.sql
--   2. Find the line that reads exactly  ROLLBACK;  (Section B, roughly two
--      thirds down - NOT the last line of the file).
--   3. Change it to  COMMIT;
--   4. Run that file once.
--   5. Re-run this file (or just STEP 4).
--
-- DEMO_90_CLEANUP.sql only touches rows WHERE is_demo = true. It cannot delete
-- a real student, a real application, or a real posting.
-- ----------------------------------------------------------------------------
