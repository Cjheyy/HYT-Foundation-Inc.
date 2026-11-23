
-- ###########################################################################
-- ##  STEP 1 of 5 - migration: mentor profile, atomic capacity, notification reads
-- ###########################################################################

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

-- ###########################################################################
-- ##  STEP 2 of 5 - rename the three mentors to their real names and emails
-- ###########################################################################

-- ===========================================================================
-- RENAME MENTOR ACCOUNTS (NAMES + EMAILS)
-- ===========================================================================
--
-- WHY
--   The mentor accounts were created as placeholders ("Mentor One", "Mentor
--   Two", "Mentor Three") on "mentor1@...", "mentor2@...", "mentor3@...". In a
--   list of real students that says nothing about who is who, and the three
--   mentors end up being identified by a number nobody remembers.
--
--   This does two things in one run:
--
--     PART 1  gives the three placeholder accounts their real names
--             Mentor One   -> James Borja
--             Mentor Two   -> Jian Librero
--             Mentor Three -> Ma. Thea Tabao
--
--     PART 2  renames EVERY mentor login to an address built from the person's
--             own name:
--             James Borja    -> james.borja@hytfoundation.org
--             Jian Librero   -> jian.librero@hytfoundation.org
--             Ma. Thea Tabao -> thea.tabao@hytfoundation.org
--
--   The password does not change. Only the address you type at the sign-in
--   screen changes, so after running this, sign in with the new address.
--
-- WHAT GETS UPDATED
--   Three places hold the address, and all three must agree or sign-in fails
--   with "invalid credentials" while the profile screen still shows the person:
--
--     auth.users.email                          the credential Supabase checks
--     auth.identities.identity_data->>'email'   the email identity row
--     public.users.email                        the profile every screen reads
--
--   `auth.identities.email` is a GENERATED column in current Supabase, so it is
--   deliberately not written directly; updating identity_data is what feeds it.
--
-- SAFETY
--   Part 1 only matches a MENTOR whose address is one of the three placeholders
--   or whose name is literally "Mentor One/Two/Three", so it can never rename a
--   real mentor by accident.
--
--   Part 2 only touches rows with role MENTOR. A name that cannot become an
--   address (empty, symbols only) is skipped with a notice rather than given a
--   broken login. An address already in use gets a number appended
--   (`thea.tabao2@...`) instead of failing the whole run. Both parts are
--   idempotent: run it twice and the second run changes nothing.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- PART 1: the three placeholder mentors get their real names.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_slot RECORD;
  v_first TEXT;
  v_last  TEXT;
  v_hit   INT;
BEGIN
  FOR v_slot IN
    SELECT * FROM (VALUES
      (1, 'James Borja',    'mentor1@hytfoundation.org', 'mentor one'),
      (2, 'Jian Librero',   'mentor2@hytfoundation.org', 'mentor two'),
      (3, 'Ma. Thea Tabao', 'mentor3@hytfoundation.org', 'mentor three')
    ) AS t(slot, new_name, placeholder_email, placeholder_name)
  LOOP
    -- Last word is the surname, everything before it is the given name, so
    -- "Ma. Thea Tabao" keeps "Ma. Thea" intact instead of inventing a middle.
    v_last  := trim(regexp_replace(v_slot.new_name, '^.*\s+', ''));
    v_first := trim(regexp_replace(v_slot.new_name, '\s+\S+$', ''));

    UPDATE public.users
       SET full_name  = v_slot.new_name,
           first_name = v_first,
           last_name  = v_last,
           updated_at = now()
     WHERE upper(role) = 'MENTOR'
       AND (
         lower(email) = v_slot.placeholder_email
         OR lower(coalesce(full_name, '')) IN (v_slot.placeholder_name, 'mentor' || v_slot.slot::text)
       );

    GET DIAGNOSTICS v_hit = ROW_COUNT;
    IF v_hit = 0 THEN
      RAISE NOTICE 'part 1: no placeholder account found for slot % (%)', v_slot.slot, v_slot.new_name;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- PART 2: every mentor address is rebuilt from their name.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE IF NOT EXISTS _mentor_account_map (
  mentor_id UUID,
  full_name TEXT,
  old_email TEXT,
  new_email TEXT,
  outcome   TEXT
);

DELETE FROM _mentor_account_map;

DO $$
DECLARE
  v_mentor RECORD;
  v_first  TEXT;
  v_last   TEXT;
  v_tokens TEXT[];
  v_tok    TEXT;
  v_given  TEXT;
  v_base   TEXT;
  v_new    TEXT;
  v_try    INT;
  v_taken  BOOLEAN;
BEGIN
  FOR v_mentor IN
    SELECT id, full_name, email
      FROM public.users
     WHERE upper(role) = 'MENTOR'
     ORDER BY full_name NULLS LAST
  LOOP
    IF v_mentor.full_name IS NULL OR trim(v_mentor.full_name) = '' THEN
      INSERT INTO _mentor_account_map VALUES (v_mentor.id, v_mentor.full_name, v_mentor.email, v_mentor.email, 'skipped: no name');
      CONTINUE;
    END IF;

    -- "Dela Cruz, Juan P." is the stored order; a plain "Juan Dela Cruz" is
    -- handled too, because not every profile was filled in the same way.
    IF position(',' IN v_mentor.full_name) > 0 THEN
      v_last  := trim(split_part(v_mentor.full_name, ',', 1));
      v_first := trim(split_part(v_mentor.full_name, ',', 2));
    ELSE
      v_last  := trim(regexp_replace(v_mentor.full_name, '^.*\s+', ''));
      v_first := trim(regexp_replace(v_mentor.full_name, '\s+\S+$', ''));
    END IF;

    -- First given name that is not a title. "Ma. Thea" must yield "thea",
    -- not "ma", or the address reads like a company instead of a person.
    v_given := NULL;
    v_tokens := regexp_split_to_array(lower(v_first), '[^a-z.]+');
    FOREACH v_tok IN ARRAY v_tokens LOOP
      IF v_tok = '' THEN
        CONTINUE;
      END IF;
      IF v_tok ~ '^(ma|mr|ms|mrs|dr|jr|sr|atty|engr|prof)\.?$' THEN
        CONTINUE;
      END IF;
      v_given := regexp_replace(v_tok, '[^a-z]', '', 'g');
      EXIT;
    END LOOP;

    v_given := COALESCE(v_given, '');
    v_base  := v_given || '.' || regexp_replace(lower(v_last), '[^a-z]', '', 'g');

    IF v_base = '.' OR v_base = '' OR v_base = 'mentor.' THEN
      INSERT INTO _mentor_account_map VALUES (v_mentor.id, v_mentor.full_name, v_mentor.email, v_mentor.email, 'skipped: name has no letters');
      CONTINUE;
    END IF;

    v_new := v_base || '@hytfoundation.org';
    v_try := 1;

    -- One address, one account.
    LOOP
      SELECT EXISTS (
        SELECT 1 FROM public.users
         WHERE lower(email) = v_new AND id <> v_mentor.id
      ) OR EXISTS (
        SELECT 1 FROM auth.users
         WHERE lower(email) = v_new AND id <> v_mentor.id
      ) INTO v_taken;

      EXIT WHEN NOT v_taken;

      v_try := v_try + 1;
      v_new := v_base || v_try::text || '@hytfoundation.org';
    END LOOP;

    IF lower(v_mentor.email) = v_new THEN
      INSERT INTO _mentor_account_map VALUES (v_mentor.id, v_mentor.full_name, v_mentor.email, v_new, 'already correct');
      CONTINUE;
    END IF;

    BEGIN
      UPDATE auth.users
         SET email = v_new,
             email_change = '',
             updated_at = now()
       WHERE id = v_mentor.id;
    EXCEPTION WHEN unique_violation THEN
      INSERT INTO _mentor_account_map VALUES (v_mentor.id, v_mentor.full_name, v_mentor.email, v_new, 'skipped: address already taken in auth');
      CONTINUE;
    WHEN undefined_column THEN
      -- Older or newer auth schema: retry with only the column that matters.
      UPDATE auth.users SET email = v_new WHERE id = v_mentor.id;
    END;

    UPDATE public.users
       SET email = v_new,
           updated_at = now()
     WHERE id = v_mentor.id;

    BEGIN
      UPDATE auth.identities
         SET identity_data = jsonb_set(COALESCE(identity_data, '{}'::jsonb), '{email}', to_jsonb(v_new)),
             updated_at = now()
       WHERE user_id = v_mentor.id
         AND provider = 'email';
    EXCEPTION WHEN undefined_column THEN
      NULL;
    END;

    INSERT INTO _mentor_account_map VALUES (v_mentor.id, v_mentor.full_name, v_mentor.email, v_new, 'renamed');
  END LOOP;
END $$;

-- One grid, because the editor only shows the last one. Read this before you
-- try to sign in: `new_email` is the login now, with the same password.
SELECT
  full_name,
  old_email,
  new_email,
  outcome
FROM _mentor_account_map
ORDER BY outcome, full_name;

-- ###########################################################################
-- ##  STEP 3 of 5 - set every mentor password
-- ###########################################################################

-- ===========================================================================
-- SET A KNOWN PASSWORD ON EVERY MENTOR ACCOUNT
-- ===========================================================================
--
-- WHY
--   Supabase stores passwords as bcrypt hashes, and a hash cannot be turned
--   back into the password. If nobody wrote the mentor passwords down, the
--   accounts are effectively locked: the address was just renamed, and the
--   password is unknowable.
--
--   This sets all three mentors to ONE known password so you can hand out a
--   complete credential sheet:
--
--     james.borja@hytfoundation.org    HytMentor2026!
--     jian.librero@hytfoundation.org   HytMentor2026!
--     thea.tabao@hytfoundation.org     HytMentor2026!
--
--   Change it after the first sign-in (the app has a Change Password screen).
--
-- WHY SQL AND NOT THE DASHBOARD
--   Authentication > Users > Reset password works too, one account at a time.
--   This does all of them in one paste and also repairs `email_confirmed_at`,
--   which a dashboard-created account can leave NULL. A NULL confirmation is
--   the reason a brand-new account sometimes refuses to sign in with the
--   correct password.
--
-- SAFETY
--   Only rows with role MENTOR are touched. Nothing is deleted, and no name,
--   address or attendance record is modified. The bcrypt work factor is the
--   same one Supabase uses ('bf'), so the hash is indistinguishable from one
--   the dashboard would write.
-- ===========================================================================

DO $$
DECLARE
  v_mentor       RECORD;
  v_crypt_schema TEXT;
  v_new_password TEXT := 'HytMentor2026!';
BEGIN
  -- pgcrypto lives in `extensions` on Supabase and in `public` on a plain
  -- Postgres, so the schema is looked up instead of assumed.
  SELECT n.nspname
    INTO v_crypt_schema
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.proname = 'crypt'
     AND p.pronargs = 2
   ORDER BY (n.nspname = 'extensions') DESC
   LIMIT 1;

  IF v_crypt_schema IS NULL THEN
    RAISE EXCEPTION 'pgcrypto is not installed. Enable it under Database > Extensions, then run this again.';
  END IF;

  FOR v_mentor IN
    SELECT id, email, full_name
      FROM public.users
     WHERE upper(role) = 'MENTOR'
     ORDER BY full_name NULLS LAST
  LOOP
    EXECUTE format(
      'UPDATE auth.users
          SET encrypted_password = %I.crypt($1, %I.gen_salt(%L, 10)),
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
        WHERE id = $2',
      v_crypt_schema, v_crypt_schema, 'bf'
    ) USING v_new_password, v_mentor.id;

    RAISE NOTICE 'password set for % (%)', v_mentor.full_name, v_mentor.email;
  END LOOP;
END $$;

-- One grid. This is the credential sheet: what to type, and where.
SELECT
  full_name,
  email        AS login_email,
  'HytMentor2026!' AS login_password,
  'MENTOR'     AS role
FROM public.users
WHERE upper(role) = 'MENTOR'
ORDER BY full_name;

-- ###########################################################################
-- ##  STEP 4 of 5 - seed student progress at 100 / 50 / 20 percent
-- ###########################################################################

-- ===========================================================================
-- SEED STUDENT PROGRESS DEMO
-- ===========================================================================
--
-- WHY
--   The mentor dashboard has three tiles that are only interesting with real
--   numbers under them: Ongoing, Completed and Behind schedule. A freshly
--   created student renders 0.00 h against a 486 h target, so every tile reads
--   the same and nothing can be demonstrated.
--
--   This script gives three named students a believable history: approved
--   attendance days with a clock-in, a clock-out, a site and a distance, plus
--   one daily report per day with the three filing slots filled. Each student
--   is then pinned to a percentage of their own required hours:
--
--     sijeymabbayad.dreamacademy@gmail.com        100%  -> Completed
--     valencia.charleskirby.aviless@gmail.com      50%  -> Ongoing
--     nambio.johsua.agustin@gmail.com              20%  -> Behind schedule
--
-- HOW THE PERCENTAGE IS HIT
--   The target is `required_hours * percentage`, rounded to 2 dp. Whatever the
--   student has already earned from real approved days is subtracted, and the
--   remainder is filled with 8-hour days walking backwards from yesterday,
--   skipping weekends and any date that already has a row. The final day takes
--   the leftover hours, so the total lands on the target exactly rather than
--   near it.
--
--   `users.rendered_hours` is then written to that same total, so the mentor
--   dashboard, the student's progress bar and the attendance rows agree.
--
-- PHOTOS
--   A photo path is a per-user storage path, and the bucket's policy only lets
--   a user sign files inside their own folder. Seeding a made-up path would
--   therefore render "Unavailable" for the student. So each student's demo rows
--   reuse the most recent photo that student already has (if any). A student
--   with no real clock-in yet gets no photo, and the row honestly says
--   "No photo" until they clock in once for real.
--
-- SAFETY
--   Only rows flagged `is_demo = true` are ever deleted, and only for these
--   three addresses. Real attendance and real reports are never touched. The
--   script is idempotent: run it twice and the second run rebuilds the same
--   demo rows instead of doubling them.
--
--   `application_status` is set to APPROVED, because a student whose
--   application is still pending cannot clock in at all and would show as
--   "Pending" to their mentor forever.
-- ===========================================================================

DO $$
DECLARE
  v_student   RECORD;
  v_id        UUID;
  v_required  NUMERIC;
  v_target    NUMERIC;
  v_existing  NUMERIC;
  v_remaining NUMERIC;
  v_generated NUMERIC;
  v_hours     NUMERIC;
  v_date      DATE;
  v_day       INT;
  v_site      TEXT;
  v_lat       NUMERIC;
  v_lng       NUMERIC;
  v_photo_in  TEXT;
  v_photo_out TEXT;
  v_report    TEXT;
  v_status    TEXT;
  v_entries   JSONB;
  v_mentor    UUID;
  v_posting   UUID;
BEGIN
  FOR v_student IN
    SELECT * FROM (VALUES
      ('sijeymabbayad.dreamacademy@gmail.com',      1.00),
      ('valencia.charleskirby.aviless@gmail.com',   0.50),
      ('nambio.johsua.agustin@gmail.com',           0.20)
    ) AS t(email, pct)
  LOOP
    v_id := NULL;
    SELECT id, COALESCE(required_hours, 0)
      INTO v_id, v_required
      FROM public.users
     WHERE lower(email) = lower(v_student.email)
     LIMIT 1;

    IF v_id IS NULL THEN
      RAISE NOTICE 'skipped %: no such account', v_student.email;
      CONTINUE;
    END IF;

    -- A student with no target has nothing to be a percentage of.
    IF v_required IS NULL OR v_required <= 0 THEN
      v_required := 486;
      UPDATE public.users SET required_hours = v_required WHERE id = v_id;
    END IF;

    v_target := round(v_required * v_student.pct, 2);

    -- Rebuild from scratch: demo rows only.
    DELETE FROM public.attendance_logs WHERE user_id = v_id AND is_demo;
    DELETE FROM public.daily_reports  WHERE user_id = v_id AND is_demo;

    -- Hours the student already earned outside the demo.
    SELECT COALESCE(SUM(rendered_hours), 0)
      INTO v_existing
      FROM public.attendance_logs
     WHERE user_id = v_id
       AND upper(status) = 'APPROVED'
       AND NOT is_demo;

    v_remaining := GREATEST(0, v_target - v_existing);
    v_generated := 0;

    -- Reuse a photo this student already owns, so the thumbnails resolve.
    SELECT photo_in_path INTO v_photo_in
      FROM public.attendance_logs
     WHERE user_id = v_id AND photo_in_path IS NOT NULL
     ORDER BY date DESC LIMIT 1;
    SELECT photo_out_path INTO v_photo_out
      FROM public.attendance_logs
     WHERE user_id = v_id AND photo_out_path IS NOT NULL
     ORDER BY date DESC LIMIT 1;

    v_date := ((now() AT TIME ZONE 'Asia/Manila')::date - 1);
    v_day := 0;

    WHILE v_remaining > 0.004 AND v_day < 400 LOOP
      -- Weekends are not rendered days.
      IF EXTRACT(ISODOW FROM v_date) IN (6, 7) THEN
        v_date := v_date - 1;
        CONTINUE;
      END IF;

      -- Never fight an existing row for the same day.
      IF EXISTS (SELECT 1 FROM public.attendance_logs WHERE user_id = v_id AND date = v_date) THEN
        v_date := v_date - 1;
        CONTINUE;
      END IF;

      v_hours := LEAST(8, v_remaining);

      -- Alternate the two offices so the Location column is not one value.
      IF v_day % 2 = 0 THEN
        v_site := 'HYT Building';
        v_lat  := 14.642625282062204;
        v_lng  := 121.02453106633574;
      ELSE
        v_site := 'Atlanta San Juan Building';
        v_lat  := 14.604736146553744;
        v_lng  := 121.05314663304407;
      END IF;

      INSERT INTO public.attendance_logs (
        user_id, date, time_in, time_out, rendered_hours, duration_seconds,
        status, location_name, latitude, longitude, accuracy_meters, location_source,
        photo_in_path, photo_out_path, is_demo, created_at, updated_at
      ) VALUES (
        v_id,
        v_date,
        ((v_date + TIME '09:00') AT TIME ZONE 'Asia/Manila'),
        ((v_date + TIME '09:00') AT TIME ZONE 'Asia/Manila') + (v_hours * INTERVAL '1 hour'),
        v_hours,
        round(v_hours * 3600)::INT,
        'APPROVED',
        v_site,
        v_lat,
        v_lng,
        9,
        'seed',
        v_photo_in,
        v_photo_out,
        TRUE,
        now(),
        now()
      );

      -- One report for the day, with all three filing slots filled. The last
      -- two days stay pending so the mentor has something to review.
      v_report := CASE v_day % 4
        WHEN 0 THEN 'Prepared and filed the day''s document set, then checked the tracker for missing entries.'
        WHEN 1 THEN 'Processed incoming records and updated the shared log; coordinated with the unit lead on priorities.'
        WHEN 2 THEN 'Drafted the week''s summary and reconciled it against the attendance sheet.'
        ELSE 'Assisted the team with back-office tasks and reviewed pending items before end of shift.'
      END;

      v_entries := jsonb_build_object(
        '11:00', jsonb_build_object(
          'accomplished', v_report,
          'inProgress', 'Working through the assigned queue.',
          'pending', 'Awaiting a reply from the unit lead.'
        ),
        '15:00', jsonb_build_object(
          'accomplished', 'Continued the morning''s task and closed two open items.',
          'inProgress', 'Halfway through the remaining list.',
          'pending', 'One item blocked on missing details.'
        ),
        '17:00', jsonb_build_object(
          'accomplished', v_report,
          'inProgress', 'Nothing carried over.',
          'pending', 'None for today.'
        )
      );

      -- The last two days stay pending so the mentor has something to review -
      -- EXCEPT for a fully completed account. A 100% OJT with two reports the
      -- mentor never signed off is a contradiction: the dashboard says
      -- "Completed" while the review queue says otherwise. So a 100% student
      -- gets every report approved.
      v_status := CASE
        WHEN v_student.pct >= 1 THEN 'APPROVED'
        WHEN v_day < 2 THEN 'PENDING'
        ELSE 'APPROVED'
      END;

      -- A `WHERE NOT EXISTS` rather than `ON CONFLICT`: it depends only on the
      -- day being unique, not on the name of the constraint that enforces it.
      INSERT INTO public.daily_reports (
        user_id, report_date, accomplishments, status, slot_entries,
        is_demo, created_at, updated_at
      )
      SELECT v_id, v_date, v_report, v_status, v_entries, TRUE, now(), now()
       WHERE NOT EXISTS (
         SELECT 1 FROM public.daily_reports
          WHERE user_id = v_id AND report_date = v_date
       );

      v_generated := v_generated + v_hours;
      v_remaining := v_remaining - v_hours;
      v_day := v_day + 1;
      v_date := v_date - 1;
    END LOOP;

    -- The account has to be approved or it cannot clock in and its stage reads
    -- "Pending" to the mentor no matter how many hours are behind it.
    UPDATE public.users
       SET application_status = 'APPROVED',
           is_active = TRUE,
           rendered_hours = round(v_existing + v_generated, 2),
           updated_at = now()
     WHERE id = v_id;

    -- Without a mentor the student is invisible on every mentor screen.
    SELECT mentor_id INTO v_mentor FROM public.users WHERE id = v_id;
    IF v_mentor IS NULL THEN
      SELECT id INTO v_mentor FROM public.users
       WHERE upper(role) = 'MENTOR' ORDER BY created_at LIMIT 1;
      IF v_mentor IS NOT NULL THEN
        UPDATE public.users SET mentor_id = v_mentor WHERE id = v_id;
      END IF;
    END IF;

    -- An approved application to a real OJT posting.
    --
    -- The clock-in gate (`hasApprovedPlacement`) and the dashboard's posting
    -- card both read this row, so an account with hours but no placement looks
    -- complete on paper and unplaced in the portal. Only inserted when the
    -- student has no OJT application at all, and skipped entirely when the
    -- database has no published posting to point at - a fabricated posting
    -- would be worse than no posting.
    IF NOT EXISTS (
      SELECT 1 FROM public.applications a
       WHERE a.user_id = v_id AND a.opportunity_id IS NOT NULL
    ) THEN
      v_posting := NULL;
      SELECT id INTO v_posting
        FROM public.opportunities
       WHERE upper(status) = 'PUBLISHED'
       ORDER BY created_at
       LIMIT 1;

      IF v_posting IS NOT NULL THEN
        INSERT INTO public.applications (
          user_id, opportunity_id, type, status, applied_at, reviewed_at
        ) VALUES (
          v_id, v_posting, 'opportunity', 'Approved', now(), now()
        );
      END IF;
    END IF;

    RAISE NOTICE '% -> % h of % h (% %), % demo days',
      v_student.email, v_existing + v_generated, v_required,
      round(v_student.pct * 100), '%', v_day;
  END LOOP;
END $$;

-- ###########################################################################
-- ##  STEP 5 of 5 - set the password for sijeymabbayad only
-- ###########################################################################

-- ===========================================================================
-- SET THE PASSWORD FOR ONE STUDENT
-- ===========================================================================
--
-- WHY
--   Passwords are stored as bcrypt hashes, so they can never be read back. If
--   a password is lost, the only repair is to write a new one. This does that.
--
-- WHO IT TOUCHES
--   Only the emails listed in the VALUES block below. Right now that is one
--   account. Uncomment a line to add another; leave it commented and that
--   account is not touched at all.
--
-- WHAT IT ALSO CLEARS
--   A login can be blocked by three other gates besides the password, and all
--   three look identical from the outside ("it just won't let me in"):
--
--     - email never confirmed   -> "This account has not confirmed its email"
--     - account switched off    -> "Your account has been deactivated"
--     - application rejected    -> "Your application was not approved"
--
--   So the account also gets a confirmed email and is switched back on. The
--   application status is only rewritten when it is REJECTED or empty, so an
--   account that is legitimately pending stays pending.
--
-- SAFETY
--   Matches by email, so it touches at most the rows listed below. Nothing is
--   deleted. Safe to run twice: the second run just re-writes the same hash.
-- ===========================================================================

CREATE TEMP TABLE IF NOT EXISTS _student_pw_result (
  email             TEXT,
  full_name         TEXT,
  role              TEXT,
  login_password    TEXT,
  password_verifies BOOLEAN,
  was_confirmed     TEXT,
  was_active        TEXT,
  was_status        TEXT
);

DELETE FROM _student_pw_result;

DO $$
DECLARE
  -- ---------------------------------------------------------------------
  -- EDIT THIS ONE LINE to change the password.
  -- ---------------------------------------------------------------------
  v_password TEXT := 'HytStudent2026!';

  v_crypt_schema TEXT;
  v_student      RECORD;
  v_id           UUID;
  v_confirmed    TIMESTAMPTZ;
  v_active       BOOLEAN;
  v_status       TEXT;
  v_full         TEXT;
  v_role         TEXT;
  v_has_profile  BOOLEAN;
  v_verifies     BOOLEAN;
BEGIN
  -- pgcrypto lives in `extensions` on Supabase but in `public` on a plain
  -- Postgres install, so the schema is looked up rather than assumed.
  SELECT n.nspname
    INTO v_crypt_schema
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.proname = 'crypt'
     AND p.pronargs = 2
   ORDER BY (n.nspname = 'extensions') DESC
   LIMIT 1;

  IF v_crypt_schema IS NULL THEN
    RAISE EXCEPTION 'pgcrypto is not installed. Enable it under Database > Extensions, then run again.';
  END IF;

  FOR v_student IN
    -- -------------------------------------------------------------------
    -- THE ACCOUNTS TO CHANGE. One per line. Comment a line out to skip it.
    -- -------------------------------------------------------------------
    SELECT * FROM (VALUES
      ('sijeymabbayad.dreamacademy@gmail.com')
      -- , ('valencia.charleskirby.aviless@gmail.com')
      -- , ('nambio.johsua.agustin@gmail.com')
    ) AS t(email)
  LOOP
    v_id := NULL;
    v_has_profile := FALSE;
    v_confirmed := NULL;
    v_active := NULL;
    v_status := NULL;
    v_full := NULL;
    v_role := NULL;
    v_verifies := FALSE;

    SELECT id, email_confirmed_at
      INTO v_id, v_confirmed
      FROM auth.users
     WHERE lower(email) = lower(v_student.email)
     LIMIT 1;

    IF v_id IS NULL THEN
      INSERT INTO _student_pw_result VALUES
        (v_student.email, '(no auth user)', NULL, v_password, FALSE, 'no auth user', NULL, NULL);
      CONTINUE;
    END IF;

    SELECT full_name, role, is_active, application_status
      INTO v_full, v_role, v_active, v_status
      FROM public.users
     WHERE id = v_id;
    v_has_profile := FOUND;

    -- New password, cost 10 to match what Supabase writes, plus a confirmed
    -- address so the "confirm your email" gate cannot bite later.
    EXECUTE format(
      'UPDATE auth.users
          SET encrypted_password = %I.crypt($1, %I.gen_salt(%L, 10)),
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
        WHERE id = $2',
      v_crypt_schema, v_crypt_schema, 'bf'
    ) USING v_password, v_id;

    IF v_has_profile THEN
      UPDATE public.users
         SET is_active = TRUE,
             application_status = CASE
               WHEN upper(COALESCE(application_status, '')) IN ('REJECTED', 'DECLINED', 'DENIED') THEN 'APPROVED'
               WHEN COALESCE(trim(application_status), '') = '' THEN 'APPROVED'
               ELSE application_status
             END,
             updated_at = now()
       WHERE id = v_id;
    END IF;

    -- Prove the stored hash accepts the password instead of assuming it does.
    EXECUTE format(
      'SELECT %I.crypt($1, encrypted_password) = encrypted_password FROM auth.users WHERE id = $2',
      v_crypt_schema
    ) INTO v_verifies USING v_password, v_id;

    INSERT INTO _student_pw_result VALUES (
      v_student.email,
      v_full,
      v_role,
      v_password,
      v_verifies,
      CASE WHEN v_confirmed IS NULL THEN 'not confirmed' ELSE to_char(v_confirmed, 'YYYY-MM-DD') END,
      CASE WHEN NOT v_has_profile THEN 'no profile' WHEN v_active THEN 'active' ELSE 'DEACTIVATED' END,
      COALESCE(v_status, '(none)')
    );
  END LOOP;
END $$;

-- The grid you copy into a note. `password_verifies` must read `t` on every
-- row; an `f` means the hash did not take and the password will not work.
SELECT
  full_name,
  role,
  email,
  login_password,
  password_verifies
FROM _student_pw_result
ORDER BY email;

-- ###########################################################################
-- ##  STEP 6 of 6 - set the passwords the credential sheet still assumed
-- ###########################################################################

-- ===========================================================================
-- SET THE PASSWORDS THE CREDENTIAL SHEET STILL ASSUMES
-- ===========================================================================
--
-- WHY
--   SET_STUDENT_PASSWORDS.sql only sets `sijeymabbayad` (the other two rows are
--   commented out), and nothing in this project has ever set an administrator
--   password. Those accounts therefore have no known password: the credential
--   sheet would list them and they would not work.
--
--   This fills exactly those three gaps so every row on the sheet is true:
--
--     valencia.charleskirby.aviless@gmail.com   HytStudent2026!
--     nambio.johsua.agustin@gmail.com           HytStudent2026!
--     admin@hyt-foundation.org                  HytAdmin2026!
--
-- WHO IT TOUCHES
--   Only the three addresses in the list below. Nothing else is read or
--   written. The administrator address is named explicitly rather than matched
--   by role, because resetting EVERY admin would lock out a real administrator
--   who already knows their own password.
--
-- SAFETY
--   Nothing is deleted. Idempotent: a second run writes the same hash again.
--   The email is confirmed and the account switched on, because those are the
--   two other gates that make a correct password look wrong.
-- ===========================================================================

CREATE TEMP TABLE IF NOT EXISTS _remaining_pw_result (
  email             TEXT,
  full_name         TEXT,
  role              TEXT,
  login_password    TEXT,
  password_verifies BOOLEAN,
  was_confirmed     TEXT,
  was_active        TEXT,
  outcome           TEXT
);

DELETE FROM _remaining_pw_result;

DO $$
DECLARE
  v_crypt_schema TEXT;
  v_target       RECORD;
  v_id           UUID;
  v_confirmed    TIMESTAMPTZ;
  v_active       BOOLEAN;
  v_full         TEXT;
  v_role         TEXT;
  v_has_profile  BOOLEAN;
  v_verifies     BOOLEAN;
BEGIN
  -- pgcrypto lives in `extensions` on Supabase, `public` on a plain Postgres.
  SELECT n.nspname
    INTO v_crypt_schema
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.proname = 'crypt'
     AND p.pronargs = 2
   ORDER BY (n.nspname = 'extensions') DESC
   LIMIT 1;

  IF v_crypt_schema IS NULL THEN
    RAISE EXCEPTION 'pgcrypto is not installed. Enable it under Database > Extensions, then run again.';
  END IF;

  FOR v_target IN
    -- -------------------------------------------------------------------
    -- The three accounts whose password was still unknown.
    -- -------------------------------------------------------------------
    SELECT * FROM (VALUES
      ('valencia.charleskirby.aviless@gmail.com', 'HytStudent2026!'),
      ('nambio.johsua.agustin@gmail.com',         'HytStudent2026!'),
      ('admin@hyt-foundation.org',                'HytAdmin2026!')
    ) AS t(email, new_password)
  LOOP
    v_id := NULL;
    v_has_profile := FALSE;
    v_confirmed := NULL;
    v_active := NULL;
    v_full := NULL;
    v_role := NULL;
    v_verifies := FALSE;

    SELECT id, email_confirmed_at
      INTO v_id, v_confirmed
      FROM auth.users
     WHERE lower(email) = lower(v_target.email)
     LIMIT 1;

    IF v_id IS NULL THEN
      INSERT INTO _remaining_pw_result VALUES
        (v_target.email, '(no auth user)', NULL, v_target.new_password, FALSE,
         'no auth user', NULL, 'SKIPPED: this account does not exist in auth.users');
      CONTINUE;
    END IF;

    SELECT full_name, role, is_active
      INTO v_full, v_role, v_active
      FROM public.users
     WHERE id = v_id;
    v_has_profile := FOUND;

    EXECUTE format(
      'UPDATE auth.users
          SET encrypted_password = %I.crypt($1, %I.gen_salt(%L, 10)),
              email_confirmed_at = COALESCE(email_confirmed_at, now()),
              updated_at = now()
        WHERE id = $2',
      v_crypt_schema, v_crypt_schema, 'bf'
    ) USING v_target.new_password, v_id;

    IF v_has_profile THEN
      UPDATE public.users
         SET is_active = TRUE,
             application_status = CASE
               WHEN upper(COALESCE(application_status, '')) IN ('REJECTED', 'DECLINED', 'DENIED') THEN 'APPROVED'
               WHEN COALESCE(trim(application_status), '') = '' THEN 'APPROVED'
               ELSE application_status
             END,
             updated_at = now()
       WHERE id = v_id;
    END IF;

    EXECUTE format(
      'SELECT %I.crypt($1, encrypted_password) = encrypted_password FROM auth.users WHERE id = $2',
      v_crypt_schema
    ) INTO v_verifies USING v_target.new_password, v_id;

    INSERT INTO _remaining_pw_result VALUES (
      v_target.email,
      v_full,
      v_role,
      v_target.new_password,
      v_verifies,
      CASE WHEN v_confirmed IS NULL THEN 'not confirmed' ELSE to_char(v_confirmed, 'YYYY-MM-DD') END,
      CASE WHEN NOT v_has_profile THEN 'no profile' WHEN v_active THEN 'active' ELSE 'DEACTIVATED' END,
      CASE WHEN v_verifies THEN 'password set' ELSE 'FAILED: the hash did not take' END
    );
  END LOOP;
END $$;

SELECT
  role,
  full_name,
  email,
  login_password,
  password_verifies,
  outcome
FROM _remaining_pw_result
ORDER BY role, email;

-- Every administrator that actually exists, in case the address above is not
-- the one this database uses. The password for the address in the list is
-- HytAdmin2026!; for any OTHER admin shown here it is whatever it already was,
-- because this script deliberately does not reset administrators by role.
SELECT
  full_name,
  email,
  CASE WHEN lower(email) = 'admin@hyt-foundation.org'
       THEN 'HytAdmin2026! (set by this script)'
       ELSE 'unchanged - not touched by this script' END AS password_status
FROM public.users
WHERE upper(role) = 'ADMIN'
ORDER BY email;

-- ###########################################################################
-- ##  STEP 7 of 7 - REPAIR: mentor assignment on postings + event capacity 20
-- ###########################################################################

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
