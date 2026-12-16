---
name: doc-simplify
description: Readability pass on a human-facing doc (Notion page, local file, HTML explainer, artifact) by a fresh background subagent that rewrites it for its reader. Trigger on "/doc-simplify", "make this easier to digest", or before a doc goes out to readers. Not for memory/plan docs' one-home-per-fact cleanup (/plan-simplify) or for code (/simplify, /deslop).
---

The subagent gets almost no context on purpose. It reads the doc cold, the way its reader will; the author's context is what makes a doc hard to read. Guardrails say only what must survive, everything else is its call.

Spawn a background `general-purpose` subagent with only this:

```
This <medium> is about to be <read by whom, in what setting>:
<link or path>

Make it as easy as possible for a human to digest. Simplify the language, reorganize, and rework the overall flow and structure as you see fit. Think about who will read it, what they already know, what they need first, and where they'll get lost.

<How to edit it in place for this medium.>

Keep the technical claims and <what must survive unchanged: links, diagrams, numbers, markers> accurate; don't add new claims. Don't use em dashes.

Report back in a few lines: what you changed and why, and what you cut.
```

- One section: add `Work only on its section "<name>". Leave the rest unchanged.` and make the reader line "what they already know by the time they reach it".
- A specific reader: get `~/memory/people/<Full Name>.md` written first if missing (what they built, their vocabulary, what they don't know, how they decide), then pass it with "cut anything they already know". That file is what makes cuts confident.
- Don't rerun on a doc already cut for its reader: on a lean doc it adds intros, glosses and bold leads instead of cutting. If you must, give it a length cap.
- It flags sentences where merging came close to a new claim; check those against the source.

Dated uses: `~/memory/devex/doc-readability-pass.md`.

## Friction Notes

- Generated explainers often ship a headless check script that asserts on exact copy (a quote, a label like "JL 4"). A rewrite has to keep those strings or update the script; one line in the brief would save the subagent finding it by test failure or by reading the script first.
