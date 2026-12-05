/**
 * Cuts a bash log into the first and last lines the caller sees — without formatting for the model,
 * with the output's own color for the row — and reports what was left out.
 */

import { open, stat } from "node:fs/promises";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

/** Lines kept at the start and at the end of a truncated preview. */
const PREVIEW_LINES = 400;
/** Bytes kept in the whole preview. */
const PREVIEW_BYTES = 50 * 1024;
/** Bytes kept per side, so one long line cannot use up the whole budget. */
const SIDE_BYTES = PREVIEW_BYTES / 2;
/** Files up to this size are read whole, which keeps the totals and the omitted count exact. */
const SCAN_BYTES = 8 * 1024 * 1024;
/** Bytes read from each end of a file larger than {@link SCAN_BYTES}. */
const CHUNK_BYTES = 64 * 1024;
/** Bytes read from the end for the live preview of a running command. */
const LIVE_READ_BYTES = 8 * 1024;

export interface LogPreview {
  /** First lines of the log, or the whole log when it fits. */
  head: string;
  /** Last lines of the log, only when the log is longer than the preview. */
  tail?: string;
  /** Whether the preview leaves anything out. */
  truncated: boolean;
  /** Lines the preview leaves out. Absent when the log was too large to count exactly. */
  omittedLines?: number;
  /** Lines in the log. Absent when the log was too large to count exactly. */
  totalLines?: number;
}

/**
 * The preview of a log file. An empty preview for a file that is missing or empty, so callers can
 * read a log while the command is still writing it.
 */
export async function readLogPreview(logPath: string): Promise<LogPreview> {
  const size = await fileSize(logPath);
  if (size === 0) return { head: "", truncated: false, omittedLines: 0, totalLines: 0 };
  if (size <= SCAN_BYTES) return previewWhole(await readText(logPath));
  return previewEnds(logPath, size);
}

/** The last `count` lines of a log, for the live view of a command that is still running. */
export async function readLogTail(logPath: string, count: number): Promise<string> {
  const size = await fileSize(logPath);
  if (size === 0) return "";
  const start = Math.max(0, size - LIVE_READ_BYTES);
  const handle = await open(logPath, "r");
  try {
    const buffer = Buffer.alloc(size - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    let text = sanitize(buffer.subarray(0, bytesRead).toString("utf8"));
    // A read that starts inside the file starts inside a line, and possibly inside a sequence.
    if (start > 0) text = afterFirstLine(text);
    return splitLines(text).slice(-count).join("\n");
  } finally {
    await handle.close();
  }
}

function previewWhole(text: string): LogPreview {
  const lines = splitLines(text);
  const whole = fitHead(lines, PREVIEW_LINES * 2, PREVIEW_BYTES);
  if (whole.count === lines.length) {
    return { head: whole.text, truncated: false, omittedLines: 0, totalLines: lines.length };
  }
  // Few short lines that still exceed the byte budget: one head view keeps every line once. A head
  // and a tail view would show the same lines twice.
  if (lines.length <= PREVIEW_LINES * 2) {
    return {
      head: whole.text,
      truncated: true,
      omittedLines: lines.length - whole.count,
      totalLines: lines.length,
    };
  }
  const head = fitHead(lines, PREVIEW_LINES, SIDE_BYTES);
  const tail = fitTail(lines, PREVIEW_LINES, SIDE_BYTES);
  return {
    head: head.text,
    tail: tail.text,
    truncated: true,
    omittedLines: lines.length - head.count - tail.count,
    totalLines: lines.length,
  };
}

async function previewEnds(logPath: string, size: number): Promise<LogPreview> {
  const handle = await open(logPath, "r");
  try {
    const headBuffer = Buffer.alloc(CHUNK_BYTES);
    const { bytesRead: headRead } = await handle.read(headBuffer, 0, CHUNK_BYTES, 0);
    const tailStart = Math.max(0, size - CHUNK_BYTES);
    const tailBuffer = Buffer.alloc(size - tailStart);
    const { bytesRead: tailRead } = await handle.read(tailBuffer, 0, tailBuffer.length, tailStart);

    const headLines = splitLines(sanitize(headBuffer.subarray(0, headRead).toString("utf8")));
    // The chunk ends inside a line unless it reached the end of the file.
    if (headRead === CHUNK_BYTES) headLines.pop();
    const tailLines = splitLines(sanitize(tailBuffer.subarray(0, tailRead).toString("utf8")));
    // The chunk starts inside a line unless it reached the start of the file.
    if (tailStart > 0) tailLines.shift();

    return {
      head: fitHead(headLines, PREVIEW_LINES, SIDE_BYTES).text,
      tail: fitTail(tailLines, PREVIEW_LINES, SIDE_BYTES).text,
      truncated: true,
    };
  } finally {
    await handle.close();
  }
}

interface FittedLines {
  text: string;
  count: number;
}

function fitHead(lines: string[], maxLines: number, maxBytes: number): FittedLines {
  const kept: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    if (kept.length >= maxLines) break;
    const lineBytes = Buffer.byteLength(line) + (kept.length > 0 ? 1 : 0);
    if (bytes + lineBytes > maxBytes) {
      if (kept.length === 0) return { text: cutStart(line, maxBytes), count: 1 };
      break;
    }
    kept.push(line);
    bytes += lineBytes;
  }
  return { text: kept.join("\n"), count: kept.length };
}

