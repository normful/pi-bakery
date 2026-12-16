import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBetterleaks, scanText } from "../src/scanner.js";

describe.skipIf(process.platform === "win32")("runBetterleaks scan failures", () => {
  let binDir = "";
  let savedPath: string | undefined;

  function stub(stdout: string, stderr: string, code: number): void {
    const script = [
      "#!/bin/sh",
      "cat >/dev/null 2>&1 || true",
      `cat <<'STDOUT_EOF'\n${stdout}\nSTDOUT_EOF`,
      `cat <<'STDERR_EOF' >&2\n${stderr}\nSTDERR_EOF`,
      `exit ${code}`,
      "",
    ].join("\n");
    const path = join(binDir, "betterleaks");
    writeFileSync(path, script);
    chmodSync(path, 0o755);
  }

  beforeEach(() => {
    binDir = mkdtempSync(join(tmpdir(), "ssl-scan-fail-"));
    savedPath = process.env.PATH;
    process.env.PATH = `${binDir}:${savedPath ?? ""}`;
  });

  afterEach(() => {
    process.env.PATH = savedPath;
    rmSync(binDir, { recursive: true, force: true });
  });

  it("throws when betterleaks exits with a status other than 0 or 1", async () => {
    stub("", "unknown flag: --bogus", 126);
    await expect(runBetterleaks(["stdin"], { stdin: "x" })).rejects.toThrow(
      /betterleaks stdin failed \(exit code 126\): unknown flag: --bogus/,
    );
  });

  it("throws when exit code 1 comes with no report", async () => {
    stub("", "FTL stat /missing: no such file or directory", 1);
    await expect(runBetterleaks(["dir", "/missing"])).rejects.toThrow(
      /betterleaks dir \/missing failed \(exit code 1\): FTL stat/,
    );
  });

  it("throws when stdout is not valid JSON", async () => {
    stub("not json", "", 0);
    await expect(runBetterleaks(["stdin"])).rejects.toThrow(/report is not valid JSON/);
  });

  it("throws when stdout is not a JSON array", async () => {
    stub('{"RuleID":"github-pat"}', "", 1);
    await expect(runBetterleaks(["stdin"])).rejects.toThrow(/report is not a JSON array/);
  });

  it("returns [] for exit 0 with empty stdout", async () => {
    stub("", "", 0);
    await expect(runBetterleaks(["stdin"])).resolves.toEqual([]);
  });

  it("returns [] for exit 0 with an empty JSON array", async () => {
    stub("[]", "", 0);
    await expect(runBetterleaks(["stdin"])).resolves.toEqual([]);
  });

  it("returns [] for exit 0 with null", async () => {
    stub("null", "", 0);
    await expect(runBetterleaks(["stdin"])).resolves.toEqual([]);
  });

  it("returns findings for exit 1 with a JSON array", async () => {
    stub('[{"RuleID":"github-pat","StartLine":1}]', "", 1);
    await expect(runBetterleaks(["stdin"])).resolves.toEqual([
      { RuleID: "github-pat", StartLine: 1 },
    ]);
  });

  it("scanText propagates the failure", async () => {
    stub("", "simulated failure", 2);
    await expect(scanText("API_KEY=abc12345")).rejects.toThrow(
      /betterleaks stdin failed \(exit code 2\): simulated failure/,
    );
  });
});
