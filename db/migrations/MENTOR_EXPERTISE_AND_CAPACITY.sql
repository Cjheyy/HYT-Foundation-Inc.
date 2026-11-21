-- ============================================================================
-- MENTOR EXPERTISE + TEN SLOTS + LANDING PAGE REALTIME
-- ============================================================================
--
-- Three things, all additive:
--
--   1. `users.specialization`, `users.department`, `users.expertise`
--      The mentor profile had no way to say what a mentor actually handles, so
--      an administrator picking a mentor for a posting had only a name to go on
--      and the public profile had nothing to show.
--
--   2. Ten slots on every OJT Posting and every Trainee Posting
--      Capacity is not a display number in this app: `available_slots` is
--      decremented when an application is approved and incremented when that
--      approval is reversed (see adjustEventSlots in supabaseService.js). So
--      setting the total without recomputing the available count would hand out
--      ten slots on top of whatever was already taken. The available count is
--      recomputed from the applications actually holding a slot.
--
--   3. `events` and `announcements` in the realtime publication
--      This is the landing-page bug. The client already subscribes to
--      postgres_changes on programs, events, opportunities and announcements
--      (AppContext.js), but the publication only ever gained `programs` and
--      `opportunities` - `events` was never added. A table that is not in the
--      publication emits no WAL events, so the subscription fires for two of the
--      three listing kinds and silently never for the third. That is exactly
--      "the landing page needs a manual refresh".
--
-- ---------------------------------------------------------------------------
-- FILE CONVENTIONS (enforced by src/__tests__/sqlDollarQuoteSafety.test.js)
-- ---------------------------------------------------------------------------
-- No dollar-quote delimiter on a comment-only line, and an even number of them
-- overall. The Supabase SQL Editor pairs delimiters by scanning raw text and
-- does not skip comments; one stray pair in prose shifts every real delimiter
-- after it and the run fails on a variable that looks fine. No anonymous
-- plpgsql blocks either - the editor splits them at their first semicolon.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. Mentor expertise
-- ---------------------------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS specialization TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS department TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS expertise TEXT[] DEFAULT '{}';

COMMENT ON COLUMN public.users.specialization IS
  'What the mentor studied or is formally trained in, e.g. "Information Technology".';
COMMENT ON COLUMN public.users.department IS
  'The area the mentor primarily handles, e.g. "IT Department", "Digital Media". Used to filter mentors when assigning a posting.';
COMMENT ON COLUMN public.users.expertise IS
  'Free-form list of concrete skills, e.g. {"Web Development","Database Management"}.';

CREATE INDEX IF NOT EXISTS users_department_idx
  ON public.users (LOWER(department))
  WHERE department IS NOT NULL;


-- ---------------------------------------------------------------------------
-- 2. Ten slots on every posting
-- ---------------------------------------------------------------------------
-- Totals first, then the available count is derived from real applications.
-- Doing it in the other order would clamp against the old total.
UPDATE public.opportunities SET total_slots = 10 WHERE total_slots IS DISTINCT FROM 10;
UPDATE public.programs      SET total_slots = 10 WHERE total_slots IS DISTINCT FROM 10;

-- A slot is held only by an application that has been accepted. Pending,
-- rejected, declined, withdrawn and cancelled applications do not occupy
-- capacity - the same rule the client uses (SLOT_HOLDING_APP_STATUSES in
-- supabaseService.js), restated here so the two cannot disagree.
UPDATE public.opportunities o
   SET available_slots = GREATEST(
         0,
         10 - (
           SELECT COUNT(*)
             FROM public.applications a
            WHERE a.opportunity_id = o.id
              AND UPPER(REPLACE(a.status, ' ', '_')) IN ('APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED')
         )
       );

UPDATE public.programs p
   SET available_slots = GREATEST(
         0,
         10 - (
           SELECT COUNT(*)
             FROM public.applications a
            WHERE a.program_id = p.id
              AND UPPER(REPLACE(a.status, ' ', '_')) IN ('APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED')
         )
       );

-- New postings start at ten without the form having to say so.
ALTER TABLE public.opportunities ALTER COLUMN total_slots SET DEFAULT 10;
ALTER TABLE public.opportunities ALTER COLUMN available_slots SET DEFAULT 10;
ALTER TABLE public.programs      ALTER COLUMN total_slots SET DEFAULT 10;
ALTER TABLE public.programs      ALTER COLUMN available_slots SET DEFAULT 10;


