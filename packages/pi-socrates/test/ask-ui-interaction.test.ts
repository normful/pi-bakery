import { describe, expect, it } from "vitest";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { EXPLAIN_OPTION, SKIP_OPTION, type AskQuestion } from "../src/ask-logic.js";
import { DEFAULT_EXPLAIN_PROMPT } from "../src/ask-config.js";
import { askSingleQuestionWithInlineNote } from "../src/ask-inline-ui.js";
import { askQuestionsWithTabs, formatSelectionForSubmitReview } from "../src/ask-tabs-ui.js";
import { testKeybindings } from "./support/keybindings.js";

function singleQuestion(over: Partial<AskQuestion> = {}): AskQuestion {
  return {
    id: "q",
    question: "Q?",
    markdownCtx: "",
    options: [{ label: "A" }],
    multi: false,
    recommended: 0,
    ...over,
  };
}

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

function multiQuestion(over: Partial<AskQuestion> = {}): AskQuestion {
  return {
    id: "methods",
    question: "Select all",
    markdownCtx: "",
    options: [{ label: "A" }, { label: "B" }],
    multi: true,
    recommended: 0,
    ...over,
  };
}

/** Drive one tabbed picker and hand the keystrokes script the live component. */
function scriptedTabsUi(script: (component: any) => void): ExtensionUIContext {
  return {
    custom: async (factory: any) => {
      const tui = { requestRender() {} };
      let result: any;
      const done = (value: any) => {
        result = value;
      };
      const component = await factory(tui, createFakeTheme(), testKeybindings(), done);
      script(component);
      return result;
    },
  } as unknown as ExtensionUIContext;
}

const RICH_MARKDOWN = `# Heading

A [link](https://example.com) and \`inline\` code with **bold** and *italic* and ~~strike~~ and <u>underline</u>.

---

> quoted line

- bullet item

\`\`\`text
code block
\`\`\`
`;

describe("askSingleQuestionWithInlineNote interactive branches", () => {
  it("requires note for Other before allowing submit", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(26);
        component.handleInput("\u001b[B");
        component.handleInput("\r");
        component.render(26);
        component.handleInput("\r");
        const stillEditing = component.render(26).join("\n");
        expect(stillEditing).toContain("Typing note inline");
        for (const ch of "custom-flow") {
          component.handleInput(ch);
        }
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askSingleQuestionWithInlineNote(
      ui,
      singleQuestion({
        id: "strategy",
        question: "Choose one very long answer so wrapped rendering is exercised in tests.",
        markdownCtx: RICH_MARKDOWN,
        options: [{ label: "Default strategy with extra-long option label" }],
      }),
    );

    expect(result).toEqual({ selectedOptions: [], customInput: "custom-flow" });
  });

  it("cancels single-question flow on Ctrl-C, including from note editor", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(40);
        component.handleInput("	");
        component.handleInput("draft");
        component.handleInput("");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askSingleQuestionWithInlineNote(
      ui,
      singleQuestion({
        id: "choice",
        question: "Choose one",
        options: [{ label: "A" }, { label: "B" }],
      }),
    );

    expect(result).toEqual({ selectedOptions: [] });
  });

  it("handles navigation, inline edit exit, invalidate, and cancel", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(80);
        component.handleInput("\t");
        component.handleInput("x");
        component.handleInput("\t");
        const withSavedNote = component.render(80).join("\n");
        expect(withSavedNote).toContain("edit note");
        component.handleInput("\u001b[A");
        component.handleInput("\u001b[B");
        component.invalidate();
        component.render(80);
        component.handleInput("\u0003");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askSingleQuestionWithInlineNote(
      ui,
      singleQuestion({
        id: "pick",
        question: "Pick one",
        options: [{ label: "A" }, { label: "B" }],
      }),
    );

    expect(result).toEqual({ selectedOptions: [] });
  });

  it("submits the option without a note after the clear-note key", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(40);
        component.handleInput("\t");
        for (const ch of "note") component.handleInput(ch);
        component.handleInput("\u001b[Z");
        component.handleInput("\t");
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askSingleQuestionWithInlineNote(
      ui,
      singleQuestion({ id: "clear", question: "Clear note test", options: [{ label: "A" }] }),
    );

    expect(result).toEqual({ selectedOptions: ["A"] });
  });

  it("submits selected predefined option with Enter", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(40);
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askSingleQuestionWithInlineNote(
      ui,
      singleQuestion({
        id: "default",
        question: "Choose default",
        options: [{ label: "Fast path" }, { label: "Safe path" }],
      }),
    );

    expect(result).toEqual({ selectedOptions: ["Fast path"] });
  });
});

