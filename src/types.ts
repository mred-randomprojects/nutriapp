/**
 * Branded string types for type-safe IDs.
 */
export type FoodId = string & { readonly __brand: "FoodId" };
export type ProfileId = string & { readonly __brand: "ProfileId" };
export type LogEntryId = string & { readonly __brand: "LogEntryId" };
export type MealPlanId = string & { readonly __brand: "MealPlanId" };
export type PlanWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export function generateId(): string {
  return crypto.randomUUID();
}

/**
 * Base shape for nutritional values (calories, protein, saturated fat, fiber).
 */
export interface NutritionValues {
  calories: number;
  protein: number;
  saturatedFat: number;
  fiber: number;
}

/**
 * Nutritional values for a food, always stored per 100g internally.
 */
export type NutritionPer100g = NutritionValues;

export interface ComboIngredient {
  foodId: FoodId;
  grams: number;
}

/**
 * A food item in the database.
 * If gramsPerUnit is set, the food can be logged by unit count (e.g. 1 alfajor = 40g).
 * All foods can always be logged by grams directly.
 * If ingredients is non-null, the food is a combo whose nutrition is computed
 * dynamically from its ingredients.
 * If nutritionPerUnit is set, the food is "unit-based" — its weight is unknown
 * and it can only be logged by unit count.
 */
export interface Food {
  id: FoodId;
  name: string;
  imageUrl: string | null;
  nutritionPer100g: NutritionPer100g;
  nutritionPerUnit: NutritionValues | null;
  gramsPerUnit: number | null;
  ingredients: ReadonlyArray<ComboIngredient> | null;
  createdAt: string;
}

/**
 * An extra question asked when logging (where, how it felt, …), configured
 * per profile. Values are kept on each entry keyed by the field's id, so a
 * renamed field keeps its answers.
 */
export type EntryFieldKind = "text" | "yesno" | "time";

export interface EntryFieldDef {
  id: string;
  label: string;
  kind: EntryFieldKind;
}

/** Answers to a profile's entry fields, keyed by EntryFieldDef id. */
export type EntryContext = Record<string, string | boolean>;

/**
 * A single food log entry — always stores the total grams for the entry.
 * The optional `type` field is used as a discriminant for DayLogItem union.
 */
export interface LogEntry {
  type?: undefined;
  id: LogEntryId;
  foodId: FoodId;
  grams: number;
  units?: number;
  notes?: string;
  isBudgeted?: boolean;
  context?: EntryContext;
  /** When the entry was added (ISO), set by the app: not a claim of when it was eaten. */
  loggedAt?: string;
}

/**
 * A one-time food estimate stored directly in the log. It is intentionally
 * not linked to, or persisted as, a reusable Food.
 */
export interface QuickAddEntry {
  type: "quick-add";
  id: LogEntryId;
  name: string;
  nutrition: NutritionValues;
  notes?: string;
  isBudgeted?: boolean;
  context?: EntryContext;
  loggedAt?: string;
  /**
   * Logged as free-form text ("2 avocado toasts and a coffee, at home") to be
   * interpreted later: split into foods, or estimated, by Claude through the
   * MCP server. Its nutrition stays zero until then.
   */
  freeText?: boolean;
  /**
   * Eaten some time before it was logged (forgotten, written down later), so
   * `loggedAt` is not when it was eaten. Set from the bottom bar's Add.
   */
  eatenEarlier?: boolean;
}

/**
 * A visual separator/header in the daily log (e.g. "Breakfast", "Lunch").
 */
export interface SectionSeparator {
  type: "separator";
  id: LogEntryId;
  label: string;
}
export type DayLogItem = LogEntry | QuickAddEntry | SectionSeparator;

/**
 * How far a day's log can be trusted, judged when signing the day off:
 * "complete" — everything eaten is logged and estimated; "mostly" — some
 * guesses or a small gap; "rough" — things forgotten or barely estimated.
 */
export type DayTrust = "complete" | "mostly" | "rough";

