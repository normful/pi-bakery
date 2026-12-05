# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.1] - 2026-12-06

### Fixed

- Output that carries color no longer shows the escape sequences themselves. The row renders the colors the command wrote, and the row's own color comes back after each of the output's resets, so a colored `git diff` reads as a colored diff; the model's copy of the same output is plain text. Cursor moves, erases, window titles and hyperlinks are dropped rather than shown.
- A line a command rewrote in place with a carriage return — a progress bar, for example — now shows only its last state in the row, since a terminal would have left only that. Every earlier state used to arrive in the row too. The model still reads the line as the command wrote it.

## [0.1.0] - 2026-12-06

### Added

- A `bash` tool that runs each command in a clean subshell and, when it outlives `async_after_ms` (default 120000), leaves it running in its own process group and answers with the process-group id, the log path, `tail -f`, and the command that stops the group. A finished command answers with its exit code and a head-and-tail preview of the output, kept whole in a log file. Anything left running is stopped when the session ends.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-background-bash
[0.1.1]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.1.1
[0.1.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.1.0
