import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import type { AppDataHandle } from "../appDataType";
import type { ComboIngredient, Food, FoodId, NutritionPer100g, NutritionValues } from "../types";
import { isBuiltinFood } from "../data/builtinFoods";
import {
  computeComboNutritionPer100g,
  comboServingNutrition,
  comboTotalGrams,
} from "../nutrition";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { normalizeForSearch } from "../search";
import { useUnsavedChanges } from "../unsavedChanges";
import { handleFormEscapeCancel } from "../formEscapeCancel";
import { useLeavePage } from "../useLeavePage";
import { useOptionListKeyboard } from "../useOptionListKeyboard";

interface FoodFormProps {
  appData: AppDataHandle;
}

type ReferenceType = "grams" | "unit";

const NUTRITION_INPUT_STEP = 0.01;

interface FoodFormDraft {
  version: 1;
  name: string;
  imageUrl: string;
  referenceType: ReferenceType;
  refGrams: string;
  calories: string;
  protein: string;
  saturatedFat: string;
  fiber: string;
  gramsPerUnit: string;
  isCombo: boolean;
  ingredients: Array<{ foodId: FoodId; grams: number }>;
}

interface IngredientRowProps {
  ingredient: ComboIngredient;
  food: Food;
  onUpdateGrams: (grams: number) => void;
  onRemove: () => void;
  isReadonly: boolean;
}

function isFoodFormDraft(value: unknown): value is FoodFormDraft {
  if (value == null || typeof value !== "object") return false;

  const draft = value as Partial<FoodFormDraft>;
  return (
    draft.version === 1 &&
    typeof draft.name === "string" &&
    typeof draft.imageUrl === "string" &&
    (draft.referenceType === "grams" || draft.referenceType === "unit") &&
    typeof draft.refGrams === "string" &&
    typeof draft.calories === "string" &&
    typeof draft.protein === "string" &&
    typeof draft.saturatedFat === "string" &&
    typeof draft.fiber === "string" &&
    typeof draft.gramsPerUnit === "string" &&
    typeof draft.isCombo === "boolean" &&
    Array.isArray(draft.ingredients) &&
    draft.ingredients.every(
      (ingredient) =>
        typeof ingredient.foodId === "string" &&
        typeof ingredient.grams === "number",
    )
  );
}

function loadFoodFormDraft(key: string): FoodFormDraft | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    return isFoodFormDraft(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function saveFoodFormDraft(key: string, draft: FoodFormDraft) {
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Ignore storage quota and privacy-mode errors; the form guard still works.
  }
}

