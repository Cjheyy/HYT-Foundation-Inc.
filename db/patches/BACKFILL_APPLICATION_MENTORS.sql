-- ===========================================================================
-- BACKFILL APPLICATION MENTORS
-- ===========================================================================
--
-- RUN THIS **AFTER** YOU HAVE ASSIGNED MENTORS TO THE POSTINGS.
--
-- WHY THIS EXISTS
--   `applications.mentor_id` is a snapshot: it is written when a student
--   applies, from the mentor on the posting at that moment. That is deliberate
--   - re-assigning a posting later must not rewrite the record of who an
--   existing applicant was placed with.
--
--   The consequence is that applications filed BEFORE a posting had a mentor
--   carry NULL forever. The migration's backfill ran once, but at that point
--   no posting had a mentor yet, so it matched zero rows:
--
--     applications: 21 total, 0 with a mentor
--
--   This file re-runs that same backfill. It only touches rows where
--   `mentor_id IS NULL`, so it can be run any number of times and never
--   overwrites a mentor that is already recorded.
--
-- WHAT IT DOES NOT DO
--   * It does not touch `users.mentor_id`. Placing a student with a mentor is
--     still the assignment workflow (Admin > Mentors), or the automatic
--     assignment that happens when an OJT application is approved.
--   * It does not touch rejected or withdrawn applications differently - every
--     row is filled the same way, because the mentor was on the posting for
--     all of them.
--
-- ORDER
--   1. Admin > OJT Postings > set "Assigned mentor" on each posting.
--   2. Run this file.
--   3. Read the verification table at the bottom.
--
-- No dollar-quoted bodies and no dollar signs in these comments, on purpose:
-- the SQL Editor pairs those delimiters without skipping comments, and one
-- stray pair shifts every real one after it. See
-- src/__tests__/sqlDollarQuoteSafety.test.js.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. THE BACKFILL
-- ---------------------------------------------------------------------------

UPDATE public.applications a
SET mentor_id = o.mentor_id
FROM public.opportunities o
WHERE a.opportunity_id = o.id
  AND a.mentor_id IS NULL
  AND o.mentor_id IS NOT NULL;


-- ---------------------------------------------------------------------------
-- 2. VERIFICATION - one statement, so the editor cannot bury it.
--
--    `postings_without_a_mentor` is the number that matters: every one of those
--    is a posting whose applicants cannot be given a mentor. It is fine to have
--    some (a draft, an old closed listing), but read the list below and make
--    sure the live ones are not among them.
-- ---------------------------------------------------------------------------

WITH postings AS (
  SELECT
    COUNT(*) AS total,
    COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) AS with_mentor
  FROM public.opportunities
),
apps AS (
  SELECT
    COUNT(*) AS total,
    COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) AS with_mentor,
    COUNT(*) FILTER (WHERE opportunity_id IS NOT NULL AND mentor_id IS NULL) AS ojt_without_mentor
  FROM public.applications
)
SELECT
  'postings with a mentor' AS check_name,
  postings.with_mentor || ' of ' || postings.total AS value,
  CASE WHEN postings.with_mentor = 0
       THEN 'none yet - assign one on Admin > OJT Postings'
       ELSE 'OK' END AS result
FROM postings
UNION ALL
SELECT
  'applications carrying a mentor',
  apps.with_mentor || ' of ' || apps.total,
  CASE WHEN apps.ojt_without_mentor = 0 THEN 'OK'
       ELSE apps.ojt_without_mentor || ' OJT application(s) still have no mentor' END
FROM apps
UNION ALL
SELECT
  'students assigned to a mentor',
  COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) || ' of ' || COUNT(*),
  CASE WHEN COUNT(*) FILTER (WHERE mentor_id IS NOT NULL) = 0
       THEN 'no student is placed yet'
       ELSE 'OK' END
FROM public.users
WHERE UPPER(role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT');
