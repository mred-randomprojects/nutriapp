import { test } from "node:test";
import assert from "node:assert/strict";
import { onlyDayChanged, planDayChanges, type DayChanges } from "./dayEdit.js";
import { dayView, sumViewEntries } from "./dayView.js";
import { EstimateError, arrayValues, mapFields, str, type FsDocument, type FsValue } from "./estimateEntry.js";
import { findFoods, foodEntryValue, liveFoods, searchFoodNames } from "./foodsEdit.js";

const s = (v: string): FsValue => ({ stringValue: v });
const n = (v: number): FsValue => (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v });
const yes: FsValue = { booleanValue: true };
const nul: FsValue = { nullValue: null };
const map = (fields: Record<string, FsValue>): FsValue => ({ mapValue: { fields } });
const arr = (values: FsValue[]): FsValue => ({ arrayValue: { values } });
const nut = (c: number) => map({ calories: n(c), protein: n(10), saturatedFat: n(1), fiber: n(2) });
const food = (id: string, name: string, extra: Record<string, FsValue> = {}) =>
  map({ id: s(id), name: s(name), imageUrl: nul, nutritionPer100g: nut(100), nutritionPerUnit: nul, gramsPerUnit: nul, ingredients: nul, createdAt: s("x"), ...extra });
const sep = (id: string, label: string) => map({ type: s("separator"), id: s(id), label: s(label) });
const entry = (id: string, foodId: string, grams: number, extra: Record<string, FsValue> = {}) =>
  map({ id: s(id), foodId: s(foodId), grams: { doubleValue: grams }, ...extra });

const DAY = "2026-11-04";
const NOW = "2026-11-04T16:00:00.000Z";

function doc(): FsDocument {
  return {
    name: "x",
    updateTime: "2026-11-04T14:00:00Z",
    fields: {
      activeProfileId: s("me"),
      foods: arr([
        food("prot", "Protein (placeholder)"),
        food("veg", "Vegetables (placeholder)"),
        food("muslo", "Muslo", { gramsPerUnit: n(89) }),
        food("nueces", "Nueces"),
        food("cafe", "Café con leche (at home)"),
        food("crea", "Creatina", { nutritionPerUnit: nut(0) }),
      ]),
      deletedFoods: arr([]),
      deletedProfiles: arr([]),
      deletedDayLogEntries: arr([
        map({ profileId: s("me"), date: s(DAY), entryId: s("gone"), deletedAt: s("2026-11-04T10:00:00Z") }),
        map({ profileId: s("me"), date: s(DAY), entryId: s("lv"), deletedAt: s("2026-11-04T10:00:00Z"), restoredAt: s("2026-11-04T11:00:00Z") }),
      ]),
      profiles: arr([
        map({ id: s("other"), name: s("Marisol"), dayLogs: arr([map({ date: s(DAY), entries: arr([entry("z", "muslo", 1)]) })]) }),
        map({
          id: s("me"),
          name: s("Me"),
          unknownField: { doubleValue: 5 },
          dayLogs: arr([
            map({ date: s("2026-11-03"), entries: arr([entry("y1", "muslo", 100)]) }),
            map({
              date: s(DAY),
              weightKg: { doubleValue: 80 },
              entries: arr([
                sep("b", "Breakfast (07:00)"),
                entry("bc", "cafe", 35),
                sep("l", "LUNCH (12:30)"),
                entry("lp", "prot", 175, { isBudgeted: yes }),
                entry("gone", "prot", 1, { isBudgeted: yes }),
                entry("lv", "veg", 250, { isBudgeted: yes }),
                entry("lc", "cafe", 35, { isBudgeted: yes, notes: s("con canela"), keep: { doubleValue: 3 } }),
                sep("d", "Dinner (20:30)"),
                entry("dp", "prot", 175, { isBudgeted: yes }),
                entry("dk", "crea", 0, { units: n(5), isBudgeted: yes }),
                map({ type: s("quick-add"), id: s("q"), name: s("Sopa"), nutrition: nut(80) }),
              ]),
            }),
          ]),
        }),
      ]),
    },
  };
}

function newEntry(d: FsDocument, id: string, foodId: string, grams: number) {
  const f = liveFoods(d).find((x) => x.id === foodId);
  assert.ok(f != null);
  return { id, value: foodEntryValue({ id, food: f, grams, units: null, notes: null, budgeted: false }) };
}

