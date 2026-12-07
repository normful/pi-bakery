/**
 * Tests for the extension around the runner: the model-facing text, the session environment, the
 * log paths, and what a call and its row report.
 */

import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionToolContext,
  Theme,
} from "@earendil-works/pi-coding-agent";
import { type Component, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import extension, {
  ASYNC_AFTER_DESCRIPTION,
  BASH_DESCRIPTION,
  bashTool,
  type BashDetails,
  buildEnv,
  DEFAULT_ASYNC_AFTER_MS,
  logRoot,
  PROMPT_GUIDELINES,
  PROMPT_SNIPPET,
  resolveLogPath,
} from "../src/index.js";
import { killProcessGroup } from "../src/run.js";

/**
 * `highlightCode` colors against the process-wide Pi theme, which a test has not initialized, so the
 * mock splits the command into its lines and records what the renderer asked it to color.
 */
const highlightCalls = vi.hoisted(() => [] as Array<{ code: string; lang?: string }>);
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    highlightCode: (code: string, lang?: string) => {
      highlightCalls.push({ code, lang });
      return code.split("\n");
    },
  };
});

/** SGR reset, as a command that turns color off writes it. */
const RESET = "\x1b[0m";
/** The tool-output color a painting theme opens. */
const TOOL_OPEN = "\x1b[36m";
/** The row background a painting theme opens. */
const TOOL_BG = "\x1b[48;5;236m";

