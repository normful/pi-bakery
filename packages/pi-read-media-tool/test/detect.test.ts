/** Tests for content sniffing: which mime type a file's bytes identify, and which files are text. */

import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { classifyMediaFile } from "../src/detect.js";
import { fixtureDir, ftypBytes, jp2Bytes, pngBytes, tiffBytes } from "./fixtures.js";

const directories: string[] = [];
afterAll(() =>
  Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true }))),
);

async function directory(files: Record<string, Buffer | string>): Promise<string> {
  const created = await fixtureDir(files);
  directories.push(created);
  return created;
}

async function classify(files: Record<string, Buffer | string>, name: string) {
  const root = await directory(files);
  return classifyMediaFile(join(root, name));
}

describe("built-in image formats", () => {
  it("reads a png signature as image/png", async () => {
    expect(await classify({ "a.png": pngBytes() }, "a.png")).toEqual({
      kind: "image",
      mimeType: "image/png",
    });
  });

  it("detects by content, not by extension", async () => {
    expect(await classify({ "a.txt": pngBytes() }, "a.txt")).toEqual({
      kind: "image",
      mimeType: "image/png",
    });
  });
});

describe("formats only a converter decodes", () => {
  it("reads an animated png as image/apng", async () => {
    expect(await classify({ "a.png": pngBytes({ animated: true }) }, "a.png")).toEqual({
      kind: "image",
      mimeType: "image/apng",
    });
  });

  it("reads both tiff byte orders as image/tiff", async () => {
    expect(await classify({ "a.tif": tiffBytes(false) }, "a.tif")).toEqual({
      kind: "image",
      mimeType: "image/tiff",
    });
    expect(await classify({ "b.tif": tiffBytes(true) }, "b.tif")).toEqual({
      kind: "image",
      mimeType: "image/tiff",
    });
  });

  it("reads a heic brand as image/heic", async () => {
    expect(await classify({ "a.heic": ftypBytes("heic", "mif1") }, "a.heic")).toEqual({
      kind: "image",
      mimeType: "image/heic",
    });
  });

  it("reads an avif brand as image/avif", async () => {
    expect(await classify({ "a.avif": ftypBytes("avif") }, "a.avif")).toEqual({
      kind: "image",
      mimeType: "image/avif",
    });
  });

  it("reads a jp2 signature box as image/jp2", async () => {
    expect(await classify({ "a.jp2": jp2Bytes() }, "a.jp2")).toEqual({
      kind: "image",
      mimeType: "image/jp2",
    });
  });
});

describe("text", () => {
  it("plain utf-8 is text", async () => {
    expect(await classify({ "a.ts": "export const a = 1;\n" }, "a.ts")).toEqual({ kind: "text" });
  });

  it("an empty file is text", async () => {
    expect(await classify({ a: "" }, "a")).toEqual({ kind: "text" });
  });

  it("a multi-byte character split at the sniff window stays text", async () => {
    const text = `${"a".repeat(4099)}€`;
    const root = await directory({ "a.txt": text });
    // The file is longer than the 4100-byte window, so the euro sign is cut in half.
    expect(Buffer.byteLength(text)).toBe(4102);
    expect(await classifyMediaFile(join(root, "a.txt"))).toEqual({ kind: "text" });
  });

  it("a log with a stray control byte is still text", async () => {
    const lines = Array.from({ length: 200 }, (_, index) => `line ${index} of the log`);
    const log = `${lines.slice(0, 100).join("\n")}\n${String.fromCharCode(0x07)}\n${lines.slice(100).join("\n")}\n`;
    expect(await classify({ "a.log": log }, "a.log")).toEqual({ kind: "text" });
  });

  it("utf-16 text is binary, because its bytes are not utf-8", async () => {
    expect(await classify({ "a.txt": Buffer.from("\ufeffhello", "utf16le") }, "a.txt")).toEqual({
      kind: "binary",
    });
  });
});

describe("binary", () => {
  it("a zip header is binary", async () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(32, 0x01)]);
    expect(await classify({ "a.zip": zip }, "a.zip")).toEqual({ kind: "binary" });
  });

  it("a file with NUL bytes is binary", async () => {
    expect(await classify({ "a.bin": Buffer.from([0x01, 0x00, 0x02, 0x03]) }, "a.bin")).toEqual({
      kind: "binary",
    });
  });

  it("a missing file rejects", async () => {
    const root = await directory({});
    await expect(classifyMediaFile(join(root, "nope.png"))).rejects.toThrow(/ENOENT/);
  });
});

describe("short files", () => {
  it("a truncated png signature is binary, not an image", async () => {
    expect(await classify({ "a.bin": Buffer.from([0x89, 0x50, 0x4e]) }, "a.bin")).toEqual({
      kind: "binary",
    });
  });
});
