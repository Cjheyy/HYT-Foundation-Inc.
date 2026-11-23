-- ===========================================================================
-- MENTOR PROFILE, ATOMIC SLOT CAPACITY, AND PERSISTED NOTIFICATION READS
-- ===========================================================================
--
-- Three separate concerns, one paste. Every statement is idempotent, nothing
-- is dropped, and no existing row is rewritten.
--
--   1. hyt_mentor_profile(uuid)  - the mentor's public card for a posting
--                                  detail page. An applicant cannot read
--                                  another person's `users` row, so the three
--                                  fields worth showing are exposed through a
--                                  SECURITY DEFINER function that returns only
--                                  those fields and only for a MENTOR.
--
--   2. hyt_accept_application()  - approving an applicant consumes a slot, and
--                                  a read-then-write check in the browser can
--                                  be raced by two admins clicking Approve at
--                                  the same moment. This does the check and the
--                                  decrement inside one transaction with the
--                                  listing row locked, so the capacity can never
--                                  be exceeded.
--
--   3. notification_reads        - per-user read state that survives a refresh
--                                  and a different device. Read state used to
--                                  live in localStorage, which meant "Mark all
--                                  read" silently un-did itself on the next
--                                  browser.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. Mentor card for a posting
-- ---------------------------------------------------------------------------
-- Columns are read through `to_jsonb`, so this works whether or not the
-- optional profile columns (department / specialization / expertise) have been
-- added on this database. A missing column yields NULL instead of an error.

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

