---
name: comms-spawn
description: Spawn or resume sibling background sessions (`claude --bg`). Not subagents, which fit most cases.
---

To spawn sibling agents use `claude --bg -n <name> "<prompt>"`

These will show up in the user's `claude agents` overview, and
you'll also be able to message them as a peer.

Do not default to this mode. Subagents should still be preferred
unless there's a clear reason.

A stopped sibling drops out of ListAgents and SendMessage can't reach it.
Resume it with `claude --bg --resume <full-session-uuid> "<message>"`, run
from the session's original cwd (its transcript's folder under
`~/.claude/projects/` encodes it); elsewhere the CLI starts a copy instead.
It keeps its ID and name, and the message is its next turn.

## Friction Notes

- 2026-11-19: a hub child session read JL's "lets get 3 agents spun up" as sibling sessions and spawned fixers with `claude --bg`. JL wanted subagents and killed them. A request to spin up agents is not a clear reason for siblings.
- 2026-11-25: resuming needs the full uuid, but session-peek and ListAgents show an 8-char prefix. `ls ~/.claude/projects/*/<prefix>*.jsonl` gives both at once: the filename is the uuid, and the parent folder encodes the cwd (here `-Users-jeanlucthumm-Code` meant `/Users/jeanlucthumm/Code`). The resume worked first try (a hub session resuming its child after a laptop sleep).
