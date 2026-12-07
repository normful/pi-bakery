/**
 * pi-background-bash: registers the `bash` tool as one command per call in a clean subshell. A
 * command still running at the deadline keeps running in the background, and the call returns its
 * process-group id and log path.
 */

import { createHash } from "node:crypto";
import { chmod, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defineTool,
  type ExtensionAPI,
  type ExtensionContext,
  getShellConfig,
  highlightCode,
  SHELL_COMMAND_ENV_VAR,
  type Theme,
  type ThemeBg,
  type ThemeColor,
} from "@earendil-works/pi-coding-agent";
import {
  Box,
  type Component,
  Container,
  Spacer,
  Text,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import {
  formatPreview,
  type LogPreview,
  readLogPreview,
  readLogTail,
  stripFormatting,
} from "./preview.js";
import { killRunningCommands, runCommand, type ShellSpec } from "./run.js";

/** Milliseconds a command may take before it is left running in the background. */
export const DEFAULT_ASYNC_AFTER_MS = 120_000;
const MAX_ASYNC_AFTER_MS = 2_147_483_647;
/** How often a running command's log is read for the live view. */
const LIVE_INTERVAL_MS = 250;
/** Lines of the live log shown to the model while a command runs. */
const LIVE_LINES = 5;
/** How often the whole preview is re-read, so the running row can show its first line too. */
const PREVIEW_INTERVAL_MS = 1000;
/** Above this many lines the collapsed body keeps its first and last line, and counts the rest. */
const BOOKENDS_MAX_LINES = 3;
/** The cut mark of a line too long for the row. */
const ELLIPSIS = "…";

/** Model-facing text, kept short: it rides along on every request of the session. */
export const BASH_DESCRIPTION =
  "Run a command in a clean subshell; a slow one keeps running in the background.";
export const PROMPT_SNIPPET = "Execute bash commands (ls, grep, find, etc.)";
export const PROMPT_GUIDELINES = [
  "Use description for a short summary of what the command does.",
  "A 'still running' result keeps running: use its log and stop command, not a new call.",
];
export const ASYNC_AFTER_DESCRIPTION =
  "Wait this many ms before backgrounding; 0 backgrounds immediately. Default: 120000";

const parameters = Type.Object({
  command: Type.String({ description: "Shell command to execute" }),
  description: Type.String({ description: "Short summary of what the command does" }),
  async_after_ms: Type.Optional(
    Type.Integer({
      description: ASYNC_AFTER_DESCRIPTION,
      minimum: 0,
      maximum: MAX_ASYNC_AFTER_MS,
    }),
  ),
});

const outputSchema = Type.Union([
  Type.Object({
    status: Type.Literal("completed"),
    command: Type.String(),
    exit_code: Type.Number({
      description: "Exit code, 128 + signal number when the shell was killed",
    }),
    signal: Type.Optional(Type.String({ description: "Signal that killed the shell, if one did" })),
    head: Type.String({
      description: "First lines of the output, or the whole output when it fits",
    }),
    tail: Type.Optional(
      Type.String({ description: "Last lines of the output, when it does not fit" }),
    ),
    truncated: Type.Boolean({ description: "Whether head and tail leave output out" }),
    omitted_lines: Type.Optional(Type.Number({ description: "Lines the preview leaves out" })),
    log_path: Type.String({ description: "File holding the complete output" }),
    wall_time_seconds: Type.Number(),
    tail_command: Type.Optional(Type.String({ description: "Command that follows the log" })),
  }),
  Type.Object({
    status: Type.Literal("running"),
    command: Type.String(),
    pgid: Type.Number({
      description: "Process-group id of the command; kill it with kill -TERM -- -<pgid>",
    }),
    head: Type.String({ description: "First lines of the output so far" }),
    tail: Type.Optional(
      Type.String({ description: "Last lines of the output so far, when it does not fit" }),
    ),
    truncated: Type.Boolean({ description: "Whether head and tail leave output out" }),
    omitted_lines: Type.Optional(Type.Number({ description: "Lines the preview leaves out" })),
    total_lines: Type.Optional(
      Type.Number({ description: "Lines in the log, when it was small enough to count" }),
    ),
    log_path: Type.String({ description: "File that keeps receiving the output" }),
    wall_time_seconds: Type.Number(),
    stop_command: Type.String({ description: "Command that stops the whole process group" }),
    tail_command: Type.String({ description: "Command that follows the log" }),
  }),
]);

type BashOutput = Static<typeof outputSchema>;

/**
 * What the row shows of a call. `preview` is the output head and tail as the row draws them, `live`
 * the last lines a running command wrote, for the model's progress text.
 */
export interface BashDetails {
  status: "running" | "completed" | "aborted";
  elapsedMs: number;
  logPath: string;
  preview: string;
  live?: string;
  exitCode?: number;
  signal?: string;
  truncated?: boolean;
  /** Lines the preview leaves out, when the log was small enough to count them. */
  omittedLines?: number;
  stopCommand?: string;
}

/**
 * The paint the two halves of a tool row share. The result decides the background and the call half
 * reads it when it is drawn, because a row is laid out call first and result second.
 */
interface RowPaint {
  background?: ThemeBg;
}

/** The paint a tool row was given, with a background to wear until its result says otherwise. */
function rowPaint(state: RowPaint | undefined): RowPaint {
  const paint = state ?? {};
  paint.background ??= NEUTRAL_BACKGROUND;
  return paint;
}

/** The row's horizontal inset, as the caller configured it. */
function paddingX(context: { outputPad?: number }): number {
  return context.outputPad ?? 1;
}

/** The tint the row wears, resolved when it is drawn so the call half follows a later result. */
function rowTint(theme: Theme, paint: RowPaint): (text: string) => string {
  return (text) => theme.bg(paint.background ?? NEUTRAL_BACKGROUND, text);
}

/** A blank row of a tool row: full width, and tinted like the rest of it. */
class TintRow implements Component {
  private readonly theme: Theme;
  private readonly paint: RowPaint;

  constructor(theme: Theme, paint: RowPaint) {
    this.theme = theme;
    this.paint = paint;
  }

  render(width: number): string[] {
    return [rowTint(this.theme, this.paint)(" ".repeat(Math.max(0, width)))];
  }

  invalidate(): void {}
}

/** The call half of a tool row: one blank row, then the command, inset and tinted. */
class CallFrame implements Component {
  private readonly rows = new ClippedRows();
  private readonly frame = new Container();

  constructor(theme: Theme, paint: RowPaint, padding: number) {
    const box = new Box(padding, 0, rowTint(theme, paint));
    box.addChild(this.rows);
    this.frame.addChild(new TintRow(theme, paint));
    this.frame.addChild(box);
  }

  setText(text: string): void {
    this.rows.setText(text);
  }

  render(width: number): string[] {
    return [...this.frame.render(width)];
  }

  invalidate(): void {
    this.frame.invalidate();
  }
}

/** The result half of a tool row: its lines inset and tinted, then one blank row. */
class ResultFrame implements Component {
  private readonly body = new Container();
  private readonly frame = new Container();

  constructor(theme: Theme, paint: RowPaint, padding: number) {
    const box = new Box(padding, 0, rowTint(theme, paint));
    box.addChild(this.body);
    this.frame.addChild(box);
    this.frame.addChild(new TintRow(theme, paint));
  }

  clear(): void {
    this.body.clear();
  }

  addChild(component: Component): void {
    this.body.addChild(component);
  }

  render(width: number): string[] {
    return [...this.frame.render(width)];
  }

  invalidate(): void {
    this.frame.invalidate();
  }
}

export const bashTool = defineTool<typeof parameters, BashDetails>({
  name: "bash",
  label: "bash",
  description: BASH_DESCRIPTION,
  promptSnippet: PROMPT_SNIPPET,
  promptGuidelines: PROMPT_GUIDELINES,
  parameters,
  outputSchema,
  // The row draws its own box: the host picks one of three backgrounds from `isPartial` and
  // `isError` alone, and a call left running is neither still streaming nor an error.
  renderShell: "self",

  async execute(_toolCallId, params, signal, onUpdate, ctx) {
    const startedAt = performance.now();
    const asyncAfterMs = params.async_after_ms ?? DEFAULT_ASYNC_AFTER_MS;
    const logPath = await resolveLogPath(ctx, params.description);
    const cwd = ctx?.cwd ?? process.cwd();

    let ticker: NodeJS.Timeout | undefined;
    if (onUpdate) {
      let reading = false;
      let preview: LogPreview = { head: "", truncated: false };
      let previewAt = Number.NEGATIVE_INFINITY;
      ticker = setInterval(async () => {
        if (reading) return;
        reading = true;
        try {
          const live = await readLogTail(logPath, LIVE_LINES);
          const elapsedMs = performance.now() - startedAt;
          // The whole preview is re-read once a second: the row shows its first line beside the last
          // one, and reading the log in full four times a second would not be worth it.
          const now = performance.now();
          if (now - previewAt >= PREVIEW_INTERVAL_MS) {
            preview = await readLogPreview(logPath);
            previewAt = now;
          }
          onUpdate({
            content: [
              {
                type: "text",
                text: live
                  ? `running for ${duration(elapsedMs)}\n\n${stripFormatting(live)}`
                  : `running for ${duration(elapsedMs)}`,
              },
            ],
            details: { status: "running", elapsedMs, logPath, preview: rowPreview(preview), live },
          });
        } catch {
          // The log is created by the spawn and may be read while it is written.
        } finally {
          reading = false;
        }
      }, LIVE_INTERVAL_MS);
      ticker.unref?.();
    }

    try {
      const outcome = await runCommand({
        command: params.command,
        cwd,
        env: buildEnv(ctx),
        logPath,
        asyncAfterMs,
        shell: resolveShell(),
        signal,
      });
      const elapsedMs = performance.now() - startedAt;

      if (outcome.status === "aborted")
        return abortedResult(await readLogPreview(logPath), logPath, elapsedMs);

      const preview = await readLogPreview(logPath);
      if (outcome.status === "running") {
        return runningResult(params.command, outcome.pgid, preview, logPath, elapsedMs);
      }
      return completedResult(
        params.command,
        outcome.exitCode,
        outcome.signal,
        preview,
        logPath,
        elapsedMs,
      );
    } finally {
      if (ticker) clearInterval(ticker);
    }
  },

  renderCall(args, theme, context) {
    const paint = rowPaint(context.state as RowPaint | undefined);
    const frame =
      (context.lastComponent as CallFrame | undefined) ??
      new CallFrame(theme, paint, paddingX(context));
    const description = oneLine(args?.description) || "(no description)";
    const command = args?.command ?? "";
    const commandLines = command.split("\n").filter((line) => line.trim().length > 0);
    const badge = commandLines.length > 1 ? ` \u00b7 ${commandLines.length} lines` : "";
    // Collapsed, the whole command is one row; expanded, it keeps the lines it was written with.
    const written = context.expanded ? commandLines : [oneCommand(command)];
    // highlight.js colors a keyword, a string, a variable, so the row reads as the shell it ran.
    const rows = written.every((line) => line.length === 0)
      ? ["..."]
      : highlightCode(written.join("\n"), "bash");
    frame.setText(
      [theme.fg("toolTitle", theme.bold(`bash \u00b7 ${description}${badge}`)), ...rows].join("\n"),
    );
    return frame;
  },

  renderResult(result, options, theme, context) {
    const paint = rowPaint(context.state as RowPaint | undefined);
    const frame =
      (context.lastComponent as ResultFrame | undefined) ??
      new ResultFrame(theme, paint, paddingX(context));
    frame.clear();

    const details = result.details;
    if (!details) {
      // Without a result the row has no state to show: whatever text arrived is all there is.
      paint.background = context.isError ? "toolErrorBg" : "toolSuccessBg";
      const text = getText(result);
      frame.addChild(new Text(theme.fg("error", text || "bash failed"), 0, 0));
      return frame;
    }

    const status = rowStatus(details);
    paint.background = status.background;
    frame.addChild(new Text(statusLine(details, status, theme), 0, 0));

    const lines = rowLines(details.preview);
    if (lines.length > 0) {
      if (options.expanded) {
        frame.addChild(new Spacer(1));
        frame.addChild(new Text(paintOutput(theme, lines.join("\n"), status.background), 0, 0));
      } else {
        frame.addChild(
          new OutputRows(collapsedRows(details, lines, theme), theme, status.background),
        );
      }
    }

    // The log path is long and wraps, so it stays behind the expanded row; the stop command is
    // short and is the only way to end a command that is still running.
    const footer: string[] = [];
    if (options.expanded) footer.push(`log: ${details.logPath}`);
    if (details.status === "running" && details.stopCommand)
      footer.push(`stop: ${details.stopCommand}`);
    if (footer.length > 0)
      frame.addChild(
        new Text(`${options.expanded ? "\n" : ""}${theme.fg("muted", footer.join("\n"))}`, 0, 0),
      );
    return frame;
  },
});

export default function bashExtension(pi: ExtensionAPI): void {
  pi.registerTool(bashTool);
  pi.on("session_shutdown", () => {
    killRunningCommands();
  });
}

function completedResult(
  command: string,
  exitCode: number,
  signal: string | undefined,
  preview: Awaited<ReturnType<typeof readLogPreview>>,
  logPath: string,
  elapsedMs: number,
) {
  const wallTimeSeconds = Math.round(elapsedMs / 100) / 10;
  const tailCommand = `tail -f ${quotePath(logPath)}`;
  const structuredContent: BashOutput = {
    status: "completed",
    command,
    exit_code: exitCode,
    ...(signal === undefined ? {} : { signal }),
    head: stripFormatting(preview.head),
    ...(preview.tail === undefined ? {} : { tail: stripFormatting(preview.tail) }),
    truncated: preview.truncated,
    ...(preview.omittedLines === undefined ? {} : { omitted_lines: preview.omittedLines }),
    log_path: logPath,
    wall_time_seconds: wallTimeSeconds,
    ...(preview.truncated ? { tail_command: tailCommand } : {}),
  };
  // A clean exit opens straight into the output: `exit_code` already carries the code, and only a
  // failure earns a line of its own.
  const head =
    exitCode === 0 && signal === undefined
      ? []
      : [
          `exit ${exitCode} in ${duration(elapsedMs)}${signal === undefined ? "" : ` (${signal})`}`,
          "",
        ];
  const status = [
    ...head,
    modelPreview(preview),
    ...(preview.truncated ? ["", `log: ${logPath}`] : []),
  ].join("\n");
  const details: BashDetails = {
    status: "completed",
    elapsedMs,
    logPath,
    preview: rowPreview(preview),
    exitCode,
    ...(signal === undefined ? {} : { signal }),
    truncated: preview.truncated,
    ...(preview.omittedLines === undefined ? {} : { omittedLines: preview.omittedLines }),
  };
  const content = [{ type: "text" as const, text: status }];
  return exitCode === 0
    ? { content, details, structuredContent }
    : { content, details, structuredContent, isError: true };
}

function runningResult(
  command: string,
  pgid: number,
  preview: Awaited<ReturnType<typeof readLogPreview>>,
  logPath: string,
  elapsedMs: number,
) {
  const wallTimeSeconds = Math.round(elapsedMs / 100) / 10;
  const stopCommand = stopCommandFor(pgid);
  const tailCommand = `tail -f ${quotePath(logPath)}`;
  const structuredContent: BashOutput = {
    status: "running",
    command,
    pgid,
    head: stripFormatting(preview.head),
    ...(preview.tail === undefined ? {} : { tail: stripFormatting(preview.tail) }),
    truncated: preview.truncated,
    ...(preview.omittedLines === undefined ? {} : { omitted_lines: preview.omittedLines }),
    ...(preview.totalLines === undefined ? {} : { total_lines: preview.totalLines }),
    log_path: logPath,
    wall_time_seconds: wallTimeSeconds,
    stop_command: stopCommand,
    tail_command: tailCommand,
  };
  const text = [
    `still running after ${duration(elapsedMs)} (pgid ${pgid})`,
    "",
    modelPreview(preview),
    "",
    `log: ${logPath}`,
    `stop: ${stopCommand}`,
  ].join("\n");
  const details: BashDetails = {
    status: "running",
    elapsedMs,
    logPath,
    preview: rowPreview(preview),
    truncated: preview.truncated,
    ...(preview.omittedLines === undefined ? {} : { omittedLines: preview.omittedLines }),
    stopCommand,
  };
  return { content: [{ type: "text" as const, text }], details, structuredContent };
}

/** A command the caller aborted: an error result that still carries the row its output earns. */
function abortedResult(
  preview: Awaited<ReturnType<typeof readLogPreview>>,
  logPath: string,
  elapsedMs: number,
) {
  const text = `Command aborted after ${duration(elapsedMs)}\n\n${modelPreview(preview)}`;
  const details: BashDetails = {
    status: "aborted",
    elapsedMs,
    logPath,
    preview: rowPreview(preview),
    truncated: preview.truncated,
    ...(preview.omittedLines === undefined ? {} : { omittedLines: preview.omittedLines }),
  };
  return { content: [{ type: "text" as const, text }], details, isError: true };
}

/** The background a row wears when neither a clean exit nor a failure is what it has to say. */
const NEUTRAL_BACKGROUND: ThemeBg = "toolPendingBg";

/** What a row says about a call: the state words, that word's color, and the background it wears. */
interface RowStatus {
  /** The state words, absent when the duration alone carries the row: a clean exit needs none. */
  text?: string;
  /** The words' color, when there are any. */
  color?: ThemeColor;
  background: ThemeBg;
}

/**
 * What a row says about a call, and the background that says it. A clean exit says nothing but the
 * duration, because the row's own background already carries the success. Every other state names
 * itself, and the background follows, so no row can show words and background from two rules.
 */
function rowStatus(details: BashDetails): RowStatus {
  if (details.status === "running")
    return { text: "still running", color: "accent", background: NEUTRAL_BACKGROUND };
  if (details.status === "aborted")
    return { text: "aborted", color: "error", background: "toolErrorBg" };
  if (details.exitCode === 0 && details.signal === undefined)
    return { background: "toolSuccessBg" };
  const signal = details.signal === undefined ? "" : ` (${details.signal})`;
  const text = `exit code ${details.exitCode ?? "?"}${signal}`;
  // A row restored from an older session carries no exit code, and an unknown code is not a failure.
  if (details.exitCode === undefined)
    return { text, color: "muted", background: NEUTRAL_BACKGROUND };
  return { text, color: "error", background: "toolErrorBg" };
}

/** The row's first line: how long the call took, then what happened when something did. */
function statusLine(details: BashDetails, status: RowStatus, theme: Theme): string {
  const elapsed = theme.fg("muted", duration(details.elapsedMs));
  if (status.text === undefined) return elapsed;
  return `${elapsed} ${theme.fg("muted", "·")} ${theme.fg(status.color ?? "muted", status.text)}`;
}

/**
 * The output as a collapsed row shows it: everything when it is short, and otherwise the first and
 * last line with an elision row that counts what sits between them.
 */
function collapsedRows(details: BashDetails, lines: string[], theme: Theme): OutputRow[] {
  const shown = lines.map((text) => ({ text, paint: true }));
  if (lines.length <= BOOKENDS_MAX_LINES) return shown;
  return [
    shown[0],
    {
      text: theme.fg("muted", `\u22ee ${hiddenLines(details, lines.length)} between`),
      paint: false,
    },
    shown[shown.length - 1],
  ];
}

/**
 * The lines a collapsed row leaves out, as text: the preview lines between the two shown ones, minus
 * the row that stands for the omitted ones, plus the lines the preview itself leaves out. A trailing
 * `+` marks a log too large to count exactly.
 */
function hiddenLines(details: BashDetails, shown: number): string {
  const marker = details.truncated ? 1 : 0;
  const omitted = details.truncated ? (details.omittedLines ?? 0) : 0;
  const hidden = Math.max(0, shown - 2 - marker) + omitted;
  const unknown = details.truncated && details.omittedLines === undefined;
  return `${hidden}${unknown ? "+" : ""} line${hidden === 1 && !unknown ? "" : "s"}`;
}

/** One row of a collapsed body: its text, and whether it wears the output color or a marker's own. */
interface OutputRow {
  text: string;
  paint: boolean;
}

/**
 * The collapsed body: each row is cut to the width first and painted after, because clipping a
 * painted line would cut the row's background at the cut mark.
 */
class OutputRows implements Component {
  private rows: OutputRow[];
  private theme: Theme;
  private background: ThemeBg;

  constructor(rows: OutputRow[], theme: Theme, background: ThemeBg) {
    this.rows = rows;
    this.theme = theme;
    this.background = background;
  }

  render(width: number): string[] {
    return this.rows.map((row) => {
      const clipped = truncateToWidth(row.text, width, ELLIPSIS);
      return row.paint ? paintOutput(this.theme, clipped, this.background) : clipped;
    });
  }

  invalidate(): void {}
}

/**
 * Rows clipped to the width they are drawn at: a renderer is not told the row width, so a line too
 * long for the row has to be cut at render time to keep the row one line tall.
 */
class ClippedRows implements Component {
  private lines: string[] = [];

  constructor(text = "") {
    this.setText(text);
  }

  setText(text: string): void {
    this.lines = text.split("\n");
  }

  render(width: number): string[] {
    return this.lines.map((line) => truncateToWidth(line, width, ELLIPSIS));
  }

  invalidate(): void {}
}

/** SGR reset, as a command that turns color off writes it. */
const RESET = "\x1b[0m";

/** A color or style sequence, as the output writes one. */
const SGR = /\x1b\[[0-9;:]*m/g;

/**
 * The output as the row shows it: one entry per line that has any text, with the part of each line a
 * carriage return left on screen. A terminal rewrites a line in place, so only the last state of it
 * is what the row can show.
 */
function rowLines(text: string): string[] {
  return text
    .split("\n")
    .map(lastSegment)
    .filter((line) => stripFormatting(line).length > 0);
}

/** The last state of one line, after the carriage returns that rewrote it in place. */
function lastSegment(line: string): string {
  if (!line.includes("\r")) return line;
  const segments = line.split("\r");
  for (let index = segments.length - 1; index >= 0; index--) {
    const segment = segments[index];
    if (segment.length > 0) return segment;
  }
  return "";
}

/** The escape that opens a background token, or nothing for a theme that does not name it. */
function backgroundAnsi(theme: Theme, background: ThemeBg): string {
  try {
    return theme.getBgAnsi(background);
  } catch {
    // A theme without this token leaves the row drawn on whatever the shell already chose.
    return "";
  }
}

/** The colors the row holds around the output, and the sequence that opens them after a reset. */
interface RowColors {
  repaint: string;
  background: string;
  foreground: string;
}

/** What one color or style sequence asks of the terminal. */
interface SgrState {
  /** Whether it returns everything to the terminal default. */
  reset: boolean;
  /** Whether it drops the foreground to the terminal default. */
  noForeground: boolean;
  /** Whether it drops the background to the terminal default. */
  noBackground: boolean;
  /** The parameters it asks for after its last reset, which the row's colors must not drop. */
  kept: string[];
}

/**
 * What a sequence asks of the terminal, read parameter by parameter. An extended color is read for
 * its own parameters, so the `39` of an indexed color is a color number and not the code that drops
 * the foreground.
 */
function readSgr(sequence: string): SgrState {
  const params = sequence.slice(2, -1).split(";");
  const state: SgrState = { reset: false, noForeground: false, noBackground: false, kept: [] };
  for (let index = 0; index < params.length; index++) {
    const param = params[index];
    const code = Number.parseInt(param.split(":")[0], 10);
    if (code === 38 || code === 48) {
      // An extended color carries its own parameters: `38;5;n`, `38;2;r;g;b`, or the colon form.
      const width = param.includes(":") ? 1 : params[index + 1] === "2" ? 5 : 3;
      if (state.reset) state.kept.push(...params.slice(index, index + width));
      index += width - 1;
      continue;
    }
    if (Number.isNaN(code) || code === 0) {
      state.reset = true;
      state.kept = [];
      continue;
    }
    if (code === 39) {
      state.noForeground = true;
      continue;
    }
    if (code === 49) {
      state.noBackground = true;
      continue;
    }
    if (state.reset) state.kept.push(param);
  }
  return state;
}

/**
 * The row's colors after a sequence the output wrote: a full reset is replaced by them, a code that
 * drops the foreground or the background is followed by the one it dropped, and the output's own
 * colors are left where it set them.
 */
function restoreRow(sequence: string, colors: RowColors): string {
  const { reset, noForeground, noBackground, kept } = readSgr(sequence);
  if (!reset) {
    const background = noBackground ? colors.background : "";
    const foreground = noForeground ? colors.foreground : "";
    return `${sequence}${background}${foreground}`;
  }
  return kept.length > 0 ? `${colors.repaint}\x1b[${kept.join(";")}m` : colors.repaint;
}

/**
 * The row's colors, held around output that carries colors of its own: every line opens them, and
 * every code the output writes that drops the foreground or the background to the terminal default
 * is followed by them again. A full reset is replaced rather than followed, and what the output
 * asked of the terminal after that reset is spelled again, so `\x1b[0;1m` keeps its bold. The
 * background is part of that: a reset clears it as well, and a line that ended on one would leave
 * the row's own padding untinted.
 */
function paintOutput(theme: Theme, text: string, background: ThemeBg): string {
  const ansi = backgroundAnsi(theme, background);
  const foreground = theme.getFgAnsi("toolOutput");
  const open = `${ansi}${foreground}`;
  if (open.length === 0) return text;
  const colors: RowColors = { repaint: `${RESET}${open}`, background: ansi, foreground };
  const close = `${RESET}${ansi}`;
  const paint = (line: string) => {
    const body = line.replace(SGR, (sequence) => restoreRow(sequence, colors));
    return `${open}${body}${close}`;
  };
  return text.split("\n").map(paint).join("\n");
}

/** The preview as the row reads it: empty when the command printed nothing, so no body is drawn. */
function rowPreview(preview: LogPreview): string {
  return preview.truncated || preview.head.length > 0 ? formatPreview(preview) : "";
}

/** The log as the model reads it: head, the marker for what was left out, then the tail, unformatted. */
function modelPreview(preview: LogPreview): string {
  return stripFormatting(formatPreview(preview));
}

/** The command that stops a whole process group, as the shell of this platform spells it. */
function stopCommandFor(pgid: number): string {
  return process.platform === "win32" ? `taskkill /F /T /PID ${pgid}` : `kill -TERM -- -${pgid}`;
}

function quotePath(path: string): string {
  return `'${path.replaceAll("'", "'\\''")}'`;
}

/**
 * How long a call took: tenths of a second under a minute, then whole seconds, then minutes, so a
 * duration grows by a character at a time instead of running to a long count of seconds.
 */
function duration(elapsedMs: number): string {
  const total = Math.max(0, Math.floor(elapsedMs / 1000));
  if (elapsedMs < 60_000) return `${(Math.max(0, elapsedMs) / 1000).toFixed(1)}s`;
  if (total < 3_600) return `${Math.floor(total / 60)}m ${total % 60}s`;
  return `${Math.floor(total / 3_600)}h ${Math.floor((total % 3_600) / 60)}m`;
}

function oneLine(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/** A line whose end already continues the command, so the next line needs no separator. */
const CONTINUES = /(\\|\||&&|\|\||;)$/;

/**
 * The command on one row, for the collapsed call. Lines that end in nothing keep a `;` between
 * them, so the row still reads as a command a shell would run: a loop written over four lines
 * shows `for i in 1 2 3; do; echo "tick $i"; sleep 300; done` rather than the same words with the
 * separators dropped.
 */
function oneCommand(command: string): string {
  const lines = command
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines
    .reduce(
      (joined, line, index) =>
        index === 0 || CONTINUES.test(lines[index - 1] ?? "")
          ? `${joined} ${line}`
          : `${joined}; ${line}`,
      "",
    )
    .trim();
}

function getText(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content
    .flatMap((item) => (item.type === "text" && item.text ? [item.text] : []))
    .join("\n");
}

/** Resolves the shell once per process; the same configuration pi's own bash tool uses. */
let shellSpec: ShellSpec | undefined;
function resolveShell(): ShellSpec {
  if (shellSpec === undefined) {
    const config = getShellConfig();
    shellSpec = {
      shell: config.shell,
      args: [...config.args],
      commandTransport: config.commandTransport,
      commandEnvVar: SHELL_COMMAND_ENV_VAR,
    };
  }
  return shellSpec;
}

/** The process environment, with pi's session details exposed the same way the built-in bash tool does. */
export function buildEnv(ctx: ExtensionContext | undefined): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.PI_SESSION_ID;
  delete env.PI_SESSION_FILE;
  delete env.PI_PROVIDER;
  delete env.PI_MODEL;
  delete env.PI_REASONING_LEVEL;
  if (!ctx) return env;
  env.PI_SESSION_ID = ctx.sessionManager.getSessionId();
  const sessionFile = ctx.sessionManager.getSessionFile();
  if (sessionFile) env.PI_SESSION_FILE = sessionFile;
  if (ctx.model) {
    env.PI_PROVIDER = ctx.model.provider;
    env.PI_MODEL = ctx.model.id;
  }
  if (ctx.thinkingLevel) env.PI_REASONING_LEVEL = ctx.thinkingLevel;
  return env;
}

const logCounters = new Map<string, number>();

/** Hex characters of the session hash in the log directory name. */
const SESSION_TOKEN_LENGTH = 8;

/**
 * Where the logs live: `$PI_BASH_LOG_DIR`, else the shortest temporary directory the platform has.
 * `/tmp` is 44 characters shorter than macOS's per-user `$TMPDIR`, and every result that points at a
 * log carries this path to the model. Windows has no `/tmp`, and its own temp directory is short.
 */
export function logRoot(): string {
  return (
    process.env.PI_BASH_LOG_DIR || (process.platform === "win32" ? join(tmpdir(), "pb") : "/tmp/pb")
  );
}

/** `$PI_BASH_LOG_DIR/<session>/<n>-<description>.log`, created so the command can write to it. */
export async function resolveLogPath(
  ctx: ExtensionContext | undefined,
  description: string,
): Promise<string> {
  const sessionId = ctx?.sessionManager.getSessionId() ?? `pid-${process.pid}`;
  const directory = join(logRoot(), sessionToken(sessionId));
  // The default root is world-writable where `$TMPDIR` is private to the user, so the directory has
  // to keep this command's output to this user itself. A `mode` alone would be masked by the umask.
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const index = (logCounters.get(sessionId) ?? 0) + 1;
  logCounters.set(sessionId, index);
  return join(directory, `${index}-${slug(description)}.log`);
}

/**
 * Eight hex characters that name one session's directory. A hash rather than a slice of the id: a
 * UUIDv7 opens with its timestamp, so two sessions of the same day share a prefix.
 */
function sessionToken(sessionId: string): string {
  return createHash("sha256").update(sessionId).digest("hex").slice(0, SESSION_TOKEN_LENGTH);
}

function slug(description: string): string {
  return (
    oneLine(description)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "cmd"
  );
}
