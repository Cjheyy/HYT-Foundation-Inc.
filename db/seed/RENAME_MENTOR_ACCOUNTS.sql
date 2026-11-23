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