export interface DaySignOff {
  trust: DayTrust;
  signedAt: string;
  note?: string;
}

/**
 * All log items for a specific date within a profile.
 */
export interface DayLog {
  date: string;
  entries: DayLogItem[];
  weightKg?: number;
  weightNotes?: string;
  signOff?: DaySignOff;
}

/**
 * Deletion tombstones carry both a `deletedAt` and an optional `restoredAt`.
 * The entity is considered deleted iff `restoredAt` is absent or older than
 * `deletedAt`. An undo of a deletion stamps `restoredAt` with a fresh timestamp
 * so the un-delete wins over any stale `deletedAt` still held by the cloud or
 * another device. Both timestamps merge independently by max across devices.
 */
export interface DeletedDayLogEntry {
  profileId: ProfileId;
  date: string;
  entryId: LogEntryId;
  deletedAt: string;
  restoredAt?: string;
}

export interface DeletedFood {
  foodId: FoodId;
  deletedAt: string;
  restoredAt?: string;
}

export interface DeletedProfile {
  profileId: ProfileId;
  deletedAt: string;
  restoredAt?: string;
}

export type WeeklyMealPlan = Partial<Record<PlanWeekday, DayLogItem[]>>;

export interface SavedMealPlan {
  id: MealPlanId;
  name: string;
  /** Optional free-text description of what the plan is / when to use it. */
  description?: string;
  entries: DayLogItem[];
  createdAt: string;
  updatedAt: string;
}

export type SaturatedFatMode = "grams" | "percentage";

export type Sex = "male" | "female";

export type ActivityLevel =
  | "sedentary"
  | "lightly_active"
  | "moderately_active"
  | "active"
  | "very_active";

/**
 * Body measurements and demographic data used to compute recommended nutrition
 * goals via Mifflin-St Jeor and related formulas.
 */
export interface UserMetrics {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel;
  targetWeightKg: number | null;
  /** Grams of protein per kg of body weight (default 1.8, range 1.6–2.2 for lifters). */
  proteinPerKg: number;
  /** Desired weight loss rate in kg/week (e.g. 0.5). Only used when targetWeightKg < weightKg. */
  weightLossRateKg: number;
}

/**
 * Daily nutrition targets for a profile.
 * When saturatedFatMode is "percentage", saturatedFat stores a percentage of
 * total calories (e.g. 10 means 10%). The gram budget is derived at display
 * time via: (calories * saturatedFat / 100) / 9.
 */
export interface NutritionGoals {
  calories: number;
  protein: number;
  saturatedFat: number;
  saturatedFatMode: SaturatedFatMode;
  fiber: number;
}

/**
 * Wake/sleep hours that define the "active day" window for budget calculation.
 * Hours are 0-23 in the user's local timezone.
 */
export interface WakeSleepSchedule {
  wakeHour: number;
  sleepHour: number;
}

/**
 * An active weight loss plan anchored to a start date and weight.
 * Expected weight for any date is computed linearly from the start.
 */
export interface WeightLossPlan {
  startDate: string;
  startWeightKg: number;
  targetWeightKg: number;
  weeklyLossRateKg: number;
}

/**
 * A tracking profile / "book" — an independent tracking context.
 */
export interface Profile {
  id: ProfileId;
  name: string;
  dayLogs: DayLog[];
  createdAt: string;
  goals: NutritionGoals | null;
  schedule: WakeSleepSchedule | null;
  userMetrics: UserMetrics | null;
  weightLossPlan: WeightLossPlan | null;
  mealPlans?: SavedMealPlan[];
  weeklyPlan?: WeeklyMealPlan;
  /** Extra questions asked when logging an entry; none when absent. */
  entryFields?: EntryFieldDef[];
}

/**
 * The full application state stored in localStorage.
 */
export interface AppData {
  foods: Food[];
  profiles: Profile[];
  activeProfileId: ProfileId | null;
  deletedDayLogEntries: DeletedDayLogEntry[];
  deletedFoods: DeletedFood[];
  deletedProfiles: DeletedProfile[];
}
