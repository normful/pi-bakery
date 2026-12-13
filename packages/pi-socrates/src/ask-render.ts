/**
 * Transcript rendering for the socrates tool row.
 */
import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { Box, Text, type Component } from "@earendil-works/pi-tui";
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
  isPartial: boolean;
  /** False while the host is still streaming the call's arguments. */
  argsComplete?: boolean;
  isError: boolean;
}

/** The tool row owns its background in self-shell mode. */
function shell(text: string, theme: Theme, context: AskRenderContext): Component {
  const tone = context.isPartial
    ? "toolPendingBg"
    : context.isError
      ? "toolErrorBg"
      : "toolSuccessBg";
  const box = new Box(context.outputPad, 0, (line: string) => theme.bg(tone, line));
  box.addChild(new Text(text, 0, 0));
  return box;
}

export function renderAskCall(
  args: AskRenderCallArgs,
  theme: Theme,
  context: AskRenderContext,
): Component {
  const count = args.questions?.length ?? 0;
  const firstQuestion = args.questions?.[0]?.question ?? "";
  // The host renders this row while the call's arguments are still streaming, so
  // `questions` is partial: a count or a title here would assert what is not yet
  // known. Undefined means the host did not say, and the settled row is right.
  const forming = context.argsComplete === false;
  let text = theme.fg("toolTitle", theme.bold("socrates"));
  text += theme.fg(
    "muted",
    forming ? " question forming..." : ` ${count} ${count === 1 ? "question" : "questions"}`,
  );
  if (firstQuestion && !forming) {
    text += `\n${theme.fg("dim", toBlockedStatusText(firstQuestion, 96))}`;
  }
  return shell(text, theme, context);
}

export function renderAskResult(
  result: AgentToolResult<AskDetails>,
  options: ToolRenderResultOptions,
  theme: Theme,
  context: AskRenderContext,
): Component {
  if (options.isPartial) {
    return shell(theme.fg("warning", "waiting for answers…"), theme, context);
  }

  // The host hands `renderResult` only `content` and `details`, so the error flag
  // has to come from the render context; `result.isError` is undefined here.
  if (context.isError) {
    const textPart = result.content.find((part) => part.type === "text");
    const message = textPart?.type === "text" ? textPart.text : "socrates failed";
    return shell(theme.fg("error", message), theme, context);
  }

  const results = result.details?.results ?? [];
  const lines = results.map((entry) => {
    const answered = entry.selectedOptions.length > 0 || Boolean(entry.customInput);
    const marker = entry.skipped
      ? theme.fg("muted", "⊘")
      : answered
        ? theme.fg("success", "✓")
        : theme.fg("muted", "○");
    return ` ${marker} ${theme.fg("accent", entry.id)} ${theme.fg("text", formatSelection(entry, "session"))}`;
  });
  return shell(lines.join("\n"), theme, context);
}
