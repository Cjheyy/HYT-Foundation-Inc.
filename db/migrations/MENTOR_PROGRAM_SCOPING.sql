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
