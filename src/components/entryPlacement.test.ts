import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyEntrySelection, getKeyboardAddEntryInsertIndex, selectEntry } from "./dailyLogKeyboard.js";
import { insertItemsAt } from "./entryClipboard.js";
import { viewAfterAdd, type EntryListView } from "./entryPlacement.js";
import { freeTextEntry } from "../freeTextEntry.js";
import type { DayLogItem, LogEntryId } from "../types.js";

const id = (value: string) => value as LogEntryId;
const section = (value: string): DayLogItem => ({ type: "separator", id: id(value), label: value });
const food = (value: string): DayLogItem => ({ ...freeTextEntry(value), id: id(value) });

const day = [section("breakfast"), food("coffee"), section("dinner"), food("soup")];
const idsOf = (items: ReadonlyArray<DayLogItem>) => items.map((item) => item.id);

function selecting(value: string, collapsed: string[] = []): EntryListView {
  return { selection: selectEntry(id(value), idsOf(day)), collapsedSections: new Set(collapsed.map(id)) };
}

/** Adds one after another, each placed as Space and `a` place it. */
function addAll(start: EntryListView, names: string[]) {
  let entries: DayLogItem[] = day;
  let view = start;
  for (const name of names) {
    const index = getKeyboardAddEntryInsertIndex(entries, view.selection);
    const item = food(name);
    view = viewAfterAdd(view, entries, item, index);
    entries = insertItemsAt(entries, [item], index ?? entries.length);
  }
  return { entries, view };
}

describe("where an added entry lands", () => {
  it("goes below the selected row, and several adds keep their order", () => {
    const { entries, view } = addAll(selecting("coffee"), ["toast", "egg"]);
    assert.deepEqual(idsOf(entries), ["breakfast", "coffee", "toast", "egg", "dinner", "soup"]);
    assert.equal(view.selection.focusedId, "egg");
  });

  it("goes to the end with nothing selected, and selects nothing", () => {
    const { entries, view } = addAll(
      { selection: emptyEntrySelection, collapsedSections: new Set() },
      ["toast", "egg"],
    );
    assert.deepEqual(idsOf(entries).slice(-2), ["toast", "egg"]);
    assert.deepEqual(view.selection, emptyEntrySelection);
  });

  it("opens only the collapsed section that receives it", () => {
    const { view } = addAll(selecting("breakfast", ["breakfast", "dinner"]), ["toast"]);
    assert.deepEqual([...view.collapsedSections], ["dinner"]);
    const atEnd = addAll(
      { selection: emptyEntrySelection, collapsedSections: new Set([id("dinner")]) },
      ["toast"],
    );
    assert.deepEqual([...atEnd.view.collapsedSections], []);
  });
});
