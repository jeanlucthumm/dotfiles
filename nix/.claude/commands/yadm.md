Do a yadm add and commit pass

## Friction Notes

- 2026-11-29: the yadm repo is public and tracks `~/.claude` (skills, CLAUDE.md), not just
  `~/nix`. Skill friction notes picked up work leaks (internal repo name, internal tool and
  project names, session names) and got committed before the user caught it. Before
  committing, grep the staged `~/.claude` diff for employer-internal names and make them generic.
- 2026-11-30: GitHub SSH auth is a YubiKey FIDO key (ED25519-SK). A fetch/pull/push run from
  the agent shows no touch prompt; it blocks ~60s then fails `agent refused operation`. Tell the
  user to touch before running it. After one touch, the ControlPersist master (4h) means later
  pushes need no touch. Don't add `ssh -v` while piping output: in debug mode the backgrounded
  master keeps the pipe's stderr, so the command hangs until the master is killed.
- 2026-11-30: pull rebases (`pull.rebase=true`) and other machines push often, so expect
  conflicts. After resolving, grep for references the incoming commits added to anything a
  local commit renamed. Then `nix eval` each host's toplevel drvPath before pushing; a remote
  commit can break a host the other machine never evaluated.
