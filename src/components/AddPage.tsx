import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { currentLogDayKey, validDayKey } from "../logDay";
import { ChevronLeft, ChevronRight, Mic, Square, X } from "lucide-react";
import type { AppDataHandle } from "../appDataType";
import type { EntryFieldDef, ProfileId } from "../types";
import { cleanContext, localTime } from "../entryFields";
import { handleFormEscapeCancel } from "../formEscapeCancel";
import { freeTextEntry } from "../freeTextEntry";
import { logViewKey, viewMemory } from "../logViewMemory";
import { isTouchScreen } from "../touchScreen";
import { getKeyboardAddEntryInsertIndex } from "./dailyLogKeyboard";
import { viewAfterAdd } from "./entryPlacement";
import { useDictation } from "../useDictation";
import { useLeavePage } from "../useLeavePage";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { cn } from "@/lib/utils";

/** Dictation language: Max says what he ate in Spanish. */
const DICTATION_LANG = "es-AR";

type Answer = string | boolean | undefined;

interface Draft {
  text: string;
  /** Not said unless asked for: plain Save claims no time. */
  when?: "now" | "earlier";
  /** `HH:MM` it was eaten; stamped by "just now", typed for "before". */
  time: string;
  answers: Record<string, Answer>;
}

const EMPTY_DRAFT: Draft = { text: "", time: "", answers: {} };

/**
 * What was written outlives the page within the session: leaving and coming
 * back (the ×, `Esc`, another tab) finds it still there. Only the text: a time
 * or an answer from before must not slip into a plain Save.
 */
let keptText = "";
/** The text cursor in it: the box is drawn anew each time it is returned to. */
let keptCaret: [start: number, end: number] = [0, 0];

type Step =
  | { kind: "what" }
  | { kind: "time" }
  | { kind: "field"; field: EntryFieldDef };

/**
 * The bottom bar's Add, as a page of its own (`/add`, `/add/:date`): write
 * what you ate, and Save. That entry carries no time. Saying more is optional
 * and one thing at a time: "Ate it just now" stamps the time, "Ate it before"
 * asks for it, and both go on to the profile's entry fields, one per screen
 * (the yes/no ones first: one tap each), with Save on every one.
 *
 * It writes to the day in the URL, the one being looked at when Add was
 * opened, below the row selected there (at the end with none, or on a touch
 * screen), or to the end of today's log when opened from another page.
 *
 * Keys: `Enter` saves (`Shift+Enter` breaks the line), `y` / `n` answer a
 * yes/no question, `Esc` goes back a question, and from the first one returns
 * to the page Add was opened from.
 */
