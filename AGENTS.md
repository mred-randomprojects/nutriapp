# NutriApp — agent index

Food log (React + Vite, GitHub Pages at `/nutriapp/`, Firestore sync of one document per user)
plus a local MCP server (`cli/mcp.ts`, run by `scripts/mcp.sh`) that Claude uses to log Max's
meals. Principles (keyboard grammar, focus model, shared origin): `CLAUDE.md`. User manual:
`README.md`. Recent work: `tail -n 20 bitacora.md`.

## Subsystems

| What | Where |
|---|---|
| Data model (foods, day logs, entries, profiles) | `src/types.ts` |
| App state + every mutation (undoable `commit`) | `src/useAppData.ts` |
| Which day is "today": the log's day starts at 04:00 (`currentLogDayKey`; never `new Date()` for a log date) | `src/logDay.ts` |
| Daily log page, entry cards (`EntryCardLayout`) | `src/components/DailyLog.tsx` |
| Add dialog (foods / quick add / section / free text) | `src/components/AddEntryDialog.tsx` |
| Where an added entry lands and what is selected after, for every way of adding (`viewAfterAdd`; on a touch screen always at the end, unless a row's menu names the place) | `src/components/entryPlacement.ts`, `src/logViewMemory.ts` (the log's view, read by `AddPage`), `src/touchScreen.ts` |
| Building a free-text entry | `src/freeTextEntry.ts` |
| Entry fields: per-profile questions asked when logging, answers on each entry (`context`, keyed by field id) | `src/entryFields.ts`, `EntryFieldInputs.tsx`, `EntryFieldsEditor.tsx` (Profiles page) |
| Sync: field-wise merge, entry by entry; unknown optional fields pass through | `src/syncMerge.ts`, `src/syncEngine.ts`, `src/cloudDoc.ts` |
| MCP server tools + instructions | `cli/mcp.ts`, `cli/ops.ts` |
| Several changes to a day in one write: a whole meal, what it replaces, edits of entries (`planDayChanges`, checked by `onlyDayChanged`) | `src/dayEdit.ts` |
| Protocol, backups, cloud document over REST (kept token, document reused while its update time is current, safe writes): shared by every program's connector, edit it in `../conector`, not here | `cli/kit.ts`, `scripts/mcp.sh`; this app's document in `cli/firestore.ts` |
| Food search (singular/plural, closest matches) | `searchFoodNames` in `src/foodsEdit.ts` |
| MCP writers on the raw Firestore REST tree | `src/addEntry.ts` (quick add, `addEntryMeta`), `src/foodsEdit.ts`, `src/estimateEntry.ts` |
| MCP read view of a day | `src/dayView.ts` |

The bottom bar's big Add (`NavBar` → route `/add/:date?`, `AddPage`, key `n` in `App.tsx`, `Space` in `DailyLog.tsx`; the page hides the bar) writes to the day being looked at (`addPathFrom` in `src/logDay.ts`; today's log from any other page). Progressive, with Save always there (Max hates modals and option dumps): text and Save stores no time; *Ate it just now* stamps it into the profile's time field, *Ate it before* asks for it (`eatenEarlier`); then one question per screen, yes/no first. No microphone on purpose: the browser's Web Speech API did not work on any of Max's browsers. `loggedAt` is always kept but only says when it was written down.
On a touch screen rows have no drag grip: a long press (350 ms, `TouchSensor` delay) anywhere on a row picks it up, and the click that follows the drop is swallowed (`SortableItem` in `DailyLog.tsx`, also used by `PlanEditor`).
On a touch screen the log hides keyboard hints: the shortcut panel (off by default, `?` toggles it) shows only with `(hover:hover) and (pointer:fine)`, and `.keyboard-hint` (in `index.css`) hides inline ones.
Free-text entries are quick adds with `freeText: true` and zero nutrition: the app logs them
from the Add dialog's search box (Enter when nothing matches, ⌘Enter otherwise); Claude
interprets them through the MCP (instructions in `cli/mcp.ts`). New entries carry `loggedAt`.

Pages that open from anywhere (`/add`, `/foods/new`) cancel through `src/useLeavePage.ts`, back to where they were opened; never `navigate` to a fixed page on cancel. The log keeps how it was left (selected rows, scroll, collapsed sections, unlocked days) in `viewMemory` (`src/logViewMemory.ts`): new view state that should survive a trip to another page goes there.

## Commands and gotchas

- `npm run check` (types, CLI types, lint, tests); `./deploy.sh` checks, pushes main and follows the Pages run.
- Tests are listed one by one in `tsconfig.test.json` `include`: a new `*.test.ts` must be added there.
- Trying the MCP server without touching Max's log: run `scripts/mcp.sh` (or `scripts/mcp.sh call <tool> '<json>'`) with `NUTRIAPP_DOC` set to
  another document (`users/<test>/data/appData`, seeded with a backup) and `HOME` to a temporary folder (plus
  `CLOUDSDK_CONFIG=~/.config/gcloud`), so its backups don't mix with the real ones; delete the document afterwards.
- Trying the UI locally needs no sign-in: on the dev server, `localStorage['nutriapp-dev-uid']='dev'`
  plus a seeded `nutriapp-data` opens a fake account (cloud sync fails, as expected). Routes are
  hash routes (`/#/log`, `/#/profiles`).
