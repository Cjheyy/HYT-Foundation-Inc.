-- ===========================================================================
-- FIX - THE THREE MIXED MENTORS
-- ===========================================================================
--
-- WHY
--   A mentor is scoped to ONE program (`users.mentor_program`), and
--   assign_student_to_mentor() refuses to cross the two. The backfill cannot
--   fix a mentor who genuinely holds BOTH programs, because no single value is
--   right for them. This database has exactly three of those:
--
--     mentor                    program    trainees  ojt
--     ------------------------  ---------  --------  ---
--     Mentor One   c9e1cb81     OJT            1      5   <- Alyssa Mercado
--     Mentor Two   ae02cdc9     TRAINEE        3      1   <- Jhonas B. Elsisura
--     Mentor Three 025e0e02     OJT            1      5   <- marbin Norcio
--
--   Each one is a 5-to-1 or 3-to-1 split, so the fix is to move the ONE
--   student who does not match the majority, not to flip the mentor and break
--   five students to satisfy one.
--
-- WHAT THIS DOES
--   Moves exactly three students, by name and by their current mentor:
--
--     Alyssa Mercado      c9e1cb81 -> ae02cdc9   (Trainee  -> TRAINEE mentor)
--     marbin Norcio       025e0e02 -> ae02cdc9   (Trainee  -> TRAINEE mentor)
--     Jhonas B. Elsisura  ae02cdc9 -> c9e1cb81   (OJT      -> OJT mentor)
--
--   After the move:
--     Mentor One    OJT      6 OJT, 0 Trainees
--     Mentor Two    TRAINEE  5 Trainees, 0 OJT
--     Mentor Three  OJT      5 OJT, 0 Trainees
--
-- NO DO BLOCK, ON PURPOSE
--   The first version wrapped this in an anonymous plpgsql block. The SQL
--   Editor split that block and sent only a fragment, so it failed with:
--
--     ERROR 42601: syntax error at end of input
--     LINE 157: CASE WHEN UPPER(v_student.role) IN ('TRAINEE', 'STUDENT')
--
--   Line 157 is exactly where that fragment ended - the statement was cut,
--   not malformed. Rather than depend on how the editor tokenises dollar
--   quoting, this version is three plain statements with no plpgsql, no dollar
--   quoting, no %ROWTYPE and no CASE inside an IF. Nothing here can be split
--   wrongly.
--
--   (The comments in this file deliberately spell nothing out as a literal
--   dollar-quoted example: the editor pairs those delimiters without skipping
--   comments, so a stray pair in prose shifts every real one after it.)
--
-- WHAT THIS DOES NOT DO
--   * No account is deleted. No role is changed. No attendance, report,
--     certificate or application row is touched.
--   * Nothing happens to a name that does not match under its stated mentor -
--     that row simply is not selected, so a typo moves two students instead
--     of three. Section A catches that before you run anything.
--   * Duplicate accounts are REPORTED in Section C, not removed.
--
-- ORDER MATTERS. Run 1, then 2, then 3, in that order:
--   1 closes the old assignment   (must be before 2, or the unique index
--                                  uq_mentor_assignments_open_student fires)
--   2 opens the new assignment
--   3 repoints users.mentor_id    (must be after 2, because it is the step
--                                  that stops `from_mentor` from matching)
--
-- Idempotent: run the whole thing twice and the second run selects nothing.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- SECTION A - PREVIEW (read-only). Run this first.
--
-- EXPECTED: exactly 3 rows, every student_id NOT NULL, every check_result
-- 'ok'. A NULL student_id means the name did not match under that mentor -
-- stop and fix the name before running Section B.
-- ---------------------------------------------------------------------------
WITH moves (student_name, from_mentor, to_mentor) AS (
  VALUES
    ('Alyssa Mercado',     'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('marbin Norcio',      '025e0e02-cd0c-40c9-87c6-f86e2af17d01'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('Jhonas B. Elsisura', 'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID,
                           'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID)
)
SELECT
  mv.student_name,
  s.id                AS student_id,
  s.role              AS student_role,
  s.account_type,
  fm.full_name        AS from_mentor,
  fm.mentor_program   AS from_program,
  tm.full_name        AS to_mentor,
  tm.mentor_program   AS to_program,
  CASE WHEN s.id IS NULL THEN 'NOT FOUND - STOP'
       WHEN UPPER(COALESCE(tm.mentor_program, 'OJT')) =
            CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END
            THEN 'ok'
       ELSE 'PROGRAM MISMATCH - STOP' END AS check_result
FROM moves mv
LEFT JOIN public.users s
       ON s.full_name = mv.student_name
      AND s.mentor_id = mv.from_mentor
LEFT JOIN public.users fm ON fm.id = mv.from_mentor
LEFT JOIN public.users tm ON tm.id = mv.to_mentor
ORDER BY mv.student_name;


-- ---------------------------------------------------------------------------
-- SECTION B - THE MOVE (three statements, in this order)
-- ---------------------------------------------------------------------------
BEGIN;

-- STEP 1 - close the open assignment for each student about to move.
-- EXPECTED: 3 rows updated.
WITH moves (student_name, from_mentor, to_mentor) AS (
  VALUES
    ('Alyssa Mercado',     'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('marbin Norcio',      '025e0e02-cd0c-40c9-87c6-f86e2af17d01'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('Jhonas B. Elsisura', 'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID,
                           'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID)
)
UPDATE public.mentor_assignments ma
SET unassigned_at = NOW()
FROM public.users s
JOIN moves mv
  ON mv.student_name = s.full_name
 AND mv.from_mentor  = s.mentor_id
WHERE ma.student_id = s.id
  AND ma.unassigned_at IS NULL;


-- STEP 2 - open the new assignment.
-- assigned_by stays NULL: auth.uid() is NULL in the SQL Editor and the column
-- is nullable for exactly that reason.
-- EXPECTED: 3 rows inserted.
WITH moves (student_name, from_mentor, to_mentor) AS (
  VALUES
    ('Alyssa Mercado',     'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('marbin Norcio',      '025e0e02-cd0c-40c9-87c6-f86e2af17d01'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('Jhonas B. Elsisura', 'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID,
                           'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID)
)
INSERT INTO public.mentor_assignments (student_id, mentor_id, assigned_by, note)
SELECT
  s.id,
  mv.to_mentor,
  NULL,
  'Program scoping fix: moved to a mentor of the matching program'
FROM moves mv
JOIN public.users s
  ON mv.student_name = s.full_name
 AND mv.from_mentor  = s.mentor_id;


-- STEP 3 - repoint the profile. Runs last: it is the step that stops
-- `from_mentor` from matching, so it must not happen before STEP 2.
-- EXPECTED: 3 rows updated.
WITH moves (student_name, from_mentor, to_mentor) AS (
  VALUES
    ('Alyssa Mercado',     'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('marbin Norcio',      '025e0e02-cd0c-40c9-87c6-f86e2af17d01'::UUID,
                           'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID),
    ('Jhonas B. Elsisura', 'ae02cdc9-7a84-4b9a-b40e-8096172e5329'::UUID,
                           'c9e1cb81-d57e-42a4-92ec-400bed920857'::UUID)
)
UPDATE public.users s
SET mentor_id = mv.to_mentor,
    updated_at = NOW()
FROM moves mv
WHERE mv.student_name = s.full_name
  AND mv.from_mentor  = s.mentor_id;

COMMIT;


-- ---------------------------------------------------------------------------
-- SECTION C - VERIFICATION
-- ---------------------------------------------------------------------------

-- 1. Program mismatches. EXPECTED: 0 ROWS.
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

-- 2. Every mentor, now single-program. EXPECTED:
--    Mentor One 0/6, Mentor Two 5/0, Mentor Three 0/5, each demo mentor 0/3.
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

-- 3. Assignment history sanity. EXPECTED: 0 rows.
--    More than one OPEN row for a student means the move was done with a bare
--    `UPDATE users SET mentor_id` instead of this file, and the unique index
--    was bypassed.
SELECT student_id, COUNT(*) AS open_assignments
FROM public.mentor_assignments
WHERE unassigned_at IS NULL
GROUP BY student_id
HAVING COUNT(*) > 1;

-- 4. The three students and where they ended up. EXPECTED: each one under its
--    new mentor, with exactly one open assignment.
SELECT
  u.full_name,
  m.full_name AS mentor,
  m.mentor_program,
  (SELECT COUNT(*) FROM public.mentor_assignments ma
    WHERE ma.student_id = u.id AND ma.unassigned_at IS NULL) AS open_assignments
FROM public.users u
LEFT JOIN public.users m ON m.id = u.mentor_id
WHERE u.full_name IN ('Alyssa Mercado', 'marbin Norcio', 'Jhonas B. Elsisura')
ORDER BY u.full_name;

-- 5. Duplicate student names. REPORT ONLY - see the header for why these are
--    not deleted. Each is a separate account and at most one is the real
--    person. Note this only catches EXACT name matches; variants such as
--    "Valencia, Charles Kirby A." and "Mabbayad, Christian Jay G." are the
--    same people under a different spelling and will NOT appear here.
SELECT
  u.full_name,
  COUNT(*) AS accounts,
  STRING_AGG(u.role || ' @ ' || COALESCE(m.full_name, '(no mentor)'),
             '  |  ' ORDER BY u.email) AS role_and_mentor,
  STRING_AGG(u.email, '  |  ' ORDER BY u.email) AS emails,
  STRING_AGG(u.id::TEXT, '  |  ' ORDER BY u.email) AS ids
FROM public.users u
LEFT JOIN public.users m ON m.id = u.mentor_id
WHERE UPPER(u.role) IN ('TRAINEE', 'STUDENT', 'OJT/INTERN')
GROUP BY u.full_name
HAVING COUNT(*) > 1
ORDER BY u.full_name;
