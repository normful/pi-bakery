import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBetterleaks } from "../src/scanner.js";

describe.skipIf(process.platform === "win32")(
  "runBetterleaks when betterleaks stops reading stdin",
  () => {
    let binDir = "";
    let savedPath: string | undefined;
    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown) => uncaught.push(err);

    beforeEach(() => {
      // Stand-in betterleaks that closes stdin and exits without reading it,
      // as a crashing, killed or flag-rejecting betterleaks would.
      binDir = mkdtempSync(join(tmpdir(), "ssl-bin-"));
      const stub = join(binDir, "betterleaks");
      writeFileSync(stub, "#!/bin/sh\nexec 0<&-\necho '[]'\n");
      chmodSync(stub, 0o755);
      savedPath = process.env.PATH;
      process.env.PATH = `${binDir}:${savedPath ?? ""}`;
      uncaught.length = 0;
      process.on("uncaughtException", onUncaught);
    });

    afterEach(() => {
      process.off("uncaughtException", onUncaught);
      process.env.PATH = savedPath;
      rmSync(binDir, { recursive: true, force: true });
    });

    it("does not raise an uncaught EPIPE that would kill the host", async () => {
      // Larger than any pipe buffer, so the write is still pending when the child exits.
      const r = await runBetterleaks(["stdin"], { stdin: "x".repeat(1 << 20) });
      expect(r).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(uncaught).toEqual([]);
    });
  },
);
