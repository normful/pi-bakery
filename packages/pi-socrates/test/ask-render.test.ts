import { describe, expect, it } from "vitest";
import type { AgentToolResult, Theme } from "@earendil-works/pi-coding-agent";
import { renderAskCall, renderAskResult, type AskDetails } from "../src/ask-render.js";

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as unknown as Theme;

function render(component: { render(width: number): readonly string[] }): string {
  return component.render(80).join("\n");
}

function result(over: Partial<AgentToolResult<AskDetails>> = {}): AgentToolResult<AskDetails> {
  return {
    content: [{ type: "text", text: "User answers" }],
    details: {
      results: [
        {
          id: "auth",
          question: "Which auth?",
          options: ["JWT", "Session"],
          multi: false,
          selectedOptions: ["Session"],
        },
        {
          id: "cache",
          question: "Which cache?",
          options: ["Redis"],
          multi: false,
          selectedOptions: [],
        },
      ],
    },
    ...over,
  };
}

describe("socrates transcript rendering", () => {
  it("shows the question count and first question in the call row", () => {
    const text = render(
      renderAskCall(
        { questions: [{ question: "Which auth?" }, { question: "Which cache?" }] },
        theme,
        { outputPad: 0 },
      ),
    );

    expect(text).toContain("socrates");
    expect(text).toContain("2 questions");
    expect(text).toContain("Which auth?");
  });

  it("applies the output pad itself in self-shell mode", () => {
    const text = render(
      renderAskCall({ questions: [{ question: "Which auth?" }] }, theme, { outputPad: 3 }),
    );
    expect(text.split("\n").every((line) => line.startsWith("   ") || line === "")).toBe(true);
  });

  it("marks answered, cancelled and failed results", () => {
    const answered = render(
      renderAskResult(result(), { isPartial: false, expanded: false }, theme, { outputPad: 0 }),
    );
    expect(answered).toContain("✓ auth Session");
    expect(answered).toContain("○ cache (cancelled)");

    const failed = render(
      renderAskResult(
        result({ content: [{ type: "text", text: "boom" }], isError: true }),
        { isPartial: false, expanded: false },
        theme,
        { outputPad: 0 },
      ),
    );
    expect(failed).toContain("boom");
  });
});
