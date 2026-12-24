"""Reading the logs these tools write, one JSON value a line."""

import json
from pathlib import Path
from typing import Any


def read_lines(path: Path) -> list[Any]:
    """Every whole line. The last may have been cut short when a run was stopped."""
    found = []
    # Not `splitlines`, which also splits at rarer characters that shops put in their titles.
    for line in path.read_text("utf8").split("\n"):
        try:
            found.append(json.loads(line))
        except ValueError:
            continue
    return found