/** Fake theme whose `fg` and `bold` are identity and that opens no color, so text stays assertable. */
const theme = {
  fg: (_color: string, text: string) => text,
  getFgAnsi: () => "",
  getBgAnsi: () => "",
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as unknown as Theme;

/** Fake theme whose background is a readable marker, so a test can see which tint a line wears. */
const tintedTheme = {
  fg: (_color: string, text: string) => text,
  getFgAnsi: () => TOOL_OPEN,
  getBgAnsi: (color: string) => `[${color}]`,
  bg: (color: string, text: string) => `[${color}]${text}`,
  bold: (text: string) => text,
} as unknown as Theme;

/** Fake theme that opens a color for the row, so a test can see it re-applied after a reset. */
const coloredTheme = {
  fg: (_color: string, text: string) => text,
  getFgAnsi: () => TOOL_OPEN,
  getBgAnsi: () => TOOL_BG,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as unknown as Theme;

interface FakeContextOptions {
  cwd?: string;
  model?: { provider: string; id: string };
  sessionFile?: string;
  sessionId?: string;
  thinkingLevel?: string;
}

function fakeContext(options: FakeContextOptions = {}): ExtensionContext {
  const {
    cwd = process.cwd(),
    model,
    sessionFile,
    sessionId = "session-1",
    thinkingLevel,
  } = options;
  return {
    cwd,
    model,
    thinkingLevel,
    sessionManager: {
      getSessionId: () => sessionId,
      getSessionFile: () => sessionFile,
    },
  } as unknown as ExtensionContext;
}

/** Only the render-context fields the tool reads. */
function renderContext(overrides: Record<string, unknown> = {}) {
  return {
    args: {},
    toolCallId: "call-1",
    invalidate: () => {},
    keyHint: (_binding: string, description: string) => `ctrl+o ${description}`,
    lastComponent: undefined,
    state: {},
    ...overrides,
  } as never;
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content
    .flatMap((item) => (item.type === "text" && item.text ? [item.text] : []))
    .join("\n");
}

async function gone(pid: number, timeoutMs = 5000): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

/**
 * The rows of a region without the row it now draws itself: the blank rows above and below, and the
 * horizontal inset, are the frame's, so a test can read the content on its own.
 */
function regionLines(component: Component | undefined, width = 80, inset = 1): string[] {
  if (!component) throw new Error("nothing was rendered");
  const lines = component.render(width).map((line) => line.trimEnd());
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.map((line) => line.slice(inset));
}

function renderLines(component: Component | undefined, width = 80): string {
  return regionLines(component, width).join("\n");
}

/** Each test gets its own `PI_BASH_LOG_DIR`, so the logs a call writes leave nothing behind. */
let tempRoot: string;
let originalLogDir: string | undefined;

beforeEach(() => {
  originalLogDir = process.env.PI_BASH_LOG_DIR;
  tempRoot = mkdtempSync(join(tmpdir(), "pi-bg-bash-index-"));
  process.env.PI_BASH_LOG_DIR = tempRoot;
});

afterEach(() => {
  if (originalLogDir === undefined) delete process.env.PI_BASH_LOG_DIR;
  else process.env.PI_BASH_LOG_DIR = originalLogDir;
  rmSync(tempRoot, { recursive: true, force: true });
});

describe("model-facing text", () => {
  const strings: Array<[string, string]> = [
    ["BASH_DESCRIPTION", BASH_DESCRIPTION],
    ["PROMPT_SNIPPET", PROMPT_SNIPPET],
    ["ASYNC_AFTER_DESCRIPTION", ASYNC_AFTER_DESCRIPTION],
    ...PROMPT_GUIDELINES.map(
      (line, index) => [`PROMPT_GUIDELINES[${index}]`, line] as [string, string],
    ),
  ];

  it.each(strings)("%s stays inside the AGENTS.md budget", (_name, text) => {
    expect(text.length).toBeLessThan(100);
    expect(text.split(/\s+/).length).toBeLessThan(20);
  });

  it("describes the tool in one sentence", () => {
    expect(BASH_DESCRIPTION.split(".").filter((part) => part.trim().length > 0)).toHaveLength(1);
  });

  it("registers under the name bash with the shortened text", () => {
    expect(bashTool.name).toBe("bash");
    expect(bashTool.description).toBe(BASH_DESCRIPTION);
    expect(bashTool.promptSnippet).toBe(PROMPT_SNIPPET);
    expect(bashTool.promptGuidelines).toEqual(PROMPT_GUIDELINES);
  });
});

describe("buildEnv", () => {
  it("drops the session details when there is no context", () => {
    process.env.PI_SESSION_ID = "stale";
    process.env.PI_MODEL = "stale";
    try {
      const env = buildEnv(undefined);
      expect(env.PI_SESSION_ID).toBeUndefined();
      expect(env.PI_MODEL).toBeUndefined();
    } finally {
      delete process.env.PI_SESSION_ID;
      delete process.env.PI_MODEL;
    }
  });

  it("exposes the session file, model and thinking level", () => {
    const env = buildEnv(
      fakeContext({
        model: { provider: "anthropic", id: "claude" },
        sessionFile: "/sessions/s1.jsonl",
        sessionId: "s1",
        thinkingLevel: "high",
      }),
    );
    expect(env.PI_SESSION_ID).toBe("s1");
    expect(env.PI_SESSION_FILE).toBe("/sessions/s1.jsonl");
    expect(env.PI_PROVIDER).toBe("anthropic");
    expect(env.PI_MODEL).toBe("claude");
    expect(env.PI_REASONING_LEVEL).toBe("high");
  });

  it("leaves out what the session does not have", () => {
    const env = buildEnv(fakeContext({ sessionId: "bare" }));
    expect(env.PI_SESSION_ID).toBe("bare");
    expect(env.PI_SESSION_FILE).toBeUndefined();
    expect(env.PI_PROVIDER).toBeUndefined();
    expect(env.PI_REASONING_LEVEL).toBeUndefined();
  });
});

describe("logRoot", () => {
  it("takes the configured directory", () => {
    expect(logRoot()).toBe(tempRoot);
  });

  it("defaults to the shortest temp directory the platform has", () => {
    delete process.env.PI_BASH_LOG_DIR;
    // Eight characters of hash, one per session, under a root this short.
    if (process.platform === "win32") expect(logRoot()).toBe(join(tmpdir(), "pb"));
    else expect(logRoot()).toBe("/tmp/pb");
  });
});

describe("resolveLogPath", () => {
  it("numbers the logs of one session and names them after the description", async () => {
    const first = await resolveLogPath(fakeContext({ sessionId: "counted" }), "List Files!");
    const second = await resolveLogPath(fakeContext({ sessionId: "counted" }), "list files");
    const directory = join(tempRoot, basename(dirname(first)));
    expect(first).toBe(join(directory, "1-list-files.log"));
    expect(second).toBe(join(directory, "2-list-files.log"));
  });

  it("names the session directory with eight hex characters", async () => {
    const path = await resolveLogPath(fakeContext({ sessionId: "counted" }), "x");
    expect(dirname(dirname(path))).toBe(tempRoot);
    expect(basename(dirname(path))).toMatch(/^[0-9a-f]{8}$/);
  });

  it("keeps one session's logs out of another's", async () => {
    const first = await resolveLogPath(fakeContext({ sessionId: "one" }), "x");
    const second = await resolveLogPath(fakeContext({ sessionId: "two" }), "x");
    expect(dirname(first)).not.toBe(dirname(second));
    expect(await resolveLogPath(fakeContext({ sessionId: "one" }), "y")).toMatch(
      new RegExp(`^${dirname(first)}/2-y.log$`),
    );
  });

  it.skipIf(process.platform === "win32")("keeps the log directory to this user", async () => {
    const path = await resolveLogPath(fakeContext({ sessionId: "private" }), "x");
    const { mode } = statSync(dirname(path));
    expect(mode & 0o777).toBe(0o700);
  });

  it("falls back to cmd for a description with no usable characters", async () => {
    const path = await resolveLogPath(fakeContext({ sessionId: "symbols" }), "!! ??");
    expect(path.endsWith("-cmd.log")).toBe(true);
  });

  it("truncates a long description to 32 characters", async () => {
    const path = await resolveLogPath(fakeContext({ sessionId: "long" }), "a".repeat(50));
    expect(path.endsWith(`-${"a".repeat(32)}.log`)).toBe(true);
  });

  it("takes any session id, and a pid when there is no context", async () => {
    expect(await resolveLogPath(fakeContext({ sessionId: "" }), "x")).toMatch(
      new RegExp(`^${tempRoot}/[0-9a-f]{8}/1-x\\.log$`),
    );
    expect(await resolveLogPath(fakeContext({ sessionId: "a/b c" }), "y")).toMatch(
      new RegExp(`^${tempRoot}/[0-9a-f]{8}/1-y\\.log$`),
    );
    expect(await resolveLogPath(undefined, "z")).toMatch(
      new RegExp(`^${tempRoot}/[0-9a-f]{8}/1-z\\.log$`),
    );
  });
});

describe.skipIf(process.platform === "win32")("execute", () => {
  it("returns the output of a completed command", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "printf 'hello\\n'", description: "say hello" },
      undefined,
      undefined,
      fakeContext({ sessionId: "completed" }) as unknown as ExtensionToolContext,
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      status: "completed",
      command: "printf 'hello\\n'",
      exit_code: 0,
      head: "hello",
      truncated: false,
      omitted_lines: 0,
    });
    // A clean exit opens straight into the output: only a failure names its code.
    expect(textOf(result)).toBe("hello");
    expect(result.details?.status).toBe("completed");
  });

  it("reports a failing exit code as an error result", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "echo bad; exit 3", description: "fail" },
      undefined,
      undefined,
      fakeContext({ sessionId: "failed" }) as unknown as ExtensionToolContext,
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ status: "completed", exit_code: 3 });
    expect(textOf(result)).toContain("exit 3");
  });

  it("names the signal that killed the shell", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "kill -TERM $$", description: "kill itself" },
      undefined,
      undefined,
      fakeContext({ sessionId: "signalled" }) as unknown as ExtensionToolContext,
    );

    expect(result.structuredContent).toMatchObject({
      status: "completed",
      exit_code: 143,
      signal: "SIGTERM",
    });
    expect(textOf(result)).toContain("(SIGTERM)");
  });

  it("keeps a command running past the deadline and reports how to read and stop it", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "echo started; sleep 30", description: "long run", async_after_ms: 300 },
      undefined,
      undefined,
      fakeContext({ sessionId: "running" }) as unknown as ExtensionToolContext,
    );

    const structured = result.structuredContent as {
      pgid: number;
      stop_command: string;
      tail_command: string;
    };
    try {
      expect(result.structuredContent).toMatchObject({ status: "running", head: "started" });
      expect(structured.stop_command).toBe(`kill -TERM -- -${structured.pgid}`);
      expect(structured.tail_command).toContain("tail -f");
      expect(textOf(result)).toContain("still running after");
      expect(textOf(result)).toContain("stop:");
      // The log path is the whole affordance; a ready-made `tail` command only repeats it.
      expect(textOf(result)).toContain("log:");
      expect(textOf(result)).not.toContain("tail:");
    } finally {
      killProcessGroup(structured.pgid);
    }
  });

  it("cuts a long log into a head and a tail and points at the full log", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "for i in $(seq 1 2000); do echo line $i; done", description: "long output" },
      undefined,
      undefined,
      fakeContext({ sessionId: "truncated" }) as unknown as ExtensionToolContext,
    );

    expect(result.structuredContent).toMatchObject({
      status: "completed",
      truncated: true,
      omitted_lines: 1200,
      tail_command: expect.stringContaining("tail -f"),
    });
    // A clean exit opens straight into the output, and still points at the full log.
    expect(textOf(result)).toMatch(/^line 1\nline 2\nline 3\n/);
    expect(textOf(result)).not.toContain("exit 0 in");
    expect(textOf(result)).toContain("... 1200 lines omitted ...");
    expect(textOf(result)).toContain("log:");
    expect(textOf(result)).not.toContain("tail:");
  });

  it("says so when a clean exit printed nothing", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "true", description: "silent" },
      undefined,
      undefined,
      fakeContext({ sessionId: "silent" }) as unknown as ExtensionToolContext,
    );

    expect(textOf(result)).toBe("(no output)");
  });

  it("keeps the colors of a command out of the model text and in the row", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "printf '\\033[31mred\\033[m plain\\n'", description: "colored" },
      undefined,
      undefined,
      fakeContext({ sessionId: "colored" }) as unknown as ExtensionToolContext,
    );

    expect(result.structuredContent).toMatchObject({ head: "red plain" });
    expect(textOf(result)).not.toContain("\x1b");
    expect((result.details as BashDetails).preview).toBe("\x1b[31mred\x1b[m plain");
  });

  it("keeps the carriage returns in the model text and out of the row", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "printf '10%%\\r50%%\\r100%%\\n'", description: "progress" },
      undefined,
      undefined,
      fakeContext({ sessionId: "progress" }) as unknown as ExtensionToolContext,
    );

    expect(result.structuredContent).toMatchObject({ head: "10%\r50%\r100%" });
    const row = renderLines(
      bashTool.renderResult?.(
        { content: result.content, details: result.details as never },
        { expanded: false, isPartial: false },
        theme,
        renderContext(),
      ),
    );
    expect(row).toContain("100%");
    expect(row).not.toContain("50%");
  });

  it("keeps the live colors out of the model text and in the row", async () => {
    const updates: Array<{ text: string; live: string }> = [];
    const result = await bashTool.execute(
      "call-1",
      {
        command: "printf '\\033[32mlive\\033[m\\n'; sleep 30",
        description: "colored live",
        async_after_ms: 700,
      },
      undefined,
      (update) =>
        updates.push({
          text: update.content
            .flatMap((item) => (item.type === "text" ? [item.text] : []))
            .join("\n"),
          live: (update.details as BashDetails).live ?? "",
        }),
      fakeContext({ sessionId: "colored-live" }) as unknown as ExtensionToolContext,
    );

    killProcessGroup((result.structuredContent as { pgid: number }).pgid);
    expect(updates.at(-1)?.live).toContain("\x1b[32mlive");
    expect(updates.at(-1)?.text).not.toContain("\x1b");
    expect(updates.at(-1)?.text).toContain("live");
  });

  it("streams the live log while the command runs", async () => {
    const updates: BashDetails[] = [];
    const result = await bashTool.execute(
      "call-1",
      { command: "echo live; sleep 30", description: "live view", async_after_ms: 600 },
      undefined,
      (update) => updates.push(update.details as BashDetails),
      fakeContext({ sessionId: "live" }) as unknown as ExtensionToolContext,
    );

    const pgid = (result.structuredContent as { pgid: number }).pgid;
    killProcessGroup(pgid);
    expect(updates.length).toBeGreaterThan(0);
    expect(updates[0]?.status).toBe("running");
    expect(updates.at(-1)?.live).toContain("live");
    // The row draws the preview's first line as well as its last, so both have to be in it.
    expect(updates.at(-1)?.preview).toContain("live");
  });

  it("reports a running command that has not written anything yet", async () => {
    const updates: BashDetails[] = [];
    const result = await bashTool.execute(
      "call-1",
      { command: "sleep 30", description: "quiet", async_after_ms: 600 },
      undefined,
      (update) => updates.push(update.details as BashDetails),
      fakeContext({ sessionId: "quiet" }) as unknown as ExtensionToolContext,
    );

    killProcessGroup((result.structuredContent as { pgid: number }).pgid);
    expect(updates[0]?.status).toBe("running");
    expect(updates[0]?.live).toBe("");
    expect(updates[0]?.preview).toBe("");
  });

  it("keeps the head and tail of a log that is already long when the deadline passes", async () => {
    const result = await bashTool.execute(
      "call-1",
      {
        command: "for i in $(seq 1 2000); do echo line $i; done; sleep 30",
        description: "long runner",
        async_after_ms: 900,
      },
      undefined,
      undefined,
      fakeContext({ sessionId: "long-runner" }) as unknown as ExtensionToolContext,
    );

    const structured = result.structuredContent as { pgid: number; tail: string };
    killProcessGroup(structured.pgid);
    expect(result.structuredContent).toMatchObject({
      status: "running",
      truncated: true,
      omitted_lines: 1200,
      total_lines: 2000,
    });
    expect(structured.tail).toContain("line 2000");
  });

  it("previews a command whose log is larger than the whole-scan limit", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "yes 'line line' | head -n 1000000", description: "huge output" },
      undefined,
      undefined,
      fakeContext({ sessionId: "huge" }) as unknown as ExtensionToolContext,
    );

    const structured = result.structuredContent as Record<string, unknown>;
    expect(structured).toMatchObject({ status: "completed", truncated: true });
    expect(structured.tail).toEqual(expect.any(String));
    expect(structured.omitted_lines).toBeUndefined();
    expect(structured.tail_command).toEqual(expect.stringContaining("tail -f"));
  });

  it("reports a running command whose log is too large to count", async () => {
    const result = await bashTool.execute(
      "call-1",
      {
        command: "yes 'line line' | head -n 1000000; sleep 30",
        description: "huge runner",
        async_after_ms: 900,
      },
      undefined,
      undefined,
      fakeContext({ sessionId: "huge-runner" }) as unknown as ExtensionToolContext,
    );

    const structured = result.structuredContent as Record<string, unknown>;
    killProcessGroup(structured.pgid as number);
    expect(structured).toMatchObject({ status: "running", truncated: true });
    expect(structured.omitted_lines).toBeUndefined();
    expect(structured.total_lines).toBeUndefined();
  });

  it("stops the commands it left running when the session shuts down", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "sleep 30", description: "left running", async_after_ms: 0 },
      undefined,
      undefined,
      fakeContext({ sessionId: "shutdown" }) as unknown as ExtensionToolContext,
    );
    const pgid = (result.structuredContent as { pgid: number }).pgid;
    expect(() => process.kill(pgid, 0)).not.toThrow();

    const on = vi.fn();
    extension({ registerTool: vi.fn(), on } as unknown as ExtensionAPI);
    const shutdown = on.mock.calls.find(
      ([event]) => event === "session_shutdown",
    )?.[1] as () => void;
    shutdown();

    expect(await gone(pgid)).toBe(true);
  });

  it("reports an aborted command as an error that keeps its output", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await bashTool.execute(
      "call-1",
      { command: "sleep 30", description: "aborted" },
      controller.signal,
      undefined,
      fakeContext({ sessionId: "aborted" }) as unknown as ExtensionToolContext,
    );

    expect(textOf(result)).toMatch(/^Command aborted after .*s\n\n/);
    expect(result.isError).toBe(true);
    expect((result.details as BashDetails).status).toBe("aborted");
    expect(
      renderLines(
        bashTool.renderResult?.(
          { content: result.content, details: result.details as never },
          { expanded: false, isPartial: false },
          theme,
          renderContext(),
        ),
      ),
    ).toContain("aborted");
  });

  it("falls back to the process working directory when the context has none", async () => {
    const result = await bashTool.execute(
      "call-1",
      { command: "pwd", description: "where" },
      undefined,
      undefined,
      { ...fakeContext({ sessionId: "cwd" }), cwd: undefined } as unknown as ExtensionToolContext,
    );

    expect((result.structuredContent as { head: string }).head).toBe(process.cwd());
  });
});

