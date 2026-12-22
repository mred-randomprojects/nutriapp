import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { currentLogDayKey } from "../logDay";
import { ChevronLeft, ChevronRight, Mic, Square, X } from "lucide-react";
import type { AppDataHandle } from "../appDataType";
import type { EntryContext, EntryFieldDef, ProfileId } from "../types";
import { cleanContext, localTime } from "../entryFields";
import { handleFormEscapeCancel } from "../formEscapeCancel";
import { useDictation } from "../useDictation";
import { useLeavePage } from "../useLeavePage";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { cn } from "@/lib/utils";

/** Dictation language: Max says what he ate in Spanish. */
const DICTATION_LANG = "es-AR";

type When = "now" | "earlier";
type Answer = string | boolean | undefined;

interface Draft {
  text: string;
  when: When;
  answers: Record<string, Answer>;
}

const EMPTY_DRAFT: Draft = { text: "", when: "now", answers: {} };

/**
 * The draft outlives the page within the session: leaving and coming back
 * (the ×, `Esc`, another tab) finds what was written still there.
 */
let keptDraft: Draft = EMPTY_DRAFT;

type Step =
  | { kind: "what" }
  | { kind: "when" }
  | { kind: "field"; field: EntryFieldDef };

/**
 * The bottom bar's Add, as a page of its own (`/add`): one question at a
 * time, and Save always there, so the shortest path is write it and Save.
 * First "What did you eat?" (typed or dictated); "Next" only if you want to
 * say more: when (now, or earlier and forgotten), then each of the profile's
 * entry fields, one per screen. Tapping an answer moves on by itself.
 * Saved as a free-text entry at the end of today's log, to interpret later.
 *
 * Keys: `Enter` saves (`Shift+Enter` breaks the line), `⌘Enter` saves from
 * anywhere, `Esc` goes back a question, and from the first one returns to the page Add was opened from.
 */