describe("askQuestionsWithTabs interactive branches", () => {
  it("covers multi-select toggling, Other note flow, and submit", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(26);
        component.handleInput("\r");
        component.handleInput("\r");
        component.handleInput("\u001b[B");
        component.handleInput("\u001b[B");
        component.handleInput("\r");
        component.handleInput("\r");
        const emptyOtherStillEditing = component.render(26).join("\n");
        expect(emptyOtherStillEditing).toContain("Typing note inline");
        component.handleInput("\t");
        component.handleInput("\t");
        for (const ch of "org-sso") {
          component.handleInput(ch);
        }
        component.handleInput("\r");
        component.handleInput("\u001b[C");
        const submitScreen = component.render(26).join("\n");
        expect(submitScreen).toContain("Review answers");
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        id: "auth_methods",
        question: "Select all methods",
        markdownCtx: RICH_MARKDOWN,
        options: [{ label: "JWT with very long explanatory label" }, { label: "Session" }],
        multi: true,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], customInput: "org-sso" }],
    });
  });

  it("covers single-select Other note path and submit tab enter", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(28);
        component.handleInput("\u001b[B");
        component.handleInput("\u001b[B");
        component.handleInput("\r");
        component.handleInput("\r");
        const emptyOtherStillEditing = component.render(28).join("\n");
        expect(emptyOtherStillEditing).toContain("Typing note inline");
        for (const ch of "edge-case") {
          component.handleInput(ch);
        }
        component.handleInput("\r");
        component.render(28);
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        id: "primary_choice",
        question: "Pick one option",
        markdownCtx: "",
        options: [{ label: "Option A" }, { label: "Option B" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], customInput: "edge-case" }],
    });
  });

  it("covers left/up navigation and non-Other single-select submit path", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(40);
        component.handleInput("\u001b[A");
        component.handleInput("\u001b[D");
        component.handleInput("\u001b[C");
        component.handleInput("\r");
        component.render(40);
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        markdownCtx: "",
        id: "single_nav",
        question: "Single question",
        options: [{ label: "A" }, { label: "B" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: ["A"] }],
    });
  });

  it("cancels tab flow on Ctrl-C from note editor", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(40);
        component.handleInput("	");
        component.handleInput("memo");
        component.handleInput("");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        markdownCtx: "",
        id: "q1",
        question: "Question 1",
        options: [{ label: "A" }, { label: "B" }],
        multi: false,
        recommended: 0,
      },
      {
        markdownCtx: "",
        id: "q2",
        question: "Question 2",
        options: [{ label: "C" }, { label: "D" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: true,
      selections: [{ selectedOptions: [] }, { selectedOptions: [] }],
    });
  });

  it("cancels tab flow on Ctrl-C from submit tab", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.handleInput("\r");
        component.handleInput("\u001b[C");
        component.handleInput("\u0003");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        markdownCtx: "",
        id: "q1",
        question: "Question 1",
        options: [{ label: "A" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: true,
      selections: [{ selectedOptions: [] }],
    });
  });

  it("covers submit-tab validation warning and cancel", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.handleInput("\u001b[C");
        component.handleInput("\u001b[C");
        const submitWarning = component.render(32).join("\n");
        expect(submitWarning).toContain("Complete required answers");
        component.handleInput("\r");
        component.handleInput("\u0003");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        markdownCtx: "",
        id: "q1",
        question: "Question 1",
        options: [{ label: "A" }],
        multi: false,
        recommended: 0,
      },
      {
        markdownCtx: "",
        id: "q2",
        question: "Question 2",
        options: [{ label: "B" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: true,
      selections: [{ selectedOptions: [] }, { selectedOptions: [] }],
    });
  });

  it("submits the option without a note after clearing it in the tab note editor", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(40);
        component.handleInput("\t");
        for (const ch of "draft") component.handleInput(ch);
        component.handleInput("\u001b[Z");
        component.handleInput("\t");
        component.handleInput("\r");
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        markdownCtx: "",
        id: "q1",
        question: "Q1",
        options: [{ label: "A" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: ["A"] }],
    });
  });

  it("covers cancel on question tab and invalidate", async () => {
    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(32);
        component.invalidate();
        component.render(32);
        component.handleInput("\u0003");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        markdownCtx: "",
        id: "simple",
        question: "Simple",
        options: [{ label: "A" }, { label: "B" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(result).toEqual({
      cancelled: true,
      selections: [{ selectedOptions: [] }],
    });
  });

  it("clamps recommended indexes for negative, overflow, and valid values", async () => {
    const ui = {
      custom: async () => ({
        cancelled: false,
        selectedOptionIndexesByQuestion: [[0], [0], [0]],
        noteByQuestionByOption: [
          ["", "", ""],
          ["", "", ""],
          ["", "", ""],
        ],
      }),
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        markdownCtx: "",
        id: "neg",
        question: "Negative recommended",
        options: [{ label: "A" }, { label: "B" }],
        multi: false,
        recommended: -1,
      },
      {
        markdownCtx: "",
        id: "over",
        question: "Overflow recommended",
        options: [{ label: "C" }, { label: "D" }],
        multi: false,
        recommended: 99,
      },
      {
        markdownCtx: "",
        id: "ok",
        question: "Valid recommended",
        options: [{ label: "E" }, { label: "F" }],
        multi: false,
        recommended: 1,
      },
    ]);

    expect(result).toEqual({
      cancelled: false,
      selections: [
        { selectedOptions: ["A"] },
        { selectedOptions: ["C"] },
        { selectedOptions: ["E"] },
      ],
    });
  });
});

