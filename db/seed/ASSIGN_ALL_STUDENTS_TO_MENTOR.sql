-- ===========================================================================
-- ASSIGN EVERY UNASSIGNED STUDENT TO A MENTOR
-- ===========================================================================
--
-- WHY THIS EXISTS
--   assign_student_to_mentor() is the supported path and the admin UI uses it.
--   This script is for the one-off bootstrap from the SQL Editor, where it is
--   easier to reason about "assign all 20" in one statement.
--
--   It fails loudly instead of silently doing nothing: if no MENTOR account
--   exists, it raises with instructions rather than reporting success.
--
-- WHAT IT TOUCHES
--   * public.mentor_assignments  (closes open rows, inserts one per student)
--   * public.users.mentor_id     (points each unassigned student at the mentor)
--   Nothing else. Applications, attendance, reports, hours and certificates are
--   not read or written.
--
-- HOW TO USE
--   1. Optional: put the mentor's email in v_email below. If it is left as-is
--      or does not match a MENTOR, the first active MENTOR account is used.
--   2. Run. The Messages tab prints how many students were assigned.
-- ===========================================================================

DO $$
DECLARE
  v_email  TEXT := 'mentor@hytexample.com';   -- <-- palitan kung gusto mo
  v_mentor UUID;
  v_rows   INTEGER;
  v_name   TEXT;
BEGIN
  -- 1. Resolve the mentor: by email first, then the first active mentor.
  SELECT id, full_name INTO v_mentor, v_name
  FROM public.users
  WHERE lower(email) = lower(v_email)
    AND UPPER(role) = 'MENTOR'
  LIMIT 1;

  IF v_mentor IS NULL THEN
    SELECT id, full_name INTO v_mentor, v_name
    FROM public.users
    WHERE UPPER(role) = 'MENTOR'
      AND COALESCE(is_active, true) = true
    ORDER BY created_at
    LIMIT 1;
  END IF;

  IF v_mentor IS NULL THEN
    RAISE EXCEPTION
      'No MENTOR account exists. Create one in Authentication > Users > Add user (auto-confirm), then run: SELECT promote_to_mentor((SELECT id FROM public.users WHERE email = ''YOUR_EMAIL''), ''Mentor Name'');';
  END IF;

  -- 2. Close any open assignment for a student who is about to be reassigned.
  UPDATE public.mentor_assignments
  SET unassigned_at = NOW()
  WHERE unassigned_at IS NULL
    AND student_id IN (
      SELECT id FROM public.users
      WHERE UPPER(role) IN ('TRAINEE', 'OJT/INTERN', 'STUDENT')
        AND mentor_id IS NULL
    );

  -- 3. Open one assignment per unassigned student.
  INSERT INTO public.mentor_assignments (student_id, mentor_id, assigned_by, note)
  SELECT u.id, v_mentor, NULL, 'Bulk initial assignment'
  FROM public.users u
  WHERE UPPER(u.role) IN ('TRAINEE', 'OJT/INTERN', 'STUDENT')
    AND u.mentor_id IS NULL;

  GET DIAGNOSTICS v_rows = ROW_COUNT;

  -- 4. Point the students at the mentor.
  UPDATE public.users u
  SET mentor_id = v_mentor,
      updated_at = NOW()
  WHERE UPPER(u.role) IN ('TRAINEE', 'OJT/INTERN', 'STUDENT')
    AND u.mentor_id IS NULL;

  RAISE NOTICE 'Assigned % student(s) to mentor % (%)', v_rows, COALESCE(v_name, 'unnamed'), v_mentor;
END $$;

-- Verification: every student should now show a mentor id.
SELECT
  COALESCE(u.mentor_id::text, 'UNASSIGNED') AS mentor_id,
  COUNT(*) AS students
FROM public.users u
WHERE UPPER(u.role) IN ('TRAINEE', 'OJT/INTERN', 'STUDENT')
GROUP BY u.mentor_id
ORDER BY students DESC;
