-- ===========================================================================
-- PATCH - let a mentor read their own students' certificates and OJT records
-- ===========================================================================
--
-- WHY
--   MENTOR_ROLE_MIGRATION.sql added mentor SELECT policies for users,
--   attendance_logs, daily_reports and absence_requests, and
--   PATCH_MENTOR_APPLICATIONS_RLS.sql covered applications.  Two tables were
--   left behind:
--
--     certificates  - only "Users can view own certificates" (student_id =
--                     auth.uid()) and the admin policy exist, so a mentor's
--                     Certificates screen comes back empty forever.
--     ojt_records   - same story, and this one also feeds the "Building /
--                     Office" column of the printable DTR, so a mentor's DTR
--                     prints a blank station.
--
--   Both failures are silent: RLS filters rows out, it does not raise, so the
--   screens just look empty instead of broken.
--
-- WHAT IT ADDS
--   One permissive SELECT policy per table, scoped by hyt_is_mentor_of().
--   Read-only on purpose - issuing a certificate and editing an OJT record stay
--   administrative acts.
--
-- SAFETY
--   * RLS is not enabled here. If the table already has RLS on, these policies
--     take effect; if it is off, they are inert.
--   * No existing policy is dropped.
--   * A mentor cannot see another mentor's student: hyt_is_mentor_of() is
--     false for them and the policy simply does not match.
--
-- HOW TO RUN
--   SQL Editor -> paste -> Run. Safe to run twice.
-- ===========================================================================

BEGIN;

DROP POLICY IF EXISTS certificates_select_mentor ON public.certificates;
CREATE POLICY certificates_select_mentor ON public.certificates
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(student_id));

DROP POLICY IF EXISTS ojt_records_select_mentor ON public.ojt_records;
CREATE POLICY ojt_records_select_mentor ON public.ojt_records
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(student_id));

COMMIT;

-- Verification: each row should report rls_enabled = true and mentor_policies = 1.
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  (SELECT COUNT(*) FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = c.relname
      AND p.policyname IN ('certificates_select_mentor', 'ojt_records_select_mentor')
  ) AS mentor_policies
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('certificates', 'ojt_records')
ORDER BY c.relname;
