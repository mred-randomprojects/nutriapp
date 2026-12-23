import {
  EstimateError,
  arrayValues,
  canonical,
  deletedEntryIds,
  listDay,
  mapFields,
  str,
  withField,
  withItem,
  type DayEntrySummary,
  type FsDocument,
  type FsValue,
} from "./estimateEntry.js";
import { daySections, insertIndexForSection, normalize } from "./addEntry.js";
import { amountFields, liveFoods, tombstonesWithDeleted } from "./foodsEdit.js";

/**
 * Several changes to one day in a single write, from outside the app (the
 * NutriApp MCP server), on the raw Firestore value tree like addEntry.ts: a
 * whole meal added, the planned entries it replaces deleted (tombstones, as
 * the app deletes), and entries edited in place. Both fields it touches
 * (`profiles` and `deletedDayLogEntries`) go in one write, so either all of it
 * lands or none does.
 */

/** Points at a live entry of the day: its id, or its name when that is unambiguous. */
export type EntryRef = string;

export interface EntryEdit {
  entry: EntryRef;
  planned?: boolean;
  /** At most one of grams and units; food entries only. */
  grams?: number;
  units?: number;
  /** An empty string removes the notes. */
  notes?: string;
  /** Moves the entry to the end of this section. */
  section?: string;
}

export interface DayChanges {
  /** New entries, in order. */
  add: ReadonlyArray<{ id: string; value: FsValue }>;
  /** The section `add` goes to; null for the end of the day. */
  section: string | null;
  /** Entries deleted because `add` covers them; the new ones take the place of the first. */
  replace: ReadonlyArray<EntryRef>;
  edit: ReadonlyArray<EntryEdit>;
}

export interface DayChangePlan {
  /** The top-level fields to write, together. */
  fields: Record<string, FsValue>;
  removed: DayEntrySummary[];
  editedIds: string[];
  /** Null when `after` is `before` plus exactly this change. */
  check: (before: FsDocument, after: Record<string, FsValue>) => string | null;
}

const entryId = (e: FsValue): string => str(mapFields(e)?.id) ?? "";

const describe = (e: DayEntrySummary) => `"${e.name}"${e.budgeted ? " (planned)" : ""} id=${e.id}`;

/**
 * The live entry `ref` names: by id; else by name, ignoring case and accents,
 * an exact name before one that contains it. `scope` limits names (never ids)
 * to a section or to planned entries. Anything ambiguous is refused.
 */
function resolveEntry(
  live: ReadonlyArray<DayEntrySummary>,
  ref: EntryRef,
  scope: { inside: (e: DayEntrySummary) => boolean; what: string },
): DayEntrySummary {
  const byId = live.find((e) => e.id === ref);
  if (byId != null) return byId;
  const wanted = normalize(ref);
  if (wanted.length === 0) throw new EstimateError("An entry needs an id or a name.");
  const candidates = live.filter(scope.inside);
  const exact = candidates.filter((e) => normalize(e.name) === wanted);
  const matches = exact.length > 0 ? exact : candidates.filter((e) => normalize(e.name).includes(wanted));
  if (matches.length === 1) return matches[0];
  const options = (matches.length > 0 ? matches : candidates).map(describe).join("; ") || "none";
  throw new EstimateError(
    `${matches.length === 0 ? "No" : "More than one"} ${scope.what} matches "${ref}"; nothing was written. Pass an id. Candidates: ${options}.`,
  );
}

function editedEntry(doc: FsDocument, value: FsValue, edit: EntryEdit, name: string): FsValue {
  let fields = { ...(mapFields(value) ?? {}) };
  if (edit.planned === true) fields.isBudgeted = { booleanValue: true };
  // The app drops the field when an entry is marked eaten.
  if (edit.planned === false) delete fields.isBudgeted;
  if (edit.grams != null || edit.units != null) {
    const foodId = str(fields.foodId);
    if (foodId == null) throw new EstimateError(`"${name}" is a quick-add: change its nutrition with nutriapp_estimate_entry.`);
    const food = liveFoods(doc).find((f) => f.id === foodId);
    if (food == null) throw new EstimateError(`The food of "${name}" is no longer in Foods.`);
    delete fields.units;
    fields = { ...fields, ...amountFields(food, edit.grams ?? null, edit.units ?? null) };
  }
  if (edit.notes != null) {
    const notes = edit.notes.trim();
    if (notes.length > 0) fields.notes = { stringValue: notes };
    else delete fields.notes;
  }
  return { mapValue: { fields } };
}

/** Where the entries of `section` are: after its separator (`start`), before `end`. */
function sectionRange(entries: FsValue[], deleted: ReadonlySet<string>, section: string): { start: number; end: number } {
  const end = insertIndexForSection(entries, deleted, section);
  return { start: Math.max(...daySections(entries, deleted).filter((s) => s.index < end).map((s) => s.index)), end };
}

