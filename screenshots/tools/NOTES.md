# Screenshot capture

tuishot scenes for the screenshots that `pi.image` in
`packages/pi-*/package.json` points at, plus the second pi-socrates shot in that
package's README. `tuishot` spawns the real pi TUI under a PTY, waits on rendered
text rather than a sleep, types into it, and rasterizes the captured cell grid.

    bunx @tuishot/cli@0.2.1 run <scene.toml>

Nothing is installed; the npm package carries prebuilt binaries for macOS and
Linux. Shots land in the parent directory (`output_dir = ".."`), overwriting the
committed PNGs.

## Scenes

| Scene                     | Produces                    | Depends on                            |
| ------------------------- | --------------------------- | ------------------------------------- |
| `auto-suggest-skill.toml` | `../auto-suggest-skill.png` | the real `~/.pi/agent` stats file     |
| `background-bash.toml`    | `../background-bash.png`    | one real model call; nondeterministic |
| `parrot.toml`             | `../parrot.png`             | a regenerated seed session (below)    |
| `socrates.toml`           | `../socrates.png`           | seeded fixture; one real model call   |
| `socrates-tabs.toml`      | `../socrates-tabs.png`      | seeded fixture; one real model call   |

## Path rules

A relative `command` program resolves against the scene file's directory, **not**
against the scene's `cwd`. `background-bash.toml`, whose `cwd` is the repo root,
failed with `screenshots/tools/node_modules/.bin/pi: No such file or directory`
until its program became absolute; the same relative form is what
`auto-suggest-skill.toml` and `parrot.toml` use, which is an earlier note in this
file claiming the opposite and worth re-checking before either is re-run.
Relative `cwd` and `output_dir` resolve from the scene file's directory.
`command` _arguments_ resolve from the resolved `cwd`, not from the scene file:
`socrates.toml` with `cwd = "/private/tmp/my-app"` failed on a relative
`-e packages/pi-socrates/src/index.ts` with
`Extension path does not exist: /private/tmp/my-app/packages/pi-socrates/src/index.ts`.
`background-bash.toml` gets away with a relative `-e` only because its `cwd`
is the repo root, which is where that path lives.

The `fallback_fonts` are host paths. macOS: Hack Nerd Font Mono plus
`/System/Library/Fonts/Apple Symbols.ttf`. Without them the bundled JetBrains
Mono renders pi's `⟐` thinking marker (U+27D0) and nvim's statusline icons as
tofu.

## Seeding the pi-socrates scenes

    node screenshots/tools/seed-socrates-scene.mjs

Writes two things the socrates scenes cannot get from the repo:

- `/private/tmp/shots/agent` — the user's `~/.pi/agent` with
  `npm:@normful/pi-socrates` removed from `settings.json.packages`. The installed
  0.2.x package and the local source cannot both load: pi exits with
  `Tool "socrates" conflicts with …/packages/pi-socrates/src/index.ts`. The dir is
  a copy of the top-level files and a symlink of the big subdirectories, so auth
  keeps working without touching `~/.pi/agent`.
- `/private/tmp/my-app` — an empty directory with `package.json`, `CHANGELOG.md`
  and `README.md`. Without a changelog the model fills the picker's context with
  guesses about an empty project.

`home = "/private/tmp"` in the scene is what makes the statusline print
`~/my-app`; the real home would print the abbreviated `/private/tmp/…` path.

## Regenerating the parrot seed

    node seed-session.mjs /tmp/shots/seed/sessions/seed.jsonl "$PWD"

Regenerate before every parrot run: pi appends to the session file it is given,
so a used seed is no longer the expected shape. `/parrot` needs a prior assistant
message; this seeds one instead of paying for a model call.

## Why each option is there

- **`--tui-mode fullscreen`** — in pi's default regular mode the footer sits at the
  cursor rather than the bottom of the grid, leaving dead rows in a tall capture.
- **`--offline`** — drops the "Update Available" banner and the AIHubMix model
  discovery warning. One local extension warning survives (a Jev consultation
  filter on this machine), so every scene crops above its region of interest.
