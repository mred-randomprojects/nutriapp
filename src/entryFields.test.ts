import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BINGE_EATING_PRESET,
  cleanContext,
  contextFromLabels,
  contextLine,
  withPreset,
} from "./entryFields.js";
import type { EntryFieldDef } from "./types.js";

const fields: EntryFieldDef[] = [
  { id: "t", label: "Time", kind: "time" },
  { id: "p", label: "Place", kind: "text" },
  { id: "b", label: "Binge", kind: "yesno" },
];

test("cleanContext keeps booleans and non-empty text, drops the rest", () => {
  assert.deepEqual(cleanContext(fields, { t: "21:30", p: "  ", b: false, x: "other" }), { t: "21:30", b: false });
  assert.equal(cleanContext(fields, { p: "" }), undefined);
});

test("contextLine follows the profile's field order and skips removed fields", () => {
  assert.equal(contextLine(fields, { b: true, t: "09:05", gone: "x" }), "09:05 · Binge: yes");
  assert.equal(contextLine(fields, {}), null);
  assert.equal(contextLine(undefined, { t: "09:05" }), null);
});

test("contextFromLabels maps labels to ids and checks values", () => {
  assert.deepEqual(contextFromLabels(fields, { place: "home", BINGE: "no", Time: "08:00" }), {
    p: "home",
    b: false,
    t: "08:00",
  });
  assert.throws(() => contextFromLabels(fields, { Mood: "ok" }), /No entry field named "Mood"/);
  assert.throws(() => contextFromLabels(fields, { Binge: "maybe" }), /yes\/no/);
  assert.throws(() => contextFromLabels(fields, { Time: "9pm" }), /HH:MM/);
});

test("withPreset appends only the missing preset fields", () => {
  const once = withPreset(undefined, BINGE_EATING_PRESET);
  assert.equal(once.length, BINGE_EATING_PRESET.length);
  assert.equal(withPreset(once, BINGE_EATING_PRESET).length, once.length);
});
