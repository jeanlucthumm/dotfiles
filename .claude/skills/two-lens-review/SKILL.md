---
name: two-lens-review
description: Cheap autonomous review of a PR or pending change. The default before marking a PR ready.
---

Deliberately thin: two lenses, verify before reporting, one fixup round.

## Shape

Spawn two subagents in parallel (general-purpose, fresh context). Never
review your own diff in your own context — you wrote it, you will defend it.
The subagents get the PR URL (or, for unpushed work, the workspace path and
`jj diff -r <change>` instructions), the change's stated intent, and nothing
of your reasoning. They read code directly in a workspace with the change
checked out: yours if you wrote it, otherwise find one with `jj workspace list`. If you authored the diff, write the reviewer prompts
neutrally: don't steer them toward or away from anything — no "I already
checked X", no hints about which parts you're confident in.

Common spine, in both prompts:

- You are READ-ONLY. Never edit files, never run mutating commands (no jj/git
  writes, no gh mutations, no installs). You report findings up; the author
  applies fixes. In a jj workspace any stray edit auto-snapshots into the PR
  commit, so this is a hard rule, not a preference.
- You did not write this change; try to break it.
- The stated intent, and any rule the change follows, can be wrong too. If
  you have good reason to think so, say so.
- Fetch the diff (`gh pr diff <n>`, or jj for pending work) and read enough
  surrounding code at the branch to VERIFY each candidate before reporting.
  Unverified hunches stay out or go in marked unconfirmed.
- An empty findings list is a valid, good outcome.
- Never comment on the PR; return findings only.
- Not findings: anything a linter or typecheck catches, pre-existing
  issues on untouched lines, restating the PR description.
- Return structured findings — `{file, line, summary, lens,
  severity: major|minor, confirmed: bool}` — plus a one-line verdict on the
  PR overall.

Functionality lens, in order:

- (a) line-by-line scan of the diff for bugs;
- (b) removed or changed behavior something else may depend on;
- (c) cross-file tracing of every symbol the diff touches;
- (d) purpose — given the change's stated intent, would it actually survive
  the scenario that motivated it?

`confirmed=true` only when the agent can state the concrete inputs/state
that produce wrong behavior.

Quality lens, in order:

- (a) reuse — does the diff duplicate a helper, fixture, or pattern that
  already exists nearby (go look);
- (b) simplification — is there a plainly simpler shape for the same
  behavior;
- (c) efficiency — wasted work only if it plausibly matters in this context;
- (d) altitude — is the change at the right layer/place, per the surrounding
  code's conventions and any CLAUDE.md/AGENTS.md rules scoped to these paths;
- (e) necessity — every piece of the diff should earn its place. Flag anything
  a reviewer would ask "why is this here?" about: dead or unreachable code, a
  second home for something defined elsewhere, a comment that restates the code.

These are judgment inputs: `confirmed=true` only when the better alternative
concretely exists (the agent found the helper, or can sketch the simpler
shape).

## Fixup round

Exactly one: fix confirmed-major findings; confirmed-minor at your judgment
(fix if cheap, otherwise carry them into the report); unconfirmed findings
are reported, not acted on. A behavioral fix ships with a test that sets
up the finding's inputs/state and fails without the fix. Re-run static
checks after fixes. Do not loop —
a second full review pass is the human's call, not yours.

## Friction Notes

- 2026-12-01: For unpushed work the reviewers run `jj diff` in the author's workspace, and every jj command snapshots the working copy into the PR commit. So the author can't make temporary edits there (mutation checks, scratch test copies) while reviewers run: they'd review the mutated code and could snapshot it. I held my mutation check until both reviews came back. The skill doesn't say so.
- 2026-12-01: one reviewer's plain `jj diff` hung while snapshotting the author's workspace, so it fell back to `jj --ignore-working-copy diff --git -r <change>`. Putting `--ignore-working-copy` in the reviewer prompt's diff command avoids both the hang and the snapshot risk in the note above.
- 2026-12-01: The first note covers rebases too. The coordinator asked for a rebase onto a freshly merged PR while both reviewers were still reading the change by change ID, and rebasing would have changed the parent and the files under them mid-read. I fetched right away but held the rebase until both reports were back, then regenerated the golden on top. The skill could say: no rebase or other rewrite of the change while reviewers run.
- 2026-12-01: "A behavioral fix ships with a test" has no target for CDN firewall-rule changes in an infra-as-code repo: nothing in the repo evaluates rule order. The reviewer caught a rule placed below a skip rule that shadowed it for some traffic. I moved it, and the stand-in for a test was the re-run CI Terraform plan, read for the new rule's index and each ref keeping its rule ID. The skill could name the CI plan as the verification for infra-as-code fixes that can't be unit-tested.
- 2026-12-01: With three independent PRs in one workspace, the notes above would block moving to the next PR until both reviews returned. Pushing first and pointing reviewers at the PR head by commit id (`gh pr diff <n>` plus `jj --ignore-working-copy file show -r <commit> <path>`) let me `jj new` the next PR while they read. The skill could say to push before reviewing when the workspace has more work queued.
- 2026-12-01: Both lenses flagged as confirmed-major (quality) and confirmed-minor (functionality) a behavior the planner had already ruled to keep, a header exemption on an auth endpoint. Neutral prompts can't carry that ruling without steering, so the finding is bound to come back. I rebutted it by citing the ruling. The skill could say that a confirmed finding which contradicts a standing human or planner ruling is rebutted in the report, with the ruling cited, and not fixed.
- 2026-12-02: As a subagent waiting on the two reviewers, I tried to poll their `output_file` for idleness; it is a ~150-byte pointer, not a growing transcript, so the poll proved nothing. Just end the turn after spawning; each reviewer's hand-back arrives as a message and wakes you.
- 2026-12-02: The mandatory /simplify pass before commit runs its own altitude/simplification agents, and on a 2-line middleware change two of them said "drop the PUT method clause" while the two-lens quality lens later said "add it back". Same line, opposite calls, both confirmed-minor. I kept the shape that matched the planner's wording and rebutted the other. The skill could say that when /simplify already ran on the diff, a quality finding that reverses a /simplify fix is a judgment call to rebut with the reason, not to re-apply.
- 2026-12-02: "fails without the fix" means without the fixup, i.e. against the head the reviewers read, not main; the skill doesn't say how to show it in jj. What worked: `jj new -m scratch`, `jj restore --from <reviewed-head-commit> <fixed source files>` (tests stay), run the tests, then `jj abandon @` and `jj edit <pr-change>`. Do it after both reviewers are done, per the first note.
