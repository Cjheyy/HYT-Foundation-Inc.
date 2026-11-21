-- ===========================================================================
-- CHECK - WHAT THE FIVE DUPLICATE ACCOUNTS ACTUALLY OWN
-- ===========================================================================
--
-- WHY
--   FIX_MIXED_MENTORS.sql Section C query 5 reported two duplicated names:
--
--     Charles Kirby Valencia   3 accounts
--       charleskirbyvalencia17@gmail.com       OJT/Intern @ Mentor One
--       cjheyy1210@gmail.com                   Trainee    @ Mentor Two
--       valencia.charleskirby.aviles@gmail.com Trainee    @ Mentor Two
--
--     Sijey                    2 accounts
--       christian.jay@gmail.com                OJT/Intern @ Mentor One
--       christianmabbayad05@gmail.com          OJT/Intern @ Mentor Three
--
--   Those are all ordinary addresses - no @hyt.test, no demo., no Training
--   account_type. They look like one person who registered more than once,
--   not like test rows. That is exactly why they are REPORTED and not
--   deleted: an account can own attendance, reports, a certificate and
--   applications, and deleting the wrong one destroys real history.
--
-- WHAT THIS DOES
--   Read-only. Counts, per account, every row it owns across every table that
--   points at a user. The account with activity is the one to keep.
--
-- WHY THE COUNTS ARE DYNAMIC
--   The child tables disagree about the user column: `attendance_logs`,
--   `daily_reports`, `ot_requests`, `absence_requests` and `applications` use
--   `user_id`, while `ojt_records`, `certificates` and `mentor_assignments`
--   use `student_id`. Which one a given database has depends on which script
--   ran first, so a hardcoded column list would fail on one database and work
--   on another. information_schema decides at runtime, and query_to_xml runs
--   the count so it still comes back as a normal result table.
--
-- HOW TO READ IT
--   * real_rows_owned = 0  -> the account is empty. Safe to remove.
--   * real_rows_owned 1-2  -> only a stray clock-in. Your call.
--   * real_rows_owned >= 3 -> the account has history. Keep this one.
--
--   `assignment_rows` is listed separately and NOT counted, because every
--   account gets one the moment it is assigned to a mentor. Counting it made
--   an account that has never clocked in look like it had history.
--
-- NEXT STEP
--   Paste the result back. The delete file gets built from whichever ids come
--   out empty, and it will not touch an account with activity.
-- ===========================================================================

WITH targets (id) AS (
  VALUES
    ('a0128ced-1f2a-4107-8761-e61f0cfc537c'::UUID),
    ('873163c8-1427-45ed-b14e-260244507a1e'::UUID),
    ('c9854952-7d8d-4743-a070-30ef4c131a3d'::UUID),
    ('13d3e7ac-613c-4369-90f0-df768881bfb0'::UUID),
    ('0dcadfde-1b79-44f2-ba83-7359875e528b'::UUID)
),
cols AS (
  SELECT c.table_name, c.column_name
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.column_name IN ('user_id', 'student_id')
    AND c.table_name IN (
      'attendance', 'attendance_logs', 'daily_reports', 'absence_requests',
      'ot_requests', 'applications', 'ojt_records', 'certificates',
      'mentor_assignments'
    )
),
counts AS (
  SELECT
    t.id,
    cols.table_name,
    (xpath('/row/cnt/text()', query_to_xml(
       format('SELECT COUNT(*) AS cnt FROM public.%I WHERE %I = %L',
              cols.table_name, cols.column_name, t.id),
       false, true, ''
    )))[1]::TEXT::BIGINT AS n
  FROM targets t
  CROSS JOIN cols
)
SELECT
  u.full_name,
  u.email,
  u.role,
  m.full_name AS mentor,
  u.created_at::DATE AS created,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name IN ('attendance', 'attendance_logs')), 0) AS attendance,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name = 'daily_reports'), 0)     AS reports,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name = 'absence_requests'), 0)  AS absences,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name = 'ot_requests'), 0)       AS ot,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name = 'applications'), 0)      AS applications,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name = 'ojt_records'), 0)       AS ojt_records,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name = 'certificates'), 0)      AS certificates,
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name = 'mentor_assignments'), 0) AS assignment_rows,
  -- mentor_assignments is EXCLUDED from the total. Every account has one row
  -- there from the moment it is assigned, so counting it made every account
  -- look like it "HAS HISTORY" - including ones that have never clocked in.
  -- The total below is therefore real activity only.
  COALESCE(SUM(c.n) FILTER (WHERE c.table_name <> 'mentor_assignments'), 0) AS real_rows_owned,
  CASE WHEN COALESCE(SUM(c.n) FILTER (WHERE c.table_name <> 'mentor_assignments'), 0) = 0
            THEN 'EMPTY - safe to remove'
       WHEN COALESCE(SUM(c.n) FILTER (WHERE c.table_name <> 'mentor_assignments'), 0) <= 2
            THEN 'TINY - one or two rows, your call'
       ELSE 'HAS HISTORY - keep this one' END AS verdict
FROM public.users u
LEFT JOIN public.users m ON m.id = u.mentor_id
LEFT JOIN counts c ON c.id = u.id
WHERE u.id IN (SELECT id FROM targets)
GROUP BY u.id, u.full_name, u.email, u.role, m.full_name, u.created_at
ORDER BY u.full_name, u.email;