function clearFoodFormDraft(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

function areIngredientsEqual(
  a: Array<{ foodId: FoodId; grams: number }>,
  b: Array<{ foodId: FoodId; grams: number }>,
) {
  if (a.length !== b.length) return false;
  return a.every(
    (ingredient, index) =>
      ingredient.foodId === b[index].foodId &&
      ingredient.grams === b[index].grams,
  );
}

function areFoodFormDraftsEqual(a: FoodFormDraft, b: FoodFormDraft) {
  return (
    a.name === b.name &&
    a.imageUrl === b.imageUrl &&
    a.referenceType === b.referenceType &&
    a.refGrams === b.refGrams &&
    a.calories === b.calories &&
    a.protein === b.protein &&
    a.saturatedFat === b.saturatedFat &&
    a.fiber === b.fiber &&
    a.gramsPerUnit === b.gramsPerUnit &&
    a.isCombo === b.isCombo &&
    areIngredientsEqual(a.ingredients, b.ingredients)
  );
}

function IngredientRow({
  ingredient,
  food,
  onUpdateGrams,
  onRemove,
  isReadonly,
}: IngredientRowProps) {
  const [gramsStr, setGramsStr] = useState(String(ingredient.grams));

  return (
    <div className="flex items-center gap-2 border-b py-2 last:border-0">
      {food.imageUrl != null ? (
        <img
          src={food.imageUrl}
          alt={food.name}
          className="h-8 w-8 rounded object-cover"
        />
      ) : (
        <div className="flex h-8 w-8 items-center justify-center rounded bg-secondary text-xs">
          🍽️
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{food.name}</p>
        <p className="text-xs text-muted-foreground">
          {Math.round(
            (food.nutritionPer100g.calories * ingredient.grams) / 100,
          )}{" "}
          kcal
        </p>
      </div>
      {!isReadonly ? (
        <>
          <Input
            type="number"
            value={gramsStr}
            onChange={(e) => {
              setGramsStr(e.target.value);
              const val = parseFloat(e.target.value);
              if (!Number.isNaN(val) && val > 0) {
                onUpdateGrams(val);
              }
            }}
            onBlur={() => {
              const val = parseFloat(gramsStr);
              if (Number.isNaN(val) || val <= 0) {
                setGramsStr(String(ingredient.grams));
              }
            }}
            className="h-8 w-20 text-sm"
            min={1}
            step="any"
          />
          <span className="shrink-0 text-xs text-muted-foreground">g</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            aria-label="Remove ingredient"
            onClick={onRemove}
          >
            <Trash2 className="h-3.5 w-3.5 text-destructive" />
          </Button>
        </>
      ) : (
        <span className="shrink-0 text-sm text-muted-foreground">
          {ingredient.grams}g
        </span>
      )}
    </div>
  );
}

export function FoodForm({ appData }: FoodFormProps) {
  const navigate = useNavigate();
  const leavePage = useLeavePage("/foods");
  const { foodId } = useParams<{ foodId: string }>();
  const existing =
    foodId != null
      ? appData.allFoods.find((f) => f.id === foodId)
      : undefined;
  const readonly = existing != null && isBuiltinFood(existing.id as FoodId);
  const draftKey = `nutriapp:food-form-draft:${foodId ?? "new"}`;
  const [restoredDraft] = useState<FoodFormDraft | null>(() =>
    readonly ? null : loadFoodFormDraft(draftKey),
  );

  const [name, setName] = useState(
    restoredDraft?.name ?? existing?.name ?? "",
  );
  const [imageUrl, setImageUrl] = useState(
    restoredDraft?.imageUrl ?? existing?.imageUrl ?? "",
  );

  const existingIsUnitBased = existing?.nutritionPerUnit != null;
  const [referenceType, setReferenceType] = useState<ReferenceType>(
    restoredDraft?.referenceType ?? (existingIsUnitBased ? "unit" : "grams"),
  );

  const [refGrams, setRefGrams] = useState(restoredDraft?.refGrams ?? "100");
  const nutritionSource =
    existingIsUnitBased ? existing.nutritionPerUnit : existing?.nutritionPer100g;
  const [calories, setCalories] = useState(
    restoredDraft?.calories ??
      (nutritionSource != null ? String(nutritionSource.calories) : ""),
  );
  const [protein, setProtein] = useState(
    restoredDraft?.protein ??
      (nutritionSource != null ? String(nutritionSource.protein) : ""),
  );
  const [saturatedFat, setSaturatedFat] = useState(
    restoredDraft?.saturatedFat ??
      (nutritionSource != null ? String(nutritionSource.saturatedFat) : ""),
  );
  const [fiber, setFiber] = useState(
    restoredDraft?.fiber ??
      (nutritionSource != null ? String(nutritionSource.fiber) : ""),
  );

  const [gramsPerUnit, setGramsPerUnit] = useState(
    restoredDraft?.gramsPerUnit ??
      (existing?.gramsPerUnit != null ? String(existing.gramsPerUnit) : ""),
  );

  const [isCombo, setIsCombo] = useState(
    restoredDraft?.isCombo ??
      (existing?.ingredients != null && existing.ingredients.length > 0),
  );
  const [ingredients, setIngredients] = useState<
    Array<{ foodId: FoodId; grams: number }>
  >(() =>
    restoredDraft?.ingredients != null
      ? restoredDraft.ingredients.map((ing) => ({ ...ing }))
      : existing?.ingredients != null
      ? existing.ingredients.map((ing) => ({ ...ing }))
      : [],
  );
  const [showIngredientPicker, setShowIngredientPicker] = useState(false);
  const [ingredientSearch, setIngredientSearch] = useState("");
  const [hasSubmitted, setHasSubmitted] = useState(false);

  const baseDraft = useMemo<FoodFormDraft>(
    () => ({
      version: 1,
      name: existing?.name ?? "",
      imageUrl: existing?.imageUrl ?? "",
      referenceType: existingIsUnitBased ? "unit" : "grams",
      refGrams: "100",
      calories:
        nutritionSource != null ? String(nutritionSource.calories) : "",
      protein: nutritionSource != null ? String(nutritionSource.protein) : "",
      saturatedFat:
        nutritionSource != null ? String(nutritionSource.saturatedFat) : "",
      fiber: nutritionSource != null ? String(nutritionSource.fiber) : "",
      gramsPerUnit:
        existing?.gramsPerUnit != null ? String(existing.gramsPerUnit) : "",
      isCombo:
        existing?.ingredients != null && existing.ingredients.length > 0,
      ingredients:
        existing?.ingredients != null
          ? existing.ingredients.map((ing) => ({ ...ing }))
          : [],
    }),
    [existing, existingIsUnitBased, nutritionSource],
  );

  const currentDraft = useMemo<FoodFormDraft>(
    () => ({
      version: 1,
      name,
      imageUrl,
      referenceType,
      refGrams,
      calories,
      protein,
      saturatedFat,
      fiber,
      gramsPerUnit,
      isCombo,
      ingredients,
    }),
    [
      calories,
      fiber,
      gramsPerUnit,
      imageUrl,
      ingredients,
      isCombo,
      name,
      protein,
      refGrams,
      referenceType,
      saturatedFat,
    ],
  );

  const isDirty =
    !readonly && !hasSubmitted && !areFoodFormDraftsEqual(currentDraft, baseDraft);

  // A draft left from an earlier visit is restored silently otherwise, and
  // looks like the saved food (2026-11-13: a stray "Per unit" tap kept coming
  // back and made a per-100 g food look per unit).
  const [showRestoredNotice, setShowRestoredNotice] = useState(
    () =>
      restoredDraft != null &&
      existing != null &&
      !areFoodFormDraftsEqual(restoredDraft, baseDraft),
  );

  function discardRestoredDraft() {
    setName(baseDraft.name);
    setImageUrl(baseDraft.imageUrl);
    setReferenceType(baseDraft.referenceType);
    setRefGrams(baseDraft.refGrams);
    setCalories(baseDraft.calories);
    setProtein(baseDraft.protein);
    setSaturatedFat(baseDraft.saturatedFat);
    setFiber(baseDraft.fiber);
    setGramsPerUnit(baseDraft.gramsPerUnit);
    setIsCombo(baseDraft.isCombo);
    setIngredients(baseDraft.ingredients.map((ing) => ({ ...ing })));
    clearFoodFormDraft(draftKey);
    setShowRestoredNotice(false);
  }

  const clearUnsavedChanges = useUnsavedChanges(isDirty, {
    title: "Discard food changes?",
    description:
      "Leaving this food form will lose the details you have not saved.",
    onDiscard: () => clearFoodFormDraft(draftKey),
  });

  useEffect(() => {
    if (readonly || hasSubmitted) {
      clearFoodFormDraft(draftKey);
      return;
    }

    if (isDirty) {
      saveFoodFormDraft(draftKey, currentDraft);
    } else {
      clearFoodFormDraft(draftKey);
    }
  }, [currentDraft, draftKey, hasSubmitted, isDirty, readonly]);

  function parseNum(s: string): number {
    const n = parseFloat(s);
    return Number.isNaN(n) ? 0 : n;
  }

  function normalizeToHundredGrams(): NutritionPer100g {
    const ref = parseNum(refGrams);
    if (ref <= 0) {
      return { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 };
    }
    const factor = 100 / ref;
    return {
      calories: Math.round(parseNum(calories) * factor * 100) / 100,
      protein: Math.round(parseNum(protein) * factor * 100) / 100,
      saturatedFat: Math.round(parseNum(saturatedFat) * factor * 100) / 100,
      fiber: Math.round(parseNum(fiber) * factor * 100) / 100,
    };
  }

  function buildNutritionPerUnit(): NutritionValues {
    return {
      calories: Math.round(parseNum(calories) * 100) / 100,
      protein: Math.round(parseNum(protein) * 100) / 100,
      saturatedFat: Math.round(parseNum(saturatedFat) * 100) / 100,
      fiber: Math.round(parseNum(fiber) * 100) / 100,
    };
  }

  const forbiddenIngredientIds = useMemo(() => {
    const forbidden = new Set<string>();
    for (const ing of ingredients) {
      forbidden.add(ing.foodId);
    }
    if (existing != null) {
      forbidden.add(existing.id);
      let changed = true;
      while (changed) {
        changed = false;
        for (const food of appData.allFoods) {
          if (forbidden.has(food.id)) continue;
          if (food.ingredients == null) continue;
          if (food.ingredients.some((ing) => forbidden.has(ing.foodId))) {
            forbidden.add(food.id);
            changed = true;
          }
        }
      }
    }
    return forbidden;
  }, [ingredients, existing, appData.allFoods]);

  const availableFoods = useMemo(() => {
    if (!showIngredientPicker) return [];
    return appData.allFoods.filter((f) => {
      if (forbiddenIngredientIds.has(f.id)) return false;
      if (f.nutritionPerUnit != null) return false;
      if (ingredientSearch.length === 0) return true;
      return normalizeForSearch(f.name).includes(normalizeForSearch(ingredientSearch));
    });
  }, [
    showIngredientPicker,
    appData.allFoods,
    forbiddenIngredientIds,
    ingredientSearch,
  ]);

  const servingNutrition = useMemo(
    () =>
      isCombo && ingredients.length > 0
        ? comboServingNutrition(ingredients, appData.foodsMap)
        : null,
    [isCombo, ingredients, appData.foodsMap],
  );

  const comboTotalGramsValue = useMemo(
    () => comboTotalGrams(ingredients),
    [ingredients],
  );

  function handleAddIngredient(food: Food) {
    const defaultGrams = food.gramsPerUnit ?? 100;
    setIngredients((prev) => [
      ...prev,
      { foodId: food.id, grams: defaultGrams },
    ]);
    setShowIngredientPicker(false);
    setIngredientSearch("");
  }

  const ingredientNav = useOptionListKeyboard(
    availableFoods,
    handleAddIngredient,
    ingredientSearch,
  );

  function handleSubmit() {
    if (readonly) return;
    if (name.trim().length === 0) return;

    const base = {
      name: name.trim(),
      imageUrl: imageUrl.trim().length > 0 ? imageUrl.trim() : null,
    };

    if (isCombo) {
      if (ingredients.length === 0) return;
      const nutritionPer100g = computeComboNutritionPer100g(
        ingredients,
        appData.foodsMap,
      );
      const totalGrams = comboTotalGrams(ingredients);
      const payload = {
        ...base,
        nutritionPer100g,
        nutritionPerUnit: null,
        gramsPerUnit: totalGrams > 0 ? totalGrams : null,
        ingredients: [...ingredients],
      };
      if (existing != null) {
        appData.updateFood(existing.id, payload);
      } else {
        appData.addFood(payload);
      }
    } else if (referenceType === "unit") {
      const payload = {
        ...base,
        nutritionPer100g: { calories: 0, protein: 0, saturatedFat: 0, fiber: 0 },
        nutritionPerUnit: buildNutritionPerUnit(),
        gramsPerUnit: null,
        ingredients: null,
      };
      if (existing != null) {
        appData.updateFood(existing.id, payload);
      } else {
        appData.addFood(payload);
      }
    } else {
      const nutritionPer100g = normalizeToHundredGrams();
      const parsedGramsPerUnit = parseNum(gramsPerUnit);
      const payload = {
        ...base,
        nutritionPer100g,
        nutritionPerUnit: null,
        gramsPerUnit: parsedGramsPerUnit > 0 ? parsedGramsPerUnit : null,
        ingredients: null,
      };
      if (existing != null) {
        appData.updateFood(existing.id, payload);
      } else {
        appData.addFood(payload);
      }
    }
    flushSync(() => {
      setHasSubmitted(true);
      clearUnsavedChanges();
    });
    clearFoodFormDraft(draftKey);
    navigate("/foods");
  }

  function closeIngredientPicker() {
    setShowIngredientPicker(false);
    setIngredientSearch("");
  }

  function requestClose() {
    leavePage();
  }

  return (
    <div className="p-4">
      <div className="mb-4 flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Back"
          onClick={requestClose}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <h1 className="text-xl font-bold">
          {readonly
            ? existing.name
            : existing != null
              ? "Edit Food"
              : "Add Food"}
        </h1>
      </div>

      {existing?.imageUrl != null && (
        <img
          src={existing.imageUrl}
          alt={existing.name}
          className="mx-auto h-48 w-48 rounded-xl object-contain"
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = "none";
          }}
        />
      )}

      {showRestoredNotice && isDirty && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-yellow-500/50 bg-yellow-500/10 px-3 py-2 text-sm">
          <span>
            Showing unsaved changes from an earlier visit, not the saved food.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={discardRestoredDraft}
          >
            Discard
          </Button>
        </div>
      )}

      <form
        className="space-y-4"
        onKeyDown={(event) => handleFormEscapeCancel(event, requestClose)}
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        <Card>
          <CardHeader>
            <CardTitle>Basic Info</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Chicken Breast"
                readOnly={readonly}
              />
            </div>
            {!readonly && (
              <div>
                <Label htmlFor="imageUrl">Image URL (optional)</Label>
                <Input
                  id="imageUrl"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="https://..."
                />
                {imageUrl.trim().length > 0 && (
                  <img
                    src={imageUrl}
                    alt="Preview"
                    className="mt-2 h-20 w-20 rounded-lg object-cover"
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {!readonly && (
          <div className="flex gap-2">
            <button
              type="button"
              className={`flex-1 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                !isCombo
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-input hover:bg-accent"
              }`}
              onClick={() => setIsCombo(false)}
            >
              Simple Food
            </button>
            <button
              type="button"
              className={`flex-1 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                isCombo
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-input hover:bg-accent"
              }`}
              onClick={() => setIsCombo(true)}
            >
              Combo Food
            </button>
          </div>
        )}

        {isCombo ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Ingredients</CardTitle>
              </CardHeader>
              <CardContent>
                {ingredients.length === 0 && !showIngredientPicker && (
                  <p className="py-2 text-sm text-muted-foreground">
                    No ingredients yet. Add foods that make up this combo.
                  </p>
                )}

                <div>
                  {ingredients.map((ing) => {
                    const food = appData.foodsMap.get(ing.foodId);
                    if (food == null) return null;
                    return (
                      <IngredientRow
                        key={ing.foodId}
                        ingredient={ing}
                        food={food}
                        onUpdateGrams={(grams) =>
                          setIngredients((prev) =>
                            prev.map((i) =>
                              i.foodId === ing.foodId ? { ...i, grams } : i,
                            ),
                          )
                        }
                        onRemove={() =>
                          setIngredients((prev) =>
                            prev.filter((i) => i.foodId !== ing.foodId),
                          )
                        }
                        isReadonly={readonly}
                      />
                    );
                  })}
                </div>

                {!readonly &&
                  (showIngredientPicker ? (
                    <div
                      className="mt-2 space-y-2 rounded-lg border p-2"
                      onKeyDown={(event) =>
                        handleFormEscapeCancel(event, closeIngredientPicker)
                      }
                    >
                      <Input
                        placeholder="Search foods to add..."
                        value={ingredientSearch}
                        onChange={(e) => setIngredientSearch(e.target.value)}
                        onKeyDown={ingredientNav.handleKeyDown}
                        autoFocus
                      />
                      <div className="max-h-40 space-y-1 overflow-y-auto">
                        {availableFoods.map((food, index) => {
                          const optionProps = ingredientNav.getOptionProps(index);
                          return (
                          <button
                            type="button"
                            key={food.id}
                            ref={optionProps.ref}
                            className={`flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm transition-colors ${
                              optionProps.isHighlighted
                                ? "bg-accent"
                                : "hover:bg-accent"
                            }`}
                            onMouseEnter={optionProps.onMouseEnter}
                            onClick={() => handleAddIngredient(food)}
                          >
                            {food.imageUrl != null ? (
                              <img
                                src={food.imageUrl}
                                alt={food.name}
                                className="h-6 w-6 rounded object-cover"
                              />
                            ) : (
                              <div className="flex h-6 w-6 items-center justify-center rounded bg-secondary text-xs">
                                🍽️
                              </div>
                            )}
                            <span className="truncate">{food.name}</span>
                            {food.gramsPerUnit != null && (
                              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                                {food.gramsPerUnit}g/unit
                              </span>
                            )}
                          </button>
                          );
                        })}
                        {availableFoods.length === 0 && (
                          <p className="py-2 text-center text-xs text-muted-foreground">
                            No matching foods found. Unit-based foods cannot be
                            used as combo ingredients yet.
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="w-full"
                        onClick={closeIngredientPicker}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-2 w-full"
                      onClick={() => setShowIngredientPicker(true)}
                    >
                      <Plus className="mr-1 h-4 w-4" />
                      Add Ingredient
                    </Button>
                  ))}
              </CardContent>
            </Card>

            {ingredients.length > 0 && servingNutrition != null && (
              <Card>
                <CardHeader>
                  <CardTitle>
                    Nutrition (1 serving = {comboTotalGramsValue}g)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div>
                      <p className="font-medium text-primary">
                        {Math.round(servingNutrition.calories)}
                      </p>
                      <p className="text-[10px] text-muted-foreground">kcal</p>
                    </div>
                    <div>
                      <p className="font-medium">
                        {servingNutrition.protein}g
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Protein
                      </p>
                    </div>
                    <div>
                      <p className="font-medium">
                        {servingNutrition.saturatedFat}g
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Sat. Fat
                      </p>
                    </div>
                    <div>
                      <p className="font-medium">{servingNutrition.fiber}g</p>
                      <p className="text-[10px] text-muted-foreground">
                        Fiber
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Nutrition</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {!readonly && (
                  <>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={`flex-1 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                          referenceType === "grams"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-input hover:bg-accent"
                        }`}
                        onClick={() => setReferenceType("grams")}
                      >
                        Per grams
                      </button>
                      <button
                        type="button"
                        className={`flex-1 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                          referenceType === "unit"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-input hover:bg-accent"
                        }`}
                        onClick={() => setReferenceType("unit")}
                      >
                        Per unit
                      </button>
                    </div>
                    {referenceType === "grams" ? (
                      <div>
                        <Label htmlFor="refGrams">
                          Reference amount (grams)
                        </Label>
                        <Input
                          id="refGrams"
                          type="number"
                          value={refGrams}
                          onChange={(e) => setRefGrams(e.target.value)}
                          min={1}
                        />
                        <p className="mt-1 text-xs text-muted-foreground">
                          Enter nutritional values for this many grams. Will be
                          normalized to per 100g internally.
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Enter nutritional values for 1 unit. Weight is unknown —
                        this food can only be logged by unit count.
                      </p>
                    )}
                  </>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="calories">Calories (kcal)</Label>
                    <Input
                      id="calories"
                      type="number"
                      value={calories}
                      onChange={(e) => setCalories(e.target.value)}
                      min={0}
                      step={NUTRITION_INPUT_STEP}
                      readOnly={readonly}
                    />
                  </div>
                  <div>
                    <Label htmlFor="protein">Protein (g)</Label>
                    <Input
                      id="protein"
                      type="number"
                      value={protein}
                      onChange={(e) => setProtein(e.target.value)}
                      min={0}
                      step={NUTRITION_INPUT_STEP}
                      readOnly={readonly}
                    />
                  </div>
                  <div>
                    <Label htmlFor="satFat">Saturated Fat (g)</Label>
                    <Input
                      id="satFat"
                      type="number"
                      value={saturatedFat}
                      onChange={(e) => setSaturatedFat(e.target.value)}
                      min={0}
                      step={NUTRITION_INPUT_STEP}
                      readOnly={readonly}
                    />
                  </div>
                  <div>
                    <Label htmlFor="fiber">Fiber (g)</Label>
                    <Input
                      id="fiber"
                      type="number"
                      value={fiber}
                      onChange={(e) => setFiber(e.target.value)}
                      min={0}
                      step={NUTRITION_INPUT_STEP}
                      readOnly={readonly}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {referenceType === "grams" && (
              readonly ? (
                existing.gramsPerUnit != null && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Unit Size</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        {existing.gramsPerUnit}g per unit
                      </p>
                    </CardContent>
                  </Card>
                )
              ) : (
                <Card>
                  <CardHeader>
                    <CardTitle>Unit Size (optional)</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div>
                      <Label htmlFor="gramsPerUnit">Grams per unit</Label>
                      <Input
                        id="gramsPerUnit"
                        type="number"
                        value={gramsPerUnit}
                        onChange={(e) => setGramsPerUnit(e.target.value)}
                        min={1}
                        placeholder="e.g. 40"
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        If this food is consumed by unit (e.g. 1 alfajor = 40g),
                        enter the weight of one unit. Leave empty for gram-only
                        foods like chicken breast.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )
            )}
          </>
        )}

        {!readonly && (
          <Button
            type="submit"
            className="w-full"
            size="lg"
            disabled={isCombo && ingredients.length === 0}
          >
            {existing != null ? "Save Changes" : "Add Food"}
          </Button>
        )}
      </form>
    </div>
  );
}
