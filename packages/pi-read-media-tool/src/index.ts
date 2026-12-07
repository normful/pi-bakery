/**
 * read_media extension: a tool that reads images and other media files, never text, by delegating to
 * the built-in read tool. Built-in read keeps its own image handling; read_media exists so images can
 * be read without a text read ever being the answer.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createReadMediaTool } from "./tool.js";

export default function readMediaExtension(pi: ExtensionAPI) {
  pi.registerTool(
    createReadMediaTool({
      run: (command, args, options) => pi.exec(command, args, options),
    }),
  );
}
