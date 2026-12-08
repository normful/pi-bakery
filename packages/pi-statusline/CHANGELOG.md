# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-08

### Changed

- The elapsed timer now updates every 250 ms instead of every 800 ms, and it no longer keeps the process alive when pi is idle.
- The elapsed timer now advances while the agent works. It used to freeze during long tool runs and while waiting for the first token, since the display only refreshed when something else asked for a frame.
- Live CPS is measured against the start of the current phase instead of the start of the whole message, so a long thinking block no longer suppresses the text output rate.
- Colors go through `theme.style()`, so terminals without truecolor get a mapped 256-color shade instead of raw RGB escapes.
- Context usage and cost refresh on `message_end` and `session_compact` as well as turn boundaries, so compaction no longer leaves the stale pre-compaction percentage on screen.
- The hash-colored directory and branch segments use the same path math as the built-in footer on Windows (`USERPROFILE`, backslash separators).

### Removed

- Local copies of event interfaces the host now exports, and the dead widget/footer dispose bookkeeping (`setWidget`/`setFooter` return `void`).

### Fixed

- The `Nc:Ni:1o` ratio showed `0i` on every cached session: `usage.input` is already the uncached portion, and the code subtracted cache reads and writes from it a second time.
- Cumulative cost and token totals now include cache-warm `usage` entries, tool-result usage, and compaction/branch-summary usage.
- A directory sharing the home prefix (`/Users/norman2` under `/Users/norman`) is no longer displayed as `~2`.
- Status texts other extensions publish with `ctx.ui.setStatus()` stay visible. They were dropped because this extension replaces the only footer that rendered them.
- The right-hand side of the footer is truncated instead of cut off when the terminal is narrow.

## [0.3.3] - 2026-10-01

Corrected a comment that claimed the host does not export the event types this extension mirrors. No behaviour change.

## [0.3.2] - 2026-10-01

Republished against the Pi 0.99.1 host packages. Nothing in the extension changed.

## [0.3.1] - 2026-08-08

### Changed

- Rewrote the package README for humans: added install instructions, a UI walkthrough of the above-editor and footer widgets, and a demo GIF plus a current screenshot, so new users can see what the status line shows before installing.

## [0.3.0] - 2026-07-21

## [0.2.0] - 2026-07-20

## [0.1.0] - 2026-07-17

### Added

- Initial release: replaces the default Pi TUI footer and adds an above-editor widget showing the working directory (hash-colored per path segment), git branch, active model and thinking level, context fill, token usage, live streaming CPS with per-phase breakdown, session cost, and cache/non-cache/output token ratio.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-statusline
[0.4.0]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.4.0
[0.3.3]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.3
[0.3.2]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.2
[0.3.1]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.1
[0.3.0]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.0
[0.2.0]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.2.0
[0.1.0]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.1.0
