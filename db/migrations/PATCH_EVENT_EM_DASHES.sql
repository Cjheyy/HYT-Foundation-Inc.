-- ===========================================================================
-- REMOVE EM DASHES FROM THE EVENT CONTENT
-- ===========================================================================
--
-- WHY
--   The four community events were seeded with em dashes. They read heavy in
--   the card layout and are inconsistent with the rest of the site's copy.
--
-- HOW
--   A targeted replace, not a blanket punctuation swap: the em dash in these
--   sentences introduces an explanation, so a colon is the natural substitute.
--   "bringing Hatid Kalinga, Mula sa Puso to life: a humanitarian initiative"
--   reads correctly; a comma there would read as a list item.
--
-- SAFETY
--   Only the four seeded events are touched (matched by title). No other row,
--   column or table is modified. Running it twice changes nothing the second
--   time, because the first run removes the character being matched.
-- ===========================================================================

BEGIN;

UPDATE public.events
SET description = replace(description, ' — ', ': '),
    updated_at = NOW()
WHERE description LIKE '%—%'
  AND (
    lower(title) IN (
      lower('Assembly of Dreamers'),
      lower('Typhoon Relief Donation Drive by HYT'),
      lower('HATID KALINGA, MULA SA PUSO')
    )
    OR lower(title) LIKE '%united for a cause%'
  );

UPDATE public.events
SET title = replace(title, ' — ', ': '),
    updated_at = NOW()
WHERE title LIKE '%—%'
  AND lower(title) LIKE '%united for a cause%';

COMMIT;

-- Verification: any em dash left in the four events?
SELECT title,
       (description LIKE '%—%') AS description_has_em_dash,
       (title LIKE '%—%') AS title_has_em_dash
FROM public.events
WHERE lower(title) IN (
  lower('Assembly of Dreamers'),
  lower('Typhoon Relief Donation Drive by HYT'),
  lower('HATID KALINGA, MULA SA PUSO')
)
OR lower(title) LIKE '%united for a cause%'
ORDER BY title;
