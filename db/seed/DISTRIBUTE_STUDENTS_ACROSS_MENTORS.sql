-- ===========================================================================
-- DISTRIBUTE UNASSIGNED STUDENTS ACROSS ALL ACTIVE MENTORS (ROUND-ROBIN)
-- ===========================================================================
--
-- WHY
--   The previous script put every student under one mentor. That is wrong when
--   several mentors share a cohort, and it also hides a missing mentor behind a
--   single "assigned 20" message.
--
-- WHAT IT DOES
--   Walks the unassigned students in creation order and deals them out to the
--   active mentors in turn: student 1 -> mentor 1, student 2 -> mentor 2, ...
--   so 20 students over 3 mentors gives 7 / 7 / 6.
--
--   Already-assigned students are NOT touched. Re-running only picks up
--   students with mentor_id IS NULL, so it is safe to run after adding a new
--   mentor or a new student.
--
-- WHAT IT TOUCHES
--   * public.mentor_assignments (one open row per student)
--   * public.users.mentor_id
--   Nothing else.
--
-- BEFORE RUNNING
--   At least one MENTOR account must exist:
--     SELECT id, email FROM public.users WHERE UPPER(role) = 'MENTOR';
--   If that returns nothing, run SEED_MENTOR_ACCOUNTS.sql first (or create the
--   accounts in Authentication > Users, then promote them).
-- ===========================================================================

DO $$
DECLARE
  v_mentors UUID[];
  v_total   INTEGER;
  v_rows    INTEGER := 0;
  v_index   INTEGER := 0;
  r         RECORD;
BEGIN
  -- Deterministic order, so the same run always produces the same split.
  SELECT array_agg(id ORDER BY COALESCE(full_name, email), id)
  INTO v_mentors
  FROM public.users
  WHERE UPPER(role) = 'MENTOR'
    AND COALESCE(is_active, true) = true;

  IF v_mentors IS NULL OR array_length(v_mentors, 1) = 0 THEN
    RAISE EXCEPTION
      'No active MENTOR account found. Run SEED_MENTOR_ACCOUNTS.sql, or create one in Authentication > Users, then: SELECT promote_to_mentor((SELECT id FROM public.users WHERE email = ''YOUR_EMAIL''), ''Mentor Name'');';
  END IF;

  v_total := array_length(v_mentors, 1);

  FOR r IN
    SELECT id
    FROM public.users
    WHERE UPPER(role) IN ('TRAINEE', 'OJT/INTERN', 'STUDENT')
      AND mentor_id IS NULL
    ORDER BY created_at, id
  LOOP
    -- Defensive: the partial unique index allows only one open row per student.
    UPDATE public.mentor_assignments
    SET unassigned_at = NOW()
    WHERE student_id = r.id
      AND unassigned_at IS NULL;

    INSERT INTO public.mentor_assignments (student_id, mentor_id, assigned_by, note)
    VALUES (r.id, v_mentors[(v_index % v_total) + 1], NULL, 'Round-robin initial assignment');

    UPDATE public.users
    SET mentor_id = v_mentors[(v_index % v_total) + 1],
        updated_at = NOW()
    WHERE id = r.id;

    v_index := v_index + 1;
    v_rows  := v_rows + 1;
  END LOOP;

  RAISE NOTICE 'Assigned % student(s) across % mentor(s)', v_rows, v_total;
END $$;

-- Verification: the split per mentor, plus anything still unassigned.
SELECT
  COALESCE(m.full_name, 'UNASSIGNED') AS mentor,
  COUNT(u.id) AS students
FROM public.users u
LEFT JOIN public.users m ON m.id = u.mentor_id
WHERE UPPER(u.role) IN ('TRAINEE', 'OJT/INTERN', 'STUDENT')
GROUP BY m.full_name
ORDER BY students DESC;
