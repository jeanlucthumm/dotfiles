Do a yadm add and commit pass

This repo is public, so leave new skill Friction Notes uncommitted. They go in when a
reincorporation pass folds them into the skill, without company material.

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
- 2026-12-01: after a flake.lock bump, the first `nix eval` of a host fetches the new inputs:
  macbook took ~7 min and desktop longer, so a loop over all hosts overruns the 10-min foreground
  limit. Run the eval loop with `run_in_background` and commit the non-nix files meanwhile.
  Host names: `nix eval .#darwinConfigurations --apply builtins.attrNames` (and nixos/home);
  macbook-work is not a host in this flake.
- 2026-12-02: `yadm status` hides untracked files (`status.showUntrackedFiles=no`), so new
  skills and commands never show and passes missed some for months. List them with
  `yadm status --short --untracked-files=normal -- nix .claude/skills .claude/commands .claude/agents .claude/mods`.
  Skip `.claude/settings.json` (untracked on purpose) and `.claude/skills/synced/` (app sync
  bucket). Commits are signed with an `-sk` key, so `yadm commit` waits for a touch too, not
  just fetch and push. This is a ~/nix project command, so sessions in other repos can't invoke
  it; they read this file.
- 2026-12-03: earlier passes leave commits unpushed (12 here), so scan `yadm log origin/master..HEAD -p`
  too, not only the staged diff. The employer name is already in pushed history; what to scrub is
  internal detail: security config (firewall skips, auth exemptions), internal PR or doc names, team names.
- 2026-12-03: on macbook-work the remote is HTTPS (`https://www.github.com/...`), so pull and
  push needed no YubiKey touch; check `yadm remote -v` before warning about one. A pull aborted
  with "untracked working tree files would be overwritten": another machine had started tracking
  a file that existed here untracked. Diff it against `yadm show origin/master:<path>`; if
  identical, move it aside and pull again.
- 2026-12-12: the signing key (`~/.ssh/id_ed25519_sk_signing`) isn't always in ssh-agent;
  then `yadm commit` fails `device not found?`. Fix: `ssh-add ~/.ssh/id_ed25519_sk_signing`.
  After that, `agent refused operation?` just means no touch landed in time: tell the user to
  get ready to touch, then retry. It took two tries.