describe("row frame", () => {
  const base: BashDetails = {
    status: "completed",
    elapsedMs: 1500,
    logPath: "/logs/1-x.log",
    preview: "one",
    exitCode: 0,
  };

  const detailsFor = (details: BashDetails) => ({ ...details });

  const result = (
    details: BashDetails,
    state: Record<string, unknown>,
    outputPad = 1,
    rowTheme: Theme = theme,
  ) =>
    bashTool.renderResult?.(
      { content: [{ type: "text" as const, text: "" }], details: detailsFor(details) as never },
      { expanded: false, isPartial: false },
      rowTheme,
      renderContext({ state, outputPad }),
    );

  it("draws its own box, since the host draws none for a self-framed row", () => {
    expect(bashTool.renderShell).toBe("self");
  });

  it("insets the row and closes it with a blank row of its own", () => {
    const lines = result({ ...base, preview: "" }, {})!.render(20);

    // The status line, inset by the row's padding, then one full-width blank row below it.
    expect(lines).toHaveLength(2);
    expect(lines[0].trimEnd()).toBe(" 1.5s");
    expect(visibleWidth(lines[1])).toBe(20);
    expect(lines[1].trim()).toBe("");
  });

  it("insets the row by the padding the caller asked for", () => {
    const lines = result({ ...base, preview: "" }, {}, 3)!.render(20);
    expect(lines[0].trimEnd()).toBe("   1.5s");
  });

  it("tints the blank row it closes with", () => {
    const lines = result(base, {}, 1, tintedTheme)!.render(20);
    expect(lines.at(-1)).toContain("[toolSuccessBg]");
  });

  it("gives the call half the background its result turned out to need", () => {
    const state: Record<string, unknown> = {};
    const renderCall = bashTool.renderCall;
    if (!renderCall) throw new Error("the tool has no call renderer");
    const call = renderCall(
      { command: "ls", description: "list" },
      tintedTheme,
      renderContext({ state }),
    );

    // Before a result arrives the call is all there is, and it can only be running.
    expect(call.render(40).join("\n")).toContain("[toolPendingBg]");

    result(base, state);
    expect(call.render(40).join("\n")).toContain("[toolSuccessBg]");

    result({ ...base, exitCode: 2 }, state);
    expect(call.render(40).join("\n")).toContain("[toolErrorBg]");
  });
});

