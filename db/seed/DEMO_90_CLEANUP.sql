-- ===========================================================================
-- DEMO COHORT CLEANUP
-- ===========================================================================
--
-- Removes everything db/seed/DEMO_10_SEED.sql created, and nothing else.
--
-- HOW IT STAYS SAFE
--   Every DELETE is scoped by `is_demo = true` or by the exact demo addresses.
--   There is no LIKE '%demo%', no "delete users with no attendance", no date
--   window. A real account cannot match any of these predicates because the
--   `is_demo` column defaults to false and is only ever set by the seeder.
--
-- READ THIS BEFORE RUNNING
--   The delete block at the bottom ends in ROLLBACK on purpose. Running the
--   whole file therefore only *reports* what it would remove. When the preview
--   looks right, change that one word to COMMIT and run it again.
--
-- WHAT IT LEAVES ALONE
--   The three MENTOR accounts. They are `is_demo = true` too, but they are the
--   logins you sign in with, so deleting them would lock you out of the very
--   screens you are checking. Section C removes them only if you uncomment it.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- SECTION A - PREVIEW (read-only)
-- ---------------------------------------------------------------------------
SELECT 'demo students' AS item, COUNT(*) AS rows_to_delete
FROM public.users
WHERE is_demo AND UPPER(role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
UNION ALL
SELECT 'demo mentors (kept)', COUNT(*)
FROM public.users
WHERE is_demo AND UPPER(role) = 'MENTOR'
UNION ALL
SELECT 'attendance_logs', COUNT(*) FROM public.attendance_logs WHERE is_demo
UNION ALL
SELECT 'daily_reports', COUNT(*) FROM public.daily_reports WHERE is_demo
UNION ALL
SELECT 'absence_requests', COUNT(*) FROM public.absence_requests WHERE is_demo
UNION ALL
SELECT 'ot_requests', COUNT(*) FROM public.ot_requests WHERE is_demo
UNION ALL
SELECT 'applications', COUNT(*) FROM public.applications WHERE is_demo
UNION ALL
SELECT 'ojt_records', COUNT(*) FROM public.ojt_records WHERE is_demo
UNION ALL
SELECT 'certificates', COUNT(*) FROM public.certificates WHERE is_demo
UNION ALL
SELECT 'opportunities (postings)', COUNT(*) FROM public.opportunities WHERE is_demo
ORDER BY item;

-- Exactly which accounts would go. Read this list before committing.
SELECT id, email, full_name, role, required_hours, rendered_hours
FROM public.users
WHERE is_demo AND UPPER(role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
ORDER BY email;


-- ---------------------------------------------------------------------------
-- SECTION B - THE DELETION
--
-- Ends in ROLLBACK. Change it to COMMIT when you are happy with the preview.
-- ---------------------------------------------------------------------------
BEGIN;

-- Child rows first. Deleting the demo students below would cascade most of
-- these anyway, but being explicit means a row that somehow lost its parent
-- (or was attached to a real account) is still removed by the flag.
DELETE FROM public.certificates       WHERE is_demo;
DELETE FROM public.ot_requests        WHERE is_demo;
DELETE FROM public.absence_requests   WHERE is_demo;
DELETE FROM public.daily_reports      WHERE is_demo;
DELETE FROM public.attendance_logs    WHERE is_demo;
DELETE FROM public.applications       WHERE is_demo;
DELETE FROM public.ojt_records        WHERE is_demo;

-- Assignment history for the demo students. Cascades from users, but doing it
-- here keeps the order obvious. public.users still has the rows, so the
-- subquery resolves without needing anything snapshotted.
DELETE FROM public.mentor_assignments
WHERE student_id IN (
  SELECT id FROM public.users
  WHERE is_demo AND UPPER(role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
);

-- The accounts themselves.
--
-- NO TEMP TABLE, ON PURPOSE. The first version snapshotted the ids into
-- `CREATE TEMP TABLE demo_student_ids ON COMMIT DROP`, which fails here:
--
--   ERROR 42P01: relation "demo_student_ids" does not exist
--
-- The editor does not guarantee that the next statement is still inside the
-- same transaction, so anything session-scoped can vanish between statements.
-- The fix is a dependency chain instead: `del_users` must run before
-- `del_identities`, which must run before the final auth delete, because each
-- one feeds the next. All three still see the pre-delete snapshot, so the
-- demo student ids stay resolvable after public.users no longer has them.
--
-- Order matters and is enforced by that chain: public profile -> identities ->
-- auth row. Leaving the auth row behind would make a re-run of the seeder
-- reuse a stale identity.
WITH demo_students AS (
  SELECT id
  FROM public.users
  WHERE is_demo AND UPPER(role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
),
del_users AS (
  DELETE FROM public.users
  WHERE id IN (SELECT id FROM demo_students)
  RETURNING id
),
del_identities AS (
  DELETE FROM auth.identities
  WHERE user_id IN (SELECT id FROM del_users)
  RETURNING user_id
)
DELETE FROM auth.users
WHERE id IN (
  SELECT id FROM del_users
  UNION
  SELECT user_id FROM del_identities
);

-- The posting last: its children are already gone.
DELETE FROM public.opportunities WHERE is_demo;

ROLLBACK;


-- ---------------------------------------------------------------------------
-- SECTION C - FULL TEARDOWN (optional, commented out)
--
-- Uncomment only if you want the demo MENTOR logins gone as well. Re-running
-- db/seed/SEED_MENTOR_ACCOUNTS.sql recreates them.
-- ---------------------------------------------------------------------------
-- DELETE FROM public.mentor_assignments
-- WHERE mentor_id IN (SELECT id FROM public.users WHERE is_demo AND UPPER(role) = 'MENTOR');
--
-- DELETE FROM public.users WHERE is_demo AND UPPER(role) = 'MENTOR';
--
-- DELETE FROM auth.identities
-- WHERE user_id IN (
--   SELECT id FROM auth.users WHERE lower(email) LIKE 'mentor%@hytfoundation.org'
-- );
--
-- DELETE FROM auth.users WHERE lower(email) LIKE 'mentor%@hytfoundation.org';


-- ---------------------------------------------------------------------------
-- SECTION D - AFTER A COMMIT
--
-- Any real student left without a mentor now shows up here. Assign them from
-- Admin > Mentors > Assign students.
-- ---------------------------------------------------------------------------
SELECT u.id, u.email, u.full_name, u.role
FROM public.users u
WHERE u.mentor_id IS NULL
  AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
ORDER BY u.full_name;
