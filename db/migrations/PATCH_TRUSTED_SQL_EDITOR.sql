-- ===========================================================================
-- PATCH — let the two admin bootstrap RPCs run from the Supabase SQL Editor
-- ===========================================================================
--
-- THE PROBLEM
--   promote_to_mentor() and assign_student_to_mentor() guard on
--   is_hyt_admin(), which is `auth.uid()` is an ADMIN.  The SQL Editor has no
--   JWT, so auth.uid() is NULL and every call fails with
--   "Only administrators may ..." even when the arguments are correct.
--
-- THE FIX
--   Accept the SQL Editor's own session as trusted, alongside a real admin.
--   `session_user` - not `current_user` - is used deliberately:
--     * current_user inside a SECURITY DEFINER function is the function OWNER
--       (postgres), so checking it would be true for every caller and would
--       remove the guard entirely.
--     * session_user is the role the connection authenticated as.  PostgREST
--       connects as `authenticator` and then switches to `authenticated`/`anon`
--       per request, so a browser session can never match this list.
--
-- WHAT IS NOT CHANGED
--   is_hyt_admin() itself is untouched.  Every other policy and RPC keeps the
--   same rule: a mentor or student still cannot promote anyone or assign
--   students, from the app or from the API.
--
-- HOW TO RUN
--   SQL Editor -> paste -> Run. Safe to run twice.
-- ===========================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.hyt_is_trusted_session()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(session_user IN ('postgres', 'supabase_admin', 'service_role'), false);
$$;

COMMENT ON FUNCTION public.hyt_is_trusted_session() IS
  'True only for a direct database session (SQL Editor / service role), never for an API request.';

REVOKE ALL ON FUNCTION public.hyt_is_trusted_session() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_is_trusted_session() TO authenticated;

-- ---------------------------------------------------------------------------
-- promote_to_mentor — same body, wider guard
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
  IF NOT (public.is_hyt_admin() OR public.hyt_is_trusted_session()) THEN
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

-- ---------------------------------------------------------------------------
-- assign_student_to_mentor — same body, wider guard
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
  IF NOT (public.is_hyt_admin() OR public.hyt_is_trusted_session()) THEN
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

  IF UPPER(student.role) IN ('ADMIN', 'MENTOR') THEN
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

  UPDATE public.mentor_assignments
  SET unassigned_at = NOW()
  WHERE student_id = p_student_id
    AND unassigned_at IS NULL;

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

COMMIT;

-- Verification: both RPCs should now report that the session is trusted.
SELECT public.hyt_is_trusted_session() AS session_is_trusted;
