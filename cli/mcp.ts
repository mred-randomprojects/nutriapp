/**
 * NutriApp as an MCP server (stdio), so Claude can log meals during a
 * conversation: show a day, add a quick-add with Claude's estimate, or fill in
 * (or correct) the estimate of one already logged. Every write goes through
 * cli/ops.ts: backup, update-time precondition, and a check that the one
 * entry is the only thing that changed. The app picks the change up the next
 * time its window gets the focus.
 *
 * It also searches Foods, adds a food to it (simple, per unit or combo, with
 * an image) or changes one, logs a food by grams or units,
 * and removes an entry the way the app's delete does (a tombstone). The usual
 * path is short: one search for every component (nutriapp_find_foods), one
 * write for the whole meal (nutriapp_log_meal) or for what changes in
 * entries already there (nutriapp_update_entries). Answers are short too:
 * what changed and the totals; the whole day only from nutriapp_show_day.
 *
 * Registered in Claude Code with scripts/mcp.sh (see the README). The
 * protocol is small enough to speak by hand: newline-delimited JSON-RPC 2.0
 * on stdin/stdout; stdout carries nothing else, so logs go to stderr.
 */
import { createInterface } from "node:readline";
import type { NutritionValues } from "../src/types.js";
import { sumViewEntries, type DayView, type DayViewEntry } from "../src/dayView.js";
import { currentLogDayKey } from "../src/logDay.js";
import { EstimateError } from "../src/estimateEntry.js";
import { cleanImageUrl, type FoodNutrition, type FoodPatch } from "../src/foodsEdit.js";
import { PROFILE } from "./firestore.js";
import type { Food } from "../src/types.js";
import type { EntryEdit } from "../src/dayEdit.js";
import {
  addFood,
  addMeal,
  estimateEntry,
  logFood,
  logMeal,
  removeEntry,
  searchFoods,
  searchFoodsForDay,
  showDay,
  updateEntries,
  updateFood,
  type MealItem,
  type WriteResult,
} from "./ops.js";

const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `Max's food log in NutriApp (profile "${PROFILE}"). When Max says what was eaten, log it; don't ask for numbers Max wouldn't know.
- A meal is one search and one write. First nutriapp_find_foods with queries: every component at once (["muslo", "fideos", "queso rallado", "nuez"]); its answer also lists the day's sections and what is planned in each, with ids, so nutriapp_show_day is not needed. Then nutriapp_log_meal with all the items, the section, and in replaces the planned entries the meal covers. It lands whole or not at all: after an error, nothing was written; fix it and send the whole meal again.
- Prefer Max's own Foods, by grams (or units). Mind how a food is weighed: names say "pesado crudo" / "pesado cocido"; pick the one that matches how Max weighed or estimated it.
- A component Max will eat again that isn't in Foods: add it with nutriapp_add_food (per 100 g, from a reliable source such as USDA or the product's label, cited back to Max), then log it with the rest. A one-off dish with no reusable parts: an item with a name and its own nutrition instead of a food_id, the portion in its name ("Ensalada de arroz y atún (250 g)") and the breakdown in notes.
- Days have sections (separators such as "Breakfast (07:00)", "LUNCH (12:30)", "Dinner (20:30)"): pass the one that fits as section.
- Entries marked planned are the day's plan, not food eaten; new meals Max reports are eaten (planned: false) unless Max is planning ahead.
- When Max ate something that is already planned, don't log it again: nutriapp_update_entries with planned: false turns it into eaten, several at once, with the real grams or units in the same call if they differ. It also fixes the amount, notes or section of any entry.
- A logged meal replaces the planned placeholders it covers in its section, without asking: the main protein replaces "Protein (placeholder)", the vegetables replace "Vegetables (placeholder)", and so on. Name them in replaces. Leave the planned items it doesn't cover (a coffee, a fruit) for Max to say whether they were eaten.
- If Max corrects a quick-add's nutrition, fix it with nutriapp_estimate_entry (replace: true). To redo an entry another way (a quick-add that should have been a food, a wrong food), nutriapp_log_meal with the new one and the old one's id in replaces; nutriapp_remove_entry only deletes. The app can undo both.
- Dates are YYYY-MM-DD in local time; omit date for today (until 04:00 "today" is still the day that is ending, as in the app).
- Foods are added the way Max's Food form adds them, with an image_url. A food with no known weight per unit (a supplement scoop, a restaurant dish) is per: "unit". A mix Max repeats in the same proportions (yogurt with nuts and seeds) is a combo: pass ingredients instead of nutrition, then log it by units; when Max reports that mix as separate parts, offer the combo. nutriapp_update_food changes a food (name, image, nutrition, unit size, ingredients) and every entry logged with it follows; use it to add a missing photo.
- Nutrition, in this order: the package label Max quotes; Open Food Facts (product: https://world.openfoodfacts.org/api/v2/product/<EAN>.json; search: https://search.openfoodfacts.org/search?q=<words>&fields=code,product_name,brands,nutriments,image_front_url), checking the product's photo is the one Max means (Gallo Oro comes in a bag and a "Selección" box, same values); USDA for generic foods. Tell Max the source.
- Photos that worked (Argentina): for a branded product, the supermarket's product photo from the VTEX catalog APIs, which return images[].imageUrl: https://www.carrefour.com.ar/api/catalog_system/pub/products/search?ft=<words>&_from=0&_to=7 and https://diaonline.supermercadosdia.com.ar/api/catalog_system/pub/products/search?ft=<words>&_from=0&_to=7 (drop the query string from the URL). Open Food Facts' image_front_url is a fallback; it is often missing for Argentine products. For a generic food (nuts, spinach, cooked rice), Wikimedia Commons, from https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch=<words>&prop=imageinfo&iiprop=url&iiurlwidth=500 or a Wikipedia article's prop=pageimages: use the upload.wikimedia.org 500px thumbnail (other widths answer 400), and skip lead images that show the plant, a painting or a PDF. When the brand is unknown, a generic photo of that food. Before saving, check the URL answers 200 with an image/ content type, and look at the image.
- Every write answers with what changed, its section and the day's totals; that is enough to report back. Call nutriapp_show_day only when Max asks about the day or an existing entry is needed. If the app had unsaved edits of that day, an entry can later show up at the end of the day (a sync issue): move it with nutriapp_update_entries (section).
- Entry fields: the profile can ask extra questions for each entry (nutriapp_find_foods with queries and nutriapp_show_day list them, e.g. Time, Place, Felt excessive, Binge, Context / feelings; Max uses them for the self-monitoring record of Fairburn's "Overcoming Binge Eating", which cares about when, where, how it felt and what was going on, not calories). When Max says any of that, pass it as context of the meal, which puts it on each of its entries (keyed by the field's label; times HH:MM; yes/no as true/false). Never invent answers Max didn't give.
- Entries marked text were typed as free-form text on the phone ("2 tostadas con palta y café, en casa, ansioso") to interpret later. Interpret each one: nutriapp_log_meal with its components, in the section where it sits, carrying what the text says about the fields as context (its logged-at time is when it was written), and the text entry's id in replaces. Ask Max only what can't be inferred.
- Photos: Max's iPhone photos are in a local Immich (~/Documents/Programming/fotos, ./fotos.py recientes|buscar|bajar). Meal photos help cross-check or estimate portions and times; photos with UUID names are saved from WhatsApp and often someone else's food, so never count them as Max's without asking.
- When these tools can't do what Max asks, say so and extend this server (cli/mcp.ts in the nutriapp repo) instead of working around it.`;

