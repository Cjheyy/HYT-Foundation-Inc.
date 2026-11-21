-- ===========================================================================
-- DELETE - THE TWO EMPTY DUPLICATE ACCOUNTS
-- ===========================================================================
--
-- FROM THE DIAGNOSTIC (db/patches/CHECK_DUPLICATE_ACCOUNTS.sql)
--
--   Charles Kirby Valencia
--     charleskirbyvalencia17@gmail.com       1 attendance   KEEP
--     cjheyy1210@gmail.com                   0              <- delete
--     valencia.charleskirby.aviles@gmail.com 0              <- delete
--
--   Sijey  (both are the same person - christian jay mabbayad)
--     christianmabbayad05@gmail.com          18 rows        KEEP
--     christian.jay@gmail.com                1 attendance   optional, Section C
--
--   The "1" that made every row say HAS HISTORY was the mentor_assignments
--   row. Every account has one from the moment it is assigned, so it is not
--   activity. With it removed the picture is above.
--
-- WHAT SECTION B DELETES
--   Exactly two ids, both with zero attendance, zero reports, zero
--   applications and zero certificates:
--
--     873163c8-1427-45ed-b14e-260244507a1e   cjheyy1210@gmail.com
--     c9854952-7d8d-4743-a070-30ef4c131a3d   valencia.charleskirby.aviles@gmail.com
--
--   This one is NOT a dry run - it ends in COMMIT. Read Section A first.
--
-- THE ONE REAL RISK
--   These are ordinary Gmail addresses, not test rows. If Charles actually
--   signs in with cjheyy1210@gmail.com or valencia.charleskirby.aviles@
--   gmail.com, deleting it takes that login away and he would have to
--   register again. Nothing else is lost - the account owns no data.
--   The address he clearly uses is charleskirbyvalencia17@gmail.com, because
--   that is the only one of the three with a clock-in.
--
-- WHAT IS GUARDED
--   The delete re-checks, in the same statement, that each target still owns
--   no attendance_logs, no certificates and no applications. If a row appears
--   between Section A and Section B, that account is skipped rather than
--   destroyed.
--
-- NO TEMP TABLE AND NO DO BLOCK
--   Both of those have already failed in this editor - ON COMMIT DROP gets
--   dropped before the next statement reads it (42P01), and the DO block gets
--   split mid-statement (42601). This file is plain SQL only, and the ids are
--   fed forward through RETURNING instead of a temp table.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- SECTION A - RE-VERIFY (read-only). Run this first.
--
-- EXPECTED: the two delete candidates show real_rows_owned = 0. If either
-- shows anything above 0, stop - do not run Section B.
-- ---------------------------------------------------------------------------
WITH targets (id) AS (
  VALUES
    ('873163c8-1427-45ed-b14e-260244507a1e'::UUID),
    ('c9854952-7d8d-4743-a070-30ef4c131a3d'::UUID)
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
    t.id,
    cols.table_name,
    (xpath('/row/cnt/text()', query_to_xml(
       format('SELECT COUNT(*) AS cnt FROM public.%I WHERE %I = %L',
              cols.table_name, cols.column_name, t.id),
       false, true, ''
    )))[1]::TEXT::BIGINT AS n
  FROM targets t
  CROSS JOIN cols
)
SELECT
  u.email,
  u.full_name,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name <> 'mentor_assignments'), 0) AS real_rows_owned,
  CASE WHEN COALESCE(SUM(c.n) FILTER (WHERE c.table_name <> 'mentor_assignments'), 0) = 0
            THEN 'ok to delete'
       ELSE 'STOP - has activity' END AS verdict
FROM public.users u
LEFT JOIN counts c ON c.id = u.id
WHERE u.id IN (SELECT id FROM targets)
GROUP BY u.id, u.email, u.full_name
ORDER BY u.email;


-- ---------------------------------------------------------------------------
-- SECTION B - THE DELETE (two empty accounts)
--
-- Permanent. Section A must show 0 for both before you run this.
-- ---------------------------------------------------------------------------
BEGIN;

WITH targets (id) AS (
  VALUES
    ('873163c8-1427-45ed-b14e-260244507a1e'::UUID),
    ('c9854952-7d8d-4743-a070-30ef4c131a3d'::UUID)
),
-- Re-check inside the same statement. An account that somehow gained a
-- clock-in, a certificate or an application is skipped, not deleted.
safe AS (
  SELECT t.id
  FROM targets t
  WHERE NOT EXISTS (SELECT 1 FROM public.attendance_logs a WHERE a.user_id    = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.certificates    c WHERE c.student_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM public.applications    p WHERE p.user_id    = t.id)
),
del_users AS (
  DELETE FROM public.users
  WHERE id IN (SELECT id FROM safe)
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

COMMIT;


-- ---------------------------------------------------------------------------
-- SECTION C - OPTIONAL: christian.jay@gmail.com
--
-- Owns exactly ONE attendance row. Delete it only if you do not need that
-- clock-in. Ends in ROLLBACK on purpose - change it to COMMIT to do it.
-- ---------------------------------------------------------------------------
BEGIN;

WITH targets (id) AS (
  VALUES ('13d3e7ac-613c-4369-90f0-df768881bfb0'::UUID)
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
-- SECTION D - VERIFICATION
-- ---------------------------------------------------------------------------

-- 1. Duplicate names. EXPECTED after Section B: Charles Kirby Valencia is
--    gone from this list entirely (1 account left), Sijey still shows 2 until
--    you also run Section C.
SELECT
  u.full_name,
  COUNT(*) AS accounts,
  STRING_AGG(u.email, '  |  ' ORDER BY u.email) AS emails
FROM public.users u
WHERE UPPER(u.role) IN ('TRAINEE', 'STUDENT', 'OJT/INTERN')
GROUP BY u.full_name
HAVING COUNT(*) > 1
ORDER BY u.full_name;

-- 2. Program mismatches. EXPECTED: 0 rows.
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

-- 3. Mentor roster. EXPECTED: Mentor Two drops to 3 trainees, still TRAINEE.
SELECT
  m.full_name AS mentor,
  m.mentor_program,
  COUNT(*) FILTER (WHERE UPPER(s.role) IN ('TRAINEE', 'STUDENT')) AS trainees,
  COUNT(*) FILTER (WHERE UPPER(s.role) NOT IN ('TRAINEE', 'STUDENT')) AS ojt,
  COUNT(*) AS total
FROM public.users m
LEFT JOIN public.users s
       ON s.mentor_id = m.id
      AND LOWER(TRANSLATE(COALESCE(s.account_type, ''), ' _-/', ''))
          NOT IN ('admin', 'mentor', 'staff', 'training')
WHERE UPPER(m.role) = 'MENTOR'
GROUP BY m.id, m.full_name, m.mentor_program
ORDER BY m.full_name;
