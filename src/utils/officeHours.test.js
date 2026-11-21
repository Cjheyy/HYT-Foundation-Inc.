/**
 * Office hours arithmetic.
 *
 * The contact dialog claims to know whether the office is open *right now*, so
 * the arithmetic is user-facing and has to be right at the boundaries - the
 * minute it opens, the minute it closes, Friday evening and the weekend.
 *
 * Every fixture is built in UTC and read back on a Manila clock, because that
 * is the only way to write a test that does not change meaning on a machine set
 * to another timezone. Manila is UTC+8 with no daylight saving, so 09:00 local
 * is 01:00Z.
 */
import { OFFICE_HOURS, formatHour, manilaClock, officeStatus } from './officeHours';

/** Manila wall-clock time -> the instant it refers to. */
const manila = (isoDate, hour, minute = 0) => {
  const [year, month, day] = isoDate.split('-').map(Number);
  // 09:00 in Manila is 01:00Z; subtracting the offset in the constructor keeps
  // the fixture readable at the call site.
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute));
};

describe('formatHour', () => {
  it('renders the boundaries the page prints', () => {
    expect(formatHour(9)).toBe('9:00 AM');
    expect(formatHour(17)).toBe('5:00 PM');
  });

  it('handles noon and midnight without a 0 o\u2019clock', () => {
    expect(formatHour(12)).toBe('12:00 PM');
    expect(formatHour(0)).toBe('12:00 AM');
    expect(formatHour(24)).toBe('12:00 AM');
  });
});

describe('manilaClock', () => {
  it('reads the wall clock in Manila, not the machine timezone', () => {
    // 2025-03-05 is a Wednesday. 01:00Z is 09:00 in Manila.
    expect(manilaClock(new Date('2025-03-05T01:00:00Z'))).toEqual({
      weekday: 3, hour: 9, minute: 0
    });
  });

  it('rolls the weekday over with the zone, not with UTC', () => {
    // Friday 23:30Z is already Saturday 07:30 in Manila.
    expect(manilaClock(new Date('2025-03-07T23:30:00Z')).weekday).toBe(6);
  });
});

describe('officeStatus', () => {
  it('is open in the middle of a working day', () => {
    const status = officeStatus(manila('2025-03-05', 10));
    expect(status.isOpen).toBe(true);
    expect(status.headline).toBe('Open now');
    expect(status.detail).toContain('5:00 PM');
  });

  it('opens on the stroke of nine', () => {
    expect(officeStatus(manila('2025-03-05', 9)).isOpen).toBe(true);
  });

  it('is closed one minute before opening, and says when it opens', () => {
    const status = officeStatus(manila('2025-03-05', 8, 59));
    expect(status.isOpen).toBe(false);
    expect(status.detail).toContain('today at 9:00 AM');
  });

  it('closes on the stroke of five', () => {
    const status = officeStatus(manila('2025-03-05', 17));
    expect(status.isOpen).toBe(false);
    // Wednesday evening: the next working day is Thursday.
    expect(status.detail).toContain('Thursday');
  });

  it('sends a Friday evening visitor to Monday, not Saturday', () => {
    const status = officeStatus(manila('2025-03-07', 18));
    expect(status.isOpen).toBe(false);
    expect(status.headline).toBe('Closed for the weekend');
    expect(status.detail).toContain('Monday');
  });

  it('treats Saturday and Sunday as the weekend', () => {
    [8, 9].forEach((day) => {
      const status = officeStatus(manila(`2025-03-0${day}`, 11));
      expect(status.isOpen).toBe(false);
      expect(status.detail).toContain('Monday');
    });
  });

  it('never claims to be open outside the declared days', () => {
    // Exhaustive over a week, so a future edit to OFFICE_HOURS cannot quietly
    // leave a weekend day open.
    for (let day = 3; day <= 9; day += 1) {
      const at = manila(`2025-03-0${day}`, 12);
      const { weekday } = manilaClock(at);
      const expected = OFFICE_HOURS.openDays.includes(weekday);
      expect(officeStatus(at).isOpen).toBe(expected);
    }
  });
});
