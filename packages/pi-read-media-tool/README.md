# @normful/pi-read-media-tool

A `read_media` tool that reads images and other non-text media, and never reads text. Built-in `read`
keeps working unchanged, including its own image handling.

```
read_media({ path: "assets/logo.png" })
```

## Installation

```bash
pi install npm:@normful/pi-read-media-tool
```

## What it accepts

| Input                                                                                           | Result                                                        |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| jpeg, png, gif, webp, bmp                                                                       | sent as an image, resized to the current model's image limits |
| tiff, heic, avif, jp2, apng, ico, pnm                                                           | rasterized to png by `sips`, `magick` or `ffmpeg`, then sent  |
| any other non-text file a converter can rasterize (first page of a pdf, first frame of a video) | sent as an image                                              |
| text (valid UTF-8, no NUL bytes, no run of control bytes)                                       | rejected: use `read`                                          |
| binary no converter can decode                                                                  | rejected: convert it to png or jpeg first                     |
| a model without image input                                                                     | error result, no file read                                    |

## How it reuses the built-in read tool

`src/tool.ts` builds the definition with `createReadToolDefinition()` and supplies `operations`, the
same seam the SSH example uses. Everything below comes from built-in code:

- path resolution (`~`, leading `@`, macOS NFD and curly-quote screenshot variants)
- the current model's resize profile
- image normalization, conversion and dimension hints, and the model-facing note
- `ReadToolDetails`, including `imageUnsupportedByModel`
- the codemode `structuredContent` shape

The built-in tool picks image vs text by asking `detectImageMimeType`. `read_media` never answers
`null` there, which is what makes its text path unreachable.

## Decisions worth knowing

- **Vision gate.** A model without image input gets a returned `isError` result rather than a throw.
  Codemode scripts catch it as a normal tool error; nothing is read and nothing is stored.
- **Converters are external processes** run through `pi.exec` (the extension passes it in) into a
  temporary directory that is always removed. TIFF could be decoded in-process by Photon, but the
  single code path through a converter gives it one deterministic hint and works when Photon is
  unavailable.
- **Rasterized files keep a synthetic mime type** (`image/x-rasterized`) so the model-facing hint is
  honest about what it is looking at.
- **No `read` interception.** Built-in `read` still returns images; the split is enforced inside
  `read_media` only. A `tool_call` hook that blocks `read` on images would enforce it globally.

## Tests

```bash
npx vp test run packages/pi-read-media-tool/
```

Tests that need a real converter (`sips`, `magick` or `ffmpeg` on `PATH`) skip themselves when none
can write the format they need.
