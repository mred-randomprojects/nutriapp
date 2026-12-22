import { format, subDays } from "date-fns";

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
