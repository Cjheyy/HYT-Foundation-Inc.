-- ===========================================================================
-- HYT FOUNDATION — MENTOR ROLE MIGRATION
-- ===========================================================================
--
-- WHAT THIS DOES
--   1. Adds MENTOR to the allowed values of users.role.
--   2. Adds users.mentor_id (current mentor) and users.is_demo (demo marker).
--   3. Adds mentor_assignments — the history of who supervised whom, so a
--      reassignment never erases the previous supervisor.
--   4. Adds authorization helpers: is_hyt_mentor(), hyt_is_mentor_of(),
--      hyt_can_review_student().
--   5. Rewrites the four approval RPCs so an ADMIN *or* the student's own
--      MENTOR can approve. Before this, every RPC raised
--      'Administrator approval required' for a mentor — routing alone would
--      have failed at the database.
--   6. Adds RLS so a mentor can read only their assigned students (and their
--      attendance / reports / absences), never another mentor's.
--   7. Adds admin RPCs: promote_to_mentor(), assign_student_to_mentor().
--
-- WHAT THIS DOES NOT DO
--   * No table is dropped. No row is deleted. No column is renamed.
--   * No existing status value is rewritten.
--   * No user, application, attendance row, report or hour is modified.
--
-- HOW TO RUN
--   Supabase dashboard -> SQL Editor -> New query -> paste this whole file ->
--   Run. It is wrapped in a transaction: if any statement fails, nothing is
--   applied. Safe to run twice (every object is CREATE ... IF NOT EXISTS or
--   CREATE OR REPLACE).
--
-- AFTER RUNNING
--   The last statement prints a verification table. Every row should read
--   'OK'. If any reads 'MISSING', the script did not fully apply.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Role vocabulary
-- ---------------------------------------------------------------------------
-- The old constraint only allowed ADMIN / OJT/Intern / Trainee. Values are
-- compared case-insensitively everywhere in the client (normalizeRole), and
-- older rows already contain both 'Trainee' and 'TRAINEE', so the constraint
-- has to accept the spellings that already exist in the table or the ALTER
-- itself fails on validation.
-- ---------------------------------------------------------------------------
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users
  ADD CONSTRAINT users_role_check
  CHECK (
    UPPER(role) IN (
      'ADMIN',
      'MENTOR',
      'OJT/INTERN',
      'TRAINEE',
      'STUDENT'
    )
  );

-- ---------------------------------------------------------------------------
-- 2. New columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

-- Demo rows are marked, never guessed. Nothing in the app deletes a row
-- because of this flag; it exists so a future cleanup can be scoped to
-- is_demo = true and can never touch a real user.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_users_mentor_id ON public.users(mentor_id);
CREATE INDEX IF NOT EXISTS idx_users_role_upper ON public.users(UPPER(role));

COMMENT ON COLUMN public.users.mentor_id IS
  'Current supervising mentor. Mirrors the open row in mentor_assignments.';
COMMENT ON COLUMN public.users.is_demo IS
  'True only for seeded presentation data. Never set on a real account.';

-- ---------------------------------------------------------------------------
-- 3. Assignment history
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_assignments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  mentor_id     UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  assigned_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unassigned_at TIMESTAMPTZ,
  assigned_by   UUID REFERENCES public.users(id) ON DELETE SET NULL,
  note          TEXT
);

-- At most one OPEN assignment per student. Closed rows are history and may be
-- many. This is what makes "reassign" a move instead of a duplicate.
CREATE UNIQUE INDEX IF NOT EXISTS uq_mentor_assignments_open_student
  ON public.mentor_assignments(student_id)
  WHERE unassigned_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_mentor_assignments_mentor
  ON public.mentor_assignments(mentor_id, assigned_at DESC);

CREATE INDEX IF NOT EXISTS idx_mentor_assignments_student
  ON public.mentor_assignments(student_id, assigned_at DESC);

ALTER TABLE public.mentor_assignments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mentor_assignments_admin_all ON public.mentor_assignments;
CREATE POLICY mentor_assignments_admin_all ON public.mentor_assignments
  FOR ALL TO authenticated
  USING (public.is_hyt_admin())
  WITH CHECK (public.is_hyt_admin());

DROP POLICY IF EXISTS mentor_assignments_mentor_read ON public.mentor_assignments;
CREATE POLICY mentor_assignments_mentor_read ON public.mentor_assignments
  FOR SELECT TO authenticated
  USING (mentor_id = auth.uid() OR student_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 4. Authorization helpers
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER so they can read public.users without triggering the users
-- RLS policy recursively.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_hyt_mentor()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid()
      AND UPPER(role) = 'MENTOR'
      AND COALESCE(is_active, true) = true
  );
