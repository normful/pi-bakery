import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import {
  EXPLAIN_OPTION,
  OTHER_OPTION,
  SKIP_OPTION,
  buildExplainSelection,
  buildMultiSelectionResult,
  buildSingleSelectionResult,
  buildSkipSelection,
  formatSelection,
  isRecommendedOption,
  type AskQuestion,
  type AskSelection,
} from "./ask-logic.js";
import { DEFAULT_EXPLAIN_PROMPT } from "./ask-config.js";
import { keyActionHint, keyPairHint } from "./ask-key-hints.js";
import { createAskKeybindings } from "./ask-keybindings.js";
import type { AskUiOptions } from "./ask-ui-options.js";
import {
  appendOptionRow,
  appendQuestionBlock,
  clampOptionIndex,
  createMarkdownTheme,
  createOptionNoteEditor,
  createRenderCache,
  handleNoteEditorInput,
  linearCursorIndexOf,
  requestRerender,
} from "./ask-ui-shared.js";

interface PreparedQuestion {
  question: string;
  markdownCtx?: string;
  options: string[];
  tabLabel: string;
  multi: boolean;
  recommendedIndex: number;
  otherOptionIndex: number;
  explainOptionIndex: number;
  skipOptionIndex: number;
}

interface TabsUIState {
  cancelled: boolean;
  selectedOptionIndexesByQuestion: number[][];
  noteByQuestionByOption: string[][];
  /** Always set by this picker; optional because a test double may omit it. */
  skippedByQuestion?: boolean[];
}

export function formatSelectionForSubmitReview(selection: AskSelection, isMulti: boolean): string {
  return formatSelection({ ...selection, multi: isMulti }, "review");
}

function normalizeTabLabel(id: string, fallback: string): string {
  const normalized = id.trim().replace(/[_-]+/g, " ");
  return normalized.length > 0 ? normalized : fallback;
}

function buildSelectionForQuestion(
  question: PreparedQuestion,
  selectedOptionIndexes: number[],
  noteByOptionIndex: string[],
  explainPrompt: string,
  skipped: boolean,
): AskSelection {
  if (skipped) return buildSkipSelection();

  if (selectedOptionIndexes.length === 0) {
    return { selectedOptions: [] };
  }

  // Explain is exclusive, so a selection holding it answers nothing else.
  if (selectedOptionIndexes.includes(question.explainOptionIndex)) {
    return buildExplainSelection(explainPrompt);
  }

  if (question.multi) {
    return buildMultiSelectionResult(
      question.options,
      selectedOptionIndexes,
      noteByOptionIndex,
      question.otherOptionIndex,
    );
  }

  const selectedOptionIndex = selectedOptionIndexes[0];
  const selectedOptionLabel = question.options[selectedOptionIndex] ?? OTHER_OPTION;
  const note = noteByOptionIndex[selectedOptionIndex] ?? "";
  return buildSingleSelectionResult(selectedOptionLabel, note);
}

function isQuestionSelectionValid(
  question: PreparedQuestion,
  selectedOptionIndexes: number[],
  noteByOptionIndex: string[],
  skipped: boolean,
): boolean {
  // A skip is a decision and counts as settled; an untouched question does not.
  if (skipped) return true;
  if (selectedOptionIndexes.length === 0) return false;
  if (selectedOptionIndexes.includes(question.explainOptionIndex)) return true;
  if (!selectedOptionIndexes.includes(question.otherOptionIndex)) return true;
  const otherNote = noteByOptionIndex[question.otherOptionIndex]?.trim() ?? "";
  return otherNote.length > 0;
}

function createTabsUiStateSnapshot(
  cancelled: boolean,
  selectedOptionIndexesByQuestion: number[][],
  noteByQuestionByOption: string[][],
  skippedByQuestion: boolean[],
): TabsUIState {
  return {
    cancelled,
    selectedOptionIndexesByQuestion: selectedOptionIndexesByQuestion.map((indexes) => [...indexes]),
    noteByQuestionByOption: noteByQuestionByOption.map((notes) => [...notes]),
    skippedByQuestion: [...skippedByQuestion],
  };
}

function addIndexToSelection(selectedOptionIndexes: number[], optionIndex: number): number[] {
  if (selectedOptionIndexes.includes(optionIndex)) return selectedOptionIndexes;
  return [...selectedOptionIndexes, optionIndex].sort((a, b) => a - b);
}

function removeIndexFromSelection(selectedOptionIndexes: number[], optionIndex: number): number[] {
  return selectedOptionIndexes.filter((index) => index !== optionIndex);
}

