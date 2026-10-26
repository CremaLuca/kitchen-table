import { localDateOf, type LocalDate } from '@kitchen-table/domain';

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallParts(ms: number, timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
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
    formatters.set(timeZone, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return p as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
}

/** Offset of `timeZone` from UTC at an instant, in ms. */
function offsetAt(ms: number, timeZone: string): number {
  const p = wallParts(ms, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(ms / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DDTHH:mm` wall-clock of an instant in a timezone (value of a datetime-local input). */
export function toZonedInput(instant: Date, timeZone: string): string {
  const p = wallParts(instant.getTime(), timeZone);
  return `${String(p.year).padStart(4, '0')}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** The instant whose wall-clock in `timeZone` is the given `YYYY-MM-DDTHH:mm`. */
export function fromZonedInput(text: string, timeZone: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text);
  if (!m) throw new Error(`invalid datetime: "${text}"`);
  const wall = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  // Two passes settle offsets that change between the guess and the result (DST edges).
  let guess = wall - offsetAt(wall, timeZone);
  guess = wall - offsetAt(guess, timeZone);
  return new Date(guess);
}

/** Today in the user's timezone. */
export const todayIn = (timeZone: string, now = new Date()): LocalDate =>
  localDateOf(now, timeZone);

/** Default time of day for a transaction added to a past or future day. */
export function inputForDay(day: LocalDate, timeZone: string, now = new Date()): string {
  if (day === todayIn(timeZone, now)) return toZonedInput(now, timeZone);
  return `${day}T12:00`;
}
