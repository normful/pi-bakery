import { describe, expect, it } from "vitest";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { AskQuestion } from "../src/ask-logic.js";
import { askSingleQuestionWithInlineNote } from "../src/ask-inline-ui.js";
import { askQuestionsWithTabs } from "../src/ask-tabs-ui.js";
import { testKeybindings } from "./support/keybindings.js";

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

function singleQuestion(): AskQuestion {
  return {
    id: "q",
    question: "Q?",
    markdownCtx: "",
    options: [{ label: "A" }, { label: "B" }],
    multi: false,
    recommended: 0,
  };
}

describe("aborting while the picker waits", () => {
  it("closes the single-question picker as cancelled", async () => {
    const controller = new AbortController();
    let rendered = false;

    const ui = {
      custom: async (factory: any) =>
        new Promise((resolve) => {
          const component = factory(
            { requestRender() {} },
            createFakeTheme(),
            testKeybindings(),
            resolve,
          );
          component.render(40);
          rendered = true;
          controller.abort();
        }),
    } as unknown as ExtensionUIContext;

    const result = await askSingleQuestionWithInlineNote(ui, singleQuestion(), {
      signal: controller.signal,
    });

    expect(rendered).toBe(true);
    expect(result).toEqual({ selectedOptions: [] });
  });

  it("closes the tabbed picker as cancelled", async () => {
    const controller = new AbortController();

    const ui = {
      custom: async (factory: any) =>
        new Promise((resolve) => {
          factory({ requestRender() {} }, createFakeTheme(), testKeybindings(), resolve);
          controller.abort();
        }),
    } as unknown as ExtensionUIContext;

    const result = await askQuestionsWithTabs(ui, [singleQuestion()], {
      signal: controller.signal,
    });

    expect(result.cancelled).toBe(true);
    expect(result.selections).toEqual([{ selectedOptions: [] }]);
  });
});
