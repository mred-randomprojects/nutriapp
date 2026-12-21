import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { ChevronDown, ChevronUp, Mic, Square, X } from "lucide-react";
import type { AppDataHandle } from "../appDataType";
import type { EntryContext, ProfileId } from "../types";
import { cleanContext, localTime } from "../entryFields";
import { handleFormEscapeCancel } from "../formEscapeCancel";
import { useDictation } from "../useDictation";
import { EntryFieldInputs, type EntryAnswers } from "./EntryFieldInputs";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { cn } from "@/lib/utils";

interface AddComposerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appData: AppDataHandle;
}

type When = "now" | "earlier";

/** Dictation language: Max says what he ate in Spanish. */
const DICTATION_LANG = "es-AR";

/**
 * How far the on-screen keyboard covers the bottom of the layout viewport.
 * iOS Safari doesn't shrink the page for the keyboard, so a panel pinned to
 * `bottom: 0` would sit behind it; this lifts it to just above.
 */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || vv == null) {
      setInset(0);
      return;
    }
    const update = () =>
      setInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [active]);
  return inset;
}

/**
 * The bottom bar's Add: a panel docked at the bottom of the screen (no modal,
 * nothing behind it moves) that asks one thing, what you ate, by typing or by
 * voice. Save logs it to the end of today's log as a free-text entry, to
 * interpret later (Claude splits it into foods through the MCP server).
 * "More" opens the optional rest, one level at a time: when it was eaten
 * (now, or earlier and forgotten) and the profile's entry fields.
 *
 * Keys: `Enter` saves, `Shift+Enter` breaks the line, `⌘Enter` saves from any
 * field, `Esc` closes "More" first, then the panel. Closing keeps the draft.
 */
export function AddComposer({ open, onOpenChange, appData }: AddComposerProps) {
  const [text, setText] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [when, setWhen] = useState<When>("now");
  const [earlierTime, setEarlierTime] = useState("");
  const [answers, setAnswers] = useState<EntryAnswers>({});
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textBeforeDictationRef = useRef("");
  const keyboardInset = useKeyboardInset(open);

  const profileId = appData.data.activeProfileId;
  const profile = appData.activeProfile;
  const entryFields = profile?.entryFields ?? [];
  const timeFields = entryFields.filter((field) => field.kind === "time");
  const otherFields = entryFields.filter((field) => field.kind !== "time");
  const canSave = profileId != null && text.trim().length > 0;

  const dictation = useDictation(DICTATION_LANG, (spoken) => {
    const before = textBeforeDictationRef.current;
    setText(before.length > 0 && spoken.length > 0 ? `${before} ${spoken}` : before + spoken);
  });

  useEffect(() => {
    if (open) textareaRef.current?.focus();
    else dictation.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open/close
  }, [open]);

  function close() {
    dictation.stop();
    onOpenChange(false);
  }

  function toggleDictation() {
    if (dictation.listening) {
      dictation.stop();
      return;
    }
    textBeforeDictationRef.current = text.trim();
    dictation.start();
  }

  function entryContext(): EntryContext | undefined {
    const filled: Record<string, string | boolean | undefined> = { ...answers };
    const time = when === "now" ? localTime(new Date()) : earlierTime.trim();
    for (const field of timeFields) {
      filled[field.id] = time.length > 0 ? time : undefined;
    }
    return cleanContext(entryFields, filled);
  }

  function save() {
    if (!canSave || profileId == null) return;
    dictation.stop();
    appData.addQuickAddEntry(profileId as ProfileId, format(new Date(), "yyyy-MM-dd"), {
      type: "quick-add",
      name: text.trim(),
      nutrition: { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 },
      freeText: true,
      context: entryContext(),
      eatenEarlier: when === "earlier" ? true : undefined,
      loggedAt: new Date().toISOString(),
    });
    setText("");
    setExpanded(false);
    setWhen("now");
    setEarlierTime("");
    setAnswers({});
    onOpenChange(false);
  }

  if (!open) return null;

  return (
    <>
      {/* Tapping outside closes, without dimming or moving the page. */}
      <div className="fixed inset-0 z-40" aria-hidden="true" onClick={close} />
      <div
        role="dialog"
        aria-label="What did you eat?"
        className="fixed inset-x-0 z-50 mx-auto max-w-lg rounded-t-2xl border border-b-0 bg-card px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_rgba(0,0,0,0.12)]"
        style={{ bottom: keyboardInset }}
        onKeyDown={(event) =>
          handleFormEscapeCancel(event, () => (expanded ? setExpanded(false) : close()))
        }
      >
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">What did you eat?</span>
            <button
              type="button"
              aria-label="Close"
              className="rounded-sm p-1 text-muted-foreground hover:text-foreground"
              onClick={close}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="relative">
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  save();
                }
              }}
              rows={2}
              placeholder={dictation.supported ? "Type it, or tap the mic" : "2 tostadas con palta y café"}
              aria-label="What you ate"
              className="w-full resize-none rounded-md border border-input bg-background py-2 pl-3 pr-12 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            {dictation.supported && (
              <button
                type="button"
                aria-label={dictation.listening ? "Stop dictation" : "Dictate"}
                aria-pressed={dictation.listening}
                onClick={toggleDictation}
                className={cn(
                  "absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                  dictation.listening
                    ? "animate-pulse bg-red-500 text-white"
                    : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {dictation.listening ? <Square className="h-3.5 w-3.5 fill-current" /> : <Mic className="h-4 w-4" />}
              </button>
            )}
          </div>
          {dictation.error != null && (
            <p className="text-xs text-destructive">{dictation.error}</p>
          )}
          {profileId == null && (
            <p className="text-sm text-destructive">Pick a profile on the Profiles page first.</p>
          )}

          {expanded && (
            <div className="max-h-[45vh] space-y-3 overflow-y-auto pb-1">
              <div>
                <p className="mb-1 text-sm font-medium leading-none">When</p>
                <div className="flex gap-1">
                  {(["now", "earlier"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={when === option}
                      onClick={() => setWhen(option)}
                      className={cn(
                        "flex-1 rounded-md border px-2 py-1.5 text-sm transition-colors",
                        when === option ? "border-primary bg-primary/10 text-primary" : "border-input hover:bg-accent",
                      )}
                    >
                      {option === "now" ? "Now" : "Earlier (forgot to log it)"}
                    </button>
                  ))}
                </div>
                {when === "earlier" && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">At (optional)</span>
                    <Input
                      type="time"
                      value={earlierTime}
                      onChange={(e) => setEarlierTime(e.target.value)}
                      aria-label="Time eaten (optional)"
                      className="h-8 w-32 text-sm"
                    />
                  </div>
                )}
              </div>
              <EntryFieldInputs
                fields={otherFields}
                answers={answers}
                onChange={setAnswers}
                defaultTime={localTime(new Date())}
              />
            </div>
          )}

          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 flex-1"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? <ChevronDown className="mr-1 h-4 w-4" /> : <ChevronUp className="mr-1 h-4 w-4" />}
              {expanded ? "Less" : "More"}
            </Button>
            <Button type="submit" className="h-11 flex-[2] text-base" disabled={!canSave}>
              Save
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}
