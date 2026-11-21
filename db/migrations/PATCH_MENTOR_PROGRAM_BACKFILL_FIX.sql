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
--
-- RUN ORDER
--   After db/migrations/MENTOR_PROGRAM_SCOPING.sql. Idempotent - running it
--   twice changes nothing the second time.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Evidence -> majority winner -> UPDATE, in one statement.
--
--   * mentor with students      -> the majority program among them
--   * mentor with no students   -> not in `winner`, so not matched, unchanged
--   * exact tie (both programs) -> 'OJT' via the ORDER BY tie-break, and
--                                  listed by verification query 3
--
-- ONLY REAL STUDENTS COUNT AS EVIDENCE
--   A row can sit on a student role without being a student, and
--   `account_type` is the field that decides. It holds THREE vocabularies on
--   this database, because three different writers set it:
--
--     'trainee' | 'ojt-student'   the registration wizard (accountTypes.js)
--     'OJT/Intern' | 'Trainee'    the signup trigger's fallback, which is the
--                                 ROLE label - supabase-schema.sql:500 and
--                                 OJT_TRACKING_PRODUCTION_MIGRATION.sql:391
--                                 both do
--                                 COALESCE(meta->>'account_type', requested_role)
--     'Training' | 'admin'        the old seed and the test accounts
--
--   A whitelist would have to name all three and would silently drop real
--   students the moment a fourth writer appears. That is not hypothetical:
--   whitelisting ('trainee','ojt-student') hid all nine demo students, whose
--   type is 'OJT/Intern'. So this is a BLACKLIST of the types that are never
--   a student, and anything unrecognised counts as one - the role already
--   said it is a student, and that is the stronger signal.
--
--   Counting a non-student as evidence is how a mentor who serves one Trainee
--   gets out-voted by a leftover OJT row and flipped to the wrong program.
-- ---------------------------------------------------------------------------
WITH evidence AS (
  SELECT
    s.mentor_id,
    CASE WHEN UPPER(s.role) IN ('TRAINEE', 'STUDENT') THEN 'TRAINEE' ELSE 'OJT' END AS program,
    COUNT(*) AS students
  FROM public.users s
  JOIN public.users m ON m.id = s.mentor_id
  WHERE UPPER(m.role) = 'MENTOR'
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
