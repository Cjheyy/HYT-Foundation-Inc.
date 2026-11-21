-- ============================================================================
-- OJT POSTING CLEANUP + CLEAN SEED DATA
-- ============================================================================
--
-- Removes the existing OJT Posting records (the `opportunities` table) and
-- replaces them with a small, professional set. This is a TARGETED cleanup: it
-- touches `opportunities` and the applications that point at them, and nothing
-- else. Trainee Postings (`programs`), events, users, mentors, attendance,
-- daily reports and certificates are not modified.
--
-- ---------------------------------------------------------------------------
-- THE ONE GUARD THAT MATTERS
-- ---------------------------------------------------------------------------
-- `ojt_records.opportunity_id` is `NOT NULL ... ON DELETE CASCADE`. A student's
-- internship placement row therefore DISAPPEARS if its posting is deleted -
-- along with their verified hours and their attendance history. A blanket
-- delete would silently destroy real placements while looking like a tidy-up.
--
-- So this script only deletes postings that NO student is placed at:
--
--   WHERE NOT EXISTS (SELECT 1 FROM public.ojt_records r
--                      WHERE r.opportunity_id = o.id)
--
-- A posting with a real placement is KEPT and reported in the result table at
-- the bottom. If one of those is also junk, rename or close it from the admin
-- screen instead of deleting it - or move the student off it first, then run
-- this file again.
--
-- `applications.opportunity_id` is also ON DELETE CASCADE, so an applicant row
-- goes with its posting. Those rows are OJT-posting data by definition and are
-- removed explicitly below first, so the count is visible rather than implied.
--
-- ---------------------------------------------------------------------------
-- FILE CONVENTIONS (see src/__tests__/sqlDollarQuoteSafety.test.js)
-- ---------------------------------------------------------------------------
-- No dollar-quote delimiters anywhere in this file, and no anonymous plpgsql
-- blocks: the Supabase SQL Editor pairs delimiters by scanning raw text and
-- splits those blocks at their first semicolon. Every statement here is plain
-- and individually runnable, so a partial run is always resumable.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- STEP 0 - Look before deleting
-- ---------------------------------------------------------------------------
-- Run this block first if you want to see the damage before it happens. It is a
-- read-only query; nothing below it runs unless you select it too.
--
--   SELECT o.id, o.title, o.status,
--          (SELECT COUNT(*) FROM public.applications a
--            WHERE a.opportunity_id = o.id) AS applicants,
--          (SELECT COUNT(*) FROM public.ojt_records r
--            WHERE r.opportunity_id = o.id) AS placed_students
--     FROM public.opportunities o
--    ORDER BY o.created_at;


-- ---------------------------------------------------------------------------
-- STEP 1 - Remove the applications that belong to postings being deleted
-- ---------------------------------------------------------------------------
-- Explicit rather than relying on the cascade: the row count this returns is
-- the only evidence the admin gets about how much OJT test data existed.
DELETE FROM public.applications a
 USING public.opportunities o
 WHERE a.opportunity_id = o.id
   AND NOT EXISTS (
     SELECT 1 FROM public.ojt_records r WHERE r.opportunity_id = o.id
   );


-- ---------------------------------------------------------------------------
-- STEP 2 - Remove the postings themselves (only the unplaced ones)
-- ---------------------------------------------------------------------------
DELETE FROM public.opportunities o
 WHERE NOT EXISTS (
   SELECT 1 FROM public.ojt_records r WHERE r.opportunity_id = o.id
 );


