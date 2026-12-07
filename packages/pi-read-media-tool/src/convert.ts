/**
 * Rasterizes media the built-in image handling cannot decode (HEIC, AVIF, JPEG 2000, animated PNG,
 * and anything else a local tool knows) into PNG bytes, by running the first converter that works:
 * sips, then ImageMagick, then ffmpeg.
 */

import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** One converter process, as `pi.exec` reports it. */
export interface ConverterRun {
  code: number | undefined;
  stdout: string;
  stderr: string;
}

/**
 * Runs a converter. Injected so the extension passes `pi.exec` and tests pass a fake; a rejected
 * promise means the command could not run at all, which is not a conversion failure.
 */
export type ConverterRunner = (
  command: string,
  args: string[],
  options: { signal?: AbortSignal; timeout: number },
) => Promise<ConverterRun>;

interface Converter {
  command: string;
  args: (inputPath: string, outputPath: string) => string[];
}

/** Tried in order. sips is always installed on macOS; ImageMagick and ffmpeg cover the rest. */
const CONVERTERS: readonly Converter[] = [
  { command: "sips", args: (input, output) => ["-s", "format", "png", input, "--out", output] },
  { command: "magick", args: (input, output) => [input, `png:${output}`] },
  {
    command: "ffmpeg",
    args: (input, output) => ["-v", "error", "-y", "-i", input, "-frames:v", "1", output],
  },
];

/** Names for the error message when every converter fails. */
export const CONVERTER_COMMANDS: readonly string[] = CONVERTERS.map(
  (converter) => converter.command,
);

const CONVERT_TIMEOUT_MS = 15_000;

export interface ConvertOptions {
  run: ConverterRunner;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Convert a media file to PNG bytes, or return undefined when no converter produces output. The
 * temporary directory is removed on every path, including abort and converter failure.
 */
export async function convertToPng(
  inputPath: string,
  options: ConvertOptions,
): Promise<Buffer | undefined> {
  const timeout = options.timeoutMs ?? CONVERT_TIMEOUT_MS;
  const directory = await mkdtemp(join(tmpdir(), "pi-read-media-"));
  const outputPath = join(directory, "converted.png");
  try {
    for (const converter of CONVERTERS) {
      if (options.signal?.aborted) throw new Error("Operation aborted");
      // A converter that fails after writing part of its output must not leave it for the next one.
      await rm(outputPath, { force: true });
      try {
        const result = await options.run(converter.command, converter.args(inputPath, outputPath), {
          signal: options.signal,
          timeout,
        });
        if (result.code !== 0) continue;
      } catch {
        continue;
      }
      const size = await stat(outputPath).then(
        (stats) => stats.size,
        () => 0,
      );
      if (size === 0) continue;
      return await readFile(outputPath);
    }
    return undefined;
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