- **`crop`** — in cells, `y` is 0-indexed, and it suppresses the `txt` output for
  that shot. `formats` carries no `txt` here for the same reason.
- **`scale = 2`** — 10x20 logical pixels per cell at scale 1; scale 2 matches the
  resolution of the other files in `screenshots/`.
- **`-e` without `--no-extensions`** — `pi-background-bash` is not installed
  globally, and it is the only scene that needs a model, so the provider
  extensions have to stay loaded.
- **`--thinking off`** — asked for, but the footer still reported `⟐ low` on every
  run, so the model's reasoning is in the transcript and the crop is what frames
  it.
- **`--system-prompt` in `background-bash.toml`** — asks for a one-sentence reply.
  The reply sits under the row, and every extra line of it pushes the row further
  down the grid. The two socrates scenes pin the question and markdownCtx to one
  line for the same reason: every extra line moves the picker's top border, and
  the crop is a fixed cell rectangle.
- **`--session-dir`** — the runs are throwaway; this keeps them out of the real
  session store.
- **`size = "100x40"`** — at 30 rows the turn overflowed and the typed prompt
  scrolled off the top, which is exactly the row the wider crop is there to show.
  Three calls scroll it off at 40 too, which the current frame accepts. Raising
  the grid to 48 to keep the prompt is not the fix: that run came back with the
  transcript in the top quarter and the rest of the grid flat grey.

## Verification

    file ../auto-suggest-skill.png ../background-bash.png ../parrot.png \
         ../socrates.png ../socrates-tabs.png

Expect 1744x904, 2064x864, 2064x1264, 2264x744 and 2264x624. Traps:

- `--no-extensions` (and its short form `-ne`) looks like the clean way to keep
  startup warnings out of the transcript. It was tried for background-bash: the
  model still resolved (that provider is built in), but pi printed five "No
  models match pattern" warnings for the other configured models and dropped the
  machine's statusline for the built-in one. Don't.
- The bash scene needs `npm:@normful/pi-background-bash` to stay out of
  `~/.pi/agent`. While it is installed, its copy registers `bash` and the scene's
  `-e` copy of the same source dies with `Tool "bash" conflicts with …`, so the
  run produces no row. `-ne` is not the fix (above); uninstall the package, or
  point the scene at a copy of the agent dir whose `settings.json` and
  `settings-extensions.json` leave that one package out.
- The socrates crop runs from the `~/my-app` row above the picker's top border
  down to the statusline. The picker is anchored to the statusline and grows
  upward, so `y` follows that run's own question, markdownCtx and option-row
  count: a one-line question and context with the six option rows (three answers,
  Other, Explain, Skip) is 17 rows and `y = 23`, and one extra context line moves
  `y` to 22. Both socrates scenes pin the question and context to one line in
  `--system-prompt` for that reason; measure the frame before keeping it rather
  than copying `y` from the previous run. The picker only draws when the model
  picks one of the seeded items, so a run that asks something else comes back
  without a picker at all.
- The background-bash crop is anchored to the top of the grid, and two things move
  the transcript under it. The model's reasoning between the prompt and the row
  measured 1 to 5 lines; eight would push the stop command out of the frame. And
  the `rpiv-pi: bundled agents need attention` box, which some extension draws,
  appears in roughly one run in five and shifts everything down eight rows, which
  is why the crop starts at row 0 rather than at the prompt. `crop` suppresses the
  `txt` output, so the way to read a frame back is a temporary second
  `shot = "<name>-check"` with no crop and `formats = ["png", "txt"]`; it captures
  the same frame, and its text shows what landed inside the crop.

## Alternatives considered

- **`/clear` to wipe the startup warning** — not a pi command; it is sent to the
  model as a prompt, which costs a turn and leaves the reply in the transcript.
- **herdr for the run half plus a separate renderer** — unnecessary, tuishot does
  both.
- **A node-pty harness** — the local node-pty path fails with `posix_spawnp
  failed` on this host.