const nutritionProps = {
  calories: { type: "number", minimum: 0, description: "kcal of the whole portion" },
  protein: { type: "number", minimum: 0, description: "grams of protein" },
  saturated_fat: { type: "number", minimum: 0, description: "grams of saturated fat" },
  fiber: { type: "number", minimum: 0, description: "grams of fiber" },
};
const contextProp = {
  type: "object",
  description:
    'Answers to the profile\'s entry fields (listed by nutriapp_find_foods with queries, and nutriapp_show_day), keyed by field label: {"Time": "21:30", "Place": "home", "Felt excessive": true}. Only what Max said.',
  additionalProperties: { type: ["string", "boolean"] },
};
const dateProp = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "YYYY-MM-DD, local time; today when omitted" };

const foodNameProp = {
  type: "string",
  minLength: 1,
  description: "Name in the style of Max's foods, saying how it is weighed when that matters: Espinaca congelada (pesada congelada)",
};
const foodShapeProps = {
  image_url: { type: "string", description: "http(s) URL of a photo of the food, shown in the app's Foods list" },
  per: {
    type: "string",
    enum: ["100g", "unit"],
    description: '"100g" (default): calories etc. are per 100 g. "unit": they are per unit and the weight is unknown, so it is logged by units only.',
  },
  calories: { type: "number", minimum: 0, description: "kcal per 100 g (or per unit)" },
  protein: { type: "number", minimum: 0, description: "grams of protein per 100 g (or per unit)" },
  saturated_fat: { type: "number", minimum: 0, description: "grams of saturated fat per 100 g (or per unit)" },
  fiber: { type: "number", minimum: 0, description: "grams of fiber per 100 g (or per unit)" },
  grams_per_unit: {
    type: "number",
    minimum: 0,
    description: "For a per-100 g food: weight of one unit, when it comes in units (a yogurt cup, a bar), so it can also be logged by units. 0 removes it.",
  },
  ingredients: {
    type: "array",
    minItems: 1,
    description: "Makes it a combo: its nutrition is computed from these foods (not unit-only ones) at these grams, and one unit is the whole mix. Replaces the nutrition fields.",
    items: {
      type: "object",
      properties: {
        food_id: { type: "string", description: "An ingredient's id, from nutriapp_find_foods" },
        grams: { type: "number", exclusiveMinimum: 0, description: "Grams of it in one serving of the combo" },
      },
      required: ["food_id", "grams"],
      additionalProperties: false,
    },
  },
};