REVOKE ALL ON FUNCTION public.hyt_mentor_profile(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_profile(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hyt_mentor_profile(UUID) TO anon;


-- ---------------------------------------------------------------------------
-- 2. Capacity-safe approval
-- ---------------------------------------------------------------------------
-- Returns the updated application row as JSONB, or raises when the listing is
-- full. The browser falls back to its old path if this function is absent, so
-- nothing breaks on a database that has not run this file yet.

CREATE OR REPLACE FUNCTION public.hyt_accept_application(
  p_application_id UUID,
  p_status         TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app         public.applications%ROWTYPE;
  v_row         JSONB;
  v_table       TEXT;
  v_listing_id  UUID;
  v_available   INTEGER;
  v_total       INTEGER;
  v_was_holding BOOLEAN;
  v_will_hold   BOOLEAN;
  v_holding     TEXT[] := ARRAY['APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED'];
  v_normalized  TEXT;
BEGIN
  -- Lock the application so two admins cannot both approve the same row and
  -- each consume a slot for it.
  SELECT * INTO v_app
    FROM public.applications
   WHERE id = p_application_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.';
  END IF;

  v_row := to_jsonb(v_app);

  -- Exactly one of the three target columns is set (check_application_target).
  -- `event_id` is optional on older databases, hence the JSONB read.
  IF (v_row ->> 'program_id') IS NOT NULL THEN
    v_table := 'programs';
    v_listing_id := (v_row ->> 'program_id')::UUID;
  ELSIF (v_row ->> 'event_id') IS NOT NULL THEN
    v_table := 'events';
    v_listing_id := (v_row ->> 'event_id')::UUID;
  ELSIF (v_row ->> 'opportunity_id') IS NOT NULL THEN
    v_table := 'opportunities';
    v_listing_id := (v_row ->> 'opportunity_id')::UUID;
  END IF;

  v_normalized := upper(regexp_replace(coalesce(v_app.status, ''), '[\s-]+', '_', 'g'));
  v_was_holding := v_normalized = ANY (v_holding);
  v_will_hold := upper(regexp_replace(coalesce(p_status, ''), '[\s-]+', '_', 'g')) = ANY (v_holding);

  IF v_listing_id IS NOT NULL AND v_will_hold AND NOT v_was_holding THEN
    -- Lock the listing before reading its count, so the check and the write
    -- cannot be interleaved with a second approval.
    EXECUTE format(
      'SELECT available_slots, total_slots FROM public.%I WHERE id = $1 FOR UPDATE',
      v_table
    ) INTO v_available, v_total USING v_listing_id;

    IF v_total IS NOT NULL AND v_total > 0 AND COALESCE(v_available, 0) <= 0 THEN
      RAISE EXCEPTION 'All slots for this listing are already filled.';
    END IF;

    EXECUTE format(
      'UPDATE public.%I
          SET available_slots = GREATEST(0, COALESCE(available_slots, 0) - 1),
              updated_at = now()
        WHERE id = $1',
      v_table
    ) USING v_listing_id;

  ELSIF v_listing_id IS NOT NULL AND v_was_holding AND NOT v_will_hold THEN
    -- Reversing an approval gives the slot back, never above the total.
    EXECUTE format(
      'UPDATE public.%I
          SET available_slots = LEAST(
                COALESCE(total_slots, COALESCE(available_slots, 0) + 1),
                COALESCE(available_slots, 0) + 1
              ),
              updated_at = now()
        WHERE id = $1',
      v_table
    ) USING v_listing_id;
  END IF;

  UPDATE public.applications
     SET status = p_status,
         reviewed_at = now()
   WHERE id = p_application_id
  RETURNING to_jsonb(applications.*) INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.hyt_accept_application(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hyt_accept_application(UUID, TEXT) TO authenticated;


-- ---------------------------------------------------------------------------
-- 3. Read state that survives a refresh
-- ---------------------------------------------------------------------------
-- Keyed by a stable string rather than a foreign key: the bell mixes derived
-- items (a published listing) with real rows (an announcement), and both need
-- to be markable. `notification_key` is e.g. 'announcement:<uuid>' or
-- 'listing:event:<uuid>'.

CREATE TABLE IF NOT EXISTS public.notification_reads (
  user_id          UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  notification_key TEXT NOT NULL,
  read_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, notification_key)
);

CREATE INDEX IF NOT EXISTS idx_notification_reads_user
  ON public.notification_reads(user_id);

ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;

-- A user may only see and change their own receipts. `auth.uid()` is the
-- signed-in identity; there is no service-role bypass here on purpose.
DROP POLICY IF EXISTS notification_reads_select_own ON public.notification_reads;
CREATE POLICY notification_reads_select_own
  ON public.notification_reads FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS notification_reads_insert_own ON public.notification_reads;
CREATE POLICY notification_reads_insert_own
  ON public.notification_reads FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS notification_reads_update_own ON public.notification_reads;
CREATE POLICY notification_reads_update_own
  ON public.notification_reads FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS notification_reads_delete_own ON public.notification_reads;
CREATE POLICY notification_reads_delete_own
  ON public.notification_reads FOR DELETE
  USING (auth.uid() = user_id);


-- ---------------------------------------------------------------------------
-- Verification - one result table, every line should read `t`
-- ---------------------------------------------------------------------------
WITH checks AS (
  SELECT 'hyt_mentor_profile() exists' AS check_name,
         (COUNT(*) = 1)::TEXT AS ok
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'hyt_mentor_profile'
  UNION ALL
  SELECT 'hyt_accept_application() exists',
         (COUNT(*) = 1)::TEXT
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'hyt_accept_application'
  UNION ALL
  SELECT 'notification_reads exists',
         (COUNT(*) = 1)::TEXT
    FROM information_schema.tables
   WHERE table_schema = 'public' AND table_name = 'notification_reads'
  UNION ALL
  SELECT 'notification_reads has RLS',
         (COUNT(*) = 1)::TEXT
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'notification_reads' AND c.relrowsecurity
  UNION ALL
  SELECT 'notification_reads has 4 own-row policies',
         (COUNT(*) = 4)::TEXT
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'notification_reads'
)
SELECT check_name, ok, CASE WHEN ok = 'true' THEN 'PASS' ELSE 'CHECK' END AS result
  FROM checks;
