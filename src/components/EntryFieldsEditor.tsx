import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { EntryFieldDef, EntryFieldKind, Profile } from "../types";
import { generateId } from "../types";
import { BINGE_EATING_PRESET, ENTRY_FIELD_KIND_LABELS, withPreset } from "../entryFields";
import { handleFormEscapeCancel } from "../formEscapeCancel";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";

interface EntryFieldsEditorProps {
  profile: Profile;
  onChange: (fields: EntryFieldDef[], label: string) => void;
}

const KINDS: ReadonlyArray<EntryFieldKind> = ["text", "yesno", "time"];

/**
 * The questions the Add dialog asks for every food and quick add logged in
 * this profile (where, how it felt, …). Each change saves at once, like the
 * rest of the app; undo (⌘Z) takes it back.
 */
export function EntryFieldsEditor({ profile, onChange }: EntryFieldsEditorProps) {
  const fields = profile.entryFields ?? [];
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<EntryFieldKind>("text");
  const presetMissing = withPreset(fields, BINGE_EATING_PRESET).length > fields.length;

  function add() {
    const trimmed = label.trim();
    if (trimmed.length === 0) return;
    onChange([...fields, { id: generateId(), label: trimmed, kind }], `Add entry field “${trimmed}”`);
    setLabel("");
  }

  function rename(field: EntryFieldDef, next: string) {
    const trimmed = next.trim();
    if (trimmed.length === 0 || trimmed === field.label) return;
    onChange(
      fields.map((f) => (f.id === field.id ? { ...f, label: trimmed } : f)),
      `Rename entry field to “${trimmed}”`,
    );
  }

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>Entry fields</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Questions asked when you log a food or a quick add in “{profile.name}”, all optional. A time
          left empty is saved as the time you log it. Answers show under each entry.
        </p>

        {fields.map((field) => (
          <div key={`${field.id}:${field.label}`} className="flex items-center gap-2">
            <Input
              defaultValue={field.label}
              aria-label={`Name of the ${field.label} field`}
              className="h-8"
              onBlur={(e) => rename(field, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  rename(field, e.currentTarget.value);
                } else if (e.key === "Escape") {
                  e.currentTarget.value = field.label;
                  e.currentTarget.blur();
                }
              }}
            />
            <span className="w-20 shrink-0 text-xs text-muted-foreground">{ENTRY_FIELD_KIND_LABELS[field.kind]}</span>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              aria-label={`Remove ${field.label}`}
              onClick={() => onChange(fields.filter((f) => f.id !== field.id), `Remove entry field “${field.label}”`)}
            >
              <Trash2 className="h-3.5 w-3.5 text-destructive" />
            </Button>
          </div>
        ))}

        <form
          className="flex gap-2"
          onKeyDown={(event) => handleFormEscapeCancel(event, () => setLabel(""))}
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Hunger before (1–5)" className="h-8" />
          <select
            value={kind}
            aria-label="Field type"
            onChange={(e) => setKind(KINDS.find((k) => k === e.target.value) ?? "text")}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {ENTRY_FIELD_KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" disabled={label.trim().length === 0}>
            <Plus className="mr-1 h-4 w-4" />
            Add
          </Button>
        </form>

        {presetMissing && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onChange(withPreset(fields, BINGE_EATING_PRESET), "Add the Overcoming Binge Eating fields")}
          >
            Add the Overcoming Binge Eating fields (time, place, felt excessive, binge, context)
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