describe("formatSelectionForSubmitReview branch coverage", () => {
  it("returns selected-only value for single and multi modes", () => {
    expect(formatSelectionForSubmitReview({ selectedOptions: ["A"] }, false)).toBe("A");
    expect(formatSelectionForSubmitReview({ selectedOptions: ["A", "B"] }, true)).toBe("[A, B]");
  });

  it("returns not answered when nothing is selected", () => {
    expect(formatSelectionForSubmitReview({ selectedOptions: [] }, false)).toBe("(not answered)");
  });
});

describe("explain row", () => {
  it("sends the prompt instead of an answer and takes no note", async () => {
    let atExplainRow = "";

    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(60);
        // rows: A(0), B(1), Other(2), Explain(3), Skip(4)
        component.handleInput("\u001b[B");
        component.handleInput("\u001b[B");
        component.handleInput("\u001b[B");
        component.handleInput("\t");
        atExplainRow = component.render(60).join("\n");
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askSingleQuestionWithInlineNote(
      ui,
      singleQuestion({ id: "why", question: "Pick", options: [{ label: "A" }, { label: "B" }] }),
    );

    expect(atExplainRow).toContain(EXPLAIN_OPTION);
    expect(atExplainRow).not.toContain("Typing note inline");
    expect(atExplainRow).not.toContain("add note");
    expect(result).toEqual({ selectedOptions: [], customInput: DEFAULT_EXPLAIN_PROMPT });
  });

  it("counts as answered and reviews as an explain request", async () => {
    let review = "";

    const ui = {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };

        const component = await factory(tui, theme, testKeybindings(), done);
        component.render(60);
        component.handleInput("\u001b[B");
        component.handleInput("\u001b[B");
        component.handleInput("\u001b[B");
        // Single-select confirm advances straight to the review tab.
        component.handleInput("\r");
        review = component.render(60).join("\n");
        component.handleInput("\r");
        return result;
      },
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [
      {
        id: "why",
        question: "Pick",
        markdownCtx: "",
        options: [{ label: "A" }, { label: "B" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(review).toContain("Review answers");
    expect(review).toContain("(asked for an explanation)");
    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], customInput: DEFAULT_EXPLAIN_PROMPT }],
    });
  });

  it("is exclusive of ticked options in a multi-select question", async () => {
    const ui = scriptedTabsUi((component) => {
      component.render(40);
      // rows: A(0), B(1), Other(2), Explain(3), Skip(4)
      component.handleInput("\r");
      // Explain excludes the ticked option and settles the question, so it moves on ...
      for (let step = 0; step < 3; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      // ... and coming back, ticking the option again clears the explain request.
      component.handleInput("\u001b[D");
      for (let step = 0; step < 3; step++) component.handleInput("\u001b[A");
      component.handleInput("\r");
      component.handleInput("\u001b[C");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: ["A"] }],
    });
  });

  it("submits a multi-select explain request with nothing selected", async () => {
    let settledScreen = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      for (let step = 0; step < 3; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      settledScreen = component.render(40).join("\n");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(settledScreen).toContain("Review answers");
    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], customInput: DEFAULT_EXPLAIN_PROMPT }],
    });
  });
});

