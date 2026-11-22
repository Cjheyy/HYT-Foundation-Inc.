/**
 * Geofencing for HYT Foundation Inc.
 *
 * ## One number, one place
 *
 * The radius used to be written out three times - here, in
 * `supabaseService.clockIn`, and in the error copy on the Attendance page - and
 * the three could drift apart without anyone noticing. `GEOFENCE_RADIUS_METERS`
 * is now the only copy on the client; everything else imports it.
 *
 * The SERVER has its own copy of both the radius and the two centres, inside
 * `hyt_location_is_valid` and the two `request_clock_*` RPCs. Changing this file
 * alone does not move the server: `db/patches/PATCH_GEOFENCE_100M_AND_PLACES.sql` has to be
 * run too, or the client and the RPC will disagree about the same student.
 *
 * ## Why 100 m
 *
 * The fence only has to answer "is this person at one of the two sites", not
 * "which square metre". 20 m was tried and failed in the field: indoors a phone
 * reports 20-50 m of uncertainty, so the accuracy gate rejected real clock-ins
 * from people standing inside the building. 100 m still refuses the failure
 * this exists for - a 6.4 km clock-in from MOA - and the two sites are 5.2 km
 * apart, so the circles cannot overlap.
 *
 * Order: run `db/patches/PATCH_GEOFENCE_100M_AND_PLACES.sql`, then flip
 * `GEOFENCE_ENFORCEMENT_ENABLED` and the `geofence_enforcement_enabled` setting.
 *
 * ## Accuracy is part of the decision
 *
 * A radius is meaningless without the fix's own uncertainty. A device reporting
 * "+/- 250 m" cannot honestly be called inside or outside a 100 m circle, so it
 * is neither: it is rejected with `reason: 'imprecise'` and a message that asks
 * for a better fix, rather than a distance that implies precision we do not
 * have.
 */

/**
 * The two offices, measured on site (Google Maps pin at each entrance).
 *
 * `name` is the ONLY label the app ever prints - the stamp, the admin queue and
 * the database all use these two strings, so a row can never be filed under a
 * third place. It used to be the full postal-ish string
 * ("HYT Foundation Building, Natividad, QC" / "Atlanta Centre, San Juan") on the
 * client and a different one ("Atlanta Office") on the server, which is why the
 * same clock-in could read as two different sites depending on who rendered it.
 *
 * `address` is the full postal address, and `addressLines` is the same address
 * broken where a reader expects a break - building, street, barangay, city.
 * Both are here because they answer different questions: `address` is one
 * string for anything that stores or searches a site, `addressLines` is what
 * the Contact page prints, where a single 90-character run is unreadable in a
 * dialog card. Keep them in step; `address` is the joined lines.
 *
 * These coordinates are the authoritative centres. `supabaseService.clockIn`
 * imports this list rather than keeping its own copy, and the RPCs in Postgres
 * carry the same two pairs - see db/patches/PATCH_GEOFENCE_100M_AND_PLACES.sql.
 */
export const OFFICE_LOCATIONS = [
  {
    name: 'HYT Building',
    address: '55 Natividad St., San Francisco del Monte, Brgy. Paltok, Quezon City, Philippines',
    addressLines: [
      '55 Natividad St., San Francisco del Monte',
      'Brgy. Paltok, Quezon City',
      'Philippines'
    ],
    latitude: 14.642625282062204,
    longitude: 121.02453106633574
  },
  {
    name: 'Atlanta San Juan Building',
    address: 'Suite 1004 Atlanta Center, 31 Annapolis St., Greenhills, 1502 San Juan City, Metro Manila',
    addressLines: [
      'Suite 1004 Atlanta Center',
      '31 Annapolis St., Greenhills',
      '1502 San Juan City, Metro Manila'
    ],
    latitude: 14.604736146553744,
    longitude: 121.05314663304407
  }
];

/**
 * 100 m, not 20 m.
 *
 * 20 m was correct arithmetic and unusable field equipment. A phone outdoors
 * reports 3-10 m, but indoors - which is where a trainee actually stands when
 * clocking in - it reports 20-50 m, and the accuracy gate then refused the fix
 * before the distance was even measured. A real reading of 29 m was rejected
 * with "too rough to confirm you are on site" while the person was in the
 * building.
 *
 * 100 m still separates the two sites by a wide margin (they are ~5.2 km apart)
 * and still refuses the failure this whole fence exists for: the off-site
 * clock-in from MOA, which was 6.4 km away. The photo, the server timestamp and
 * the admin approval are the real controls; the fence only has to catch
 * "somewhere else entirely".
 *
 * The SERVER carries the same number inside request_clock_in and
 * request_clock_out - change one, change both.
 */
