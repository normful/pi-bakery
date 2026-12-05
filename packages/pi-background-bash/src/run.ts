/**
 * Runs one command in a fresh subshell and, after a deadline, leaves it running in the background.
 */

import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { join } from "node:path";

/** How the resolved shell takes the command; mirrors pi's own shell configuration. */
export interface ShellSpec {
  shell: string;
  args: string[];
  commandTransport?: "argv" | "stdin" | "env";
  /** Environment variable that carries the command for `commandTransport: "env"`. */
  commandEnvVar?: string;
}

export interface RunCommandOptions {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** File that receives stdout and stderr of the command and of everything it starts. */
  logPath: string;
  /** Milliseconds to wait before the command is left running. 0 answers without waiting. */
  asyncAfterMs: number;
  shell: ShellSpec;
  signal?: AbortSignal;
}

export type RunOutcome =
  | { status: "completed"; exitCode: number; signal?: string }
  | { status: "running"; pgid: number }
  | { status: "aborted" };

/** Process groups still running in the background, so shutdown can stop them. */
const background = new Set<number>();

/**
 * Starts `command` in a fresh subshell in `cwd`, with stdout and stderr written to `logPath`.
 * Resolves when the command exits or the deadline passes; after the deadline the command keeps
 * running in its own process group and the caller gets its id.
 */
export async function runCommand(options: RunCommandOptions): Promise<RunOutcome> {
  const transport = options.shell.commandTransport ?? "argv";
  const args = [...options.shell.args];
  const env = { ...options.env };
  if (transport === "argv") args.push(options.command);
  else if (transport === "env" && options.shell.commandEnvVar) {
    env[options.shell.commandEnvVar] = options.command;
  }

  // The command writes to the log itself. No pipe means an exited shell is final: background
  // children that inherit the log never keep us waiting for output that is already complete.
  const logFd = openSync(options.logPath, "w");
  let child;
  try {
    child = spawn(options.shell.shell, args, {
      cwd: options.cwd,
      env,
      detached: process.platform !== "win32",
      stdio: [transport === "stdin" ? "pipe" : "ignore", logFd, logFd],
      windowsHide: true,
    });
  } finally {
    closeSync(logFd);
  }

  if (transport === "stdin") {
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.command);
  }

  const pgid = child.pid;
  if (pgid === undefined) throw new Error(`Could not start ${options.shell.shell}`);
  background.add(pgid);
  child.once("exit", () => background.delete(pgid));

  const onAbort = () => killProcessGroup(pgid);
  options.signal?.addEventListener("abort", onAbort, { once: true });
  let deadlineTimer: NodeJS.Timeout | undefined;

  const exited = new Promise<"exit">((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", () => resolve("exit"));
  });
  const deadline = new Promise<"deadline">((resolve) => {
    if (options.asyncAfterMs <= 0) resolve("deadline");
    else deadlineTimer = setTimeout(() => resolve("deadline"), options.asyncAfterMs);
  });
  const aborted = new Promise<"aborted">((resolve) => {
    if (options.signal?.aborted) resolve("aborted");
    else options.signal?.addEventListener("abort", () => resolve("aborted"), { once: true });
  });

  try {
    const reason = await Promise.race([exited, deadline, aborted]);
    if (reason === "aborted") {
      killProcessGroup(pgid);
      return { status: "aborted" };
    }
    // An exit that lands after the deadline still wins: the result is more useful than an id.
    if (reason === "deadline" && child.exitCode === null && child.signalCode === null) {
      // The shell must outlive pi's event loop for as long as it runs.
      child.unref();
      return { status: "running", pgid };
    }
    return {
      status: "completed",
      exitCode: exitCodeOf(child.exitCode, child.signalCode),
      signal: child.signalCode ?? undefined,
    };
  } finally {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

/** Stops every command this process left running in the background. */
export function killRunningCommands(): void {
  for (const pgid of background) killProcessGroup(pgid);
  background.clear();
}

/** Stops a command and everything it started. */
export function killProcessGroup(pgid: number): void {
  if (process.platform === "win32") {
    spawnSync(
      join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
      ["/F", "/T", "/PID", String(pgid)],
      {
        stdio: "ignore",
        windowsHide: true,
        timeout: 2000,
      },
    );
    return;
  }
  // macOS wakes a killed child before its shell and can let the shell start the next command of a
  // sequence; stopping the group first narrows that race, as pi's own bash tool does.
  try {
    process.kill(-pgid, "SIGSTOP");
  } catch {
    // The group is already gone.
  }
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {
    try {
      process.kill(pgid, "SIGKILL");
    } catch {
      // The process is already gone.
    }
  }
}

/** The shell's exit code, using the shell convention of 128 + signal number for a killed shell. */
function exitCodeOf(exitCode: number | null, signal: NodeJS.Signals | null): number {
  if (exitCode !== null) return exitCode;
  if (signal) return 128 + (osConstants.signals[signal] ?? 0);
  return 1;
}