export function AddPage({ appData }: { appData: AppDataHandle }) {
  const navigate = useNavigate();
  const leavePage = useLeavePage(`/log/${currentLogDayKey()}`);
  const [draft, setDraftState] = useState<Draft>(keptDraft);
  const [stepIndex, setStepIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textBeforeDictationRef = useRef("");

  const profileId = appData.data.activeProfileId;
  const entryFields = appData.activeProfile?.entryFields ?? [];
  const timeFields = entryFields.filter((field) => field.kind === "time");
  const steps: Step[] = [
    { kind: "what" },
    { kind: "when" },
    ...entryFields
      .filter((field) => field.kind !== "time")
      .map((field): Step => ({ kind: "field", field })),
  ];
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const isLast = stepIndex >= steps.length - 1;
  const hasText = draft.text.trim().length > 0;
  const canSave = profileId != null && hasText;

  function setDraft(update: (current: Draft) => Draft) {
    setDraftState((current) => {
      const next = update(current);
      keptDraft = next;
      return next;
    });
  }

  const dictation = useDictation(DICTATION_LANG, (spoken) => {
    const before = textBeforeDictationRef.current;
    const text = before.length > 0 && spoken.length > 0 ? `${before} ${spoken}` : before + spoken;
    setDraft((current) => ({ ...current, text }));
  });

  useEffect(() => {
    if (step.kind === "what") textareaRef.current?.focus();
  }, [step.kind]);

  /** Nothing saved: back to where Add was opened. */
  function leave() {
    dictation.stop();
    leavePage();
  }

  function back() {
    if (stepIndex === 0) leave();
    else setStepIndex(stepIndex - 1);
  }

  function next() {
    dictation.stop();
    if (!hasText || isLast) return;
    setStepIndex(stepIndex + 1);
  }

  function toggleDictation() {
    if (dictation.listening) {
      dictation.stop();
      return;
    }
    textBeforeDictationRef.current = draft.text.trim();
    dictation.start();
  }

  function entryContext(): EntryContext | undefined {
    const filled: Record<string, Answer> = { ...draft.answers };
    const time = draft.when === "now" ? localTime(new Date()) : "";
    for (const field of timeFields) filled[field.id] = time.length > 0 ? time : undefined;
    return cleanContext(entryFields, filled);
  }

  function save() {
    if (!canSave || profileId == null) return;
    dictation.stop();
    appData.addQuickAddEntry(profileId as ProfileId, currentLogDayKey(), {
      type: "quick-add",
      name: draft.text.trim(),
      nutrition: { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 },
      freeText: true,
      context: entryContext(),
      eatenEarlier: draft.when === "earlier" ? true : undefined,
      loggedAt: new Date().toISOString(),
    });
    keptDraft = EMPTY_DRAFT;
    // Today's log, whatever page Add was opened from: the entry is there.
    navigate(`/log/${currentLogDayKey()}`, { replace: true });
  }

  /** Pick an answer and move on (or stay, on the last question). */
  function choose(update: (current: Draft) => Draft) {
    setDraft(update);
    if (!isLast) setStepIndex(stepIndex + 1);
  }

  function choiceButton(label: string, selected: boolean, onClick: () => void) {
    return (
      <button
        key={label}
        type="button"
        aria-pressed={selected}
        onClick={onClick}
        className={cn(
          "w-full rounded-xl border px-4 py-4 text-left text-lg transition-colors",
          selected ? "border-primary bg-primary/10 text-primary" : "border-input hover:bg-accent",
        )}
      >
        {label}
      </button>
    );
  }

  let question: string;
  let body: React.ReactNode;
  if (step.kind === "what") {
    question = "What did you eat?";
    body = (
      <div className="space-y-4">
        <textarea
          ref={textareaRef}
          value={draft.text}
          onChange={(e) => {
            const text = e.target.value;
            setDraft((current) => ({ ...current, text }));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              save();
            }
          }}
          rows={4}
          placeholder="2 tostadas con palta y café"
          aria-label="What you ate"
          className="w-full resize-none rounded-xl border border-input bg-background px-4 py-3 text-lg placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        {dictation.supported && (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              aria-label={dictation.listening ? "Stop dictation" : "Say it"}
              aria-pressed={dictation.listening}
              onClick={toggleDictation}
              className={cn(
                "flex h-16 w-16 items-center justify-center rounded-full transition-colors",
                dictation.listening
                  ? "animate-pulse bg-red-500 text-white"
                  : "bg-muted text-foreground hover:bg-accent",
              )}
            >
              {dictation.listening ? <Square className="h-5 w-5 fill-current" /> : <Mic className="h-6 w-6" />}
            </button>
            <span className="text-xs text-muted-foreground">
              {dictation.listening ? "Listening… tap to stop" : "Or say it"}
            </span>
          </div>
        )}
        {dictation.error != null && (
          <p className="text-center text-sm text-destructive">{dictation.error}</p>
        )}
      </div>
    );
  } else if (step.kind === "when") {
    question = "When did you eat it?";
    body = (
      <div className="space-y-3">
        {choiceButton("Just now", draft.when === "now", () => choose((d) => ({ ...d, when: "now" })))}
        {choiceButton("Earlier — I forgot to log it", draft.when === "earlier", () =>
          choose((d) => ({ ...d, when: "earlier" })),
        )}
      </div>
    );
  } else {
    const field = step.field;
    const value = draft.answers[field.id];
    const setAnswer = (answer: Answer) => (d: Draft): Draft => ({
      ...d,
      answers: { ...d.answers, [field.id]: answer },
    });
    question = field.kind === "yesno" ? `${field.label}?` : field.label;
    body =
      field.kind === "yesno" ? (
        <div className="space-y-3">
          {choiceButton("Yes", value === true, () => choose(setAnswer(value === true ? undefined : true)))}
          {choiceButton("No", value === false, () => choose(setAnswer(value === false ? undefined : false)))}
        </div>
      ) : (
        <Input
          key={field.id}
          autoFocus
          value={typeof value === "string" ? value : ""}
          onChange={(e) => setDraft(setAnswer(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              save();
            }
          }}
          aria-label={field.label}
          className="h-14 rounded-xl px-4 text-lg"
        />
      );
  }

  return (
    <div
      className="flex min-h-dvh flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3"
      onKeyDown={(event) => handleFormEscapeCancel(event, back)}
    >
      <form
        className="flex flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex items-center justify-between">
          <button
            type="button"
            aria-label={stepIndex === 0 ? "Close" : "Back"}
            onClick={back}
            className="-ml-2 rounded-full p-2 text-muted-foreground hover:text-foreground"
          >
            {stepIndex === 0 ? <X className="h-5 w-5" /> : <ChevronLeft className="h-5 w-5" />}
          </button>
          {stepIndex > 0 && (
            <span className="text-xs text-muted-foreground">
              Optional · {stepIndex} of {steps.length - 1}
            </span>
          )}
          <span className="w-9" />
        </div>

        <h1 className="mb-5 mt-6 text-2xl font-semibold">{question}</h1>
        {body}

        {profileId == null && (
          <p className="mt-4 text-sm text-destructive">Pick a profile on the Profiles page first.</p>
        )}

        <div className="mt-8 space-y-2">
          <Button type="submit" className="h-14 w-full rounded-xl text-lg" disabled={!canSave}>
            Save
          </Button>
          {!isLast && (
            <button
              type="button"
              onClick={next}
              disabled={!hasText}
              className="flex w-full items-center justify-center gap-1 py-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-40"
            >
              {step.kind === "what" ? "Add when you ate it" : "Next question"}
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
