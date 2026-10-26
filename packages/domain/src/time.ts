import { DomainError } from './money';

/** Calendar day as `YYYY-MM-DD`, with no timezone attached. */
export type LocalDate = string;

/** 0 = Sunday .. 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseLocalDate(date: LocalDate): { year: number; month: number; day: number } {
  const m = DATE_RE.exec(date);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)) {
      return { year, month, day };
    }
  }
  throw new DomainError('invalid_date', `invalid date: "${date}"`);
}

export function isLocalDate(value: string): boolean {
  try {
    parseLocalDate(value);
    return true;
  } catch {
    return false;
  }
}

export function formatLocalDate(year: number, month: number, day: number): LocalDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const MS_PER_DAY = 86_400_000;

function toUtcMs(date: LocalDate): number {
  const { year, month, day } = parseLocalDate(date);
  return Date.UTC(year, month - 1, day);
}

function fromUtcMs(ms: number): LocalDate {
  const d = new Date(ms);
  return formatLocalDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromUtcMs(toUtcMs(date) + days * MS_PER_DAY);
}

export function weekdayOf(date: LocalDate): Weekday {
  return new Date(toUtcMs(date)).getUTCDay() as Weekday;
}

export function compareDates(a: LocalDate, b: LocalDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    if (!isValidTimeZone(timeZone)) {
      throw new DomainError('invalid_timezone', `invalid timezone: "${timeZone}"`);
    }
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The calendar day an instant falls on in the given timezone. */
export function localDateOf(instant: Date, timeZone: string): LocalDate {
  let year = 0;
  let month = 0;
  let day = 0;
  for (const p of formatterFor(timeZone).formatToParts(instant)) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
  }
  return formatLocalDate(year, month, day);
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock fields of an instant in the given timezone, with the instant truncated to seconds. */
function wallClock(instant: Date, timeZone: string) {
  let f = clockFormatters.get(timeZone);
  if (!f) {
    if (!isValidTimeZone(timeZone)) {
      throw new DomainError('invalid_timezone', `invalid timezone: "${timeZone}"`);
    }
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    clockFormatters.set(timeZone, f);
  }
  const v: Record<string, number> = {};
  for (const p of f.formatToParts(instant)) {
    if (p.type !== 'literal') v[p.type] = Number(p.value);
  }
  return {
    year: v.year!,
    month: v.month!,
    day: v.day!,
    hour: v.hour!,
    minute: v.minute!,
    second: v.second!,
  };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Local time of day (`HH:MM:SS`) of an instant in the given timezone. */
export function localTimeOf(instant: Date, timeZone: string): string {
  const w = wallClock(instant, timeZone);
  return `${pad2(w.hour)}:${pad2(w.minute)}:${pad2(w.second)}`;
}

function offsetMsAt(instant: Date, timeZone: string): number {
  const w = wallClock(instant, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant at which the wall clock in `timeZone` reads `date` + `time` (`HH:MM:SS`).
 * A time skipped by a DST jump resolves to the instant after the gap.
 */
export function zonedDateTimeToInstant(date: LocalDate, time: string, timeZone: string): Date {
  const m = /^(\d{2}):(\d{2}):(\d{2})$/.exec(time);
  if (!m) throw new DomainError('invalid_time', `invalid time: "${time}"`);
  const wall = toUtcMs(date) + (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000;
  let guess = wall - offsetMsAt(new Date(wall), timeZone);
  const second = wall - offsetMsAt(new Date(guess), timeZone);
  if (second !== guess) guess = second;
  return new Date(guess);
}

/** First instant of a local day (inclusive lower bound). */
export function startOfLocalDay(date: LocalDate, timeZone: string): Date {
  const utcMidnight = toUtcMs(date);
  // Zone offsets span -12h..+14h, so local midnight is inside this window.
  let lo = utcMidnight - 15 * 3_600_000;
  let hi = utcMidnight + 13 * 3_600_000;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (localDateOf(new Date(mid), timeZone) >= date) hi = mid;
    else lo = mid + 1;
  }
  return new Date(lo);
}

/** First instant of the next local day (exclusive upper bound). */
export function endOfLocalDay(date: LocalDate, timeZone: string): Date {
  return startOfLocalDay(addDays(date, 1), timeZone);
}

export interface GridCell {
  date: LocalDate;
  inMonth: boolean;
}

/** Six week rows of seven days; first row is the week containing day 1. */
export function monthGrid(year: number, month: number, firstWeekday: Weekday = 1): GridCell[][] {
  const first = formatLocalDate(year, month, 1);
  const offset = (weekdayOf(first) - firstWeekday + 7) % 7;
  const start = addDays(first, -offset);
  const rows: GridCell[][] = [];
  for (let r = 0; r < 6; r++) {
    const row: GridCell[] = [];
    for (let c = 0; c < 7; c++) {
      const date = addDays(start, r * 7 + c);
      const p = parseLocalDate(date);
      row.push({ date, inMonth: p.year === year && p.month === month });
    }
    rows.push(row);
  }
  return rows;
}
