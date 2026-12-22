import type { LogEntryId } from "./types";
import { emptyEntrySelection } from "./components/dailyLogKeyboard";
import type { EntryListView } from "./components/entryPlacement";

/**
 * How the log was left, so that leaving it (for Add, another tab) and coming
 * back finds it the same: the selected rows, what was collapsed or unlocked,
 * and the scroll. Add reads it too, to place the entry where the log would.
 * Lives as long as the page is loaded.
 */
interface LogViewMemory extends EntryListView {
  /** The profile and day the selection and the scroll belong to. */
  dayKey: string | null;
  scrollY: number;
  editModeByDate: Map<string, boolean>;
}

export const viewMemory: LogViewMemory = {
  dayKey: null,
  selection: emptyEntrySelection,
  scrollY: 0,
  collapsedSections: new Set<LogEntryId>(),
  editModeByDate: new Map(),
};

export function logViewKey(profileId: string | undefined, date: string): string {
  return `${profileId ?? ""}/${date}`;
}
