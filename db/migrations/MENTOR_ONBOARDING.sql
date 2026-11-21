-- ============================================================================
-- MENTOR ONBOARDING + TRAINEE POSTING MENTORS
-- ============================================================================
--
-- Adds the two pieces the mentor workflow was still missing:
--
--   1. `users.must_change_password`
--      An administrator creates a mentor with an initial password. That
--      password is temporary by definition, so the account is flagged and the
--      portal refuses to show anything but the change-password screen until the
--      mentor sets their own. The flag defaults to FALSE, so every existing
--      Admin and Student account is untouched by this migration.
--
--   2. `programs.mentor_id`
--      OJT Postings (the `opportunities` table) already carry a mentor. Trainee
--      Postings are the `programs` table and did not, which made a mentor
--      assignment possible for one programme and impossible for the other. This
--      mirrors the same column and the same read-time fallback.
--
-- Both are additive. Nothing is dropped and no data is rewritten.
--
-- ---------------------------------------------------------------------------
-- READ THIS BEFORE EDITING THIS FILE
-- ---------------------------------------------------------------------------
-- The Supabase SQL Editor pairs the dollar-quote delimiter by scanning the raw
-- text of the whole submission. It does NOT skip comments, and it does NOT
-- understand that a delimiter inside prose is not a delimiter. One stray pair
-- in a comment shifts every real delimiter after it by one, the editor then
-- splits a function body at its first semicolon, and the run fails with a
-- 42P01 "relation does not exist" pointing at a variable that looks fine.
--
-- That is exactly what happened to the header of
-- OJT_MENTOR_AND_REPORT_APPROVAL.sql. The rule that came out of it, enforced by
-- src/__tests__/sqlDollarQuoteSafety.test.js:
--
--   * never write a dollar-quote delimiter on a comment-only line
--   * every file must contain an even number of them
--
-- For the same reason this file uses no anonymous plpgsql block: the editor
-- splits those too. Every statement below is a plain, individually runnable
-- statement, so a partial run is always resumable.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. users.must_change_password
-- ---------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.users.must_change_password IS
  'TRUE while the account is still on an administrator-issued password. The portal routes such a user to /change-password and nothing else.';


-- ---------------------------------------------------------------------------
-- 2. programs.mentor_id  (Trainee Postings)
-- ---------------------------------------------------------------------------
ALTER TABLE public.programs
  ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.programs.mentor_id IS
  'Mentor assigned to this Trainee Posting. The mirror of opportunities.mentor_id. Copied onto each application at apply time.';

CREATE INDEX IF NOT EXISTS programs_mentor_id_idx
  ON public.programs (mentor_id)
  WHERE mentor_id IS NOT NULL;


-- ---------------------------------------------------------------------------
-- 3. applications.mentor_id must also be able to hold a programme's mentor
-- ---------------------------------------------------------------------------
-- The column already exists (OJT_MENTOR_AND_REPORT_APPROVAL.sql). Nothing to
-- change: the same column is reused for a Trainee Posting application, because
-- a single application row targets exactly one listing and therefore has
-- exactly one mentor.
CREATE INDEX IF NOT EXISTS applications_mentor_id_idx
  ON public.applications (mentor_id)
  WHERE mentor_id IS NOT NULL;


