# Screenshot capture

tuishot scenes for the four screenshots that `pi.image` in
`packages/pi-*/package.json` points at. `tuishot` spawns the real pi TUI under a
PTY, waits on rendered text rather than a sleep, types into it, and rasterizes
the captured cell grid.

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
| `socrates.toml`           | `../socrates.png`           | one real model call; nondeterministic |

## Path rules

A relative `command` program resolves against the scene file's directory, **not**
against the scene's `cwd`. `background-bash.toml`, whose `cwd` is the repo root,
failed with `screenshots/tools/node_modules/.bin/pi: No such file or directory`
until its program became absolute; the same relative form is what
`auto-suggest-skill.toml` and `parrot.toml` use, which is an earlier note in this
file claiming the opposite and worth re-checking before either is re-run.
Relative `cwd` and `output_dir` _do_ resolve from the scene file's directory, and
so do `command` _arguments_: `background-bash.toml` names
`packages/pi-background-bash/src/index.ts` relative to the repo root.

The `fallback_fonts` are host paths. macOS: Hack Nerd Font Mono plus
`/System/Library/Fonts/Apple Symbols.ttf`. Without them the bundled JetBrains
Mono renders pi's `⟐` thinking marker (U+27D0) and nvim's statusline icons as
tofu.

## Regenerating the parrot seed

    node seed-session.mjs /tmp/shots/seed/sessions/seed.jsonl "$PWD"

Regenerate before every parrot run: pi appends to the session file it is given,
so a used seed is no longer the expected shape. `/parrot` needs a prior assistant
message; this seeds one instead of paying for a model call.

## Regenerating the agent dir

`background-bash.toml` runs pi against `/tmp/shots-agent` rather than `~/.pi/agent`, because
`npm:@normful/pi-background-bash` is installed there: it registers `bash` on its own, and the
scene's `-e` copy of the same extension then fails as `Tool "bash" conflicts with …`, so the run
produces no row to photograph. Rebuild the copy after any change to `~/.pi/agent/settings.json`:

    ./agent-dir.py

It symlinks every entry of `~/.pi/agent` into the destination and writes pruned copies of
`settings.json` and `settings-extensions.json`, so auth, models, skills and the other installed
packages stay shared and only the `pi-background-bash` entries are gone.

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
- **`-e` with the rest of the extensions loaded** — this is the only scene that
  needs a model, so the provider extensions have to stay loaded; the agent dir is
  what leaves out the installed copy of this one extension.
- **`--thinking off`** — asked for, but the footer still reported `⟐ low` on every
  run, so the model's reasoning is in the transcript and the crop is what frames
  it.
- **`--system-prompt` in `background-bash.toml`** — asks for a one-sentence reply.
  The reply sits under the row, and every extra line of it pushes the row further
  down the grid.
- **`--session-dir`** — the runs are throwaway; this keeps them out of the real
  session store.
- **`size = "100x40"`** — at 30 rows the turn overflowed and the typed prompt
  scrolled off the top, which is exactly the row the wider crop is there to show.

## Verification

    file ../auto-suggest-skill.png ../background-bash.png ../parrot.png ../socrates.png

Expect 1744x904, 2064x864, 2064x1264 and 2264x864. Three traps:

- `--no-extensions` (and its short form `-ne`) looks like the clean way to keep
  startup warnings out of the transcript, and it is also the quick fix for the
  duplicate `bash` tool. It was tried for background-bash: the model still
  resolved (that provider is built in), but pi printed five "No models match
  pattern" warnings for the other configured models, and the shot showed them.
  Prune the agent dir instead.
- The socrates crop is anchored to the grid, not to the picker, so a re-run whose
  answer is longer or shorter moves the question block. Check the name of the
  selected option and the question before keeping the frame, and adjust `y`.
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
