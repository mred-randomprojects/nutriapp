/**
 * The writes the terminal tools make, each one safe by construction:
 *   - before writing, the whole document is saved to ~/.nutriapp/backups/;
 *   - the write carries the document's update time as a precondition, so if
 *     the app saved in between, Firestore refuses it and nothing changes
 *     (the operation then starts over once, from a fresh read);
 *   - it checks, before sending and again on what Firestore stored, that the
 *     entries named are the only thing that changed.
 */
import { randomUUID } from "node:crypto";
import type { EntryContext, Food, NutritionValues } from "../src/types.js";
import { contextFromLabels } from "../src/entryFields.js";
import { onlyEntryAdded, profilesWithAddedEntry, profilesWithAddedValue, quickAddValue } from "../src/addEntry.js";
import { planDayChanges, type EntryEdit, type EntryRef } from "../src/dayEdit.js";
import {
  findFoods,
  foodEntryValue,
  foodsWithAddedFood,
  foodsWithUpdatedFood,
  type FoodNutrition,
  type FoodPatch,
  liveFoods,
  onlyListGrew,
  searchFoodNames,
  type FoodSearch,
  tombstonesWithDeleted,
} from "../src/foodsEdit.js";
import { dayView, profileEntryFields, type DayView } from "../src/dayView.js";
import {
  EstimateError,
  locateQuickAdd,
  onlyEntryChanged,
  profilesWithEstimate,
  type FsDocument,
  type FsValue,
} from "../src/estimateEntry.js";
import { PROFILE, StaleDocumentError, backupDoc, readDoc, writeFields } from "./firestore.js";

export interface WriteResult {
  /** The one entry (or food) written; the first one, when several were. */
  entryId: string;
  /** Every entry added or changed. */
  entryIds: string[];
  /** The entries deleted, by name, with the section they were in. */
  removed: { name: string; section: string | null }[];
  backup: string;
  day: DayView;
}

interface Planned {
  /** The top-level fields written, all in one write. */
  fields: Record<string, FsValue>;
  /** The entries added or changed; the operation's own id when omitted. */
  entryIds?: string[];
  /** The ids of the entries deleted. */
  removed?: string[];
  /** Null when `after` is exactly `before` plus the planned change. */
  check: (before: FsDocument, after: Record<string, FsValue>) => string | null;
}

async function writeVerified(entryId: string, date: string, plan: (doc: FsDocument) => Planned): Promise<WriteResult> {
  for (let attempt = 1; ; attempt++) {
    const doc = await readDoc();
    const planned = plan(doc);
    const problem = planned.check(doc, { ...doc.fields, ...planned.fields });
    if (problem != null) throw new EstimateError(`Refusing to write: ${problem}`);
    const backup = backupDoc(doc);
    let stored: FsDocument;
    try {
      stored = await writeFields(doc, planned.fields);
    } catch (error) {
      if (error instanceof StaleDocumentError && attempt < 2) continue;
      throw error;
    }
    const check = planned.check(doc, stored.fields);
    if (check != null) {
      throw new Error(`Written, but the stored document is not what was expected (${check}). Restore from ${backup} if needed.`);
    }
    const entryIds = planned.entryIds ?? [entryId];
    const old = planned.removed != null && planned.removed.length > 0 ? dayView(doc, PROFILE, date).entries : [];
    const removed = (planned.removed ?? []).map((id) => {
      const entry = old.find((e) => e.id === id);
      return { name: entry?.name ?? id, section: entry?.section ?? null };
    });
    return { entryId: entryIds[0] ?? entryId, entryIds, removed, backup, day: dayView(stored, PROFILE, date) };
  }
}

/** Answers by field label, as Claude passes them, turned into the entry's context keyed by field id. */
function contextFor(doc: FsDocument, byLabel: Record<string, unknown> | null): EntryContext | undefined {
  if (byLabel == null) return undefined;
  try {
    return contextFromLabels(profileEntryFields(doc, PROFILE), byLabel);
  } catch (error) {
    throw new EstimateError(error instanceof Error ? error.message : String(error));
  }
}