describe("renderCall", () => {
  const call = (args: Record<string, unknown>, expanded = false) =>
    bashTool.renderCall?.(args, theme, renderContext({ expanded }));

  it("shows the description and the command on one line each", () => {
    const component = call({ command: "ls -la", description: "  list   files " });
    expect(renderLines(component)).toBe("bash · list files\nls -la");
  });

  it("counts the lines of a command written over several lines", () => {
    const component = call({ command: "for f in *.ts; do\n  echo $f\ndone", description: "loop" });
    expect(renderLines(component)).toBe("bash · loop · 3 lines\nfor f in *.ts; do; echo $f; done");
  });

  it("keeps the lines the command was written with when expanded", () => {
    const component = call(
      { command: "for f in *.ts; do\n  echo $f\ndone", description: "loop" },
      true,
    );
    expect(renderLines(component)).toBe(
      "bash · loop · 3 lines\nfor f in *.ts; do\n  echo $f\ndone",
    );
  });

  it("cuts a long command to the width the row is drawn at", () => {
    const command = `npm run build -- ${Array.from({ length: 20 }, (_, i) => `--flag-${i}`).join(" ")}`;
    const component = bashTool.renderCall?.(
      { command, description: "build" },
      theme,
      renderContext({ expanded: false, outputPad: 0 }),
    );
    const rows = regionLines(component, 40, 0);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe("bash · build");
    expect(visibleWidth(rows[1])).toBe(40);
    expect(stripTerminalSequences(rows[1]).endsWith("…")).toBe(true);
  });

  it("keeps a line a separator already continues free of a second one", () => {
    const piped = call({ command: 'grep -rn "tick" src |\n  wc -l', description: "count" });
    expect(renderLines(piped)).toBe('bash · count · 2 lines\ngrep -rn "tick" src | wc -l');
  });

  it("keeps a backslash continuation and drops the blank lines", () => {
    const continued = call({ command: "echo one \\\n\n  two", description: "two" });
    expect(renderLines(continued)).toBe("bash · two · 2 lines\necho one \\ two");
  });

  it("colors the command as bash, over the lines the row shows", () => {
    highlightCalls.length = 0;
    call({ command: "for f in *.ts; do\n  echo $f\ndone", description: "loop" }, true);
    expect(highlightCalls).toEqual([{ code: "for f in *.ts; do\n  echo $f\ndone", lang: "bash" }]);
  });

  it("colors the one line a collapsed multi-line command is cut to", () => {
    highlightCalls.length = 0;
    call({ command: "for f in *.ts; do\n  echo $f\ndone", description: "loop" });
    expect(highlightCalls).toEqual([{ code: "for f in *.ts; do; echo $f; done", lang: "bash" }]);
  });

  it("colors nothing when there is no command", () => {
    highlightCalls.length = 0;
    call({ command: "", description: "" });
    expect(highlightCalls).toEqual([]);
  });

  it("marks a call with no description or command", () => {
    expect(renderLines(call({ command: "", description: "" }))).toBe(
      "bash · (no description)\n...",
    );
    expect(renderLines(call({}))).toBe("bash · (no description)\n...");
  });
});

