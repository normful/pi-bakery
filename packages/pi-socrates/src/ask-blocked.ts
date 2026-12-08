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

function collapseToPlainText(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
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
  if (text.length <= maxLength) return text;
  const head = text.slice(0, maxLength - 1);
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
  return { kind: "question", message: `${BLOCKED_STATUS_PREFIX}${toBlockedStatusText(question)}` };
}

export function blockedStatusForQuestionCount(count: number): AskBlockedStatus {
  const noun = count === 1 ? "question" : "questions";
  return { kind: "question", message: `${BLOCKED_STATUS_PREFIX}${count} ${noun} to answer` };
}
