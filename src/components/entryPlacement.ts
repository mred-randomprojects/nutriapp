import type { DayLogItem, LogEntryId } from "../types.js";
import { selectInsertedItems } from "./entryClipboard.js";
import type { EntrySelectionState } from "./dailyLogKeyboard.js";

/** What a list of entries shows besides its rows. */
export interface EntryListView {
  selection: EntrySelectionState;
  collapsedSections: Set<LogEntryId>;
}

/**
 * The view once `newItem` is added at `insertIndex` (the end without one).
 * Every add goes through here, whichever screen it was written on:
 * - with a row selected, the selection moves to the new one, so several adds in
 *   a row stay in the order they were written; with none, it stays none, and
 *   the next add still goes to the end;
 * - a collapsed section that receives the row opens, or it would be out of sight.
 */
export function viewAfterAdd(
  view: EntryListView,
  entries: ReadonlyArray<DayLogItem>,
  newItem: DayLogItem,
  insertIndex: number = entries.length,
): EntryListView {
  const hadSelection = view.selection.selectedIds.length > 0;
  return {
    selection: (hadSelection ? selectInsertedItems([newItem]) : null) ?? view.selection,
    collapsedSections: openSectionAt(view.collapsedSections, entries, insertIndex),
  };
}

/** `collapsed` without the section a row inserted at `insertIndex` falls in. */
export function openSectionAt(
  collapsed: Set<LogEntryId>,
  entries: ReadonlyArray<DayLogItem>,
  insertIndex: number,
): Set<LogEntryId> {
  const section = entries.slice(0, insertIndex).reverse().find((item) => item.type === "separator");
  if (section == null || !collapsed.has(section.id)) return collapsed;
  const next = new Set(collapsed);
  next.delete(section.id);
  return next;
}
