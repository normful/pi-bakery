/** Smoke test for the extension entry point: it registers read_media with its renderers. */

import { describe, expect, it } from "vitest";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import readMediaExtension from "../src/index.js";

describe("extension entry point", () => {
  it("registers read_media with renderers and an execute function", () => {
    const registered: ToolDefinition[] = [];
    const pi = {
      registerTool: (tool: ToolDefinition) => registered.push(tool),
    } as unknown as ExtensionAPI;

    readMediaExtension(pi);

    expect(registered).toHaveLength(1);
    const tool = registered[0] as ToolDefinition;
    expect(tool.name).toBe("read_media");
    // No exposure set means the default, "direct": declared to the model while active.
    expect(tool.exposure).toBeUndefined();
    expect(typeof tool.execute).toBe("function");
    expect(typeof tool.renderCall).toBe("function");
    expect(typeof tool.renderResult).toBe("function");
  });
});
