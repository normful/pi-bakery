/** End-to-end tests for the read_media tool: text rejection, image reading, the vision gate. */

import { spawn, spawnSync } from "node:child_process";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import type { ConverterRunner } from "../src/convert.js";
import { createReadMediaTool } from "../src/tool.js";
import { fixtureDir, pngBytes } from "./fixtures.js";

const directories: string[] = [];
afterAll(() =>
  Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true }))),
);

/** Runs the real converter binaries, the way the extension passes `pi.exec`. */
const realRunner: ConverterRunner = (command, args, options) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", () => resolve({ code: undefined, stdout, stderr }));
    child.on("close", (code) => resolve({ code: code ?? undefined, stdout, stderr }));
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeout);
    timer.unref();
  });

/** A converter that never succeeds, for tests about what happens when nothing can decode. */
const failingRunner: ConverterRunner = async () => ({ code: 1, stdout: "", stderr: "unsupported" });

function contextFor(
  cwd: string,
  input: ("text" | "image")[] = ["text", "image"],
): ExtensionToolContext {
  return { cwd, model: { id: "test-model", input } } as unknown as ExtensionToolContext;
}

async function fixture(files: Record<string, Buffer | string>): Promise<string> {
  const directory = await fixtureDir(files);
  directories.push(directory);
  return directory;
}

/**
 * Creates a fixture directory holding a png plus the same image converted to `format` as `a.<format>`.
 * Resolves undefined when no installed converter can write that format.
 */
async function convertFixture(format: string): Promise<string | undefined> {
  const directory = await fixture({ "a.png": pngBytes() });
  const source = join(directory, "a.png");
  const target = join(directory, `a.${format}`);
  const commands: Array<[string, string[]]> = [
    ["sips", ["-s", "format", format, source, "--out", target]],
    ["magick", [source, target]],
    ["ffmpeg", ["-v", "error", "-y", "-i", source, "-frames:v", "1", target]],
  ];
  for (const [command, args] of commands) {
    const result = spawnSync(command, args);
    if (result.error || result.status !== 0) continue;
    const written = await stat(target).then(
      (stats) => stats.size,
      () => 0,
    );
    if (written > 0) return directory;
  }
  return undefined;
}

function textOf(content: Array<{ type: string; text?: string }>): string {
  return content
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("\n");
}

const tiffDirectory = await convertFixture("tiff");
const heicDirectory = await convertFixture("heic");

describe("text rejection", () => {
  it("rejects a source file instead of reading it as text", async () => {
    const directory = await fixture({ "a.ts": "export const a = 1;\n" });
    const tool = createReadMediaTool({ run: failingRunner });
    await expect(
      tool.execute("call-1", { path: "a.ts" }, undefined, undefined, contextFor(directory)),
    ).rejects.toThrow(/is a text file\. read_media only reads images.*use read for text files/);
  });

  it("rejects text even when a converter is available", async () => {
    const directory = await fixture({ "a.log": "line one\nline two\n" });
    let conversions = 0;
    const tool = createReadMediaTool({
      run: async (command, args, options) => {
        conversions++;
        return realRunner(command, args, options);
      },
    });
    await expect(
      tool.execute("call-1", { path: "a.log" }, undefined, undefined, contextFor(directory)),
    ).rejects.toThrow();
    expect(conversions).toBe(0);
  });
});

describe("images", () => {
  it("reads a png as an image block with the note the model sees", async () => {
    const directory = await fixture({ "a.png": pngBytes() });
    const tool = createReadMediaTool({ run: failingRunner });
    const result = await tool.execute(
      "call-1",
      { path: "a.png" },
      undefined,
      undefined,
      contextFor(directory),
    );

    const image = result.content.find((block) => block.type === "image");
    expect(image?.type).toBe("image");
    expect(image?.mimeType).toBe("image/png");
    expect(textOf(result.content)).toMatch(/^Read image file \[image\/png\]/);
    // The fixture is tiny, so nothing is resized and no hint is added.
    expect(textOf(result.content)).toBe("Read image file [image/png]");
    expect(result.details).toBeUndefined();
    expect(result.structuredContent).toEqual({
      type: "image",
      data: image?.data,
      mimeType: "image/png",
      note: "Read image file [image/png]",
    });
  });

  it("reads a missing file with the built-in error", async () => {
    const directory = await fixture({});
    const tool = createReadMediaTool({ run: failingRunner });
    await expect(
      tool.execute("call-1", { path: "nope.png" }, undefined, undefined, contextFor(directory)),
    ).rejects.toThrow(/ENOENT/);
  });

  it("rejects a binary no converter can decode", async () => {
    const directory = await fixture({ "a.bin": Buffer.from([0x01, 0x02, 0x03, 0x04]) });
    const tool = createReadMediaTool({ run: failingRunner });
    await expect(
      tool.execute("call-1", { path: "a.bin" }, undefined, undefined, contextFor(directory)),
    ).rejects.toThrow(/Could not decode this file .* with sips, magick, ffmpeg\./);
  });

  it.skipIf(!tiffDirectory)(
    "rasterizes a tiff, keeping the source format in the note",
    async () => {
      const tool = createReadMediaTool({ run: realRunner });
      const result = await tool.execute(
        "call-1",
        { path: "a.tiff" },
        undefined,
        undefined,
        contextFor(tiffDirectory as string),
      );

      const image = result.content.find((block) => block.type === "image");
      expect(image?.mimeType).toBe("image/png");
      expect(textOf(result.content)).toMatch(
        /\[Image converted from image\/tiff to image\/png\.\]/,
      );
    },
  );

  it.skipIf(!heicDirectory)(
    "rasterizes a heic photo, keeping the source format in the note",
    async () => {
      const tool = createReadMediaTool({ run: realRunner });
      const result = await tool.execute(
        "call-1",
        { path: "a.heic" },
        undefined,
        undefined,
        contextFor(heicDirectory as string),
      );

      const image = result.content.find((block) => block.type === "image");
      expect(image?.mimeType).toBe("image/png");
      expect(textOf(result.content)).toMatch(
        /\[Image converted from image\/heic to image\/png\.\]/,
      );
    },
  );
});

describe("vision gate", () => {
  it("returns an error result for a model without image input, reading nothing", async () => {
    const directory = await fixture({ "a.png": pngBytes() });
    const tool = createReadMediaTool({ run: failingRunner });
    const result = await tool.execute(
      "call-1",
      { path: "a.png" },
      undefined,
      undefined,
      contextFor(directory, ["text"]),
    );

    expect(result.isError).toBe(true);
    expect(result.details).toEqual({ imageUnsupportedByModel: "test-model" });
    expect(textOf(result.content)).toMatch(/test-model does not accept images/);
    expect(result.content.some((block) => block.type === "image")).toBe(false);
  });

  it("does not gate when the model is unknown", async () => {
    const directory = await fixture({ "a.png": pngBytes() });
    const tool = createReadMediaTool({ run: failingRunner });
    const unknownContext = { cwd: directory, model: undefined } as unknown as ExtensionToolContext;
    const result = await tool.execute(
      "call-1",
      { path: "a.png" },
      undefined,
      undefined,
      unknownContext,
    );
    expect(result.content.some((block) => block.type === "image")).toBe(true);
  });
});

describe("schema", () => {
  it("declares path as its only input and a read-only annotation", () => {
    const tool = createReadMediaTool({ run: failingRunner });
    expect(tool.name).toBe("read_media");
    expect(Object.keys((tool.parameters as { properties: object }).properties)).toEqual(["path"]);
    expect(tool.annotations).toEqual({ readOnlyHint: true });
  });
});
