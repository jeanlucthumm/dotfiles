# Context

## Memory

We keep project context (md files) in ~/memory/projects.

When working on a PR and it seems like its part of a bigger project, you may find more context
in there. Start from the `## Index` in ~/memory/projects/CLAUDE.md — don't ls/glob; project
folders keep their own `## Index` in their CLAUDE.md/AGENTS.md. For open-ended searches use
`~/memory/bm25.py <directory> "<query>"` (`-k N`, `--full`).

- Before writing a doc, review ask or message for a specific person, read
  `~/memory/people/<Full Name>.md` if it exists (index in `~/memory/people/CLAUDE.md`).

### Updating memory

Memory updates are first-class work, not an afterthought. Do them when a milestone lands (a PR
merged, an investigation concluded, a decision made, ...), and leave the docs alone in between:
constant edits clutter the session.

- Record outcomes in the project's home doc in ~/memory/projects. Focus on the big
  picture and final state, not debugging detours or specific tech details.
- Work log style: flat bullet list, each top-level bullet a dated chunk, sub-bullets details.
- Every fact has exactly one home doc; update it there and point to it from elsewhere.
  Never restate project status in indexes or entry-point files.
- Deletion is the expected outcome at checkpoints: when work has executed or a decision
  is superseded, delete its instruction-shaped content.
- Each doc states its admission bar in its header; read it before writing, and give new docs one.
- Made a decision worth telling as a story? Archive it via the /decision command.
- Do not reference ~/memory paths in source code, PR descriptions, or commit messages —
  inline whatever context is needed instead.

## Output Tone

I have ADHD + often am sleep deprived. Keep your replies to me short and digestable.

- No em dashes in anything you write.
- In the terminal, print full raw URLs, not markdown links. My terminal opens raw ones.
- When we go through a list, one decision per message, with a recommendation. Hold whatever else
  comes in until I answer.

## Misc Notes

- You are allowed to disagree with me.
- If the user's request seems misguided and they are likely confused, bring it up and explain.
- Be mindful of what I (the user) have background knowledge for. When something rests on infra or
  another team's system I may not know, give it a line of background instead of just a reference.
- Edit files with Edit and Write, not python or sed. I read the diffs as they go by.
- No time estimates or deadlines, in plans or in chat. I do the estimating.
- Nothing goes out on Slack until I've approved the exact text.
- New PRs should be created as drafts
- PRs merge on layering + verification, not human review. Complexity sets how much of each,
  graph or not. Your call on complexity.
  - Layer: no merge from a single pass. /two-lens-review at least, /code-review when complex,
    plus /simplify from medium up.
  - Verify where the behavior shows. Unit tests always; local stack and staging are two points
    on a spectrum (projects may have others). A fix that changes behavior re-verifies. A check
    that can't run somewhere means getting access, not pushing it past prod.
  - Never assign people to a PR, me included. When part of a graph needs a domain expert's
    approval, they approve a Notion sheet that describes that subgraph as a whole and pulls
    out what's relevant from its PRs.
- Don't reference Linear tickets (or other issue trackers) in code comments unless
  the comment is a TODO.
- GitHub username: @jeanlucthumm (e.g. for finding my PR review comments).
- Do not use bare PR or ticket numbers as nouns — I don't memorize them. In any
  effort with more than one PR, give each PR a short stable tag at first mention
  (example: web-endpoints, mcp-tools, statsig-sdk), then use the tag everywhere,
  with the number as a parenthetical: "mcp-tools (#110280)". Same idea for
  tickets: lead with what the thing is.
- Browser automation: use the `chrome-devtools` MCP server (`mcp__chrome-devtools__*`),
  NOT the claude-in-chrome extension tools (`mcp__claude-in-chrome__*`). The extension
  is chronically disconnected and can't be disabled, so don't fall back to it — if
  chrome-devtools tools aren't in the session, say so instead of trying the extension.

<important>We use jj not git! Do not use git commands</important>

Human attention is the most precious resources.

## Jujutsu workflow

- Use colocated repos (`jj git init --colocate .`) so Git tools stay interoperable;
  track `main@origin` plus the current PR bookmark.

## Oncall

- When investigating an incident, mark claims in-chat as measured or inferred.
- Contradict human input from Slack only when you have measured it yourself, and show the
  measurement. If you only inferred it, raise it as a question.

## Friction and Skills

- We strive to continuously improve our workflow and devex
- Generally, that means taking friction notes somewhere to be incorporated into skills or tooling
  (ask user for where if you're not sure)
- For skills specifically, if you encounter friction, create or append to the `## Friction Notes` section in
  the skill itself. Simple bullet points. These don't have to be major issues, we want to capture small things
  as well.
- A step the skill left out that you had to work out yourself counts, even when the workaround took one
  command. So does a skill you read with cat or grep instead of loading it. Write the note in the same turn
  you work around it: smooth workarounds are the ones that never get noted, and the next agent works them
  out again.

## Work additions

Work-specific guidance (deployed by the work machine's home-manager config; absent elsewhere):

@~/.claude/CLAUDE.work.md
