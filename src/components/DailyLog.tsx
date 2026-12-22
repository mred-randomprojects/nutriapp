import { createContext, useContext, useState, useMemo, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { format, addDays, subDays, parseISO, isValid } from "date-fns";
import { currentLogDay, currentLogDayKey } from "../logDay";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Plus,
  Trash2,
  GripVertical,
  Lock,
  LockOpen,
  AlertTriangle,
  Weight,
  MessageSquare,
  TrendingDown,
  Copy,
  CalendarCheck,
  Utensils,
  CalendarDays,
  Save,
  MoreVertical,
  ShieldCheck,
  Rows3,
  LayoutList,
  GalleryVerticalEnd,
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import {
  DndContext,
  closestCenter,
  TouchSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { AppDataHandle } from "../appDataType";
import { generateId } from "../types";
import type { DayLog, DayLogItem, DaySignOff, DayTrust, Food, LogEntry, LogEntryId, MealPlanId, NutritionGoals, NutritionValues, ProfileId, QuickAddEntry, WakeSleepSchedule } from "../types";
import { computeExpectedWeight } from "../calculator";
import { nutritionForEntry, sumNutrition, getTimeBudgetFraction } from "../nutrition";
import { normalizeForSearch } from "../search";
import {
  ENTRY_VIEWS,
  ENTRY_VIEW_LABELS,
  loadEntryView,
  nextEntryView,
  saveEntryView,
  type EntryView,
} from "../entryView";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Badge } from "./ui/badge";
import { Input } from "./ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { AddEntryDialog } from "./AddEntryDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import type { PendingAction } from "./ConfirmDialog";
import { DiscardChangesDialog } from "./DiscardChangesDialog";
import { useHasUnsavedChanges, useUnsavedChanges } from "../unsavedChanges";
import { handleFormEscapeCancel, isFormEscapeCancel } from "../formEscapeCancel";
import { useOptionListKeyboard } from "../useOptionListKeyboard";
import {
  hasPageTextSelection,
  isActivatableControlTarget,
  isCompositeWidgetTarget,
  isEditableShortcutTarget,
  isInsideModalLayer,
  isInteractiveShortcutTarget,
} from "../shortcutTargets";
import {
  canRepeatDailyLogKeyboardAction,
  dailyLogActionYieldsToFocusedControl,
  emptyEntrySelection,
  getDailyLogKeyboardAction,
  getDeleteSelectionDescription,
  getKeyboardAddEntryInsertIndex,
  getVisibleEntryIds,
  moveEntrySelection,
  moveSelectedItems,
  normalizeEntrySelection,
  selectAfterRemovingEntries,
  selectEntry,
  toggleBudgetedForSelectedItems,
  type EntrySelectionState,
} from "./dailyLogKeyboard";
import {
  cloneItemsWithNewIds,
  collectSelectedItems,
  describeRowCount,
  getDuplicateInsertIndex,
  getEntryClipboard,
  getPasteInsertIndex,
  selectInsertedItems,
  setEntryClipboard,
  withoutUnknownFoods,
} from "./entryClipboard";
import { KCAL_OVER_TOLERANCE, metricTone, type MetricKind, type MetricTone } from "./metricColor";
import { contextLine } from "../entryFields";
import type { EntryFieldDef } from "../types";

/**
 * The active profile's entry fields, for the entry cards to show each
 * entry's answers. Only the daily log provides it; plans show none.
 */
const EntryFieldsContext = createContext<ReadonlyArray<EntryFieldDef> | undefined>(undefined);


interface DailyLogProps {
  appData: AppDataHandle;
}

function formatDate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

function parseRouteDate(dateParam: string | undefined): Date | null {
  if (dateParam == null || !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return null;
  }

  const parsed = parseISO(dateParam);
  return isValid(parsed) && formatDate(parsed) === dateParam ? parsed : null;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatNutritionSummary(values: NutritionValues): string {
  return `${Math.round(values.calories)} kcal, ${formatNumber(values.protein)}g protein, ${formatNumber(values.saturatedFat)}g sat fat, ${formatNumber(values.fiber)}g fiber`;
}

function hasNutrition(values: NutritionValues): boolean {
  return values.calories > 0 || values.protein > 0 || values.saturatedFat > 0 || values.fiber > 0;
}

function addNutritionValues(
  a: NutritionValues,
  b: NutritionValues,
): NutritionValues {
  return {
    calories: Math.round((a.calories + b.calories) * 10) / 10,
    protein: Math.round((a.protein + b.protein) * 10) / 10,
    saturatedFat: Math.round((a.saturatedFat + b.saturatedFat) * 10) / 10,
    fiber: Math.round((a.fiber + b.fiber) * 10) / 10,
  };
}

function isToday(date: Date): boolean {
  return formatDate(date) === currentLogDayKey();
}

/** `Space`: the big Add (`/add`, always today's log). The Add dialog is `a`. */
function isWriteWhatYouAteShortcut(event: KeyboardEvent): boolean {
  return (
    event.code === "Space" ||
    event.key === " " ||
    event.key === "Spacebar"
  );
}

/** A paste or duplicate on a locked day: say why nothing happened, and the way out. */
const LOCKED_DAY_FEEDBACK = "Day locked · press E to edit";

function isEditModeShortcut(event: KeyboardEvent): boolean {
  return event.code === "KeyE" || event.key === "e" || event.key === "E";
}

function describeEntryAmount(entry: LogEntry, food: Food): string {
  if (entry.units != null && food.nutritionPerUnit != null) {
    return `${formatNumber(entry.units)} unit${entry.units === 1 ? "" : "s"}`;
  }

  if (food.gramsPerUnit != null && food.gramsPerUnit > 0) {
    const exactUnits = entry.grams / food.gramsPerUnit;
    if (Number.isInteger(exactUnits)) {
      return `${formatNumber(exactUnits)} unit${exactUnits === 1 ? "" : "s"} (${formatNumber(entry.grams)}g)`;
    }
  }

  return `${formatNumber(entry.grams)}g`;
}

function buildMarkdownForDay(
  dayLog: DayLog | undefined,
  foodsMap: Map<string, Food>,
  expectedWeightKg: number | null,
  dateStr: string,
): string {
  const items = dayLog?.entries ?? [];
  const totals = sumNutrition(items, foodsMap, { status: "consumed" });
  const budgetedTotals = sumNutrition(items, foodsMap, { status: "budgeted" });
  const lines = [`## ${dateStr}`];

  lines.push(`- Consumed totals: ${formatNutritionSummary(totals)}`);
  if (hasNutrition(budgetedTotals)) {
    lines.push(`- Budgeted totals: ${formatNutritionSummary(budgetedTotals)}`);
  }

  const weightNotes = dayLog?.weightNotes?.trim();
  if (
    dayLog?.weightKg != null ||
    expectedWeightKg != null ||
    (weightNotes != null && weightNotes.length > 0)
  ) {
    const weightParts: string[] = [];
    if (dayLog?.weightKg != null) {
      weightParts.push(`weight ${formatNumber(dayLog.weightKg)} kg`);
    }
    if (expectedWeightKg != null) {
      weightParts.push(`expected ${expectedWeightKg.toFixed(1)} kg`);
    }
    lines.push(
      weightParts.length > 0 ? `- Weight: ${weightParts.join(", ")}` : "- Weight:",
    );
    if (weightNotes != null && weightNotes.length > 0) {
      lines.push(`  - Note: ${weightNotes}`);
    }
  }

  const signOff = dayLog?.signOff;
  if (signOff != null) {
    const option = dayTrustOption(signOff.trust);
    lines.push(`- Sign-off: ${option.label.toLowerCase()} (${option.description.toLowerCase()})`);
    const signOffNote = signOff.note?.trim();
    if (signOffNote != null && signOffNote.length > 0) {
      lines.push(`  - Note: ${signOffNote}`);
    }
  } else {
    lines.push("- Sign-off: not signed off");
  }

  if (items.length === 0) {
    lines.push("- Entries: none");
    return lines.join("\n");
  }

  lines.push("- Entries:");

  let currentSection: string | null = null;
  for (const item of items) {
    if (item.type === "separator") {
      currentSection = item.label;
      lines.push(`  - Section: ${item.label}`);
      continue;
    }

    if (item.type === "quick-add") {
      const sectionPrefix = currentSection != null ? `[${currentSection}] ` : "";
      const statusPrefix = item.isBudgeted === true ? "[Budgeted] " : "";
      lines.push(
        `  - ${sectionPrefix}${statusPrefix}${item.name}: quick add; ${hasNutrition(item.nutrition) ? formatNutritionSummary(item.nutrition) : "not estimated yet"}`,
      );

      if (item.notes != null && item.notes.trim().length > 0) {
        lines.push(`  - Note: ${item.notes.trim()}`);
      }
      continue;
    }

    const food = foodsMap.get(item.foodId);
    if (food == null) continue;

    const sectionPrefix = currentSection != null ? `[${currentSection}] ` : "";
    const statusPrefix = item.isBudgeted === true ? "[Budgeted] " : "";
    const entryNutrition = nutritionForEntry(item, food);
    const entryLine = `  - ${sectionPrefix}${statusPrefix}${food.name}: ${describeEntryAmount(item, food)}; ${formatNutritionSummary(entryNutrition)}`;
    lines.push(entryLine);

    if (item.notes != null && item.notes.trim().length > 0) {
      lines.push(`  - Note: ${item.notes.trim()}`);
    }
  }

  return lines.join("\n");
}

interface SortableItemProps {
  item: DayLogItem;
  isLocked: boolean;
  isSelected: boolean;
  isFocused: boolean;
  onSelect: () => void;
  onNodeRef: (node: HTMLDivElement | null) => void;
  children: React.ReactNode;
}

const COARSE_POINTER_QUERY = "(hover: none) and (pointer: coarse)";

/** True on a touch screen (phone, tablet), where a grip per row is clutter. */
function useIsTouchScreen(): boolean {
  const [isTouch, setIsTouch] = useState(
    () => typeof window !== "undefined" && window.matchMedia(COARSE_POINTER_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(COARSE_POINTER_QUERY);
    const onChange = () => setIsTouch(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return isTouch;
}

/**
 * A reorderable row. With a mouse it has a grip; on a touch screen there is no
 * grip and a long press anywhere on the row picks it up (the TouchSensor's
 * delay), so a quick tap still edits and a swipe still scrolls.
 */
export function SortableItem({
  item,
  isLocked,
  isSelected,
  isFocused,
  onSelect,
  onNodeRef,
  children,
}: SortableItemProps) {
  const isTouchScreen = useIsTouchScreen();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, disabled: isLocked });
  const setCombinedNodeRef = useCallback(
    (node: HTMLDivElement | null) => {
      setNodeRef(node);
      onNodeRef(node);
    },
    [onNodeRef, setNodeRef],
  );

  // After a long-press drag the finger lifts on the card: swallow that click so
  // it doesn't open the entry's editor.
  const justDraggedRef = useRef(false);
  useEffect(() => {
    if (isDragging) {
      justDraggedRef.current = true;
      return;
    }
    if (!justDraggedRef.current) return;
    const timer = window.setTimeout(() => {
      justDraggedRef.current = false;
    }, 300);
    return () => window.clearTimeout(timer);
  }, [isDragging]);

  // Only the touch listener goes on the whole row: the pointer listener would
  // start a drag on any 5 px swipe and steal the page's scroll.
  const startTouchDrag = listeners?.onTouchStart;
  const rowDragListeners =
    isTouchScreen && !isLocked && startTouchDrag
      ? {
          onTouchStart: (event: React.TouchEvent<HTMLDivElement>) => {
            startTouchDrag(event);
          },
        }
      : undefined;

  return (
    <div
      ref={setCombinedNodeRef}
      className={`scroll-mt-4 scroll-mb-24 flex items-center gap-1 rounded-xl outline-none transition-colors ${
        isSelected ? "bg-primary/5 ring-1 ring-primary/35" : ""
      } ${isFocused ? "ring-2 ring-primary" : ""} ${
        isDragging ? "z-10 opacity-50" : ""
      } ${
        rowDragListeners ? "select-none [-webkit-touch-callout:none]" : ""
      }`}
      data-selected={isSelected ? "true" : undefined}
      tabIndex={isFocused ? 0 : -1}
      onFocus={onSelect}
      onMouseDown={onSelect}
      onClickCapture={(event) => {
        if (!justDraggedRef.current) return;
        justDraggedRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      onContextMenu={rowDragListeners ? (event) => event.preventDefault() : undefined}
      {...rowDragListeners}
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition ?? undefined,
      }}
    >
      {!isLocked && !isTouchScreen && (
        <button
          className="touch-none p-1 text-muted-foreground"
          aria-label="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" />
        </button>
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

interface EntryActionsMenuProps {
  onAddAbove: () => void;
  onAddBelow: () => void;
}

function EntryActionsMenu({
  onAddAbove,
  onAddBelow,
}: EntryActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const MENU_WIDTH = 176;
  const MENU_HEIGHT = 89;
  const MENU_GAP = 6;

  const updateMenuPosition = useCallback(() => {
    const button = buttonRef.current;
    if (button == null) return;

    const rect = button.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const opensAbove = spaceBelow < MENU_HEIGHT + MENU_GAP;
    const top = opensAbove
      ? Math.max(MENU_GAP, rect.top - MENU_HEIGHT - MENU_GAP)
      : rect.bottom + MENU_GAP;
    const left = Math.min(
      Math.max(MENU_GAP, rect.right - MENU_WIDTH),
      window.innerWidth - MENU_WIDTH - MENU_GAP,
    );

    setMenuPosition({ top, left });
  }, []);

  useEffect(() => {
    if (!open) return;
    updateMenuPosition();

    function handleClickOutside(event: MouseEvent) {
      if (
        menuRef.current != null &&
        buttonRef.current != null &&
        !menuRef.current.contains(event.target as Node) &&
        !buttonRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [open, updateMenuPosition]);

  function runAction(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div className="relative shrink-0">
      <Button
        ref={buttonRef}
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        aria-label="Entry actions"
        title="Entry actions"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
      >
        <MoreVertical className="h-4 w-4" />
      </Button>
      {open && menuPosition != null && (
        <div
          ref={menuRef}
          className="fixed z-50 w-44 rounded-lg border bg-popover p-1 shadow-lg"
          style={{ top: menuPosition.top, left: menuPosition.left }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="w-full rounded px-3 py-2 text-left text-sm hover:bg-accent"
            onClick={() => runAction(onAddAbove)}
          >
            Add above
          </button>
          <button
            className="w-full rounded px-3 py-2 text-left text-sm hover:bg-accent"
            onClick={() => runAction(onAddBelow)}
          >
            Add below
          </button>
        </div>
      )}
    </div>
  );
}

const TONE_BG: Record<MetricTone, string> = {
  good: "bg-emerald-500",
  warn: "bg-yellow-500",
  bad: "bg-red-500",
};

const TONE_TEXT: Record<MetricTone, string> = {
  good: "text-emerald-500",
  warn: "text-yellow-500",
  bad: "text-red-500",
};

interface BudgetBarProps {
  actual: number;
  budget: number;
  tone: MetricTone;
}

function BudgetBar({ actual, budget, tone }: BudgetBarProps) {
  const pct = Math.min(100, (actual / budget) * 100);
  return (
    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
      <div
        className={`h-full rounded-full transition-all duration-300 ${TONE_BG[tone]}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function SectionSubtotal({ totals }: { totals: NutritionValues }) {
  return (
    <div className="mt-1 flex justify-end gap-3 px-1 text-[11px] text-muted-foreground">
      <span>{Math.round(totals.calories)} kcal</span>
      <span>{Math.round(totals.protein)}g prot</span>
      <span>{Math.round(totals.saturatedFat)}g sat</span>
      <span>{Math.round(totals.fiber)}g fib</span>
    </div>
  );
}

interface MetricCellProps {
  actual: number;
  budget: number | null;
  dailyGoal: number | null;
  unit: string;
  label: string;
  kind?: MetricKind;
  /** Fraction over the budget that still reads yellow, not red. */
  overTolerance?: number;
}

function MetricCell({ actual, budget, dailyGoal, unit, label, kind = "limit", overTolerance = 0 }: MetricCellProps) {
  // One tone paints both the number and its bar, so they always agree.
  const tone = budget != null && budget > 0 ? metricTone(actual, budget, kind, overTolerance) : null;
  const suffix = unit !== "kcal" ? "g" : "";
  const showDailyGoal =
    dailyGoal != null &&
    budget != null &&
    Math.round(dailyGoal) !== Math.round(budget);
  return (
    <div>
      <p className={`text-lg font-bold ${tone != null ? TONE_TEXT[tone] : ""}`}>
        {Math.round(actual)}{suffix}
      </p>
      {budget != null && budget > 0 && (
        <p className="text-[10px] text-muted-foreground">
          / {Math.round(budget)}{suffix}
          {showDailyGoal === true && (
            <span className="opacity-60">
              {" "}of {Math.round(dailyGoal)}{suffix}
            </span>
          )}
        </p>
      )}
      <p className="text-[10px] text-muted-foreground">{label}</p>
      {tone != null && budget != null && (
        <BudgetBar actual={actual} budget={budget} tone={tone} />
      )}
    </div>
  );
}

interface DailyTotalsCardProps {
  totals: NutritionValues;
  budgetedTotals: NutritionValues;
  goals: NutritionGoals | null;
  schedule: WakeSleepSchedule | null;
  isSelectedDayToday: boolean;
}

function DailyTotalsCard({ totals, budgetedTotals, goals, schedule, isSelectedDayToday }: DailyTotalsCardProps) {
  const [expanded, setExpanded] = useState(false);
  const now = new Date();
  // Past midnight the open day is ending: its whole budget is available.
  const isBeforeMidnight = formatDate(now) === currentLogDayKey(now);
  const fraction = isSelectedDayToday && isBeforeMidnight
    ? getTimeBudgetFraction(now, schedule)
    : 1;

  const budgetCalories = goals != null ? goals.calories * fraction : null;
  const budgetProtein = goals != null ? goals.protein * fraction : null;
  const budgetFiber = goals != null ? goals.fiber * fraction : null;

  const KCAL_PER_GRAM_FAT = 9;
  const satFatMode = goals?.saturatedFatMode ?? "grams";
  const satFatDailyGrams = goals != null
    ? satFatMode === "percentage"
      ? (goals.calories * goals.saturatedFat / 100) / KCAL_PER_GRAM_FAT
      : goals.saturatedFat
    : null;
  const budgetSatFat = satFatDailyGrams != null ? satFatDailyGrams * fraction : null;
  const expectedTotals = addNutritionValues(totals, budgetedTotals);

  const metrics: ReadonlyArray<{
    key: string;
    actual: number;
    budget: number | null;
    dailyGoal: number | null;
    unit: string;
    label: string;
    short: string;
    kind: MetricKind;
    overTolerance: number;
  }> = [
    { key: "kcal", actual: totals.calories, budget: budgetCalories, dailyGoal: goals?.calories ?? null, unit: "kcal", label: "kcal", short: "kcal", kind: "limit", overTolerance: KCAL_OVER_TOLERANCE },
    { key: "protein", actual: totals.protein, budget: budgetProtein, dailyGoal: goals?.protein ?? null, unit: "g", label: "Protein", short: "prot", kind: "minimum", overTolerance: 0 },
    { key: "satfat", actual: totals.saturatedFat, budget: budgetSatFat, dailyGoal: satFatDailyGrams, unit: "g", label: "Sat. Fat", short: "sat", kind: "limit", overTolerance: 0 },
    { key: "fiber", actual: totals.fiber, budget: budgetFiber, dailyGoal: goals?.fiber ?? null, unit: "g", label: "Fiber", short: "fib", kind: "target", overTolerance: 0 },
  ];

  // One line: each value in its goal's color. Tapping it opens the budgets,
  // bars and the planned/expected totals.
  return (
    <Card className="mb-3">
      <button
        type="button"
        className="flex w-full items-baseline justify-between gap-2 px-3 py-2 text-left"
        aria-expanded={expanded}
        aria-label={expanded ? "Hide daily totals detail" : "Show daily totals detail"}
        onClick={() => setExpanded((value) => !value)}
      >
        {metrics.map((metric) => {
          const tone = metric.budget != null && metric.budget > 0
            ? metricTone(metric.actual, metric.budget, metric.kind, metric.overTolerance)
            : null;
          return (
            <span key={metric.key} className="whitespace-nowrap">
              <span className={`text-base font-bold ${tone != null ? TONE_TEXT[tone] : ""}`}>
                {Math.round(metric.actual)}
                {metric.unit !== "kcal" ? "g" : ""}
              </span>
              <span className="ml-0.5 text-[11px] text-muted-foreground">{metric.short}</span>
            </span>
          );
        })}
        {hasNutrition(budgetedTotals) && (
          <span className="h-1.5 w-1.5 shrink-0 self-center rounded-full bg-amber-500" title="Has planned entries" />
        )}
      </button>
      {expanded && (
        <CardContent className="px-3 pb-3 pt-0">
          <div className="grid grid-cols-4 gap-2 text-center">
            {metrics.map((metric) => (
              <MetricCell
                key={metric.key}
                actual={metric.actual}
                budget={metric.budget}
                dailyGoal={metric.dailyGoal}
                unit={metric.unit}
                label={metric.label}
                kind={metric.kind}
                overTolerance={metric.overTolerance}
              />
            ))}
          </div>
          {hasNutrition(budgetedTotals) && (
            <div className="mt-3 space-y-2">
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">Budgeted</span>
                  <span className="text-right">
                    {Math.round(budgetedTotals.calories)} kcal · {formatNumber(budgetedTotals.protein)}g protein · {formatNumber(budgetedTotals.saturatedFat)}g sat fat · {formatNumber(budgetedTotals.fiber)}g fiber
                  </span>
                </div>
              </div>
              <div className="rounded-md border border-primary/25 bg-primary/10 px-3 py-2 text-xs text-primary">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">Expected Daily Totals</span>
                  <span className="text-right">
                    {Math.round(expectedTotals.calories)} kcal · {formatNumber(expectedTotals.protein)}g protein · {formatNumber(expectedTotals.saturatedFat)}g sat fat · {formatNumber(expectedTotals.fiber)}g fiber
                  </span>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}

interface EntryCardLayoutProps {
  view: EntryView;
  isBudgeted: boolean;
  isLocked: boolean;
  onEdit: () => void;
  onToggleBudgeted: () => void;
  onAddAbove: () => void;
  onAddBelow: () => void;
  onRemove: () => void;
  imageUrl: string | null;
  imageAlt: string;
  /** Shown in the photo's place when there is none. */
  placeholder: React.ReactNode;
  title: string;
  subtitle: string;
  badges: React.ReactNode;
  notes: string | undefined;
  /** The entry's answers to the profile's entry fields, as one line. */
  contextLine?: string | null;
  /** Let a long title wrap (free text) instead of cutting it to one line. */
  wrapTitle?: boolean;
  calories: number;
  protein: number;
}

/**
 * One day-log entry as the current view draws it: "compact" a single line
 * (the day at a glance; the row's actions stay on the keyboard, the right
 * click and the edit form), "comfortable" a card with a medium photo, and
 * "gallery" a large photo above the card's row.
 */
function EntryCardLayout({
  view,
  isBudgeted,
  isLocked,
  onEdit,
  onToggleBudgeted,
  onAddAbove,
  onAddBelow,
  onRemove,
  imageUrl,
  imageAlt,
  placeholder,
  title,
  subtitle,
  badges,
  notes,
  contextLine = null,
  wrapTitle = false,
  calories,
  protein,
}: EntryCardLayoutProps) {
  const hasNotes = notes != null && notes.length > 0;
  const compactTitle = [contextLine, hasNotes ? notes : null].filter((t) => t != null).join("\n");
  const cardClass = `overflow-hidden transition-colors ${isBudgeted ? "border-amber-500/40 bg-amber-500/5" : ""} ${isLocked ? "" : "cursor-pointer hover:bg-accent/50"}`;
  const onContextMenu = isLocked
    ? undefined
    : (e: React.MouseEvent) => {
        e.preventDefault();
        onToggleBudgeted();
      };
  const thumb = (size: string) =>
    imageUrl != null ? (
      <img src={imageUrl} alt={imageAlt} loading="lazy" className={`${size} shrink-0 rounded-lg object-cover`} />
    ) : (
      <div className={`flex ${size} shrink-0 items-center justify-center rounded-lg bg-secondary text-xs font-medium`}>
        {placeholder}
      </div>
    );

  if (view === "compact") {
    return (
      <Card
        className={cardClass}
        onClick={isLocked ? undefined : onEdit}
        onContextMenu={onContextMenu}
        title={compactTitle.length > 0 ? compactTitle : undefined}
      >
        <CardContent className="flex items-center gap-2 px-2 py-1.5">
          {thumb("h-7 w-7")}
          <p className={`min-w-0 flex-1 text-sm ${wrapTitle ? "line-clamp-3" : "truncate"}`}>
            <span className="font-medium">{title}</span>
            <span className="ml-1.5 text-xs text-muted-foreground">{subtitle}</span>
            {contextLine != null && <span className="ml-1.5 text-xs text-sky-700 dark:text-sky-300">{contextLine}</span>}
            {hasNotes && <MessageSquare className="ml-1.5 inline h-3 w-3 text-muted-foreground" />}
          </p>
          {isBudgeted && (
            <Badge variant="warning" className="shrink-0 px-1.5 py-0 text-[10px]">
              Budgeted
            </Badge>
          )}
          <p className="shrink-0 text-right text-xs">
            <span className="font-medium text-primary">{Math.round(calories)} kcal</span>
            <span className="ml-1.5 text-muted-foreground">{formatNumber(protein)}g</span>
          </p>
        </CardContent>
      </Card>
    );
  }

  const row = (
    <CardContent className="p-3">
    <div className="flex items-center gap-1.5 sm:gap-3">
      {/* On a phone the photo would leave the name a few pixels: drop it there. */}
      {view === "comfortable" && !wrapTitle && <div className="hidden sm:block">{thumb("h-16 w-16")}</div>}
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-medium ${wrapTitle ? "whitespace-pre-wrap break-words" : "truncate"}`}>{title}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="text-xs text-muted-foreground">{subtitle}</p>
          {isBudgeted && (
            <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
              Budgeted
            </Badge>
          )}
          {badges}
        </div>
        {hasNotes && (
          <p className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground italic">
            <MessageSquare className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="line-clamp-2">{notes}</span>
          </p>
        )}
      </div>
      {!isLocked && (
        <Button
          variant={isBudgeted ? "outline" : "ghost"}
          size="icon"
          className="h-8 w-8 shrink-0"
          aria-label={isBudgeted ? "Mark as consumed" : "Mark as budgeted"}
          title={isBudgeted ? "Mark as consumed" : "Mark as budgeted"}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBudgeted();
          }}
        >
          {isBudgeted ? <Utensils className="h-3.5 w-3.5" /> : <CalendarCheck className="h-3.5 w-3.5" />}
        </Button>
      )}
      {!wrapTitle && (
        <div className="text-right text-xs">
          <p className="font-medium text-primary">{Math.round(calories)} kcal</p>
          <p className="text-muted-foreground">{formatNumber(protein)}g prot</p>
        </div>
      )}
      {!isLocked && <EntryActionsMenu onAddAbove={onAddAbove} onAddBelow={onAddBelow} />}
      {!isLocked && (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label="Remove entry"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <Trash2 className="h-3.5 w-3.5 text-destructive" />
        </Button>
      )}
    </div>
    {contextLine != null && (
      <p className="mt-1 text-xs text-sky-700 dark:text-sky-300">{contextLine}</p>
    )}
    </CardContent>
  );

  return (
    <Card className={cardClass} onClick={isLocked ? undefined : onEdit} onContextMenu={onContextMenu}>
      {view === "gallery" &&
        (imageUrl != null ? (
          <img src={imageUrl} alt={imageAlt} loading="lazy" className="h-56 w-full object-cover" />
        ) : (
          <div className="flex h-24 w-full items-center justify-center bg-secondary text-2xl text-muted-foreground">
            {placeholder}
          </div>
        ))}
      {row}
    </Card>
  );
}

// DUPLICATED: also defined in AddEntryDialog.tsx
type InputMode = "grams" | "units";

interface FoodEntryCardProps {
  item: LogEntry;
  food: Food;
  view: EntryView;
  isLocked: boolean;
  editRequestNonce: number | null;
  onAddAbove: () => void;
  onAddBelow: () => void;
  onRemove: () => void;
  onUpdate: (updates: { grams?: number; units?: number; notes?: string }) => void;
  onToggleBudgeted: () => void;
}

export function FoodEntryCard({ item, food, view, isLocked, editRequestNonce, onAddAbove, onAddBelow, onRemove, onUpdate, onToggleBudgeted }: FoodEntryCardProps) {
  const entryFields = useContext(EntryFieldsContext);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  const [inputMode, setInputMode] = useState<InputMode>("grams");
  const [editNotes, setEditNotes] = useState("");
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const editCardRef = useRef<HTMLDivElement>(null);
  const lastHandledEditRequestNonce = useRef<number | null>(null);

  const isUnitBased = food.nutritionPerUnit != null;
  const entryNutrition = nutritionForEntry(item, food);
  const gramsPerUnit = food.gramsPerUnit;
  const isBudgeted = item.isBudgeted === true;

  const unitCount = isUnitBased
    ? item.units
    : gramsPerUnit != null && item.grams % gramsPerUnit === 0
      ? item.grams / gramsPerUnit
      : null;

  const subtitle = isUnitBased
    ? `${item.units ?? 0} unit${(item.units ?? 0) !== 1 ? "s" : ""}`
    : unitCount != null
      ? `${unitCount} unit${unitCount !== 1 ? "s" : ""} (${item.grams}g)`
      : `${item.grams}g`;
  const parsedEditValue = parseFloat(editValue);
  const amountChanged =
    editValue.trim().length > 0 &&
    !Number.isNaN(parsedEditValue) &&
    (isUnitBased
      ? parsedEditValue !== (item.units ?? 0)
      : inputMode === "units" && gramsPerUnit != null
        ? parsedEditValue * gramsPerUnit !== item.grams
        : parsedEditValue !== item.grams);
  const invalidAmountDraft =
    editValue.trim().length === 0 ||
    (editValue.trim().length > 0 && Number.isNaN(parsedEditValue));
  const isDirty =
    isEditing &&
    (amountChanged || invalidAmountDraft || editNotes !== (item.notes ?? ""));

  useUnsavedChanges(isDirty, {
    title: "Discard entry changes?",
    description:
      "Leaving now will lose the log entry changes you have not saved.",
  });

  const requestCancel = useCallback(() => {
    if (isDirty) {
      setDiscardDialogOpen(true);
      return;
    }

    setIsEditing(false);
  }, [isDirty]);

  useEffect(() => {
    if (!isEditing) return;
    function handleClickOutside(e: MouseEvent) {
      if (
        editCardRef.current != null &&
        !editCardRef.current.contains(e.target as Node)
      ) {
        requestCancel();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isEditing, requestCancel]);

  const startEditing = useCallback(() => {
    if (isUnitBased) {
      setInputMode("units");
      setEditValue(String(item.units ?? 0));
    } else if (unitCount != null && gramsPerUnit != null) {
      setInputMode("units");
      setEditValue(String(unitCount));
    } else {
      setInputMode("grams");
      setEditValue(String(item.grams));
    }
    setEditNotes(item.notes ?? "");
    setIsEditing(true);
  }, [
    gramsPerUnit,
    isUnitBased,
    item.grams,
    item.notes,
    item.units,
    unitCount,
  ]);

  useEffect(() => {
    if (
      editRequestNonce == null ||
      isLocked ||
      lastHandledEditRequestNonce.current === editRequestNonce
    ) {
      return;
    }

    lastHandledEditRequestNonce.current = editRequestNonce;
    startEditing();
  }, [editRequestNonce, isLocked, startEditing]);

  function commitEdit() {
    const parsed = parseFloat(editValue);
    if (Number.isNaN(parsed) || parsed <= 0) {
      setIsEditing(false);
      return;
    }
    const trimmedNotes = editNotes.trim();
    const newNotes = trimmedNotes.length > 0 ? trimmedNotes : undefined;
    const notesChanged = newNotes !== (item.notes ?? undefined);

    if (isUnitBased) {
      if (parsed !== (item.units ?? 0) || notesChanged) {
        onUpdate({ grams: 0, units: parsed, notes: newNotes });
      }
    } else {
      const newGrams =
        inputMode === "units" && gramsPerUnit != null
          ? parsed * gramsPerUnit
          : parsed;
      if (newGrams !== item.grams || notesChanged) {
        onUpdate({ grams: newGrams, notes: newNotes });
      }
    }
    setDiscardDialogOpen(false);
    setIsEditing(false);
  }

  function switchMode(mode: InputMode) {
    const parsed = parseFloat(editValue);
    if (!Number.isNaN(parsed) && parsed > 0 && gramsPerUnit != null) {
      setEditValue(
        String(mode === "units" ? parsed / gramsPerUnit : parsed * gramsPerUnit),
      );
    }
    setInputMode(mode);
  }

  const foodImage =
    food.imageUrl != null ? (
      <img
        src={food.imageUrl}
        alt={food.name}
        className="h-10 w-10 rounded-lg object-cover"
      />
    ) : (
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary text-sm">
        🍽️
      </div>
    );

  if (isEditing) {
    return (
      <>
        <Card
          ref={editCardRef}
          onKeyDown={(event) => handleFormEscapeCancel(event, requestCancel)}
        >
          <CardContent className="p-3">
            <div className="flex items-center gap-3">
              {foodImage}
              <p className="min-w-0 flex-1 truncate text-sm font-medium">
                {food.name}
              </p>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label="Remove entry"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
            {!isUnitBased && gramsPerUnit != null && (
              <div className="mt-2 flex gap-2">
                <button
                  className={`flex-1 rounded-lg border px-3 py-1 text-xs transition-colors ${
                    inputMode === "grams"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-input hover:bg-accent"
                  }`}
                  onClick={() => switchMode("grams")}
                >
                  Grams
                </button>
                <button
                  className={`flex-1 rounded-lg border px-3 py-1 text-xs transition-colors ${
                    inputMode === "units"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-input hover:bg-accent"
                  }`}
                  onClick={() => switchMode("units")}
                >
                  Units ({gramsPerUnit}g)
                </button>
              </div>
            )}
            <form
              className="mt-2 flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                commitEdit();
              }}
            >
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  className="h-8 text-sm"
                  step="any"
                  autoFocus
                />
                <span className="shrink-0 text-xs text-muted-foreground">
                  {inputMode === "grams" ? "g" : "units"}
                </span>
                <Button type="submit" size="sm" className="h-8 shrink-0">
                  Save
                </Button>
              </div>
              <textarea
                spellCheck={false}
                autoCorrect="off"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Add a note…"
                className="w-full resize-none rounded-md border border-input bg-background px-3 py-1.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                rows={2}
              />
            </form>
          </CardContent>
        </Card>
        <DiscardChangesDialog
          open={discardDialogOpen}
          title="Discard entry changes?"
          description="Closing now will lose the log entry changes you have not saved."
          onStay={() => setDiscardDialogOpen(false)}
          onDiscard={() => {
            setDiscardDialogOpen(false);
            setIsEditing(false);
          }}
        />
      </>
    );
  }

  return (
    <EntryCardLayout
      view={view}
      isBudgeted={isBudgeted}
      isLocked={isLocked}
      onEdit={startEditing}
      onToggleBudgeted={onToggleBudgeted}
      onAddAbove={onAddAbove}
      onAddBelow={onAddBelow}
      onRemove={onRemove}
      imageUrl={food.imageUrl}
      imageAlt={food.name}
      placeholder="🍽️"
      title={food.name}
      subtitle={subtitle}
      badges={null}
      notes={item.notes}
      contextLine={contextLine(entryFields, item.context)}
      calories={entryNutrition.calories}
      protein={entryNutrition.protein}
    />
  );
}

interface QuickAddEntryCardProps {
  item: QuickAddEntry;
  view: EntryView;
  isLocked: boolean;
  editRequestNonce: number | null;
  onAddAbove: () => void;
  onAddBelow: () => void;
  onRemove: () => void;
  onUpdate: (updates: Partial<Omit<QuickAddEntry, "id" | "type">>) => void;
  onToggleBudgeted: () => void;
}

export function QuickAddEntryCard({ item, view, isLocked, editRequestNonce, onAddAbove, onAddBelow, onRemove, onUpdate, onToggleBudgeted }: QuickAddEntryCardProps) {
  const entryFields = useContext(EntryFieldsContext);
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editCalories, setEditCalories] = useState("");
  const [editProtein, setEditProtein] = useState("");
  const [editSaturatedFat, setEditSaturatedFat] = useState("");
  const [editFiber, setEditFiber] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const editCardRef = useRef<HTMLDivElement>(null);
  const lastHandledEditRequestNonce = useRef<number | null>(null);
  const isBudgeted = item.isBudgeted === true;
  const isDirty =
    isEditing &&
    (editName !== item.name ||
      editCalories !== String(item.nutrition.calories) ||
      editProtein !== String(item.nutrition.protein) ||
      editSaturatedFat !== String(item.nutrition.saturatedFat) ||
      editFiber !== String(item.nutrition.fiber) ||
      editNotes !== (item.notes ?? ""));

  useUnsavedChanges(isDirty, {
    title: "Discard quick-add changes?",
    description:
      "Leaving now will lose the quick-add changes you have not saved.",
  });

  const requestCancel = useCallback(() => {
    if (isDirty) {
      setDiscardDialogOpen(true);
      return;
    }

    setIsEditing(false);
  }, [isDirty]);

  useEffect(() => {
    if (!isEditing) return;
    function handleClickOutside(e: MouseEvent) {
      if (
        editCardRef.current != null &&
        !editCardRef.current.contains(e.target as Node)
      ) {
        requestCancel();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isEditing, requestCancel]);

  const startEditing = useCallback(() => {
    setEditName(item.name);
    setEditCalories(String(item.nutrition.calories));
    setEditProtein(String(item.nutrition.protein));
    setEditSaturatedFat(String(item.nutrition.saturatedFat));
    setEditFiber(String(item.nutrition.fiber));
    setEditNotes(item.notes ?? "");
    setIsEditing(true);
  }, [
    item.name,
    item.notes,
    item.nutrition.calories,
    item.nutrition.fiber,
    item.nutrition.protein,
    item.nutrition.saturatedFat,
  ]);

  useEffect(() => {
    if (
      editRequestNonce == null ||
      isLocked ||
      lastHandledEditRequestNonce.current === editRequestNonce
    ) {
      return;
    }

    lastHandledEditRequestNonce.current = editRequestNonce;
    startEditing();
  }, [editRequestNonce, isLocked, startEditing]);

  function parseEditValue(value: string): number {
    const parsed = parseFloat(value);
    return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
  }

  function commitEdit() {
    const trimmedName = editName.trim();
    if (trimmedName.length === 0) {
      setIsEditing(false);
      return;
    }

    const nutrition: NutritionValues = {
      calories: Math.round(parseEditValue(editCalories) * 10) / 10,
      protein: Math.round(parseEditValue(editProtein) * 10) / 10,
      saturatedFat: Math.round(parseEditValue(editSaturatedFat) * 10) / 10,
      fiber: Math.round(parseEditValue(editFiber) * 10) / 10,
    };
    const trimmedNotes = editNotes.trim();

    onUpdate({
      name: trimmedName,
      nutrition,
      notes: trimmedNotes.length > 0 ? trimmedNotes : undefined,
    });
    setDiscardDialogOpen(false);
    setIsEditing(false);
  }

  if (isEditing) {
    return (
      <>
        <Card
          ref={editCardRef}
          onKeyDown={(event) => handleFormEscapeCancel(event, requestCancel)}
        >
          <CardContent className="p-3">
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                commitEdit();
              }}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary text-xs font-medium">
                  QA
                </div>
                <Input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="h-8 min-w-0 flex-1 text-sm"
                  autoFocus
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  aria-label="Remove entry"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove();
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 text-destructive" />
                </Button>
              </div>
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="number"
                    value={editCalories}
                    onChange={(e) => setEditCalories(e.target.value)}
                    className="h-8 text-sm"
                    step="any"
                    min="0"
                    placeholder="kcal"
                  />
                  <Input
                    type="number"
                    value={editProtein}
                    onChange={(e) => setEditProtein(e.target.value)}
                    className="h-8 text-sm"
                    step="any"
                    min="0"
                    placeholder="protein g"
                  />
                  <Input
                    type="number"
                    value={editSaturatedFat}
                    onChange={(e) => setEditSaturatedFat(e.target.value)}
                    className="h-8 text-sm"
                    step="any"
                    min="0"
                    placeholder="sat fat g"
                  />
                  <Input
                    type="number"
                    value={editFiber}
                    onChange={(e) => setEditFiber(e.target.value)}
                    className="h-8 text-sm"
                    step="any"
                    min="0"
                    placeholder="fiber g"
                  />
                </div>
                <textarea
                  spellCheck={false}
                  autoCorrect="off"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Add a note..."
                  className="w-full resize-none rounded-md border border-input bg-background px-3 py-1.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  rows={2}
                />
                <div className="flex justify-end">
                  <Button type="submit" size="sm" className="h-8">
                    Save
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
        <DiscardChangesDialog
          open={discardDialogOpen}
          title="Discard quick-add changes?"
          description="Closing now will lose the quick-add changes you have not saved."
          onStay={() => setDiscardDialogOpen(false)}
          onDiscard={() => {
            setDiscardDialogOpen(false);
            setIsEditing(false);
          }}
        />
      </>
    );
  }

  return (
    <EntryCardLayout
      view={view}
      isBudgeted={isBudgeted}
      isLocked={isLocked}
      onEdit={startEditing}
      onToggleBudgeted={onToggleBudgeted}
      onAddAbove={onAddAbove}
      onAddBelow={onAddBelow}
      onRemove={onRemove}
      imageUrl={null}
      imageAlt={item.name}
      placeholder={item.freeText === true ? "✎" : "QA"}
      title={item.name}
      wrapTitle={item.freeText === true}
      subtitle={item.freeText === true ? "Text" : "Quick add"}
      badges={
        <>
          {!hasNutrition(item.nutrition) && (
            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
              {item.freeText === true ? "To interpret" : "Not estimated"}
            </Badge>
          )}
          {item.eatenEarlier === true && (
            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
              Eaten earlier
            </Badge>
          )}
        </>
      }
      notes={item.notes}
      contextLine={contextLine(entryFields, item.context)}
      calories={item.nutrition.calories}
      protein={item.nutrition.protein}
    />
  );
}
interface WeightInputProps {
  weightKg: number | undefined;
  weightNotes: string | undefined;
  expectedWeightKg: number | null;
  isLocked: boolean;
  onSave: (weightKg: number | undefined, weightNotes: string | undefined) => void;
}

function WeightInput({
  weightKg,
  weightNotes,
  expectedWeightKg,
  isLocked,
  onSave,
}: WeightInputProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const savedWeightValue = weightKg != null ? String(weightKg) : "";
  const savedWeightNotes = weightNotes ?? "";
  const isDirty =
    isEditing &&
    (editValue !== savedWeightValue || editNotes !== savedWeightNotes);

  useUnsavedChanges(isDirty, {
    title: "Discard weight changes?",
    description:
      "Leaving now will lose the weight changes you have not saved.",
  });

  function startEditing() {
    setEditValue(savedWeightValue);
    setEditNotes(savedWeightNotes);
    setIsEditing(true);
  }

  function parseWeightDraft(): number | undefined | null {
    const trimmed = editValue.trim();
    if (trimmed === "") {
      return undefined;
    }

    const parsed = parseFloat(trimmed);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return null;
    }

    return Math.round(parsed * 10) / 10;
  }

  function commitEdit() {
    const parsedWeight = parseWeightDraft();
    if (parsedWeight === null) return;

    const trimmedNotes = editNotes.trim();
    const newNotes = trimmedNotes.length > 0 ? trimmedNotes : undefined;
    onSave(parsedWeight, newNotes);
    setDiscardDialogOpen(false);
    setIsEditing(false);
  }

  function requestCancel() {
    if (isDirty) {
      setDiscardDialogOpen(true);
      return;
    }

    setIsEditing(false);
  }

  if (isEditing) {
    return (
      <>
        <Card
          className="mb-4"
          onKeyDown={(event) => handleFormEscapeCancel(event, requestCancel)}
        >
          <CardContent className="p-3">
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                commitEdit();
              }}
            >
              <div className="flex items-center gap-2">
                <Weight className="h-4 w-4 shrink-0 text-muted-foreground" />
                <Input
                  type="number"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  placeholder="e.g. 75.2"
                  className="h-8 text-sm"
                  step="0.1"
                  min="0"
                  autoFocus
                />
                <span className="shrink-0 text-xs text-muted-foreground">kg</span>
                <Button type="submit" size="sm" className="h-8 shrink-0">
                  Save
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 shrink-0"
                  onClick={requestCancel}
                >
                  Cancel
                </Button>
              </div>
              <textarea
                spellCheck={false}
                autoCorrect="off"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Add a note..."
                className="w-full resize-none rounded-md border border-input bg-background px-3 py-1.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                rows={2}
              />
            </form>
          </CardContent>
        </Card>
        <DiscardChangesDialog
          open={discardDialogOpen}
          title="Discard weight changes?"
          description="Closing now will lose the weight changes you have not saved."
          onStay={() => setDiscardDialogOpen(false)}
          onDiscard={() => {
            setDiscardDialogOpen(false);
            setIsEditing(false);
          }}
        />
      </>
    );
  }

  const delta = weightKg != null && expectedWeightKg != null
    ? weightKg - expectedWeightKg
    : null;
  const displayWeightNotes = weightNotes?.trim();

  // One line: the weight, the expected one with the difference, the note cut short.
  return (
    <Card
      className={`mb-3 transition-colors ${isLocked ? "" : "cursor-pointer hover:bg-accent/50"}`}
      onClick={isLocked ? undefined : startEditing}
    >
      <CardContent className="flex items-center gap-2 px-3 py-2 text-sm">
        <Weight className="h-4 w-4 shrink-0 text-muted-foreground" />
        {weightKg != null ? (
          <span className="shrink-0 font-medium">{weightKg} kg</span>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">
            {isLocked ? "No weight" : "Log weight"}
          </span>
        )}
        {expectedWeightKg != null && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <TrendingDown className="h-3 w-3" />
            {expectedWeightKg.toFixed(1)}
            {delta != null && (
              <span className={`font-medium ${delta > 0 ? "text-red-500" : "text-emerald-600"}`}>
                {delta > 0 ? "+" : ""}{delta.toFixed(1)}
              </span>
            )}
          </span>
        )}
        {displayWeightNotes != null && displayWeightNotes.length > 0 && (
          <span className="min-w-0 truncate text-xs italic text-muted-foreground" title={displayWeightNotes}>
            {displayWeightNotes}
          </span>
        )}
      </CardContent>
    </Card>
  );
}

const DAY_TRUST_OPTIONS: ReadonlyArray<{
  trust: DayTrust;
  label: string;
  description: string;
  badgeVariant: "success" | "warning" | "destructive";
}> = [
  { trust: "complete", label: "Complete", description: "Everything logged and estimated", badgeVariant: "success" },
  { trust: "mostly", label: "Mostly", description: "A few guesses or a small gap", badgeVariant: "warning" },
  { trust: "rough", label: "Rough", description: "Things forgotten or barely estimated", badgeVariant: "destructive" },
];

function dayTrustOption(trust: DayTrust) {
  return DAY_TRUST_OPTIONS.find((option) => option.trust === trust) ?? DAY_TRUST_OPTIONS[0];
}

interface PendingEntries {
  /** Free text, complete as written: Claude interprets it later. */
  toInterpret: number;
  /** Quick adds saved with just a name: their nutrition is missing. */
  unestimated: number;
}

function countPendingEntries(items: ReadonlyArray<DayLogItem>): PendingEntries {
  const pending: PendingEntries = { toInterpret: 0, unestimated: 0 };
  for (const item of items) {
    if (item.type !== "quick-add" || hasNutrition(item.nutrition)) continue;
    if (item.freeText === true) pending.toInterpret += 1;
    else pending.unestimated += 1;
  }
  return pending;
}

/** Only a missing estimate is a warning; free text is already logged in full. */
function PendingEntriesNote({ pending, className = "" }: { pending: PendingEntries; className?: string }) {
  const { toInterpret, unestimated } = pending;
  return (
    <>
      {toInterpret > 0 && (
        <p className={`text-xs text-muted-foreground ${className}`}>
          {toInterpret} {toInterpret === 1 ? "entry" : "entries"} logged, calories pending until Claude interprets{" "}
          {toInterpret === 1 ? "it" : "them"}
        </p>
      )}
      {unestimated > 0 && (
        <p className={`flex items-center gap-1 text-xs text-amber-500 ${className}`}>
          <AlertTriangle className="h-3 w-3 shrink-0" />
          {unestimated} {unestimated === 1 ? "entry" : "entries"} not estimated yet
        </p>
      )}
    </>
  );
}

interface DaySignOffCardProps {
  signOff: DaySignOff | undefined;
  pendingEntries: PendingEntries;
  openRequestNonce: number | null;
  onSave: (signOff: DaySignOff | undefined) => void;
}

function DaySignOffCard({ signOff, pendingEntries, openRequestNonce, onSave }: DaySignOffCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editTrust, setEditTrust] = useState<DayTrust | null>(null);
  const [editNote, setEditNote] = useState("");
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  const lastHandledOpenRequestNonce = useRef<number | null>(null);
  const optionRefs = useRef(new Map<DayTrust, HTMLButtonElement>());
  const savedTrust = signOff?.trust ?? null;
  const savedNote = signOff?.note ?? "";
  const isDirty = isEditing && (editTrust !== savedTrust || editNote !== savedNote);

  useUnsavedChanges(isDirty, {
    title: "Discard sign-off changes?",
    description: "Leaving now will lose the sign-off changes you have not saved.",
  });

  const startEditing = useCallback(() => {
    setEditTrust(savedTrust);
    setEditNote(savedNote);
    setIsEditing(true);
  }, [savedTrust, savedNote]);

  useEffect(() => {
    if (openRequestNonce == null || lastHandledOpenRequestNonce.current === openRequestNonce) {
      return;
    }
    lastHandledOpenRequestNonce.current = openRequestNonce;
    startEditing();
  }, [openRequestNonce, startEditing]);

  useEffect(() => {
    if (!isEditing) return;
    optionRefs.current.get(editTrust ?? "complete")?.focus();
    // Focus the picked level once, when the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing]);

  function commitEdit(trust = editTrust) {
    if (trust == null) return;
    const trimmedNote = editNote.trim();
    onSave({
      trust,
      signedAt: new Date().toISOString(),
      note: trimmedNote.length > 0 ? trimmedNote : undefined,
    });
    setDiscardDialogOpen(false);
    setIsEditing(false);
  }

  function requestCancel() {
    if (isDirty) {
      setDiscardDialogOpen(true);
      return;
    }
    setIsEditing(false);
  }

  function handleTrustKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.key === "Enter") {
      // Enter confirms: sign off with the level that has the focus.
      const focused = DAY_TRUST_OPTIONS.find(
        (option) => optionRefs.current.get(option.trust) === event.target,
      );
      if (focused == null) return;
      event.preventDefault();
      commitEdit(focused.trust);
      return;
    }
    const step =
      event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? 1
          : 0;
    if (step === 0) return;
    // Taken here so the page's ← / → day navigation does not also run.
    event.preventDefault();
    const index = DAY_TRUST_OPTIONS.findIndex((option) => option.trust === editTrust);
    const nextIndex =
      index < 0
        ? step > 0 ? 0 : DAY_TRUST_OPTIONS.length - 1
        : (index + step + DAY_TRUST_OPTIONS.length) % DAY_TRUST_OPTIONS.length;
    const next = DAY_TRUST_OPTIONS[nextIndex].trust;
    setEditTrust(next);
    optionRefs.current.get(next)?.focus();
  }

  if (isEditing) {
    return (
      <>
        <Card
          className="mb-4"
          onKeyDown={(event) => handleFormEscapeCancel(event, requestCancel)}
        >
          <CardContent className="p-3">
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                commitEdit();
              }}
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">How much do you trust this day's log?</span>
              </div>
              <div
                role="radiogroup"
                aria-label="Trust in this day's log"
                className="grid grid-cols-3 gap-2"
                onKeyDown={handleTrustKeyDown}
              >
                {DAY_TRUST_OPTIONS.map((option) => {
                  const isChecked = editTrust === option.trust;
                  return (
                    <button
                      key={option.trust}
                      ref={(node) => {
                        if (node == null) optionRefs.current.delete(option.trust);
                        else optionRefs.current.set(option.trust, node);
                      }}
                      type="button"
                      role="radio"
                      aria-checked={isChecked}
                      // One tab stop for the group, so Tab goes on to the note.
                      tabIndex={(editTrust ?? DAY_TRUST_OPTIONS[0].trust) === option.trust ? 0 : -1}
                      onClick={() => setEditTrust(option.trust)}
                      className={`rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${isChecked ? "border-primary bg-primary/10" : "border-input hover:bg-accent/50"}`}
                    >
                      <span className="block text-sm font-medium">{option.label}</span>
                      <span className="block text-[11px] leading-tight text-muted-foreground">
                        {option.description}
                      </span>
                    </button>
                  );
                })}
              </div>
              <PendingEntriesNote pending={pendingEntries} />
              <textarea
                spellCheck={false}
                autoCorrect="off"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="What's missing or guessed? (optional)"
                className="w-full resize-none rounded-md border border-input bg-background px-3 py-1.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                rows={2}
              />
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm" className="h-8" disabled={editTrust == null}>
                  Sign off
                </Button>
                <Button type="button" variant="ghost" size="sm" className="h-8" onClick={requestCancel}>
                  Cancel
                </Button>
                {signOff != null && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-8 text-muted-foreground"
                    onClick={() => {
                      onSave(undefined);
                      setDiscardDialogOpen(false);
                      setIsEditing(false);
                    }}
                  >
                    Remove sign-off
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
        <DiscardChangesDialog
          open={discardDialogOpen}
          title="Discard sign-off changes?"
          description="Closing now will lose the sign-off changes you have not saved."
          onStay={() => setDiscardDialogOpen(false)}
          onDiscard={() => {
            setDiscardDialogOpen(false);
            setIsEditing(false);
          }}
        />
      </>
    );
  }

  const option = signOff != null ? dayTrustOption(signOff.trust) : null;
  const displayNote = signOff?.note?.trim();

  return (
    <Card className="mb-4 cursor-pointer transition-colors hover:bg-accent/50" onClick={startEditing}>
      <CardContent className="p-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Sign-off</span>
          {option != null && signOff != null ? (
            <span className="ml-auto flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {format(parseISO(signOff.signedAt), "MMM d, HH:mm")}
              </span>
              <Badge variant={option.badgeVariant} className="px-1.5 py-0 text-[10px]">
                {option.label}
              </Badge>
            </span>
          ) : (
            <span className="ml-auto text-xs text-muted-foreground">
              Not signed off<span className="keyboard-hint"> · <kbd className="font-mono">S</kbd></span>
            </span>
          )}
        </div>
        <PendingEntriesNote pending={pendingEntries} className="mt-1.5" />
        {displayNote != null && displayNote.length > 0 && (
          <p className="mt-1.5 flex items-start gap-1 text-xs text-muted-foreground italic">
            <MessageSquare className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="line-clamp-2">{displayNote}</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

interface EntryShortcutPanelProps {
  selectedCount: number;
}

function EntryShortcutPanel({ selectedCount }: EntryShortcutPanelProps) {
  const rowLabel = selectedCount === 1 ? "row" : "rows";
  const shortcuts = [
    { keys: "Enter", label: "Edit" },
    { keys: "A", label: "Add below" },
    { keys: "Space", label: "Write what you ate" },
    { keys: "M/B", label: "Budget" },
    { keys: "Del", label: "Delete" },
    { keys: "Option ↑/↓", label: "Move" },
    { keys: "⌘C/⌘V", label: "Copy/Paste" },
    { keys: "⌘D", label: "Duplicate" },
    { keys: "Shift ↑/↓", label: "Extend" },
    { keys: "V", label: "View" },
    { keys: "?", label: "Shortcuts" },
  ];

  return (
    <div className="fixed bottom-20 left-1/2 z-40 hidden w-[min(calc(100vw-2rem),44rem)] [@media(hover:hover)_and_(pointer:fine)]:block -translate-x-1/2 rounded-lg border bg-card/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
        <span className="font-medium text-foreground">
          {selectedCount} {rowLabel} selected
        </span>
        {shortcuts.map((shortcut) => (
          <span
            key={shortcut.label}
            className="inline-flex items-center gap-1.5 text-muted-foreground"
          >
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              {shortcut.keys}
            </kbd>
            <span>{shortcut.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * How the log was left, so that leaving it (for Add, another tab) and coming
 * back finds it the same: the selected rows, what was collapsed or unlocked,
 * and the scroll. Lives as long as the page is loaded.
 */
interface LogViewMemory {
  /** The profile and day the selection and the scroll belong to. */
  dayKey: string | null;
  selection: EntrySelectionState;
  scrollY: number;
  collapsedSections: Set<LogEntryId>;
  editModeByDate: Map<string, boolean>;
}

const viewMemory: LogViewMemory = {
  dayKey: null,
  selection: emptyEntrySelection,
  scrollY: 0,
  collapsedSections: new Set(),
  editModeByDate: new Map(),
};

export function DailyLog({ appData }: DailyLogProps) {
  const navigate = useNavigate();
  const { date: routeDateParam } = useParams<{ date: string }>();
  const {
    activeProfile,
    foodsMap,
    addLogEntry,
    addQuickAddEntry,
    addSeparator,
    insertLogItems,
    removeLogEntry,
    removeLogEntries,
    reorderLogEntries,
    updateLogEntry,
    updateQuickAddEntry,
    saveMealPlanFromDay,
    applyMealPlanToDay,
    updateDayLogWeight,
    updateDaySignOff,
  } = appData;
  const routeDate = useMemo(
    () => parseRouteDate(routeDateParam),
    [routeDateParam],
  );
  const selectedDate = useMemo(() => routeDate ?? currentLogDay(), [routeDate]);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addEntryInsertIndex, setAddEntryInsertIndex] = useState<
    number | undefined
  >(undefined);
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [planMenuOpen, setPlanMenuOpen] = useState(false);
  const [savePlanDialogOpen, setSavePlanDialogOpen] = useState(false);
  const [savePlanDiscardOpen, setSavePlanDiscardOpen] = useState(false);
  const [planName, setPlanName] = useState("");
  const [planSearch, setPlanSearch] = useState("");
  const [editModeByDate, setEditModeByDate] = useState<Map<string, boolean>>(viewMemory.editModeByDate);
  const [collapsedSections, setCollapsedSections] = useState<Set<LogEntryId>>(viewMemory.collapsedSections);
  const [entryView, setEntryViewState] = useState<EntryView>(loadEntryView);
  const setEntryView = useCallback((view: EntryView) => {
    setEntryViewState(view);
    saveEntryView(view);
  }, []);
  const viewDayKey = `${activeProfile?.id ?? ""}/${formatDate(selectedDate)}`;
  const [entrySelection, setEntrySelection] = useState<EntrySelectionState>(() =>
    viewMemory.dayKey === viewDayKey ? viewMemory.selection : emptyEntrySelection,
  );
  const [editEntryRequest, setEditEntryRequest] = useState<{
    entryId: LogEntryId;
    nonce: number;
  } | null>(null);
  const [shortcutPanelHidden, setShortcutPanelHidden] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingAction | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [planFeedback, setPlanFeedback] = useState<string | null>(null);
  const copyMenuRef = useRef<HTMLDivElement>(null);
  const planMenuRef = useRef<HTMLDivElement>(null);
  const entryRowRefs = useRef<Map<LogEntryId, HTMLDivElement>>(new Map());
  const nextEditEntryRequestNonce = useRef(0);
  const hasUnsavedChanges = useHasUnsavedChanges();

  // Long press to pick up a row on the phone: long enough that a tap edits.
  const touchSensor = useSensor(TouchSensor, {
    activationConstraint: { delay: 350, tolerance: 8 },
  });
  const pointerSensor = useSensor(PointerSensor, {
    activationConstraint: { distance: 5 },
  });
  const sensors = useSensors(pointerSensor, touchSensor);

  const navigateToDate = useCallback(
    (date: Date) => navigate(`/log/${formatDate(date)}`),
    [navigate],
  );
  const goToToday = useCallback(
    () => navigateToDate(currentLogDay()),
    [navigateToDate],
  );
  const openAddEntry = useCallback((insertIndex?: number) => {
    setAddEntryInsertIndex(insertIndex);
    setAddDialogOpen(true);
  }, []);
  const setEntryRowRef = useCallback(
    (entryId: LogEntryId, node: HTMLDivElement | null) => {
      if (node == null) {
        entryRowRefs.current.delete(entryId);
      } else {
        entryRowRefs.current.set(entryId, node);
      }
    },
    [],
  );

  const savePlanDirty = savePlanDialogOpen && planName.trim().length > 0;
  const dateStr = formatDate(selectedDate);
  const isSelectedDayToday = isToday(selectedDate);
  const isEditable = editModeByDate.get(dateStr) ?? isSelectedDayToday;
  const isLocked = !isEditable;
  const [signOffRequestNonce, setSignOffRequestNonce] = useState<number | null>(null);
  const dayLog = useMemo(() => {
    if (activeProfile == null) return undefined;
    return activeProfile.dayLogs.find((dl) => dl.date === dateStr);
  }, [activeProfile, dateStr]);
  const visibleEntryIds = useMemo(
    () => getVisibleEntryIds(dayLog?.entries ?? [], collapsedSections),
    [collapsedSections, dayLog?.entries],
  );
  const entryOrderKey = useMemo(
    () => dayLog?.entries.map((entry) => entry.id).join("\u0000") ?? "",
    [dayLog?.entries],
  );
  const toggleEditMode = useCallback(() => {
    setEditModeByDate((prev) => {
      const next = new Map(prev);
      const currentValue = next.get(dateStr) ?? isSelectedDayToday;
      next.set(dateStr, !currentValue);
      return next;
    });
  }, [dateStr, isSelectedDayToday]);

  useUnsavedChanges(savePlanDirty, {
    title: "Discard saved plan?",
    description:
      "Leaving now will lose the meal plan name you have not saved.",
  });

  useEffect(() => {
    if (routeDate != null) return;
    navigate(`/log/${currentLogDayKey()}`, { replace: true });
  }, [navigate, routeDate]);

  useEffect(() => {
    setEntrySelection((prev) => normalizeEntrySelection(prev, visibleEntryIds));
  }, [visibleEntryIds]);

  // Before the effect below, which would otherwise scroll from the top. It
  // also keeps the scroll on the way out, while the rows are still there.
  useLayoutEffect(() => {
    if (viewMemory.dayKey === viewDayKey) window.scrollTo(0, viewMemory.scrollY);
    return () => {
      viewMemory.dayKey = viewDayKey;
      viewMemory.scrollY = window.scrollY;
    };
  }, [viewDayKey]);

  useEffect(() => {
    viewMemory.selection = entrySelection;
    viewMemory.collapsedSections = collapsedSections;
    viewMemory.editModeByDate = editModeByDate;
  }, [collapsedSections, editModeByDate, entrySelection]);

  useEffect(() => {
    if (entrySelection.focusedId == null) return;
    entryRowRefs.current.get(entrySelection.focusedId)?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [entryOrderKey, entrySelection.focusedId]);

  const selectedEntryIds = entrySelection.selectedIds;
  const selectedVisibleItems = useMemo(() => {
    if (dayLog == null || selectedEntryIds.length === 0) return [];
    const selectedIdSet = new Set(selectedEntryIds);
    const visibleIdSet = new Set(visibleEntryIds);
    return dayLog.entries.filter(
      (item) => selectedIdSet.has(item.id) && visibleIdSet.has(item.id),
    );
  }, [dayLog, selectedEntryIds, visibleEntryIds]);
  const selectedEntryIdSet = useMemo(
    () => new Set(selectedEntryIds),
    [selectedEntryIds],
  );

  useEffect(() => {
    if (selectedVisibleItems.length === 0) {
      setShortcutPanelHidden(false);
    }
  }, [selectedVisibleItems.length]);

  const selectVisibleEntry = useCallback(
    (entryId: LogEntryId) => {
      setEntrySelection(selectEntry(entryId, visibleEntryIds));
    },
    [visibleEntryIds],
  );

  const requestDeleteSelectedEntries = useCallback(() => {
    if (
      activeProfile == null ||
      dayLog == null ||
      isLocked ||
      selectedVisibleItems.length === 0
    ) {
      return;
    }

    const idsToDelete = selectedVisibleItems.map((item) => item.id);
    const removedIds = new Set(idsToDelete);
    const title =
      selectedVisibleItems.length === 1
        ? selectedVisibleItems[0].type === "separator"
          ? "Remove section"
          : "Remove entry"
        : "Remove selected rows";
    const description = getDeleteSelectionDescription(
      selectedVisibleItems.length,
    );

    setPendingDelete({
      title,
      description,
      confirmLabel: "Delete from all devices",
      onConfirm: () => {
        removeLogEntries(activeProfile.id as ProfileId, dateStr, idsToDelete);
        setEntrySelection((prev) =>
          selectAfterRemovingEntries(prev, visibleEntryIds, removedIds),
        );
      },
    });
  }, [
    activeProfile,
    dateStr,
    dayLog,
    isLocked,
    removeLogEntries,
    selectedVisibleItems,
    visibleEntryIds,
  ]);

  const moveSelectedEntries = useCallback(
    (direction: "up" | "down") => {
      if (
        activeProfile == null ||
        dayLog == null ||
        isLocked ||
        selectedVisibleItems.length === 0
      ) {
        return;
      }

      const reordered = moveSelectedItems(
        dayLog.entries,
        selectedEntryIds,
        direction,
      );
      const orderChanged = reordered.some(
        (item, index) => item.id !== dayLog.entries[index].id,
      );
      if (!orderChanged) return;
      reorderLogEntries(activeProfile.id as ProfileId, dateStr, reordered);
    },
    [
      activeProfile,
      dateStr,
      dayLog,
      isLocked,
      reorderLogEntries,
      selectedEntryIds,
      selectedVisibleItems.length,
    ],
  );

  const toggleBudgetedForSelectedEntries = useCallback(() => {
    if (
      activeProfile == null ||
      dayLog == null ||
      isLocked ||
      selectedVisibleItems.length === 0
    ) {
      return;
    }

    const updatedEntries = toggleBudgetedForSelectedItems(
      dayLog.entries,
      selectedEntryIds,
    );
    const changed = updatedEntries.some(
      (item, index) => item !== dayLog.entries[index],
    );
    if (!changed) return;
    reorderLogEntries(activeProfile.id as ProfileId, dateStr, updatedEntries);
  }, [
    activeProfile,
    dateStr,
    dayLog,
    isLocked,
    reorderLogEntries,
    selectedEntryIds,
    selectedVisibleItems.length,
  ]);

  const addBelowFocusedEntry = useCallback(() => {
    if (isLocked) return;
    const insertIndex =
      dayLog == null
        ? undefined
        : getKeyboardAddEntryInsertIndex(dayLog.entries, entrySelection);
    openAddEntry(insertIndex);
  }, [dayLog, entrySelection, isLocked, openAddEntry]);

  const copySelectedEntries = useCallback(() => {
    if (dayLog == null || selectedVisibleItems.length === 0) return;
    const copied = collectSelectedItems(
      dayLog.entries,
      selectedVisibleItems.map((item) => item.id),
      collapsedSections,
    );
    setEntryClipboard(copied);
    setCopyFeedback(`Copied ${describeRowCount(copied.length)}`);
  }, [collapsedSections, dayLog, selectedVisibleItems]);

  const insertEntriesAndSelect = useCallback(
    (items: ReadonlyArray<DayLogItem>, insertIndex: number, label: string) => {
      if (activeProfile == null) return;
      insertLogItems(activeProfile.id as ProfileId, dateStr, items, insertIndex, label);
      // Rows pasted below a collapsed section's header land inside it: open
      // it, or they would be selected and out of sight.
      const focusedId = entrySelection.focusedId;
      if (focusedId != null && collapsedSections.has(focusedId)) {
        setCollapsedSections((prev) => {
          const next = new Set(prev);
          next.delete(focusedId);
          return next;
        });
      }
      const selection = selectInsertedItems(items);
      if (selection != null) setEntrySelection(selection);
    },
    [activeProfile, collapsedSections, dateStr, entrySelection.focusedId, insertLogItems],
  );

  const pasteEntries = useCallback(() => {
    if (activeProfile == null) return;
    if (isLocked) {
      setCopyFeedback(LOCKED_DAY_FEEDBACK);
      return;
    }
    const rows = withoutUnknownFoods(getEntryClipboard(), (foodId) =>
      foodsMap.has(foodId),
    );
    if (rows.length === 0) return;
    const entries = dayLog?.entries ?? [];
    const pasted = cloneItemsWithNewIds(rows, generateId);
    insertEntriesAndSelect(
      pasted,
      getPasteInsertIndex(entries, normalizeEntrySelection(entrySelection, visibleEntryIds)),
      `Paste ${describeRowCount(pasted.length)}`,
    );
  }, [
    activeProfile,
    dayLog,
    entrySelection,
    foodsMap,
    insertEntriesAndSelect,
    isLocked,
    visibleEntryIds,
  ]);

  const duplicateSelectedEntries = useCallback(() => {
    if (dayLog == null || selectedVisibleItems.length === 0) return;
    if (isLocked) {
      setCopyFeedback(LOCKED_DAY_FEEDBACK);
      return;
    }
    const copied = collectSelectedItems(
      dayLog.entries,
      selectedVisibleItems.map((item) => item.id),
      collapsedSections,
    );
    const duplicates = cloneItemsWithNewIds(copied, generateId);
    insertEntriesAndSelect(
      duplicates,
      getDuplicateInsertIndex(dayLog.entries, copied),
      `Duplicate ${describeRowCount(duplicates.length)}`,
    );
  }, [collapsedSections, dayLog, insertEntriesAndSelect, isLocked, selectedVisibleItems]);

  const requestEditSelectedEntry = useCallback(() => {
    if (isLocked || selectedVisibleItems.length !== 1) return;

    const selectedItem = selectedVisibleItems[0];
    if (selectedItem.type === "separator") return;
    if (
      selectedItem.type !== "quick-add" &&
      foodsMap.get(selectedItem.foodId) == null
    ) {
      return;
    }

    nextEditEntryRequestNonce.current += 1;
    setEditEntryRequest({
      entryId: selectedItem.id,
      nonce: nextEditEntryRequestNonce.current,
    });
  }, [foodsMap, isLocked, selectedVisibleItems]);

  const toggleShortcutPanel = useCallback(() => {
    if (selectedVisibleItems.length === 0) return;
    setShortcutPanelHidden((prev) => !prev);
  }, [selectedVisibleItems.length]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || hasUnsavedChanges) return;
      if (isEditableShortcutTarget(e.target)) return;
      // A dialog or menu on top owns every key while it is up — including the
      // palette, whose commands are plain buttons this page must not read
      // arrows from.
      if (isInsideModalLayer(e.target)) return;

      const keyboardAction = getDailyLogKeyboardAction(e);
      if (keyboardAction != null) {
        // `Esc` backs out of whatever is on top and is never anyone else's key.
        // Past that, only the focused element's *own* keys are conceded: the
        // arrows inside a menu or listbox, `Enter` on a button. A focused
        // button does not get to swallow `↑ / ↓`, `a`, `m`/`b` or `Delete` —
        // one click on the nav bar used to leave the whole grammar dead.
        const isClearSelectionAction = keyboardAction.type === "clear-selection";
        const focusedElementOwnsKey =
          !isClearSelectionAction &&
          (isCompositeWidgetTarget(e.target) ||
            (dailyLogActionYieldsToFocusedControl(keyboardAction) &&
              isActivatableControlTarget(e.target)));
        if (
          activeProfile == null ||
          addDialogOpen ||
          savePlanDialogOpen ||
          savePlanDiscardOpen ||
          pendingDelete != null ||
          copyMenuOpen ||
          planMenuOpen ||
          focusedElementOwnsKey
        ) {
          return;
        }
        // With nothing of ours to act on, `⌘C` / `⌘V` / `⌘D` stay the
        // browser's: copying selected text, for one.
        if (
          (keyboardAction.type === "copy-selection" &&
            (selectedVisibleItems.length === 0 || hasPageTextSelection())) ||
          (keyboardAction.type === "duplicate-selection" &&
            selectedVisibleItems.length === 0) ||
          (keyboardAction.type === "paste" && getEntryClipboard().length === 0)
        ) {
          return;
        }

        e.preventDefault();
        if (e.repeat && !canRepeatDailyLogKeyboardAction(keyboardAction)) {
          return;
        }

        if (keyboardAction.type === "select") {
          setEntrySelection((prev) =>
            moveEntrySelection(
              prev,
              visibleEntryIds,
              keyboardAction.direction,
              keyboardAction.extend,
            ),
          );
        } else if (keyboardAction.type === "move-selection") {
          moveSelectedEntries(keyboardAction.direction);
        } else if (keyboardAction.type === "delete-selection") {
          requestDeleteSelectedEntries();
        } else if (keyboardAction.type === "edit-selection") {
          requestEditSelectedEntry();
        } else if (keyboardAction.type === "clear-selection") {
          setEntrySelection(emptyEntrySelection);
        } else if (keyboardAction.type === "toggle-budgeted") {
          toggleBudgetedForSelectedEntries();
        } else if (keyboardAction.type === "toggle-shortcuts") {
          toggleShortcutPanel();
        } else if (keyboardAction.type === "copy-selection") {
          copySelectedEntries();
        } else if (keyboardAction.type === "paste") {
          pasteEntries();
        } else if (keyboardAction.type === "duplicate-selection") {
          duplicateSelectedEntries();
        } else {
          addBelowFocusedEntry();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (isWriteWhatYouAteShortcut(e)) {
        if (
          activeProfile == null ||
          addDialogOpen ||
          savePlanDialogOpen ||
          savePlanDiscardOpen ||
          pendingDelete != null ||
          copyMenuOpen ||
          planMenuOpen ||
          isInteractiveShortcutTarget(e.target)
        ) {
          return;
        }

        e.preventDefault();
        if (!e.repeat) {
          navigate(`/add/${dateStr}`);
        }
        return;
      }

      if (isEditModeShortcut(e)) {
        if (
          activeProfile == null ||
          addDialogOpen ||
          savePlanDialogOpen ||
          savePlanDiscardOpen ||
          pendingDelete != null ||
          copyMenuOpen ||
          planMenuOpen
        ) {
          return;
        }

        e.preventDefault();
        if (!e.repeat) {
          toggleEditMode();
        }
        return;
      } else if (e.key === "t" || e.key === "T") {
        goToToday();
      } else if (e.key === "v" || e.key === "V") {
        if (e.repeat) return;
        e.preventDefault();
        setEntryView(nextEntryView(entryView));
      } else if (e.code === "KeyS" || e.key === "s" || e.key === "S") {
        if (
          activeProfile == null ||
          addDialogOpen ||
          savePlanDialogOpen ||
          savePlanDiscardOpen ||
          pendingDelete != null ||
          copyMenuOpen ||
          planMenuOpen ||
          e.repeat
        ) {
          return;
        }
        e.preventDefault();
        setSignOffRequestNonce((nonce) => (nonce ?? 0) + 1);
      } else if (e.key === "ArrowLeft") {
        navigateToDate(subDays(selectedDate, 1));
      } else if (e.key === "ArrowRight") {
        navigateToDate(addDays(selectedDate, 1));
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeProfile,
    addBelowFocusedEntry,
    entryView,
    setEntryView,
    addDialogOpen,
    copyMenuOpen,
    copySelectedEntries,
    duplicateSelectedEntries,
    goToToday,
    hasUnsavedChanges,
    navigate,
    navigateToDate,
    pasteEntries,
    pendingDelete,
    planMenuOpen,
    requestDeleteSelectedEntries,
    requestEditSelectedEntry,
    savePlanDialogOpen,
    savePlanDiscardOpen,
    dateStr,
    selectedDate,
    selectedVisibleItems.length,
    moveSelectedEntries,
    toggleBudgetedForSelectedEntries,
    toggleShortcutPanel,
    toggleEditMode,
    visibleEntryIds,
  ]);

  useEffect(() => {
    if (!copyMenuOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (
        copyMenuRef.current != null &&
        !copyMenuRef.current.contains(event.target as Node)
      ) {
        setCopyMenuOpen(false);
      }
    }

    // Escape backs out of the menu (keyboard equivalent of clicking away).
    function handleEscape(event: KeyboardEvent) {
      if (isFormEscapeCancel(event)) {
        event.stopPropagation();
        setCopyMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [copyMenuOpen]);

  useEffect(() => {
    if (!planMenuOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (
        planMenuRef.current != null &&
        !planMenuRef.current.contains(event.target as Node)
      ) {
        setPlanMenuOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (isFormEscapeCancel(event)) {
        event.stopPropagation();
        setPlanMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [planMenuOpen]);

  useEffect(() => {
    if (copyFeedback == null) return;
    const timeout = window.setTimeout(() => setCopyFeedback(null), 2500);
    return () => window.clearTimeout(timeout);
  }, [copyFeedback]);

  useEffect(() => {
    if (planFeedback == null) return;
    const timeout = window.setTimeout(() => setPlanFeedback(null), 2500);
    return () => window.clearTimeout(timeout);
  }, [planFeedback]);

  const entryIds = useMemo(
    () => dayLog?.entries.map((e) => e.id) ?? [],
    [dayLog],
  );

  const mealPlans = useMemo(
    () => activeProfile?.mealPlans ?? [],
    [activeProfile?.mealPlans],
  );
  const filteredMealPlans = useMemo(() => {
    const normalizedSearch = normalizeForSearch(planSearch);
    if (normalizedSearch.length === 0) return mealPlans;
    return mealPlans.filter((plan) =>
      normalizeForSearch(plan.name).includes(normalizedSearch),
    );
  }, [mealPlans, planSearch]);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (over == null || active.id === over.id || dayLog == null) return;

    const oldIndex = dayLog.entries.findIndex((e) => e.id === active.id);
    const newIndex = dayLog.entries.findIndex((e) => e.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(dayLog.entries, oldIndex, newIndex);
    reorderLogEntries(activeProfile!.id, dateStr, reordered);
  }

  const totals = useMemo(() => {
    if (dayLog == null) {
      return { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 };
    }
    return sumNutrition(dayLog.entries, foodsMap, { status: "consumed" });
  }, [dayLog, foodsMap]);

  const budgetedTotals = useMemo(() => {
    if (dayLog == null) {
      return { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 };
    }
    return sumNutrition(dayLog.entries, foodsMap, { status: "budgeted" });
  }, [dayLog, foodsMap]);

  const selectedExpectedWeightKg = useMemo(
    () =>
      activeProfile?.weightLossPlan != null
        ? computeExpectedWeight(activeProfile.weightLossPlan, dateStr)
        : null,
    [activeProfile?.weightLossPlan, dateStr],
  );

  const copyThisDayMarkdown = useMemo(
    () => buildMarkdownForDay(dayLog, foodsMap, selectedExpectedWeightKg, dateStr),
    [dayLog, foodsMap, selectedExpectedWeightKg, dateStr],
  );

  const copyLastSevenDaysMarkdown = useMemo(() => {
    if (activeProfile == null) return "";

    const lines = [`# ${activeProfile.name} log summary`, ""];

    for (let offset = 6; offset >= 0; offset--) {
      const dayDate = subDays(selectedDate, offset);
      const dayDateStr = formatDate(dayDate);
      const day = activeProfile.dayLogs.find((entry) => entry.date === dayDateStr);
      const expectedWeight =
        activeProfile.weightLossPlan != null
          ? computeExpectedWeight(activeProfile.weightLossPlan, dayDateStr)
          : null;

      lines.push(buildMarkdownForDay(day, foodsMap, expectedWeight, dayDateStr));
      if (offset !== 0) {
        lines.push("");
      }
    }

    return lines.join("\n");
  }, [activeProfile, foodsMap, selectedDate]);

  const writeToClipboard = useCallback(async (text: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(successMessage);
      setCopyMenuOpen(false);
    } catch {
      setCopyFeedback("Clipboard copy failed");
    }
  }, []);

  const saveCurrentDayAsPlan = useCallback(() => {
    if (activeProfile == null || dayLog == null || dayLog.entries.length === 0) return;
    const trimmedName = planName.trim();
    if (trimmedName.length === 0) return;
    saveMealPlanFromDay(activeProfile.id, trimmedName, dayLog.entries);
    setPlanFeedback(`Saved ${trimmedName}`);
    setSavePlanDiscardOpen(false);
    setSavePlanDialogOpen(false);
    setPlanName("");
  }, [
    activeProfile,
    dayLog,
    planName,
    saveMealPlanFromDay,
  ]);

  function closeSavePlanDialogWithoutPrompt() {
    setSavePlanDiscardOpen(false);
    setSavePlanDialogOpen(false);
    setPlanName("");
  }

  function handleSavePlanDialogOpenChange(open: boolean) {
    if (open) {
      setSavePlanDialogOpen(true);
      return;
    }

    if (savePlanDirty) {
      setSavePlanDiscardOpen(true);
      return;
    }

    closeSavePlanDialogWithoutPrompt();
  }

  const applyPlan = useCallback((planId: MealPlanId, planNameToApply: string) => {
    if (activeProfile == null) return;
    applyMealPlanToDay(activeProfile.id, planId, dateStr);
    setPlanFeedback(`Applied ${planNameToApply}`);
    setPlanMenuOpen(false);
  }, [
    activeProfile,
    applyMealPlanToDay,
    dateStr,
  ]);

  const planNav = useOptionListKeyboard(
    filteredMealPlans,
    (plan) => applyPlan(plan.id, plan.name),
    planSearch,
  );

  const sectionSubtotals = useMemo(() => {
    if (dayLog == null) return new Map<LogEntryId, NutritionValues>();
    const result = new Map<LogEntryId, NutritionValues>();
    let currentSeparatorId: LogEntryId | null = null;
    let currentItems: Array<LogEntry | QuickAddEntry> = [];

    function flushSection() {
      if (currentSeparatorId != null && currentItems.length > 0) {
        result.set(currentSeparatorId, sumNutrition(currentItems, foodsMap, { status: "consumed" }));
      }
      currentItems = [];
    }

    for (const item of dayLog.entries) {
      if (item.type === "separator") {
        flushSection();
        currentSeparatorId = item.id as LogEntryId;
      } else {
        currentItems.push(item);
      }
    }
    flushSection();

    return result;
  }, [dayLog, foodsMap]);
  const allSectionsCollapsed = [...sectionSubtotals.keys()].every((id) =>
    collapsedSections.has(id),
  );

  if (activeProfile == null) {
    return (
      <div className="p-4">
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            <p className="mb-3">
              No profile selected. Create one to start tracking.
            </p>
            <Button onClick={() => navigate("/profiles")}>
              Go to Profiles
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <EntryFieldsContext.Provider value={activeProfile.entryFields}>
    <div className="p-4">
      {/* Date navigation */}
      <div className="mb-4 flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous day"
          onClick={() => navigateToDate(subDays(selectedDate, 1))}
        >
          <ChevronLeft className="h-5 w-5" />
        </Button>
        <div className="text-center">
          <button
            className="text-lg font-bold hover:text-primary"
            onClick={goToToday}
          >
            {format(selectedDate, "EEE, MMM d")}
          </button>
          {isSelectedDayToday && (
            <Badge variant="success" className="ml-2">
              Today
            </Badge>
          )}
          <button
            className="ml-2 inline-flex items-center text-muted-foreground hover:text-foreground"
            onClick={toggleEditMode}
            aria-label={isLocked ? "Enable editing for this day" : "Disable editing for this day"}
            title="Toggle edit mode (E)"
          >
            {isLocked ? (
              <Lock className="h-4 w-4" />
            ) : (
              <LockOpen className="h-4 w-4" />
            )}
          </button>
          <p className="text-xs text-muted-foreground">
            {activeProfile.name}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next day"
          onClick={() => navigateToDate(addDays(selectedDate, 1))}
        >
          <ChevronRight className="h-5 w-5" />
        </Button>
      </div>

      {!isSelectedDayToday && (
        <div className="mb-4 flex justify-center">
          <Button variant="outline" size="sm" onClick={goToToday}>
            Go to Today
          </Button>
        </div>
      )}

      {/* Daily totals */}
      <DailyTotalsCard
        totals={totals}
        budgetedTotals={budgetedTotals}
        goals={activeProfile.goals ?? null}
        schedule={activeProfile.schedule ?? null}
        isSelectedDayToday={isSelectedDayToday}
      />

      {/* Weight */}
      <WeightInput
        weightKg={dayLog?.weightKg}
        weightNotes={dayLog?.weightNotes}
        expectedWeightKg={selectedExpectedWeightKg}
        isLocked={isLocked}
        onSave={(weightKg, weightNotes) =>
          updateDayLogWeight(activeProfile.id, dateStr, weightKg, weightNotes)
        }
      />

      {/* Entries list */}
      {/* One row: the title and view on the left, the day's actions (icons on a phone) on the right. */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 className="font-semibold">Entries</h2>
          {sectionSubtotals.size > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={allSectionsCollapsed ? "Expand all sections" : "Collapse all sections"}
              onClick={() => {
                const allSeparatorIds = [...sectionSubtotals.keys()];
                const allCollapsed = allSeparatorIds.every((id) => collapsedSections.has(id));
                setCollapsedSections(allCollapsed ? new Set() : new Set(allSeparatorIds));
              }}
            >
              {allSectionsCollapsed ? (
                <ChevronsUpDown className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronsDownUp className="h-4 w-4 text-muted-foreground" />
              )}
            </Button>
          )}
          <div
            className="ml-2 flex rounded-md border"
            role="group"
            aria-label="Entry view (V cycles)"
          >
            {ENTRY_VIEWS.map((view) => {
              const Icon = view === "compact" ? Rows3 : view === "comfortable" ? LayoutList : GalleryVerticalEnd;
              const active = entryView === view;
              return (
                <Button
                  key={view}
                  variant="ghost"
                  size="icon"
                  className={`h-7 w-7 rounded-none first:rounded-l-md last:rounded-r-md ${active ? "bg-accent text-foreground" : "text-muted-foreground"}`}
                  aria-label={`${ENTRY_VIEW_LABELS[view]} view`}
                  aria-pressed={active}
                  title={`${ENTRY_VIEW_LABELS[view]} view (V cycles)`}
                  onClick={() => setEntryView(view)}
                >
                  <Icon className="h-4 w-4" />
                </Button>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative" ref={copyMenuRef}>
            <div className="flex">
              <Button
                size="sm"
                variant="outline"
                className="rounded-r-none border-r-0 px-2 sm:px-3"
                aria-label="Copy this day"
                onClick={() => void writeToClipboard(copyThisDayMarkdown, "Copied this day")}
              >
                <Copy className="h-4 w-4 sm:mr-1" />
                <span className="hidden sm:inline">Copy this day</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="rounded-l-none px-2"
                aria-label="More copy options"
                onClick={() => setCopyMenuOpen((prev) => !prev)}
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </div>
            {copyMenuOpen && (
              <div className="absolute right-0 z-10 mt-1 w-48 rounded-lg border bg-popover p-1 shadow-lg">
                <button
                  className="w-full rounded px-3 py-2 text-left text-sm hover:bg-accent"
                  onClick={() => void writeToClipboard(copyLastSevenDaysMarkdown, "Copied last 7 days")}
                >
                  Copy last 7 days
                </button>
              </div>
            )}
          </div>
          {(copyFeedback ?? planFeedback) != null && (
            <span className="fixed left-1/2 top-3 z-50 -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow">
              {copyFeedback ?? planFeedback}
            </span>
          )}
        {!isLocked && (
        <>
          <div className="relative" ref={planMenuRef}>
            <Button
              size="sm"
              variant="outline"
              className="px-2 sm:px-3"
              aria-label="Plans"
              onClick={() => setPlanMenuOpen(!planMenuOpen)}
            >
              <CalendarDays className="h-4 w-4 sm:mr-1" />
              <span className="hidden sm:inline">Plan</span>
              <ChevronDown className="ml-0.5 h-3.5 w-3.5 sm:ml-1" />
            </Button>
            {planMenuOpen && (
              <div className="absolute right-0 z-10 mt-1 w-72 rounded-lg border bg-popover p-2 shadow-lg">
                <Input
                  value={planSearch}
                  onChange={(e) => setPlanSearch(e.target.value)}
                  onKeyDown={planNav.handleKeyDown}
                  placeholder="Search plans..."
                  className="mb-2 h-8 text-sm"
                />
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {filteredMealPlans.map((plan, index) => {
                    const optionProps = planNav.getOptionProps(index);
                    return (
                    <button
                      key={plan.id}
                      ref={optionProps.ref}
                      className={`flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm ${
                        optionProps.isHighlighted ? "bg-accent" : "hover:bg-accent"
                      }`}
                      onMouseEnter={optionProps.onMouseEnter}
                      onClick={() => applyPlan(plan.id, plan.name)}
                    >
                      <CalendarCheck className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">
                        {plan.name}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {plan.entries.length}
                      </span>
                    </button>
                    );
                  })}
                  {filteredMealPlans.length === 0 && (
                    <p className="px-3 py-2 text-sm text-muted-foreground">
                      {mealPlans.length === 0
                        ? "No saved plans yet."
                        : "No plans match your search."}
                    </p>
                  )}
                </div>
                <div className="mt-2 border-t pt-2">
                  <button
                    className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={dayLog == null || dayLog.entries.length === 0}
                    onClick={() => {
                      setPlanName("");
                      setSavePlanDialogOpen(true);
                      setPlanMenuOpen(false);
                    }}
                  >
                    <Save className="h-4 w-4" />
                    Save this day as plan
                  </button>
                </div>
              </div>
            )}
          </div>
          <Button size="sm" variant="outline" className="px-2 sm:px-3" aria-label="Add a food" onClick={() => openAddEntry()}>
            <Plus className="h-4 w-4 sm:mr-1" />
            <span className="hidden sm:inline">Add food</span>
          </Button>
        </>
        )}
        </div>
      </div>

      {(dayLog == null || dayLog.entries.length === 0) && (
        <Card>
          <CardContent className="py-6 text-center text-sm text-muted-foreground">
            No entries for this day yet.
          </CardContent>
        </Card>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={entryIds} strategy={verticalListSortingStrategy}>
          <div className="space-y-2">
            {dayLog?.entries.map((item, index) => {
              const nextItem = dayLog.entries[index + 1];
              const isLastBeforeNextSection = nextItem?.type === "separator" || index === dayLog.entries.length - 1;
              const showSubtotal = item.type !== "separator" && isLastBeforeNextSection;

              let currentSeparatorId: LogEntryId | null = null;
              for (let i = index; i >= 0; i--) {
                const prev = dayLog.entries[i];
                if (prev.type === "separator") {
                  currentSeparatorId = prev.id as LogEntryId;
                  break;
                }
              }
              const subtotal = showSubtotal && currentSeparatorId != null
                ? sectionSubtotals.get(currentSeparatorId)
                : undefined;

              const isCollapsed = currentSeparatorId != null && collapsedSections.has(currentSeparatorId);

              if (item.type === "separator") {
                const separatorId = item.id as LogEntryId;
                const sectionCollapsed = collapsedSections.has(separatorId);
                const sectionTotals = sectionSubtotals.get(separatorId);
                return (
                  <SortableItem
                    key={item.id}
                    item={item}
                    isLocked={isLocked}
                    isSelected={selectedEntryIdSet.has(item.id)}
                    isFocused={entrySelection.focusedId === item.id}
                    onSelect={() => selectVisibleEntry(item.id)}
                    onNodeRef={(node) => setEntryRowRef(item.id, node)}
                  >
                    <button
                      className="flex w-full items-center gap-2 pt-2 first:pt-0"
                      onClick={() =>
                        setCollapsedSections((prev) => {
                          const next = new Set(prev);
                          if (next.has(separatorId)) {
                            next.delete(separatorId);
                          } else {
                            next.add(separatorId);
                          }
                          return next;
                        })
                      }
                    >
                      <div className="h-px flex-1 bg-border" />
                      {sectionCollapsed ? (
                        <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                      )}
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {item.label}
                      </span>
                      <div className="h-px flex-1 bg-border" />
                      {!isLocked && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          aria-label="Remove section"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete({
                              title: "Remove section",
                              description: getDeleteSelectionDescription(1),
                              confirmLabel: "Delete from all devices",
                              onConfirm: () =>
                                removeLogEntry(
                                  activeProfile.id as ProfileId,
                                  dateStr,
                                  item.id as LogEntryId,
                                ),
                            });
                          }}
                        >
                          <Trash2 className="h-3 w-3 text-destructive" />
                        </Button>
                      )}
                    </button>
                    {sectionCollapsed && sectionTotals != null && (
                      <SectionSubtotal totals={sectionTotals} />
                    )}
                  </SortableItem>
                );
              }

              if (isCollapsed) return null;

              if (item.type === "quick-add") {
                return (
                  <SortableItem
                    key={item.id}
                    item={item}
                    isLocked={isLocked}
                    isSelected={selectedEntryIdSet.has(item.id)}
                    isFocused={entrySelection.focusedId === item.id}
                    onSelect={() => selectVisibleEntry(item.id)}
                    onNodeRef={(node) => setEntryRowRef(item.id, node)}
                  >
                    <QuickAddEntryCard
                      item={item}
                      view={entryView}
                      isLocked={isLocked}
                      editRequestNonce={
                        editEntryRequest?.entryId === item.id
                          ? editEntryRequest.nonce
                          : null
                      }
                      onAddAbove={() => openAddEntry(index)}
                      onAddBelow={() => openAddEntry(index + 1)}
                      onRemove={() =>
                        setPendingDelete({
                          title: "Remove entry",
                          description: getDeleteSelectionDescription(1),
                          confirmLabel: "Delete from all devices",
                          onConfirm: () =>
                            removeLogEntry(
                              activeProfile.id as ProfileId,
                              dateStr,
                              item.id as LogEntryId,
                            ),
                        })
                      }
                      onUpdate={(updates) =>
                        updateQuickAddEntry(
                          activeProfile.id as ProfileId,
                          dateStr,
                          item.id as LogEntryId,
                          updates,
                        )
                      }
                      onToggleBudgeted={() =>
                        updateQuickAddEntry(
                          activeProfile.id as ProfileId,
                          dateStr,
                          item.id as LogEntryId,
                          { isBudgeted: item.isBudgeted === true ? undefined : true },
                        )
                      }
                    />
                    {subtotal != null && (
                      <SectionSubtotal totals={subtotal} />
                    )}
                  </SortableItem>
                );
              }

              const food = foodsMap.get(item.foodId);
              if (food == null) {
                return (
                  <SortableItem
                    key={item.id}
                    item={item}
                    isLocked={isLocked}
                    isSelected={selectedEntryIdSet.has(item.id)}
                    isFocused={entrySelection.focusedId === item.id}
                    onSelect={() => selectVisibleEntry(item.id)}
                    onNodeRef={(node) => setEntryRowRef(item.id, node)}
                  >
                    <Card className="border-dashed opacity-60">
                      <CardContent className="flex items-center gap-3 p-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-destructive/10">
                          <AlertTriangle className="h-5 w-5 text-destructive" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">Deleted food</p>
                          <p className="text-xs text-muted-foreground">
                            This food no longer exists in your database
                          </p>
                        </div>
                        {!isLocked && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label="Remove entry"
                            onClick={() =>
                              setPendingDelete({
                                title: "Remove entry",
                                description: getDeleteSelectionDescription(1),
                                confirmLabel: "Delete from all devices",
                                onConfirm: () =>
                                  removeLogEntry(
                                    activeProfile.id as ProfileId,
                                    dateStr,
                                    item.id as LogEntryId,
                                  ),
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                    {subtotal != null && (
                      <SectionSubtotal totals={subtotal} />
                    )}
                  </SortableItem>
                );
              }

              return (
                <SortableItem
                  key={item.id}
                  item={item}
                  isLocked={isLocked}
                  isSelected={selectedEntryIdSet.has(item.id)}
                  isFocused={entrySelection.focusedId === item.id}
                  onSelect={() => selectVisibleEntry(item.id)}
                  onNodeRef={(node) => setEntryRowRef(item.id, node)}
                >
                  <FoodEntryCard
                    item={item}
                    food={food}
                    view={entryView}
                    isLocked={isLocked}
                    editRequestNonce={
                      editEntryRequest?.entryId === item.id
                        ? editEntryRequest.nonce
                        : null
                    }
                    onAddAbove={() => openAddEntry(index)}
                    onAddBelow={() => openAddEntry(index + 1)}
                    onRemove={() =>
                      setPendingDelete({
                        title: "Remove entry",
                        description: getDeleteSelectionDescription(1),
                        confirmLabel: "Delete from all devices",
                        onConfirm: () =>
                          removeLogEntry(
                            activeProfile.id as ProfileId,
                            dateStr,
                            item.id as LogEntryId,
                          ),
                      })
                    }
                    onUpdate={(updates) =>
                      updateLogEntry(
                        activeProfile.id as ProfileId,
                        dateStr,
                        item.id as LogEntryId,
                        updates,
                      )
                    }
                    onToggleBudgeted={() =>
                      updateLogEntry(
                        activeProfile.id as ProfileId,
                        dateStr,
                        item.id as LogEntryId,
                        { isBudgeted: item.isBudgeted === true ? undefined : true },
                      )
                    }
                  />
                  {subtotal != null && (
                    <SectionSubtotal totals={subtotal} />
                  )}
                </SortableItem>
              );
            })}
          </div>
        </SortableContext>
      </DndContext>

      {/* Sign-off */}
      <DaySignOffCard
        signOff={dayLog?.signOff}
        pendingEntries={countPendingEntries(dayLog?.entries ?? [])}
        openRequestNonce={signOffRequestNonce}
        onSave={(signOff) => updateDaySignOff(activeProfile.id, dateStr, signOff)}
      />

      {!isLocked &&
        selectedVisibleItems.length > 0 &&
        !shortcutPanelHidden &&
        !addDialogOpen &&
        !savePlanDialogOpen &&
        pendingDelete == null && (
          <EntryShortcutPanel selectedCount={selectedVisibleItems.length} />
        )}

      <Dialog
        open={savePlanDialogOpen}
        onOpenChange={handleSavePlanDialogOpenChange}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save Plan</DialogTitle>
            <DialogDescription>
              Save this day as a reusable plan you can apply to any day.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              saveCurrentDayAsPlan();
            }}
          >
            <Input
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder="e.g. Weekday plan"
              autoFocus
            />
            <Button
              type="submit"
              className="w-full"
              disabled={planName.trim().length === 0}
            >
              Save Plan
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <DiscardChangesDialog
        open={savePlanDiscardOpen}
        title="Discard saved plan?"
        description="Closing now will lose the meal plan name you have not saved."
        onStay={() => setSavePlanDiscardOpen(false)}
        onDiscard={closeSavePlanDialogWithoutPrompt}
      />

      <AddEntryDialog
        open={addDialogOpen}
        onOpenChange={(open) => {
          setAddDialogOpen(open);
          if (!open) setAddEntryInsertIndex(undefined);
        }}
        appData={appData}
        onAddItem={(item, insertIndex) => {
          const profileId = activeProfile.id as ProfileId;
          if (item.type === "separator") {
            addSeparator(profileId, dateStr, item.label, insertIndex);
          } else if (item.type === "quick-add") {
            addQuickAddEntry(
              profileId,
              dateStr,
              {
                type: "quick-add",
                name: item.name,
                nutrition: item.nutrition,
                notes: item.notes,
                isBudgeted: item.isBudgeted,
                context: item.context,
                loggedAt: item.loggedAt,
                freeText: item.freeText,
                eatenEarlier: item.eatenEarlier,
              },
              insertIndex,
            );
          } else {
            addLogEntry(
              profileId,
              dateStr,
              {
                foodId: item.foodId,
                grams: item.grams,
                units: item.units,
                notes: item.notes,
                isBudgeted: item.isBudgeted,
                context: item.context,
                loggedAt: item.loggedAt,
              },
              insertIndex,
            );
          }
        }}
        insertIndex={addEntryInsertIndex}
        entryFields={activeProfile.entryFields}
      />

      <ConfirmDialog
        pending={pendingDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
    </EntryFieldsContext.Provider>
  );
}
