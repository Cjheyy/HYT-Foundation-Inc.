/**
 * Office hours, evaluated on a Manila clock.
 *
 * The page used to print "Monday - Friday: 9:00 AM - 5:00 PM" and stop there,
 * which is true but useless to someone standing at the gate at 6 pm. The
 * contact section now shows whether the office is open *right now*, so the
 * arithmetic has to be right and has to be in the foundation's timezone, not
 * the visitor's.
 *
 * `Intl.DateTimeFormat` with an explicit `timeZone` is the only reliable way to
 * do this in a browser: `new Date().getHours()` answers in the machine's local
 * zone, so a Filipino abroad - or a server-rendered page in UTC - would read a
 * status that is wrong by hours. Manila has no daylight saving, which keeps
 * this simple, but the code below never assumes that: it asks the formatter for
 * the wall-clock parts rather than adding a fixed offset.
 */

export const OFFICE_TIME_ZONE = 'Asia/Manila';

/** Monday to Friday, 09:00 inclusive to 17:00 exclusive. */
export const OFFICE_HOURS = {
  openHour: 9,
  closeHour: 17,
  openDays: [1, 2, 3, 4, 5],
  label: 'Monday - Friday: 9:00 AM - 5:00 PM'
};

const WEEKDAY_INDEX = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6
};

const WEEKDAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 9 -> "9:00 AM", 17 -> "5:00 PM". Always on the hour, by definition above. */
export function formatHour(hour) {
  const value = ((Number(hour) % 24) + 24) % 24;
  const suffix = value < 12 ? 'AM' : 'PM';
  const twelve = value % 12 === 0 ? 12 : value % 12;
  return `${twelve}:00 ${suffix}`;
}

/**
 * The wall-clock time in Manila for a given instant.
 *
 * Returns `{ weekday, hour, minute }`, with `weekday` as 0 = Sunday so it
 * lines up with `Date.getDay()` and `OFFICE_HOURS.openDays`.
 *
 * If the environment cannot resolve the zone (an old browser, a locked-down
 * webview, some test runners) the local clock is used instead. That is a worse
 * answer than the correct one but far better than throwing on the public
 * contact page - and on a machine set to Philippine time it is identical.
 */
export function manilaClock(date = new Date()) {
  const when = date instanceof Date ? date : new Date(date);

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: OFFICE_TIME_ZONE,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(when);

    const lookup = {};
    parts.forEach((part) => { lookup[part.type] = part.value; });

    return {
      weekday: WEEKDAY_INDEX[lookup.weekday] ?? when.getDay(),
      hour: Number(lookup.hour),
      minute: Number(lookup.minute)
    };
  } catch (error) {
    return { weekday: when.getDay(), hour: when.getHours(), minute: when.getMinutes() };
  }
}

/**
 * Open or closed, with a sentence that says what happens next.
 *
 * The detail line is the part that matters: "Closed" alone leaves the reader to
 * work out whether to come back in an hour or on Monday.
 */
export function officeStatus(date = new Date()) {
  const { weekday, hour, minute } = manilaClock(date);
  const opensAt = formatHour(OFFICE_HOURS.openHour);
  const closesAt = formatHour(OFFICE_HOURS.closeHour);
  const isWorkday = OFFICE_HOURS.openDays.includes(weekday);
  const minutesNow = (hour * 60) + minute;
  const opensInMinutes = OFFICE_HOURS.openHour * 60;
  const closesInMinutes = OFFICE_HOURS.closeHour * 60;

  if (isWorkday && minutesNow >= opensInMinutes && minutesNow < closesInMinutes) {
    return {
      isOpen: true,
      headline: 'Open now',
      detail: `We close at ${closesAt} today.`
    };
  }

  // The weekend, and the Friday evening that leads into it, both end on Monday.
  const fridayEvening = weekday === 5 && minutesNow >= closesInMinutes;
  if (!isWorkday || fridayEvening) {
    return {
      isOpen: false,
      headline: 'Closed for the weekend',
      detail: `We reopen Monday at ${opensAt}.`
    };
  }

  if (minutesNow < opensInMinutes) {
    return {
      isOpen: false,
      headline: 'Closed right now',
      detail: `We open today at ${opensAt}.`
    };
  }

  // A workday that has already closed, and is not Friday.
  return {
    isOpen: false,
    headline: 'Closed right now',
    detail: `We reopen tomorrow, ${WEEKDAY_NAME[weekday + 1]}, at ${opensAt}.`
  };
}
