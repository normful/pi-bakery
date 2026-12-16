import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configureScanTimeout,
  isClosedStdinError,
  runBetterleaks,
  scanText,
} from "../src/scanner.js";

describe.skipIf(process.platform === "win32")("runProcess stream handling", () => {
  let binDir = "";
  let savedPath: string | undefined;
  const uncaught: unknown[] = [];
  const onUncaught = (err: unknown) => uncaught.push(err);

  beforeEach(() => {
    binDir = mkdtempSync(join(tmpdir(), "ssl-streams-"));
    savedPath = process.env.PATH;
    process.env.PATH = `${binDir}:${savedPath ?? ""}`;
    uncaught.length = 0;
    process.on("uncaughtException", onUncaught);
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    process.off("uncaughtException", onUncaught);
    process.env.PATH = savedPath;
    configureScanTimeout(10);
    rmSync(binDir, { recursive: true, force: true });
    expect(uncaught).toEqual([]);
  });

  function stub(body: string): void {
    const path = join(binDir, "betterleaks");
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  }

  it("ends stdin when no input is supplied", async () => {
    stub("cat >/dev/null\necho '[]'");
    await expect(runBetterleaks(["dir", "."])).resolves.toEqual([]);
  });

  it("handles an empty stdin string", async () => {
    stub("cat >/dev/null\necho '[]'");
    await expect(runBetterleaks(["stdin"], { stdin: "" })).resolves.toEqual([]);
  });

  it("delivers the whole stdin payload to betterleaks", async () => {
    stub(`n=$(cat | wc -c | tr -d ' ')
printf '[{"RuleID":"size","Description":"%s"}]' "$n"`);
    const input = "x".repeat(200_000);
    const raw = await runBetterleaks(["stdin"], { stdin: input });
    expect(raw).toEqual([{ RuleID: "size", Description: String(input.length) }]);
  });

  // A child that stops reading stdin closes the pipe. POSIX reports EPIPE,
  // Windows reports EOF, and Unix sockets can report ECONNRESET; the exit code
  // and report on close still decide the scan outcome.
  it("ignores EPIPE when betterleaks closes stdin before reading a small payload", async () => {
    stub("exec 0<&-\necho '[]'");
    await expect(runBetterleaks(["stdin"], { stdin: "small output" })).resolves.toEqual([]);
  });

  it("ignores EPIPE when betterleaks closes stdin before reading a large payload", async () => {
    stub("exec 0<&-\necho '[]'");
    await expect(runBetterleaks(["stdin"], { stdin: "x".repeat(1 << 20) })).resolves.toEqual([]);
  });

  it("ignores EPIPE when betterleaks exits before reading stdin", async () => {
    stub("exit 0");
    await expect(runBetterleaks(["stdin"], { stdin: "x".repeat(1 << 20) })).resolves.toEqual([]);
  });

  it("reads the report when betterleaks closes stdin early and exits 1", async () => {
    stub(`exec 0<&-
printf '%s' '[{"RuleID":"github-pat","StartLine":1}]'
exit 1`);
    await expect(runBetterleaks(["stdin"], { stdin: "x".repeat(1 << 20) })).resolves.toEqual([
      { RuleID: "github-pat", StartLine: 1 },
    ]);
  });

  it("accumulates stdout delivered in several chunks", async () => {
    stub(`printf '[{"RuleID":"r","Description":"'
sleep 0.05
printf 'split'
sleep 0.05
printf '"}]'`);
    await expect(runBetterleaks(["dir", "."])).resolves.toEqual([
      { RuleID: "r", Description: "split" },
    ]);
  });

  it("treats a null report as no findings", async () => {
    stub("printf 'null'");
    await expect(runBetterleaks(["dir", "."])).resolves.toEqual([]);
  });

  it("treats empty stdout with exit 0 as no findings", async () => {
    stub("exit 0");
    await expect(runBetterleaks(["dir", "."])).resolves.toEqual([]);
  });

  it("decodes UTF-8 in the report", async () => {
    stub(`printf '%s' '[{"RuleID":"r","Description":"café 🔒"}]'`);
    await expect(runBetterleaks(["dir", "."])).resolves.toEqual([
      { RuleID: "r", Description: "café 🔒" },
    ]);
  });

  it("ignores stderr output when stdout is a valid report", async () => {
    stub(`echo "1:00PM INF scanned" >&2
echo "1:00PM WRN leaks found: 0" >&2
echo '[]'`);
    await expect(runBetterleaks(["dir", "."])).resolves.toEqual([]);
  });

  it("drains large stderr output without blocking stdout", async () => {
    stub(`i=0
while [ $i -lt 4000 ]; do
  echo "stderr line padding padding padding padding" >&2
  i=$((i + 1))
done
echo '[{"RuleID":"after-stderr"}]'`);
    await expect(runBetterleaks(["dir", "."])).resolves.toEqual([{ RuleID: "after-stderr" }]);
  }, 10_000);

  // Same reader-gone condition across platforms: EPIPE (POSIX), EOF (Windows
  // ERROR_BROKEN_PIPE), ECONNRESET (Unix socket closed with data unread).
  it("classifies closed-stdin pipe errors as expected", () => {
    expect(isClosedStdinError({ code: "EPIPE" })).toBe(true);
    expect(isClosedStdinError({ code: "EOF" })).toBe(true);
    expect(isClosedStdinError({ code: "ECONNRESET" })).toBe(true);
  });

  // Unexpected stdin failures may mean input was not delivered; reject them.
  it("does not classify other stdin errors as expected", () => {
    expect(isClosedStdinError({ code: "EIO" })).toBe(false);
    expect(isClosedStdinError({ code: "ERR_STREAM_DESTROYED" })).toBe(false);
    expect(isClosedStdinError(new Error("other"))).toBe(false);
    expect(isClosedStdinError(undefined)).toBe(false);
  });

  it("rejects when the betterleaks binary cannot be spawned", async () => {
    process.env.PATH = binDir;
    await expect(runBetterleaks(["dir", "."])).rejects.toThrow(/ENOENT/);
  });

  it("rejects an already-aborted signal without an uncaught stdin EPIPE", async () => {
    stub("exec sleep 1");
    await expect(scanText("x".repeat(1 << 20), AbortSignal.abort())).rejects.toThrow(/abort/i);
  });

  it("rejects with AbortError when aborted while stdin is being written", async () => {
    stub("exec sleep 5");
    const controller = new AbortController();
    const pending = scanText("x".repeat(1 << 20), controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(pending).rejects.toThrow(/abort/i);
  });

  it("times out a hung betterleaks and survives the pending stdin write", async () => {
    configureScanTimeout(1);
    stub("exec sleep 10");
    await expect(runBetterleaks(["stdin"], { stdin: "x".repeat(1 << 20) })).rejects.toThrow(
      /betterleaks timed out after 3000ms/,
    );
  }, 10_000);
});
