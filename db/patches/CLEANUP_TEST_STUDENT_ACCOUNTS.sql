-- ===========================================================================
-- CLEANUP - FOUR NON-STUDENT ACCOUNTS ON A STUDENT ROLE
-- ===========================================================================
--
-- WHY
--   db/migrations/PATCH_MENTOR_PROGRAM_BACKFILL_FIX.sql verification query 5
--   reports accounts that sit on a student ROLE but are not students by TYPE.
--   After the blacklist fix it returns exactly four rows, and all four are
--   hand-made test accounts - no seed file in this repo creates them:
--
--     da246d59-4149-4fb1-83fc-436cd6cec7f4  HYT Test Admin            admin
--     ca9189ce-0c5e-422d-b783-970e587ae447  ojt.test@gmail.com        Training
--     11111111-1111-1111-1111-111111111111  ojt.test@hyt-demo.com     Training
--     22222222-2222-2222-2222-222222222222  trainee.test@hyt-demo.com Training
--
--   (grep db/ for those ids and the only hits are the two comment lines in
--   the patch and the assembled file. They were created by hand through the
--   dashboard or the app, during testing.)
--
-- WHY THEY MATTER
--   mentorService.listMentorStudents() is a bare
--     .from('users').select('*').eq('mentor_id', mentorId)
--   with NO role filter and NO is_active filter. So every one of these four
--   shows up in a real mentor's "Assigned students" list and inflates the
--   count on the mentor dashboard:
--
--     ae02cdc9  HYT Test Admin + ojt.test@hyt-demo.com   (0 real students)
--     c9e1cb81  Alyssa Mercado + ojt.test@gmail.com      (1 real, 1 fake)
--     025e0e02  Juan Dela Cruz + trainee.test@hyt-demo   (1 real, 1 fake)
--
-- WHAT THIS DOES
--   Deletes exactly those four ids, and nothing else. Every child row
--   (attendance_logs, daily_reports, absence_requests, ot_requests,
--   applications, ojt_records, certificates, mentor_assignments) is
--   ON DELETE CASCADE from public.users, so it goes with them.
--
-- WHAT THIS DOES NOT DO
--   * No real student is touched. The id list is hardcoded - there is no
--     "delete every non-student" sweep, no LIKE, no role-based DELETE.
--   * No mentor is touched. Their mentor_program is left exactly as STEP 6
--     of RUN_IN_ORDER.sql set it.
--   * Nothing is deleted until you change ROLLBACK to COMMIT.
--
-- READ THIS BEFORE RUNNING
--   Section A is read-only and prints what each account owns. Run it first.
--   If any row shows real activity (attendance, reports, a certificate) that
--   you did not expect from a test account, stop and decide per-account
--   instead of deleting all four.
--
-- RUN ORDER
--   After db/RUN_IN_ORDER.sql. Section A any time. Section B once.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- SECTION A - PREVIEW (read-only). Run this first.
--
-- Only rows are returned for tables where the account actually owns something.
-- An empty result means all four accounts are empty and Section B is safe.
--
-- WHY THIS IS DYNAMIC, AND NOT A LIST OF COLUMNS
--   The child tables disagree about what the user column is called. The base
--   schema gives `applications`, `attendance`, `daily_reports`, `ojt_records`
--   and `certificates` a `student_id`, but the migrations that create
--   `attendance_logs`, `ot_requests`, `absence_requests` and the later
--   `daily_reports` use `user_id` - and src/services/supabaseService.js
--   filters on `user_id` everywhere. Which one a given database actually has
--   depends on which script ran first, so a hardcoded column list would fail
--   with "column does not exist" on one database and work on another.
--
--   `information_schema.columns` decides at runtime instead, and
--   `query_to_xml` runs the count so the result still comes back as an
--   ordinary table rather than a NOTICE you have to go hunting for.
-- ---------------------------------------------------------------------------
WITH targets (id, email) AS (
  VALUES
    ('da246d59-4149-4fb1-83fc-436cd6cec7f4'::UUID, 'HYT Test Admin'),
    ('ca9189ce-0c5e-422d-b783-970e587ae447'::UUID, 'ojt.test@gmail.com'),
    ('11111111-1111-1111-1111-111111111111'::UUID, 'ojt.test@hyt-demo.com'),
    ('22222222-2222-2222-2222-222222222222'::UUID, 'trainee.test@hyt-demo.com')
),
cols AS (
  SELECT c.table_name, c.column_name
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.column_name IN ('user_id', 'student_id')
    AND c.table_name IN (
      'attendance', 'attendance_logs', 'daily_reports', 'absence_requests',
      'ot_requests', 'applications', 'ojt_records', 'certificates',
      'mentor_assignments'
    )
),
counts AS (
  SELECT
    t.email,
    cols.table_name,
    cols.column_name,
    (xpath('/row/cnt/text()', query_to_xml(
       format('SELECT COUNT(*) AS cnt FROM public.%I WHERE %I = %L',
              cols.table_name, cols.column_name, t.id),
       false, true, ''
    )))[1]::TEXT::BIGINT AS rows_owned
  FROM targets t
  CROSS JOIN cols
)
SELECT email, table_name, column_name, rows_owned
FROM counts
WHERE rows_owned > 0
ORDER BY email, table_name;


