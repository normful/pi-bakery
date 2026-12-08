import { describe, expect, it } from "vitest";
import {
  BLOCKED_STATUS_MAX_LENGTH,
  blockedStatusForQuestion,
  blockedStatusForQuestionCount,
  toBlockedStatusText,
} from "../src/ask-blocked.js";

describe("toBlockedStatusText", () => {
  it("flattens markdown to one plain line", () => {
    expect(
      toBlockedStatusText("Which **auth** should `login` use?\nSee [the doc](https://x.test)."),
    ).toBe("Which auth should login use? See the doc.");
  });

  it("caps long text at a word boundary", () => {
    const text = toBlockedStatusText(
      "Propose a duration format with one decimal place for seconds while keeping the larger units",
    );
    expect(text.length).toBeLessThanOrEqual(BLOCKED_STATUS_MAX_LENGTH);
    expect(text.endsWith("…")).toBe(true);
    expect(text).not.toContain("  ");
  });

  it("falls back when nothing survives cleaning", () => {
    expect(toBlockedStatusText("**  **")).toBe("waiting for your answer");
  });

  it("keeps surrogate pairs intact when capping", () => {
    const text = toBlockedStatusText("😀".repeat(80));
    expect(text.isWellFormed()).toBe(true);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("blocked statuses", () => {
  it("prefixes a single question with the tool name", () => {
    expect(blockedStatusForQuestion("Which auth?")).toEqual({
      kind: "question",
      message: "socrates: Which auth?",
    });
  });

  it("keeps the whole message, prefix included, within the cap", () => {
    const message = blockedStatusForQuestion("x".repeat(200)).message;
    expect(message.length).toBeLessThanOrEqual(BLOCKED_STATUS_MAX_LENGTH);
    expect(message.endsWith("…")).toBe(true);
  });

  it("counts questions, singular and plural", () => {
    expect(blockedStatusForQuestionCount(1).message).toBe("socrates: 1 question to answer");
    expect(blockedStatusForQuestionCount(3).message).toBe("socrates: 3 questions to answer");
  });
});