export interface AddMealInput {
  date: string;
  context: Record<string, unknown> | null;
  name: string;
  nutrition: NutritionValues;
  notes: string | null;
  section: string | null;
  planned: boolean;
  /** Keeps it as free text still to interpret, e.g. when moving one to another day. */
  freeText?: boolean;
}

export function addMeal(input: AddMealInput): Promise<WriteResult> {
  const id = randomUUID();
  return writeVerified(id, input.date, (doc) => {
    const entry = {
      id,
      name: input.name,
      nutrition: input.nutrition,
      notes: input.notes,
      budgeted: input.planned,
      freeText: input.freeText,
      context: contextFor(doc, input.context),
    };
    const { profiles, loc } = profilesWithAddedEntry(doc, PROFILE, input.date, entry, input.section);
    return { fields: { profiles }, check: (before, after) => onlyEntryAdded(before, after, loc, profiles) };
  });
}

export interface EstimateInput {
  date: string;
  entryId: string;
  nutrition: NutritionValues;
  notes: string | null;
  force: boolean;
}

/** The plan for an estimate, also used by the CLI's dry run. */
export function planEstimate(doc: FsDocument, input: EstimateInput): Planned {
  const loc = locateQuickAdd(doc, PROFILE, input.date, input.entryId, input.force);
  const profiles = profilesWithEstimate(doc, loc, input.nutrition, input.notes);
  return { fields: { profiles }, check: (before, after) => onlyEntryChanged(before, after, loc, profiles) };
}

export function estimateEntry(input: EstimateInput): Promise<WriteResult> {
  return writeVerified(input.entryId, input.date, (doc) => planEstimate(doc, input));
}

export async function showDay(date: string): Promise<DayView> {
  return dayView(await readDoc(), PROFILE, date);
}

export async function searchFoods(query: string): Promise<Food[]> {
  return findFoods(await readDoc(), query);
}

export interface FoodsSearch {
  /** One result per query, in order. */
  results: FoodSearch[];
  /** Every live food, for the names of combo ingredients. */
  all: Food[];
  day: DayView;
}

/** Several searches on one read, with the day they are for. */
export async function searchFoodsForDay(queries: ReadonlyArray<string>, date: string): Promise<FoodsSearch> {
  const doc = await readDoc();
  const all = liveFoods(doc);
  return { results: queries.map((q) => searchFoodNames(all, q)), all, day: dayView(doc, PROFILE, date) };
}

export interface AddFoodInput {
  name: string;
  imageUrl: string | null;
  nutrition: FoodNutrition;
}

/** Adds a food to Foods; the result's entryId is the new food's id. */
export function addFood(input: AddFoodInput, date: string): Promise<WriteResult> {
  const id = randomUUID();
  const food = { id, name: input.name, imageUrl: input.imageUrl, nutrition: input.nutrition, createdAt: new Date().toISOString() };
  return writeVerified(id, date, (doc) => {
    const foods = foodsWithAddedFood(doc, food);
    return { fields: { foods }, check: (before, after) => onlyListGrew(before, after, "foods", foods) };
  });
}

/** Changes a food in Foods the way the app's edit does; the result's entryId is the food's id. */
export function updateFood(foodId: string, patch: FoodPatch, date: string): Promise<WriteResult> {
  return writeVerified(foodId, date, (doc) => {
    const { value, replacedIndex } = foodsWithUpdatedFood(doc, foodId, patch);
    return { fields: { foods: value }, check: (before, after) => onlyListGrew(before, after, "foods", value, replacedIndex) };
  });
}

export interface LogFoodInput {
  date: string;
  context: Record<string, unknown> | null;
  foodId: string;
  grams: number | null;
  units: number | null;
  notes: string | null;
  section: string | null;
  planned: boolean;
}

