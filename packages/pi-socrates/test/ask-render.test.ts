import { describe, expect, it } from "vitest";
import type { AgentToolResult, Theme } from "@earendil-works/pi-coding-agent";
import { renderAskCall, renderAskResult, type AskDetails } from "../src/ask-render.js";

const theme = {
  fg: (_color: string, text: string) => text,
  bg: (color: string, text: string) => `[${color}]${text}`,
  bold: (text: string) => text,
} as unknown as Theme;

const baseContext = { outputPad: 0, isPartial: false, isError: false };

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
        baseContext,
      ),
    );

    expect(text).toContain("socrates");
    expect(text).toContain("2 questions");
    expect(text).toContain("Which auth?");
  });

  it("applies the output pad itself in self-shell mode", () => {
    const text = render(
      renderAskCall({ questions: [{ question: "Which auth?" }] }, theme, {
        ...baseContext,
        outputPad: 3,
      }),
    );
    const lines = text.split("\n").filter((line) => line.length > 0);
    expect(lines.every((line) => line.startsWith("[toolSuccessBg]   "))).toBe(true);
  });

  it("marks answered, cancelled and failed results", () => {
    const answered = render(
      renderAskResult(result(), { isPartial: false, expanded: false }, theme, baseContext),
    );
    expect(answered).toContain("✓ auth Session");
    expect(answered).toContain("○ cache (cancelled)");

    // The host passes only `content` and `details` to renderResult and reports the
    // failure through the render context, so no `isError` is set on the result here.
    const failed = render(
      renderAskResult(
        { content: [{ type: "text", text: "boom" }], details: { results: [] } },
        { isPartial: false, expanded: false },
        theme,
        { ...baseContext, isError: true },
      ),
    );
    expect(failed).toContain("boom");
    expect(failed).toContain("[toolErrorBg]");
  });
});
