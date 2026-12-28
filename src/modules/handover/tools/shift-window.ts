const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const SHIFT_END_HOUR = 7;

export interface ShiftWindow {
  morningDate: string;
  /** Exclusive. */
  start: number;
  /** Inclusive: an entry stamped exactly 07:00 belongs to the shift that is ending. */
  end: number;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;
const OFFSET = /^([+-])(0\d|1[0-4]):([0-5]\d)$/;

/** Rejects shapes and calendar dates that Date would quietly roll over, such as 2026-02-30. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value);
}

/** ISO 8601 with an explicit offset. A timestamp without one could belong to either of two shifts. */
export function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = TIMESTAMP.exec(value);
  return match !== null && isCalendarDate(match[1]) && !Number.isNaN(Date.parse(value));
}

export function isUtcOffset(value: unknown): value is string {
  return typeof value === 'string' && OFFSET.test(value);
}

export function offsetMs(offset: string): number {
  const match = OFFSET.exec(offset);
  if (!match) throw new RangeError(`Invalid UTC offset: ${offset}`);
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * HOUR + Number(match[3]) * 60_000);
}

/** The 24 hours ending at 07:00 hotel time on the chosen morning. */
export function shiftWindow(morningDate: string, offset: string): ShiftWindow {
  const end = Date.parse(`${morningDate}T00:00:00Z`) + SHIFT_END_HOUR * HOUR - offsetMs(offset);
  return { morningDate, start: end - DAY, end };
}

/** The morning on which the shift containing this instant is handed over. */
export function morningOf(instant: number, offset: string): string {
  const { date, hour, exactHour } = hotelClock(instant, offset);
  return hour < SHIFT_END_HOUR || (hour === SHIFT_END_HOUR && exactHour) ? date : addDays(date, 1);
}

export function hotelClock(instant: number, offset: string) {
  const local = new Date(instant + offsetMs(offset));
  return {
    date: local.toISOString().slice(0, 10),
    time: local.toISOString().slice(11, 16),
    hour: local.getUTCHours(),
    exactHour: local.getTime() % HOUR === 0,
  };
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Sat 30 May" */
export function displayDate(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}
