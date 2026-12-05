/**
 * Tests for running a command: finishing inside the window, moving to the background, and abort.
 */

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { killProcessGroup, runCommand } from "../src/run.js";

const shell = { shell: "/bin/bash", args: ["-c"] };

async function withLog(run: (logPath: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "pi-bash-run-"));
  try {
    await run(join(dir, "1-test.log"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function waitUntilGone(pid: number, timeoutMs = 5000): Promise<boolean> {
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

describe.skipIf(process.platform === "win32")("runCommand", () => {
  it("reports the exit code of a command that finishes inside the window", async () => {
    await withLog(async (logPath) => {
      const outcome = await runCommand({
        command: "printf 'hello\\n'",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 5000,
        shell,
      });
      expect(outcome).toEqual({ status: "completed", exitCode: 0, signal: undefined });
      expect(await readFile(logPath, "utf8")).toBe("hello\n");
    });
  });

  it("reports a non-zero exit rather than throwing", async () => {
    await withLog(async (logPath) => {
      const outcome = await runCommand({
        command: "echo bad; exit 3",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 5000,
        shell,
      });
      expect(outcome.status).toBe("completed");
      expect(outcome.status === "completed" ? outcome.exitCode : -1).toBe(3);
      expect(await readFile(logPath, "utf8")).toBe("bad\n");
    });
  });

  it("keeps a command still running at the deadline alive in its own group", async () => {
    await withLog(async (logPath) => {
      const outcome = await runCommand({
        command: "echo started; sleep 30; echo done",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 200,
        shell,
      });
      expect(outcome.status).toBe("running");
      if (outcome.status !== "running") return;
      expect(outcome.pgid).toBeGreaterThan(0);
      // It is still alive after the call returned, and it wrote to the log before that.
      expect(await readFile(logPath, "utf8")).toBe("started\n");
      killProcessGroup(outcome.pgid);
      expect(await waitUntilGone(outcome.pgid)).toBe(true);
    });
  });

  it("answers without waiting when asyncAfterMs is 0", async () => {
    await withLog(async (logPath) => {
      const outcome = await runCommand({
        command: "sleep 30",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 0,
        shell,
      });
      expect(outcome.status).toBe("running");
      if (outcome.status === "running") killProcessGroup(outcome.pgid);
    });
  });

  it("stops the whole process tree on abort", async () => {
    await withLog(async (logPath) => {
      const controller = new AbortController();
      const pending = runCommand({
        command: "sleep 30",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 60000,
        shell,
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(), 200);
      expect(await pending).toEqual({ status: "aborted" });
    });
  });

  it("stops the command it just started when the signal is already aborted", async () => {
    await withLog(async (logPath) => {
      const controller = new AbortController();
      controller.abort();
      const outcome = await runCommand({
        command: "sleep 30",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 60000,
        shell,
        signal: controller.signal,
      });
      expect(outcome).toEqual({ status: "aborted" });
    });
  });

  it("reports 128 + signal number when the shell is killed", async () => {
    await withLog(async (logPath) => {
      const outcome = await runCommand({
        command: "kill -TERM $$",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 5000,
        shell,
      });
      expect(outcome).toEqual({ status: "completed", exitCode: 143, signal: "SIGTERM" });
    });
  });

  it("passes the command through the environment when the shell takes it that way", async () => {
    await withLog(async (logPath) => {
      const outcome = await runCommand({
        command: "printf '%s\\n' \"$PI_TEST_COMMAND\"",
        cwd: process.cwd(),
        env: { ...process.env, PI_TEST_COMMAND: "from-env" },
        logPath,
        asyncAfterMs: 5000,
        shell: {
          shell: "/bin/bash",
          args: ["-c", 'eval "$PI_BASH_COMMAND"'],
          commandTransport: "env",
          commandEnvVar: "PI_BASH_COMMAND",
        },
      });
      expect(outcome.status).toBe("completed");
      expect(await readFile(logPath, "utf8")).toBe("from-env\n");
    });
  });

  it("writes the command to stdin when the shell takes it that way", async () => {
    await withLog(async (logPath) => {
      const outcome = await runCommand({
        command: "printf 'from-stdin\\n'",
        cwd: process.cwd(),
        env: process.env,
        logPath,
        asyncAfterMs: 5000,
        shell: { shell: "/bin/bash", args: [], commandTransport: "stdin" },
      });
      expect(outcome.status).toBe("completed");
      expect(await readFile(logPath, "utf8")).toBe("from-stdin\n");
    });
  });
});

describe.skipIf(process.platform === "win32")("killProcessGroup", () => {
  it("ignores a group that is already gone", () => {
    expect(() => killProcessGroup(2_147_483_647)).not.toThrow();
  });
});
