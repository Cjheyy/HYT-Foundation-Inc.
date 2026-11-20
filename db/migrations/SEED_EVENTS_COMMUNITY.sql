-- ===========================================================================
-- HYT FOUNDATION: FOUR COMMUNITY EVENTS
-- ===========================================================================
--
-- WHAT THIS DOES
--   Inserts the four HYT community events into public.events, idempotently.
--
-- WHAT THIS DELIBERATELY DOES NOT DO
--   * No date, time, venue or slot count is invented. Only facts supplied in
--     the brief are used. Where no date was given, starts_at / ends_at /
--     application_deadline stay NULL and the card renders without a date row
--     instead of showing a fabricated one.
--   * total_slots / available_slots are 0, not a made-up number. The events
--     page hides the slot badge when total_slots is 0 (see
--     src/pages/public/Events.jsx), so no "0 slots remaining" leaks to users.
--   * Existing rows are never updated or deleted. Each insert is guarded by a
--     title check, so running this twice creates nothing new.
--
-- HOW TO RUN
--   Supabase dashboard -> SQL Editor -> paste -> Run. Safe to run twice.
--
-- NOTE ON STATUS
--   'Published' (capital P) is required: the public page filters on
--   lower(status) = 'published' and isEventActive() normalises to PUBLISHED.
--   With a NULL application_deadline these events never auto-expire.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Assembly of Dreamers
--    Only the name was supplied. Everything else stays empty on purpose.
-- ---------------------------------------------------------------------------
INSERT INTO public.events (title, description, category, status, total_slots, available_slots)
SELECT
  'Assembly of Dreamers',
  'Assembly of Dreamers: a gathering of HYT Foundation Dreamers.',
  'Leadership',
  'Published',
  0,
  0
WHERE NOT EXISTS (
  SELECT 1 FROM public.events WHERE lower(title) = lower('Assembly of Dreamers')
);

-- ---------------------------------------------------------------------------
-- 2. Typhoon Relief Donation Drive by HYT
-- ---------------------------------------------------------------------------
INSERT INTO public.events (title, description, category, status, total_slots, available_slots)
SELECT
  'Typhoon Relief Donation Drive by HYT',
  $txt$A successful mission made possible by compassion, collaboration, and a shared commitment to serving others.

HYT Foundation Inc. is proud to have partnered with Rotary International District 3780 in bringing Hatid Kalinga, Mula sa Puso to life: a humanitarian initiative that provided essential healthcare services and assistance to nearly 1,000 patients.

Together with 20 Rotary Clubs, medical professionals, volunteers, sponsors, and partner organizations, we turned our shared purpose into meaningful community impact.

This partnership reflects what HYT Foundation Inc. stands for: empowering lives, strengthening communities, and creating meaningful change through service.

Our heartfelt gratitude to everyone who contributed their time, resources, and dedication to making this mission a success. Together, we prove that when we unite for a greater cause, even the simplest act of kindness can change lives.

Partnership: HYT Foundation Inc. x Rotary International District 3780

United in service. Driven by compassion. Creating lasting impact.$txt$,
  'Community Outreach',
  'Published',
  0,
  0
WHERE NOT EXISTS (
  SELECT 1 FROM public.events WHERE lower(title) = lower('Typhoon Relief Donation Drive by HYT')
);

-- ---------------------------------------------------------------------------
-- 3. HATID KALINGA, MULA SA PUSO
-- ---------------------------------------------------------------------------
INSERT INTO public.events (title, description, category, status, total_slots, available_slots)
SELECT
  'HATID KALINGA, MULA SA PUSO',
  $txt$NEARLY 1,000 PATIENTS SERVED!

A successful mission made possible by compassion, collaboration, and a shared commitment to serving others.

HYT Foundation Inc. is proud to have partnered with Rotary International District 3780 in bringing Hatid Kalinga, Mula sa Puso to life: a humanitarian initiative that provided essential healthcare services and assistance to nearly 1,000 patients.

Together with 20 Rotary Clubs, medical professionals, volunteers, sponsors, and partner organizations, we turned our shared purpose into meaningful community impact.

This partnership reflects what HYT Foundation Inc. stands for: empowering lives, strengthening communities, and creating meaningful change through service.

Our heartfelt gratitude to everyone who contributed their time, resources, and dedication to making this mission a success. Together, we prove that when we unite for a greater cause, even the simplest act of kindness can change lives.

Partnership: HYT Foundation Inc. x Rotary International District 3780

United in service. Driven by compassion. Creating lasting impact.$txt$,
  'Community Outreach',
  'Published',
  0,
  0
WHERE NOT EXISTS (
  SELECT 1 FROM public.events WHERE lower(title) = lower('HATID KALINGA, MULA SA PUSO')
);

-- ---------------------------------------------------------------------------
-- 4. UNITED FOR A CAUSE
--    Venue is stated in the brief, so it is stored. No date was given.
-- ---------------------------------------------------------------------------
INSERT INTO public.events (title, description, category, location, status, total_slots, available_slots)
SELECT
  'UNITED FOR A CAUSE: HYT FOUNDATION INC. x KLASSIC GROUP OF COMPANIES',
  $txt$Real impact begins when we choose to serve together.

Bringing compassion beyond boundaries, HYT Foundation Inc., in partnership with the Klassic Group of Companies, took part in a meaningful outreach initiative in Brgy. Daraitan, Tanay, Rizal.

Joined by our dedicated HYT Foundation Dreamers and the leaders of Klassic Group of Companies, this initiative reflects a shared commitment to community service, meaningful engagement, and making a difference beyond our respective organizations.

For HYT Foundation Inc., every outreach is an opportunity to put our values into action, inspire our Dreamers to become agents of positive change, and strengthen partnerships that create meaningful impact.

To the Klassic Group of Companies, our Dreamers, and everyone who contributed to this initiative, thank you for being part of a shared mission to serve and uplift communities.

Together, we turn purpose into action and compassion into meaningful change.$txt$,
  'Community Outreach',
  'Brgy. Daraitan, Tanay, Rizal',
  'Published',
  0,
  0
WHERE NOT EXISTS (
  SELECT 1 FROM public.events
  WHERE lower(title) LIKE '%united for a cause%'
);

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: the four titles and their status
-- ---------------------------------------------------------------------------
SELECT title, category, location, status, total_slots
FROM public.events
WHERE lower(title) IN (
  lower('Assembly of Dreamers'),
  lower('Typhoon Relief Donation Drive by HYT'),
  lower('HATID KALINGA, MULA SA PUSO')
)
OR lower(title) LIKE '%united for a cause%'
ORDER BY title;