function fitTail(lines: string[], maxLines: number, maxBytes: number): FittedLines {
  const kept: string[] = [];
  let bytes = 0;
  for (let index = lines.length - 1; index >= 0; index--) {
    if (kept.length >= maxLines) break;
    const line = lines[index];
    const lineBytes = Buffer.byteLength(line) + (kept.length > 0 ? 1 : 0);
    if (bytes + lineBytes > maxBytes) {
      if (kept.length === 0) return { text: cutEnd(line, maxBytes), count: 1 };
      break;
    }
    kept.unshift(line);
    bytes += lineBytes;
  }
  return { text: kept.join("\n"), count: kept.length };
}

function cutStart(line: string, maxBytes: number): string {
  let cut = 0;
  for (const point of cutPoints(line)) {
    if (point.bytes > maxBytes) break;
    cut = point.index;
  }
  return line.slice(0, cut);
}

function cutEnd(line: string, maxBytes: number): string {
  const points = cutPoints(line);
  const total = points[points.length - 1]?.bytes ?? 0;
  for (const point of points) {
    if (total - point.bytes <= maxBytes) return line.slice(point.index);
  }
  return line;
}

/** A cut offset into one line, with the bytes before it. */
interface CutPoint {
  index: number;
  bytes: number;
}

/**
 * The offsets of `line` where a cut leaves whole escape sequences and whole characters on both
 * sides, so a cut never leaves half a sequence or half a character behind.
 */
function cutPoints(line: string): CutPoint[] {
  const points: CutPoint[] = [{ index: 0, bytes: 0 }];
  let index = 0;
  let bytes = 0;
  while (index < line.length) {
    const step = unitLength(line, index);
    bytes += unitBytes(line, index, step);
    index += step;
    points.push({ index, bytes });
  }
  return points;
}

/** The length of the escape sequence or character at `index`: one whole unit of a line. */
function unitLength(line: string, index: number): number {
  const escape = escapeAt(line, index);
  if (escape !== undefined) return escape.length;
  return (line.codePointAt(index) ?? 0) > 0xffff ? 2 : 1;
}

/** The UTF-8 bytes of the `step`-long unit at `index`, counted without reading the text. */
function unitBytes(line: string, index: number, step: number): number {
  const code = line.charCodeAt(index);
  if (step === 1) return code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
  // An escape sequence is ASCII, and a step of two over a wide character is a surrogate pair.
  return code === 0x1b ? step : 4;
}

