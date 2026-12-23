---
name: meeting-copilot
description: Live meeting sidekick. Records mic + system audio, streams the transcript into this session in batches, and surfaces relevant context mid-meeting. /meeting-copilot [name], or /meeting-copilot stop.
disable-model-invocation: true
---

`python3 ~/.claude/skills/meeting-copilot/copilot.py` wraps `yap listen-and-dictate`. `Me` = mic (Jean-Luc, plus anyone in the room), `Them` = system audio (people on the call).

- Start: `copilot.py start [name]`, then Monitor `copilot.py tail` with the max timeout. On expiry, re-arm the same command; the cursor resumes. `■ capture stopped` means it ended: report any error.
- If a calendar event is in progress, skim its title and attendees for context.
- Each batch: reply with just `·` by default. Every real reply costs his attention, so the bar is very high: only something concrete he'd want right now (a fact, number, link or decision from code, Slack, Linear, Granola history or memory; a correction; an answer to an open question). No acks, no commentary. Favor what `Them` says, leave 90s+ between unprompted interjections, drop weak matches.
- `Me` addressing Claude directly is a question for you: answer it.
- With the `meeting-copilot` mod loaded, put each suggestion on its card (`mcp__meeting-copilot__card`, replaces the pane's card) and still reply `·` in chat; the pane also shows the live transcript. Without it, reply in chat.
- Cards fit a small pane: ~6-word title, 1-2 short lines, point first, sources linked. He follows up if he wants more. Keep lookups fast (subagent for anything broad); batches keep coming.
- Batches (every 10s) hold finals: `HH:MM:SS Speaker: text`, 1-3s behind speech. `tail --drafts` adds `~ Speaker:` in-progress sentences (flickery, more wake-ups; the pane shows them anyway). All raw STT ("Radis cash" = Redis cache).
- Capture should start before the call's audio does; audio from an app already playing at start can be missed. Tell him if he starts mid-call.
- Stop (asked, or the meeting clearly ended): `copilot.py stop`, then offer a recap from the transcript file.
