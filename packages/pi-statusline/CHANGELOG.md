# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-11

### Added

- The footer shows the wall-clock time of the last LLM response (`22:12`, or `Dec 7 23:05` once it falls on an earlier day), so a chat left idle for hours reads as stale at a glance. The clock is seeded from the transcript when a session is resumed, and the footer repaints itself at midnight so the date appears without waiting for a keystroke.

## [0.3.4] - 2026-12-08

Cross-checked against the Pi 1.8.0 host APIs.

### Changed

- The elapsed timer shows hours and days instead of counting minutes without bound (`60m 0s`, `1440m 0s`), and no longer prints `1m 60s` at the minute boundary.
- The elapsed timer updates every 250 ms instead of 800 ms, and keeps moving during long tool runs and while waiting for the first token.
- Streaming characters-per-second reflects the current phase, so a long thinking block no longer drags the text output rate down.
- Context usage and cost refresh after every message and after compaction, not only at turn boundaries.
- Colors adapt to terminals without truecolor support instead of emitting raw RGB escapes.
- Paths and branch names display correctly on Windows.

### Fixed

- The `Nc:Ni:1o` token ratio no longer shows `0i` on cached sessions.
- Cost and token totals include cache-warming calls, tool results and compaction summaries, which were previously omitted.
- A directory that merely shares the home directory's prefix (such as `/Users/norman2` beside `/Users/norman`) no longer displays as `~2`.
- Status text published by other extensions stays visible; installing this extension no longer hides it.
- The right side of the footer truncates rather than disappearing on a narrow terminal.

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
[0.3.4]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.4
[0.3.3]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.3
[0.3.2]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.2
[0.3.1]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.1
[0.3.0]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.3.0
[0.2.0]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.2.0
[0.1.0]: https://www.npmjs.com/package/@normful/pi-statusline/v/0.1.0
