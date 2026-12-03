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
- 2026-11-30: a coordinator session's original cwd was a since-deleted worktree. The resume refused ("Workspace not trusted. <path> could not be resolved on disk"), queued the message for the next start, and started no copy. Fix: recreate the path with `jj workspace add --colocate --name <name> -r main@origin <path>`, then resume again with a short note; it kept its ID and name.
- 2026-12-01: restarting a session (`claude stop <id>` and then `claude --bg --resume <uuid>` straight away) printed a new job ID and left two live sessions under one name: the original revived in place, plus a full copy that started the same work. The ci-cd restart an hour earlier didn't do this. After a restart, check ListAgents for duplicate names and `claude stop` the copy (the one whose ID differs from the uuid you resumed).
- 2026-12-01: `cd <worktree> && claude --bg --resume ...` from a hub moved the hub's own shell (and primary working directory) into that worktree. Wrap it in a subshell, `(cd <worktree> && claude --bg --resume ...)`, so the caller's cwd stays put.
