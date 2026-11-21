-- ===========================================================================
-- REMOVE THE THREE EXAMPLE TRAINEE ACCOUNTS
-- ===========================================================================
--
-- WHY
--   db/patches/CREATE_TRAINEE_ACCOUNTS.sql ships with three EXAMPLE rows in its
--   roster. Running it before replacing them creates three real accounts:
--
--       trainee1@hytfoundation.org
--       trainee2@hytfoundation.org
--       trainee3@hytfoundation.org
--
--   They show up as "Example Trainee One/Two/Three" in the assignment report and
--   they will never be used. This removes them.
--
-- THIS DELETES ACCOUNTS. Read the two rules below before running it.
--
--   1. It only ever touches those three exact addresses. Not a pattern, not a
--      LIKE, not "any account whose name starts with Example" - the literal
--      list. An account you created yourself cannot be caught by it.
--
--   2. An account with any activity at all is KEPT and reported instead. If one
--      of them somehow has attendance, a daily report, an absence request, an
--      application or an OJT record, deleting it would take that record with it
--      (every child table cascades). A row under `kept` means: rename that
--      account to a real trainee from Admin -> Students instead of deleting it.
--
-- The delete goes through `auth.users`, because `public.users.id` has
-- ON DELETE CASCADE to it - removing the auth row removes the profile row and
-- everything hanging off it in one step, and leaves no orphan that can still
-- sign in.
--
-- One statement, one result grid: the Supabase SQL Editor only shows the LAST
-- statement's result, so a separate preview followed by a separate delete would
-- mean one of them is never read.
-- ===========================================================================

WITH targets AS (
  SELECT u.id,
         lower(u.email) AS email,
         u.full_name
    FROM public.users u
   WHERE lower(u.email) IN (
           'trainee1@hytfoundation.org',
           'trainee2@hytfoundation.org',
           'trainee3@hytfoundation.org'
         )
),
blocked AS (
  -- The WHERE is the whole guard, and it must be stated twice: once as a
  -- filter (so a row with no activity is not "blocked") and once per CASE (so
  -- the note says what was found). Without the WHERE every account lands here
  -- with an empty `why`, which reads as "kept for a reason" when the real
  -- meaning is "nothing to keep it for".
  SELECT t.id,
         t.email,
         t.full_name,
         concat_ws(', ',
           CASE WHEN EXISTS (SELECT 1 FROM public.attendance_logs   x WHERE x.user_id    = t.id) THEN 'attendance' END,
           CASE WHEN EXISTS (SELECT 1 FROM public.daily_reports    x WHERE x.user_id    = t.id) THEN 'daily reports' END,
           CASE WHEN EXISTS (SELECT 1 FROM public.absence_requests x WHERE x.user_id    = t.id) THEN 'absence requests' END,
           CASE WHEN EXISTS (SELECT 1 FROM public.applications     x WHERE x.user_id    = t.id) THEN 'applications' END,
           CASE WHEN EXISTS (SELECT 1 FROM public.ojt_records      x WHERE x.student_id = t.id) THEN 'ojt record' END
         ) AS why
    FROM targets t
   WHERE EXISTS (SELECT 1 FROM public.attendance_logs   x WHERE x.user_id    = t.id)
      OR EXISTS (SELECT 1 FROM public.daily_reports    x WHERE x.user_id    = t.id)
      OR EXISTS (SELECT 1 FROM public.absence_requests x WHERE x.user_id    = t.id)
      OR EXISTS (SELECT 1 FROM public.applications     x WHERE x.user_id    = t.id)
      OR EXISTS (SELECT 1 FROM public.ojt_records      x WHERE x.student_id = t.id)
),
removable AS (
  SELECT id, email, full_name
    FROM targets
   WHERE id NOT IN (SELECT id FROM blocked)
),
removed AS (
  DELETE FROM auth.users au
   USING removable r
   WHERE au.id = r.id
  RETURNING au.email,
            au.raw_user_meta_data ->> 'full_name' AS full_name
)
SELECT 'deleted' AS action,
       email,
       COALESCE(full_name, '-') AS full_name,
       'gone, including the auth login' AS note
  FROM removed

UNION ALL

SELECT 'kept - has activity',
       email,
       full_name,
       'rename it to a real trainee from Admin -> Students instead: ' || why
  FROM blocked

UNION ALL

SELECT 'not present',
       addr,
       '-',
       'no such account'
  FROM (VALUES
          ('trainee1@hytfoundation.org'),
          ('trainee2@hytfoundation.org'),
          ('trainee3@hytfoundation.org')
       ) AS v(addr)
 WHERE NOT EXISTS (SELECT 1 FROM targets t WHERE t.email = v.addr)

 ORDER BY 1, 2;
