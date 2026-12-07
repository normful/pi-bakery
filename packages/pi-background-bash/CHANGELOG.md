# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- A row that succeeded says nothing about its exit code: it reads `1.5s` alone, and the duration now comes first, so a failed call reads `1.5s · exit code 2` and a slow one `2m 3s · still running`. Durations are padded to one width, so the words of a column of rows line up under each other, and the model's progress text gets the same wording.
- A successful call no longer tells the model `exit 0 in 1.5s`: its text opens straight into the output, since `exit_code` already carries the code, while a failure still names itself and the signal that ended it.
- A call still running keeps a neutral background instead of taking the success green the moment it returns, since the row now draws its own box rather than letting the host pick one of three from whether the result is still streaming. `still running` is accent-colored rather than a warning, and an aborted call's words are red to match its background, so no row wears words and a background that disagree.
- A call that ran past a minute shows `2m 3s` and `1h 12m` instead of a duration in seconds that keeps growing (`123.4s`).

### Fixed

- A row restored from an earlier session, which carries no exit code, shows `exit code ?` in the muted color on a neutral background instead of claiming a failure it cannot know.
- A row's color and background now survive the codes that drop them to the terminal default. `chalk` and `kleur` close a color with `39` and a background with `49` rather than with a full reset, which the row did not recognise, so the rest of the line was drawn in the terminal's own colors instead of the row's. A reset that carries more than the reset — `\x1b[0;1m` — now keeps the rest of what the output asked for instead of losing it along with the reset.

## [0.2.0] - 2026-12-07

### Changed

- A tool row now stays a few lines tall however long the command or its output is. The command is cut to the row width, and a command written over several lines is counted (`bash · scan · 3 lines`) instead of spread across as many rows as it has; the output shows its first and last line with `⋮ N lines between`, so a 40-line run or a 1700-character script costs six rows instead of twenty-three or more. Expanding the row still shows the command with the lines it was written with, and every line of output.
- A command still running shows the first line of its log beside the latest one, and the count of what it leaves out, because the row re-reads the whole preview once a second while the five-line tail keeps feeding the model's progress text.
- The status line now reads `exit code 1 · 3.2s` rather than `exit 1 · 3.2s`, names the signal that killed the shell (`exit code 143 (SIGTERM) · 1.2s`), and no longer repeats the process-group id that the `stop` command already spells out.
- An aborted call is now an error result that keeps its output instead of a thrown message, so its row reads `aborted · 1.2s` with the same first-and-last preview as any other state.

### Fixed

- A tool row's output now sits on the same background as its title and status line. Every output line opened with a full reset, which cleared the background the row is drawn on, so the command's text showed on the terminal's own background while the rest of the row stayed tinted. The row's colors — background included — now reopen after each reset the output writes, and a line ends on the background so the row's own padding keeps it.

## [0.1.1] - 2026-12-06

### Fixed

- Output that carries color no longer shows the escape sequences themselves. The row renders the colors the command wrote, and the row's own color comes back after each of the output's resets, so a colored `git diff` reads as a colored diff; the model's copy of the same output is plain text. Cursor moves, erases, window titles and hyperlinks are dropped rather than shown.
- A line a command rewrote in place with a carriage return — a progress bar, for example — now shows only its last state in the row, since a terminal would have left only that. Every earlier state used to arrive in the row too. The model still reads the line as the command wrote it.

## [0.1.0] - 2026-12-06

### Added

- A `bash` tool that runs each command in a clean subshell and, when it outlives `async_after_ms` (default 120000), leaves it running in its own process group and answers with the process-group id, the log path, `tail -f`, and the command that stops the group. A finished command answers with its exit code and a head-and-tail preview of the output, kept whole in a log file. Anything left running is stopped when the session ends.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-background-bash
[0.2.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.2.0
[0.1.1]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.1.1
[0.1.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.1.0
