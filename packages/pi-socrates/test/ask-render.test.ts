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

  it("says the question is forming while the call's arguments still stream", () => {
    const text = render(
      renderAskCall({}, theme, { ...baseContext, isPartial: true, argsComplete: false }),
    );

    expect(text).toContain("socrates question forming...");
    expect(text).not.toContain("0 questions");
  });

  it("withholds the first question until the call's arguments are complete", () => {
    const text = render(
      renderAskCall({ questions: [{ question: "Which auth?" }] }, theme, {
        ...baseContext,
        isPartial: true,
        argsComplete: false,
      }),
    );

    expect(text).toContain("socrates question forming...");
    expect(text).not.toContain("Which auth?");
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

  it("reuses the row the host handed back instead of rebuilding it", () => {
    const args = { questions: [{ question: "Which auth?" }] };
    const first = renderAskCall(args, theme, baseContext);
    const second = renderAskCall(args, theme, {
      ...baseContext,
      isPartial: true,
      lastComponent: first,
    });

    expect(second).toBe(first);
    expect(render(second)).toContain("[toolPendingBg]");
  });

  it("updates the text of a reused row", () => {
    const first = renderAskCall({ questions: [{ question: "Which auth?" }] }, theme, baseContext);
    const second = renderAskCall(
      { questions: [{ question: "Which auth?" }, { question: "Which cache?" }] },
      theme,
      { ...baseContext, lastComponent: first },
    );

    expect(render(second)).toContain("2 questions");
    expect(render(second)).toContain("Which auth?");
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

describe("skipped answers", () => {
  it("marks a skipped question apart from an answer and a cancellation", () => {
    const text = render(
      renderAskResult(
        {
          content: [{ type: "text", text: "User answers" }],
          details: {
            results: [
              {
                id: "auth",
                question: "Which auth?",
                options: ["JWT"],
                multi: false,
                selectedOptions: ["JWT"],
              },
              {
                id: "cache",
                question: "Which cache?",
                options: ["Redis"],
                multi: false,
                selectedOptions: [],
                skipped: true,
              },
              {
                id: "db",
                question: "Which db?",
                options: ["Postgres"],
                multi: false,
                selectedOptions: [],
              },
            ],
          },
        },
        { isPartial: false, expanded: false },
        theme,
        baseContext,
      ),
    );

    expect(text).toContain("\u2713 auth JWT");
    expect(text).toContain("\u2298 cache (skipped)");
    expect(text).toContain("\u25cb db (cancelled)");
  });
});