/** Plans the change, checks it passes its own verification, and returns the document it leaves. */
function apply(d: FsDocument, changes: Partial<DayChanges>, date = DAY) {
  const untouched = JSON.stringify(d);
  const plan = planDayChanges(d, "Me", date, { add: [], section: null, replace: [], edit: [], ...changes }, NOW);
  const after: FsDocument = { ...d, fields: { ...d.fields, ...plan.fields } };
  assert.equal(plan.check(d, after.fields), null);
  assert.equal(JSON.stringify(d), untouched);
  return { plan, after, view: dayView(after, "Me", date) };
}
const inSection = (v: ReturnType<typeof dayView>, label: string) => v.entries.filter((e) => e.section === label).map((e) => e.id);
const rawEntry = (d: FsDocument, id: string) => {
  const me = mapFields((arrayValues(d.fields.profiles) ?? [])[1]) ?? {};
  return (arrayValues(me.dayLogs) ?? []).flatMap((x) => arrayValues(mapFields(x)?.entries) ?? []).map((e) => mapFields(e) ?? {}).find((e) => str(e.id) === id);
};

test("a meal goes in whole, in the place of the planned entries it replaces", () => {
  const d = doc();
  const add = [newEntry(d, "n1", "muslo", 89), newEntry(d, "n2", "nueces", 20)];
  const { plan, view } = apply(d, { add, section: "lunch", replace: ["protein (placeholder)", "lv"] });
  assert.deepEqual(Object.keys(plan.fields).sort(), ["deletedDayLogEntries", "profiles"]);
  assert.deepEqual(inSection(view, "LUNCH (12:30)"), ["n1", "n2", "lc"]);
  assert.deepEqual(inSection(view, "Dinner (20:30)"), ["dp", "dk", "q"]);
  assert.deepEqual(plan.removed.map((e) => e.id), ["lp", "lv"]);
  const lunch = view.entries.filter((e) => e.section === "LUNCH (12:30)");
  assert.equal(sumViewEntries(lunch, false).calories, 109);
  assert.equal(sumViewEntries(lunch, true).calories, 35);
});

test("without anything to replace, a meal goes at the end of its section, or of the day", () => {
  const d = doc();
  const add = [newEntry(d, "n1", "muslo", 89)];
  assert.deepEqual(inSection(apply(d, { add, section: "lunch" }).view, "LUNCH (12:30)"), ["lp", "lv", "lc", "n1"]);
  assert.deepEqual(inSection(apply(d, { add }).view, "Dinner (20:30)"), ["dp", "dk", "q", "n1"]);
  // Something replaced in another section does not drag the meal there.
  assert.deepEqual(inSection(apply(d, { add, section: "lunch", replace: ["dp"] }).view, "LUNCH (12:30)"), ["lp", "lv", "lc", "n1"]);
});

test("a day with no log yet takes a meal without a section, and nothing else", () => {
  const d = doc();
  const add = [newEntry(d, "n1", "muslo", 89), newEntry(d, "n2", "nueces", 20)];
  assert.deepEqual(apply(d, { add }, "2026-11-05").view.entries.map((e) => e.id), ["n1", "n2"]);
  assert.throws(() => apply(d, { add, section: "lunch" }, "2026-11-05"), /no sections/);
  assert.throws(() => apply(d, { add, replace: ["lp"] }, "2026-11-05"), /no entry to replace/);
});

test("one bad part refuses the whole meal", () => {
  const d = doc();
  const add = [newEntry(d, "n1", "muslo", 89)];
  assert.throws(() => apply(d, { add, section: "lunch", replace: ["lp", "Frutas"] }), /No planned entry of "lunch" matches "Frutas".*id=lp/);
  assert.throws(() => apply(d, { add, section: "breakfast", replace: ["Café"] }), /No planned entry/); // the eaten one is not up for replacing by name
  assert.throws(() => apply(d, { add, replace: ["Protein (placeholder)"] }), /More than one planned entry/);
  assert.throws(() => apply(d, { add, section: "lunch", replace: ["lp", "protein"] }), /named twice/);
  assert.throws(() => apply(d, { add, section: "lunch", replace: ["gone"] }), EstimateError);
  assert.throws(() => apply(d, { add, section: "merienda" }), /No section matches/);
});

