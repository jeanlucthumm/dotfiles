Do a yadm add and commit pass

## Friction Notes

- 2026-11-29: the yadm repo is public and tracks `~/.claude` (skills, CLAUDE.md), not just
  `~/nix`. Skill friction notes picked up work leaks (internal repo name, internal tool and
  project names, session names) and got committed before the user caught it. Before
  committing, grep the staged `~/.claude` diff for employer-internal names and make them generic.
