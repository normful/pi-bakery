/**
 * Builds what the two socrates scenes need outside the repo: a throwaway pi agent dir
 * and a small fixture project. Run it before either scene:
 *
 *   node screenshots/tools/seed-socrates-scene.mjs
 *
 * The agent dir is the user's own ~/.pi/agent minus the installed pi-socrates package,
 * because pi refuses to load the local source beside it (Tool "socrates" conflicts) and
 * the 0.2.x package would draw the old picker into the shot. Auth is copied, never read.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const AGENT_SRC = join(homedir(), ".pi", "agent");
const AGENT_DIR = "/private/tmp/shots/agent";
const APP_DIR = "/private/tmp/my-app";
const SESSIONS_DIR = "/private/tmp/shots/sessions";

// Linked, not copied: these are large and are not written during a run.
const LINKED_DIRS = [
  "agents",
  "aihubmix-cache",
  "config",
  "extensions",
  "git",
  "kendex",
  "memories",
  "npm",
  "prompts",
  "skills",
  "workflows",
];

function seedAgentDir() {
  if (existsSync(AGENT_DIR)) rmSync(AGENT_DIR, { recursive: true, force: true });
  mkdirSync(AGENT_DIR, { recursive: true });

  for (const name of LINKED_DIRS) {
    const source = join(AGENT_SRC, name);
    if (existsSync(source)) symlinkSync(source, join(AGENT_DIR, name));
  }

  // Files are copied because pi writes most of them during a run.
  for (const name of readdirSync(AGENT_SRC, { withFileTypes: true })) {
    if (!name.isFile() || name.name === ".DS_Store") continue;
    copyFileSync(join(AGENT_SRC, name.name), join(AGENT_DIR, name.name));
  }

  const settingsPath = join(AGENT_DIR, "settings.json");
  const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
  settings.packages = settings.packages.filter((entry) => entry !== "npm:@normful/pi-socrates");
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);

  return settings.packages.length;
}

function seedApp() {
  mkdirSync(APP_DIR, { recursive: true });
  writeFileSync(
    join(APP_DIR, "package.json"),
    `${JSON.stringify({ name: "my-app", version: "1.4.2", private: true, scripts: { test: "node --test" } }, null, 2)}\n`,
  );
  writeFileSync(
    join(APP_DIR, "CHANGELOG.md"),
    `# Changelog

## [Unreleased]

### Fixed

- Session cookie is dropped on the first refresh after login.

## [1.4.2] - 2026-11-28

### Changed

- Faster cold start.
`,
  );
  writeFileSync(join(APP_DIR, "README.md"), "# my-app\n\nSmall service. Run `npm test`.\n");
}

mkdirSync(SESSIONS_DIR, { recursive: true });
const packageCount = seedAgentDir();
seedApp();
console.log(`agent dir: ${AGENT_DIR} (${packageCount} packages, pi-socrates dropped)`);
console.log(`fixture:   ${APP_DIR}`);
