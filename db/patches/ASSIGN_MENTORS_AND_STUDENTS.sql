-- ============================================================================
-- ASSIGN MENTORS TO OJT POSTINGS, AND OJT STUDENTS TO THEIR MENTOR
-- ============================================================================
--
-- Run db/migrations/MENTOR_EXPERTISE_AND_CAPACITY.sql first, and set each
-- mentor's Department in Admin -> Mentors before running this. The matching
-- below is by department, because that is the only information in the database
-- that says who is the right person for a posting.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS DELIBERATELY DOES NOT DO
-- ---------------------------------------------------------------------------
-- It never invents a mentor's department, and it never assigns a posting to a
-- mentor whose department does not match it. A script that filled the gaps with
-- "the first mentor" would produce a system that looks complete and is wrong -
-- students under a mentor who does not handle their area - and nobody would
-- notice until a review was missed.
--
-- So anything that cannot be matched is left NULL and listed at the bottom for
-- the administrator to set by hand. Two clicks in Admin -> OJT Postings, and
-- the posting is correct rather than plausible.
--
-- It also never touches a relationship that already exists. Re-running this
-- file is safe and will only fill blanks.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- STEP -1 - Refuse to run on a database that is missing the columns
-- ---------------------------------------------------------------------------
-- Without this, a database that has not had MENTOR_EXPERTISE_AND_CAPACITY.sql
-- applied fails at the preview below with
--
--     ERROR: 42703: column "department" does not exist
--
-- which points at a line that looks perfectly fine and says nothing about the
-- actual cause. This block turns that into one sentence that names the file to
-- run first.
--
-- It is a guard, not a migration: it creates nothing. If it raises, run
-- db/migrations/MENTOR_EXPERTISE_AND_CAPACITY.sql and paste this file again.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'users'
       AND column_name  = 'department'
  ) THEN
    RAISE EXCEPTION
      'public.users.department does not exist. Run db/migrations/MENTOR_EXPERTISE_AND_CAPACITY.sql first, then run this file again.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'users'
       AND column_name  = 'specialization'
  ) THEN
    RAISE EXCEPTION
      'public.users.specialization does not exist. Run db/migrations/MENTOR_EXPERTISE_AND_CAPACITY.sql first, then run this file again.';
  END IF;
END $$;


-- ---------------------------------------------------------------------------
-- STEP 0 - Optional: check the departments before running the rest
-- ---------------------------------------------------------------------------
-- The SQL Editor only shows the LAST statement's result, so this preview is
-- replaced by the grid at the bottom when you run the whole file. It is here
-- so you can select just this one statement and look first. If every row has a
-- NULL department, the matching below has nothing to match on: set the
-- departments in Admin -> Mentors (the Profile button), then run the file.
SELECT full_name,
       email,
       department,
       specialization,
       mentor_program
  FROM public.users
 WHERE UPPER(role) = 'MENTOR'
 ORDER BY full_name;


-- ---------------------------------------------------------------------------
-- STEP 1 - OJT Postings get the mentor whose department matches
-- ---------------------------------------------------------------------------
-- The keyword list is the bridge between a posting's wording and a department
-- name. It is explicit rather than fuzzy on purpose: 'Digital Media Intern'
-- must not match 'IT Department' just because both contain an 'i'.
--
-- Left side: text to look for in the posting's title or position.
-- Right side: the mentor department it belongs to. Edit the right-hand column
-- to match the department names you actually use, then run.
WITH keyword_map(posting_keyword, department) AS (
  VALUES
    ('administrative',  'Administration'),
    ('admin assistant', 'Administration'),
    ('office',          'Administration'),
    ('digital media',   'Digital Media'),
    ('social media',    'Digital Media'),
    ('content',         'Digital Media'),
    ('graphic',         'Graphic Design'),
    ('design',          'Graphic Design'),
    ('community',       'Community Development'),
    ('outreach',        'Community Development'),
    ('training',        'Education / Training'),
    ('trainer',         'Education / Training'),
    ('education',       'Education / Training'),
    ('human resource',  'Human Resources'),
    ('recruit',         'Human Resources'),
    ('finance',         'Finance'),
    ('accounting',      'Finance'),
    ('market',          'Marketing'),
    ('research',        'Research'),
    ('operation',       'Operations'),
    ('developer',       'IT Department'),
    ('software',        'IT Department'),
    ('web',             'IT Department'),
    ('system',          'IT Department')
),
-- One mentor per department. If two mentors share a department the earliest
-- created account wins, so the result is deterministic rather than random.
mentor_by_department AS (
  SELECT DISTINCT ON (LOWER(TRIM(department)))
         LOWER(TRIM(department)) AS department_key,
         id AS mentor_id,
         full_name
    FROM public.users
   WHERE UPPER(role) = 'MENTOR'
     AND department IS NOT NULL
     AND TRIM(department) <> ''
     AND is_active IS NOT FALSE
   ORDER BY LOWER(TRIM(department)), created_at ASC
),
-- The best (longest) keyword that matches each unassigned posting.
posting_match AS (
  SELECT DISTINCT ON (o.id)
         o.id AS opportunity_id,
         m.mentor_id,
         k.posting_keyword
    FROM public.opportunities o
    JOIN keyword_map k
      ON LOWER(COALESCE(o.title, '') || ' ' || COALESCE(o.position, '')) LIKE '%' || k.posting_keyword || '%'
    JOIN mentor_by_department m
      ON m.department_key = LOWER(TRIM(k.department))
   WHERE o.mentor_id IS NULL
   ORDER BY o.id, LENGTH(k.posting_keyword) DESC
)
UPDATE public.opportunities o
   SET mentor_id = p.mentor_id,
       updated_at = NOW()
  FROM posting_match p
 WHERE o.id = p.opportunity_id;


