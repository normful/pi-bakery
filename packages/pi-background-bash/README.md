# @normful/pi-background-bash

A `bash` tool that turns a slow command into a background job instead of a wait. Each call runs in a clean subshell; a command still running at the deadline keeps running, and the call returns its process-group id and log path.

<p align="center">
  <img src="https://media.githubusercontent.com/media/normful/pi-bakery/main/screenshots/background-bash.png" alt="pi-background-bash screenshot" width="800">
</p>

## Installation

```bash
pi install npm:@normful/pi-background-bash
```

## Usage

The extension registers a `bash` tool, which replaces Pi's built-in one.

| Parameter        | Description                                                                      |
| ---------------- | -------------------------------------------------------------------------------- |
| `async_after_ms` | Milliseconds to wait before the command moves to the background. Default 120000. |
| `command`        | Shell command to run.                                                            |
| `description`    | Short summary, used in the tool row and in the log file name.                    |

A command that finishes inside the window returns `exit <code>` and its output: the first 400 and last 400 lines, 50KB at most, with the number of lines left out. The complete output stays in a log file.

Logs live in `/tmp/pb/<session>/`, or `%TEMP%\pb\<session>\` on Windows; set `PI_BASH_LOG_DIR` to put them somewhere else.

A command still running at the deadline returns `still running` with three commands:

| Field          | Use                                               |
| -------------- | ------------------------------------------------- |
| `log_path`     | The file still receiving the output.              |
| `stop_command` | Kills the whole process group, children included. |
| `tail_command` | `tail -f` of the log.                             |

Starting the command again is never the way to follow it. When the session ends, anything this tool left running is stopped.
