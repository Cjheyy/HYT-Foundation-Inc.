-- ===========================================================================
-- REPAIR: MENTOR ASSIGNMENT ON POSTINGS + EVENT CAPACITY OF 20
-- ===========================================================================
--
-- WHY THIS EXISTS
--
--   Two reported faults that look unrelated are the same fault.
--
--   1. "I pick a mentor when creating an OJT posting, the posting saves, and
--       the mentor is gone."
--
--      The admin form DOES send `mentorId`. `createOpportunity()` converts it
--      to `mentor_id` and inserts it - but if the `mentor_id` column does not
--      exist, the insert fails on that column and the service RETRIES WITHOUT
--      IT. The posting saves successfully and the selection is silently
--      discarded. No error is shown, because from the client's point of view
--      the retry worked.
--
--   2. "The mentor's name never updates anywhere."
--
--      Names are read live through `hyt_mentor_name()`, which is created by the
--      same migration that adds `mentor_id`. Without it the lookup fails, the
--      name resolves to nothing, and every screen falls back to a placeholder.
--
--   So: one migration was never run, and both symptoms follow from it. This
--   file creates everything that migration would have created, without touching
--   any existing data, then sets event capacity.
--
-- SAFETY
--   Additive only. `ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`,
--   and UPDATEs that are computed from live counts. No table is dropped, no row
--   is deleted, RLS is left exactly as it is.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. The mentor foreign keys
-- ---------------------------------------------------------------------------
-- ON DELETE SET NULL, not CASCADE: removing a mentor account must unassign the
-- posting, never delete it along with its applications.

ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.programs
  ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

-- Each application carries the mentor it was filed against, so re-assigning a
-- posting later does not rewrite the history of who an applicant was placed
-- with. Added only if the table exists in this shape.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'applications'
  ) THEN
    ALTER TABLE public.applications
      ADD COLUMN IF NOT EXISTS mentor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_opportunities_mentor_id
  ON public.opportunities(mentor_id);

CREATE INDEX IF NOT EXISTS idx_programs_mentor_id
  ON public.programs(mentor_id);


-- ---------------------------------------------------------------------------
-- 2. Mentor lookup functions
-- ---------------------------------------------------------------------------
-- Both are SECURITY DEFINER because a student may not read another person's
-- `users` row. They return only what a posting needs, and only for a mentor.
--
-- Reading through `to_jsonb` keeps this working on a database that never got
-- the optional profile columns (department / specialization / expertise).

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
     AND upper(u.role) = 'MENTOR';
$$;

CREATE OR REPLACE FUNCTION public.hyt_mentor_profile(p_mentor_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
           'id',             u.id,
           'fullName',       u.full_name,
           'department',     to_jsonb(u) ->> 'department',
           'specialization', to_jsonb(u) ->> 'specialization',
           'expertise',      COALESCE(to_jsonb(u) -> 'expertise', '[]'::jsonb),
           'profilePicture', to_jsonb(u) ->> 'profile_picture'
         )
    FROM public.users u
   WHERE u.id = p_mentor_id
     AND upper(u.role) = 'MENTOR';
$$;

REVOKE ALL ON FUNCTION public.hyt_mentor_name(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_name(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_name(UUID) TO anon;

REVOKE ALL ON FUNCTION public.hyt_mentor_profile(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_profile(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_profile(UUID) TO anon;


-- ---------------------------------------------------------------------------
-- 3. Mentor role casing
-- ---------------------------------------------------------------------------
-- `hyt_mentor_name` matches `upper(role) = 'MENTOR'`, so a row stored as
-- 'mentor' or 'Mentor' silently resolves to nothing. Normalise the stored value
-- so every lookup, dropdown and list agrees on one spelling.

UPDATE public.users
   SET role = 'MENTOR'
 WHERE upper(role) = 'MENTOR'
   AND role <> 'MENTOR';


-- ---------------------------------------------------------------------------
-- 4. Every event gets 20 slots
-- ---------------------------------------------------------------------------
-- Remaining is computed from real registrations, never assumed. A registration
-- holds a slot only while its status is one of the holding set; rejected,
-- withdrawn and cancelled rows free it again.
--
-- `applications.event_id` is optional on older databases, so it is read through
-- information_schema rather than assumed.

DO $$
DECLARE
  v_has_event_id BOOLEAN;
  v_holding      TEXT[] := ARRAY['APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED'];
BEGIN
  ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS total_slots INTEGER;

  ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS available_slots INTEGER;

  ALTER TABLE public.events
    ALTER COLUMN total_slots SET DEFAULT 20;

  ALTER TABLE public.events
    ALTER COLUMN available_slots SET DEFAULT 20;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'applications'
       AND column_name = 'event_id'
  ) INTO v_has_event_id;

  IF v_has_event_id THEN
    -- Capacity 20, minus whatever is genuinely registered right now.
    UPDATE public.events e
       SET total_slots = 20,
           available_slots = GREATEST(
             0,
             20 - (
               SELECT COUNT(*)
                 FROM public.applications a
                WHERE a.event_id = e.id
                  AND upper(regexp_replace(coalesce(a.status, ''), '[\s-]+', '_', 'g')) = ANY (v_holding)
             )
           ),
           updated_at = now();
  ELSE
    UPDATE public.events
       SET total_slots = 20,
           available_slots = 20,
           updated_at = now();
  END IF;
END $$;

-- New rows created by anything other than the admin form also start at 20.
ALTER TABLE public.events ALTER COLUMN total_slots SET DEFAULT 20;
ALTER TABLE public.events ALTER COLUMN available_slots SET DEFAULT 20;


-- ---------------------------------------------------------------------------
-- 5. What is still wrong, if anything
-- ---------------------------------------------------------------------------
-- Read this before testing. Every line should read `OK`.

WITH checks AS (
  SELECT 'opportunities.mentor_id exists' AS check_name,
         (COUNT(*) = 1)::TEXT AS ok
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'opportunities' AND column_name = 'mentor_id'
  UNION ALL
  SELECT 'programs.mentor_id exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'programs' AND column_name = 'mentor_id'
  UNION ALL
  SELECT 'hyt_mentor_name() exists',
         (COUNT(*) = 1)::TEXT
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'hyt_mentor_name'
  UNION ALL
  SELECT 'hyt_mentor_profile() exists',
         (COUNT(*) = 1)::TEXT
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'hyt_mentor_profile'
  UNION ALL
  SELECT 'at least one MENTOR account',
         (COUNT(*) > 0)::TEXT
    FROM public.users WHERE upper(role) = 'MENTOR'
  UNION ALL
  SELECT 'no event has total_slots <> 20',
         (COUNT(*) = 0)::TEXT
    FROM public.events WHERE COALESCE(total_slots, -1) <> 20
)
SELECT check_name,
       ok,
       CASE WHEN ok = 'true' THEN 'OK' ELSE 'STILL WRONG' END AS result
  FROM checks;

-- The mentor situation in one grid: who exists, and which postings carry them.
SELECT
  'mentors' AS what,
  COUNT(*)::TEXT AS detail
FROM public.users WHERE upper(role) = 'MENTOR'
UNION ALL
SELECT
  'postings with a mentor assigned',
  COUNT(*)::TEXT
FROM public.opportunities WHERE mentor_id IS NOT NULL
UNION ALL
SELECT
  'postings with no mentor',
  COUNT(*)::TEXT
FROM public.opportunities WHERE mentor_id IS NULL
UNION ALL
SELECT
  'events',
  COUNT(*)::TEXT
FROM public.events;