describe("renderResult", () => {
  const base: BashDetails = {
    status: "completed",
    elapsedMs: 1500,
    logPath: "/logs/1-x.log",
    preview: "one\ntwo",
    exitCode: 0,
  };

  function render(details: BashDetails | undefined, expanded = false, rowTheme: Theme = theme) {
    const result = {
      content:
        details === undefined
          ? [{ type: "text" as const, text: "boom" }]
          : [{ type: "text" as const, text: "" }],
      details: details as never,
    };
    return bashTool.renderResult?.(
      result,
      { expanded, isPartial: false },
      rowTheme,
      renderContext(),
    );
  }

  const lines = (count: number) =>
    Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");

  it("shows text and no details as an error", () => {
    expect(renderLines(render(undefined)!)).toContain("boom");
  });

  it("falls back to a message when there is no text either", () => {
    const result = {
      content: [{ type: "image" as const, data: "", mimeType: "image/png" }],
      details: undefined as never,
    };
    const component = bashTool.renderResult?.(
      result,
      { expanded: false, isPartial: false },
      theme,
      renderContext(),
    );
    expect(renderLines(component)).toContain("bash failed");
  });

  it("says nothing but the duration for a clean exit", () => {
    expect(regionLines(render(base))[0]).toBe("1.5s");
    expect(renderLines(render({ ...base, preview: "" }))).toBe("1.5s");
  });

  it("names a failing exit code after the duration", () => {
    // The duration is padded to one width so a column of rows lines its words up.
    expect(renderLines(render({ ...base, exitCode: 2 }))).toContain("1.5s · exit code 2");
  });

  it("marks an exit code it does not know as unknown rather than as a failure", () => {
    expect(renderLines(render({ ...base, exitCode: undefined }))).toContain("1.5s · exit code ?");
  });

  it("grows the duration past a minute", () => {
    const minutes = render({ ...base, elapsedMs: 123_400, exitCode: 2 });
    expect(renderLines(minutes)).toContain("2m 3s · exit code 2");
    const hours = render({ ...base, elapsedMs: 4_320_000, exitCode: 2 });
    expect(renderLines(hours)).toContain("1h 12m · exit code 2");
  });

  it("names the signal that killed the shell", () => {
    const killed = render({ ...base, exitCode: 143, signal: "SIGTERM" });
    expect(renderLines(killed)).toContain("1.5s · exit code 143 (SIGTERM)");
  });

  it("marks an aborted command as aborted", () => {
    const aborted: BashDetails = { ...base, status: "aborted" };
    expect(renderLines(render(aborted))).toContain("1.5s · aborted");
  });

  it("shows a short output whole", () => {
    const text = renderLines(render({ ...base, preview: lines(3) }));
    expect(text).toContain("line 1");
    expect(text).toContain("line 3");
    expect(text).not.toContain("between");
  });

  it("keeps the first and last line and counts what it hides", () => {
    const text = renderLines(render({ ...base, preview: lines(8) }));
    expect(text).toContain("line 1");
    expect(text).toContain("line 8");
    expect(text).toContain("⋮ 6 lines between");
    expect(text).not.toContain("line 4");
  });

  it("adds the lines the preview itself omits to the count", () => {
    const truncated = { ...base, preview: lines(5), truncated: true, omittedLines: 1200 };
    expect(renderLines(render(truncated))).toContain("⋮ 1202 lines between");
  });

  it("marks a count it cannot know with a plus", () => {
    const truncated = { ...base, preview: lines(5), truncated: true };
    expect(renderLines(render(truncated))).toContain("⋮ 2+ lines between");
  });

  it("shows every line when expanded", () => {
    const text = renderLines(render({ ...base, preview: lines(8), exitCode: 2 }, true));
    expect(text).toContain("exit code 2");
    expect(text).toContain("line 1");
    expect(text).toContain("line 8");
    expect(text).not.toContain("between");
  });

  it("shows the log path only when expanded", () => {
    expect(renderLines(render(base, true))).toContain("log: /logs/1-x.log");
    expect(renderLines(render(base))).not.toContain("log: /logs/1-x.log");
  });

  it("keeps the stop command visible and the log path behind the expanded view", () => {
    const running: BashDetails = {
      status: "running",
      elapsedMs: 2000,
      logPath: "/logs/2-y.log",
      preview: "working",
      stopCommand: "kill -TERM -- -42",
    };
    expect(renderLines(render(running))).toContain("2.0s · still running");
    expect(renderLines(render(running))).toContain("stop: kill -TERM -- -42");
    expect(renderLines(render(running))).not.toContain("log: /logs/2-y.log");
    expect(renderLines(render(running, true))).toContain("log: /logs/2-y.log");
  });

  it("draws the first line of a running command beside the last", () => {
    const running: BashDetails = {
      status: "running",
      elapsedMs: 4100,
      logPath: "/logs/4-run.log",
      preview: "building chunk 1/4\nbuilding chunk 2/4\nbuilding chunk 3/4\nbuilding chunk 4/4",
      stopCommand: "kill -TERM -- -42",
    };
    const text = renderLines(render(running));
    expect(text).toContain("building chunk 1/4");
    expect(text).toContain("⋮ 2 lines between");
    expect(text).toContain("building chunk 4/4");
  });

  it("leaves out a running result without a stop command", () => {
    const running: BashDetails = {
      status: "running",
      elapsedMs: 2000,
      logPath: "/logs/3-z.log",
      preview: "",
    };
    const text = renderLines(render(running));
    expect(text).toContain("2.0s · still running");
    expect(text).not.toContain("stop:");
    expect(text.split("\n")).toHaveLength(1);
  });

  it("draws no body when the command printed nothing", () => {
    expect(regionLines(render({ ...base, preview: "" }))).toHaveLength(1);
  });

  it("cuts an output line to the width the row is drawn at", () => {
    const rows = regionLines(render({ ...base, preview: `${"x".repeat(60)}\nlast` }), 40);
    expect(rows).toHaveLength(3);
    expect(visibleWidth(rows[1])).toBe(38);
    expect(stripTerminalSequences(rows[1]).endsWith("…")).toBe(true);
    expect(rows[2]).toBe("last");
  });

  it("keeps the colors the output wrote and the row color around them", () => {
    const text = renderLines(
      render({ ...base, preview: "\x1b[31mred\x1b[0m plain" }, false, coloredTheme),
    );
    // The row's colors, the output's own color, and both re-opened behind the rest of the line.
    expect(text).toContain(
      `${TOOL_BG}${TOOL_OPEN}\x1b[31mred${RESET}${TOOL_BG}${TOOL_OPEN} plain${RESET}${TOOL_BG}`,
    );
  });

  it("starts every line of colored output in the row color", () => {
    const text = renderLines(
      render({ ...base, preview: "\x1b[32mone\x1b[m\ntwo" }, true, coloredTheme),
    );
    const output = text.split("\n").filter((line) => line.includes("one") || line.includes("two"));
    expect(output).toHaveLength(2);
    // A wrapped line is prefixed with the codes still open, so the background leads even when the
    // color is repeated after it.
    for (const line of output) expect(line.startsWith(TOOL_BG)).toBe(true);
  });

  it("keeps the row background behind a line that resets its color", () => {
    const text = renderLines(
      render({ ...base, preview: "\x1b[31mred\x1b[0m plain" }, false, coloredTheme),
    );
    const painted = text.split("\n").find((line) => line.includes("plain"));
    // The reset the output wrote opens the background again, and the line ends on the background
    // alone so the row's own padding is tinted too.
    expect(painted).toContain(`red${RESET}${TOOL_BG}${TOOL_OPEN} plain`);
    expect(painted?.endsWith(`${RESET}${TOOL_BG}`)).toBe(true);
    // Nothing the line carries may leave the background closed behind it.
    for (const rest of painted!.split(RESET).slice(1)) expect(rest.startsWith(TOOL_BG)).toBe(true);
  });

  it("reopens the row colors after a reset spelled with parameters", () => {
    const text = renderLines(
      render({ ...base, preview: "\x1b[31mred\x1b[0;0m after" }, false, coloredTheme),
    );
    expect(text).toContain(`red${RESET}${TOOL_BG}${TOOL_OPEN} after`);
  });

  it("reopens the row foreground after a code that drops it to the default", () => {
    // Chalk and kleur close a color with 39 rather than with a full reset.
    const text = renderLines(
      render({ ...base, preview: "\x1b[31mred\x1b[39m after" }, false, coloredTheme),
    );
    expect(text).toContain(`red\x1b[39m${TOOL_OPEN} after`);
  });

  it("reopens the row background after a code that drops it to the default", () => {
    const text = renderLines(
      render({ ...base, preview: "\x1b[41mred\x1b[49m after" }, false, coloredTheme),
    );
    expect(text).toContain(`red\x1b[49m${TOOL_BG} after`);
  });

  it("leaves an indexed color alone when its number reads as a default code", () => {
    const text = renderLines(
      render({ ...base, preview: "\x1b[38;5;39mteal" }, false, coloredTheme),
    );
    // `39` here is the color's own number, not the code that drops the foreground.
    expect(text).toContain("\x1b[38;5;39mteal");
    expect(text).not.toContain(`\x1b[38;5;39m${TOOL_OPEN}`);
  });

  it("keeps what the output asked for after a reset that carries parameters", () => {
    const text = renderLines(render({ ...base, preview: "\x1b[0;1mbold" }, false, coloredTheme));
    expect(text).toContain(`${RESET}${TOOL_BG}${TOOL_OPEN}\x1b[1mbold`);
  });

  it("tints the row with the background of the state it is in", () => {
    const painted = (details: BashDetails, isError = false, isPartial = false) => {
      const component = bashTool.renderResult?.(
        { content: [{ type: "text" as const, text: "" }], details: details as never },
        { expanded: false, isPartial },
        tintedTheme,
        renderContext({ isError }),
      );
      // The frame's own tint and the output's are both in the lines, so the whole render is read.
      return component!.render(60).join("\n");
    };

    expect(painted(base)).toContain("[toolSuccessBg]");
    expect(painted({ ...base, exitCode: 1 }, true)).toContain("[toolErrorBg]");
    expect(painted({ ...base, status: "running" }, false, true)).toContain("[toolPendingBg]");
    // A call left running is not a success, however the host settled it.
    expect(painted({ ...base, status: "running" }, false, false)).toContain("[toolPendingBg]");
    expect(painted({ ...base, status: "running" }, false, false)).not.toContain("[toolSuccessBg]");
    expect(painted({ ...base, status: "aborted" }, true)).toContain("[toolErrorBg]");
    // An exit code no result carries says neither success nor failure.
    expect(painted({ ...base, exitCode: undefined })).toContain("[toolPendingBg]");
  });

  it("paints the state words by what the state is", () => {
    const seen: Array<[string, string]> = [];
    const capturing = {
      fg: (color: string, text: string) => {
        seen.push([color, text]);
        return text;
      },
      getFgAnsi: () => "",
      getBgAnsi: () => "",
      bg: (_color: string, text: string) => text,
      bold: (text: string) => text,
    } as unknown as Theme;
    const words = (details: BashDetails) => {
      seen.length = 0;
      bashTool
        .renderResult?.(
          { content: [{ type: "text" as const, text: "" }], details: details as never },
          { expanded: false, isPartial: false },
          capturing,
          renderContext(),
        )!
        .render(80);
      return seen;
    };

    expect(words({ ...base, status: "running" })).toContainEqual(["accent", "still running"]);
    expect(words({ ...base, status: "aborted" })).toContainEqual(["error", "aborted"]);
    expect(words({ ...base, exitCode: 2 })).toContainEqual(["error", "exit code 2"]);
    expect(words({ ...base, exitCode: undefined })).toContainEqual(["muted", "exit code ?"]);
    // A clean exit says nothing about its code: the row's background carries the success.
    expect(words(base).some(([, text]) => text.includes("exit code"))).toBe(false);
  });

  it("lets the duration take the width it needs", () => {
    const first = (details: BashDetails) => regionLines(render(details))[0];
    expect(first({ ...base, exitCode: 2 })).toBe("1.5s · exit code 2");
    expect(first({ ...base, elapsedMs: 123_400, exitCode: 2 })).toBe("2m 3s · exit code 2");
    expect(first({ ...base, elapsedMs: 3_599_000, exitCode: 2 })).toBe("59m 59s · exit code 2");
    expect(first(base)).toBe("1.5s");
  });

  it("leaves the elision row in the row color rather than the output color", () => {
    const text = renderLines(render({ ...base, preview: lines(8) }, false, coloredTheme));
    const elision = text.split("\n").find((line) => line.includes("between"));
    expect(elision).toBe("⋮ 6 lines between");
  });

  it("skips lines that hold nothing but formatting", () => {
    const text = renderLines(
      render({ ...base, preview: "\x1b[m\none\n\x1b[31m" }, false, coloredTheme),
    );
    // The status line and the one line with text in it.
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toContain("one");
  });

  it("shows only the last state of a line a carriage return rewrote", () => {
    const text = renderLines(render({ ...base, preview: "10%\r50%\r100%\nnext" }));
    expect(text).toContain("100%");
    expect(text).not.toContain("10%");
    expect(text).not.toContain("50%");
    expect(text).toContain("next");
  });

  it("keeps the text of a line that ends in a carriage return", () => {
    // A log with CRLF line endings leaves a carriage return at the end of every line.
    expect(renderLines(render({ ...base, preview: "one\r\ntwo\r\n" }))).toContain("one\ntwo");
  });

  it("leaves the text alone under a theme that opens no color", () => {
    expect(renderLines(render({ ...base, preview: "\x1b[31mred\x1b[m plain" }))).toContain(
      "\x1b[31mred\x1b[m plain",
    );
  });
});

describe("bashExtension", () => {
  it("registers the tool and stops background commands on shutdown", () => {
    const registerTool = vi.fn();
    const on = vi.fn();
    extension({ registerTool, on } as unknown as ExtensionAPI);

    expect(registerTool).toHaveBeenCalledWith(bashTool);
    const shutdown = on.mock.calls.find(
      ([event]) => event === "session_shutdown",
    )?.[1] as () => void;
    expect(() => shutdown()).not.toThrow();
  });
});

/** The default deadline, which the parameter description names. */
it("defaults to the deadline the description names", () => {
  expect(DEFAULT_ASYNC_AFTER_MS).toBe(120_000);
  expect(ASYNC_AFTER_DESCRIPTION).toContain(String(DEFAULT_ASYNC_AFTER_MS));
});
