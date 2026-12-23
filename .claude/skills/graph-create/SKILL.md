---
name: graph-create
description: Turn a scoped project into a PR-sized implementation graph (a plan doc that /graph-execute can run). Trigger: "implementation graph", "plan the PR graph", or when a project is about to move from research to multi-PR execution. Not for single-PR work or for research that has no execution phase behind it.
---

The output is a plan doc that /graph-execute can run without you in the
room. Everything below serves that: a coordinator session will read this
doc cold (possibly post-compaction) and launch each node as a
self-contained background job.

## Adversarial verification, not more research

The authoring session usually has all the context it needs; what it
cannot do is distrust itself. You wrote the plan, you will defend it.
So after drafting, send out an adversarial agent with a deliberately
unbiased prompt: the doc path and "verify this independently against
primary sources; try to break its premises, edges, and node scoping".
No author reasoning, no hints about which parts you're confident in.
Tell it the plan's policies and decisions are fair game too, even ones
that read as settled: if it has good reason to think one is wrong, it
says so. A wrong premise costs far more mid-execution than one verification pass
costs now; in this skill's first run it reshaped the entire rollout.

Don't trust a single pass's negative risk judgments ("unlikely to
collide", "nothing applies here"). For domains feeding risk-carrier
nodes, run a second independent pass: same questions, fresh agent,
blind to the first round's findings. The passes run sequentially,
never in parallel: triage round one and fold any redraft into the doc
before the second agent launches, so it verifies the doc as it now
stands instead of a version already known to be wrong. Blind means
the second agent never hears what the first one found — not that the
two run at the same time.

Decisions that belong to the user (rollout shape, testing strategy,
which subgraphs need a domain expert) get elicited explicitly, batched via AskUserQuestion, not
buried in prose. An unanswered elicitation is not a settled decision.

## The output

One test decides whether the doc is done: a cold coordinator (fresh
session, post-compaction) could turn every node into a self-contained
launch prompt without asking anyone anything. That makes these things
load-bearing:

- Nodes that are each one PR, respecting the repo's PR-splitting rules.
- Dependency edges (launch order falls out of them).
- A gate per node: deterministic where cheap to encode (status codes,
  transcript diffs); otherwise an LLM reads the transcript and judges.
  Don't build assertion machinery a reading settles. Every measurement
  names its expected value: a check that only records a number passes
  whatever it records.
- For UI-facing nodes, who captures screenshots in the live check and
  where they land; review decks and PR bodies reuse them.
- Risk carriers named: which nodes also get the full /code-review on top
  of two-lens, and that reviews gate merges, never development.
- Any subgraph carved out for a domain expert, and who approves its sheet.
- Which nodes get a deslop pass: the user-level `deslop` skill, not a
  project's own variant. It runs last, after any code review, since review
  fixes add code.
- A rollout paragraph, plan-level not per-node: the critical path of what
  goes live when, which nodes actually change live behavior, and where the
  revert points are (dark by construction, flag-gated, redeploy). This
  decides up front whether flag machinery is a node of its own.
- A Stacks section: one bullet per GitHub stack, its nodes listed bottom to
  top. A stack is strictly linear and a PR belongs to at most one, so
  fan-out ends a chain (side chains become their own stacks once their base
  lands) and fan-in can't be expressed — the edge stays in the doc only.
- A Run state section, initially empty: the executor owns it (node
  status, PR numbers, agent IDs, accumulated traps).

Everything else (sizes, critical-path drawings, doc headers) is taste;
add what helps, enforce nothing.

Last, a cleanliness pass: the doc grew by accretion (elicitations,
adversarial fixes), so facts repeat. Rewrite crisp, each fact one home,
no information loss.

## Friction Notes

- A repo rule discouraging PR stacks can be overridden by the user's local
  instructions; check those before designing a stackless plan.
- Expected values for test tools (smoke pods, curl probes) were guessed
  wrong and only the adversarial pass caught it; read the tool's runbook
  or code before writing the value.
- Two adversarial passes checked a plan's premises and both left its
  problem statement alone: it came from a spec sentence about what the
  user sees, and the product code one layer up already recovered. A
  scoping dive found that after the plan was drafted, and the graph was
  parked. Before drafting, trace what the user feels today end to end
  in code, and ask the adversarial agent whether the problem exists.
- In a hub-child session, the user's calls route through the hub one at
  a time, not through AskUserQuestion. The plan then holds a "Calls for
  JL" queue (background, options, recommendation each) and stays a draft
  until they're answered. The skill doesn't say this (11-30).
- The hub asked for a "graph overview link", which the skill doesn't
  define. What worked: a published Artifact page with a mermaid DAG,
  node cards flagged live/dark/pending-call, and the call queue, linked
  from the plan's header (11-30).
- Pass two, run blind, overturned a premise pass one had only flagged as
  "may": the code already settled it (a failed staging verification
  wedges the deploy pipeline). When pass one raises an open question about another
  system's behavior, have the redraft name it as a premise to verify,
  so pass two reads that code instead of inheriting the "may".
