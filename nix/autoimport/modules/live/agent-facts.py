"""How each agent on a system is allowed to run, for ask-first.json.

    agent-facts.py <file listing unit files>

An agent is a service whose scripts start Claude. Its fact is a hash of every
line in those scripts and settings files that is about permissions, so moving
one from `auto` to `bypassPermissions` shows up and a reworded prompt doesn't.
Reads what was built, wherever in the config it came from.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

STORE = re.compile(r"/nix/store/[a-z0-9]{32}-[\w.+?=-]+(?:/[\w.+@=-]+)*")
HASH = re.compile(r"/nix/store/[a-z0-9]{32}-")
ABOUT = re.compile(
    r"permission|allow|deny|denied|dangerous|bypass|policy|sandbox|hooks|tools|mcp__|"
    r"defaultMode|--settings|setting-sources|mcp-config|add-dir",
    re.IGNORECASE,
)


def read(path):
    """The text of a script, unit or settings file; None for anything else."""
    if not path.is_file() or path.stat().st_size > 200_000:
        return None
    data = path.read_bytes()
    if b"\0" in data or not (data.startswith(b"#!") or path.suffix in {".service", ".json", ".sh"}):
        return None
    return data.decode(errors="replace")


def fact(unit):
    # Files named on a line about permissions count whole: a hook's script is
    # the rule, whatever words it uses.
    seen, queue, lines, agent = set(), [(unit, False)], set(), False
    while queue:
        path, whole = queue.pop()
        if (path, whole) in seen:
            continue
        seen.add((path, whole))
        text = read(path)
        if text is None:
            continue
        for line in map(str.strip, text.splitlines()):
            about = bool(ABOUT.search(line)) and not line.startswith("#")
            if whole or about:
                lines.add(HASH.sub("", line))
            for ref in map(Path, STORE.findall(line)):
                if ref.name == "claude":
                    agent = True
                else:
                    queue.append((ref, about))
    if agent:
        return hashlib.sha256("\n".join(sorted(lines)).encode()).hexdigest()


units = map(Path, Path(sys.argv[1]).read_text().split())
print(json.dumps({f"agent {u.stem}": f for u in units if (f := fact(u))}))