export function planDayChanges(doc: FsDocument, profileName: string, date: string, changes: DayChanges, now: string): DayChangePlan {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new EstimateError(`Not a date (YYYY-MM-DD): "${date}".`);
  if (changes.add.length + changes.replace.length + changes.edit.length === 0) throw new EstimateError("Nothing to change.");
  const profiles = arrayValues(doc.fields.profiles) ?? [];
  const profileIndex = profiles.findIndex((p) => str(mapFields(p)?.name) === profileName);
  if (profileIndex < 0) throw new EstimateError(`No profile named "${profileName}".`);
  const profile = mapFields(profiles[profileIndex]) ?? {};
  const dayLogs = arrayValues(profile.dayLogs) ?? [];
  const dayIndex = dayLogs.findIndex((d) => str(mapFields(d)?.date) === date);
  const newDay = dayIndex < 0;
  if (newDay && changes.section != null) {
    throw new EstimateError(`Nothing is logged on ${date} yet, so it has no sections: add it without one.`);
  }
  if (newDay && changes.replace.length + changes.edit.length > 0) {
    throw new EstimateError(`Nothing is logged on ${date}: there is no entry to replace or change.`);
  }

  const day: Record<string, FsValue> = newDay ? { date: { stringValue: date } } : (mapFields(dayLogs[dayIndex]) ?? {});
  const before = arrayValues(day.entries) ?? [];
  const deleted = deletedEntryIds(doc, str(profile.id) ?? "", date);
  const live = newDay ? [] : listDay(doc, profileName, date).filter((e) => e.type !== "separator");
  const taken = new Set(before.map(entryId));
  for (const { id } of changes.add) {
    if (taken.has(id)) throw new EstimateError(`${date} already has an entry with id ${id}.`);
    taken.add(id);
  }

  // A replaced entry given by name is looked for among the section's planned
  // ones, so "Protein (placeholder)" never picks tonight's or something eaten.
  let replaceScope = { inside: (e: DayEntrySummary) => e.budgeted, what: "planned entry" };
  if (changes.section != null) {
    const { start, end } = sectionRange(before, deleted, changes.section);
    replaceScope = { inside: (e) => e.budgeted && e.index > start && e.index < end, what: `planned entry of "${changes.section}"` };
  }
  const removed = changes.replace.map((ref) => resolveEntry(live, ref, replaceScope));
  const edits = changes.edit.map((edit) => ({
    edit,
    // Marking something eaten by name can only mean one that was planned.
    target: resolveEntry(
      live,
      edit.entry,
      edit.planned === false ? { inside: (e) => e.budgeted, what: "planned entry" } : { inside: () => true, what: "entry" },
    ),
  }));
  const touched = [...removed, ...edits.map((e) => e.target)].map((e) => e.id);
  const repeated = touched.find((id, i) => touched.indexOf(id) !== i);
  if (repeated != null) throw new EstimateError(`Entry ${repeated} is named twice; nothing was written.`);

  let entries = [...before];
  for (const { edit, target } of edits) {
    if (edit.planned == null && edit.grams == null && edit.units == null && edit.notes == null && edit.section == null) {
      throw new EstimateError(`Say what to change in "${target.name}".`);
    }
    const value = editedEntry(doc, before[target.index], edit, target.name);
    const at = entries.findIndex((e) => entryId(e) === target.id);
    if (edit.section == null) {
      entries = withItem(entries, at, value);
    } else {
      const without = entries.filter((_e, i) => i !== at);
      const to = insertIndexForSection(without, deleted, edit.section);
      entries = [...without.slice(0, to), value, ...without.slice(to)];
    }
  }
  if (changes.add.length + changes.replace.length === 0 && canonical(entries) === canonical(before)) {
    throw new EstimateError("Nothing to change: the entries already are like that.");
  }
  if (changes.add.length > 0) {
    const { start, end } =
      changes.section == null ? { start: -1, end: entries.length } : sectionRange(entries, deleted, changes.section);
    // The meal takes the place of what it replaces, when that was in its section.
    const spots = removed.map((r) => entries.findIndex((e) => entryId(e) === r.id)).filter((i) => i > start && i < end);
    const at = spots.length > 0 ? Math.min(...spots) : end;
    entries = [...entries.slice(0, at), ...changes.add.map((a) => a.value), ...entries.slice(at)];
  }

  const fields: Record<string, FsValue> = {};
  if (changes.add.length + changes.edit.length > 0) {
    const newDayValue: FsValue = { mapValue: { fields: withField(day, "entries", { arrayValue: { values: entries } }) } };
    const newDayLogs = newDay ? [...dayLogs, newDayValue] : withItem(dayLogs, dayIndex, newDayValue);
    const newProfile = withField(profile, "dayLogs", { arrayValue: { values: newDayLogs } });
    fields.profiles = { arrayValue: { values: withItem(profiles, profileIndex, { mapValue: { fields: newProfile } }) } };
  }
  if (removed.length > 0) {
    let tombstones = doc;
    for (const r of removed) {
      const { value } = tombstonesWithDeleted(tombstones, profileName, date, r.id, now);
      tombstones = { ...tombstones, fields: withField(tombstones.fields, "deletedDayLogEntries", value) };
    }
    fields.deletedDayLogEntries = tombstones.fields.deletedDayLogEntries;
  }

  const editedIds = edits.map((e) => e.target.id);
  const scope: ChangeScope = {
    date,
    profileIndex,
    added: changes.add.map((a) => a.id),
    edited: editedIds,
    moved: edits.filter((e) => e.edit.section != null).map((e) => e.target.id),
    removed: removed.map((r) => r.id),
  };
  return { fields, removed, editedIds, check: (b, a) => onlyDayChanged(b, a, scope, fields) };
}

