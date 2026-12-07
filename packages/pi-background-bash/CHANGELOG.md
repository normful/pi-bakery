# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-07

### Changed

- Logs live under `/tmp/pb/<session>/` rather than the system temp directory, and the session directory is eight hex characters of a hash instead of the whole session id, so a log path is 34 characters where it used to be 111: `/tmp/pb/7c1e4a02/3-check-build.log`. Every result that points at a log carries that path to the model, and every call the model writes with it repeats it, so the 44 characters of macOS's per-user `$TMPDIR` and the 28 of a UUIDv7 were the most expensive part of the answer. The directory is created `0700`, because `/tmp` is world-writable where `$TMPDIR` is private to the user. `PI_BASH_LOG_DIR` moves the root.
- A result that points at the log now names the file and stops there (`log: <path>`). A ready-made `tail -f <path>` line used to follow it, repeating a path the line above already gave, and for a finished command `-f` is the one verb that cannot work: following a log nothing will ever append to again never exits, so a model that ran it waited out `async_after_ms` and got a `still running` result for a command that had already ended. The `tail_command` field stays in the structured output, which no prompt pays for, and the guideline now says `log` where it said `tail`.

## [0.3.0] - 2026-12-07

### Changed

- A command written over several lines is joined into the one row the collapsed call shows with `;` between the lines that need one, so that row is still a command a shell would run: `for i in 1 2 3; do; echo "tick $i"; sleep 300; done`. The lines used to be joined with a bare space, which dropped every separator and left the four-line loop reading `for i in 1 2 3; do echo "tick $i" sleep 300 done`. A line that ends in `|`, `&&`, `\` or `;` already continues the command, so it takes a space instead.
- A row colors its command as shell rather than muting it, and no longer puts a `$ ` prompt in front. Keywords, builtins, strings and variables take the theme's syntax colors, the same ones the host gives a file it reads or writes, so a loop or a pipeline reads as what it does. The `$ ` is gone because the row's own title already says `bash`, and a transcript prompt in front of a command the model wrote read as if a shell had echoed it.

## [0.2.0] - 2026-12-07

### Changed

- A tool row now stays a few lines tall however long the command or its output is. The command is cut to the row width, and a command written over several lines is counted (`bash · scan · 3 lines`) instead of spread across as many rows as it has; the output shows its first and last line with `⋮ N lines between`, so a 40-line run or a 1700-character script costs six rows instead of twenty-three or more. Expanding the row still shows the command with the lines it was written with, and every line of output.
- A command still running shows the first line of its log beside the latest one, and the count of what it leaves out, because the row re-reads the whole preview once a second while the five-line tail keeps feeding the model's progress text.
- A row now leads with its duration: `1.5s` for a clean exit, `1.5s · exit code 2` when it failed, `2m 3s · still running` while it runs in the background, and `0.4s · aborted` for a call the caller stopped. A clean exit names no exit code, since the row's own background already carries the success, while a failure still names the signal that killed the shell (`1.5s · exit code 143 (SIGTERM)`) and the `stop` command keeps the process-group id out of the status line.
- The row draws its own box instead of the host's, so a call left running keeps a neutral background rather than taking the success green the moment it returns. `still running` is accent-colored and an aborted call's words are red to match its background, so no row wears words and a background that disagree.
- An aborted call is now an error result that keeps its output instead of a thrown message, so its output stays readable and its preview shows the same first-and-last lines as any other state.
- A successful call's text for the model opens straight into the output rather than `exit 0 in 1.5s`, since `exit_code` already carries the code; a failure still names itself and the signal that ended it.
- A call that ran past a minute shows `2m 3s` and `1h 12m` instead of a duration in seconds that keeps growing (`123.4s`), in the row and in the model's progress text.

### Fixed

- A row restored from an earlier session, which carries no exit code, shows `exit code ?` in the muted color on a neutral background instead of claiming a failure it cannot know.
- A row's color and background now survive the codes that drop them to the terminal default. `chalk` and `kleur` close a color with `39` and a background with `49` rather than with a full reset, which the row did not recognise, so the rest of the line was drawn in the terminal's own colors instead of the row's. A reset that carries more than the reset (`\x1b[0;1m`) now keeps the rest of what the output asked for instead of losing it along with the reset.
- A tool row's output now sits on the same background as its title and status line. Every output line opened with a full reset, which cleared the background the row is drawn on, so the command's text showed on the terminal's own background while the rest of the row stayed tinted. The row's colors, background included, now reopen after each reset the output writes, and a line ends on the background so the row's own padding keeps it.

## [0.1.1] - 2026-12-06

### Fixed

- Output that carries color no longer shows the escape sequences themselves. The row renders the colors the command wrote, and the row's own color comes back after each of the output's resets, so a colored `git diff` reads as a colored diff; the model's copy of the same output is plain text. Cursor moves, erases, window titles and hyperlinks are dropped rather than shown.
- A line a command rewrote in place with a carriage return — a progress bar, for example — now shows only its last state in the row, since a terminal would have left only that. Every earlier state used to arrive in the row too. The model still reads the line as the command wrote it.

## [0.1.0] - 2026-12-06

### Added

- A `bash` tool that runs each command in a clean subshell and, when it outlives `async_after_ms` (default 120000), leaves it running in its own process group and answers with the process-group id, the log path, `tail -f`, and the command that stops the group. A finished command answers with its exit code and a head-and-tail preview of the output, kept whole in a log file. Anything left running is stopped when the session ends.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-background-bash
[0.4.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.4.0
[0.3.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.3.0
[0.2.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.2.0
[0.1.1]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.1.1
[0.1.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.1.0
