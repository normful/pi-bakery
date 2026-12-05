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
} from "@earendil-works/pi-coding-agent";
import { Container, Spacer, Text } from "@earendil-works/pi-tui";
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
/** Lines of the preview shown while the result is collapsed, and of the live log while it runs. */
const COLLAPSED_LINES = 5;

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

/** What the row shows of a call. `preview` is the model-facing text, `live` the last lines of a running command. */
export interface BashDetails {
  status: "running" | "completed";
  elapsedMs: number;
  logPath: string;
  preview: string;
  live?: string;
  exitCode?: number;
  pgid?: number;
  truncated?: boolean;
  stopCommand?: string;
}

interface BashRenderState {
  timer?: NodeJS.Timeout;
}

export const bashTool = defineTool<typeof parameters, BashDetails, BashRenderState>({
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
      ticker = setInterval(async () => {
        if (reading) return;
        reading = true;
        try {
          const live = await readLogTail(logPath, COLLAPSED_LINES);
          const elapsedMs = performance.now() - startedAt;
          onUpdate({
            content: [
              {
                type: "text",
                text: live
                  ? `running for ${seconds(elapsedMs)}\n\n${stripFormatting(live)}`
                  : `running for ${seconds(elapsedMs)}`,
              },
            ],
            details: { status: "running", elapsedMs, logPath, preview: live, live },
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

      if (outcome.status === "aborted") {
        const preview = await readLogPreview(logPath);
        throw new Error(`Command aborted after ${seconds(elapsedMs)}\n\n${modelPreview(preview)}`);
      }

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
    if (context.state.timer === undefined) {
      // One tick a second keeps the elapsed time of a running command moving between updates.
      context.state.timer = setInterval(() => context.invalidate(), 1000);
      context.state.timer.unref?.();
    }
    const component = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
    const description = oneLine(args?.description) || "(no description)";
    const command = oneLine(args?.command) || "...";
    component.setText(
      `${theme.fg("toolTitle", theme.bold(`bash · ${description}`))}\n${theme.fg("muted", `$ ${command}`)}`,
    );
    return component;
  },

  renderResult(result, options, theme, context) {
    const container = (context.lastComponent as Container | undefined) ?? new Container();
    container.clear();
    if (!options.isPartial && context.state.timer) {
      clearInterval(context.state.timer);
      context.state.timer = undefined;
    }

    const details = result.details;
    if (!details) {
      const text = getText(result);
      container.addChild(new Text(theme.fg("error", text || "bash failed"), 0, 0));
      return container;
    }

    container.addChild(new Text(statusLine(details, theme), 0, 0));

    const lines = rowLines(details.live ?? details.preview);
    const visible = options.expanded ? lines : lines.slice(-COLLAPSED_LINES);
    if (lines.length > 0 && !options.expanded && visible.length < lines.length) {
      visible.unshift(
        theme.fg(
          "muted",
          `... ${lines.length - visible.length} earlier lines, ${context.keyHint("app.tools.expand", "to expand")}`,
        ),
      );
    }
    if (visible.length > 0) {
      container.addChild(new Spacer(1));
      container.addChild(new Text(paintOutput(theme, visible.join("\n")), 0, 0));
    }

    // The log path is long and wraps; the model already has it in the result text. Show it only
    // when the row is expanded, and keep the short stop command visible.
    const footer: string[] = [];
    if (options.expanded && (details.truncated || details.status === "running"))
      footer.push(`log: ${details.logPath}`);
    if (details.status === "running" && details.stopCommand)
      footer.push(`stop: ${details.stopCommand}`);
    if (footer.length > 0)
      container.addChild(new Text(`\n${theme.fg("muted", footer.join("\n"))}`, 0, 0));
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
    preview: formatPreview(preview),
    exitCode,
    truncated: preview.truncated,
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
    preview: formatPreview(preview),
    pgid,
    truncated: preview.truncated,
    stopCommand,
  };
  return { content: [{ type: "text" as const, text }], details, structuredContent };
}

function statusLine(details: BashDetails, theme: Theme): string {
  const elapsed = theme.fg("muted", `· ${seconds(details.elapsedMs)}`);
  if (details.status === "running") {
    const pgid = details.pgid === undefined ? "" : ` · pgid ${details.pgid}`;
    return `${theme.fg("warning", "still running")} ${elapsed}${theme.fg("muted", pgid)}`;
  }
  if (details.exitCode === 0) return `${theme.fg("success", "exit 0")} ${elapsed}`;
  return `${theme.fg("error", `exit ${details.exitCode ?? "?"}`)} ${elapsed}`;
}

/** SGR reset, as a command that turns color off writes it. */
const RESET = "\x1b[0m";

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

/**
 * The row's color, held around output that carries colors of its own: every line starts colored, and
 * every reset the output writes is followed by that color again, so the output cannot leave the rest
 * of the row uncolored.
 */
function paintOutput(theme: Theme, text: string): string {
  const open = theme.getFgAnsi("toolOutput");
  if (!open) return text;
  const repaint = `${RESET}${open}`;
  return text
    .split("\n")
    .map((line) => `${repaint}${line.replace(/\x1b\[0?m/g, repaint)}${RESET}`)
    .join("\n");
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
