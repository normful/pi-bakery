/** Tests for the converter chain: order, failure handling, abort and temp-directory cleanup. */

import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { CONVERTER_COMMANDS, convertToPng, type ConverterRunner } from "../src/convert.js";

/** Output path a converter was told to write, from the last argument of each converter's args. */
function outputPathOf(args: string[]): string {
  const last = args[args.length - 1] ?? "";
  return last.startsWith("png:") ? last.slice("png:".length) : last;
}

describe("converter chain", () => {
  it("uses the first converter that succeeds, after earlier ones fail", async () => {
    const attempted: string[] = [];
    const run: ConverterRunner = async (command, args) => {
      attempted.push(command);
      if (command !== "magick") return { code: 1, stdout: "", stderr: "nope" };
      await writeFile(outputPathOf(args), "png-bytes");
      return { code: 0, stdout: "", stderr: "" };
    };
    const bytes = await convertToPng("/tmp/input.heic", { run });
    expect(bytes?.toString()).toBe("png-bytes");
    expect(attempted).toEqual(["sips", "magick"]);
  });

  it("passes the timeout and abort signal to every converter", async () => {
    const controller = new AbortController();
    const seen: Array<{ signal?: AbortSignal; timeout: number }> = [];
    const run: ConverterRunner = async (_command, _args, options) => {
      seen.push({ signal: options.signal, timeout: options.timeout });
      return { code: 1, stdout: "", stderr: "" };
    };
    await convertToPng("/tmp/input.heic", { run, signal: controller.signal, timeoutMs: 1234 });
    expect(seen).toHaveLength(CONVERTER_COMMANDS.length);
    for (const options of seen) {
      expect(options.signal).toBe(controller.signal);
      expect(options.timeout).toBe(1234);
    }
  });

  it("returns undefined when every converter fails", async () => {
    const run: ConverterRunner = async () => ({ code: 1, stdout: "", stderr: "unsupported" });
    expect(await convertToPng("/tmp/input.heic", { run })).toBeUndefined();
  });

  it("treats a converter that cannot be spawned as a failed attempt", async () => {
    const run: ConverterRunner = async (command, args) => {
      if (command === "sips") throw new Error("spawn sips ENOENT");
      await writeFile(outputPathOf(args), "png-bytes");
      return { code: 0, stdout: "", stderr: "" };
    };
    expect((await convertToPng("/tmp/input.heic", { run }))?.toString()).toBe("png-bytes");
  });

  it("skips a converter that exits 0 without writing output", async () => {
    const attempted: string[] = [];
    const run: ConverterRunner = async (command, args) => {
      attempted.push(command);
      if (command === "sips") return { code: 0, stdout: "", stderr: "" };
      await writeFile(outputPathOf(args), "png-bytes");
      return { code: 0, stdout: "", stderr: "" };
    };
    expect((await convertToPng("/tmp/input.heic", { run }))?.toString()).toBe("png-bytes");
    expect(attempted).toEqual(["sips", "magick"]);
  });

  it("does not read the partial output of a failed attempt", async () => {
    const run: ConverterRunner = async (command, args) => {
      if (command === "sips") {
        await writeFile(outputPathOf(args), "partial");
        return { code: 1, stdout: "", stderr: "half written" };
      }
      return { code: 1, stdout: "", stderr: "" };
    };
    expect(await convertToPng("/tmp/input.heic", { run })).toBeUndefined();
  });

  it("removes its temporary directory", async () => {
    let outputPath: string | undefined;
    const run: ConverterRunner = async (_command, args) => {
      outputPath = outputPathOf(args);
      await writeFile(outputPath, "png-bytes");
      return { code: 0, stdout: "", stderr: "" };
    };
    await convertToPng("/tmp/input.heic", { run });
    expect(outputPath).toBeDefined();
    await expect(readFile(outputPath as string)).rejects.toThrow(/ENOENT/);
  });

  it("rejects when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    let called = false;
    const run: ConverterRunner = async () => {
      called = true;
      return { code: 0, stdout: "", stderr: "" };
    };
    await expect(
      convertToPng("/tmp/input.heic", { run, signal: controller.signal }),
    ).rejects.toThrow(/aborted/);
    expect(called).toBe(false);
  });
});
