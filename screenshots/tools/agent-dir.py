#!/usr/bin/env python3
"""Build a pi agent dir that leaves out an installed package, for a scene that loads the same
extension from source. `background-bash.toml` needs this: the installed
`npm:@normful/pi-background-bash` registers the `bash` tool, so the scene's `-e` copy of the same
extension fails as a duplicate and the run produces no row to photograph.

    ./agent-dir.py                       # ~/.pi/agent -> /tmp/shots-agent, minus pi-background-bash
    ./agent-dir.py /tmp/other pi-parrot  # another destination and another package

Everything but `settings.json` and `settings-extensions.json` is a symlink to the real entry, so
auth, models, skills and the installed packages stay shared and only the package list differs.
"""

import json
import os
import sys

DEST = sys.argv[1] if len(sys.argv) > 1 else "/tmp/shots-agent"
DROPPED = sys.argv[2] if len(sys.argv) > 2 else "pi-background-bash"
SOURCE = os.environ.get("PI_AGENT_SOURCE", os.path.expanduser("~/.pi/agent"))
COPIED = ("settings.json", "settings-extensions.json")


def label(entry):
    return entry if isinstance(entry, str) else str(entry.get("source", ""))


def prune(value, depth=0):
    """Drop every list entry and dict key that names the package, at any depth of the settings."""
    if isinstance(value, dict):
        return {
            key: prune(item, depth + 1)
            for key, item in value.items()
            if DROPPED not in key
        }
    if isinstance(value, list):
        kept = [prune(item, depth + 1) for item in value if DROPPED not in label(item)]
        return [item for item in kept if item is not None]
    return value


os.makedirs(DEST, exist_ok=True)
for name in os.listdir(SOURCE):
    if name in COPIED or name in os.listdir(DEST):
        continue
    os.symlink(os.path.join(SOURCE, name), os.path.join(DEST, name))

for name in COPIED:
    path = os.path.join(SOURCE, name)
    if not os.path.exists(path):
        continue
    with open(path) as handle:
        settings = json.load(handle)
    with open(os.path.join(DEST, name), "w") as handle:
        json.dump(prune(settings), handle, indent=2)

print(f"{DEST} ready, without {DROPPED}")
