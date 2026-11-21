-- ===========================================================================
-- GRANT THE MENTOR PROFILE COLUMNS
-- ===========================================================================
--
-- WHY
--   Saving the Profile dialog fails with
--
--       permission denied for table users
--
--   `OJT_TRACKING_PRODUCTION_MIGRATION.sql` deliberately did this:
--
--       REVOKE UPDATE ON public.users FROM authenticated;
--       GRANT UPDATE (full_name, first_name, last_name, profile_picture,
--                     school, course, year_level, birthday, age, address,
--                     contact_number, last_login) ON public.users TO authenticated;
--
--   i.e. the client may edit presentation fields only, and `role`, `is_active`,
--   `mentor_id`, `required_hours` and the rest are changed exclusively by
--   trusted triggers and RPCs. That is the right design and this file does not
--   undo it.
--
--   What it fixes is that `department`, `specialization` and `expertise` were
--   added afterwards and never joined that column list. PostgreSQL checks the
--   column privilege BEFORE row-level security, so the write was refused with
--   42501 and the RLS policy that would have allowed it was never consulted.
--   The admin was allowed to edit the row; they were not allowed to touch the
--   column.
--
-- WHAT THIS DOES
--   Adds exactly those three columns to the UPDATE grant. Nothing else is
--   granted, nothing is revoked.
--
-- IS IT SAFE
--   Yes, and it is the same class of field as `course` and `address`: purely
--   descriptive, with no authority attached. A student editing their own
--   department grants them nothing - the RLS policy already limits the row to
--   `auth.uid() = id OR is_hyt_admin()`, and `mentor_id`, `role`, `is_active`
--   and the hour totals stay RPC-only.
--
--   `mentor_program` is deliberately NOT added: it decides which students a
--   mentor may be given, and it goes through `set_mentor_program()`.
--
-- Idempotent. Running it twice grants the same three columns twice, which is a
-- no-op.
-- ===========================================================================

GRANT UPDATE (department, specialization, expertise)
  ON public.users
  TO authenticated;


-- ---------------------------------------------------------------------------
-- Verification - this is the grid you should see
-- ---------------------------------------------------------------------------
-- Read from information_schema rather than by attempting a write: this reports
-- what the role may actually do, which is the thing that failed.
WITH wanted(col) AS (
  VALUES ('department'), ('specialization'), ('expertise')
),
granted AS (
  SELECT column_name
    FROM information_schema.column_privileges
   WHERE table_schema  = 'public'
     AND table_name    = 'users'
     AND grantee       = 'authenticated'
     AND privilege_type = 'UPDATE'
)
SELECT w.col AS "column",
       CASE WHEN g.column_name IS NULL
            THEN 'NO - this file did not apply'
            ELSE 'update granted'
       END AS "status"
  FROM wanted w
  LEFT JOIN granted g ON g.column_name = w.col
 ORDER BY 1;
