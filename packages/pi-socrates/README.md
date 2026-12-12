# @normful/pi-socrates

When Pi needs your input, it asks with an interactive picker instead of making you type a free-form reply.

<p align="center">
  <img src="https://media.githubusercontent.com/media/normful/pi-bakery/main/screenshots/socrates.png" alt="pi-socrates screenshot" width="800">
</p>

## Installation

```bash
pi install npm:@normful/pi-socrates
```

## What you see

One question shows a quick picker. Multiple questions show tabs with a Submit tab to review everything before sending.

<p align="center">
  <img src="https://media.githubusercontent.com/media/normful/pi-bakery/main/screenshots/socrates-tabs.png" alt="pi-socrates tabs and Submit review" width="800">
</p>

Pi's suggestion is marked `★` and `(Recommended)`. Pick any option, or pick `Other` to type your own answer. Notes attach to any option.

Every question also offers `Explain this question`, which sends a request for a first-principles explanation and a re-ask instead of an answer, and `Skip this question`, which declines the question so Pi proceeds without assuming an answer. Submit accepts a skipped question.

Either row settles that question and moves to the next one, multi-choice questions included, and a settled row stays settled: answer the question to replace it.

While the picker waits, terminals that implement [program status](https://www.superlogical.com/rex/docs/build/program-status) show Pi as blocked on the question.

## Keyboard shortcuts

| Action                     | Default          | Keybinding id                                 |
| -------------------------- | ---------------- | --------------------------------------------- |
| Cancel the questions       | `Ctrl+C`         | `socrates.cancel`                             |
| Clear the note text        | `Shift+Tab`      | `socrates.clearNote`                          |
| Stop editing the note      | `Esc`            | `socrates.closeNote`                          |
| Move between options       | `Up` / `Down`    | `tui.select.up` / `tui.select.down`           |
| Next / previous question   | `Right` / `Left` | `socrates.tab.next` / `socrates.tab.previous` |
| Note on the current option | `Tab`            | `socrates.note`                               |
| Select, toggle, or submit  | `Enter`          | `tui.select.confirm`                          |

Rebind any of them in `~/.pi/agent/keybindings.json`.

## Configuration

`Explain this question` sends a fixed request. Override its text in `~/.pi/agent/pi-socrates.json`:

```json
{
  "explainPrompt": "Explain this question from first principles, then ask me again with more markdownCtx."
}
```

A trusted project's `.pi/pi-socrates.json` overrides it per key.

## Credits

Forked from [devkade/pi-ask-tool](https://github.com/devkade/pi-ask-tool).
