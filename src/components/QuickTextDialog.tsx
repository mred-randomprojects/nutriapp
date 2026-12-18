import { useState } from "react";
import { format } from "date-fns";
import type { AppDataHandle } from "../appDataType";
import type { ProfileId } from "../types";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/button";

interface QuickTextDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appData: AppDataHandle;
}

/**
 * The bottom bar's Add: one text box and one button. Whatever is written goes
 * to the end of today's log as a free-text entry, to interpret later (Claude
 * splits it into foods through the MCP server). Made for the phone, where the
 * full Add dialog is too many steps to write down a meal as it happens.
 * `Enter` saves, `Shift+Enter` breaks the line, `Esc` closes.
 */
export function QuickTextDialog({ open, onOpenChange, appData }: QuickTextDialogProps) {
  const [text, setText] = useState("");
  const profileId = appData.data.activeProfileId;
  const canSave = profileId != null && text.trim().length > 0;

  function save() {
    if (!canSave || profileId == null) return;
    appData.addQuickAddEntry(profileId as ProfileId, format(new Date(), "yyyy-MM-dd"), {
      type: "quick-add",
      name: text.trim(),
      nutrition: { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 },
      freeText: true,
      loggedAt: new Date().toISOString(),
    });
    setText("");
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[8%] translate-y-0 data-[state=open]:animate-none data-[state=closed]:animate-none">
        <DialogHeader>
          <DialogTitle>What did you eat?</DialogTitle>
          <DialogDescription>
            Write it the way you'd say it: what, where, how you felt. It goes to today's log.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <textarea
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                save();
              }
            }}
            rows={5}
            placeholder="2 tostadas con palta y café, en casa, algo ansioso"
            aria-label="What you ate"
            className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          {profileId == null && (
            <p className="text-sm text-destructive">Pick a profile on the Profiles page first.</p>
          )}
          <Button type="submit" className="h-12 w-full text-base" disabled={!canSave}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