-- ---------------------------------------------------------------------------
-- 4. Admin marks an account as "must change password"
-- ---------------------------------------------------------------------------
-- Called immediately after promote_to_mentor() when an administrator creates a
-- mentor account. Admin-guarded, so a mentor cannot clear or set it for anyone
-- else, and cannot set it for themselves either.
CREATE OR REPLACE FUNCTION public.hyt_require_password_change(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_hyt_admin() THEN
    RAISE EXCEPTION 'Only an administrator can require a password change.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.users
     SET must_change_password = TRUE,
         updated_at = NOW()
   WHERE id = p_user_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.hyt_require_password_change(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_require_password_change(UUID) TO authenticated;


-- ---------------------------------------------------------------------------
-- 5. The account clears its own flag, after Supabase has changed the password
-- ---------------------------------------------------------------------------
-- Deliberately NOT admin-guarded: the only row it can touch is the caller's.
-- The client calls this only after auth.updateUser({ password }) has succeeded,
-- so by the time it runs the new password is already live in auth.users.
--
-- Note on strength: this is a UX gate, not the security boundary. The security
-- boundary is that the user needs a valid Supabase session, and that Supabase
-- itself enforces the project's password policy on updateUser. Calling this
-- RPC by hand would hide the nag screen, not grant access to anything.
CREATE OR REPLACE FUNCTION public.hyt_clear_must_change_password()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.users
     SET must_change_password = FALSE,
         updated_at = NOW()
   WHERE id = v_uid
     AND must_change_password = TRUE;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.hyt_clear_must_change_password() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_clear_must_change_password() TO authenticated;


-- ---------------------------------------------------------------------------
-- 6. Re-assert hyt_mentor_name so Trainee Postings can show a name too
-- ---------------------------------------------------------------------------
-- Identical to the definition in OJT_MENTOR_AND_REPORT_APPROVAL.sql. Repeated
-- here so this migration is safe to run on its own on a database that skipped
-- the earlier one - the app reads the mentor name through this function for
-- both posting kinds.
CREATE OR REPLACE FUNCTION public.hyt_mentor_name(p_mentor_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.full_name
    FROM public.users u
   WHERE u.id = p_mentor_id
     AND UPPER(u.role) = 'MENTOR';
$$;

GRANT EXECUTE ON FUNCTION public.hyt_mentor_name(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_name(UUID) TO anon;


-- ---------------------------------------------------------------------------
-- 7. Verification - one statement, one result table
-- ---------------------------------------------------------------------------
WITH checks AS (
  SELECT 'users.must_change_password exists' AS check_name,
         (COUNT(*) = 1)::TEXT AS ok
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'users'
     AND column_name = 'must_change_password'
  UNION ALL
  SELECT 'programs.mentor_id exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'programs'
     AND column_name = 'mentor_id'
  UNION ALL
  SELECT 'applications.mentor_id exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'applications'
     AND column_name = 'mentor_id'
  UNION ALL
  SELECT 'hyt_require_password_change() exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.routines
   WHERE routine_schema = 'public'
     AND routine_name = 'hyt_require_password_change'
  UNION ALL
  SELECT 'hyt_clear_must_change_password() exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.routines
   WHERE routine_schema = 'public'
     AND routine_name = 'hyt_clear_must_change_password'
  UNION ALL
  SELECT 'hyt_mentor_name() exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.routines
   WHERE routine_schema = 'public'
     AND routine_name = 'hyt_mentor_name'
  UNION ALL
  SELECT 'accounts on a temporary password',
         COUNT(*)::TEXT
    FROM public.users
   WHERE must_change_password = TRUE
  UNION ALL
  SELECT 'trainee postings with a mentor',
         COUNT(*)::TEXT
    FROM public.programs
   WHERE mentor_id IS NOT NULL
  UNION ALL
  SELECT 'ojt postings with a mentor',
         COUNT(*)::TEXT
    FROM public.opportunities
   WHERE mentor_id IS NOT NULL
  UNION ALL
  SELECT 'applications carrying a mentor',
         COUNT(*)::TEXT
    FROM public.applications
   WHERE mentor_id IS NOT NULL
  UNION ALL
  SELECT 'mentor accounts (total)',
         COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) = 'MENTOR'
)
SELECT check_name AS "check", ok AS "result"
  FROM checks;


-- ============================================================================
-- After running this file, reload the API schema cache so PostgREST exposes the
-- two new columns. Without it the app sees "column does not exist" even though
-- information_schema lists it:
--
--   NOTIFY pgrst, 'reload schema';
--
-- The app is written to survive the window before that reload: createProgram,
-- updateProgram, createOpportunity and updateOpportunity all retry without
-- mentor_id on a missing-column error. updateProgram and updateOpportunity
-- raise instead of silently dropping a mentor the admin just chose, so a stale
-- schema cache is reported rather than mistaken for a successful save.
-- ============================================================================
