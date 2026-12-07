/**
 * Test fixtures for read_media: byte builders for the formats the sniffer must tell apart. PNG chunks
 * carry real CRCs because the image decoder validates them.
 */

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A valid 2x2 truecolour PNG; `animated` adds the acTL chunk that makes the built-in sniffer reject it. */
export function pngBytes(options?: { animated?: boolean }): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const rows = Buffer.concat([
    Buffer.from([0, 200, 30, 30, 200, 30, 30]),
    Buffer.from([0, 200, 30, 30, 200, 30, 30]),
  ]);
  const chunks = [chunk("IHDR", header)];
  if (options?.animated) chunks.push(chunk("acTL", Buffer.alloc(8)));
  chunks.push(chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat([PNG_SIGNATURE, ...chunks]);
}

export function tiffBytes(bigEndian = false): Buffer {
  const header = bigEndian
    ? Buffer.from([0x4d, 0x4d, 0x00, 0x2a])
    : Buffer.from([0x49, 0x49, 0x2a, 0x00]);
  return Buffer.concat([header, Buffer.alloc(64)]);
}

/** An ISO base media header: size, `ftyp`, major brand, minor version, compatible brand. */
export function ftypBytes(majorBrand: string, compatibleBrand = majorBrand): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(24);
  return Buffer.concat([
    size,
    Buffer.from("ftyp", "ascii"),
    Buffer.from(majorBrand, "ascii"),
    Buffer.alloc(4),
    Buffer.from(compatibleBrand, "ascii"),
  ]);
}

export function jp2Bytes(): Buffer {
  return Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x0c]),
    Buffer.from([0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
    Buffer.alloc(32),
  ]);
}

/** A fresh directory per test, with the given files written into it. */
export async function fixtureDir(files: Record<string, Buffer | string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "pi-read-media-test-"));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(directory, name), content);
  }
  return directory;
}
