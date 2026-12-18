import type { EntryContext, EntryFieldDef, EntryFieldKind } from "./types.js";

/**
 * A profile's extra questions asked when logging an entry (where, how it
 * felt, whether it was a binge…), and the answers kept on each entry.
 * Answers are keyed by the field's id, so renaming a field keeps them; a
 * removed field's answers stay on old entries but are no longer shown.
 */

export const ENTRY_FIELD_KIND_LABELS: Record<EntryFieldKind, string> = {
  text: "Text",
  yesno: "Yes / No",
  time: "Time",
};

/**
 * The record Fairburn's *Overcoming Binge Eating* asks for, beside what was
 * eaten: when, where, whether it felt excessive, whether it was a binge, and
 * what was going on. Ids are fixed so the set can be offered again without
 * duplicating answers.
 */
export const BINGE_EATING_PRESET: ReadonlyArray<EntryFieldDef> = [
  { id: "obe-time", label: "Time", kind: "time" },
  { id: "obe-place", label: "Place", kind: "text" },
  { id: "obe-excessive", label: "Felt excessive", kind: "yesno" },
  { id: "obe-binge", label: "Binge", kind: "yesno" },
  { id: "obe-context", label: "Context / feelings", kind: "text" },
];

/** Answers worth keeping: trimmed text, no empty strings; undefined when none. */
export function cleanContext(
  fields: ReadonlyArray<EntryFieldDef>,
  answers: Readonly<Record<string, string | boolean | undefined>>,
): EntryContext | undefined {
  const out: EntryContext = {};
  for (const field of fields) {
    const value = answers[field.id];
    if (typeof value === "boolean") out[field.id] = value;
    else if (typeof value === "string" && value.trim().length > 0) out[field.id] = value.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** One answer as shown on an entry: "Binge: no", "Place: home", "21:30". */
export function formatAnswer(field: EntryFieldDef, value: string | boolean): string {
  if (typeof value === "boolean") return `${field.label}: ${value ? "yes" : "no"}`;
  if (field.kind === "time") return value;
  return `${field.label}: ${value}`;
}

/** An entry's answers in the profile's field order, for one line under it. */
export function contextLine(
  fields: ReadonlyArray<EntryFieldDef> | undefined,
  context: EntryContext | undefined,
): string | null {
  if (fields == null || context == null) return null;
  const parts = fields
    .filter((field) => context[field.id] !== undefined)
    .map((field) => formatAnswer(field, context[field.id]));
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** "HH:MM" of `date` in local time, the default answer of a time field. */
export function localTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** `fields` with the preset's missing ones appended (by id). */
export function withPreset(
  fields: ReadonlyArray<EntryFieldDef> | undefined,
  preset: ReadonlyArray<EntryFieldDef>,
): EntryFieldDef[] {
  const current = fields ?? [];
  const ids = new Set(current.map((f) => f.id));
  return [...current, ...preset.filter((f) => !ids.has(f.id))];
}

/**
 * Answers given by field label (as the MCP server receives them from Claude),
 * turned into answers keyed by id. Labels match ignoring case; a yes/no
 * field takes true/false or "yes"/"no". Throws on an unknown label or a bad
 * value, naming the profile's fields.
 */
export function contextFromLabels(
  fields: ReadonlyArray<EntryFieldDef>,
  byLabel: Readonly<Record<string, unknown>>,
): EntryContext | undefined {
  const out: EntryContext = {};
  const known = fields.map((f) => `"${f.label}" (${f.kind})`).join(", ") || "none";
  for (const [label, raw] of Object.entries(byLabel)) {
    const field = fields.find((f) => f.label.toLowerCase() === label.trim().toLowerCase());
    if (field == null) throw new Error(`No entry field named "${label}". The profile's fields: ${known}.`);
    if (field.kind === "yesno") {
      const value = typeof raw === "string" ? raw.trim().toLowerCase() : raw;
      if (value === true || value === "yes" || value === "true") out[field.id] = true;
      else if (value === false || value === "no" || value === "false") out[field.id] = false;
      else throw new Error(`"${field.label}" is yes/no; got ${JSON.stringify(raw)}.`);
    } else {
      if (typeof raw !== "string") throw new Error(`"${field.label}" takes text; got ${JSON.stringify(raw)}.`);
      if (field.kind === "time" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw.trim())) {
        throw new Error(`"${field.label}" is a time, HH:MM; got "${raw}".`);
      }
      if (raw.trim().length > 0) out[field.id] = raw.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
