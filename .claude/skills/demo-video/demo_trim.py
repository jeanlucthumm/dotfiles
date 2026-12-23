#!/usr/bin/env python3
"""Trim screen recordings into demo videos: cap dead (static) time, keep the action.

  analyze IN [-o DIR] [--hold S] [--threshold T] -> DIR/plan.json + DIR/sheet.png
  render  PLAN OUT [--width W] [--fps F] [--title TEXT] [--frame light|dark [--window-title T]]
  sheet   VIDEO OUT.png [--every S]           -> labeled contact sheet for checking
"""
import argparse, html, json, math, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path
from string import Template

MARKER_CROP = 16  # px trimmed off the right and bottom edges: covers the 6 CSS px marker up to DPR 2


def run(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode:
        sys.exit(f"ffmpeg failed: {' '.join(cmd)}\n{p.stderr[-2000:]}")
    return p.stderr


def duration(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True, check=True).stdout
    return float(out)


def analyze_frames(path):
    """One decode, two signals per frame:
    - motion: mean abs luma diff vs the previous frame. freezedetect is unusable here: Chrome's recorder
      emits periodic keyframes whose requantization noise swamps small real changes, so we zero the
      diffs into and out of each keyframe.
    - marker: whether overlay.js's magenta action square fills the bottom-right corner."""
    with tempfile.TemporaryDirectory() as td:
        d, m = f"{td}/d.txt", f"{td}/m.txt"
        run(["ffmpeg", "-hide_banner", "-i", str(path), "-filter_complex",
             "[0:v]split[a][b];"
             "[a]format=gray,scale=iw/4:-2:flags=area,tblend=all_mode=difference,signalstats,"
             f"metadata=print:key=lavfi.signalstats.YAVG:file={d}[x];"
             f"[b]crop=4:4:iw-4:ih-4,signalstats,metadata=print:file={m}[y]",
             "-map", "[x]", "-f", "null", "-", "-map", "[y]", "-f", "null", "-"])
        dlog, mlog = Path(d).read_text(), Path(m).read_text()
    times = [float(x) for x in re.findall(r"pts_time:([\d.]+)", dlog)]
    vals = [float(x) for x in re.findall(r"YAVG=([-\d.eE+]+)", dlog)]
    keys = subprocess.run(["ffprobe", "-v", "error", "-skip_frame", "nokey", "-select_streams", "v:0",
                           "-show_entries", "frame=pts_time", "-of", "csv=p=0", str(path)],
                          capture_output=True, text=True, check=True).stdout
    keys = {round(float(k.strip(",")), 3) for k in keys.split() if k.strip(",")}
    motion = list(zip(times, vals))
    for i, (t, _) in enumerate(motion):
        if round(t, 3) in keys:
            motion[i] = (t, 0.0)
            if i + 1 < len(motion):
                motion[i + 1] = (motion[i + 1][0], 0.0)
    marks = []
    for block in mlog.split("frame:")[1:]:
        t = float(re.search(r"pts_time:([\d.]+)", block).group(1))
        u = float(re.search(r"UAVG=([-\d.eE+]+)", block).group(1))
        v = float(re.search(r"VAVG=([-\d.eE+]+)", block).group(1))
        marks.append((t, u > 160 and v > 160))  # magenta encodes ~U192 V183; white/black are 128, red/blue fail one
    return motion, marks


def marked_spans(marks):
    """Spans where the action marker is up. VFR: a frame lasts until the next, so a span runs from the
    first marked frame to the first unmarked one (frames are sparse while the screen is still)."""
    spans, start = [], None
    for t, on in marks:
        if on and start is None:
            start = t
        elif not on and start is not None:
            spans.append((start, t))
            start = None
    if start is not None:
        spans.append((start, marks[-1][0]))
    return spans


def union(*seg_lists):
    out = []
    for s, e in sorted(x for segs in seg_lists for x in segs):
        if out and s <= out[-1][1] + 0.05:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out


def active_segments(samples, thresh, gap=0.25, min_frames=3, big=0.5):
    """Clusters of changed frames. Lone small blips (caret blink) are dropped; one big change
    (instant page jump) or several small ones (typing, cursor glide) count."""
    segs = []
    for t, v in samples:
        if v <= thresh:
            continue
        if segs and t - segs[-1][1] <= gap:
            s = segs[-1]
            s[1], s[2], s[3] = t, max(s[2], v), s[3] + 1
        else:
            segs.append([t, t, v, 1])
    return [(s, e) for s, e, peak, n in segs if n >= min_frames or peak >= big]


def build_clips(segs, dur, hold, tail_hold, lead=0.15):
    """One clip per beat: the motion, then at most `hold` s of the settled screen.
    Opening and ending linger `tail_hold`. Motion in the first 0.3s is recorder warm-up (stale first
    frame, emulation resize), never an action, so the video starts after it."""
    floor = 0.0
    if segs and segs[0][0] < 0.3:
        floor, segs = segs[0][1], segs[1:]
    if not segs:
        return [{"start": round(floor, 3), "end": round(min(dur, floor + tail_hold), 3)}]
    clips = []
    for i, (s, e) in enumerate(segs):
        start = max(floor, s - (tail_hold if i == 0 else lead))
        end = min(dur, e + tail_hold) if i == len(segs) - 1 else min(e + hold, segs[i + 1][0] - lead)
        if clips and start - clips[-1]["end"] < 0.3:  # cutting <0.3s of a still screen isn't worth a jump cut
            clips[-1]["end"] = round(end, 3)
        else:
            clips.append({"start": round(start, 3), "end": round(end, 3)})
    return clips


def grab(video, t, label, out, width=480):
    text = label.replace(":", r"\:").replace("'", "")
    run(["ffmpeg", "-hide_banner", "-y", "-ss", f"{max(t, 0):.3f}", "-i", str(video), "-frames:v", "1",
         "-vf", f"scale={width}:-2,drawbox=y=0:w=iw:h=28:color=black@0.7:t=fill,"
                f"drawtext=text='{text}':fontcolor=white:fontsize=18:x=8:y=5",
         "-update", "1", str(out)])


def contact_sheet(video, frames, out, cols=3):
    """frames: [(time, label)]"""
    with tempfile.TemporaryDirectory() as td:
        for i, (t, label) in enumerate(frames):
            grab(video, t, label, Path(td) / f"f{i:03d}.png")
        rows = math.ceil(len(frames) / cols)
        run(["ffmpeg", "-hide_banner", "-y", "-i", f"{td}/f%03d.png",
             "-vf", f"tile={cols}x{rows}:padding=4:color=white", "-frames:v", "1", "-update", "1", str(out)])


def cmd_analyze(a):
    dur = duration(a.input)
    motion, marks = analyze_frames(a.input)
    segs = union(active_segments(motion, a.threshold), marked_spans(marks))
    clips = build_clips(segs, dur, a.hold, a.hold * 2)
    out = Path(a.out or Path(a.input).with_suffix("").as_posix() + "_trim")
    out.mkdir(parents=True, exist_ok=True)
    plan = {"source": str(Path(a.input).resolve()), "duration": round(dur, 3), "clips": clips}
    (out / "plan.json").write_text(json.dumps(plan, indent=1) + "\n")
    # Show each beat's settled state (just before its end) so it's clear what the clip lands on.
    contact_sheet(a.input, [(c["end"] - 0.05, f"#{i}  {c['start']:.1f}-{c['end']:.1f}s")
                            for i, c in enumerate(clips)], out / "sheet.png")
    kept = sum(c["end"] - c["start"] for c in clips)
    print(f"{dur:.1f}s -> {kept:.1f}s in {len(clips)} clips\nplan:  {out/'plan.json'}\nsheet: {out/'sheet.png'}")


# Plain macOS (Tahoe) window chrome, measured from AppKit: 32pt bar, 14pt lights centered with
# left inset = gap = 9pt, 16pt corners, 0.5pt outer ring (+ 1pt inner rim in dark). Shadow is a
# deliberately bigger "hero" shadow than native.
SHADOW = "0 28px 70px rgba(0,0,0,{a}), 0 8px 20px rgba(0,0,0,{b})"
THEMES = {
    "light": dict(bar="#ffffff", divider="#ebebeb", text="#4b4b4d", ring="none",
                  shadow="0 0 0 .5px rgba(0,0,0,.25), " + SHADOW.format(a=.38, b=.18)),
    "dark": dict(bar="#282828", divider="#2f2f2f", text="#dcdcdc", ring="inset 0 0 0 1px rgba(255,255,255,.15)",
                 shadow="0 0 0 .5px rgba(0,0,0,.85), " + SHADOW.format(a=.55, b=.28)),
}
LIGHTS = dict(tb=32, ld=14, lgap=9, lx=9, ly=9, redge="#e0443e", yedge="#dea123", gedge="#1aab29")
FRAME_BG = ("radial-gradient(1100px 760px at 12% 8%, #93a5ff 0%, transparent 60%),"
            "radial-gradient(1000px 700px at 92% 95%, #ff9cc4 0%, transparent 55%),"
            "linear-gradient(135deg, #343a8c, #6a4c9c 50%, #b05d8e)")


def frame_layout(sw, sh, W=1920, H=1080, tb=LIGHTS["tb"], r=16, mv=80, mh=112):
    """Window centered on a W x H canvas, content keeping the source aspect."""
    ch = H - 2 * mv - tb
    cw = ch * sw / sh
    if cw > W - 2 * mh:
        cw = W - 2 * mh
        ch = cw * sh / sw
    cw, ch = int(cw) // 2 * 2, int(ch) // 2 * 2
    x, y = (W - cw) // 2, (H - ch - tb) // 2 - 6  # nudge up: the shadow falls downward
    return dict(W=W, H=H, x=x, y=y, ww=cw, wh=ch + tb, r=r, cw=cw, ch=ch, cx=x, cy=y + tb)


def make_frame(L, theme, title, bg, td):
    """frame.png (wallpaper + window chrome, rendered by headless Chrome at 2x so hairlines stay crisp, then
    downscaled) and mask.png (content alpha with rounded bottom corners matching the window)."""
    chrome = next((c for c in [os.environ.get("CHROME"), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                               shutil.which("google-chrome"), shutil.which("chromium")] if c and Path(c).exists()), None)
    if not chrome:
        sys.exit("--frame needs Chrome; set CHROME=/path/to/chrome")
    page = Path(td) / "frame.html"
    page.write_text(Template((Path(__file__).parent / "frame.html").read_text()).substitute(
        L, **LIGHTS, **THEMES[theme], bg=bg, wtitle=html.escape(title or "")))
    big, png = Path(td) / "frame2x.png", Path(td) / "frame.png"
    subprocess.run([chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={td}/profile",
                    "--force-device-scale-factor=2", f"--window-size={L['W']},{L['H']}", f"--screenshot={big}",
                    page.as_uri()], capture_output=True, timeout=90)
    if not big.exists():
        sys.exit("headless Chrome did not write the frame")
    run(["ffmpeg", "-hide_banner", "-y", "-i", str(big), "-vf", f"scale={L['W']}:{L['H']}:flags=lanczos",
         "-update", "1", str(png)])
    mask = Path(td) / "mask.png"
    w, h, r = L["cw"], L["ch"], L["r"]
    corner = f"clip({r}+0.5-hypot(X-if(lt(X\\,{r})\\,{r}\\,{w - r})\\,Y-{h - r})\\,0\\,1)"
    expr = f"255*if(gt(Y\\,{h - r})*(lt(X\\,{r})+gt(X\\,{w - r}))\\,{corner}\\,1)"
    run(["ffmpeg", "-hide_banner", "-y", "-f", "lavfi", "-i", f"color=black:s={w}x{h}:d=1",
         "-vf", f"format=gray,geq=lum={expr}", "-frames:v", "1", "-update", "1", str(mask)])
    return png, mask


def cmd_render(a):
    plan = json.loads(Path(a.plan).read_text())
    clips = plan["clips"]
    if not clips:
        sys.exit("plan has no clips")
    with tempfile.TemporaryDirectory() as td:
        render(a, plan, clips, td)


def render(a, plan, clips, td):
    L = None
    if a.frame:
        L = frame_layout(*probe_size(plan["source"], 10**6))
        a.width = L["cw"]
    # fps first: screencasts are VFR (frames only on repaint), so trims need real frames to land on.
    # The crop drops overlay.js's corner action marker.
    w, h = probe_size(plan["source"], a.width)  # one size for clips and title card, or concat rejects them
    pre = f"fps={a.fps},crop=iw-{MARKER_CROP}:ih-{MARKER_CROP}:0:0,scale={w}:{h}:flags=lanczos,setsar=1"
    parts, labels = [f"[0:v]{pre},split={len(clips)}" + "".join(f"[s{i}]" for i in range(len(clips)))], []
    for i, c in enumerate(clips):
        speed = c.get("speed", 1)
        parts.append(f"[s{i}]trim=start={c['start']}:end={c['end']},setpts=(PTS-STARTPTS)/{speed}[c{i}]")
        labels.append(f"[c{i}]")
    inputs = ["-i", plan["source"]]
    if a.title:
        text = a.title.replace(":", r"\:").replace("'", "")
        inputs += ["-f", "lavfi", "-i", f"color=c=0x111111:s={w}x{h}:d={a.title_secs}:r={a.fps}"]
        parts.append(f"[1:v]drawtext=text='{text}':fontcolor=white:fontsize={h // 14}:"
                     f"x=(w-tw)/2:y=(h-th)/2,setsar=1[title]")
        labels.insert(0, "[title]")
    cat = "".join(labels) + f"concat=n={len(labels)}:v=1:a=0,fps={a.fps}"
    if L:
        png, mask = make_frame(L, a.frame, a.window_title, a.frame_bg or FRAME_BG, td)
        n = inputs.count("-i")
        # Looped stills must be finite or alphamerge never sees EOF and the encode runs forever.
        total = sum((c["end"] - c["start"]) / c.get("speed", 1) for c in clips) + (a.title_secs if a.title else 0)
        still = ["-loop", "1", "-framerate", str(a.fps), "-t", f"{total:.3f}", "-i"]
        inputs += [*still, str(png), *still, str(mask)]
        parts.append(f"{cat},scale={L['cw']}:{L['ch']},format=yuva420p[sc]")
        parts.append(f"[sc][{n + 1}:v]alphamerge[am]")
        parts.append(f"[{n}:v][am]overlay={L['cx']}:{L['cy']}:shortest=1,format=yuv420p[out]")
    else:
        parts.append(f"{cat},format=yuv420p[out]")
    run(["ffmpeg", "-hide_banner", "-y", *inputs, "-filter_complex", ";".join(parts), "-map", "[out]",
         "-c:v", "libx264", "-crf", str(a.crf), "-preset", "medium", "-movflags", "+faststart", "-an", a.output])
    print(f"{a.output}  ({duration(a.output):.1f}s)")


def probe_size(path, max_w):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height", "-of", "csv=p=0", path],
                         capture_output=True, text=True, check=True).stdout.strip()
    w, h = (int(x) - MARKER_CROP for x in out.split(","))
    if w > max_w:
        h, w = round(h * max_w / w), max_w
    return w, h - h % 2


