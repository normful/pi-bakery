/**
 * TUI and HTML-export presentation for read_media: the call line, and the result as its note line
 * plus an image fallback when the terminal or the session does not show inline images.
 *
 * A tool registered under its own name cannot inherit the built-in read renderers, so these mirror
 * what read shows for an image result.
 */

import { isAbsolute, relative, resolve } from "node:path";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { ReadToolDetails, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { getCapabilities, getImageDimensions, imageFallback, Text } from "@earendil-works/pi-tui";

type MediaRenderers = Pick<
  ToolDefinition<any, ReadToolDetails | undefined>,
  "renderCall" | "renderResult"
>;
type MediaRenderArgs = { path?: unknown };
type MediaResult = { content: (TextContent | ImageContent)[]; details?: ReadToolDetails };
type MediaTheme = Parameters<NonNullable<MediaRenderers["renderResult"]>>[2];
type MediaRenderContext = Parameters<NonNullable<MediaRenderers["renderResult"]>>[3];

export const mediaRenderers: MediaRenderers = {
  renderCall(rawArgs, theme, context) {
    const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
    const path = displayPath((rawArgs as MediaRenderArgs | undefined)?.path, context.cwd);
    text.setText(
      `${theme.fg("toolTitle", theme.bold("read_media"))} ${theme.fg("accent", path)}`.trimEnd(),
    );
    return text;
  },
  renderResult(result, _options, theme, context) {
    const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
    text.setText(formatResult(result, theme, context));
    return text;
  },
};

function formatResult(result: MediaResult, theme: MediaTheme, context: MediaRenderContext): string {
  const note = result.content
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trimEnd();
  if (context.isError) return `\n${theme.fg("error", note)}`;

  const lines = note ? note.split("\n") : [];
  // Mirrors read: the image itself is drawn by the tool row, so only a terminal that cannot show
  // images (or a session that hides them) gets the fallback line.
  if (!getCapabilities().images || !context.showImages) {
    for (const block of result.content) {
      if (block.type !== "image") continue;
      const dimensions = getImageDimensions(block.data, block.mimeType) ?? undefined;
      lines.push(imageFallback(block.mimeType, dimensions));
    }
  }
  const unsupportedBy = result.details?.imageUnsupportedByModel;
  if (unsupportedBy) {
    lines.push(
      theme.fg(
        "warning",
        `[${unsupportedBy} does not support images; it saw a placeholder instead]`,
      ),
    );
  }
  return lines.length > 0 ? `\n${lines.join("\n")}` : "";
}

function displayPath(path: unknown, cwd: string): string {
  if (typeof path !== "string" || path.length === 0) return "";
  const absolute = isAbsolute(path) ? path : resolve(cwd, path);
  const relativePath = relative(cwd, absolute);
  return relativePath.length > 0 && !relativePath.startsWith("..") ? relativePath : absolute;
}