describe("skip row", () => {
  /** Drive one picker and hand the keystrokes script the live component. */
  function scriptedUi(script: (component: any) => void): ExtensionUIContext {
    return {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };
        const component = await factory(tui, theme, testKeybindings(), done);
        script(component);
        return result;
      },
    } as unknown as ExtensionUIContext;
  }

  it("skips a single-select question and takes no note", async () => {
    let atSkipRow = "";

    const ui = scriptedUi((component) => {
      component.render(60);
      // rows: A(0), B(1), Other(2), Explain(3), Skip(4)
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\t");
      atSkipRow = component.render(60).join("\n");
      component.handleInput("\r");
    });

    const result = await askSingleQuestionWithInlineNote(
      ui,
      singleQuestion({ id: "pick", question: "Pick", options: [{ label: "A" }, { label: "B" }] }),
    );

    expect(atSkipRow).toContain(SKIP_OPTION);
    expect(atSkipRow).not.toContain("Typing note inline");
    expect(result).toEqual({ selectedOptions: [], skipped: true });
  });

  it("counts a skip as settled and submits it from the review tab", async () => {
    let review = "";

    const ui = scriptedUi((component) => {
      component.render(60);
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      review = component.render(60).join("\n");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [
      {
        id: "pick",
        question: "Pick",
        markdownCtx: "",
        options: [{ label: "A" }, { label: "B" }],
        multi: false,
        recommended: 0,
      },
    ]);

    expect(review).toContain("Review answers");
    expect(review).toContain("\u2298");
    expect(review).not.toContain("Complete required answers");
    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], skipped: true }],
    });
  });

  it("clears ticked options when a multi-select question is skipped", async () => {
    let review = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      component.handleInput("\r");
      // 0 -> 4 is the skip row on a two-option question; it settles and moves on.
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      review = component.render(40).join("\n");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(review).toContain("Skipped");
    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], skipped: true }],
    });
  });

  it("keeps a skipped question settled when the row is pressed again", async () => {
    let afterRepeat = "";
    let review = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      // Back on the question, a second press on the settled row does nothing.
      component.handleInput("\u001b[D");
      component.handleInput("\r");
      afterRepeat = component.render(40).join("\n");
      component.handleInput("\u001b[C");
      review = component.render(40).join("\n");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(afterRepeat).not.toContain("Review answers");
    expect(review).toContain("Skipped");
    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], skipped: true }],
    });
  });
});

