# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-06

### Added

- A `bash` tool that runs each command in a clean subshell and, when it outlives `async_after_ms` (default 120000), leaves it running in its own process group and answers with the process-group id, the log path, `tail -f`, and the command that stops the group. A finished command answers with its exit code and a head-and-tail preview of the output, kept whole in a log file. Anything left running is stopped when the session ends.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-background-bash
[0.1.0]: https://www.npmjs.com/package/@normful/pi-background-bash/v/0.1.0
