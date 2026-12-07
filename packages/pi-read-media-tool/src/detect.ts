/**
 * Content sniffing for read_media: which media mime type a file's leading bytes identify, and
 * whether the file is plain text, which read_media must reject instead of reading as text.
 */

import { open } from "node:fs/promises";
import { detectSupportedImageMimeTypeFromFile } from "@earendil-works/pi-coding-agent";

/** Bytes read for signature checks: the same window the built-in read tool sniffs. */
const SIGNATURE_BYTES = 4100;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JP2_SIGNATURE = [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a];
const ICO_SIGNATURE = [0x00, 0x00, 0x01, 0x00];
/** Classic TIFF in either byte order, and BigTIFF little-endian. */
const TIFF_SIGNATURES = [
  [0x49, 0x49, 0x2a, 0x00],
  [0x4d, 0x4d, 0x00, 0x2a],
  [0x49, 0x49, 0x2b, 0x00],
];

/** HEIC/HEIF brands that Apple cameras and phones write, including the generic mif1 wrapper. */
const HEIC_BRANDS = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);
const AVIF_BRANDS = new Set(["avif", "avis"]);

/**
 * What a file is: an image (with the mime type its bytes identify), a non-text binary that no
 * signature recognises, or plain text. read_media converts images, rasterizes binaries, and rejects
 * text.
 */
export type MediaClassification =
  | { kind: "image"; mimeType: string }
  | { kind: "binary" }
  | { kind: "text" };

/**
 * Classify a file by content. The built-in sniffer decides first, so jpeg/png/gif/webp/bmp behave
 * exactly as they do in read; the extra signatures cover formats only a local converter can decode.
 */
export async function classifyMediaFile(filePath: string): Promise<MediaClassification> {
  const builtIn = await detectSupportedImageMimeTypeFromFile(filePath);
  if (builtIn) return { kind: "image", mimeType: builtIn };

  const head = await readHead(filePath, SIGNATURE_BYTES);
  const extra = detectExtraSignature(head);
  if (extra) return { kind: "image", mimeType: extra };

  return isPlainText(head) ? { kind: "text" } : { kind: "binary" };
}

async function readHead(filePath: string, length: number): Promise<Uint8Array> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Formats the built-in sniffer rejects but a local converter decodes. Reached only after the
 * built-in sniffer returned null, so a bare PNG signature here is an animated or malformed PNG.
 */
function detectExtraSignature(head: Uint8Array): string | undefined {
  if (TIFF_SIGNATURES.some((signature) => startsWith(head, signature))) return "image/tiff";
  if (startsWith(head, JP2_SIGNATURE)) return "image/jp2";
  if (startsWith(head, PNG_SIGNATURE)) return "image/apng";
  if (startsWith(head, ICO_SIGNATURE)) return "image/x-icon";
  if (isPnm(head)) return "image/x-portable-anymap";
  return detectIsoMediaMimeType(head);
}

/** ISO base media brands: HEIC and AVIF share the ftyp box layout and differ only in brand. */
function detectIsoMediaMimeType(head: Uint8Array): string | undefined {
  if (!startsWithAscii(head, 4, "ftyp")) return undefined;
  const boxSize = readUint32BE(head, 0);
  const end = Math.min(boxSize || head.length, head.length);
  const brands: string[] = [];
  for (let offset = 8; offset + 4 <= end; offset += offset === 8 ? 8 : 4) {
    brands.push(asciiAt(head, offset, 4));
  }
  if (brands.some((brand) => AVIF_BRANDS.has(brand))) return "image/avif";
  if (brands.some((brand) => HEIC_BRANDS.has(brand))) return "image/heic";
  return undefined;
}

function isPnm(head: Uint8Array): boolean {
  if (head[0] !== 0x50) return false;
  const kind = head[1];
  if (kind === undefined || kind < 0x31 || kind > 0x36) return false;
  const separator = head[2];
  return (
    separator === undefined ||
    separator === 0x20 ||
    separator === 0x09 ||
    separator === 0x0a ||
    separator === 0x0d
  );
}

/** Control bytes a text file may contain: tab, line and page breaks, and the ANSI escape of logs. */
const TEXT_CONTROL_BYTES = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b]);

/** Share of control bytes above which a file is treated as binary. */
const MAX_CONTROL_SHARE = 0.05;

/**
 * Text is what the model can read as text: valid UTF-8, no NUL bytes, and control bytes only in the
 * small set a text file uses. A single stray control byte in a log stays text; a header of control
 * bytes from a binary that happens to be valid UTF-8 does not. Stream mode tolerates a multi-byte
 * character split at the end of the sniffed window.
 */
function isPlainText(head: Uint8Array): boolean {
  if (head.length === 0) return true;
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
  } catch {
    return false;
  }
  let controlBytes = 0;
  for (const byte of head) {
    if (byte < 0x20 && !TEXT_CONTROL_BYTES.has(byte)) controlBytes++;
  }
  return controlBytes / head.length <= MAX_CONTROL_SHARE;
}

function readUint32BE(buffer: Uint8Array, offset: number): number {
  return (
    (buffer[offset] ?? 0) * 0x1000000 +
    ((buffer[offset + 1] ?? 0) << 16) +
    ((buffer[offset + 2] ?? 0) << 8) +
    (buffer[offset + 3] ?? 0)
  );
}

function asciiAt(buffer: Uint8Array, offset: number, length: number): string {
  let text = "";
  for (let index = 0; index < length; index++) {
    text += String.fromCharCode(buffer[offset + index] ?? 0);
  }
  return text;
}

function startsWith(buffer: Uint8Array, bytes: readonly number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

function startsWithAscii(buffer: Uint8Array, offset: number, text: string): boolean {
  if (buffer.length < offset + text.length) return false;
  for (let index = 0; index < text.length; index++) {
    if (buffer[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}
