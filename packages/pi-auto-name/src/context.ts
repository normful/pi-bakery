// context.ts — conversation context assembly (3 depths).
import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Config } from "./config.js";
import { withoutAudio } from "./audio.js";

export interface NamingContext {
  firstUserMessage: string; // first user message text
  recentUserMessages: string[]; // up to 3 most recent user messages (excluding first)
  firstAssistantMessage?: string; // text of the first assistant message (topic-project)
  fullText?: string; // serialized conversation (full-conversation depth)
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (b): b is { type: string; text: string } =>
        typeof b === "object" &&
        b !== null &&
        (b as { type?: string }).type === "text" &&
        typeof (b as { text?: unknown }).text === "string",
    )
    .map((b) => b.text)
    .join("\n");
}

/**
 * Per-message cap for the first/recent naming context. A pasted log or dump
 * can be megabytes; without a cap it ships in full on every naming call
 * (initial + each interval turn). Only full-conversation depth was capped
 * (`MAX_FULL_CONVERSATION_CHARS`) — first/recent rode along unbounded.
 * Head + tail preserves both the topic setup and the closing ask.
 */
export const MAX_NAMING_MESSAGE_CHARS = 2000;
const NAMING_MESSAGE_HEAD_CHARS = 1500;
const NAMING_MESSAGE_TAIL_CHARS = 500;
/** Marker replacing the dropped middle of an oversized context message. */
export const NAMING_MESSAGE_TRUNCATED_MARKER = "[message truncated]";

export function truncateNamingMessage(text: string): string {
  if (text.length <= MAX_NAMING_MESSAGE_CHARS) return text;
  return `${text.slice(0, NAMING_MESSAGE_HEAD_CHARS)}\n\n${NAMING_MESSAGE_TRUNCATED_MARKER}\n\n${text.slice(-NAMING_MESSAGE_TAIL_CHARS)}`;
}

/** Text of the first assistant message with content (topic-project context). */
function getFirstAssistantMessage(entries: readonly SessionEntry[]): string | undefined {
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const text = extractText(entry.message.content).trim();
    if (text) return truncateNamingMessage(text);
  }
  return undefined;
}

/** Depth "first" + "recent": first + last 3 user messages.
 *
 * `currentInput` is the in-progress user turn being handled: the `input`
 * event fires before pi appends the message to the transcript, so without it
 * the very first turn has no user message yet and the context is undefined
 * (the initial rename silently never runs). The synthetic entry uses
 * `entries.length` as its index — out of range for real entries — so it can
 * never collide with the first message's index in the recent filter below.
 */
function getUserMessageContext(
  entries: readonly SessionEntry[],
  userText: (text: string) => string,
  currentInput?: string,
): { firstUserMessage: string; recentUserMessages: string[] } | undefined {
  const userMessages: { index: number; text: string }[] = [];
  let audioTurn: number | undefined;
  for (const [index, entry] of entries.entries()) {
    if (entry.type !== "message") continue;
    if (entry.message.role === "user") {
      const raw = extractText(entry.message.content).trim();
      const text = userText(raw);
      audioTurn = raw && !text ? index : undefined;
      if (text) userMessages.push({ index, text: truncateNamingMessage(text) });
    } else if (audioTurn !== undefined && entry.message.role === "assistant") {
      // Keep the last text reply in this turn, not an earlier progress update.
      const reply = withoutAudio(extractText(entry.message.content));
      if (!reply) continue;
      if (userMessages.at(-1)?.index === audioTurn) userMessages.pop();
      userMessages.push({ index: audioTurn, text: truncateNamingMessage(reply) });
    }
  }
  const cleanInput = currentInput?.trim();
  if (cleanInput)
    userMessages.push({ index: entries.length, text: truncateNamingMessage(cleanInput) });
  const firstMessage = userMessages[0];
  if (!firstMessage) return undefined;
  const recentMessages = userMessages.slice(-3).filter((m) => m.index !== firstMessage.index);
  return {
    firstUserMessage: firstMessage.text,
    recentUserMessages: recentMessages.map((m) => m.text),
  };
}