const TOOLS = [
  {
    name: "nutriapp_log_meal",
    description:
      "Logs a whole meal in one write: several items (foods by grams or units, or one-offs with their own nutrition), the section, and the planned entries they replace, which are deleted as the app does (it can undo it). All of it lands or none. The items take the place of what they replace, else go at the end of the section. Returns the new entries, the section's totals and the day's.",
    inputSchema: {
      type: "object",
      properties: {
        date: dateProp,
        section: { type: "string", description: 'Section label, matched ignoring case and accents, e.g. "lunch"; the end of the day when omitted' },
        items: {
          type: "array",
          minItems: 1,
          description: "What was eaten, in order. Each item is a food (food_id with grams or units) or a one-off (name with calories, protein, saturated_fat and fiber).",
          items: {
            type: "object",
            properties: {
              food_id: { type: "string", description: "The food's id, from nutriapp_find_foods" },
              grams: { type: "number", exclusiveMinimum: 0, description: "Grams eaten, weighed the way the food's name says" },
              units: { type: "number", exclusiveMinimum: 0, description: "Units eaten, for a food with a unit size or a unit-only food (instead of grams)" },
              name: { type: "string", minLength: 1, description: 'For a one-off only: what it was, with the portion: "Empanadas de carne x2 (180 g)"' },
              ...nutritionProps,
              notes: { type: "string", description: "Optional note on this item" },
              planned: { type: "boolean", description: "Overrides the meal's planned for this item" },
            },
            additionalProperties: false,
          },
        },
        replaces: {
          type: "array",
          items: { type: "string", minLength: 1 },
          description:
            'Entries this meal takes the place of: ids, or names of planned entries in the same section ("Protein (placeholder)"). Never Max\'s own eaten entries without Max asking.',
        },
        planned: { type: "boolean", description: "true when the meal is planned (budgeted), not eaten yet; default false" },
        context: contextProp,
      },
      required: ["items"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  },
  {
    name: "nutriapp_update_entries",
    description:
      "Changes entries already in a day, one or several in one write: planned to eaten (planned: false) or back, the amount, the notes, the section. Only the fields given change, and all the changes land or none. Returns the changed entries and the totals.",
    inputSchema: {
      type: "object",
      properties: {
        date: dateProp,
        entries: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              entry: { type: "string", minLength: 1, description: "The entry's id, or its name when only one entry of the day has it" },
              planned: { type: "boolean", description: "false: it was eaten. true: back to planned" },
              grams: { type: "number", exclusiveMinimum: 0, description: "New amount in grams (food entries)" },
              units: { type: "number", exclusiveMinimum: 0, description: "New amount in units (food entries), instead of grams" },
              notes: { type: "string", description: "Replaces the notes; an empty string removes them" },
              section: { type: "string", description: "Moves it to the end of this section" },
            },
            required: ["entry"],
            additionalProperties: false,
          },
        },
      },
      required: ["entries"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "nutriapp_show_day",
    description: "Shows one day of the log: its sections, every entry with its nutrition and id, and the totals eaten and planned against the goals.",
    inputSchema: { type: "object", properties: { date: dateProp }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "nutriapp_add_meal",
    description:
      "Logs a new quick-add entry (a one-off food with its own estimated nutrition) on a day, at the end of a section or of the day. Returns the new entry's id and the updated totals. For more than one thing, use nutriapp_log_meal.",
    inputSchema: {
      type: "object",
      properties: {
        date: dateProp,
        name: { type: "string", minLength: 1, description: 'What was eaten, with the portion: "Empanadas de carne x2 (180 g)"' },
        ...nutritionProps,
        notes: { type: "string", description: "How the estimate was made: ingredients, grams assumed, sources" },
        section: { type: "string", description: 'Section label to add it under, matched ignoring case and accents, e.g. "lunch" or "Dinner"' },
        planned: { type: "boolean", description: "true for a planned (budgeted) item not eaten yet; default false" },
        context: contextProp,
      },
      required: ["name", "calories", "protein", "saturated_fat", "fiber"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "nutriapp_estimate_entry",
    description:
      "Sets the nutrition of an existing quick-add entry: one logged in the app with just a name, to estimate later, or (with replace: true) one whose estimate needs correcting. Food-database entries can't be changed here.",
    inputSchema: {
      type: "object",
      properties: {
        date: dateProp,
        entry_id: { type: "string", description: "The entry's id, from nutriapp_show_day" },
        ...nutritionProps,
        notes: { type: "string", description: "Replaces the entry's notes when given" },
        replace: { type: "boolean", description: "Allow overwriting an entry that already has calories; default false" },
      },
      required: ["entry_id", "calories", "protein", "saturated_fat", "fiber"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "nutriapp_find_foods",
    description:
      "Searches Max's Foods (the food database) by name, ignoring case, accents, and singular or plural (\"nuez\" finds \"Nueces\"); when no name has every word it gives the closest ones, saying so. Pass queries with every component of a meal at once: the answer also has the day's sections and planned entries, with ids, which is all nutriapp_log_meal needs. Shows each food's id, nutrition, unit size and combo ingredients.",
    inputSchema: {
      type: "object",
      properties: {
        queries: {
          type: "array",
          minItems: 1,
          items: { type: "string", minLength: 1 },
          description: 'One search per food, all in one call: ["muslo", "fideos", "queso rallado", "nuez"]',
        },
        date: { ...dateProp, description: "With queries: the day whose sections and planned entries to list; today when omitted" },
        query: { type: "string", description: 'A single search, without the day: "arroz" or "yogur serenisima"; empty lists every food' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "nutriapp_add_food",
    description:
      "Adds a food to Foods, as the app's Food form does: a simple food with its nutrition per 100 g (or per unit), or a combo of other foods by grams, with an optional image. Refuses a name Foods already has. Returns the new food's id.",
    inputSchema: {
      type: "object",
      properties: { name: foodNameProp, ...foodShapeProps },
      required: ["name"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "nutriapp_update_food",
    description:
      "Changes a food in Foods as the app's edit does: only the fields given change, and every entry logged with it follows. Nutrition values go all four together (per 100 g, or per unit with per: \"unit\"); ingredients replace a combo's mix or turn a food into a combo.",
    inputSchema: {
      type: "object",
      properties: {
        food_id: { type: "string", description: "The food's id, from nutriapp_find_foods" },
        name: foodNameProp,
        ...foodShapeProps,
        image_url: { type: "string", description: "http(s) URL of a photo of the food; an empty string removes the image" },
      },
      required: ["food_id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: "nutriapp_log_food",
    description:
      "Logs a food from Foods on a day, by grams or by units, at the end of a section or of the day. Returns the new entry's id and the updated totals. For more than one thing, use nutriapp_log_meal.",
    inputSchema: {
      type: "object",
      properties: {
        date: dateProp,
        food_id: { type: "string", description: "The food's id, from nutriapp_find_foods" },
        grams: { type: "number", exclusiveMinimum: 0, description: "Grams eaten, weighed the way the food's name says" },
        units: { type: "number", exclusiveMinimum: 0, description: "Units eaten, for a food with a unit size or a unit-only food (instead of grams)" },
        notes: { type: "string", description: "Optional note on the entry" },
        section: { type: "string", description: 'Section label to add it under, matched ignoring case and accents, e.g. "lunch" or "Dinner"' },
        planned: { type: "boolean", description: "true for a planned (budgeted) item not eaten yet; default false" },
        context: contextProp,
      },
      required: ["food_id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "nutriapp_remove_entry",
    description:
      "Removes an entry from a day the way the app's delete does (a deletion the app can undo). Use it to replace an entry logged the wrong way, never on Max's own entries without Max asking.",
    inputSchema: {
      type: "object",
      properties: { date: dateProp, entry_id: { type: "string", description: "The entry's id, from nutriapp_show_day" } },
      required: ["entry_id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  },
];

type Args = Record<string, unknown>;

function optString(args: Args, key: string): string | null {
  const v = args[key];
  if (v == null) return null;
  if (typeof v !== "string") throw new EstimateError(`${key} must be a string.`);
  return v;
}

function reqString(args: Args, key: string): string {
  const v = optString(args, key);
  if (v == null || v.trim().length === 0) throw new EstimateError(`${key} is required.`);
  return v;
}

function objectArg(args: Args, key: string): Record<string, unknown> | null {
  const v = args[key];
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) throw new EstimateError(`${key} must be an object.`);
  return Object.fromEntries(Object.entries(v));
}

function bool(args: Args, key: string): boolean {
  const v = args[key];
  if (v == null) return false;
  if (typeof v !== "boolean") throw new EstimateError(`${key} must be true or false.`);
  return v;
}

function grams(args: Args, key: string): number {
  const v = args[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new EstimateError(`${key} must be a number ≥ 0.`);
  return v;
}

function optAmount(args: Args, key: string): number | null {
  return args[key] == null ? null : grams(args, key);
}

function nutrition(args: Args): NutritionValues {
  return {
    calories: grams(args, "calories"),
    protein: grams(args, "protein"),
    saturatedFat: grams(args, "saturated_fat"),
    fiber: grams(args, "fiber"),
  };
}

function dateArg(args: Args): string {
  return optString(args, "date") ?? currentLogDayKey();
}

const NUTRITION_KEYS = ["calories", "protein", "saturated_fat", "fiber"];

function ingredientsArg(args: Args): { foodId: string; grams: number }[] | null {
  const v = args.ingredients;
  if (v == null) return null;
  if (!Array.isArray(v)) throw new EstimateError("ingredients must be a list.");
  return v.map((item: unknown) => {
    if (!isRecord(item)) throw new EstimateError("Each ingredient needs a food_id and grams.");
    return { foodId: reqString(item, "food_id"), grams: grams(item, "grams") };
  });
}

/**
 * The nutrition the arguments describe, or null when they don't touch it.
 * `existing` is the food being updated (null when adding one): with it,
 * grams_per_unit alone keeps its per-100 g values.
 */
function foodNutritionArg(args: Args, existing: Food | null): FoodNutrition | null {
  const ingredients = ingredientsArg(args);
  const hasValues = NUTRITION_KEYS.some((k) => args[k] != null);
  const per = optString(args, "per");
  if (per != null && per !== "100g" && per !== "unit") throw new EstimateError('per must be "100g" or "unit".');
  const unitSize = optAmount(args, "grams_per_unit");
  if (ingredients != null) {
    if (hasValues || per != null || unitSize != null) {
      throw new EstimateError("A combo's nutrition and unit size come from its ingredients: pass ingredients alone.");
    }
    return { kind: "combo", ingredients };
  }
  if (per === "unit") {
    if (unitSize != null) throw new EstimateError("A per-unit food has no known weight: leave grams_per_unit out.");
    if (!hasValues) throw new EstimateError("Pass calories, protein, saturated_fat and fiber per unit.");
    return { kind: "perUnit", perUnit: nutrition(args) };
  }
  const gramsPerUnit = unitSize === 0 ? null : unitSize;
  if (hasValues) {
    const keep = existing != null && existing.ingredients == null && existing.nutritionPerUnit == null ? existing.gramsPerUnit : null;
    return { kind: "per100g", per100g: nutrition(args), gramsPerUnit: unitSize == null ? keep : gramsPerUnit };
  }
  if (unitSize != null) {
    if (existing == null || existing.ingredients != null || existing.nutritionPerUnit != null) {
      throw new EstimateError("grams_per_unit alone only changes a food with nutrition per 100 g.");
    }
    return { kind: "per100g", per100g: existing.nutritionPer100g, gramsPerUnit };
  }
  if (per != null) throw new EstimateError("Pass calories, protein, saturated_fat and fiber with per.");
  return null;
}

function recordList(args: Args, key: string): Args[] {
  const v = args[key];
  if (!Array.isArray(v) || v.length === 0) throw new EstimateError(`${key} must be a list with at least one item.`);
  return v.map((item: unknown) => {
    if (!isRecord(item)) throw new EstimateError(`Each of ${key} must be an object.`);
    return item;
  });
}

function stringList(args: Args, key: string): string[] {
  const v = args[key];
  if (v == null) return [];
  if (!Array.isArray(v)) throw new EstimateError(`${key} must be a list.`);
  return v.map((item: unknown) => {
    if (typeof item !== "string" || item.trim().length === 0) throw new EstimateError(`Each of ${key} must be a non-empty string.`);
    return item;
  });
}

/** The keys a client that skips the schema could misspell: silently ignoring one would log something else. */
function onlyKeys(args: Args, allowed: ReadonlyArray<string>, what: string): void {
  const unknown = Object.keys(args).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) throw new EstimateError(`${what} has no ${unknown.join(", ")}; it takes ${allowed.join(", ")}. Nothing was written.`);
}

function mealItem(item: Args, mealPlanned: boolean): MealItem {
  onlyKeys(item, ["food_id", "grams", "units", "name", ...NUTRITION_KEYS, "notes", "planned"], "An item");
  const common = { notes: optString(item, "notes"), planned: item.planned == null ? mealPlanned : bool(item, "planned") };
  const foodId = optString(item, "food_id");
  if (foodId == null) {
    if (item.grams != null || item.units != null) throw new EstimateError("grams and units go with a food_id; a one-off's portion goes in its name.");
    return { ...common, kind: "quick-add", name: reqString(item, "name"), nutrition: nutrition(item) };
  }
  if (item.name != null || NUTRITION_KEYS.some((k) => item[k] != null)) {
    throw new EstimateError("An item is either a food (food_id) or a one-off (name and nutrition), not both.");
  }
  return { ...common, kind: "food", foodId, grams: optAmount(item, "grams"), units: optAmount(item, "units") };
}

function entryEdit(item: Args): EntryEdit {
  onlyKeys(item, ["entry", "planned", "grams", "units", "notes", "section"], "A change");
  const edit: EntryEdit = { entry: reqString(item, "entry") };
  if (item.planned != null) edit.planned = bool(item, "planned");
  if (item.grams != null) edit.grams = grams(item, "grams");
  if (item.units != null) edit.units = grams(item, "units");
  const notes = optString(item, "notes");
  if (notes != null) edit.notes = notes;
  if (item.section != null) edit.section = reqString(item, "section");
  return edit;
}

const fmt = (v: NutritionValues) => `${v.calories} kcal · P ${v.protein} g · SatF ${v.saturatedFat} g · Fib ${v.fiber} g`;

/** An ISO time as "YYYY-MM-DD HH:MM" in this machine's local time (Max's). */
function localDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function entryLine(e: DayViewEntry): string {
  const tags = [e.kind, e.planned ? "planned" : null].filter((t) => t != null).join(", ");
  const amount = e.amount != null ? ` — ${e.amount}` : "";
  const values = e.kind === "text" ? "to interpret" : e.nutrition != null ? fmt(e.nutrition) : "nutrition unknown";
  return `- ${e.name}${amount}: ${values} [${tags}] id=${e.id}`;
}

function renderDay(day: DayView): string {
  const lines = [`${day.date} (${day.profile})${day.signedOff != null ? ` — signed off: ${day.signedOff}` : ""}`];
  if (day.entryFields.length > 0) {
    lines.push(`Entry fields: ${day.entryFields.map((f) => `${f.label} (${f.kind})`).join(", ")}`);
  }
  if (day.entries.length === 0 && day.sections.length === 0) lines.push("Nothing logged.");
  let section: string | null | undefined;
  const sectionsShown = new Set<string>();
  for (const e of day.entries) {
    if (e.section !== section) {
      section = e.section;
      if (section != null) {
        lines.push(`\n## ${section}`);
        sectionsShown.add(section);
      }
    }
    lines.push(entryLine(e));
    if (e.context != null) lines.push(`  fields: ${e.context}`);
    if (e.loggedAt != null) {
      const late = e.eatenEarlier ? " (eaten earlier, logged late)" : " (when it was written down; when it was eaten, only if a time field says so)";
      lines.push(`  logged at: ${localDateTime(e.loggedAt)}${late}`);
    }
    if (e.notes != null) lines.push(`  notes: ${e.notes}`);
  }
  const empty = day.sections.filter((s) => !sectionsShown.has(s));
  if (empty.length > 0) lines.push(`\nEmpty sections: ${empty.join(", ")}`);
  lines.push(`\nEaten: ${fmt(day.eaten)}`);
  lines.push(`Planned, not eaten yet: ${fmt(day.planned)}`);
  if (day.goals != null) lines.push(`Goals: ${fmt(day.goals)}`);
  return lines.join("\n");
}

/** The image as text: photos added in the app are whole base64 files, never worth printing. */
function imageText(url: string | null): string {
  if (url == null) return "none";
  return /^https?:/i.test(url) ? url : "a photo stored in the app";
}

/** A food in one line, for a search of several. */
function foodLine(food: Food, byId: Map<string, Food>): string {
  const parts =
    food.nutritionPerUnit != null ? [`${fmt(food.nutritionPerUnit)} per unit (units only)`] : [`${fmt(food.nutritionPer100g)} per 100 g`];
  if (food.gramsPerUnit != null) parts.push(`1 unit = ${food.gramsPerUnit} g`);
  if (food.ingredients != null) {
    parts.push(`combo of ${food.ingredients.map((i) => `${byId.get(i.foodId)?.name ?? i.foodId} ${i.grams} g`).join(" + ")}`);
  }
  if (food.imageUrl == null) parts.push("no image");
  return `- ${food.name}: ${parts.join("; ")} id=${food.id}`;
}

const MAX_PER_QUERY = 10;

async function renderFoodSearches(queries: string[], date: string): Promise<string> {
  const { results, all, day } = await searchFoodsForDay(queries, date);
  const byId = new Map(all.map((f) => [f.id as string, f]));
  const blocks = results.map(({ foods, closest }, i) => {
    const query = `"${queries[i]}"`;
    if (foods.length === 0) return `${query}: nothing in Foods.`;
    const more = foods.length > MAX_PER_QUERY ? `\n  and ${foods.length - MAX_PER_QUERY} more: add a word to narrow it` : "";
    const head = closest ? `${query}: no food has every word; the closest:` : `${query}:`;
    return `${head}\n${foods.slice(0, MAX_PER_QUERY).map((f) => foodLine(f, byId)).join("\n")}${more}`;
  });
  const plan = day.sections.map((section) => {
    const planned = day.entries.filter((e) => e.section === section && e.planned);
    return `- ${section}: ${planned.map((e) => `${e.name}${e.amount != null ? ` ${e.amount}` : ""} id=${e.id}`).join("; ") || "nothing planned"}`;
  });
  blocks.push(plan.length > 0 ? `Sections of ${day.date} and what is planned in each:\n${plan.join("\n")}` : `${day.date} has no sections.`);
  const loose = day.entries.filter((e) => e.section == null && e.planned);
  if (loose.length > 0) blocks.push(`Planned outside any section: ${loose.map((e) => `${e.name} id=${e.id}`).join("; ")}`);
  if (day.entryFields.length > 0) blocks.push(`Entry fields: ${day.entryFields.map((f) => `${f.label} (${f.kind})`).join(", ")}`);
  return blocks.join("\n\n");
}

function renderFood(food: Food, byId: Map<string, Food>): string {
  const lines = [`- ${food.name} id=${food.id}`];
  if (food.ingredients != null) {
    const parts = food.ingredients.map((i) => `${byId.get(i.foodId)?.name ?? i.foodId} ${i.grams} g`).join(" + ");
    lines.push(`  combo: ${parts}`);
    lines.push(`  per 100 g: ${fmt(food.nutritionPer100g)}`);
  } else if (food.nutritionPerUnit != null) {
    lines.push(`  per unit (units only): ${fmt(food.nutritionPerUnit)}`);
  } else {
    lines.push(`  per 100 g: ${fmt(food.nutritionPer100g)}`);
  }
  if (food.gramsPerUnit != null) lines.push(`  1 unit = ${food.gramsPerUnit} g`);
  lines.push(`  image: ${imageText(food.imageUrl)}`);
  return lines.join("\n");
}

async function renderFoods(query: string): Promise<string> {
  const foods = await searchFoods(query);
  const all = query.trim().length === 0 ? foods : await searchFoods("");
  const byId = new Map(all.map((f) => [f.id as string, f]));
  if (foods.length === 0) return `No food in Foods matches "${query}".`;
  return foods.map((f) => renderFood(f, byId)).join("\n");
}

async function renderFoodById(foodId: string): Promise<string> {
  const all = await searchFoods("");
  const food = all.find((f) => f.id === foodId);
  if (food == null) return `Food ${foodId} not found after the write.`;
  return renderFood(food, new Map(all.map((f) => [f.id as string, f])));
}

/** What a write changed, its sections' totals and the day's; never the whole day. */
function renderWrite(verb: string, result: WriteResult): string {
  const { day } = result;
  const changed = day.entries.filter((e) => result.entryIds.includes(e.id));
  const lines = [`${verb} on ${day.date}; verified in the cloud.`];
  for (const e of changed) {
    lines.push(entryLine(e));
    if (e.context != null) lines.push(`  fields: ${e.context}`);
    if (e.notes != null) lines.push(`  notes: ${e.notes}`);
  }
  if (result.removed.length > 0) lines.push(`Removed: ${result.removed.map((r) => r.name).join(", ")}`);
  for (const section of new Set([...changed, ...result.removed].map((e) => e.section))) {
    if (section == null) continue;
    const inside = day.entries.filter((e) => e.section === section);
    lines.push(`${section}: eaten ${fmt(sumViewEntries(inside, false))}; planned ${fmt(sumViewEntries(inside, true))}`);
  }
  lines.push(`Day: eaten ${fmt(day.eaten)}; planned ${fmt(day.planned)}${day.goals != null ? `; goals ${fmt(day.goals)}` : ""}`);
  return lines.join("\n");
}

async function callTool(name: string, args: Args): Promise<string> {
  switch (name) {
    case "nutriapp_show_day":
      return renderDay(await showDay(dateArg(args)));
    case "nutriapp_add_meal":
      return renderWrite(
        "Added",
        await addMeal({
          date: dateArg(args),
          name: reqString(args, "name"),
          nutrition: nutrition(args),
          notes: optString(args, "notes"),
          section: optString(args, "section"),
          planned: bool(args, "planned"),
          context: objectArg(args, "context"),
        }),
      );
    case "nutriapp_estimate_entry":
      return renderWrite(
        "Estimate saved",
        await estimateEntry({
          date: dateArg(args),
          entryId: reqString(args, "entry_id"),
          nutrition: nutrition(args),
          notes: optString(args, "notes"),
          force: bool(args, "replace"),
        }),
      );
    case "nutriapp_log_meal":
      onlyKeys(args, ["date", "section", "items", "replaces", "planned", "context"], "nutriapp_log_meal");
      return renderWrite(
        "Logged",
        await logMeal({
          date: dateArg(args),
          section: optString(args, "section"),
          context: objectArg(args, "context"),
          items: recordList(args, "items").map((item) => mealItem(item, bool(args, "planned"))),
          replaces: stringList(args, "replaces"),
        }),
      );
    case "nutriapp_update_entries":
      return renderWrite("Updated", await updateEntries(dateArg(args), recordList(args, "entries").map(entryEdit)));
    case "nutriapp_find_foods": {
      const queries = stringList(args, "queries");
      if (queries.length === 0) return renderFoods(optString(args, "query") ?? "");
      const query = optString(args, "query");
      return renderFoodSearches(query != null && query.trim().length > 0 ? [...queries, query] : queries, dateArg(args));
    }
    case "nutriapp_add_food": {
      const foodNutrition = foodNutritionArg(args, null);
      if (foodNutrition == null) throw new EstimateError("Pass the nutrition (calories, protein, saturated_fat, fiber) or ingredients.");
      const result = await addFood(
        { name: reqString(args, "name"), imageUrl: cleanImageUrl(optString(args, "image_url")), nutrition: foodNutrition },
        dateArg(args),
      );
      return `Added to Foods with id ${result.entryId}; verified in the cloud. Log it with nutriapp_log_meal.\nBackup of the document before the change: ${result.backup}\n\n${await renderFoodById(result.entryId)}`;
    }
    case "nutriapp_update_food": {
      const foodId = reqString(args, "food_id");
      const existing = (await searchFoods("")).find((f) => f.id === foodId) ?? null;
      if (existing == null) throw new EstimateError(`No food with id ${foodId} in Foods.`);
      const patch: FoodPatch = {};
      const name = optString(args, "name");
      if (name != null) patch.name = name;
      const imageUrl = optString(args, "image_url");
      if (imageUrl != null) patch.imageUrl = cleanImageUrl(imageUrl);
      const foodNutrition = foodNutritionArg(args, existing);
      if (foodNutrition != null) patch.nutrition = foodNutrition;
      const result = await updateFood(foodId, patch, dateArg(args));
      return `Updated in Foods; verified in the cloud. The app shows it the next time its window gets the focus.\nBackup of the document before the change: ${result.backup}\n\n${await renderFoodById(foodId)}`;
    }
    case "nutriapp_log_food":
      return renderWrite(
        "Logged",
        await logFood({
          date: dateArg(args),
          foodId: reqString(args, "food_id"),
          grams: optAmount(args, "grams"),
          units: optAmount(args, "units"),
          notes: optString(args, "notes"),
          section: optString(args, "section"),
          planned: bool(args, "planned"),
          context: objectArg(args, "context"),
        }),
      );
    case "nutriapp_remove_entry":
      return renderWrite("Removed", await removeEntry(dateArg(args), reqString(args, "entry_id")));
    default:
      throw new EstimateError(`Unknown tool ${name}.`);
  }
}

type Id = string | number;
interface Request {
  jsonrpc: "2.0";
  id?: Id;
  method: string;
  params?: Args;
}

function send(message: object): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function isRecord(v: unknown): v is Args {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

async function handle(req: Request): Promise<void> {
  const reply = (result: object) => {
    if (req.id != null) send({ jsonrpc: "2.0", id: req.id, result });
  };
  const fail = (code: number, message: string) => {
    if (req.id != null) send({ jsonrpc: "2.0", id: req.id, error: { code, message } });
  };
  switch (req.method) {
    case "initialize": {
      const asked = req.params?.protocolVersion;
      const version = typeof asked === "string" && SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0];
      reply({
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "nutriapp", version: "1.1.0" },
        instructions: INSTRUCTIONS,
      });
      return;
    }
    case "ping":
      reply({});
      return;
    case "tools/list":
      reply({ tools: TOOLS });
      return;
    case "tools/call": {
      const name = req.params?.name;
      const args = req.params?.arguments ?? {};
      if (typeof name !== "string" || !isRecord(args)) {
        fail(-32602, "tools/call needs a name and an arguments object.");
        return;
      }
      try {
        reply({ content: [{ type: "text", text: await callTool(name, args) }] });
      } catch (error) {
        const message = (error instanceof Error ? error.message : String(error)).replace("pass --force", "pass replace: true");
        console.error(`[nutriapp] ${name} failed: ${message}`);
        reply({ content: [{ type: "text", text: message }], isError: true });
      }
      return;
    }
    default:
      if (req.method.startsWith("notifications/")) return;
      fail(-32601, `Method not found: ${req.method}`);
  }
}

const inFlight = new Set<Promise<void>>();
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (line.trim().length === 0) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  if (!isRecord(parsed) || typeof parsed.method !== "string") return; // a response or junk: nothing to answer
  const req: Request = {
    jsonrpc: "2.0",
    id: typeof parsed.id === "string" || typeof parsed.id === "number" ? parsed.id : undefined,
    method: parsed.method,
    params: isRecord(parsed.params) ? parsed.params : undefined,
  };
  const job = handle(req)
    .catch((error: unknown) => console.error("[nutriapp]", error))
    .finally(() => inFlight.delete(job));
  inFlight.add(job);
});
// The client closing stdin ends the server, but never in the middle of a write.
rl.on("close", () => {
  void Promise.allSettled([...inFlight]).then(() => process.exit(0));
});
