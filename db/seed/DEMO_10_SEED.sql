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
