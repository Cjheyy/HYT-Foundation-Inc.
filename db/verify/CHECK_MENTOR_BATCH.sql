-- ===========================================================================
-- WHERE DOES THE MENTOR BATCH STAND?
-- ===========================================================================
--
-- Run this FIRST, before any of the four files. It answers one question: which
-- of the pieces are already in the database, and which are missing.
--
-- It is read-only. Nothing is created, nothing is changed.
--
-- WHY IT EXISTS
--   `db/patches/ASSIGN_MENTORS_AND_STUDENTS.sql` fails with
--
--       ERROR: 42703: column "department" does not exist
--
--   when `db/migrations/MENTOR_EXPERTISE_AND_CAPACITY.sql` has not been applied.
--   The error names a line that looks correct and says nothing about the cause,
--   so this reports the columns directly instead of letting you guess.
--
-- HOW TO READ IT
--   `present = false`  -> the file in `needed_before` has not been applied yet.
--   `present = true`   -> that piece is in place.
--
--   The Supabase SQL Editor shows only the LAST statement's result, so this
--   file is a single statement on purpose: one paste, one grid.
-- ===========================================================================

WITH pieces AS (
  SELECT
    '1' AS ord,
    'users.department' AS piece,
    'MENTOR_EXPERTISE_AND_CAPACITY.sql' AS needed_before,
    EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'department'
    ) AS present

  UNION ALL
  SELECT '2', 'users.specialization', 'MENTOR_EXPERTISE_AND_CAPACITY.sql',
    EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'specialization'
    )

  UNION ALL
  SELECT '3', 'users.expertise', 'MENTOR_EXPERTISE_AND_CAPACITY.sql',
    EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'expertise'
    )

  UNION ALL
  SELECT '4', 'users.must_change_password', 'MENTOR_ONBOARDING.sql',
    EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'must_change_password'
    )

  UNION ALL
  SELECT '5', 'programs.mentor_id', 'MENTOR_ONBOARDING.sql',
    EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'programs' AND column_name = 'mentor_id'
    )

  UNION ALL
  SELECT '6', 'applications.mentor_id', 'OJT_MENTOR_AND_REPORT_APPROVAL.sql',
    EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'applications' AND column_name = 'mentor_id'
    )

  UNION ALL
  SELECT '7', 'realtime: events in publication', 'MENTOR_EXPERTISE_AND_CAPACITY.sql',
    EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'events'
    )

  UNION ALL
  SELECT '8', 'realtime: announcements in publication', 'MENTOR_EXPERTISE_AND_CAPACITY.sql',
    EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'announcements'
    )

  UNION ALL
  SELECT '9', 'realtime: opportunities in publication', 'OJT_TRACKING_PRODUCTION_MIGRATION.sql',
    EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'opportunities'
    )
)
SELECT piece AS "piece",
       CASE WHEN present THEN 'yes' ELSE 'NO - run ' || needed_before END AS "present",
       needed_before AS "comes from"
  FROM pieces
 ORDER BY ord;