export function AddPage({ appData }: { appData: AppDataHandle }) {
  const navigate = useNavigate();
  const { date: dateParam } = useParams<{ date?: string }>();
  const routeDate = validDayKey(dateParam);
  const date = routeDate ?? currentLogDayKey();
  const isLogToday = date === currentLogDayKey();
  const leavePage = useLeavePage(`/log/${date}`);
  const [draft, setDraftState] = useState<Draft>(() => ({ ...EMPTY_DRAFT, text: keptText }));
  const pageRef = useRef<HTMLDivElement>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textBeforeDictationRef = useRef("");

  const profileId = appData.data.activeProfileId;
  const entryFields = appData.activeProfile?.entryFields ?? [];
  const timeFields = entryFields.filter((field) => field.kind === "time");
  const asksTime = timeFields.length > 0;
  const questions = [
    ...entryFields.filter((field) => field.kind === "yesno"),
    ...entryFields.filter((field) => field.kind === "text"),
  ].map((field): Step => ({ kind: "field", field }));
  const steps: Step[] = [
    { kind: "what" },
    ...(draft.when === "earlier" ? [{ kind: "time" } as const] : []),
    ...questions,
  ];
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const isLast = stepIndex >= steps.length - 1;
  const hasText = draft.text.trim().length > 0;
  const canSave = profileId != null && hasText;

  function setDraft(update: (current: Draft) => Draft) {
    setDraftState((current) => {
      const next = update(current);
      keptText = next.text;
      return next;
    });
  }

  const dictation = useDictation(DICTATION_LANG, (spoken) => {
    const before = textBeforeDictationRef.current;
    const text = before.length > 0 && spoken.length > 0 ? `${before} ${spoken}` : before + spoken;
    setDraft((current) => ({ ...current, text }));
  });

  // A tapped answer's button goes away with its question; without this the
  // focus would go with it, and `Esc` would stop working.
  useEffect(() => {
    if (step.kind === "what") {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(...keptCaret);
    } else if (pageRef.current?.contains(document.activeElement) !== true) pageRef.current?.focus();
  }, [step.kind, stepIndex]);

  /** Nothing saved: back to where Add was opened. */
  function leave() {
    dictation.stop();
    leavePage();
  }

  function back() {
    if (stepIndex === 0) {
      leave();
      return;
    }
    // On the first screen Save means "no time", so the time goes.
    if (stepIndex === 1) setDraft((current) => ({ ...current, when: undefined, time: "" }));
    setStepIndex(stepIndex - 1);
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

  function save(entry: Draft = draft) {
    if (!canSave || profileId == null) return;
    dictation.stop();
    const answers: Record<string, Answer> = { ...entry.answers };
    for (const field of timeFields) answers[field.id] = entry.time;
    const item = freeTextEntry(entry.text, {
      context: cleanContext(entryFields, answers),
      // On a past day it goes without saying.
      eatenEarlier: entry.when === "earlier" && isLogToday ? true : undefined,
    });
    // Opened from a day of the log, it lands where the log's own Add would.
    const fromThatLog = routeDate != null && viewMemory.dayKey === logViewKey(profileId, date);
    const entries = appData.activeProfile?.dayLogs.find((day) => day.date === date)?.entries ?? [];
    const insertIndex =
      fromThatLog && !isTouchScreen()
        ? getKeyboardAddEntryInsertIndex(entries, viewMemory.selection)
        : undefined;
    appData.addLogItem(profileId as ProfileId, date, item, insertIndex);
    if (fromThatLog) Object.assign(viewMemory, viewAfterAdd(viewMemory, entries, item, insertIndex));
    keptText = "";
    keptCaret = [0, 0];
    // To the day it was written to, where the entry is.
    if (routeDate != null) leavePage();
    else navigate(`/log/${date}`, { replace: true });
  }

  /** Stamp the time and go on to the questions; with none to ask, that's it. */
  function ateJustNow() {
    if (!canSave) return;
    dictation.stop();
    const stamped: Draft = { ...draft, when: "now", time: localTime(new Date()) };
    if (questions.length === 0) {
      save(stamped);
      return;
    }
    setDraft(() => stamped);
    setStepIndex(1);
  }

  function ateBefore() {
    if (!canSave) return;
    dictation.stop();
    setDraft((current) => ({ ...current, when: "earlier", time: "" }));
    setStepIndex(1);
  }

  /** Pick an answer and move on (or stay, on the last question). */
  function choose(update: (current: Draft) => Draft) {
    setDraft(update);
    if (!isLast) setStepIndex(stepIndex + 1);
  }

  function choiceButton(label: string, hint: string, selected: boolean, onClick: () => void) {
    return (
      <button
        key={label}
        type="button"
        aria-pressed={selected}
        onClick={onClick}
        className={cn(
          "flex w-full items-center justify-between rounded-xl border px-4 py-4 text-left text-lg transition-colors",
          selected ? "border-primary bg-primary/10 text-primary" : "border-input hover:bg-accent",
        )}
      >
        {label}
        <span className="keyboard-hint text-sm text-muted-foreground">{hint}</span>
      </button>
    );
  }

  function answerYesNo(field: EntryFieldDef, answer: boolean) {
    choose((d) => ({
      ...d,
      answers: { ...d.answers, [field.id]: d.answers[field.id] === answer ? undefined : answer },
    }));
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (step.kind === "field" && step.field.kind === "yesno" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === "y" || key === "n") {
        event.preventDefault();
        if (!event.repeat) answerYesNo(step.field, key === "y");
        return;
      }
    }
    handleFormEscapeCancel(event, back);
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
          onSelect={(e) => {
            keptCaret = [e.currentTarget.selectionStart, e.currentTarget.selectionEnd];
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
  } else if (step.kind === "time") {
    question = "Around what time?";
    body = (
      <Input
        type="time"
        autoFocus
        value={draft.time}
        onChange={(e) => {
          const time = e.target.value;
          setDraft((current) => ({ ...current, time }));
        }}
        aria-label="Time you ate it"
        className="h-14 rounded-xl px-4 text-lg"
      />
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
          {choiceButton("Yes", "Y", value === true, () => answerYesNo(field, true))}
          {choiceButton("No", "N", value === false, () => answerYesNo(field, false))}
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
      ref={pageRef}
      tabIndex={-1}
      className="flex min-h-dvh flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 outline-none"
      onKeyDown={handleKeyDown}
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
          <span className={cn("text-sm", isLogToday ? "text-muted-foreground" : "font-medium text-amber-500")}>
            {isLogToday ? "Today" : format(parseISO(date), "EEE, MMM d")}
            {draft.time.length > 0 && `, ${draft.time}`}
          </span>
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
          {step.kind === "what" && asksTime && (
            <div className="flex gap-2">
              {isLogToday && (
                <Button type="button" variant="outline" className="h-12 flex-1 rounded-xl" disabled={!canSave} onClick={ateJustNow}>
                  Ate it just now
                </Button>
              )}
              <Button type="button" variant="outline" className="h-12 flex-1 rounded-xl" disabled={!canSave} onClick={ateBefore}>
                {isLogToday ? "Ate it before" : "Add the time"}
              </Button>
            </div>
          )}
          {!isLast && (step.kind !== "what" || !asksTime) && (
            <button
              type="button"
              onClick={next}
              disabled={!hasText}
              className="flex w-full items-center justify-center gap-1 py-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-40"
            >
              Next question
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