export interface ChangeScope {
  date: string;
  profileIndex: number;
  added: ReadonlyArray<string>;
  edited: ReadonlyArray<string>;
  /** The edited entries that also changed place. */
  moved: ReadonlyArray<string>;
  removed: ReadonlyArray<string>;
}

/**
 * Whether `after` is `before` with only the entries `scope` names changed, and
 * the written fields exactly `expected`. Like onlyEntryAdded, it is checked on
 * what is about to be sent and again on what Firestore stored.
 */
export function onlyDayChanged(
  before: FsDocument,
  after: Record<string, FsValue>,
  scope: ChangeScope,
  expected: Record<string, FsValue>,
): string | null {
  for (const key of new Set([...Object.keys(before.fields), ...Object.keys(after)])) {
    if (canonical(after[key]) !== canonical(expected[key] ?? before.fields[key])) {
      return key in expected ? `The ${key} are not the ones sent.` : `Field "${key}" changed.`;
    }
  }
  if (expected.profiles != null) {
    const parts = (value: FsValue | undefined) => {
      const profiles = arrayValues(value) ?? [];
      const profile = mapFields(profiles[scope.profileIndex]) ?? {};
      const days = arrayValues(profile.dayLogs) ?? [];
      const isDay = (d: FsValue) => str(mapFields(d)?.date) === scope.date;
      const day = days.filter(isDay).map((d) => mapFields(d) ?? {});
      const others = withField(profile, "dayLogs", { arrayValue: { values: days.filter((d) => !isDay(d)) } });
      return {
        days: day.length,
        day: withField(day[0] ?? { date: { stringValue: scope.date } }, "entries", { nullValue: null }),
        entries: arrayValues(day[0]?.entries) ?? [],
        rest: withItem(profiles, scope.profileIndex, { mapValue: { fields: others } }),
      };
    };
    const old = parts(before.fields.profiles);
    const now = parts(after.profiles);
    const wrong = "Something besides the entries named changed in the profiles.";
    if (now.days !== 1 || canonical(old.rest) !== canonical(now.rest) || canonical(old.day) !== canonical(now.day)) return wrong;
    const added = new Set(scope.added);
    const edited = new Set(scope.edited);
    const moved = new Set(scope.moved);
    if (scope.added.some((id) => old.entries.some((e) => entryId(e) === id))) return wrong;
    if (now.entries.length !== old.entries.length + added.size) return wrong;
    for (const id of [...added, ...edited]) {
      if (now.entries.filter((e) => entryId(e) === id).length !== 1) return wrong;
    }
    // Everything else is the same and in the same order; an edited entry keeps its place unless it moved.
    const skeleton = (entries: FsValue[]) =>
      canonical(
        entries.filter((e) => !added.has(entryId(e)) && !moved.has(entryId(e))).map((e) => (edited.has(entryId(e)) ? entryId(e) : e)),
      );
    if (skeleton(old.entries) !== skeleton(now.entries)) return wrong;
  }
  if (expected.deletedDayLogEntries != null) {
    const old = arrayValues(before.fields.deletedDayLogEntries) ?? [];
    const now = arrayValues(after.deletedDayLogEntries) ?? [];
    const removed = new Set(scope.removed);
    const named = (t: FsValue | undefined) => str(mapFields(t)?.date) === scope.date && removed.has(str(mapFields(t)?.entryId) ?? "");
    const kept = old.every((t, i) => canonical(t) === canonical(now[i]) || (named(t) && named(now[i])));
    if (!kept || now.length < old.length || !now.slice(old.length).every(named)) {
      return "Something besides the entries named changed in deletedDayLogEntries.";
    }
  }
  return null;
}
