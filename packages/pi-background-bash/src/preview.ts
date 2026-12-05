/**
 * Cuts a bash log into the first and last lines the model sees, and reports what was left out.
 */

import { open, stat } from "node:fs/promises";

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
    // A read that starts inside the file starts inside a line; that line is not the real one.
    if (start > 0) text = text.slice(text.indexOf("\n") + 1);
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
  return trimBrokenUtf8(Buffer.from(line).subarray(0, maxBytes).toString("utf8"));
}

function cutEnd(line: string, maxBytes: number): string {
  return trimBrokenUtf8(
    Buffer.from(line)
      .subarray(Buffer.byteLength(line) - maxBytes)
      .toString("utf8"),
  );
}

/** Drops the replacement characters left where a byte cut landed inside a multi-byte character. */
function trimBrokenUtf8(text: string): string {
  return text.replace(/^\uFFFD+/, "").replace(/\uFFFD+$/, "");
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Drops control characters that break terminals and string-width, keeping tab, newline and carriage
 * return. Same set as pi's own shell output sanitizer.
 */
function sanitize(text: string): string {
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFF9-\uFFFB]/g, "");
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

/** The preview as the model reads it: head, a marker for what was left out, then the tail. */
export function formatPreview(preview: LogPreview): string {
  if (!preview.truncated) return preview.head || "(no output)";
  const omitted =
    preview.omittedLines === undefined ? "..." : `... ${preview.omittedLines} lines omitted ...`;
  return [preview.head, omitted, preview.tail ?? ""].filter((part) => part.length > 0).join("\n");
}
