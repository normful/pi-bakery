# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Every question offers a `Skip this question` row. A skip is reported as declined, never as an assumed answer: the answers block reads `(skipped)` and a trailing note names the declined questions and forbids assuming them. Skipping satisfies the Submit tab, a skipped multi-select question keeps no ticks, and the transcript row marks it `⊘`.
- Every question offers an `Explain this question` row. Picking it returns a request for a first-principles explanation and a re-ask instead of an answer; answers already given to the other questions are kept.
- `~/.pi/agent/pi-socrates.json` replaces that request with `explainPrompt`; a trusted project's `.pi/pi-socrates.json` overrides it per key.

### Changed

- `Skip this question` and `Explain this question` settle the question and move to the next one in multi-select questions too, where before only a single-select question advanced. A settled row is terminal: pressing it again does nothing, and answering the question is the only way to replace it. Advancing lands on the next unanswered question, otherwise on the Submit tab, and a question settled as an explain request is coloured in the tab strip.
- `Explain this question` draws in the theme's `syntaxVariable` colour in both pickers, so the two action rows no longer look identical; `Skip this question` stays dim, and the cursor still takes its usual accent.

### Fixed

- The transcript row no longer claims `0 questions` while the model is still forming the call: until the arguments arrive it reads `socrates question forming...` and shows no question title, so neither the count nor the title can flash a value the call does not have.
- An option labelled `Other (type your own)`, `Explain this question` or `Skip this question` is rejected with a clear message; such a label shadowed the picker's own row. The check compares the text the label would render as, so a padded, markdown-wrapped, or ` (Recommended)`-suffixed spelling is rejected too.

## [1.0.0] - 2026-12-08

### Breaking Changes

- Every key is a configurable keybinding. `socrates.cancel` (`ctrl+c`), `socrates.note` (`tab`), `socrates.clearNote` (`shift+tab`), `socrates.closeNote` (`escape`), and `socrates.tab.previous` / `socrates.tab.next` (`left` / `right`) are new; movement and confirm use Pi's `tui.select.*` actions. F6 and F7 are gone.
- The picker only runs in the interactive terminal UI. Other modes get an error result instead of a crash.
- Answers carry the model's labels untouched: a label that already ends with ` (Recommended)` is no longer stripped.

### Added

- `promptSnippet` and a `promptGuidelines` bullet, so the tool appears in the system prompt's available-tools list.
- Program status (OSC 7501) while the picker waits, naming the question or the question count.
- Custom rendering for the tool call and its answers, with `renderShell: "self"`; the row paints its own pending, success, and error background.
- A `★` marker for the recommended option, drawn outside the answer text.

### Changed

- Failure results set `isError: true` and tell the model how to fix the call.
- Aborting the run closes the picker and returns a cancelled answer instead of leaving the tool call pending.

### Fixed

- A failed call showed an empty error row instead of the failure message.
- The tool crashed under `--mode rpc`, where custom components are unavailable.
- Notes and options were lossy when a label itself ended with ` (Recommended)`.

## [0.2.1] - 2026-12-05

Rebuilt against Pi 1.8.0, whose `Markdown.render()` returns `readonly string[]`. Rendering behavior is unchanged.

## [0.2.0] - 2026-10-26

### Changed

- **Breaking:** The `socrates` tool is registered with `exposure: "model-only"`, so it is no longer callable from another tool through `ctx.executeTool()` — as a `codemode` script could. The model still sees and calls it directly while it is active.
- The `socrates` tool declares `executionMode: "sequential"`, so concurrent calls in one assistant message run one at a time instead of racing for the same terminal UI.
- The `socrates` tool declares `annotations: { readOnlyHint: true }`, so permission extensions can tell it changes nothing.

## [0.1.1] - 2026-10-01

### Changed

- `typebox` is now declared as a host-provided peer dependency rather than bundled, so Pi supplies its own copy and no longer logs a host-provided-dependency warning for this extension.

## [0.1.0] - 2026-09-20

### Added

- Structured `socrates` tool for asking the user questions with a single-select picker, multi-select and multi-question tab flows with a Submit review tab, and inline note editing.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-socrates
[1.0.0]: https://www.npmjs.com/package/@normful/pi-socrates/v/1.0.0
[0.2.1]: https://www.npmjs.com/package/@normful/pi-socrates/v/0.2.1
[0.2.0]: https://www.npmjs.com/package/@normful/pi-socrates/v/0.2.0
[0.1.1]: https://www.npmjs.com/package/@normful/pi-socrates/v/0.1.1
[0.1.0]: https://www.npmjs.com/package/@normful/pi-socrates/v/0.1.0
