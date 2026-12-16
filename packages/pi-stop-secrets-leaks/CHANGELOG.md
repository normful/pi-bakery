# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Tool result text is now withheld with a warning when a betterleaks scan fails, instead of reaching the model unredacted ([#75](https://github.com/normful/pi-bakery/issues/75)).
- Pi no longer exits with an uncaught `EPIPE` when betterleaks exits or closes stdin before reading a whole tool result; unexpected stdin errors now reject the scan ([#73](https://github.com/normful/pi-bakery/issues/73)). Thanks to [@akshatagarwl](https://github.com/akshatagarwl).

## [0.3.0] - 2026-10-01

### Added

- The guidance injected at agent start now names the files that contain detected secrets, so the model avoids reading them.

## [0.2.0] - 2026-07-21

### Added

- Initial release: scans project files and environment variables at session start and tool result text reactively with betterleaks, redacting secret values by position before they reach the LLM and replacing them with `«🔒 $S_NN»` placeholders; secret values are never stored or logged. Commands: `/stop-secrets-leaks-status`, `/stop-secrets-leaks-toggle`, `/stop-secrets-leaks-rescan`, `/stop-secrets-leaks-config`.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-stop-secrets-leaks
[0.3.0]: https://www.npmjs.com/package/@normful/pi-stop-secrets-leaks/v/0.3.0
[0.2.0]: https://www.npmjs.com/package/@normful/pi-stop-secrets-leaks/v/0.2.0
