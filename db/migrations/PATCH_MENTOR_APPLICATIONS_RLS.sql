-- ===========================================================================
-- PATCH — let a mentor read and decide their own students' applications
-- ===========================================================================
--
-- WHY
--   The mentor migration added RLS for users / attendance_logs / daily_reports /
--   absence_requests but not for `applications`.  If that table has RLS on with
--   an admin-only SELECT, the mentor's Applications queue comes back empty and
--   "Approve" fails with a permission error even though the student is theirs.
--
-- WHAT IT ADDS
--   Two permissive policies scoped by hyt_is_mentor_of(user_id):
--     SELECT — the mentor can see their students' applications
--     UPDATE — the mentor can change the status of those applications
--
--   `user_id` is the applicant column on this table (confirmed against the
--   client's own queries, which filter `applications.user_id`).
--
-- SAFETY
--   * RLS is NOT enabled here.  If the table already has RLS on, these policies
--     take effect; if it is off, they are inert and change nothing.
--   * No existing policy is dropped.
--   * A mentor still cannot touch an application belonging to someone else -
--     hyt_is_mentor_of() is false for them, and the policy simply does not
--     match.
--
-- HOW TO RUN
--   SQL Editor -> paste -> Run. Safe to run twice.
-- ===========================================================================

BEGIN;

DROP POLICY IF EXISTS applications_select_mentor ON public.applications;
CREATE POLICY applications_select_mentor ON public.applications
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(user_id));

DROP POLICY IF EXISTS applications_update_mentor ON public.applications;
CREATE POLICY applications_update_mentor ON public.applications
  FOR UPDATE TO authenticated
  USING (public.hyt_is_mentor_of(user_id))
  WITH CHECK (public.hyt_is_mentor_of(user_id));

COMMIT;

-- Verification: are both policies present, and is RLS on for the table?
SELECT
  c.relrowsecurity AS rls_enabled,
  (SELECT COUNT(*) FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'applications'
      AND policyname IN ('applications_select_mentor', 'applications_update_mentor')) AS mentor_policies
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'applications';
