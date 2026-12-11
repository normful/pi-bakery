import { describe, expect, it } from "vitest";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { OTHER_OPTION, type AskQuestion } from "../src/ask-logic.js";
import { askSingleQuestionWithInlineNote } from "../src/ask-inline-ui.js";
import { askQuestionsWithTabs, formatSelectionForSubmitReview } from "../src/ask-tabs-ui.js";
import { testKeybindings } from "./support/keybindings.js";

const CURSOR_INVERT_ON = "\u001b[7m";
const CURSOR_INVERT_OFF = "\u001b[27m";
const renderCursorCell = (char = " ") => `${CURSOR_INVERT_ON}${char}${CURSOR_INVERT_OFF}`;

function createFakeTheme() {
  return {
    fg: (_color: string, text: string) => text,
    bg: (_color: string, text: string) => text,
    bold: (text: string) => text,
    italic: (text: string) => text,
    underline: (text: string) => text,
    strikethrough: (text: string) => text,
  };
}

function uiWithCustomResult<T>(result: T): ExtensionUIContext {
  return {
    custom: async () => result,
  } as unknown as ExtensionUIContext;
}

describe("askSingleQuestionWithInlineNote", () => {
  it("combines selected option with note", async () => {
    const ui = uiWithCustomResult({
      cancelled: false,
      selectedOption: "Session auth",
      note: "split-session",
    });

    const result = await askSingleQuestionWithInlineNote(ui, {
      id: "auth",
      question: "Which auth?",
      markdownCtx: "",
      options: [{ label: "JWT" }, { label: "Session auth" }],
      multi: false,
      recommended: 1,
    });

    expect(result).toEqual({ selectedOptions: ["Session auth - split-session"] });
  });

  it("maps Other + note to customInput", async () => {
    const ui = uiWithCustomResult({
      cancelled: false,
      selectedOption: OTHER_OPTION,
      note: "custom-auth-flow",
    });

    const result = await askSingleQuestionWithInlineNote(ui, {
      id: "auth",
      question: "Which auth?",
      markdownCtx: "",
      options: [{ label: "JWT" }],
      multi: false,
      recommended: 0,
    });

    expect(result).toEqual({ selectedOptions: [], customInput: "custom-auth-flow" });
  });

  it("returns empty selection when cancelled", async () => {
    const ui = uiWithCustomResult({ cancelled: true });

    const result = await askSingleQuestionWithInlineNote(ui, {
      id: "auth",
      question: "Which auth?",
      markdownCtx: "",
      options: [{ label: "JWT" }],
      multi: false,
      recommended: 0,
    });

    expect(result).toEqual({ selectedOptions: [] });
  });

  it("moves inline caret when editing cursor moves left", async () => {
    let caretAtEndLine = "";
    let caretMovedLine = "";

    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.handleInput("\t");
        for (const key of "split") {
          component.handleInput(key);
        }
        caretAtEndLine =
          component.render(100).find((line: string) => line.includes("— note:")) ?? "";
        component.handleInput("\u001b[D");
        component.handleInput("\u001b[D");
        caretMovedLine =
          component.render(100).find((line: string) => line.includes("— note:")) ?? "";
        done({ cancelled: true });
        return result;
      },
    } as unknown as ExtensionUIContext;

    await askSingleQuestionWithInlineNote(ui, {
      id: "auth",
      question: "Which auth?",
      markdownCtx: "",
      options: [{ label: "JWT" }, { label: "Session" }],
      multi: false,
      recommended: 0,
    });

    expect(caretAtEndLine).toContain(`JWT (Recommended) — note: split${renderCursorCell()}`);
    expect(caretMovedLine).toContain(`JWT (Recommended) — note: spl${renderCursorCell("i")}t`);
  });
});

describe("formatSelectionForSubmitReview", () => {
  it("shows both selected options and custom input for multi selection", () => {
    const text = formatSelectionForSubmitReview(
      { selectedOptions: ["JWT", "Session"], customInput: "org-sso" },
      true,
    );

    expect(text).toBe("[JWT, Session] + Other: org-sso");
  });

  it("shows custom input only when no selected options exist", () => {
    const text = formatSelectionForSubmitReview(
      { selectedOptions: [], customInput: "custom-only" },
      true,
    );
    expect(text).toBe("Other: custom-only");
  });
});

