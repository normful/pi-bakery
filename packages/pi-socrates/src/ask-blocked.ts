/**
 * Program-status line (OSC 7501) reported while the picker waits for an answer.
 */
export const BLOCKED_STATUS_PREFIX = "socrates: ";
export const BLOCKED_STATUS_MAX_LENGTH = 72;

export interface AskBlockedStatus {
  kind: "question";
  message: string;
}

const EMPTY_TEXT_FALLBACK = "waiting for your answer";

function stripMarkdownLinks(text: string): string {
  // The link patterns rescan to the end of the input for every `[`, so a long run
  // of unclosed brackets costs O(n^2). Nothing to do when "](" is absent.
  if (!text.includes("](")) return text;
  return text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
}

function collapseToPlainText(text: string): string {
  return stripMarkdownLinks(text)
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateAtWordBoundary(text: string, maxLength: number): string {
  // Count code points, not UTF-16 units: slicing a surrogate pair mid-way would
  // put a lone surrogate into the OSC 7501 payload and the call row.
  const characters = Array.from(text);
  if (characters.length <= maxLength) return text;
  const head = characters.slice(0, maxLength - 1).join("");
  const lastSpace = head.lastIndexOf(" ");
  return `${(lastSpace > 0 ? head.slice(0, lastSpace) : head).trimEnd()}…`;
}

/** One plain-text line for the terminal's blocked row. */
export function toBlockedStatusText(text: string, maxLength = BLOCKED_STATUS_MAX_LENGTH): string {
  const plainText = collapseToPlainText(text);
  if (plainText.length === 0) return EMPTY_TEXT_FALLBACK;
  return truncateAtWordBoundary(plainText, maxLength);
}

export function blockedStatusForQuestion(question: string): AskBlockedStatus {
  const textBudget = BLOCKED_STATUS_MAX_LENGTH - BLOCKED_STATUS_PREFIX.length;
  return {
    kind: "question",
    message: `${BLOCKED_STATUS_PREFIX}${toBlockedStatusText(question, textBudget)}`,
  };
}

export function blockedStatusForQuestionCount(count: number): AskBlockedStatus {
  const noun = count === 1 ? "question" : "questions";
  return { kind: "question", message: `${BLOCKED_STATUS_PREFIX}${count} ${noun} to answer` };
}
