-- ===========================================================================
-- OJT POSTING MENTOR ASSIGNMENT + DAILY REPORT APPROVAL
-- ===========================================================================
--
-- WHAT THIS ADDS
--
--   1. `opportunities.mentor_id` - the mentor the administrator assigns to an
--      OJT posting. NULL means "not assigned yet", which is a real state: the
--      posting is still publishable, it just has nobody to hand the trainee to.
--
--   2. `applications.mentor_id` - the mentor captured on the application when
--      the student applies. It is a SNAPSHOT, not a lookup: if the admin later
--      re-assigns the posting, an application already filed keeps the mentor
--      it was made against, so the record of who the student applied under is
--      never rewritten behind their back.
--
--   3. The four review columns `review_daily_report()` already writes -
--      `admin_note`, `reviewed_by`, `reviewed_at`, `updated_at`. They were
--      created by MENTOR_ROLE_MIGRATION.sql but not by every later migration,
--      so a deployment seeded from the base schema is missing them and every
--      approval fails with 42703.
--
--   4. `review_daily_report()` re-created with the MENTOR-AWARE guard.
--      OJT_TRACKING_PRODUCTION_MIGRATION.sql and MENTOR_ROLE_MIGRATION.sql
--      BOTH define this function and they disagree: the first one requires
--      `is_hyt_admin()`, the second allows the assigned mentor. Whichever ran
--      last wins, and if the tracking migration ran last then a mentor
--      approving a report gets "Administrator access required". This file
--      re-asserts the mentor-aware version, so the order stops mattering.
--
-- WHY ONE APPROVAL PER DAY
--   A day is one `daily_reports` row and the three reporting slots live inside
--   `slot_entries` (jsonb). `review_daily_report()` therefore approves the
--   whole day by construction - there is no per-slot status to get out of step
--   with the others, and no way to approve the 11 AM slot twice.
--
-- IDEMPOTENT
--   Every statement is `IF NOT EXISTS` or `CREATE OR REPLACE`, so running this
--   twice changes nothing the second time. No temp tables and no anonymous
--   plpgsql blocks - both have bitten this project before.
--
-- NO STRAY DOLLAR-QUOTES IN THE COMMENTS
--   The SQL Editor pairs dollar-quote delimiters by scanning the text, and it
--   does not skip comments while doing it. A comment containing two dollars -
--   as an example of the anonymous-block syntax, say - is read as an OPENING
--   delimiter, and every real delimiter after it is then off by one. The
--   function body ends up outside its own quoting, the editor splits it at the
--   semicolons, and Postgres reports
--
--     ERROR 42P01: relation "report_row" does not exist
--
--   because `report_row.user_id` is now an ordinary table reference. That is
--   exactly what happened to the first version of this file. So: no dollar
--   signs in prose, anywhere in db/. The delimiters below are the only ones.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. COLUMNS
-- ---------------------------------------------------------------------------

ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.daily_reports
  ADD COLUMN IF NOT EXISTS admin_note TEXT;

ALTER TABLE public.daily_reports
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.daily_reports
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

ALTER TABLE public.daily_reports
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();


-- ---------------------------------------------------------------------------
-- 2. INDEXES
--    Both columns are read on every posting list and every mentor queue.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_opportunities_mentor_id
  ON public.opportunities(mentor_id);

CREATE INDEX IF NOT EXISTS idx_applications_mentor_id
  ON public.applications(mentor_id);


-- ---------------------------------------------------------------------------
-- 3. BACKFILL
--    Applications filed before this migration have no mentor of their own, but
--    the posting they point at may already carry one. Copying it forward makes
--    the two agree without touching anything that is already set.
-- ---------------------------------------------------------------------------

UPDATE public.applications a
SET mentor_id = o.mentor_id
FROM public.opportunities o
WHERE a.opportunity_id = o.id
  AND a.mentor_id IS NULL
  AND o.mentor_id IS NOT NULL;


