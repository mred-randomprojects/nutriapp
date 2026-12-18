import type { EntryFieldDef } from "../types";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export type EntryAnswers = Record<string, string | boolean | undefined>;

interface EntryFieldInputsProps {
  fields: ReadonlyArray<EntryFieldDef>;
  answers: EntryAnswers;
  onChange: (answers: EntryAnswers) => void;
  /** Shown as the time fields' placeholder: what an empty one is saved as. */
  defaultTime: string;
}

/**
 * The profile's extra questions in the add dialog. All optional: an empty
 * text is not saved, a yes/no left unanswered is not saved (clicking the
 * chosen answer again clears it), and an empty time is saved as now.
 */
export function EntryFieldInputs({ fields, answers, onChange, defaultTime }: EntryFieldInputsProps) {
  if (fields.length === 0) return null;
  const set = (id: string, value: string | boolean | undefined) => onChange({ ...answers, [id]: value });

  return (
    <div className="grid grid-cols-2 gap-3 rounded-lg border border-dashed p-3">
      {fields.map((field) => {
        const inputId = `entry-field-${field.id}`;
        const value = answers[field.id];
        if (field.kind === "yesno") {
          return (
            <div key={field.id}>
              <p className="text-sm font-medium leading-none">{field.label}</p>
              <div className="mt-1 flex gap-1">
                {([true, false] as const).map((option) => (
                  <button
                    key={String(option)}
                    type="button"
                    aria-pressed={value === option}
                    className={`flex-1 rounded-md border px-2 py-1 text-sm transition-colors ${
                      value === option ? "border-primary bg-primary/10 text-primary" : "border-input hover:bg-accent"
                    }`}
                    onClick={() => set(field.id, value === option ? undefined : option)}
                  >
                    {option ? "Yes" : "No"}
                  </button>
                ))}
              </div>
            </div>
          );
        }
        return (
          <div key={field.id} className={field.kind === "text" ? "col-span-2" : undefined}>
            <Label htmlFor={inputId}>{field.label}</Label>
            <Input
              id={inputId}
              type={field.kind === "time" ? "time" : "text"}
              value={typeof value === "string" ? value : ""}
              placeholder={field.kind === "time" ? defaultTime : undefined}
              onChange={(e) => set(field.id, e.target.value)}
            />
          </div>
        );
      })}
    </div>
  );
}