-- ---------------------------------------------------------------------------
-- STEP 1b - Trainee Postings get the same treatment
-- ---------------------------------------------------------------------------
-- Same keyword map, same one-mentor-per-department rule, applied to
-- `programs`. Without this the Trainee side stays at zero mentors and every
-- Trainee placed on a posting inherits NULL - which is exactly how the roster
-- read before this file existed.
WITH keyword_map(posting_keyword, department) AS (
  VALUES
    ('administrative',  'Administration'),
    ('admin assistant', 'Administration'),
    ('office',          'Administration'),
    ('digital media',   'Digital Media'),
    ('social media',    'Digital Media'),
    ('content',         'Digital Media'),
    ('graphic',         'Graphic Design'),
    ('design',          'Graphic Design'),
    ('community',       'Community Development'),
    ('outreach',        'Community Development'),
    ('training',        'Education / Training'),
    ('trainer',         'Education / Training'),
    ('education',       'Education / Training'),
    ('human resource',  'Human Resources'),
    ('recruit',         'Human Resources'),
    ('finance',         'Finance'),
    ('accounting',      'Finance'),
    ('market',          'Marketing'),
    ('research',        'Research'),
    ('operation',       'Operations'),
    ('developer',       'IT Department'),
    ('software',        'IT Department'),
    ('web',             'IT Department'),
    ('system',          'IT Department')
),
mentor_by_department AS (
  SELECT DISTINCT ON (LOWER(TRIM(department)))
         LOWER(TRIM(department)) AS department_key,
         id AS mentor_id
    FROM public.users
   WHERE UPPER(role) = 'MENTOR'
     AND department IS NOT NULL
     AND TRIM(department) <> ''
     AND is_active IS NOT FALSE
   ORDER BY LOWER(TRIM(department)), created_at ASC
),
posting_match AS (
  SELECT DISTINCT ON (p.id)
         p.id AS program_id,
         m.mentor_id
    FROM public.programs p
    JOIN keyword_map k
      ON LOWER(COALESCE(p.title, '') || ' ' || COALESCE(p.position, '')) LIKE '%' || k.posting_keyword || '%'
    JOIN mentor_by_department m
      ON m.department_key = LOWER(TRIM(k.department))
   WHERE p.mentor_id IS NULL
   ORDER BY p.id, LENGTH(k.posting_keyword) DESC
)
UPDATE public.programs p
   SET mentor_id = pm.mentor_id,
       updated_at = NOW()
  FROM posting_match pm
 WHERE p.id = pm.program_id;


-- ---------------------------------------------------------------------------
-- STEP 2 - OJT students inherit the mentor of the posting they were accepted to
-- ---------------------------------------------------------------------------
-- This is the relationship the student's dashboard, the mentor's roster and the
-- admin views all read from, so it has to be the real `users.mentor_id` column -
-- not a label derived at render time.
--
-- Only students with NO mentor are touched. An existing assignment is a
-- deliberate one and is never overwritten by a bulk script.
--
-- Verified hours, attendance, daily reports and progress are untouched: this
-- statement writes exactly one column.
WITH candidates AS (
  -- OJT postings and Trainee postings are two tables, but an accepted
  -- application against either carries a mentor the same way. Joined on the
  -- matching column rather than on a COALESCE of the two ids: those are UUIDs
  -- from different tables and must never be compared to each other.
  SELECT a.user_id, o.mentor_id, a.reviewed_at, a.created_at
    FROM public.applications a
    JOIN public.opportunities o ON o.id = a.opportunity_id
   WHERE UPPER(REPLACE(a.status, ' ', '_')) IN ('APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED')
     AND o.mentor_id IS NOT NULL
  UNION ALL
  SELECT a.user_id, p.mentor_id, a.reviewed_at, a.created_at
    FROM public.applications a
    JOIN public.programs p ON p.id = a.program_id
   WHERE UPPER(REPLACE(a.status, ' ', '_')) IN ('APPROVED', 'ACCEPTED', 'ONGOING', 'COMPLETED')
     AND p.mentor_id IS NOT NULL
),
accepted AS (
  SELECT DISTINCT ON (user_id)
         user_id,
         mentor_id
    FROM candidates
   ORDER BY user_id, reviewed_at DESC NULLS LAST, created_at DESC
)
UPDATE public.users u
   SET mentor_id = a.mentor_id,
       updated_at = NOW()
  FROM accepted a
 WHERE u.id = a.user_id
   AND u.mentor_id IS NULL
   AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT');