-- ---------------------------------------------------------------------------
-- 4. AUTHORIZATION HELPER
--    Re-asserted so this file does not depend on which migration ran first.
-- ---------------------------------------------------------------------------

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
-- 4b. MENTOR NAME LOOKUP
--
--     A student cannot read another person's `users` row - the only SELECT
--     policies are "own row", "admin" and "my students". So the applicant
--     cannot resolve the assigned mentor's name on their own, and the name in
--     the application form would come back empty.
--
--     This returns ONE field for ONE mentor id, and only when that row really
--     is a MENTOR. No email, no phone, no other column: the applicant needs to
--     know who they are being placed with, not to read the mentor's profile.
-- ---------------------------------------------------------------------------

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

REVOKE ALL ON FUNCTION public.hyt_mentor_name(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_name(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_name(UUID) TO anon;


-- ---------------------------------------------------------------------------
-- 5. review_daily_report() - one decision for the whole day
--
--    The assigned mentor OR an administrator may decide. The report must still
--    be pending, so a second approval is refused by the database rather than
--    by a disabled button in the UI.
-- ---------------------------------------------------------------------------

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
  SELECT * INTO report_row
  FROM public.daily_reports
  WHERE id = p_report_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Daily report not found';
  END IF;

  IF NOT public.hyt_can_review_student(report_row.user_id) THEN
    RAISE EXCEPTION 'Only the assigned mentor or an administrator may review this report';
  END IF;

  IF normalized_status NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Report decision must be APPROVED or REJECTED';
  END IF;

  IF normalized_status = 'REJECTED'
     AND (p_admin_note IS NULL OR LENGTH(TRIM(p_admin_note)) < 10) THEN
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

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Daily report is no longer pending';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'report_id', p_report_id,
    'status', normalized_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_daily_report(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_daily_report(UUID, TEXT, TEXT) TO authenticated;


-- ---------------------------------------------------------------------------
-- 6. RLS - a mentor may READ the reports of their own students
--    Re-created because `daily_reports.mentor_id` does not exist; the policy is
--    scoped through `users.mentor_id`, which is the real relationship.
-- ---------------------------------------------------------------------------

ALTER TABLE public.daily_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hyt_reports_select_mentor ON public.daily_reports;
CREATE POLICY hyt_reports_select_mentor ON public.daily_reports
  FOR SELECT TO authenticated
  USING (public.hyt_is_mentor_of(user_id));


-- ---------------------------------------------------------------------------
-- 7. VERIFICATION - one statement, so the SQL Editor cannot bury it.
--    Every row should read OK. Anything else names what is still missing.
-- ---------------------------------------------------------------------------

WITH checks AS (
  SELECT 'opportunities.mentor_id' AS check_name,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'opportunities'
             AND column_name = 'mentor_id'
         ) AS ok
  UNION ALL
  SELECT 'applications.mentor_id',
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'applications'
             AND column_name = 'mentor_id'
         )
  UNION ALL
  SELECT 'daily_reports.admin_note',
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'daily_reports'
             AND column_name = 'admin_note'
         )
  UNION ALL
  SELECT 'daily_reports.reviewed_by',
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'daily_reports'
             AND column_name = 'reviewed_by'
         )
  UNION ALL
  SELECT 'daily_reports.reviewed_at',
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'daily_reports'
             AND column_name = 'reviewed_at'
         )
  UNION ALL
  SELECT 'review_daily_report() is mentor-aware',
         COALESCE(
           (SELECT pg_get_functiondef(p.oid) LIKE '%hyt_can_review_student%'
            FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = 'review_daily_report'
            LIMIT 1),
           false
         )
)
SELECT check_name,
       CASE WHEN ok THEN 'OK' ELSE 'MISSING - run this file again' END AS result
FROM checks
UNION ALL
SELECT 'postings: ' || COUNT(*) || ' total, '
       || COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) || ' with a mentor',
       CASE WHEN COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) > 0
            THEN 'OK' ELSE 'none assigned yet (fine until you assign one)' END
FROM public.opportunities
UNION ALL
SELECT 'applications: ' || COUNT(*) || ' total, '
       || COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) || ' with a mentor',
       CASE WHEN COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) > 0
            THEN 'OK' ELSE 'none carry a mentor yet (fine on a fresh setup)' END
FROM public.applications;