-- ---------------------------------------------------------------------------
-- STEP 3 - Clean, professional replacement data
-- ---------------------------------------------------------------------------
-- Idempotent: every row has a fixed id and `ON CONFLICT DO NOTHING`, so running
-- this file twice does not duplicate the postings.
--
-- Everything here describes work the HYT Foundation and its partner
-- organisations actually take on, in the language the foundation uses on its
-- own pages. No placeholders, no filler, no profanity.
--
-- `mentor_id` is deliberately left NULL: the mentor is assigned by the
-- administrator from Admin -> OJT Postings, which is the only assignment path
-- the portal supports.
--
-- Deadlines and schedule dates are relative to the day you run this, so the
-- seeded postings are always live and never "expired" on the first look.
INSERT INTO public.opportunities (
  id, title, organization, description, category, thrusts, location, setup,
  schedule, duration, required_hours, requirements, objectives,
  total_slots, available_slots, application_deadline,
  schedule_start, schedule_end, status, position
) VALUES
(
  'a1000000-0000-4000-8000-000000000001',
  'Administrative Assistant Intern',
  'HYT Foundation Inc.',
  'Support the foundation''s day-to-day office operations. The intern assists with document preparation, records organisation, and front-desk coordination for scholars and partner schools, and learns the records workflow used across all HYT programmes.',
  'OJT',
  '["Empowerment", "Service"]'::jsonb,
  'HYT Building, Quezon City',
  'On-site',
  'Monday to Friday, 8:00 AM - 5:00 PM',
  '3 months',
  486,
  '["Currently enrolled in a business, office administration, or related programme", "Comfortable with word processing and spreadsheets", "Clear written and spoken communication", "Willing to work on-site in Quezon City"]'::jsonb,
  '["Maintain an accurate filing system for scholar records", "Prepare correspondence and meeting materials", "Support front-desk inquiries from students and partners", "Assist in the preparation of monthly activity reports"]'::jsonb,
  10, 10, CURRENT_DATE + 30, CURRENT_DATE, CURRENT_DATE + 90, 'Published', 'Administrative Assistant'
),
(
  'a1000000-0000-4000-8000-000000000002',
  'Community Program Assistant',
  'HYT Foundation Inc.',
  'Work alongside the programme team in delivering community outreach activities across partner barangays. The intern helps prepare activity materials, coordinates with volunteer groups, and documents outcomes for the foundation''s impact reporting.',
  'OJT',
  '["Service", "Community"]'::jsonb,
  'HYT Building, Quezon City',
  'Hybrid',
  'Tuesday to Saturday, 9:00 AM - 6:00 PM',
  '3 months',
  486,
  '["Currently enrolled in a social work, community development, or communications programme", "Comfortable coordinating with community partners", "Able to join field activities within Metro Manila"]'::jsonb,
  '["Prepare materials for outreach activities", "Coordinate logistics with volunteer groups", "Document activity outcomes and attendance", "Contribute to the foundation''s impact reports"]'::jsonb,
  10, 10, CURRENT_DATE + 30, CURRENT_DATE, CURRENT_DATE + 90, 'Published', 'Program Assistant'
),
(
  'a1000000-0000-4000-8000-000000000003',
  'Digital Media Intern',
  'HYT Foundation Inc.',
  'Produce and organise digital content that documents the foundation''s programmes. The intern works with the communications team on photo and video documentation, social media publishing, and the maintenance of the foundation''s content library.',
  'OJT',
  '["Experience", "Empowerment"]'::jsonb,
  'HYT Building, Quezon City',
  'Hybrid',
  'Monday to Friday, 10:00 AM - 6:00 PM',
  '3 months',
  486,
  '["Currently enrolled in a communications, multimedia arts, or design programme", "Working knowledge of photo or video editing tools", "Able to present a portfolio or sample work"]'::jsonb,
  '["Document programme activities through photo and video", "Draft and schedule social media posts", "Maintain an organised library of media assets", "Support the preparation of the annual report"]'::jsonb,
  10, 10, CURRENT_DATE + 30, CURRENT_DATE, CURRENT_DATE + 90, 'Published', 'Digital Media Intern'
),
(
  'a1000000-0000-4000-8000-000000000004',
  'Training Support Intern',
  'HYT Foundation Inc.',
  'Assist in the delivery of the foundation''s training programmes. The intern supports session preparation, participant registration, and post-training evaluation, and gains first-hand experience in how a training cycle is planned and run.',
  'OJT',
  '["Experience", "Service"]'::jsonb,
  'HYT Building, Quezon City',
  'On-site',
  'Monday to Friday, 8:00 AM - 5:00 PM',
  '3 months',
  486,
  '["Currently enrolled in an education, psychology, or human resource programme", "Comfortable facilitating group activities", "Organised and attentive to detail"]'::jsonb,
  '["Prepare training materials and attendance sheets", "Assist facilitators during sessions", "Compile post-training evaluation results", "Maintain the training records of participants"]'::jsonb,
  10, 10, CURRENT_DATE + 30, CURRENT_DATE, CURRENT_DATE + 90, 'Published', 'Training Support Intern'
)
ON CONFLICT (id) DO NOTHING;


-- ---------------------------------------------------------------------------
-- STEP 4 - One grid: the damage report, then anything kept
-- ---------------------------------------------------------------------------
-- One statement, because the SQL Editor shows only the LAST statement's result.
-- The counts say nothing was taken that should have stayed; the `kept:` rows
-- say which postings survived because a student is still placed at them.
--
-- If a `kept:` row is also junk content, the fix is to move the student to a
-- different posting (Admin -> Students) or to edit the posting's title and
-- description from Admin -> OJT Postings - NOT to delete it, which would take
-- the student's placement record and their hours with it.
WITH checks AS (
  SELECT 'count: ojt postings remaining' AS item,
         COUNT(*)::TEXT AS value
    FROM public.opportunities
  UNION ALL
  SELECT 'count: postings still holding a real placement',
         COUNT(DISTINCT r.opportunity_id)::TEXT
    FROM public.ojt_records r
  UNION ALL
  SELECT 'count: applications attached to an ojt posting',
         COUNT(*)::TEXT
    FROM public.applications
   WHERE opportunity_id IS NOT NULL
  UNION ALL
  SELECT 'count: trainee postings (must be unchanged)',
         COUNT(*)::TEXT
    FROM public.programs
  UNION ALL
  SELECT 'count: events (must be unchanged)',
         COUNT(*)::TEXT
    FROM public.events
  UNION ALL
  SELECT 'count: student accounts (must be unchanged)',
         COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) IN ('TRAINEE', 'OJT/INTERN', 'STUDENT')
  UNION ALL
  SELECT 'count: mentor accounts (must be unchanged)',
         COUNT(*)::TEXT
    FROM public.users
   WHERE UPPER(role) = 'MENTOR'
),
kept AS (
  SELECT 'kept: ' || o.title AS item,
         o.organization || ' · ' || o.status || ' · ' || COUNT(r.id)::TEXT || ' student(s) placed' AS value
    FROM public.opportunities o
    JOIN public.ojt_records r ON r.opportunity_id = o.id
   GROUP BY o.id, o.title, o.organization, o.status
)
SELECT item, value
  FROM checks
UNION ALL
SELECT item, value
  FROM kept
 ORDER BY 1, 2;

