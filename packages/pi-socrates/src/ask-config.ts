/**
 * Configuration: one JSON file in the agent directory, overridden per key by a
 * trusted project file.
 *
 *   <agent-dir>/pi-socrates.json     global   (normally ~/.pi/agent/pi-socrates.json)
 *   <cwd>/.pi/pi-socrates.json       project  (only after project trust)
 *
 * The project file is gated on trust because its prompt text reaches the model
 * verbatim, so an untrusted checkout could otherwise inject instructions.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";

export const CONFIG_FILENAME = "pi-socrates.json";

/** What the explain row returns when no config overrides it. */
export const DEFAULT_EXPLAIN_PROMPT =
  "I don't understand this question. Explain it from first principles as if I know nothing, then ask again with more thorough markdownCtx.";

export interface SocratesConfig {
  /** Text sent back when the user picks the explain row. */
  explainPrompt: string;
}

export interface ConfigSource {
  path: string;
  /** Keys this file actually supplied, so a partial project override is visible. */
  keys: string[];
}

export interface LoadedConfig {
  config: SocratesConfig;
  sources: ConfigSource[];
  warnings: string[];
}

export interface LoadConfigOptions {
  /** Session working directory; the project file is skipped when absent. */
  cwd?: string;
  /** The project file is read only when the project is trusted. */
  trusted?: boolean;
  /** Overridable so tests never read the real agent directory. */
  agentDir?: string;
}

const KEYS = ["explainPrompt"] as const;

export function defaultConfig(): SocratesConfig {
  return { explainPrompt: DEFAULT_EXPLAIN_PROMPT };
}

/** Resolved per call: `getAgentDir()` reads the environment at call time. */
export function globalConfigPath(agentDir: string = getAgentDir()): string {
  return join(agentDir, CONFIG_FILENAME);
}

export function projectConfigPath(cwd: string): string {
  return join(cwd, CONFIG_DIR_NAME, CONFIG_FILENAME);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readConfigFile(
  path: string,
): { values: Partial<SocratesConfig>; keys: string[]; warnings: string[] } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: `${path}: ${message}` };
  }
  if (!isPlainObject(raw)) return { error: `${path}: must contain a JSON object` };

  const warnings: string[] = [];
  const values: Partial<SocratesConfig> = {};
  const keys: string[] = [];

  const unknownKeys = Object.keys(raw).filter((key) => !(KEYS as readonly string[]).includes(key));
  if (unknownKeys.length > 0) {
    warnings.push(`${path}: unknown key(s) ignored: ${unknownKeys.join(", ")}`);
  }

  if (raw.explainPrompt !== undefined) {
    if (typeof raw.explainPrompt === "string" && raw.explainPrompt.trim().length > 0) {
      values.explainPrompt = raw.explainPrompt.trim();
      keys.push("explainPrompt");
    } else {
      warnings.push(`${path}: explainPrompt must be a non-empty string; ignored`);
    }
  }

  return { values, keys, warnings };
}

/**
 * Resolve the effective config: the global file first, then the keys the
 * project file actually supplies. An unreadable or malformed file is reported
 * and the defaults apply, so a broken config leaves a working tool.
 */
export function loadConfig(options: LoadConfigOptions): LoadedConfig {
  const config = defaultConfig();
  const sources: ConfigSource[] = [];
  const warnings: string[] = [];

  const files = [globalConfigPath(options.agentDir)];
  if (options.trusted && options.cwd) files.push(projectConfigPath(options.cwd));

  for (const path of files) {
    if (!existsSync(path)) continue;
    const result = readConfigFile(path);
    if ("error" in result) {
      warnings.push(result.error);
      continue;
    }
    warnings.push(...result.warnings);
    if (result.keys.length === 0) continue;
    Object.assign(config, result.values);
    sources.push({ path, keys: result.keys });
  }

  return { config, sources, warnings };
}
