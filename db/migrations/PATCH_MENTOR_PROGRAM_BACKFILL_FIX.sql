-- ===========================================================================
-- PATCH - MENTOR PROGRAM BACKFILL CORRECTION
-- ===========================================================================
--
-- WHY
--   MENTOR_PROGRAM_SCOPING.sql set every existing mentor to mentor_program =
--   'OJT'. That was a guess about the roster, and on this database the guess
--   was wrong: the students those mentors actually supervise are all Trainees.
--
--   The result was every assignment sitting in the mismatch report:
--
--     Alyssa Mercado          Trainee   Mentor One     OJT  <- mismatch
--     Augoste Eval            Trainee   Mentor Two     OJT  <- mismatch
--     ...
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

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Evidence: how many students of each program each mentor holds.
--    A mentor with zero students produces no row here, so the UPDATE below
--    simply does not match them and their current value is left alone.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE mentor_program_evidence ON COMMIT DROP AS
SELECT
  s.mentor_id,
  CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS program,
  COUNT(*) AS students
FROM public.users s
JOIN public.users m ON m.id = s.mentor_id
WHERE UPPER(m.role) = 'MENTOR'
GROUP BY 1, 2;

-- ---------------------------------------------------------------------------
-- 2. Majority wins. On an exact tie 'OJT' is kept, which is the current value,
--    so a genuinely mixed mentor is not flipped by a coin toss. Those are
--    listed in verification query 3 so you can set them by hand.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE mentor_program_winner ON COMMIT DROP AS
SELECT DISTINCT ON (mentor_id)
  mentor_id,
  program
FROM mentor_program_evidence
ORDER BY mentor_id, students DESC, program;

UPDATE public.users u
SET mentor_program = w.program
FROM mentor_program_winner w
WHERE u.id = w.mentor_id
  AND UPPER(COALESCE(u.mentor_program, '')) <> w.program;

COMMIT;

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

-- 5. Non-student accounts sitting on a student role.
--    "HYT Test Admin" shows up with role = Trainee, which is why it appeared
--    in the mismatch report. REPORT ONLY - it is not a real student and should
--    not be counted in any cohort figure.
SELECT
  u.id,
  u.full_name,
  u.email,
  u.role,
  u.account_type,
  u.application_status,
  u.is_active,
  u.mentor_id,
  u.created_at
FROM public.users u
WHERE UPPER(u.role) IN ('TRAINEE', 'STUDENT', 'OJT/INTERN')
  AND (
    u.full_name ILIKE '%test%'
    OR u.full_name ILIKE '%admin%'
    OR u.email ILIKE '%test%'
    OR u.email ILIKE '%admin%'
  )
ORDER BY u.full_name;
