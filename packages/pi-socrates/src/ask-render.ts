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
  /** The component this slot returned last render; reused rather than rebuilt. */
  lastComponent?: Component;
  isError: boolean;
}

/** The self-shell row: one `Box` carrying one `Text`, kept across renders. */
interface AskRow extends Box {
  label?: Text;
  pad?: number;
}

/**
 * The tool row owns its background in self-shell mode.
 *
 * Reuses the component the host hands back rather than allocating a `Box` and a
 * `Text` on every frame: the slot's `lastComponent` is stable across renders, and
 * `setBgFn` re-samples its output instead of zapping the row's line cache.
 */
function shell(text: string, theme: Theme, context: AskRenderContext): Component {
  const tone = context.isPartial
    ? "toolPendingBg"
    : context.isError
      ? "toolErrorBg"
      : "toolSuccessBg";
  const row: AskRow =
    (context.lastComponent as AskRow | undefined) ?? new Box(context.outputPad, 0);
  if (row.pad !== context.outputPad) {
    row.setPaddingX(context.outputPad);
    row.pad = context.outputPad;
  }
  row.setBgFn((line: string) => theme.bg(tone, line));
  if (row.label) {
    row.label.setText(text);
  } else {
    row.label = new Text(text, 0, 0);
    row.addChild(row.label);
  }
  return row;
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