export function logFood(input: LogFoodInput): Promise<WriteResult> {
  const id = randomUUID();
  return writeVerified(id, input.date, (doc) => {
    const food = liveFoods(doc).find((f) => f.id === input.foodId);
    if (food == null) throw new EstimateError(`No food with id ${input.foodId} in Foods.`);
    const value = foodEntryValue({
      id,
      food,
      grams: input.grams,
      units: input.units,
      notes: input.notes,
      budgeted: input.planned,
      context: contextFor(doc, input.context),
    });
    const { profiles, loc } = profilesWithAddedValue(doc, PROFILE, input.date, { id, value }, input.section);
    return { fields: { profiles }, check: (before, after) => onlyEntryAdded(before, after, loc, profiles) };
  });
}

/** Deletes a day-log entry the way the app does: a tombstone the app can undo. */
export function removeEntry(date: string, entryId: string): Promise<WriteResult> {
  return writeVerified(entryId, date, (doc) => {
    const { value, replacedIndex } = tombstonesWithDeleted(doc, PROFILE, date, entryId, new Date().toISOString());
    return {
      fields: { deletedDayLogEntries: value },
      entryIds: [],
      removed: [entryId],
      check: (before, after) => onlyListGrew(before, after, "deletedDayLogEntries", value, replacedIndex),
    };
  });
}

/** One component of a meal: a food by grams or units, or a one-off with its own nutrition. */
export type MealItem = { notes: string | null; planned: boolean } & (
  | { kind: "food"; foodId: string; grams: number | null; units: number | null }
  | { kind: "quick-add"; name: string; nutrition: NutritionValues }
);

export interface LogMealInput {
  date: string;
  section: string | null;
  context: Record<string, unknown> | null;
  items: ReadonlyArray<MealItem>;
  replaces: ReadonlyArray<EntryRef>;
}

/** Logs a whole meal and deletes what it replaces, in one write. */
export function logMeal(input: LogMealInput): Promise<WriteResult> {
  if (input.items.length === 0) throw new EstimateError("A meal needs at least one item.");
  const ids = input.items.map(() => randomUUID());
  return writeVerified(ids[0], input.date, (doc) => {
    const foods = new Map(liveFoods(doc).map((f) => [f.id as string, f]));
    const context = contextFor(doc, input.context);
    const missing = input.items.flatMap((i) => (i.kind === "food" && !foods.has(i.foodId) ? [i.foodId] : []));
    if (missing.length > 0) throw new EstimateError(`No food with id ${missing.join(", ")} in Foods; nothing was written.`);
    const add = input.items.map((item, i) => {
      const common = { id: ids[i], notes: item.notes, budgeted: item.planned, context };
      if (item.kind === "quick-add") return { id: ids[i], value: quickAddValue({ ...common, name: item.name, nutrition: item.nutrition }) };
      const food = foods.get(item.foodId);
      if (food == null) throw new EstimateError(`No food with id ${item.foodId} in Foods.`);
      return { id: ids[i], value: foodEntryValue({ ...common, food, grams: item.grams, units: item.units }) };
    });
    const plan = planDayChanges(
      doc, PROFILE, input.date, { add, section: input.section, replace: input.replaces, edit: [] }, new Date().toISOString(),
    );
    return { fields: plan.fields, entryIds: ids, removed: plan.removed.map((e) => e.id), check: plan.check };
  });
}

/** Changes entries of a day in place (planned or eaten, amount, notes, section), in one write. */
export function updateEntries(date: string, edits: ReadonlyArray<EntryEdit>): Promise<WriteResult> {
  return writeVerified("", date, (doc) => {
    const plan = planDayChanges(doc, PROFILE, date, { add: [], section: null, replace: [], edit: edits }, new Date().toISOString());
    return { fields: plan.fields, entryIds: plan.editedIds, check: plan.check };
  });
}
