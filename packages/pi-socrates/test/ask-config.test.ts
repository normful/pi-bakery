import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONFIG_FILENAME,
  DEFAULT_EXPLAIN_PROMPT,
  globalConfigPath,
  loadConfig,
  projectConfigPath,
} from "../src/ask-config.js";

function sandbox(): { agentDir: string; cwd: string } {
  const root = mkdtempSync(join(tmpdir(), "pi-socrates-config-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  return { agentDir, cwd };
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value));
}

describe("config paths", () => {
  it("resolves the global file inside the agent directory", () => {
    expect(globalConfigPath("/tmp/agent")).toBe(join("/tmp/agent", CONFIG_FILENAME));
  });

  it("resolves the project file under the pi config directory", () => {
    expect(projectConfigPath("/work/repo")).toBe(join("/work/repo", ".pi", CONFIG_FILENAME));
  });
});

describe("loadConfig", () => {
  it("falls back to the default prompt when no file exists", () => {
    const { agentDir, cwd } = sandbox();
    const loaded = loadConfig({ cwd, trusted: true, agentDir });

    expect(loaded.config).toEqual({ explainPrompt: DEFAULT_EXPLAIN_PROMPT });
    expect(loaded.sources).toEqual([]);
    expect(loaded.warnings).toEqual([]);
  });

  it("takes the prompt from the global file", () => {
    const { agentDir, cwd } = sandbox();
    writeJson(globalConfigPath(agentDir), { explainPrompt: "global wording" });

    const loaded = loadConfig({ cwd, trusted: false, agentDir });

    expect(loaded.config.explainPrompt).toBe("global wording");
    expect(loaded.sources).toEqual([{ path: globalConfigPath(agentDir), keys: ["explainPrompt"] }]);
  });

  it("overrides the global prompt from a trusted project file", () => {
    const { agentDir, cwd } = sandbox();
    writeJson(globalConfigPath(agentDir), { explainPrompt: "global wording" });
    writeJson(projectConfigPath(cwd), { explainPrompt: "project wording" });

    const loaded = loadConfig({ cwd, trusted: true, agentDir });

    expect(loaded.config.explainPrompt).toBe("project wording");
    expect(loaded.sources.map((source) => source.path)).toEqual([
      globalConfigPath(agentDir),
      projectConfigPath(cwd),
    ]);
  });

  it("ignores the project file when the project is not trusted", () => {
    const { agentDir, cwd } = sandbox();
    writeJson(projectConfigPath(cwd), { explainPrompt: "project wording" });

    const loaded = loadConfig({ cwd, trusted: false, agentDir });

    expect(loaded.config.explainPrompt).toBe(DEFAULT_EXPLAIN_PROMPT);
  });

  it("trims the configured prompt", () => {
    const { agentDir, cwd } = sandbox();
    writeJson(globalConfigPath(agentDir), { explainPrompt: "  padded wording  " });

    const loaded = loadConfig({ cwd, trusted: false, agentDir });

    expect(loaded.config.explainPrompt).toBe("padded wording");
  });

  it("warns about unknown keys and keeps the known ones", () => {
    const { agentDir, cwd } = sandbox();
    writeJson(globalConfigPath(agentDir), { explainPrompt: "wording", label: "ignored" });

    const loaded = loadConfig({ cwd, trusted: false, agentDir });

    expect(loaded.config.explainPrompt).toBe("wording");
    expect(loaded.warnings).toHaveLength(1);
    expect(loaded.warnings[0]).toContain("label");
  });

  it("falls back to the default for a non-string or blank prompt", () => {
    const { agentDir, cwd } = sandbox();

    writeJson(globalConfigPath(agentDir), { explainPrompt: 42 });
    const numeric = loadConfig({ cwd, trusted: false, agentDir });
    expect(numeric.config.explainPrompt).toBe(DEFAULT_EXPLAIN_PROMPT);
    expect(numeric.warnings[0]).toContain("non-empty string");

    writeJson(globalConfigPath(agentDir), { explainPrompt: "   " });
    const blank = loadConfig({ cwd, trusted: false, agentDir });
    expect(blank.config.explainPrompt).toBe(DEFAULT_EXPLAIN_PROMPT);
  });

  it("degrades to the defaults when a file cannot be parsed", () => {
    const { agentDir, cwd } = sandbox();

    writeFileSync(globalConfigPath(agentDir), "{ not json");
    const broken = loadConfig({ cwd, trusted: false, agentDir });
    expect(broken.config.explainPrompt).toBe(DEFAULT_EXPLAIN_PROMPT);
    expect(broken.warnings).toHaveLength(1);
    expect(broken.warnings[0]).toContain(CONFIG_FILENAME);

    writeJson(globalConfigPath(agentDir), ["not", "an", "object"]);
    const array = loadConfig({ cwd, trusted: false, agentDir });
    expect(array.config.explainPrompt).toBe(DEFAULT_EXPLAIN_PROMPT);
    expect(array.warnings[0]).toContain("JSON object");
  });
});
