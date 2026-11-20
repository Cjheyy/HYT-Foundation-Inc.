-- ===========================================================================
-- PATCH - row level security for ot_requests
-- ===========================================================================
--
-- WHY
--   `ot_requests` is the only table the OJT tracking migration created without
--   enabling RLS or defining a single policy.  In practice that means any
--   signed-in account can read every overtime request in the database - and,
--   once the mentor OT Approvals screen ships, a mentor would see every
--   student's requests rather than only their own students'.  It also means a
--   trainee could update someone else's request directly through the API.
--
--   The screen is not the security boundary; the policy is.
--
-- WHAT IT DOES
--   Turns RLS on and adds the six policies the app actually needs:
--
--     own SELECT / INSERT   the trainee files and reads their own requests
--     admin ALL             the administrator reviews every request
--     mentor SELECT/UPDATE  a mentor reads and decides their own students'
--
--   There is deliberately no "update own" policy: a trainee cannot flip their
--   own request to APPROVED, which is the whole point of the approval.
--
-- SAFETY
--   * Idempotent: every policy is dropped before it is created.
--   * Enabling RLS on a table with no policies would have locked everyone out;
--     the policies are created in the same transaction, before the commit.
--   * Existing rows are untouched.
--
-- HOW TO RUN
--   SQL Editor -> paste -> Run. Safe to run twice.
-- ===========================================================================

BEGIN;

ALTER TABLE public.ot_requests ENABLE ROW LEVEL SECURITY;

-- Owner -----------------------------------------------------------------
DROP POLICY IF EXISTS ot_requests_select_own ON public.ot_requests;
CREATE POLICY ot_requests_select_own ON public.ot_requests
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS ot_requests_insert_own ON public.ot_requests;
CREATE POLICY ot_requests_insert_own ON public.ot_requests
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- Administrator ---------------------------------------------------------
DROP POLICY IF EXISTS ot_requests_select_admin ON public.ot_requests;
CREATE POLICY ot_requests_select_admin ON public.ot_requests
  FOR SELECT TO authenticated
  USING (public.is_hyt_admin());

DROP POLICY IF EXISTS ot_requests_admin_all ON public.ot_requests;
CREATE POLICY ot_requests_admin_all ON public.ot_requests
  FOR ALL TO authenticated
  USING (public.is_hyt_admin())
  WITH CHECK (public.is_hyt_admin());

-- Mentor ----------------------------------------------------------------
DROP POLICY IF EXISTS ot_requests_select_mentor ON public.ot_requests;
CREATE POLICY ot_requests_select_mentor ON public.ot_requests
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(user_id));

DROP POLICY IF EXISTS ot_requests_update_mentor ON public.ot_requests;
CREATE POLICY ot_requests_update_mentor ON public.ot_requests
  FOR UPDATE TO authenticated
  USING (public.hyt_is_mentor_of(user_id))
  WITH CHECK (public.hyt_is_mentor_of(user_id));

COMMIT;

-- Verification: rls_enabled must be true and all six policies present.
SELECT
  c.relrowsecurity AS rls_enabled,
  (SELECT COUNT(*) FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'ot_requests') AS policy_count,
  (SELECT string_agg(p.policyname, ', ' ORDER BY p.policyname) FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'ot_requests') AS policies
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'ot_requests';
