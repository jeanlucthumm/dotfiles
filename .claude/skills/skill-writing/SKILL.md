---
name: skill-writing
description: Read BEFORE writing or editing any skill, slash command or other agent-facing text.
---

# Writing skills

In Jean-Luc's words:

- Main thing: do not over-prescribe. There's a tendency to try to explain the
  entirety of a process. Realize that it will be YOU who's reading these
  skills. Add just enough guidance to steer, but do not list every little
  thing. Trust the reader's intelligence.
- Corollary of the above: keep everything as terse as possible. Skills pollute
  context and have butterfly effect. The less tokens the better.
- What's the minimal version that conveys enough information for future you to figure
  it out on its own?
- We tend to put too much in the `description` frontmatter. It's supposed to
  contain the trigger for the skill, not the actual contents. What the skill
  does and how goes in the body.

Descriptions load into every session, so that's where extra words cost the
most. Say what it's NOT for only when misfires are likely.

## Pointers from hand edits

Generalized guidance distilled from Jean-Luc's hand edits to skills (via
edit-skill). Append the lesson, not the diff; merge into an existing bullet
when one already covers it.

- Skills that only make sense as an explicit user action (slash-command style)
  get `disable-model-invocation: true` in frontmatter.
- No H1 restating the skill name — frontmatter already carries it. Start with
  the point.
- Cut "in case he also wants X" contingency lines; the reader can derive the
  same pattern.