const MAX_FULL_CONVERSATION_CHARS = 60_000;
/** When truncating, reserve this many leading chars for the topic-defining head. */
const FULL_CONVERSATION_HEAD_CHARS = 40_000;
/** Marker that replaces the dropped middle of an oversized conversation. */
const FULL_CONVERSATION_OMITTED = "[Earlier conversation omitted]";

/**
 * Depth "full-conversation": User:/Assistant:/Tool serialization, capped.
 * On overflow, keeps BOTH the topic-defining head and the most recent tail
 * (the opening usually carries the session's core intent, so dropping it —
 * as a tail-only slice does — defeats the feature precisely when long).
 */
function buildConversationText(
  entries: readonly SessionEntry[],
  userText: (text: string) => string,
): string {
  const sections: string[] = [];
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "toolResult") {
      const text = extractText(message.content).trim();
      if (!text) continue;
      const isError = (message as { isError?: boolean }).isError;
      sections.push(`Result from ${message.toolName}${isError ? " [error]" : ""}: ${text}`);
      continue;
    }
    if (message.role === "user") {
      const text = userText(extractText(message.content).trim());
      if (text) sections.push(`User: ${text}`);
      continue;
    }
    if (message.role === "assistant") {
      const lines: string[] = [];
      const text = extractText(message.content).trim();
      if (text) lines.push(`Assistant: ${text}`);
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (
          block &&
          typeof block === "object" &&
          (block as { type?: string }).type === "toolCall"
        ) {
          const tc = block as { name?: string; arguments?: unknown };
          lines.push(`${tc.name ?? "?"} tool called; args ${JSON.stringify(tc.arguments)}`);
        }
      }
      if (lines.length > 0) sections.push(lines.join("\n"));
    }
  }
  const conversation = sections.join("\n\n");
  if (conversation.length <= MAX_FULL_CONVERSATION_CHARS) return conversation;
  const tailChars = MAX_FULL_CONVERSATION_CHARS - FULL_CONVERSATION_HEAD_CHARS;
  const head = conversation.slice(0, FULL_CONVERSATION_HEAD_CHARS);
  const tail = conversation.slice(-tailChars);
  return `${head}\n\n${FULL_CONVERSATION_OMITTED}\n\n${tail}`;
}

/**
 * Assemble the naming context. Deliberately synchronous: callers build the
 * context at the top of an event handler, before any await, so the
 * `ctx.sessionManager` read happens while the event context is still active.
 * Deferring a session-bound read past an await is what lets a session
 * replacement/reload (which invalidates the ctx) slip in between — avoid that
 * by reading everything up front.
 *
 * `currentInput` carries the in-progress user turn (only the `input` handler
 * passes it): that event fires before pi appends the message, so the first
 * turn would otherwise have no seed at all.
 */
export function buildContext(
  ctx: ExtensionContext,
  cfg: Config,
  currentInput?: string,
  supportsAudio: () => boolean = () => false,
): NamingContext | undefined {
  // Compaction-aware view: pre-compaction summarized entries are excluded so
  // "full-conversation" depth does not include stale or duplicated conversation.
  const entries = ctx.sessionManager.buildContextEntries();
  let audioSupported: boolean | undefined;
  const userText = (text: string) => {
    const plain = withoutAudio(text);
    if (plain === text) return text;
    audioSupported ??= supportsAudio();
    return audioSupported ? text : plain;
  };
  const cleanInput = userText(currentInput?.trim() ?? "") || undefined;
  if (currentInput?.trim() && !cleanInput) return undefined;
  const firstCtx = getUserMessageContext(entries, userText, cleanInput);

  if (cfg.namingContextDepth === "full-conversation") {
    const base = buildConversationText(entries, userText);
    const fullText = cleanInput
      ? base
        ? `${base}\n\nUser: ${cleanInput}`
        : `User: ${cleanInput}`
      : base;
    if (!firstCtx && !fullText) return undefined;
    return {
      firstUserMessage: firstCtx?.firstUserMessage ?? "",
      recentUserMessages: firstCtx?.recentUserMessages ?? [],
      firstAssistantMessage: getFirstAssistantMessage(entries),
      fullText,
    };
  }

  if (!firstCtx) return undefined;
  return {
    firstUserMessage: firstCtx.firstUserMessage,
    recentUserMessages: firstCtx.recentUserMessages,
    firstAssistantMessage: getFirstAssistantMessage(entries),
  };
}
