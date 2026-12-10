export const OTHER_OPTION = "Other (type your own)";
export const EXPLAIN_OPTION = "Explain this question";
export const SKIP_OPTION = "Skip this question";
export const RECOMMENDED_LABEL_SUFFIX = " (Recommended)";

export interface AskOption {
  label: string;
}

export interface AskQuestion {
  id: string;
  question: string;
  markdownCtx: string;
  options: AskOption[];
  multi: boolean;
  recommended: number;
}

export interface AskSelection {
  selectedOptions: string[];
  customInput?: string;
  /** The user declined to answer this question. */
  skipped?: boolean;
}

export interface QuestionResult {
  id: string;
  question: string;
  options: string[];
  multi: boolean;
  selectedOptions: string[];
  customInput?: string;
  skipped?: boolean;
}

export type SelectionDisplayStyle = "session" | "review";

/**
 * Format a selection for display. The `session` style feeds the LLM session
 * text (quoted custom input, `(cancelled)` for empty); the `review` style
 * feeds the Submit review tab (`Other:` prefix, `(not answered)` for empty).
 */
export function formatSelection(
  result: Pick<AskSelection, "selectedOptions" | "customInput" | "skipped"> & { multi: boolean },
  style: SelectionDisplayStyle,
): string {
  // Skip is a decision, not an empty answer: it must not read as a cancellation.
  if (result.skipped) return style === "session" ? "(skipped)" : "Skipped";

  const hasSelectedOptions = result.selectedOptions.length > 0;
  const hasCustomInput = Boolean(result.customInput);

  if (!hasSelectedOptions && !hasCustomInput) {
    return style === "session" ? "(cancelled)" : "(not answered)";
  }

  const quote = (text: string) => (style === "session" ? `"${text}"` : text);

  if (hasSelectedOptions && hasCustomInput) {
    const selectedPart = result.multi
      ? `[${result.selectedOptions.join(", ")}]`
      : result.selectedOptions[0];
    return `${selectedPart} + Other: ${quote(result.customInput as string)}`;
  }

  if (hasCustomInput) {
    return style === "session"
      ? quote(result.customInput as string)
      : `Other: ${result.customInput}`;
  }

  if (result.multi) {
    return `[${result.selectedOptions.join(", ")}]`;
  }

  return result.selectedOptions[0] as string;
}

/** Whether the option at `optionIndex` is the model's recommendation. */
export function isRecommendedOption(
  optionIndex: number,
  recommendedIndex: number | undefined,
): boolean {
  return recommendedIndex != null && optionIndex === recommendedIndex;
}

/**
 * The option label as shown in the picker. The suffix never reaches an answer:
 * answers are built from the raw labels the model sent.
 */
export function recommendedDisplayLabel(optionLabel: string, isRecommended: boolean): string {
  if (!isRecommended) return optionLabel;
  if (optionLabel.endsWith(RECOMMENDED_LABEL_SUFFIX)) return optionLabel;
  return `${optionLabel}${RECOMMENDED_LABEL_SUFFIX}`;
}

export function buildSingleSelectionResult(
  selectedOptionLabel: string,
  note?: string,
): AskSelection {
  const normalizedNote = note?.trim();

  if (selectedOptionLabel === OTHER_OPTION) {
    if (normalizedNote) {
      return { selectedOptions: [], customInput: normalizedNote };
    }
    return { selectedOptions: [] };
  }

  if (normalizedNote) {
    return {
      selectedOptions: [`${selectedOptionLabel} - ${normalizedNote}`],
    };
  }

  return { selectedOptions: [selectedOptionLabel] };
}

/** The explain row sends no selection: its prompt is the whole answer. */
export function buildExplainSelection(explainPrompt: string): AskSelection {
  return { selectedOptions: [], customInput: explainPrompt };
}

/** The skip row answers nothing and says so, so it never reads as a cancellation. */
export function buildSkipSelection(): AskSelection {
  return { selectedOptions: [], skipped: true };
}

export function buildMultiSelectionResult(
  optionLabels: string[],
  selectedOptionIndexes: number[],
  optionNotes: string[],
  otherOptionIndex: number,
): AskSelection {
  const selectedOptionSet = new Set(selectedOptionIndexes);
  const selectedOptions: string[] = [];
  let customInput: string | undefined;

  for (let optionIndex = 0; optionIndex < optionLabels.length; optionIndex++) {
    if (!selectedOptionSet.has(optionIndex)) continue;

    const optionLabel = optionLabels[optionIndex];
    const optionNote = optionNotes[optionIndex]?.trim();

    if (optionIndex === otherOptionIndex) {
      if (optionNote) customInput = optionNote;
      continue;
    }

    if (optionNote) {
      selectedOptions.push(`${optionLabel} - ${optionNote}`);
    } else {
      selectedOptions.push(optionLabel);
    }
  }

  if (customInput) {
    return { selectedOptions, customInput };
  }

  return { selectedOptions };
}
