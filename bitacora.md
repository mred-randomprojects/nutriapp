# Bitácora

2026-12-18 · Free-text entries ("type what you ate", interpreted later via MCP), per-profile entry fields with the Overcoming Binge Eating preset, MCP context/loggedAt, phone card layout · AddEntryDialog, entryFields.ts, DailyLog, ProfileManager, cli/mcp.ts · pending: configurable nutrients; edit answers of an existing entry · id:7aee8300
2026-12-18 · Big Add button in the bottom bar (and key n): one text box + Save, free-text entry to today · NavBar, QuickTextDialog, App.tsx · id:7aee8300
2026-12-21 · Phone log tidy-up: totals and weight on one line each (totals tap to open the detail), Entries header in one row with icons, keyboard hints hidden on touch; big Add is a docked panel with dictation, Save and More (Now/Earlier → `eatenEarlier`, entry fields) · AddComposer, useDictation, DailyLog, index.css · pending: Transcribe (Qwen3-ASR) needs the Mac, not reachable from the phone · id:ff09f26d
2026-12-21 · Max hated the docked panel and its More: Add is now a page (/add), one question per screen, Save on every one, answers advance by themselves · AddPage, App.tsx · id:ff09f26d
2026-12-21 · Phone: no drag grips; long press a row (350 ms) to move it, a tap still edits and a swipe scrolls; desktop keeps the grips · SortableItem (DailyLog), PlanEditor
2026-12-21 · Space on the log opens the big Add (/add, today's log) and `a` is the Add dialog; `n` still works anywhere, plans keep Space for their own add · DailyLog, NavBar, CLAUDE.md keymap · id:11a19ce2
