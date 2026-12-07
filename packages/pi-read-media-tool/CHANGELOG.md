# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `read_media` tool: sends images and other non-text media to the model as an image, and rejects text with a pointer to `read`. Built on the built-in read tool, so path resolution, the model's resize profile, hints and result shapes are identical to `read`.
- Rasterizes formats the built-in image handling cannot decode (tiff, heic, avif, jp2, apng, ico, pnm, first page of a pdf, first frame of a video) with the first of `sips`, `magick` or `ffmpeg` that works.
- Returns an error result instead of reading anything when the current model has no image input.
- Custom call and result renderers, mirroring what `read` shows for an image result, including the fallback line on terminals without inline images.

[Unreleased]: https://github.com/normful/pi-bakery/commits/main/packages/pi-read-media-tool
