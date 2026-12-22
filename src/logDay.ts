import { format, isValid, parseISO, subDays } from "date-fns";

/**
 * The hour (local) a day of the log starts. What is eaten after midnight and
 * before going to bed belongs to the day that is ending, not to the next one.
 */
export const LOG_DAY_START_HOUR = 4;

/** The log's "today": until 04:00 it is still yesterday's date. */
export function currentLogDay(now: Date = new Date()): Date {
  return now.getHours() < LOG_DAY_START_HOUR ? subDays(now, 1) : now;
}

/** `currentLogDay` as the `yyyy-MM-dd` key day logs are stored under. */
export function currentLogDayKey(now: Date = new Date()): string {
  return format(currentLogDay(now), "yyyy-MM-dd");
}

/** `value` when it is a real `yyyy-MM-dd` day, else null. */
export function validDayKey(value: string | undefined): string | null {
  if (value == null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = parseISO(value);
  return isValid(parsed) && format(parsed, "yyyy-MM-dd") === value ? value : null;
}

/**
 * Where the big Add opens from `pathname`: on a day of the log it writes to
 * that day, the one being looked at; from any other page, to today's.
 */
export function addPathFrom(pathname: string): string {
  const day = validDayKey(/^\/log\/([^/]+)$/.exec(pathname)?.[1]);
  return day == null ? "/add" : `/add/${day}`;
}