export async function askQuestionsWithTabs(
  ui: ExtensionUIContext,
  questions: AskQuestion[],
  options: AskUiOptions = {},
): Promise<{ cancelled: boolean; selections: AskSelection[] }> {
  const explainPrompt = options.explainPrompt ?? DEFAULT_EXPLAIN_PROMPT;
  const preparedQuestions: PreparedQuestion[] = questions.map((question, questionIndex) => {
    const optionLabels = [
      ...question.options.map((option) => option.label),
      OTHER_OPTION,
      EXPLAIN_OPTION,
      SKIP_OPTION,
    ];
    return {
      question: question.question,
      markdownCtx: question.markdownCtx,
      options: optionLabels,
      tabLabel: normalizeTabLabel(question.id, `Q${questionIndex + 1}`),
      multi: question.multi === true,
      recommendedIndex: question.recommended,
      otherOptionIndex: optionLabels.length - 3,
      explainOptionIndex: optionLabels.length - 2,
      skipOptionIndex: optionLabels.length - 1,
    };
  });

  const initialCursorOptionIndexByQuestion = preparedQuestions.map(
    (preparedQuestion, questionIndex) =>
      clampOptionIndex(questions[questionIndex].recommended, preparedQuestion.options.length),
  );

  const result = await ui.custom<TabsUIState>(
    (tui, theme, keybindings, done) => {
      const askKeybindings = createAskKeybindings(keybindings);
      let activeTabIndex = 0;
      let isNoteEditorOpen = false;
      let settled = false;
      const cache = createRenderCache();
      const cursorOptionIndexByQuestion = [...initialCursorOptionIndexByQuestion];
      const selectedOptionIndexesByQuestion = preparedQuestions.map(() => [] as number[]);
      const skippedByQuestion = preparedQuestions.map(() => false);
      const noteByQuestionByOption = preparedQuestions.map(
        (preparedQuestion) => Array(preparedQuestion.options.length).fill("") as string[],
      );

      const noteEditor = createOptionNoteEditor(tui, theme);
      const markdownTheme = createMarkdownTheme(theme);

      const submitTabIndex = preparedQuestions.length;

      const finish = (state: TabsUIState) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener("abort", cancelOnAbort);
        done(state);
      };

      const cancelOnAbort = () =>
        finish(
          createTabsUiStateSnapshot(
            true,
            selectedOptionIndexesByQuestion,
            noteByQuestionByOption,
            skippedByQuestion,
          ),
        );

      if (options.signal?.aborted) {
        cancelOnAbort();
      } else {
        options.signal?.addEventListener("abort", cancelOnAbort);
      }

      const rerender = () => requestRerender(tui, cache);

      const getActiveQuestionIndex = (): number | null => {
        if (activeTabIndex >= preparedQuestions.length) return null;
        return activeTabIndex;
      };

      const getQuestionNote = (questionIndex: number, optionIndex: number): string =>
        noteByQuestionByOption[questionIndex]?.[optionIndex] ?? "";

      const isAllQuestionSelectionsValid = (): boolean =>
        preparedQuestions.every((preparedQuestion, questionIndex) =>
          isQuestionSelectionValid(
            preparedQuestion,
            selectedOptionIndexesByQuestion[questionIndex],
            noteByQuestionByOption[questionIndex],
            skippedByQuestion[questionIndex] === true,
          ),
        );

      const openNoteEditorForActiveOption = () => {
        const questionIndex = getActiveQuestionIndex();
        if (questionIndex == null) return;

        const optionIndex = cursorOptionIndexByQuestion[questionIndex] as number;
        // The explain and skip rows act on the question: they take no note.
        const preparedQuestion = preparedQuestions[questionIndex];
        if (
          optionIndex === preparedQuestion?.explainOptionIndex ||
          optionIndex === preparedQuestion?.skipOptionIndex
        ) {
          return;
        }

        isNoteEditorOpen = true;
        noteEditor.setText(getQuestionNote(questionIndex, optionIndex));
        rerender();
      };

      /**
       * Land on the next question that still needs an answer, otherwise on the
       * review tab. Skip and Explain settle a question, so the cursor has to
       * move; a tick or a note only adds to an answer and never calls this.
       */
      const advanceToNextUnsettledQuestion = () => {
        for (let index = activeTabIndex + 1; index < preparedQuestions.length; index++) {
          const preparedQuestion = preparedQuestions[index] as PreparedQuestion;
          const isSettled = isQuestionSelectionValid(
            preparedQuestion,
            selectedOptionIndexesByQuestion[index] as number[],
            noteByQuestionByOption[index] as string[],
            skippedByQuestion[index] === true,
          );
          if (isSettled) continue;
          activeTabIndex = index;
          return;
        }
        activeTabIndex = submitTabIndex;
      };

      noteEditor.onChange = (value) => {
        const questionIndex = getActiveQuestionIndex();
        if (questionIndex == null) return;
        const optionIndex = cursorOptionIndexByQuestion[questionIndex] as number;
        noteByQuestionByOption[questionIndex][optionIndex] = value;
      };

      noteEditor.onSubmit = (value) => {
        const questionIndex = getActiveQuestionIndex();
        if (questionIndex == null) return;

        const preparedQuestion = preparedQuestions[questionIndex] as PreparedQuestion;
        const optionIndex = cursorOptionIndexByQuestion[questionIndex] as number;
        noteByQuestionByOption[questionIndex][optionIndex] = value;
        const trimmedNote = value.trim();
        const isOtherRow = optionIndex === preparedQuestion.otherOptionIndex;

        if (preparedQuestion.multi) {
          if (trimmedNote.length === 0) {
            // Nothing was committed: on Other the editor stays open, elsewhere it
            // only closes, so a pending skip still stands.
            if (!isOtherRow) isNoteEditorOpen = false;
            rerender();
            return;
          }
          selectedOptionIndexesByQuestion[questionIndex] = addIndexToSelection(
            removeIndexFromSelection(
              selectedOptionIndexesByQuestion[questionIndex],
              preparedQuestion.explainOptionIndex,
            ),
            optionIndex,
          );
          skippedByQuestion[questionIndex] = false;
          isNoteEditorOpen = false;
          rerender();
          return;
        }

        if (isOtherRow && trimmedNote.length === 0) {
          rerender();
          return;
        }

        selectedOptionIndexesByQuestion[questionIndex] = [optionIndex];
        skippedByQuestion[questionIndex] = false;
        isNoteEditorOpen = false;
        advanceToNextUnsettledQuestion();
        rerender();
      };

      const renderTabs = (): string => {
        const tabParts: string[] = ["← "];
        for (let questionIndex = 0; questionIndex < preparedQuestions.length; questionIndex++) {
          const preparedQuestion = preparedQuestions[questionIndex] as PreparedQuestion;
          const isActiveTab = questionIndex === activeTabIndex;
          const isQuestionSkipped = skippedByQuestion[questionIndex] === true;
          const isQuestionValid = isQuestionSelectionValid(
            preparedQuestion,
            selectedOptionIndexesByQuestion[questionIndex],
            noteByQuestionByOption[questionIndex],
            isQuestionSkipped,
          );
          // Explain settles the question too, but it asked for more rather than
          // answering, so its tab borrows that row's hue instead of the answering one.
          const isQuestionExplained =
            !isQuestionSkipped &&
            (selectedOptionIndexesByQuestion[questionIndex] as number[]).includes(
              preparedQuestion.explainOptionIndex,
            );
          // A skipped question is settled, but it is not answered: say so at a glance.
          const statusIcon = isQuestionSkipped ? "⊘" : isQuestionValid ? "■" : "□";
          const tabLabel = ` ${statusIcon} ${preparedQuestion.tabLabel} `;
          const styledTabLabel = isActiveTab
            ? theme.bg("selectedBg", theme.fg("text", tabLabel))
            : theme.fg(
                isQuestionSkipped
                  ? "muted"
                  : isQuestionExplained
                    ? "syntaxVariable"
                    : isQuestionValid
                      ? "success"
                      : "syntaxFunction",
                tabLabel,
              );
          tabParts.push(`${styledTabLabel} `);
        }

        const isSubmitTabActive = activeTabIndex === submitTabIndex;
        const canSubmit = isAllQuestionSelectionsValid();
        const submitLabel = " ✓ Submit ";
        const styledSubmitLabel = isSubmitTabActive
          ? theme.bg("selectedBg", theme.fg("text", submitLabel))
          : theme.fg(canSubmit ? "success" : "customMessageLabel", submitLabel);
        tabParts.push(`${styledSubmitLabel} →`);
        return tabParts.join("");
      };

      const renderSubmitTab = (width: number, renderedLines: string[]): void => {
        const addLine = (line: string) => renderedLines.push(truncateToWidth(line, width));

        addLine(theme.fg("accent", theme.bold(" Review answers")));
        renderedLines.push("");

        for (let questionIndex = 0; questionIndex < preparedQuestions.length; questionIndex++) {
          const preparedQuestion = preparedQuestions[questionIndex] as PreparedQuestion;
          const isQuestionSkipped = skippedByQuestion[questionIndex] === true;
          const selection = buildSelectionForQuestion(
            preparedQuestion,
            selectedOptionIndexesByQuestion[questionIndex],
            noteByQuestionByOption[questionIndex],
            explainPrompt,
            isQuestionSkipped,
          );
          const value =
            !isQuestionSkipped &&
            (selectedOptionIndexesByQuestion[questionIndex] as number[]).includes(
              preparedQuestion.explainOptionIndex,
            )
              ? "(asked for an explanation)"
              : formatSelectionForSubmitReview(selection, preparedQuestion.multi);
          const isValid = isQuestionSelectionValid(
            preparedQuestion,
            selectedOptionIndexesByQuestion[questionIndex],
            noteByQuestionByOption[questionIndex],
            isQuestionSkipped,
          );
          const statusIcon = isQuestionSkipped
            ? theme.fg("muted", "⊘")
            : isValid
              ? theme.fg("success", "●")
              : theme.fg("error", "○");
          addLine(
            ` ${statusIcon} ${theme.fg("syntaxFunction", `${preparedQuestion.tabLabel}:`)} ${theme.fg("text", value)}`,
          );
        }

        renderedLines.push("");
        if (isAllQuestionSelectionsValid()) {
          addLine(
            theme.fg(
              "success",
              ` ${keyActionHint(askKeybindings, "tui.select.confirm", "submit")}`,
            ),
          );
        } else {
          const missingQuestions = preparedQuestions
            .filter(
              (preparedQuestion, questionIndex) =>
                !isQuestionSelectionValid(
                  preparedQuestion,
                  selectedOptionIndexesByQuestion[questionIndex],
                  noteByQuestionByOption[questionIndex],
                  skippedByQuestion[questionIndex] === true,
                ),
            )
            .map((preparedQuestion) => preparedQuestion.tabLabel)
            .join(", ");
          addLine(theme.fg("error", ` Complete required answers: ${missingQuestions}`));
        }
        addLine(
          theme.fg(
            "customMessageLabel",
            ` ${keyPairHint(askKeybindings, "socrates.tab.previous", "socrates.tab.next", "switch tabs")} • ${keyActionHint(askKeybindings, "socrates.cancel", "cancel")}`,
          ),
        );
      };

      const renderQuestionTab = (
        width: number,
        renderedLines: string[],
        questionIndex: number,
      ): void => {
        const preparedQuestion = preparedQuestions[questionIndex] as PreparedQuestion;
        const cursorOptionIndex = cursorOptionIndexByQuestion[questionIndex] as number;
        const selectedOptionIndexes = selectedOptionIndexesByQuestion[questionIndex] as number[];
        const addLine = (line: string) => renderedLines.push(truncateToWidth(line, width));
        appendQuestionBlock(
          renderedLines,
          preparedQuestion.question,
          preparedQuestion.markdownCtx,
          width,
          markdownTheme,
          (text) => theme.fg("syntaxString", text),
        );

        const activeEditingCursorIndex = isNoteEditorOpen
          ? linearCursorIndexOf(noteEditor)
          : undefined;
        for (let optionIndex = 0; optionIndex < preparedQuestion.options.length; optionIndex++) {
          const isCursorOption = optionIndex === cursorOptionIndex;
          const isOptionSelected = selectedOptionIndexes.includes(optionIndex);
          appendOptionRow(renderedLines, {
            optionLabel: preparedQuestion.options[optionIndex] as string,
            rawNote: getQuestionNote(questionIndex, optionIndex),
            isCursorOption,
            isSelected: isOptionSelected,
            isRecommended: isRecommendedOption(optionIndex, preparedQuestion.recommendedIndex),
            isEditingThisOption: isNoteEditorOpen && isCursorOption,
            width,
            markdownTheme,
            theme,
            editingCursorIndex: activeEditingCursorIndex,
            styleFor: (isCursor, isSelected) => {
              // Skip acts on the question rather than answering it, and it keeps
              // no selection, so it carries its own marker and its own tone.
              if (optionIndex === preparedQuestion.skipOptionIndex) {
                const isSkipped = skippedByQuestion[questionIndex] === true;
                return {
                  marker: `${isSkipped ? "⊘" : "○"} `,
                  color: isCursor ? "accent" : isSkipped ? "muted" : "dim",
                };
              }
              return {
                marker: preparedQuestion.multi
                  ? `${isSelected ? "[x]" : "[ ]"} `
                  : `${isSelected ? "●" : "○"} `,
                color: isCursor
                  ? "accent"
                  : isSelected
                    ? "success"
                    : optionIndex === preparedQuestion.explainOptionIndex
                      ? "syntaxVariable"
                      : "text",
              };
            },
          });
        }

        renderedLines.push("");
        if (isNoteEditorOpen) {
          addLine(
            theme.fg(
              "customMessageLabel",
              ` Typing note inline • ${keyActionHint(askKeybindings, "tui.select.confirm", "save note")} • ${keyActionHint(askKeybindings, "socrates.note", "stop editing")} • ${keyActionHint(askKeybindings, "socrates.clearNote", "clear text")}`,
            ),
          );
          return;
        }

        const isActionRow =
          cursorOptionIndex === preparedQuestion.explainOptionIndex ||
          cursorOptionIndex === preparedQuestion.skipOptionIndex;
        const selectAction =
          cursorOptionIndex === preparedQuestion.skipOptionIndex
            ? "skip"
            : cursorOptionIndex === preparedQuestion.explainOptionIndex
              ? "explain"
              : preparedQuestion.multi
                ? "toggle/select"
                : "select";
        const noteAction =
          getQuestionNote(questionIndex, cursorOptionIndex).trim().length > 0
            ? "edit note"
            : "add note";
        const hints = [
          keyPairHint(askKeybindings, "tui.select.up", "tui.select.down", "move"),
          keyActionHint(askKeybindings, "tui.select.confirm", selectAction),
        ];
        if (!isActionRow) {
          hints.push(keyActionHint(askKeybindings, "socrates.note", noteAction));
        }
        hints.push(
          keyPairHint(askKeybindings, "socrates.tab.previous", "socrates.tab.next", "switch tabs"),
          keyActionHint(askKeybindings, "socrates.cancel", "cancel"),
        );
        addLine(theme.fg("customMessageLabel", ` ${hints.join(" • ")}`));
      };

      const render = (width: number): string[] => {
        if (cache.cachedRenderedLines && cache.cachedRenderedWidth === width)
          return cache.cachedRenderedLines;

        const renderedLines: string[] = [];
        const addLine = (line: string) => renderedLines.push(truncateToWidth(line, width));

        addLine(theme.fg("accent", "─".repeat(width)));
        addLine(` ${renderTabs()}`);
        renderedLines.push("");

        if (activeTabIndex === submitTabIndex) {
          renderSubmitTab(width, renderedLines);
        } else {
          renderQuestionTab(width, renderedLines, activeTabIndex);
        }

        addLine(theme.fg("accent", "─".repeat(width)));
        cache.cachedRenderedLines = renderedLines;
        cache.cachedRenderedWidth = width;
        return renderedLines;
      };

      const handleInput = (data: string) => {
        if (askKeybindings.matches(data, "socrates.cancel")) {
          finish(
            createTabsUiStateSnapshot(
              true,
              selectedOptionIndexesByQuestion,
              noteByQuestionByOption,
              skippedByQuestion,
            ),
          );
          return;
        }

        if (isNoteEditorOpen) {
          handleNoteEditorInput(data, noteEditor, askKeybindings, {
            onCloseEditor: () => {
              isNoteEditorOpen = false;
            },
            requestRerender: rerender,
          });
          return;
        }

        if (askKeybindings.matches(data, "socrates.tab.previous")) {
          activeTabIndex =
            (activeTabIndex - 1 + preparedQuestions.length + 1) % (preparedQuestions.length + 1);
          rerender();
          return;
        }

        if (askKeybindings.matches(data, "socrates.tab.next")) {
          activeTabIndex = (activeTabIndex + 1) % (preparedQuestions.length + 1);
          rerender();
          return;
        }

        if (activeTabIndex === submitTabIndex) {
          if (
            askKeybindings.matches(data, "tui.select.confirm") &&
            isAllQuestionSelectionsValid()
          ) {
            finish(
              createTabsUiStateSnapshot(
                false,
                selectedOptionIndexesByQuestion,
                noteByQuestionByOption,
                skippedByQuestion,
              ),
            );
          }
          return;
        }

        const questionIndex = activeTabIndex;
        const preparedQuestion = preparedQuestions[questionIndex] as PreparedQuestion;

        if (askKeybindings.matches(data, "tui.select.up")) {
          cursorOptionIndexByQuestion[questionIndex] = Math.max(
            0,
            (cursorOptionIndexByQuestion[questionIndex] as number) - 1,
          );
          rerender();
          return;
        }

        if (askKeybindings.matches(data, "tui.select.down")) {
          cursorOptionIndexByQuestion[questionIndex] = Math.min(
            preparedQuestion.options.length - 1,
            (cursorOptionIndexByQuestion[questionIndex] as number) + 1,
          );
          rerender();
          return;
        }

        if (askKeybindings.matches(data, "socrates.note")) {
          openNoteEditorForActiveOption();
          return;
        }

        if (askKeybindings.matches(data, "tui.select.confirm")) {
          const cursorOptionIndex = cursorOptionIndexByQuestion[questionIndex] as number;

          // Skip and Explain act on the question rather than answering it, so
          // they settle it and move on in both modes. A settled row is terminal:
          // answering the question is the only way back.
          if (cursorOptionIndex === preparedQuestion.skipOptionIndex) {
            if (skippedByQuestion[questionIndex] === true) return;
            skippedByQuestion[questionIndex] = true;
            // Skip is exclusive: a skipped question carries no ticks.
            selectedOptionIndexesByQuestion[questionIndex] = [];
            advanceToNextUnsettledQuestion();
            rerender();
            return;
          }

          if (cursorOptionIndex === preparedQuestion.explainOptionIndex) {
            if (
              (selectedOptionIndexesByQuestion[questionIndex] as number[]).includes(
                cursorOptionIndex,
              )
            ) {
              return;
            }
            // Explain is exclusive of ticks and settles the whole question.
            selectedOptionIndexesByQuestion[questionIndex] = [cursorOptionIndex];
            skippedByQuestion[questionIndex] = false;
            advanceToNextUnsettledQuestion();
            rerender();
            return;
          }

          // Answering the question, so it is no longer skipped.
          skippedByQuestion[questionIndex] = false;

          if (preparedQuestion.multi) {
            const currentlySelected = selectedOptionIndexesByQuestion[questionIndex] as number[];
            if (currentlySelected.includes(cursorOptionIndex)) {
              selectedOptionIndexesByQuestion[questionIndex] = removeIndexFromSelection(
                currentlySelected,
                cursorOptionIndex,
              );
            } else {
              selectedOptionIndexesByQuestion[questionIndex] = addIndexToSelection(
                removeIndexFromSelection(currentlySelected, preparedQuestion.explainOptionIndex),
                cursorOptionIndex,
              );
            }

            // A tick only adds to the answer, so the cursor stays put.
            if (
              cursorOptionIndex === preparedQuestion.otherOptionIndex &&
              (selectedOptionIndexesByQuestion[questionIndex] as number[]).includes(
                cursorOptionIndex,
              ) &&
              getQuestionNote(questionIndex, cursorOptionIndex).trim().length === 0
            ) {
              openNoteEditorForActiveOption();
              return;
            }

            rerender();
            return;
          }

          selectedOptionIndexesByQuestion[questionIndex] = [cursorOptionIndex];
          if (
            cursorOptionIndex === preparedQuestion.otherOptionIndex &&
            getQuestionNote(questionIndex, cursorOptionIndex).trim().length === 0
          ) {
            // Opening the editor commits no answer, so a pending skip still stands.
            openNoteEditorForActiveOption();
            return;
          }

          advanceToNextUnsettledQuestion();
          rerender();
        }
      };

      return {
        render,
        invalidate: () => {
          cache.cachedRenderedLines = undefined;
          cache.cachedRenderedWidth = undefined;
        },
        dispose: () => {
          options.signal?.removeEventListener("abort", cancelOnAbort);
        },
        handleInput,
      };
    },
    { blocked: options.blocked },
  );

  if (result.cancelled) {
    return {
      cancelled: true,
      selections: preparedQuestions.map(() => ({ selectedOptions: [] }) satisfies AskSelection),
    };
  }

  const selections = preparedQuestions.map((preparedQuestion, questionIndex) =>
    buildSelectionForQuestion(
      preparedQuestion,
      result.selectedOptionIndexesByQuestion[questionIndex] ?? [],
      result.noteByQuestionByOption[questionIndex] ??
        Array(preparedQuestion.options.length).fill(""),
      explainPrompt,
      result.skippedByQuestion?.[questionIndex] === true,
    ),
  );

  return { cancelled: result.cancelled, selections };
}
