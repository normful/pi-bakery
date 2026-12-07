/**
 * The read_media tool: images and other non-text media only, built on the built-in read tool so path
 * resolution, the model's resize profile, hints and result shapes stay identical to read.
 *
 * The built-in read tool decides image vs text by asking `operations.detectImageMimeType`: a mime
 * type takes the image path, null reads the file as text. read_media never returns null, so text
 * files cannot be read through it, and anything the built-in sniffer does not know is rasterized by
 * a local converter or rejected with a clear error.
 */

import { constants } from "node:fs";
import { access as fsAccess, readFile } from "node:fs/promises";
import {
  createReadToolDefinition,
  defineTool,
  type ReadOperations,
  type ReadToolDetails,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { CONVERTER_COMMANDS, convertToPng, type ConverterRunner } from "./convert.js";
import { classifyMediaFile } from "./detect.js";
import { mediaRenderers } from "./render.js";

const readMediaSchema = Type.Object({
  path: Type.String({
    description: "Path to the image or other media file (relative or absolute)",
  }),
});

/** What codemode scripts receive: the image block plus the note the model saw. */
const readMediaOutputSchema = Type.Object({
  type: Type.Literal("image"),
  data: Type.String(),
  mimeType: Type.String(),
  note: Type.String(),
});

/** Mime types the built-in read tool already handles, so their bytes reach processImage unchanged. */
const BUILT_IN_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/bmp",
]);

/**
 * Mime type label for a rasterized file whose format no signature identified. It only shapes the
 * model-facing hint ("Image converted from image/x-rasterized to image/png"), which is correct: the
 * file was a binary, not one of the named formats.
 */
const RASTERIZED_MIME_TYPE = "image/x-rasterized";

/** Model-facing text, kept short: it rides along on every request of the session. */
export const READ_MEDIA_DESCRIPTION = "Read an image or other media file; text files are rejected.";
export const PROMPT_SNIPPET = "Read images and other non-text media";
export const PROMPT_GUIDELINES = [
  "Use read_media only when the current model accepts image input.",
  "Use read for text files; read_media rejects them.",
];

export interface ReadMediaToolOptions {
  /** Runs a converter process; the extension passes `pi.exec`, tests pass a stub. */
  run: ConverterRunner;
}

/** Build the read_media tool definition. */
export function createReadMediaTool(
  options: ReadMediaToolOptions,
): ToolDefinition<typeof readMediaSchema, ReadToolDetails | undefined> {
  return defineTool({
    name: "read_media",
    label: "read_media",
    description: READ_MEDIA_DESCRIPTION,
    promptSnippet: PROMPT_SNIPPET,
    promptGuidelines: PROMPT_GUIDELINES,
    parameters: readMediaSchema,
    outputSchema: readMediaOutputSchema,
    constrainedSampling: { type: "json_schema", strict: "prefer" },
    annotations: { readOnlyHint: true },
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const model = ctx.model;
      // A returned error result, not a throw: codemode scripts see isError, the TUI keeps the
      // row, and the model gets one instruction instead of a retry loop.
      if (model && !model.input.includes("image")) {
        return {
          content: [
            {
              type: "text",
              text: `read_media needs a model with image input; ${model.id} does not accept images. Switch to a model that does, or read a text file with read.`,
            },
          ],
          details: { imageUnsupportedByModel: model.id },
          isError: true,
        };
      }

      const definition = createReadToolDefinition(ctx.cwd, {
        operations: createMediaOperations({
          signal,
          convert: (absolutePath) => convertToPng(absolutePath, { run: options.run, signal }),
        }),
      });
      return definition.execute(toolCallId, { path: params.path }, signal, onUpdate, ctx);
    },
    ...mediaRenderers,
  });
}

interface MediaOperationsOptions {
  convert: (absolutePath: string) => Promise<Buffer | undefined>;
  signal?: AbortSignal;
}

/**
 * Read operations for the built-in read tool: same file access, but every non-image is either grown
 * into an image or rejected, so the tool's text path is unreachable.
 */
function createMediaOperations(options: MediaOperationsOptions): ReadOperations {
  // Rasterized PNG bytes for the file being read. One file per call, so a single slot is enough.
  let convertedBytes: Buffer | undefined;
  return {
    access: (absolutePath) => fsAccess(absolutePath, constants.R_OK),
    readFile: (absolutePath) => Promise.resolve(convertedBytes ?? readFile(absolutePath)),
    async detectImageMimeType(absolutePath) {
      const classified = await classifyMediaFile(absolutePath);
      if (classified.kind === "text") {
        throw new Error(
          `${absolutePath} is a text file. read_media only reads images and other media; use read for text files.`,
        );
      }
      if (classified.kind === "image" && BUILT_IN_IMAGE_MIME_TYPES.has(classified.mimeType)) {
        return classified.mimeType;
      }

      convertedBytes = await options.convert(absolutePath);
      if (!convertedBytes) {
        const format = classified.kind === "image" ? classified.mimeType : "this file";
        throw new Error(
          `Could not decode ${format} (${absolutePath}) with ${CONVERTER_COMMANDS.join(", ")}. Convert it to png or jpeg first.`,
        );
      }
      return classified.kind === "image" ? classified.mimeType : RASTERIZED_MIME_TYPE;
    },
  };
}
