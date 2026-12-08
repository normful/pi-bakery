/**
 * Transcript rendering for the socrates tool row.
 */
import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { Text, type Component } from "@earendil-works/pi-tui";
import { toBlockedStatusText } from "./ask-blocked.js";
import { formatSelection, type QuestionResult } from "./ask-logic.js";

export interface AskDetails {
  results: QuestionResult[];
}

interface AskRenderCallArgs {
  questions?: readonly { question?: string }[];
}

interface AskRenderContext {
  outputPad: number;
}

export function renderAskCall(
  args: AskRenderCallArgs,
  theme: Theme,
  context: AskRenderContext,
): Component {
  const count = args.questions?.length ?? 0;
  const firstQuestion = args.questions?.[0]?.question ?? "";
  let text = theme.fg("toolTitle", theme.bold("socrates"));
  text += theme.fg("muted", ` ${count} ${count === 1 ? "question" : "questions"}`);
  if (firstQuestion) {
    text += `\n${theme.fg("dim", toBlockedStatusText(firstQuestion, 96))}`;
  }
  return new Text(text, context.outputPad, 0);
}

export function renderAskResult(
  result: AgentToolResult<AskDetails>,
  options: ToolRenderResultOptions,
  theme: Theme,
  context: AskRenderContext,
): Component {
  if (options.isPartial) {
    return new Text(theme.fg("warning", "waiting for answers…"), context.outputPad, 0);
  }

  if (result.isError) {
    const textPart = result.content.find((part) => part.type === "text");
    const message = textPart?.type === "text" ? textPart.text : "socrates failed";
    return new Text(theme.fg("error", message), context.outputPad, 0);
  }

  const results = result.details?.results ?? [];
  let text = theme.fg("toolTitle", theme.bold("socrates"));
  for (const entry of results) {
    const answered = entry.selectedOptions.length > 0 || Boolean(entry.customInput);
    const marker = answered ? theme.fg("success", "✓") : theme.fg("muted", "○");
    text += `\n ${marker} ${theme.fg("accent", entry.id)} ${theme.fg("text", formatSelection(entry, "session"))}`;
  }
  return new Text(text, context.outputPad, 0);
}
