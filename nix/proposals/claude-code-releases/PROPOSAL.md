# Claude Code release integration

One section per version delta, newest first, written by `/catchup-release-notes`.
Admission bar: only changes worth acting on in this setup (`autoimport/modules/claude/`,
`~/.claude/skills`, `~/.claude/mods`). Delete an item once it's done or dropped, and a
section once it's empty.

## 2.1.321 → 2.1.332 (2026-11-29, macbook gen 427 → 428)

### Proposed

1. **Restart `claude rc` units after a server deploy.** The units set
   `X-SwitchMethod = keep-old` (`claude-rc.nix`), so they keep the old binary
   until restarted. Replies streaming to the phone as they're written (2.1.326)
   and the Remote Control fixes only arrive after a restart. Change: after
   `deploy .#server`, run `systemctl --user restart 'claude-rc-*'` while no
   session is mid-turn. Later: decide whether that should be automatic.
2. **graph-execute: give `/code-review` the PR number.** Since 2.1.329, a
   `/code-review` with no target reviews the whole branch against the default
   branch, so on a stacked graph it pulls in parent nodes' diffs. Change: in
   `~/.claude/skills/graph-execute/SKILL.md` ("fired by the job on its own PR"),
   spell it `/code-review <pr-number>`. Findings now come tagged
   Important / Pre-existing / Nit (2.1.328), and coordinator triage can start
   from those tags.
3. **Trial Code Mode in interactive sessions.** Claude writes JavaScript that
   chains and filters tool calls instead of calling tools one at a time.
   Anthropic and Cloudflare cite large token savings, but those are illustrative
   vendor examples, and there are no published numbers for Claude Code's version.
   It doesn't run in background jobs, so it can't help the fan-out. It also turns
   off Remote Control, Claude in Chrome and computer use. Change: export
   `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` per session, not in settings. First
   test: run `jj git push` from a script and check whether `claude-jj-git-rewrite`'s
   `updatedInput` still applies. Docs: https://code.claude.com/docs/en/code-mode
4. **Run `/status` once per host.** Since 2.1.327 it lists broken agent, skill
   and command files, ignored permission settings, and hook matchers that never
   match. Ctrl+O shows the startup notices that are hidden by default.

### Watch

- `ExitWorktree` now asks before removing a worktree with unsaved work, and auto
  mode decides when nobody can answer. Watch for graph jobs stalling there.
- Scheduled tasks saved by versions before 2.1.329 need scheduling again.
  Recurring tasks and `/loop` now run up to 30 days instead of 7.

### Done

- Removed the custom `~/.claude/commands/simplify.md`. It shadowed the built-in
  `/simplify`, which is now a cleanup-only review. The built-in doesn't spell out
  "minimal names" or "keep intentional comments"; put those in CLAUDE.md if they're missed.
- Added the `/catchup-release-notes` skill.
- self-compact passes the new `claude plugin validate` checks, including type
  checking of its hooks module.
