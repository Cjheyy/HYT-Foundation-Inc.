-- ===========================================================================
-- CHECK - PORTAL STATUS IN ONE TABLE
-- ===========================================================================
--
-- WHY THIS EXISTS
--   FIX_MIXED_MENTORS.sql has five verification queries in Section C, but the
--   SQL Editor only shows the result of the LAST statement. So running the
--   whole file always ends on query 5 - the duplicate-name report - and the
--   one answer that matters (are there still program mismatches?) never gets
--   on screen.
--
--   This is one statement. One run, one table, every answer.
--
-- HOW TO READ IT
--   The first two rows are context. The last three are the ones that matter,
--   and all three should read 0. Anything above 0 is a problem, and the row
--   above it names which.
--
--   Duplicate names are NOT checked here on purpose. They are deliberate test
--   accounts - the same person registered more than once - so they are not a
--   defect and should not sit in a list of failures.
-- ===========================================================================

WITH real_students AS (
  SELECT
    s.id,
    s.full_name,
    s.role,
    s.mentor_id,
    CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS program
  FROM public.users s
  WHERE UPPER(s.role) IN ('TRAINEE', 'STUDENT', 'OJT/INTERN')
    AND LOWER(TRANSLATE(COALESCE(s.account_type, ''), ' _-/', ''))
        NOT IN ('admin', 'mentor', 'staff', 'training')
),
scoped AS (
  SELECT rs.*, m.full_name AS mentor_name, m.mentor_program
  FROM real_students rs
  JOIN public.users m ON m.id = rs.mentor_id
  WHERE UPPER(m.role) = 'MENTOR'
),
mismatch AS (
  SELECT COUNT(*) AS n
  FROM scoped
  WHERE UPPER(COALESCE(mentor_program, 'OJT')) <> program
),
mixed AS (
  SELECT COUNT(*) AS n FROM (
    SELECT mentor_id
    FROM scoped
    GROUP BY mentor_id
    HAVING COUNT(DISTINCT program) > 1
  ) x
),
dup_assignment AS (
  SELECT COUNT(*) AS n FROM (
    SELECT student_id
    FROM public.mentor_assignments
    WHERE unassigned_at IS NULL
    GROUP BY student_id
    HAVING COUNT(*) > 1
  ) y
)
SELECT 'students (real, ex-test rows)' AS check_name, (SELECT COUNT(*) FROM real_students)::TEXT AS value
UNION ALL
SELECT 'mentors', (SELECT COUNT(*) FROM public.users WHERE UPPER(role) = 'MENTOR')::TEXT
UNION ALL
SELECT 'program mismatches  (want 0)', (SELECT n FROM mismatch)::TEXT
UNION ALL
SELECT 'mentors holding both programs  (want 0)', (SELECT n FROM mixed)::TEXT
UNION ALL
SELECT 'students with >1 open assignment  (want 0)', (SELECT n FROM dup_assignment)::TEXT;