describe("skip against a committed answer", () => {
  function scriptedUi(script: (component: any) => void): ExtensionUIContext {
    return {
      custom: async (factory: any) => {
        const tui = { requestRender() {} };
        const theme = createFakeTheme();
        let result: any;
        const done = (value: any) => {
          result = value;
        };
        const component = await factory(tui, theme, testKeybindings(), done);
        script(component);
        return result;
      },
    } as unknown as ExtensionUIContext;
  }

  it("lets a ticked option replace a skip", async () => {
    let review = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      component.handleInput("\u001b[D");
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[A");
      component.handleInput("\r");
      component.handleInput("\u001b[C");
      review = component.render(40).join("\n");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(review).not.toContain("Skipped");
    expect(result).toEqual({ cancelled: false, selections: [{ selectedOptions: ["A"] }] });
  });

  it("keeps the skip when an empty note commits nothing", async () => {
    let review = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      component.handleInput("\u001b[D");
      for (let step = 0; step < 3; step++) component.handleInput("\u001b[A");
      component.handleInput("\t");
      // An empty note commits nothing, so the skip stands.
      component.handleInput("\r");
      component.handleInput("\u001b[C");
      review = component.render(40).join("\n");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(review).toContain("Skipped");
    expect(review).not.toContain("Complete required answers");
    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: [], skipped: true }],
    });
  });

  it("cancels the whole call when Ctrl+C follows a skip", async () => {
    const ui = scriptedUi((component) => {
      component.render(40);
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      component.handleInput("\u0003");
    });

    const result = await askQuestionsWithTabs(ui, [
      {
        id: "methods",
        question: "Pick some",
        markdownCtx: "",
        options: [{ label: "A" }, { label: "B" }],
        multi: true,
        recommended: 0,
      },
    ]);
    expect(result).toEqual({ cancelled: true, selections: [{ selectedOptions: [] }] });
  });
});

describe("note submit against an explain request", () => {
  it("lets a noted option replace the explain request", async () => {
    let review = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      // rows: A(0), B(1), Other(2), Explain(3), Skip(4)
      for (let step = 0; step < 3; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      component.handleInput("\u001b[D");
      for (let step = 0; step < 3; step++) component.handleInput("\u001b[A");
      component.handleInput("\t");
      for (const char of "memo") component.handleInput(char);
      component.handleInput("\r");
      component.handleInput("\u001b[C");
      review = component.render(40).join("\n");
      component.handleInput("\r");
    });

    const result = await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(review).toContain("A - memo");
    expect(review).not.toContain("asked for an explanation");
    expect(result).toEqual({
      cancelled: false,
      selections: [{ selectedOptions: ["A - memo"] }],
    });
  });
});

describe("advance after settling a question", () => {
  it("lands on the next unanswered question, not on Submit", async () => {
    let afterSkip = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      afterSkip = component.render(40).join("\n");
      component.handleInput("\u0003");
    });

    await askQuestionsWithTabs(ui, [
      multiQuestion({ id: "first", question: "First question" }),
      multiQuestion({ id: "second", question: "Second question" }),
    ]);

    expect(afterSkip).toContain("Second question");
    expect(afterSkip).not.toContain("Review answers");
  });

  it("lands on Submit when nothing ahead is unanswered", async () => {
    let afterSecondAnswer = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      // Answer the second question first: it is the last tab, so Submit follows.
      component.handleInput("\u001b[C");
      component.handleInput("\r");
      // Back to the first question and answer it; the settled second is skipped over.
      component.handleInput("\u001b[D");
      component.handleInput("\u001b[D");
      component.handleInput("\r");
      afterSecondAnswer = component.render(40).join("\n");
      component.handleInput("\u0003");
    });

    await askQuestionsWithTabs(ui, [
      singleQuestion({ id: "first", question: "First question" }),
      singleQuestion({ id: "second", question: "Second question" }),
    ]);

    expect(afterSecondAnswer).toContain("Review answers");
  });

  it("keeps the cursor on a multi-select question when an option is ticked", async () => {
    let afterTick = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      component.handleInput("\r");
      afterTick = component.render(40).join("\n");
      component.handleInput("\u0003");
    });

    await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(afterTick).toContain("Select all");
    expect(afterTick).not.toContain("Review answers");
  });

  it("keeps the cursor on a multi-select question when a note commits", async () => {
    let afterNote = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      component.handleInput("\r");
      component.handleInput("\t");
      for (const char of "memo") component.handleInput(char);
      component.handleInput("\r");
      afterNote = component.render(40).join("\n");
      component.handleInput("\u0003");
    });

    await askQuestionsWithTabs(ui, [multiQuestion()]);

    expect(afterNote).toContain("Select all");
    expect(afterNote).not.toContain("Review answers");
  });

  it("still advances a single-select question from the skip row", async () => {
    let afterSkip = "";

    const ui = scriptedTabsUi((component) => {
      component.render(40);
      for (let step = 0; step < 4; step++) component.handleInput("\u001b[B");
      component.handleInput("\r");
      afterSkip = component.render(40).join("\n");
      component.handleInput("\u0003");
    });

    await askQuestionsWithTabs(ui, [
      singleQuestion({
        id: "first",
        question: "First question",
        options: [{ label: "A" }, { label: "B" }],
      }),
      singleQuestion({ id: "second", question: "Second question" }),
    ]);

    expect(afterSkip).toContain("Second question");
  });
});