export const GEOFENCE_RADIUS_METERS = 100;

/**
 * A fix worse than this is refused outright: it cannot say anything useful
 * about a 100 m circle. Kept equal to the radius, so the two rules cannot drift
 * apart - a fix whose own uncertainty is wider than the fence cannot prove
 * anything about the fence.
 *
 * Roughly: a phone outdoors gives 3-10 m, a city street 10-25 m, indoors
 * 20-100 m - so this now admits an ordinary indoor reading and still rejects a
 * Wi-Fi/IP guess (which arrives as 5000 m, or as `source: 'ip'` and is refused
 * before it gets here).
 */
export const GEOFENCE_MAX_ACCURACY_METERS = GEOFENCE_RADIUS_METERS;

/**
 * Where "acceptable" stops and "worth a second look" starts.
 *
 * The fence accepts a fix up to GEOFENCE_MAX_ACCURACY_METERS, but an
 * administrator deciding whether to credit hours should still see that the fix
 * was coarse. Anything above this is labelled "Imprecise fix" in the review
 * queue - accepted, not hidden.
 */
export const GEOFENCE_TRUSTED_ACCURACY_METERS = 50;

/**
 * Opt-in stricter rule: require the WHOLE uncertainty circle to fit inside the
 * fence (distance + accuracy <= radius) instead of judging the reported point
 * alone (distance <= radius).
 *
 * Left off because it rejects people standing at the door - a 30 m indoor fix
 * reading 12 m gives 42 m and fails at 100 m just as it did at 20 m. The
 * reported point is accepted, and the accuracy is stored alongside it so an
 * admin reviewing a disputed row can see how much doubt there was. Flip this to
 * true if you ever need the conservative reading.
 */
export const GEOFENCE_REQUIRE_ACCURACY_INSIDE_RADIUS = false;

/**
 * CLIENT-SIDE PRE-CHECK ONLY.
 *
 * This flag never decides whether a clock-in is accepted. The authoritative
 * check lives in Postgres, inside `request_clock_in`, and reads
 * `settings.geofence_enforcement_enabled`; the client cannot bypass it because
 * `attendance_logs` grants no INSERT to `authenticated`.
 *
 * - `false` = skip the local Haversine pre-check and let the server decide.
 * - `true` = also run the local pre-check, for a friendlier message without a
 *   round trip. Set both this flag and the settings row together.
 *
 * ## Why this is now `true` (it was `false` for months)
 *
 * While it was false, `Attendance.jsx` chose `getQuickCoordinates()` instead of
 * `getCoordinatesWithFallback()` - one short coarse attempt, then an IP lookup,
 * then a FABRICATED "you are standing on the office pin" fix with
 * `accuracy: null`. A real off-site clock-in was accepted that way: the server
 * switch was also off, so nothing anywhere said no.
 *
 * Flipping this to true is not cosmetic. It is what makes the client ask for a
 * high-accuracy fix, which is the only kind that can honestly satisfy the
 * fence. Leave it false and the server will reject legitimate on-site clock-ins
 * as `imprecise`, because a coarse or IP fix carries 5000 m of uncertainty.
 */
export const GEOFENCE_ENFORCEMENT_ENABLED = true;

/**
 * LOCAL DEVELOPMENT ONLY - false in every deployed build, and false by default
 * on a developer's own machine too.
 *
 * A laptop has no GPS. Chrome answers `getCurrentPosition` from Wi-Fi or the IP
 * address, which is good to kilometres, so the fence can never be satisfied
 * reliably on localhost. That is not a defect: it is the same rule that stopped
 * the real off-site clock-in from MOA.
 *
 * ## Why this now needs THREE conditions instead of two
 *
 * It used to be `NODE_ENV !== 'production'` AND localhost. That was enough to
 * keep the branch out of `build/`, but it was NOT enough to keep it out of the
 * way: `npm start` on the developer's own laptop satisfied both conditions
 * automatically, with no intent and no warning. Every Clock In pressed at home
 * then submitted a FABRICATED fix sitting exactly on the office pin, the local
 * fence answered "0 meters, inside", and the server - which only ever sees the
 * coordinates - agreed. That is the "nakaka-time in kahit nasa bahay" report:
 * the fence was working perfectly, on a location nobody had measured.
 *
 * So the fabrication must now also be asked for, in `.env.local`:
 *
 *     REACT_APP_GEOFENCE_DEV_BYPASS=true
 *
 * All three are required:
 *   1. `NODE_ENV === 'development'`. CRA inlines this at build time, so
 *      `npm run build` - and therefore every Vercel deployment - inlines
 *      'production' and this branch is unreachable there. This is the lock;
 *      conditions 2 and 3 are convenience on top of it.
 *   2. The page is served from this machine (localhost / 127.0.0.1 / ::1).
 *   3. `REACT_APP_GEOFENCE_DEV_BYPASS` is exactly 'true'.
 *
 * Jest runs with NODE_ENV=test, which fails condition 1, so the suite keeps
 * exercising the real rule rather than the bypass.
 *
 * Rows written this way carry `location_source = 'dev'`, and the admin table
 * labels them, so a fabricated fix can never be mistaken for a measured one.
 */