$$;

REVOKE ALL ON FUNCTION public.is_hyt_mentor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_hyt_mentor() TO authenticated;

-- True when the caller is the mentor currently assigned to p_student_id.
CREATE OR REPLACE FUNCTION public.hyt_is_mentor_of(p_student_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = p_student_id
      AND mentor_id = auth.uid()
  )
  AND EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid()
      AND UPPER(role) = 'MENTOR'
      AND COALESCE(is_active, true) = true
  );
$$;

REVOKE ALL ON FUNCTION public.hyt_is_mentor_of(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_is_mentor_of(UUID) TO authenticated;

-- The single predicate every student-level approval uses.
--   ADMIN  -> always true
--   MENTOR -> only for a student currently assigned to them
CREATE OR REPLACE FUNCTION public.hyt_can_review_student(p_student_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_hyt_admin() OR public.hyt_is_mentor_of(p_student_id);
$$;

REVOKE ALL ON FUNCTION public.hyt_can_review_student(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_can_review_student(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Admin RPC: create / promote a mentor
-- ---------------------------------------------------------------------------
-- The account itself is created through Supabase Auth (the admin UI signs the
-- user up with a throwaway client so the admin's own session is not replaced),
-- then this RPC turns the fresh row into a MENTOR. Public sign-up can never
-- reach this: it requires is_hyt_admin().
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.promote_to_mentor(
  p_user_id UUID,
  p_full_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target public.users%ROWTYPE;
BEGIN
  IF NOT public.is_hyt_admin() THEN
    RAISE EXCEPTION 'Only administrators may create mentor accounts';
  END IF;

  SELECT * INTO target FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User % not found', p_user_id;
  END IF;

  IF UPPER(target.role) = 'ADMIN' THEN
    RAISE EXCEPTION 'That account is an administrator; refusing to demote it to mentor';
  END IF;

  UPDATE public.users
  SET role = 'MENTOR',
      is_active = true,
      application_status = 'APPROVED',
      full_name = COALESCE(NULLIF(TRIM(COALESCE(p_full_name, '')), ''), full_name),
      updated_at = NOW()
  WHERE id = p_user_id;

  RETURN jsonb_build_object('success', true, 'user_id', p_user_id, 'role', 'MENTOR');
END;
$$;

REVOKE ALL ON FUNCTION public.promote_to_mentor(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.promote_to_mentor(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Admin RPC: assign / reassign a student
-- ---------------------------------------------------------------------------
-- Reassignment closes the previous open row (history preserved), opens a new
-- one, and repoints users.mentor_id. Nothing else on the student is touched:
-- applications, attendance, reports, hours and certificates are untouched.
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
    'previous_mentor_id', previous_id,
    'previous_mentor_name', previous_name,
    'changed', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_student_to_mentor(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_student_to_mentor(UUID, UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Approval RPCs — guard changed from "admin only" to "admin or the
--    student's own mentor". Bodies are otherwise identical to
--    db/migrations/OJT_TRACKING_PRODUCTION_MIGRATION.sql.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.approve_clock_in_request(
  p_attendance_id UUID,
  p_admin_id UUID DEFAULT NULL,
  p_admin_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  reviewer UUID := auth.uid();
  record_row public.attendance_logs%ROWTYPE;
BEGIN
  SELECT * INTO record_row FROM public.attendance_logs WHERE id = p_attendance_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attendance request not found'; END IF;

  IF NOT public.hyt_can_review_student(record_row.user_id) THEN
    RAISE EXCEPTION 'Only the assigned mentor or an administrator may approve this request';
  END IF;

  IF UPPER(record_row.status) NOT IN ('PENDING_CLOCK_IN', 'PENDING', 'PENDING_APPROVAL', 'PENDING_REVIEW') THEN
    RAISE EXCEPTION 'Attendance request is not awaiting clock-in approval';
  END IF;

  IF record_row.time_in IS NOT NULL THEN
    RAISE EXCEPTION 'Attendance request already has a clock-in timestamp; reject it and ask for a new request';
  END IF;

  UPDATE public.attendance_logs
  SET status = 'CLOCKED_IN',
      time_in = NOW(),
      approved_by = reviewer,
      approved_at = NOW(),
      admin_note = NULLIF(TRIM(COALESCE(p_admin_note, '')), ''),
      updated_at = NOW()
  WHERE id = p_attendance_id;

  RETURN jsonb_build_object('success', true, 'attendance_id', p_attendance_id, 'status', 'CLOCKED_IN');
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_attendance_request(
  p_attendance_id UUID,
  p_admin_id UUID DEFAULT NULL,
  p_admin_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  reviewer UUID := auth.uid();
  record_row public.attendance_logs%ROWTYPE;
  frozen_at TIMESTAMPTZ;
  seconds INTEGER;
  hours NUMERIC(8, 4);
BEGIN
  SELECT * INTO record_row FROM public.attendance_logs WHERE id = p_attendance_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attendance request not found'; END IF;

  IF NOT public.hyt_can_review_student(record_row.user_id) THEN
    RAISE EXCEPTION 'Only the assigned mentor or an administrator may approve this request';
  END IF;

  IF UPPER(record_row.status) NOT IN ('PENDING_CLOCK_OUT', 'PENDING_OUT', 'PENDING_APPROVAL', 'PENDING', 'PENDING_REVIEW') THEN
    RAISE EXCEPTION 'Attendance request is not awaiting clock-out approval';
  END IF;

  IF record_row.time_in IS NULL THEN
    RAISE EXCEPTION 'Clock-out request has no approved clock-in timestamp';
  END IF;

  IF record_row.pending_end_time IS NULL THEN
    RAISE EXCEPTION 'Clock-out request has no frozen end time; reject it and ask the trainee to clock out again';
  END IF;

  frozen_at := record_row.pending_end_time;
  IF frozen_at < record_row.time_in THEN
    RAISE EXCEPTION 'Clock-out request ends before it starts; reject this request';
  END IF;

  seconds := COALESCE(record_row.duration_seconds,
    GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (frozen_at - record_row.time_in)))::INTEGER));
  hours := ROUND(seconds::NUMERIC / 3600, 4);

  UPDATE public.attendance_logs
  SET status = 'APPROVED',
      time_out = frozen_at,
      duration_seconds = seconds,
      rendered_hours = hours,
      approved_by = reviewer,
      approved_at = NOW(),
      admin_note = NULLIF(TRIM(COALESCE(p_admin_note, '')), ''),
      updated_at = NOW()
  WHERE id = p_attendance_id;

  RETURN jsonb_build_object('success', true, 'attendance_id', p_attendance_id, 'status', 'APPROVED', 'rendered_hours', hours);
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_attendance_request(
  p_attendance_id UUID,
  p_admin_id UUID DEFAULT NULL,
  p_admin_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  reviewer UUID := auth.uid();
  record_row public.attendance_logs%ROWTYPE;
BEGIN
  SELECT * INTO record_row FROM public.attendance_logs WHERE id = p_attendance_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attendance request not found'; END IF;

  IF NOT public.hyt_can_review_student(record_row.user_id) THEN
    RAISE EXCEPTION 'Only the assigned mentor or an administrator may reject this request';
  END IF;

  IF p_admin_note IS NULL OR LENGTH(TRIM(p_admin_note)) < 10 THEN
    RAISE EXCEPTION 'Rejection reason must be at least 10 characters';
  END IF;

  UPDATE public.attendance_logs
  SET status = 'REJECTED',
      rendered_hours = 0,
      time_out = NULL,
      approved_by = reviewer,
      approved_at = NOW(),
      admin_note = TRIM(p_admin_note),
      updated_at = NOW()
  WHERE id = p_attendance_id
    AND UPPER(status) IN ('PENDING_CLOCK_IN', 'PENDING_CLOCK_OUT', 'PENDING_OUT', 'PENDING_APPROVAL', 'PENDING_REVIEW', 'PENDING');

  IF NOT FOUND THEN RAISE EXCEPTION 'Attendance request is no longer pending'; END IF;
  RETURN jsonb_build_object('success', true, 'attendance_id', p_attendance_id, 'status', 'REJECTED');
END;
$$;

CREATE OR REPLACE FUNCTION public.review_daily_report(
  p_report_id UUID,
  p_status TEXT,
  p_admin_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  normalized_status TEXT := UPPER(TRIM(COALESCE(p_status, '')));
  report_row public.daily_reports%ROWTYPE;
BEGIN
  SELECT * INTO report_row FROM public.daily_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Daily report not found'; END IF;

  IF NOT public.hyt_can_review_student(report_row.user_id) THEN
    RAISE EXCEPTION 'Only the assigned mentor or an administrator may review this report';
  END IF;

  IF normalized_status NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Report decision must be APPROVED or REJECTED';
  END IF;

  IF normalized_status = 'REJECTED' AND (p_admin_note IS NULL OR LENGTH(TRIM(p_admin_note)) < 10) THEN
    RAISE EXCEPTION 'Rejection reason must be at least 10 characters';
  END IF;

  UPDATE public.daily_reports
  SET status = normalized_status,
      admin_note = NULLIF(TRIM(COALESCE(p_admin_note, '')), ''),
      reviewed_by = auth.uid(),
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_report_id
    AND UPPER(status) IN ('PENDING', 'PENDING_APPROVAL', 'SUBMITTED', 'UNDER_REVIEW');

  IF NOT FOUND THEN RAISE EXCEPTION 'Daily report is no longer pending'; END IF;
  RETURN jsonb_build_object('success', true, 'report_id', p_report_id, 'status', normalized_status);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_clock_in_request(UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_attendance_request(UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_attendance_request(UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_daily_report(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_clock_in_request(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_attendance_request(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_attendance_request(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_daily_report(UUID, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. RLS — a mentor reads only their own students
-- ---------------------------------------------------------------------------
-- These are ADDITIONAL permissive policies. Postgres ORs permissive policies
-- together, so the existing admin/self policies keep working unchanged.

DROP POLICY IF EXISTS hyt_users_select_mentor_scope ON public.users;
CREATE POLICY hyt_users_select_mentor_scope ON public.users
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(id));

DROP POLICY IF EXISTS hyt_attendance_select_mentor ON public.attendance_logs;
CREATE POLICY hyt_attendance_select_mentor ON public.attendance_logs
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(user_id));

DROP POLICY IF EXISTS hyt_reports_select_mentor ON public.daily_reports;
CREATE POLICY hyt_reports_select_mentor ON public.daily_reports
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(user_id));

DROP POLICY IF EXISTS absence_requests_select_mentor ON public.absence_requests;
CREATE POLICY absence_requests_select_mentor ON public.absence_requests
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(user_id));

-- Absence review is a direct UPDATE from the client (unlike attendance and
-- reports, which go through RPCs), so the mentor needs an UPDATE policy too.
DROP POLICY IF EXISTS absence_requests_update_mentor ON public.absence_requests;
CREATE POLICY absence_requests_update_mentor ON public.absence_requests
  FOR UPDATE TO authenticated
  USING (public.hyt_is_mentor_of(user_id))
  WITH CHECK (public.hyt_is_mentor_of(user_id));

-- ---------------------------------------------------------------------------
-- 9. Verification
-- ---------------------------------------------------------------------------
-- Run after COMMIT. Every check should print OK.
-- ---------------------------------------------------------------------------
COMMIT;

SELECT 'role constraint allows MENTOR' AS check_name,
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.users'::regclass
           AND conname = 'users_role_check'
           AND pg_get_constraintdef(oid) ILIKE '%MENTOR%'
       ) THEN 'OK' ELSE 'MISSING' END AS result
UNION ALL
SELECT 'users.mentor_id',
       CASE WHEN EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'mentor_id'
       ) THEN 'OK' ELSE 'MISSING' END
UNION ALL
SELECT 'users.is_demo',
       CASE WHEN EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_demo'
       ) THEN 'OK' ELSE 'MISSING' END
UNION ALL
SELECT 'mentor_assignments table',
       CASE WHEN to_regclass('public.mentor_assignments') IS NOT NULL
       THEN 'OK' ELSE 'MISSING' END
UNION ALL
SELECT 'open-assignment unique index',
       CASE WHEN to_regclass('public.uq_mentor_assignments_open_student') IS NOT NULL
       THEN 'OK' ELSE 'MISSING' END
UNION ALL
SELECT 'helper functions',
       CASE WHEN to_regprocedure('public.is_hyt_mentor()') IS NOT NULL
             AND to_regprocedure('public.hyt_is_mentor_of(uuid)') IS NOT NULL
             AND to_regprocedure('public.hyt_can_review_student(uuid)') IS NOT NULL
       THEN 'OK' ELSE 'MISSING' END
UNION ALL
SELECT 'admin RPCs',
       CASE WHEN to_regprocedure('public.promote_to_mentor(uuid,text)') IS NOT NULL
             AND to_regprocedure('public.assign_student_to_mentor(uuid,uuid,text)') IS NOT NULL
       THEN 'OK' ELSE 'MISSING' END
UNION ALL
SELECT 'mentor RLS policies',
       CASE WHEN (SELECT COUNT(*) FROM pg_policies
                  WHERE schemaname = 'public'
                    AND policyname IN (
                      'hyt_users_select_mentor_scope',
                      'hyt_attendance_select_mentor',
                      'hyt_reports_select_mentor',
                      'absence_requests_select_mentor',
                      'absence_requests_update_mentor'
                    )) = 5
       THEN 'OK' ELSE 'MISSING' END;