def cmd_sheet(a):
    dur = duration(a.video)
    n = max(1, min(24, int(dur / a.every)))
    ts = [dur * (i + 0.5) / n for i in range(n)]
    contact_sheet(a.video, [(t, f"{t:.1f}s") for t in ts], a.output)
    print(a.output)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("analyze")
    s.add_argument("input")
    s.add_argument("-o", "--out", help="work dir (default: <input>_trim/)")
    s.add_argument("--hold", type=float, default=0.8, help="max seconds to linger on a static screen")
    s.add_argument("--threshold", type=float, default=0.02, help="mean luma diff (0-255) that counts as motion")
    s.set_defaults(fn=cmd_analyze)
    s = sub.add_parser("render")
    s.add_argument("plan")
    s.add_argument("output")
    s.add_argument("--width", type=int, default=1920)
    s.add_argument("--fps", type=int, default=30)
    s.add_argument("--crf", type=int, default=20)
    s.add_argument("--title")
    s.add_argument("--title-secs", type=float, default=2.0)
    s.add_argument("--frame", choices=list(THEMES), help="drop the video into a macOS window on a wallpaper")
    s.add_argument("--window-title", help="text centered in the frame's title bar")
    s.add_argument("--frame-bg", help="CSS background for the wallpaper (default: purple/pink gradient)")
    s.set_defaults(fn=cmd_render)
    s = sub.add_parser("sheet")
    s.add_argument("video")
    s.add_argument("output")
    s.add_argument("--every", type=float, default=1.0, help="seconds between frames (max 24 frames)")
    s.set_defaults(fn=cmd_sheet)
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
