import { test } from "node:test";
import assert from "node:assert/strict";
import { addPathFrom, currentLogDayKey, validDayKey } from "./logDay.js";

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

test("Add writes to the day being looked at, and to today's from any other page", () => {
  assert.equal(addPathFrom("/log/2026-12-21"), "/add/2026-12-21");
  assert.equal(addPathFrom("/foods"), "/add");
  assert.equal(addPathFrom("/log/2026-13-45"), "/add");
});

test("only real days are day keys", () => {
  assert.equal(validDayKey("2026-02-28"), "2026-02-28");
  assert.equal(validDayKey("2026-02-30"), null);
  assert.equal(validDayKey("today"), null);
  assert.equal(validDayKey(undefined), null);
});