/**
 * What follows the first newline of a read that began inside a line. A read of one long line has no
 * newline to cut at, so the remains of the color sequence it started in are dropped instead.
 */
function afterFirstLine(text: string): string {
  const newline = text.indexOf("\n");
  if (newline !== -1) return text.slice(newline + 1);
  return text.replace(/^[0-9;:]*m/, "");
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Drops the terminal control that would corrupt the row or read as junk, keeping color and style
 * (SGR) sequences so the row can show the output in the colors it wrote. Every other escape —
 * cursor moves, erases, window titles, hyperlinks — goes with the text it would have styled. An
 * escape the log cut short goes with the rest of its line, which is where the sequence would have
 * ended.
 */
function sanitize(text: string): string {
  if (!text.includes("\x1b")) return dropControl(text);
  let kept = "";
  let plain = 0;
  let index = 0;
  while (index < text.length) {
    if (text.charCodeAt(index) !== 0x1b) {
      index++;
      continue;
    }
    kept += dropControl(text.slice(plain, index));
    const escape = escapeAt(text, index);
    if (escape === undefined) {
      const newline = text.indexOf("\n", index);
      index = newline === -1 ? text.length : newline;
    } else {
      if (escape.sgr) kept += text.slice(index, index + escape.length);
      index += escape.length;
    }
    plain = index;
  }
  return kept + dropControl(text.slice(plain));
}

/**
 * Drops control characters that break terminals and string-width, keeping tab, newline and carriage
 * return. Same set as pi's own shell output sanitizer.
 */
function dropControl(text: string): string {
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFF9-\uFFFB]/g, "");
}

/**
 * The escape sequence starting at `index` and its length, and whether it is a color or style (SGR)
 * sequence. Undefined when no whole sequence starts there.
 */
function escapeAt(text: string, index: number): { length: number; sgr: boolean } | undefined {
  if (text.charCodeAt(index) !== 0x1b) return undefined;
  const kind = text[index + 1];
  // CSI: parameter bytes, then one final byte. Only `m` colors or styles anything.
  if (kind === "[") {
    for (let i = index + 2; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code >= 0x40 && code <= 0x7e) return { length: i + 1 - index, sgr: code === 0x6d };
      if (code < 0x20 || code > 0x3f) return undefined;
    }
    return undefined;
  }
  // OSC, APC, PM and DCS: text up to a BEL or a string terminator. Never styled, so never kept.
  if (kind === "]" || kind === "_" || kind === "^" || kind === "P") {
    for (let i = index + 2; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code === 0x0a) return undefined;
      if (code === 0x07) return { length: i + 1 - index, sgr: false };
      if (code === 0x1b && text[i + 1] === "\\") return { length: i + 2 - index, sgr: false };
    }
    return undefined;
  }
  // Any other escape: intermediate bytes, then one final byte, as in a character set designation.
  for (let i = index + 1; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x2f) continue;
    if (code >= 0x30 && code <= 0x7e) return { length: i + 1 - index, sgr: false };
    return undefined;
  }
  return undefined;
}

async function fileSize(logPath: string): Promise<number> {
  try {
    return (await stat(logPath)).size;
  } catch {
    return 0;
  }
}

async function readText(logPath: string): Promise<string> {
  const handle = await open(logPath, "r");
  try {
    return sanitize(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
}

/** The text without the formatting the row shows in color, as the model reads it. */
export function stripFormatting(text: string): string {
  return stripTerminalSequences(text);
}

/**
 * The preview as the row shows it: head, a marker for what was left out, then the tail, in the
 * colors the command wrote. Strip it with {@link stripFormatting} before handing it to the model.
 */
export function formatPreview(preview: LogPreview): string {
  if (!preview.truncated) return preview.head || "(no output)";
  const omitted =
    preview.omittedLines === undefined ? "..." : `... ${preview.omittedLines} lines omitted ...`;
  return [preview.head, omitted, preview.tail ?? ""].filter((part) => part.length > 0).join("\n");
}
