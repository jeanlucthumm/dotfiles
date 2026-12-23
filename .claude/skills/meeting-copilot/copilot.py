#!/usr/bin/env python3
"""Live meeting transcript for a Claude Code session.

start  -> detached runner: yap (mic + system audio) -> <session>/transcript.txt (finals)
          and <session>/draft.json (current in-progress text per speaker)
tail   -> Monitor-friendly batches of new final lines plus changed drafts (`~ Speaker: ...`);
          cursor survives re-arms
stop   -> end capture
"""

import argparse
import datetime as dt
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

BASE = Path.home() / ".local/share/meeting-copilot"
CURRENT = BASE / "current"
# Patched yap with `--jsonl` (streams volatile partials); upstream yap lacks the flag.
YAP = os.environ.get("MEETING_COPILOT_YAP", str(Path.home() / "Code/yap/.build/release/yap"))


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except (ProcessLookupError, PermissionError):
        return False


def read_pid(d: Path):
    try:
        return int((d / "pid").read_text())
    except (FileNotFoundError, ValueError):
        return None


def read_drafts(d: Path) -> dict:
    try:
        return json.loads((d / "draft.json").read_text())
    except (FileNotFoundError, ValueError):
        return {}


def write_drafts(d: Path, drafts: dict):
    tmp = d / "draft.json.tmp"
    tmp.write_text(json.dumps(drafts))
    os.replace(tmp, d / "draft.json")


def session_dir(arg) -> Path:
    d = Path(arg) if arg else CURRENT.resolve()
    if not d.is_dir():
        sys.exit(f"no session at {d}")
    return d


def mic_silent() -> bool:
    """Default input delivering pure digital silence (e.g. built-in mic with the lid closed)."""
    try:
        out = subprocess.run(
            ["ffmpeg", "-hide_banner", "-nostats", "-f", "avfoundation", "-i", ":default",
             "-t", "1", "-af", "volumedetect", "-f", "null", "-"],
            capture_output=True, text=True, timeout=10,
        ).stderr
    except (OSError, subprocess.TimeoutExpired):
        return False
    peak = [float(l.split("max_volume:")[1].split()[0]) for l in out.splitlines() if "max_volume:" in l]
    return bool(peak) and peak[0] <= -90


def cmd_start(a):
    if CURRENT.exists() and (pid := read_pid(CURRENT.resolve())) and alive(pid):
        sys.exit(f"already capturing: {CURRENT.resolve()}")
    if mic_silent():
        print("WARNING: default mic input is silent (lid closed? wrong input?); Me lines won't come through.")
    stamp = dt.datetime.now().strftime("%Y-%m-%d_%H%M")
    d = BASE / (f"{stamp}-{a.name}" if a.name else stamp)
    d.mkdir(parents=True, exist_ok=True)
    with open(d / "runner.log", "a") as log:
        p = subprocess.Popen(
            [sys.executable, __file__, "_run", str(d)],
            start_new_session=True, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=log,
        )
    (d / "pid").write_text(str(p.pid))
    CURRENT.unlink(missing_ok=True)
    CURRENT.symlink_to(d)
    time.sleep(2)
    if not alive(p.pid):
        err = (d / "yap.err").read_text() if (d / "yap.err").exists() else ""
        sys.exit(f"capture died on start: {err.strip() or 'see runner.log'}")
    print(d / "transcript.txt")


def cmd_run(a):
    d = Path(a.dir)
    base = dt.datetime.now()
    yap = subprocess.Popen(
        [YAP, "listen-and-dictate", "--jsonl", "--mic-label", "Me", "--system-label", "Them"],
        stdout=subprocess.PIPE, stderr=open(d / "yap.err", "w"), text=True, bufsize=1,
    )

    def stop(*_):
        yap.send_signal(signal.SIGINT)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)

    # Each yap line is one result update. A final is appended to the transcript; a
    # partial replaces that speaker's draft. A final ends the draft it covered, and
    # yap re-sends any unfinalized remainder as the next partial.
    drafts = {}
    with open(d / "transcript.txt", "a", buffering=1) as out:
        for line in yap.stdout:
            try:
                r = json.loads(line)
            except ValueError:
                continue
            who, text = r["speaker"], r["text"]
            if r["final"]:
                ts = (base + dt.timedelta(seconds=r["start"])).strftime("%H:%M:%S")
                out.write(f"{ts} {who}: {text}\n")
                drafts.pop(who, None)
            elif text:
                drafts[who] = text
            else:
                drafts.pop(who, None)
            write_drafts(d, drafts)
    yap.wait()
    (d / "draft.json").unlink(missing_ok=True)
    (d / "pid").unlink(missing_ok=True)


def cmd_stop(a):
    d = session_dir(a.dir)
    pid = read_pid(d)
    if pid and alive(pid):
        os.kill(pid, signal.SIGTERM)
        for _ in range(50):
            if not alive(pid):
                break
            time.sleep(0.1)
    t = d / "transcript.txt"
    n = sum(1 for _ in open(t)) if t.exists() else 0
    print(f"stopped: {t} ({n} lines)")


def cmd_tail(a):
    d = session_dir(a.dir)
    t, cursor = d / "transcript.txt", d / "cursor"
    off = int(cursor.read_text()) if cursor.exists() else 0
    print(f"▶ tailing {t} from byte {off}", flush=True)
    shown = {}  # speaker -> draft text last emitted
    while True:
        pid = read_pid(d)
        running = bool(pid and alive(pid))
        lines, end = [], 0
        if t.exists():
            with open(t, "rb") as f:
                f.seek(off)
                chunk = f.read()
            end = chunk.rfind(b"\n") + 1
            lines = chunk[:end].decode(errors="replace").splitlines()
        # Drafts are opt-in (the pane already shows them). Skip punctuation-only ones
        # (yap emits "." on noise): they'd wake Claude for nothing.
        drafts = {w: s for w, s in (read_drafts(d) if running and a.drafts else {}).items()
                  if any(c.isalnum() for c in s)}
        changed = {who: text for who, text in drafts.items() if shown.get(who) != text}
        shown = drafts
        if lines or changed:
            stamp = dt.datetime.now().strftime("%H:%M:%S")
            body = lines + [f"~ {who}: {text}" for who, text in changed.items()]
            print(f"── batch {stamp} (+{len(lines)}, ~{len(changed)}) ──\n" + "\n".join(body), flush=True)
            if end:
                off += end
                cursor.write_text(str(off))
        if not running:
            err = (d / "yap.err").read_text().strip() if (d / "yap.err").exists() else ""
            print(f"■ capture stopped{': ' + err if err else ''}", flush=True)
            return
        time.sleep(a.interval)


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("start"); s.add_argument("name", nargs="?"); s.set_defaults(f=cmd_start)
    r = sub.add_parser("_run"); r.add_argument("dir"); r.set_defaults(f=cmd_run)
    for name, f in (("stop", cmd_stop), ("tail", cmd_tail)):
        x = sub.add_parser(name); x.add_argument("--dir"); x.set_defaults(f=f)
    sub.choices["tail"].add_argument("--interval", type=float, default=10)
    sub.choices["tail"].add_argument("--drafts", action="store_true",
                                     help="also emit in-progress sentences (more wake-ups)")
    a = p.parse_args()
    a.f(a)


if __name__ == "__main__":
    main()
