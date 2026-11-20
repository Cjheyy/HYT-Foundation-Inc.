-- ===========================================================================
-- DEMO DATA FLAGS
-- ===========================================================================
--
-- WHY
--   `users.is_demo` already exists (added by MENTOR_ROLE_MIGRATION.sql), which
--   is enough to mark a demo *account*.  It is not enough to mark a demo *row*:
--   once a demo student has attendance, reports, absences and certificates,
--   "delete the demo data" has to mean "delete exactly these rows" - not
--   "delete everything that looks like it might be fake".
--
--   This adds the same flag to every table the demo seeder writes into, so a
--   cleanup can be a single, reviewable `WHERE is_demo = true` per table
--   instead of a pile of heuristics.  Real rows keep the default (false) and
--   can never be selected by that predicate.
--
-- SAFETY
--   Additive and idempotent.  No existing row is updated, no column is dropped,
--   no policy changes.  Adding a NOT NULL column with a DEFAULT on PostgreSQL
--   11+ does not rewrite the table.
--
-- RUN ORDER
--   1. this file
--   2. db/seed/DEMO_10_SEED.sql        (create the demo cohort + activity)
--   3. db/seed/DEMO_90_CLEANUP.sql     (remove it again, when you want to)
-- ===========================================================================

BEGIN;

ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.ojt_records
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.daily_reports
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.absence_requests
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.ot_requests
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.certificates
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

-- Partial indexes: the cleanup filters on this column, and every real query
-- filters on everything except it.  A partial index keeps the demo rows cheap
-- to find without growing the index for the 99% of rows that are false.
CREATE INDEX IF NOT EXISTS idx_opportunities_demo      ON public.opportunities(is_demo)      WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_applications_demo       ON public.applications(is_demo)       WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_ojt_records_demo        ON public.ojt_records(is_demo)        WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_attendance_logs_demo    ON public.attendance_logs(is_demo)    WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_daily_reports_demo      ON public.daily_reports(is_demo)      WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_absence_requests_demo   ON public.absence_requests(is_demo)   WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_ot_requests_demo        ON public.ot_requests(is_demo)        WHERE is_demo;
CREATE INDEX IF NOT EXISTS idx_certificates_demo       ON public.certificates(is_demo)       WHERE is_demo;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: every table below must report has_is_demo = true.
-- ---------------------------------------------------------------------------
SELECT
  t.table_name,
  EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = t.table_name
      AND c.column_name = 'is_demo'
  ) AS has_is_demo
FROM (VALUES
  ('users'), ('opportunities'), ('applications'), ('ojt_records'),
  ('attendance_logs'), ('daily_reports'), ('absence_requests'),
  ('ot_requests'), ('certificates')
) AS t(table_name)
ORDER BY t.table_name;