-- ---------------------------------------------------------------------------
-- 3. Realtime publication
-- ---------------------------------------------------------------------------
-- `ALTER PUBLICATION ... ADD TABLE` raises if the table is already a member, and
-- there is no `IF NOT EXISTS` form. A helper function keeps this idempotent
-- without an anonymous block, which the SQL Editor would split.
CREATE OR REPLACE FUNCTION public.hyt_add_to_realtime(p_table TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_publication TEXT := 'supabase_realtime';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = v_publication) THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = v_publication
       AND schemaname = 'public'
       AND tablename = p_table
  ) THEN
    RETURN FALSE;
  END IF;

  EXECUTE format('ALTER PUBLICATION %I ADD TABLE public.%I', v_publication, p_table);
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.hyt_add_to_realtime(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_add_to_realtime(TEXT) TO authenticated;

-- The two the landing page was missing. `programs` and `opportunities` are
-- already members (OJT_TRACKING_PRODUCTION_MIGRATION.sql), and calling this for
-- them is a no-op that returns false.
SELECT public.hyt_add_to_realtime('events')        AS added_events,
       public.hyt_add_to_realtime('announcements') AS added_announcements,
       public.hyt_add_to_realtime('programs')      AS added_programs,
       public.hyt_add_to_realtime('opportunities') AS added_opportunities;

-- REPLICA IDENTITY FULL makes UPDATE and DELETE events carry the old row too.
-- Without it a DELETE arrives with only the primary key, which is enough for
-- this app's "reload the list" strategy but not for anything that has to know
-- what changed. Cheap on tables this small.
ALTER TABLE public.events        REPLICA IDENTITY FULL;
ALTER TABLE public.programs      REPLICA IDENTITY FULL;
ALTER TABLE public.opportunities REPLICA IDENTITY FULL;
ALTER TABLE public.announcements REPLICA IDENTITY FULL;


-- ---------------------------------------------------------------------------
-- 4. Where the capacity now stands
-- ---------------------------------------------------------------------------
-- Before the verification, on purpose: the Supabase SQL Editor shows only the
-- LAST statement's result, so whatever runs last is the only thing the person
-- pasting this will actually see. The verification grid is the one that has to
-- be readable.
SELECT 'OJT Posting' AS kind, o.title,
       o.total_slots AS total,
       o.available_slots AS available,
       (o.total_slots - o.available_slots) AS accepted
  FROM public.opportunities o
UNION ALL
SELECT 'Trainee Posting', p.title,
       p.total_slots,
       p.available_slots,
       (p.total_slots - p.available_slots)
  FROM public.programs p
 ORDER BY kind, title;


-- ---------------------------------------------------------------------------
-- 5. Verification - this is the grid you should see
-- ---------------------------------------------------------------------------
WITH checks AS (
  SELECT 'users.specialization exists' AS check_name,
         (COUNT(*) = 1)::TEXT AS ok
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'specialization'
  UNION ALL
  SELECT 'users.department exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'department'
  UNION ALL
  SELECT 'users.expertise exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'expertise'
  UNION ALL
  SELECT 'ojt postings not at 10 slots',
         COUNT(*)::TEXT
    FROM public.opportunities
   WHERE total_slots IS DISTINCT FROM 10
  UNION ALL
  SELECT 'trainee postings not at 10 slots',
         COUNT(*)::TEXT
    FROM public.programs
   WHERE total_slots IS DISTINCT FROM 10
  UNION ALL
  SELECT 'postings over capacity (should be 0)',
         COUNT(*)::TEXT
    FROM public.opportunities
   WHERE available_slots < 0
  UNION ALL
  SELECT 'mentors with a department set',
         COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) = 'MENTOR' AND department IS NOT NULL
  UNION ALL
  SELECT 'mentor accounts (total)',
         COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) = 'MENTOR'
  UNION ALL
  SELECT 'realtime: events in publication',
         EXISTS (
           SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'events'
         )::TEXT
  UNION ALL
  SELECT 'realtime: announcements in publication',
         EXISTS (
           SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'announcements'
         )::TEXT
  UNION ALL
  SELECT 'realtime: opportunities in publication',
         EXISTS (
           SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'opportunities'
         )::TEXT
)
SELECT check_name AS "check", ok AS "result"
  FROM checks;
