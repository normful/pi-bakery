/**
 * pi-background-bash: registers the `bash` tool as one command per call in a clean subshell. A
 * command still running at the deadline keeps running in the background, and the call returns its
 * process-group id and log path.
 */

import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defineTool,
  type ExtensionAPI,
  type ExtensionContext,
  getShellConfig,
  SHELL_COMMAND_ENV_VAR,
  type Theme,
  type ThemeBg,
} from "@earendil-works/pi-coding-agent";
import { type Component, Container, Spacer, Text, truncateToWidth } from "@earendil-works/pi-tui";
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
  "A 'still running' result keeps running: use its tail and stop commands, not a new call.",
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

export const bashTool = defineTool<typeof parameters, BashDetails>({
  name: "bash",
  label: "bash",
  description: BASH_DESCRIPTION,
  promptSnippet: PROMPT_SNIPPET,
  promptGuidelines: PROMPT_GUIDELINES,
  parameters,
  outputSchema,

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
                  ? `running for ${seconds(elapsedMs)}\n\n${stripFormatting(live)}`
                  : `running for ${seconds(elapsedMs)}`,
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
    const description = oneLine(args?.description) || "(no description)";
    const command = args?.command ?? "";
    const commandLines = command.split("\n").filter((line) => line.trim().length > 0);
    const badge = commandLines.length > 1 ? ` \u00b7 ${commandLines.length} lines` : "";
    // Collapsed, the whole command is one row; expanded, it keeps the lines it was written with.
    const written = context.expanded ? commandLines : [oneLine(command)];
    const rows = written.every((line) => line.length === 0) ? ["..."] : written;
    const component = (context.lastComponent as ClippedRows | undefined) ?? new ClippedRows();
    component.setText(
      [
        theme.fg("toolTitle", theme.bold(`bash \u00b7 ${description}${badge}`)),
        ...rows.map((line, index) => theme.fg("muted", index === 0 ? `$ ${line}` : line)),
      ].join("\n"),
    );
    return component;
  },

  renderResult(result, options, theme, context) {
    const container = (context.lastComponent as Container | undefined) ?? new Container();
    container.clear();

    const details = result.details;
    if (!details) {
      const text = getText(result);
      container.addChild(new Text(theme.fg("error", text || "bash failed"), 0, 0));
      return container;
    }

    container.addChild(new Text(statusLine(details, theme), 0, 0));

    const background = rowBackground(options, context.isError);
    const lines = rowLines(details.preview);
    if (lines.length > 0) {
      if (options.expanded) {
        container.addChild(new Spacer(1));
        container.addChild(new Text(paintOutput(theme, lines.join("\n"), background), 0, 0));
      } else {
        container.addChild(new OutputRows(collapsedRows(details, lines, theme), theme, background));
      }
    }

    // The log path is long and wraps, so it stays behind the expanded row; the stop command is
    // short and is the only way to end a command that is still running.
    const footer: string[] = [];
    if (options.expanded) footer.push(`log: ${details.logPath}`);
    if (details.status === "running" && details.stopCommand)
      footer.push(`stop: ${details.stopCommand}`);
    if (footer.length > 0)
      container.addChild(
        new Text(`${options.expanded ? "\n" : ""}${theme.fg("muted", footer.join("\n"))}`, 0, 0),
      );
    return container;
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
  const status = [
    `exit ${exitCode} in ${seconds(elapsedMs)}${signal === undefined ? "" : ` (${signal})`}`,
    "",
    modelPreview(preview),
    ...(preview.truncated ? ["", `log: ${logPath}`, `tail: ${tailCommand}`] : []),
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
    `still running after ${seconds(elapsedMs)} (pgid ${pgid})`,
    "",
    modelPreview(preview),
    "",
    `log: ${logPath}`,
    `stop: ${stopCommand}`,
    `tail: ${tailCommand}`,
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
  const text = `Command aborted after ${seconds(elapsedMs)}\n\n${modelPreview(preview)}`;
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

function statusLine(details: BashDetails, theme: Theme): string {
  const elapsed = theme.fg("muted", `· ${seconds(details.elapsedMs)}`);
  if (details.status === "aborted") return `${theme.fg("warning", "aborted")} ${elapsed}`;
  if (details.status === "running") return `${theme.fg("warning", "still running")} ${elapsed}`;
  const signal = details.signal === undefined ? "" : ` (${details.signal})`;
  const code = theme.fg(
    details.exitCode === 0 && details.signal === undefined ? "success" : "error",
    `exit code ${details.exitCode ?? "?"}${signal}`,
  );
  return `${code} ${elapsed}`;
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

/** The background the host draws behind a tool row, by the state the row is in. */
function rowBackground(options: { isPartial: boolean }, isError: boolean): ThemeBg {
  if (options.isPartial) return "toolPendingBg";
  return isError ? "toolErrorBg" : "toolSuccessBg";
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

function seconds(elapsedMs: number): string {
  return `${(elapsedMs / 1000).toFixed(1)}s`;
}

function oneLine(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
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

/** `$TMPDIR/pi-bash/<session>/<n>-<description>.log`, created so the command can write to it. */
export async function resolveLogPath(
  ctx: ExtensionContext | undefined,
  description: string,
): Promise<string> {
  const sessionId = ctx?.sessionManager.getSessionId() ?? `pid-${process.pid}`;
  const directory = join(tmpdir(), "pi-bash", segment(sessionId));
  await mkdir(directory, { recursive: true });
  const index = (logCounters.get(sessionId) ?? 0) + 1;
  logCounters.set(sessionId, index);
  return join(directory, `${index}-${slug(description)}.log`);
}

function segment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "-") || "session";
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
