import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import {
  EXPLAIN_OPTION,
  OTHER_OPTION,
  SKIP_OPTION,
  buildExplainSelection,
  buildSingleSelectionResult,
  buildSkipSelection,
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

interface InlineSelectionResult {
  cancelled: boolean;
  selectedOption?: string;
  note?: string;
  skipped?: boolean;
}

export async function askSingleQuestionWithInlineNote(
  ui: ExtensionUIContext,
  questionInput: AskQuestion,
  options: AskUiOptions = {},
): Promise<AskSelection> {
  const optionLabels = questionInput.options.map((option) => option.label);
  const selectableOptionLabels = [...optionLabels, OTHER_OPTION, EXPLAIN_OPTION, SKIP_OPTION];
  const explainOptionIndex = selectableOptionLabels.length - 2;
  const skipOptionIndex = selectableOptionLabels.length - 1;
  // Explain and Skip act on the question; they are not answers and take no note.
  const isActionRow = (optionIndex: number): boolean =>
    optionIndex === explainOptionIndex || optionIndex === skipOptionIndex;
  const explainPrompt = options.explainPrompt ?? DEFAULT_EXPLAIN_PROMPT;
  const recommendedIndex = questionInput.recommended;
  const initialCursorIndex = clampOptionIndex(recommendedIndex, optionLabels.length);

  const result = await ui.custom<InlineSelectionResult>(
    (tui, theme, keybindings, done) => {
      const askKeybindings = createAskKeybindings(keybindings);
      let cursorOptionIndex = initialCursorIndex;
      let isNoteEditorOpen = false;
      let settled = false;
      const cache = createRenderCache();
      const noteByOptionIndex = new Map<number, string>();

      const noteEditor = createOptionNoteEditor(tui, theme);
      const markdownTheme = createMarkdownTheme(theme);

      const finish = (value: InlineSelectionResult) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener("abort", cancelOnAbort);
        done(value);
      };

      const cancelOnAbort = () => finish({ cancelled: true });
      if (options.signal?.aborted) {
        cancelOnAbort();
      } else {
        options.signal?.addEventListener("abort", cancelOnAbort);
      }

      const rerender = () => requestRerender(tui, cache);

      const getRawNoteForOption = (optionIndex: number): string =>
        noteByOptionIndex.get(optionIndex) ?? "";
      const getTrimmedNoteForOption = (optionIndex: number): string =>
        getRawNoteForOption(optionIndex).trim();

      const loadCurrentNoteIntoEditor = () => {
        noteEditor.setText(getRawNoteForOption(cursorOptionIndex));
      };

      const saveCurrentNoteFromEditor = (value: string) => {
        noteByOptionIndex.set(cursorOptionIndex, value);
      };

      const submitCurrentSelection = (selectedOptionLabel: string, note: string) => {
        finish({
          cancelled: false,
          selectedOption: selectedOptionLabel,
          note,
        });
      };

      noteEditor.onChange = (value) => {
        saveCurrentNoteFromEditor(value);
      };

      noteEditor.onSubmit = (value) => {
        saveCurrentNoteFromEditor(value);
        const selectedOptionLabel = selectableOptionLabels[cursorOptionIndex] as string;
        const trimmedNote = value.trim();

        if (selectedOptionLabel === OTHER_OPTION && !trimmedNote) {
          rerender();
          return;
        }

        submitCurrentSelection(selectedOptionLabel, trimmedNote);
      };

      const render = (width: number): string[] => {
        if (cache.cachedRenderedLines && cache.cachedRenderedWidth === width)
          return cache.cachedRenderedLines;

        const renderedLines: string[] = [];
        const addLine = (line: string) => renderedLines.push(truncateToWidth(line, width));

        addLine(theme.fg("accent", "─".repeat(width)));
        appendQuestionBlock(
          renderedLines,
          questionInput.question,
          questionInput.markdownCtx,
          width,
          markdownTheme,
          (text) => theme.fg("syntaxString", text),
        );

        const activeEditingCursorIndex = isNoteEditorOpen
          ? linearCursorIndexOf(noteEditor)
          : undefined;
        for (let optionIndex = 0; optionIndex < selectableOptionLabels.length; optionIndex++) {
          const isCursorOption = optionIndex === cursorOptionIndex;
          appendOptionRow(renderedLines, {
            optionLabel: selectableOptionLabels[optionIndex] as string,
            rawNote: getRawNoteForOption(optionIndex),
            isCursorOption,
            isSelected: false,
            isRecommended: isRecommendedOption(optionIndex, recommendedIndex),
            isEditingThisOption: isNoteEditorOpen && isCursorOption,
            width,
            markdownTheme,
            theme,
            editingCursorIndex: activeEditingCursorIndex,
            styleFor: (isCursor) => ({
              marker: `${isCursor ? "●" : "○"} `,
              // Explain asks for more rather than answering, and it carries its own
              // hue so it never reads as the skip row beneath it.
              color: isCursor
                ? "accent"
                : optionIndex === explainOptionIndex
                  ? "syntaxVariable"
                  : isActionRow(optionIndex)
                    ? "dim"
                    : "text",
            }),
          });
        }

        renderedLines.push("");

        if (isNoteEditorOpen) {
          addLine(
            theme.fg(
              "customMessageLabel",
              ` Typing note inline • ${keyActionHint(askKeybindings, "tui.select.confirm", "submit")} • ${keyActionHint(askKeybindings, "socrates.note", "stop editing")} • ${keyActionHint(askKeybindings, "socrates.clearNote", "clear text")}`,
            ),
          );
        } else {
          const noteAction =
            getTrimmedNoteForOption(cursorOptionIndex).length > 0 ? "edit note" : "add note";
          const confirmAction =
            selectableOptionLabels[cursorOptionIndex] === SKIP_OPTION
              ? "skip"
              : selectableOptionLabels[cursorOptionIndex] === EXPLAIN_OPTION
                ? "explain"
                : "submit";
          const hints = [
            keyPairHint(askKeybindings, "tui.select.up", "tui.select.down", "move"),
            keyActionHint(askKeybindings, "tui.select.confirm", confirmAction),
          ];
          if (!isActionRow(cursorOptionIndex)) {
            hints.push(keyActionHint(askKeybindings, "socrates.note", noteAction));
          }
          hints.push(keyActionHint(askKeybindings, "socrates.cancel", "cancel"));
          addLine(theme.fg("customMessageLabel", ` ${hints.join(" • ")}`));
        }

        addLine(theme.fg("accent", "─".repeat(width)));
        cache.cachedRenderedLines = renderedLines;
        cache.cachedRenderedWidth = width;
        return renderedLines;
      };

      const handleInput = (data: string) => {
        if (askKeybindings.matches(data, "socrates.cancel")) {
          finish({ cancelled: true });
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

        if (askKeybindings.matches(data, "tui.select.up")) {
          cursorOptionIndex = Math.max(0, cursorOptionIndex - 1);
          rerender();
          return;
        }
        if (askKeybindings.matches(data, "tui.select.down")) {
          cursorOptionIndex = Math.min(selectableOptionLabels.length - 1, cursorOptionIndex + 1);
          rerender();
          return;
        }

        if (askKeybindings.matches(data, "socrates.note")) {
          if (isActionRow(cursorOptionIndex)) return;
          isNoteEditorOpen = true;
          loadCurrentNoteIntoEditor();
          rerender();
          return;
        }

        if (askKeybindings.matches(data, "tui.select.confirm")) {
          const selectedOptionLabel = selectableOptionLabels[cursorOptionIndex];

          if (selectedOptionLabel === EXPLAIN_OPTION) {
            submitCurrentSelection(EXPLAIN_OPTION, "");
            return;
          }

          if (selectedOptionLabel === SKIP_OPTION) {
            finish({ cancelled: false, skipped: true });
            return;
          }

          const trimmedNote = getTrimmedNoteForOption(cursorOptionIndex);

          if (selectedOptionLabel === OTHER_OPTION && !trimmedNote) {
            isNoteEditorOpen = true;
            loadCurrentNoteIntoEditor();
            rerender();
            return;
          }

          submitCurrentSelection(selectedOptionLabel, trimmedNote);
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
    return { selectedOptions: [] };
  }

  if (result.skipped) {
    return buildSkipSelection();
  }

  if (!result.selectedOption) {
    return { selectedOptions: [] };
  }

  if (result.selectedOption === EXPLAIN_OPTION) {
    return buildExplainSelection(explainPrompt);
  }

  return buildSingleSelectionResult(result.selectedOption, result.note);
}
