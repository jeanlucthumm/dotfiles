---
name: demo-video
description: Record a browser flow as a demo video with chrome-devtools (drawn cursor, click ripples, captions, visible typing), then trim dead time into a short mp4. Use for "record a demo", "make a demo video", "trim this recording". Not for generating video from code (Remotion).
---

## Record (chrome-devtools)

1. `emulate` with viewport `1440x900x2`.
2. `cp <this dir>/overlay.js $TMPDIR/demo-overlay.js`, then `evaluate_script` with `sourcePath` set to it and `format: "script"`. The MCP only reads and writes under its roots, and the OS temp dir qualifies.
3. `screencast_start` without `filePath` (same root rule). Copy the mp4 it reports after `screencast_stop`.
4. One `evaluate_script` per step, passing the element's uid from `take_snapshot` in `args`. Each call returns once the action and its settle are finished:
   - `async (el) => __demo.click(el)`: glide, dwell, click, settle.
   - `async (el) => __demo.type(el, "text")`: the same click, then visible typing. Submit with `press_key` Enter.
   - Also available: `__demo.point(el)` (glide there and rest), `__demo.caption("...")` (`caption()` hides it), and `__demo.config({dwell, settle, glide, key})` (ms).
   - After a full page load, re-inject the overlay. A click that loads a new page errors with "Execution context was destroyed"; that error means the click worked.
   - The clicks are synthetic events. If an app ignores them, use plain `hover` then `click` back to back for that step.

Pacing has one owner per kind of pause. Pauses inside an action come from the overlay's timings. Pauses between actions are agent latency, and trimming caps them at `--hold`. Don't add waits. During an action, a small magenta square in the bottom-right corner tells the trimmer to keep those frames intact. `render` crops it out.

## Trim

`demo_trim.py` (next to this file) wraps ffmpeg:

1. `demo_trim.py analyze IN.mp4 [-o DIR] [--hold 0.8]` writes `plan.json` + `sheet.png`. Each clip is one beat: the motion (per-frame pixel change), then at most `hold` s of the settled screen. The opening and ending linger twice as long. `--threshold` sets how much change counts as motion.
2. Read `sheet.png`: one tile per clip, showing the screen it lands on. Edit `plan.json` to drop clips (mistakes, retries, detours), adjust `start`/`end`, or add `"speed": 2` to a long loading or streaming clip.
3. `demo_trim.py render plan.json OUT.mp4 [--title "..."]` gives H.264, at most 1920 wide, 30fps. Add `--frame light|dark` to drop it into a macOS window on a wallpaper (1920x1080; needs Chrome; optional `--window-title`; `--frame-bg` takes any CSS background).
4. Check it: `demo_trim.py sheet OUT.mp4 check.png` and read the image.