-- ---------------------------------------------------------------------------
-- STEP 3 - Open a history row for every assignment made above
-- ---------------------------------------------------------------------------
-- `users.mentor_id` is the current state; `mentor_assignments` is the audit
-- trail the mentor's supervision history reads. The unique partial index on
-- (student_id) WHERE unassigned_at IS NULL means this cannot create a duplicate
-- open assignment for the same student.
INSERT INTO public.mentor_assignments (student_id, mentor_id, assigned_at, note)
SELECT u.id,
       u.mentor_id,
       NOW(),
       'Backfilled from the OJT posting on the student''s accepted application'
  FROM public.users u
 WHERE u.mentor_id IS NOT NULL
   AND UPPER(u.role) IN ('OJT/INTERN', 'TRAINEE', 'STUDENT')
   AND NOT EXISTS (
     SELECT 1 FROM public.mentor_assignments ma
      WHERE ma.student_id = u.id
        AND ma.unassigned_at IS NULL
   );


-- ---------------------------------------------------------------------------
-- STEP 4 - One grid: how it went, and what still needs a human
-- ---------------------------------------------------------------------------
-- Both halves are in a single statement because the Supabase SQL Editor shows
-- only the LAST statement's result. Two grids would mean one of them is never
-- read - and the half that would be lost is the half that says which postings
-- still need a mentor set by hand.
--
-- The first section is the state after the run; the second lists the rows no
-- keyword could place. Anything under "needs a human" is set from
-- Admin -> OJT Postings / Programs (the Assigned mentor dropdown on the card).
WITH checks AS (
  SELECT '1. ojt postings with a mentor' AS item,
         COUNT(*) FILTER (WHERE mentor_id IS NOT NULL)::TEXT || ' of ' || COUNT(*)::TEXT AS value
    FROM public.opportunities
  UNION ALL
  SELECT '1. trainee postings with a mentor',
         COUNT(*) FILTER (WHERE mentor_id IS NOT NULL)::TEXT || ' of ' || COUNT(*)::TEXT
    FROM public.programs
  UNION ALL
  SELECT '1. ojt students with a mentor',
         COUNT(*) FILTER (WHERE mentor_id IS NOT NULL)::TEXT || ' of ' || COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) IN ('OJT/INTERN', 'STUDENT')
  UNION ALL
  SELECT '1. trainee students with a mentor',
         COUNT(*) FILTER (WHERE mentor_id IS NOT NULL)::TEXT || ' of ' || COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) = 'TRAINEE'
  UNION ALL
  SELECT '1. mentors with a department set',
         COUNT(*) FILTER (WHERE department IS NOT NULL)::TEXT || ' of ' || COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) = 'MENTOR'
  UNION ALL
  SELECT '1. duplicate open assignments (must be 0)',
         COUNT(*)::TEXT
    FROM (
      SELECT student_id
        FROM public.mentor_assignments
       WHERE unassigned_at IS NULL
       GROUP BY student_id
      HAVING COUNT(*) > 1
    ) dupes
),
needs AS (
  SELECT '2. needs a human: ojt posting without a mentor' AS item,
         o.title || COALESCE(' · ' || o.position, '') AS value
    FROM public.opportunities o
   WHERE o.mentor_id IS NULL
  UNION ALL
  SELECT '2. needs a human: trainee posting without a mentor',
         p.title || COALESCE(' · ' || p.position, '')
    FROM public.programs p
   WHERE p.mentor_id IS NULL
  UNION ALL
  -- A student with no mentor and no accepted posting has nothing to inherit
  -- from, so this is not a matching failure - it is a missing placement.
  SELECT '2. needs a human: student without a mentor',
         u.full_name || ' (' || COALESCE(u.role, '?') || ')'
    FROM public.users u
   WHERE u.mentor_id IS NULL
     AND UPPER(u.role) IN ('OJT/INTERN', 'STUDENT', 'TRAINEE')
)
SELECT item AS "what", value AS "result"
  FROM checks
UNION ALL
SELECT item, value
  FROM needs
 ORDER BY 1, 2;

