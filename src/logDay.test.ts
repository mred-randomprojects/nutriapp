import { test } from "node:test";
import assert from "node:assert/strict";
import { currentLogDayKey } from "./logDay.js";

test("after midnight the log is still on the day that is ending", () => {
  assert.equal(currentLogDayKey(new Date(2026, 11, 21, 23, 59)), "2026-12-21");
  assert.equal(currentLogDayKey(new Date(2026, 11, 22, 0, 48)), "2026-12-21");
  assert.equal(currentLogDayKey(new Date(2026, 11, 22, 3, 59)), "2026-12-21");
});

test("from 04:00 on it is the new day, so an early breakfast counts for it", () => {
  assert.equal(currentLogDayKey(new Date(2026, 11, 22, 4, 0)), "2026-12-22");
  assert.equal(currentLogDayKey(new Date(2026, 11, 22, 5, 36)), "2026-12-22");
});

test("crosses month and year", () => {
  assert.equal(currentLogDayKey(new Date(2027, 0, 1, 1, 30)), "2026-12-31");
});