describe("askQuestionsWithTabs", () => {
  it("maps single-select questions from tab state", async () => {
    const questions: AskQuestion[] = [
      {
        id: "auth",
        question: "Which auth?",
        markdownCtx: "",
        options: [{ label: "JWT" }, { label: "Session" }],
        multi: false,
        recommended: 0,
      },
      {
        id: "cache",
        question: "Which cache?",
        markdownCtx: "",
        options: [{ label: "Redis" }, { label: "None" }],
        multi: false,
        recommended: 0,
      },
    ];

    const ui = uiWithCustomResult({
      cancelled: false,
      selectedOptionIndexesByQuestion: [[1], [0]],
      noteByQuestionByOption: [
        ["", "split"],
        ["", ""],
      ],
    });

    const result = await askQuestionsWithTabs(ui, questions);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: ["Session - split"] }, { selectedOptions: ["Redis"] }],
    });
  });

  it("maps mixed single+multi questions from tab state", async () => {
    const questions: AskQuestion[] = [
      {
        id: "auth",
        question: "Which auth methods?",
        markdownCtx: "",
        options: [{ label: "JWT" }, { label: "Session" }],
        multi: true,
        recommended: 0,
      },
      {
        id: "cache",
        question: "Which cache?",
        markdownCtx: "",
        options: [{ label: "Redis" }, { label: "None" }],
        multi: false,
        recommended: 0,
      },
    ];

    const ui = uiWithCustomResult({
      cancelled: false,
      selectedOptionIndexesByQuestion: [[0, 2], [1]],
      noteByQuestionByOption: [
        ["", "", "org-sso"],
        ["", "local"],
      ],
    });

    const result = await askQuestionsWithTabs(ui, questions);

    expect(result).toEqual({
      cancelled: false,
      selections: [
        { selectedOptions: ["JWT"], customInput: "org-sso" },
        { selectedOptions: ["None - local"] },
      ],
    });
  });

  it("maps single multi-select question with submit tab state", async () => {
    const questions: AskQuestion[] = [
      {
        id: "auth",
        question: "Which auth methods?",
        markdownCtx: "",
        options: [{ label: "JWT" }, { label: "Session" }],
        multi: true,
        recommended: 0,
      },
    ];

    const ui = uiWithCustomResult({
      cancelled: false,
      selectedOptionIndexesByQuestion: [[1]],
      noteByQuestionByOption: [["", "stateful"]],
    });

    const result = await askQuestionsWithTabs(ui, questions);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: ["Session - stateful"] }],
    });
  });

  it("returns empty selections when tab flow is cancelled", async () => {
    const questions: AskQuestion[] = [
      {
        id: "auth",
        question: "Which auth methods?",
        markdownCtx: "",
        options: [{ label: "JWT" }, { label: "Session" }],
        multi: true,
        recommended: 0,
      },
      {
        id: "cache",
        question: "Which cache?",
        markdownCtx: "",
        options: [{ label: "Redis" }, { label: "None" }],
        multi: false,
        recommended: 0,
      },
    ];

    const ui = uiWithCustomResult({
      cancelled: true,
      selectedOptionIndexesByQuestion: [[0, 2], [1]],
      noteByQuestionByOption: [
        ["", "", "org-sso"],
        ["", "local"],
      ],
    });

    const result = await askQuestionsWithTabs(ui, questions);

    expect(result).toEqual({
      cancelled: true,
      selections: [{ selectedOptions: [] }, { selectedOptions: [] }],
    });
  });
});

describe("skip mapping", () => {
  it("reviews a skip as its own outcome", () => {
    expect(formatSelectionForSubmitReview({ selectedOptions: [], skipped: true }, false)).toBe(
      "Skipped",
    );
  });

  it("maps skipped questions from tab state", async () => {
    const ui = uiWithCustomResult({
      cancelled: false,
      selectedOptionIndexesByQuestion: [[], [1]],
      noteByQuestionByOption: [
        ["", "", ""],
        ["", ""],
      ],
      skippedByQuestion: [true, false],
    });

    const result = await askQuestionsWithTabs(ui, [
      {
        id: "auth",
        question: "Which auth?",
        markdownCtx: "",
        options: [{ label: "JWT" }, { label: "Session" }],
        multi: false,
        recommended: 0,
      },
      {
        id: "cache",
        question: "Which cache?",
        markdownCtx: "",
        options: [{ label: "Redis" }, { label: "None" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], skipped: true }, { selectedOptions: ["None"] }],
    });
  });
});