describe("action row colours", () => {
  /** Keeps the colour token in the rendered line so the row's tone is assertable. */
  function createRecordingTheme() {
    return {
      fg: (color: string, text: string) => `{${color}}${text}`,
      bg: (_color: string, text: string) => text,
      bold: (text: string) => text,
      italic: (text: string) => text,
      underline: (text: string) => text,
      strikethrough: (text: string) => text,
    };
  }

  function renderLines(factory: any, width = 60): string[] {
    let captured: string[] = [];
    const done = () => {};
    const component = factory(
      { requestRender() {} },
      createRecordingTheme(),
      testKeybindings(),
      done,
    );
    captured = component.render(width);
    return captured;
  }

  function lineFor(lines: string[], needle: string): string {
    return lines.find((line) => line.includes(needle)) ?? "";
  }

  const question = {
    id: "pick",
    question: "Pick",
    markdownCtx: "",
    options: [{ label: "A" }, { label: "B" }],
    multi: false,
    recommended: 0,
  };

  it("gives Explain its own hue in the single-question picker", async () => {
    let lines: string[] = [];
    const ui = {
      custom: async (factory: any) => {
        lines = renderLines(factory);
        return { cancelled: true };
      },
    } as unknown as ExtensionUIContext;

    await askSingleQuestionWithInlineNote(ui, question);

    expect(lineFor(lines, "Explain this question")).toContain("{syntaxVariable}");
    expect(lineFor(lines, "Skip this question")).toContain("{dim}");
    expect(lineFor(lines, "B")).toContain("{text}");
    expect(lineFor(lines, "A")).toContain("{accent}");
  });

  it("gives Explain the same hue in the tabbed picker", async () => {
    let lines: string[] = [];
    const ui = {
      custom: async (factory: any) => {
        lines = renderLines(factory);
        return {
          cancelled: true,
          selectedOptionIndexesByQuestion: [[]],
          noteByQuestionByOption: [[]],
        };
      },
    } as unknown as ExtensionUIContext;

    await askQuestionsWithTabs(ui, [question]);

    expect(lineFor(lines, "Explain this question")).toContain("{syntaxVariable}");
    expect(lineFor(lines, "Skip this question")).toContain("{dim}");
    expect(lineFor(lines, "B")).toContain("{text}");
  });

  it("keeps the cursor's accent when it sits on Explain", async () => {
    let lines: string[] = [];
    const ui = {
      custom: async (factory: any) => {
        const component = factory(
          { requestRender() {} },
          createRecordingTheme(),
          testKeybindings(),
          () => {},
        );
        // rows: A(0), B(1), Other(2), Explain(3)
        for (let step = 0; step < 3; step++) component.handleInput("\u001b[B");
        lines = component.render(60);
        return { cancelled: true };
      },
    } as unknown as ExtensionUIContext;

    await askSingleQuestionWithInlineNote(ui, question);

    expect(lineFor(lines, "Explain this question")).toContain("{accent}");
  });

  it("draws an explain-settled tab in the Explain row's hue", async () => {
    let lines: string[] = [];
    const ui = {
      custom: async (factory: any) => {
        const component = factory(
          { requestRender() {} },
          createRecordingTheme(),
          testKeybindings(),
          () => {},
        );
        // rows: A(0), B(1), Other(2), Explain(3), Skip(4)
        for (let step = 0; step < 3; step++) component.handleInput("\u001b[B");
        component.handleInput("\r");
        // Settling moves to Submit, where the question's own tab is not the active one.
        lines = component.render(60);
        return { cancelled: true };
      },
    } as unknown as ExtensionUIContext;

    await askQuestionsWithTabs(ui, [multiQuestion()]);

    const tabLine = lineFor(lines, " methods ");
    expect(tabLine).toContain("■");
    expect(tabLine).toContain("{syntaxVariable}");
  });
});
