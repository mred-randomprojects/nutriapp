import { generateId, type LogEntryId, type QuickAddEntry } from "./types.js";

/** What was eaten as plain text, with no nutrition yet: Claude interprets it later (MCP). */
export function freeTextEntry(
  text: string,
  extra: Pick<QuickAddEntry, "context" | "eatenEarlier"> = {},
): QuickAddEntry {
  return {
    ...extra,
    type: "quick-add",
    id: generateId() as LogEntryId,
    name: text.trim(),
    nutrition: { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 },
    freeText: true,
    loggedAt: new Date().toISOString(),
  };
}