-- ---------------------------------------------------------------------------
-- SECTION B - THE DELETION
--
-- Ends in ROLLBACK on purpose. Read Section A, then change that one word to
-- COMMIT and run Section B again.
--
-- NO TEMP TABLE. public.users is deleted first and its ids are fed forward
-- through RETURNING, because by the time auth.users is reached public.users
-- no longer has the rows. See the note in db/seed/DEMO_90_CLEANUP.sql for why
-- a TEMP table cannot be used here.
-- ---------------------------------------------------------------------------
BEGIN;

WITH targets AS (
  SELECT id
  FROM public.users
  WHERE id IN (
    'da246d59-4149-4fb1-83fc-436cd6cec7f4'::UUID,
    'ca9189ce-0c5e-422d-b783-970e587ae447'::UUID,
    '11111111-1111-1111-1111-111111111111'::UUID,
    '22222222-2222-2222-2222-222222222222'::UUID
  )
),
del_users AS (
  DELETE FROM public.users
  WHERE id IN (SELECT id FROM targets)
  RETURNING id
),
del_identities AS (
  DELETE FROM auth.identities
  WHERE user_id IN (SELECT id FROM del_users)
  RETURNING user_id
)
DELETE FROM auth.users
WHERE id IN (
  SELECT id FROM del_users
  UNION
  SELECT user_id FROM del_identities
);

ROLLBACK;


-- ---------------------------------------------------------------------------
-- SECTION C - AFTER A COMMIT
-- ---------------------------------------------------------------------------

-- 1. Query 5 from the patch. EXPECTED: 0 rows.
SELECT
  u.id, u.full_name, u.email, u.role, u.account_type, u.is_demo,
  u.application_status, u.is_active, u.mentor_id, u.created_at
FROM public.users u
WHERE UPPER(u.role) IN ('TRAINEE', 'STUDENT', 'OJT/INTERN')
  AND LOWER(TRANSLATE(COALESCE(u.account_type, ''), ' _-/', ''))
      IN ('admin', 'mentor', 'staff', 'training')
ORDER BY u.full_name;

-- 2. Mentor rosters, now without the fakes. EXPECTED:
--    ae02cdc9 -> 0 students, c9e1cb81 -> 1, 025e0e02 -> 1.
SELECT
  m.full_name AS mentor,
  m.mentor_program,
  COUNT(s.id) AS students,
  STRING_AGG(s.full_name, ', ' ORDER BY s.full_name) AS who
FROM public.users m
LEFT JOIN public.users s ON s.mentor_id = m.id
WHERE UPPER(m.role) = 'MENTOR'
GROUP BY m.id, m.full_name, m.mentor_program
ORDER BY m.full_name;

-- 3. Program mismatches. EXPECTED: 0 rows.
SELECT
  s.full_name AS student,
  s.role AS student_role,
  m.full_name AS mentor,
  m.mentor_program,
  CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS student_program
FROM public.users s
JOIN public.users m ON m.id = s.mentor_id
WHERE UPPER(m.role) = 'MENTOR'
  AND LOWER(TRANSLATE(COALESCE(s.account_type, ''), ' _-/', ''))
      NOT IN ('admin', 'mentor', 'staff', 'training')
  AND UPPER(COALESCE(m.mentor_program, 'OJT'))
      <> CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END
ORDER BY s.full_name;