const DEV_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];

export function shouldBypassGeofence({
  env = process.env.NODE_ENV,
  host = typeof window !== 'undefined' ? window.location.hostname : '',
  optIn = process.env.REACT_APP_GEOFENCE_DEV_BYPASS
} = {}) {
  // 1. A development bundle - and only a development bundle.
  if (env !== 'development') return false;
  // 2. Served from this machine.
  if (!DEV_HOSTS.includes(String(host || '').toLowerCase())) return false;
  // 3. Deliberately switched on, by the person running it.
  return String(optIn || '').toLowerCase() === 'true';
}

export const GEOFENCE_DEV_BYPASS = shouldBypassGeofence();

/**
 * The shape of the fix the dev bypass submits: the office pin, flagged as `dev`.
 *
 * The COORDINATES here are only the fallback used when the laptop cannot produce
 * any position at all. Normally the page snaps to whichever office the machine's
 * Wi-Fi/IP guess is nearest, so a developer testing from Atlanta gets "Atlanta
 * San Juan Building" rather than a stamp that always says HYT.
 *
 * `accuracy` and `source` are always taken from here. The accuracy is small
 * because the server applies the same fence inside `request_clock_in` - a
 * client-only bypass would simply be rejected there instead.
 */
export const DEV_BYPASS_FIX = {
  latitude: OFFICE_LOCATIONS[0].latitude,
  longitude: OFFICE_LOCATIONS[0].longitude,
  accuracy: 5,
  source: 'dev'
};

/**
 * Which office a dev-bypass run should be filed under.
 *
 * Extracted from the page so it can be tested: the bug it fixes was that the
 * bypass always submitted `OFFICE_LOCATIONS[0]`, so a developer testing from
 * Atlanta got a stamp reading "HYT Building · 0 m" and concluded the location
 * was broken. It never was - the bypass simply did not look.
 *
 * A Wi-Fi/IP guess is good enough to choose between two sites 5.2 km apart,
 * which is all this needs. Anything unusable falls back to the first office so
 * a dev run is never blocked.
 */
export function snapToNearestOffice(latitude, longitude, fallback = OFFICE_LOCATIONS[0]) {
  return nearestOffice(latitude, longitude) || fallback;
}

export const MAX_SHIFT_SECONDS = 8 * 60 * 60; // 08:00:00 hard cap
export const SHIFT_WARNING_SECONDS = (7 * 60 + 55) * 60; // 07:55:00 alarm

export function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/** The office nearest a fix, with its distance, or null when the fix is unusable. */
export function nearestOffice(latitude, longitude) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  let nearest = null;
  for (const office of OFFICE_LOCATIONS) {
    const distance = haversineDistanceMeters(lat, lon, office.latitude, office.longitude);
    if (!nearest || distance < nearest.distance) {
      nearest = { ...office, distance };
    }
  }
  return nearest;
}

/**
 * Decide whether a fix is inside the fence.
 *
 * `reason` is the useful part:
 *   'bypassed'  - enforcement is off, nothing was checked
 *   'inside'    - within the radius
 *   'outside'   - beyond the radius
 *   'imprecise' - the fix is too vague to judge, retry somewhere with a view of the sky
 *   'invalid'   - no usable coordinates at all
 *
 * `enforce` exists so the decision can be exercised in tests while the shipped
 * flag stays false; production callers never pass it.
 */
