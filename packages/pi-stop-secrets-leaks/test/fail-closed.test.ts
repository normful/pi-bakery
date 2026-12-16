import { describe, expect, it, vi } from "vitest";
import { createStopSecretsLeaks, type StopSecretsDeps } from "../src/index.js";

const WITHHELD = "stop-secrets-leaks: output withheld; secret scan failed";

type Handler = (event: any, ctx: any) => Promise<any>;

function setup(overrides: Partial<StopSecretsDeps> = {}) {
  const handlers = new Map<string, Handler>();
  const pi = {
    on: vi.fn((event: string, handler: Handler) => {
      handlers.set(event, handler);
      return () => {};
    }),
    registerCommand: vi.fn(),
  };
  const ctx = {
    cwd: "/project",
    signal: undefined,
    ui: { notify: vi.fn() },
  };
  const deps: StopSecretsDeps = {
    isBetterleaksAvailable: vi.fn(async () => true),
    scanFiles: vi.fn(async () => []),
    scanEnv: vi.fn(async () => []),
    scanText: vi.fn(async () => []),
    configureScanTimeout: vi.fn((sec: number) => ({
      cliTimeoutSec: sec,
      subprocessTimeoutMs: (sec + 2) * 1000,
    })),
    ...overrides,
  };
  createStopSecretsLeaks(deps)(pi as any);
  return { handlers, ctx, deps };
}

async function start(handlers: Map<string, Handler>, ctx: any): Promise<void> {
  const onSessionStart = handlers.get("session_start");
  if (!onSessionStart) throw new Error("session_start handler not registered");
  await onSessionStart({}, ctx);
}

function toolResult(toolName: string, content: unknown, input: Record<string, unknown> = {}) {
  return {
    type: "tool_result",
    toolCallId: "call-1",
    toolName,
    input,
    content,
    isError: false,
    structuredContent: { output: "raw secret text" },
  };
}

describe("tool_result fail-closed behavior", () => {
  it("withholds text blocks when scanText fails", async () => {
    const scanText = vi.fn(async () => {
      throw new Error("betterleaks stdin failed (exit code 2): simulated failure");
    });
    const { handlers, ctx } = setup({ scanText });
    await start(handlers, ctx);
    const res = await handlers.get("tool_result")!(
      toolResult("bash", [{ type: "text", text: "deploy config:\nAPI_KEY=SECRETSECRETSECRET" }]),
      ctx,
    );
    expect(res).toEqual({ content: [{ type: "text", text: WITHHELD }] });
    expect(JSON.stringify(res)).not.toContain("SECRETSECRET");
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("secret scan failed; tool output withheld"),
      "warning",
    );
  });

  it("notifies on every failed tool result", async () => {
    const scanText = vi.fn(async () => {
      throw new Error("boom");
    });
    const { handlers, ctx } = setup({ scanText });
    await start(handlers, ctx);
    const evt = toolResult("bash", [{ type: "text", text: "some tool output" }]);
    await handlers.get("tool_result")!(evt, ctx);
    await handlers.get("tool_result")!(evt, ctx);
    expect(ctx.ui.notify).toHaveBeenCalledTimes(2);
  });

  it("withholds every text block and keeps images when a scan fails partway", async () => {
    const scanText = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("boom"));
    const image = { type: "image", data: "aW1hZ2U=", mimeType: "image/png" };
    const { handlers, ctx } = setup({ scanText });
    await start(handlers, ctx);
    const res = await handlers.get("tool_result")!(
      toolResult("bash", [
        { type: "text", text: "first output" },
        image,
        { type: "text", text: "second output" },
        { type: "text", text: "third output" },
      ]),
      ctx,
    );
    expect(scanText).toHaveBeenCalledTimes(2);
    expect(res.content).toEqual([
      { type: "text", text: WITHHELD },
      image,
      { type: "text", text: WITHHELD },
      { type: "text", text: WITHHELD },
    ]);
    expect(Object.keys(res)).toEqual(["content"]);
  });

  it("withholds text when the reactive file scan fails", async () => {
    const scanFiles = vi.fn(async (_cwd: string, targets?: string[]) => {
      if (targets?.length) {
        throw new Error("betterleaks dir notes.txt failed (exit code 1): FTL stat");
      }
      return [];
    });
    const scanText = vi.fn(async () => []);
    const { handlers, ctx } = setup({ scanFiles, scanText });
    await start(handlers, ctx);
    const res = await handlers.get("tool_result")!(
      toolResult("read", [{ type: "text", text: "file contents here" }], { path: "notes.txt" }),
      ctx,
    );
    expect(res).toEqual({ content: [{ type: "text", text: WITHHELD }] });
    expect(scanText).not.toHaveBeenCalled();
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("secret scan failed; tool output withheld"),
      "warning",
    );
  });

  it("returns undefined and does not notify when scans succeed", async () => {
    const { handlers, ctx } = setup();
    await start(handlers, ctx);
    const res = await handlers.get("tool_result")!(
      toolResult("bash", [{ type: "text", text: "some safe tool output" }]),
      ctx,
    );
    expect(res).toBeUndefined();
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("warns and disables redaction when the startup scan fails", async () => {
    const scanFiles = vi.fn(async () => {
      throw new Error("betterleaks dir failed (exit code 1): FTL stat");
    });
    const { handlers, ctx } = setup({ scanFiles });
    await start(handlers, ctx);
    const res = await handlers.get("tool_result")!(
      toolResult("bash", [{ type: "text", text: "some tool output" }]),
      ctx,
    );
    expect(res).toBeUndefined();
    expect(ctx.ui.notify).toHaveBeenCalledWith(expect.stringContaining("scan failed"), "warning");
  });
});