test("planned entries become eaten in place, several at once, with a new amount in the same step", () => {
  const { after, view, plan } = apply(doc(), { edit: [{ entry: "lc", planned: false, grams: 50 }, { entry: "Creatina", planned: false }] });
  assert.deepEqual(plan.editedIds, ["lc", "dk"]);
  assert.deepEqual(Object.keys(plan.fields), ["profiles"]);
  assert.deepEqual(inSection(view, "LUNCH (12:30)"), ["lp", "lv", "lc"]);
  assert.deepEqual(rawEntry(after, "lc"), { id: s("lc"), foodId: s("cafe"), grams: n(50), notes: s("con canela"), keep: { doubleValue: 3 } });
  assert.deepEqual(rawEntry(after, "dk"), { id: s("dk"), foodId: s("crea"), grams: { doubleValue: 0 }, units: n(5) });
  // By name, marking as eaten looks only at what is planned: lunch's coffee, not breakfast's.
  assert.deepEqual(apply(doc(), { edit: [{ entry: "café", planned: false }] }).plan.editedIds, ["lc"]);
});

test("edits amount by units, notes and section, and back to planned", () => {
  const { after, view } = apply(doc(), {
    edit: [
      { entry: "dk", units: 3 },
      { entry: "lc", notes: "", section: "breakfast" },
      { entry: "bc", planned: true, notes: " sin azúcar " },
      { entry: "q", section: "LUNCH" },
    ],
  });
  assert.deepEqual(rawEntry(after, "dk")?.units, n(3));
  assert.deepEqual(inSection(view, "Breakfast (07:00)"), ["bc", "lc"]);
  assert.deepEqual(inSection(view, "LUNCH (12:30)"), ["lp", "lv", "q"]);
  assert.equal(rawEntry(after, "lc")?.notes, undefined);
  assert.deepEqual(rawEntry(after, "bc")?.notes, s("sin azúcar"));
  assert.deepEqual(rawEntry(after, "bc")?.isBudgeted, yes);
});

test("edits that make no sense are refused", () => {
  const edit = (e: DayChanges["edit"]) => () => apply(doc(), { edit: e });
  assert.throws(edit([{ entry: "q", grams: 100 }]), /quick-add/);
  assert.throws(edit([{ entry: "dk", grams: 5 }]), /units only/);
  assert.throws(edit([{ entry: "lc", units: 1 }]), /no unit size/);
  assert.throws(edit([{ entry: "lc", grams: 1, units: 1 }]), /either grams or units/);
  assert.throws(edit([{ entry: "lc", grams: 0 }]), /more than 0/);
  assert.throws(edit([{ entry: "lc" }]), /Say what to change/);
  assert.throws(edit([{ entry: "bc", planned: false }]), /Nothing to change/);
  assert.throws(edit([{ entry: "Café con leche", notes: "x" }]), /More than one entry/);
  assert.throws(edit([{ entry: "gone", planned: false }]), EstimateError);
  assert.throws(edit([]), /Nothing to change/);
});

test("the check catches any change beyond the entries named", () => {
  const d = doc();
  const { after } = apply(d, { edit: [{ entry: "lc", planned: false }] });
  const scope = { date: DAY, profileIndex: 1, added: [], edited: [], moved: [], removed: [] };
  const written = { profiles: after.fields.profiles };
  assert.match(onlyDayChanged(d, after.fields, scope, written) ?? "", /besides the entries named/);
  assert.equal(onlyDayChanged(d, after.fields, { ...scope, edited: ["lc"] }, written), null);
  assert.match(onlyDayChanged(d, { ...after.fields, foods: arr([]) }, { ...scope, edited: ["lc"] }, written) ?? "", /Field "foods"/);
  assert.match(onlyDayChanged(d, d.fields, { ...scope, edited: ["lc"] }, written) ?? "", /not the ones sent/);
  const gone = { deletedDayLogEntries: arr([]) };
  assert.match(onlyDayChanged(d, { ...d.fields, ...gone }, { ...scope, removed: ["lp"] }, gone) ?? "", /deletedDayLogEntries/);
});

test("food search takes singular or plural, and says when it only has the closest", () => {
  const d = doc();
  const names = (q: string) => findFoods(d, q).map((f) => f.name);
  assert.deepEqual(names("nuez"), ["Nueces"]);
  assert.deepEqual(names("nueces"), ["Nueces"]);
  assert.deepEqual(names("muslos"), ["Muslo"]);
  assert.deepEqual(names("vegetable"), ["Vegetables (placeholder)"]);
  assert.deepEqual(names("nuez muslo"), []);
  const closest = searchFoodNames(liveFoods(d), "muslo de pollo");
  assert.deepEqual([closest.closest, closest.foods.map((f) => f.name)], [true, ["Muslo"]]);
  assert.deepEqual(searchFoodNames(liveFoods(d), "sushi"), { foods: [], closest: false });
});