export function checkGeofence(
  latitude,
  longitude,
  radiusMeters = GEOFENCE_RADIUS_METERS,
  accuracyMeters = null,
  enforce = GEOFENCE_ENFORCEMENT_ENABLED
) {
  if (!enforce) {
    return {
      allowed: true,
      // null, not 0. Returning 0 claimed the caller was standing on the pin,
      // and any UI that rendered the number would have said "0 meters away".
      distance: null,
      location: null,
      accuracy: accuracyMeters,
      reason: 'bypassed',
      bypassed: true
    };
  }

  const nearest = nearestOffice(latitude, longitude);
  if (!nearest) {
    return { allowed: false, distance: null, location: null, accuracy: accuracyMeters, reason: 'invalid' };
  }

  const accuracy = Number(accuracyMeters);
  const hasAccuracy = Number.isFinite(accuracy) && accuracy > 0;
  const base = {
    distance: nearest.distance,
    location: nearest.name,
    accuracy: hasAccuracy ? accuracy : null
  };

  // Distance is judged FIRST, and that order matters.
  //
  // A fix can be both far away and vague at the same time, and the accuracy
  // gate used to win that race. A trainee 3.4 km from HYT Building with a
  // ±128 m fix was told "your location is only accurate to ±128 m" - advice
  // that implies walking outside would fix it, when even a perfect fix would
  // still be refused. The distance is the fact a person can act on, so it is
  // reported whenever it is decisive.
  if (nearest.distance > radiusMeters) {
    return { ...base, allowed: false, reason: 'outside' };
  }

  // Only a fix that is near enough to plausibly be inside the fence reaches
  // here, which is the only situation where "get a better fix" is true advice.
  if (hasAccuracy && accuracy > GEOFENCE_MAX_ACCURACY_METERS) {
    return { ...base, allowed: false, reason: 'imprecise' };
  }

  // Optional conservative reading: the reported point is inside, but is the
  // whole uncertainty circle? Only meaningful when the fix carries an accuracy.
  if (GEOFENCE_REQUIRE_ACCURACY_INSIDE_RADIUS && hasAccuracy
      && nearest.distance + accuracy > radiusMeters) {
    return { ...base, allowed: false, reason: 'imprecise' };
  }

  return { ...base, allowed: true, reason: 'inside' };
}

/**
 * "HYT Building or Atlanta San Juan Building", built from the list itself.
 *
 * Written once and derived from OFFICE_LOCATIONS rather than typed into each
 * sentence: a third site, or a renamed one, would otherwise leave the refusal
 * copy pointing at a place that no longer exists.
 */
export const APPROVED_SITE_NAMES = OFFICE_LOCATIONS.map((office) => office.name).join(' or ');

/**
 * `850 m` / `3.4 km` - the same rule the photo stamp uses, so a distance never
 * reads as "3365 meters" in one place and "3.4 km" in another.
 */
function formatDistance(meters) {
  const value = Number(meters);
  if (!Number.isFinite(value) || value < 0) return null;
  return value < 1000 ? `${Math.round(value)} m` : `${(value / 1000).toFixed(1)} km`;
}

/**
 * The sentence the student actually reads when the fence says no.
 *
 * Kept here rather than in the page because clock-in and clock-out both need
 * it, and because the wording has to carry the real number: "within 100 meters"
 * was hard-coded in two places and would have kept saying 100 after the radius
 * changed to 20.
 *
 * ## Short on purpose
 *
 * This used to be three sentences that explained the mechanism - "the reading
 * is not precise enough to confirm it", "move somewhere with a clearer view of
 * the sky", "the nearest approved office". Reported back, reasonably, as too
 * long to read in a toast, and it only ever named the ONE nearest site, so a
 * trainee 3.4 km from HYT Building was never told that Atlanta San Juan
 * Building is also accepted.
 *
 * What is left is the number and the rule: how far you are, and where you have
 * to be. Both sites are always named, because "the nearest office" is not a
 * place anyone can walk to.
 */
export function describeGeofenceFailure(result, { action = 'clock in' } = {}) {
  const radius = GEOFENCE_RADIUS_METERS;
  const within = `You must be within ${radius} m of ${APPROVED_SITE_NAMES} to ${action}.`;

  if (!result) return within;

  if (result.reason === 'invalid') {
    return 'We could not read your location. Turn on location services and try again.';
  }

  const away = formatDistance(result.distance);
  if (!away) return within;

  if (result.reason === 'imprecise') {
    const accuracy = formatDistance(result.accuracy);
    // The accuracy still earns its place: it is the reason a person standing
    // at the door was refused, and without it "you are 40 m away" looks like a
    // bug rather than a vague reading.
    return accuracy
      ? `You are ${away} away, and your location is only accurate to ±${accuracy}. ${within}`
      : `You are ${away} away. ${within}`;
  }

  return `You are ${away} away. ${within}`;
}
