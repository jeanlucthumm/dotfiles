---
name: review-tui
description: Hand the user a tuicr command for reviewing a jj PR, then act on the comments he leaves. Trigger on "let me review", "let me look at the diff myself", "give me the tuicr command", or /review-tui. NOT for nvim/LSP review (review-nvim) or autonomous review (two-lens-review).
---

Put the tuicr command on his clipboard; he runs it in his own terminal.

```
echo -n "cd <ws-dir> && tuicr -w" | clip
```

`-w` is one PR layer (@ vs @-). `-r 'trunk()..@'` for the whole stack,
`-r <change-id>` for a mid-stack layer. `<ws-dir>` is the workspace this
conversation is about (absolute path). Say what's on the clipboard, one line,
then keep working.

He pastes the review back (`y` in tuicr copies it). Act on each comment as
written; questions get answered in chat, not coded. If he says he's done
without pasting, read it yourself:

```
tuicr review list --repo <ws-dir>          # pick the slug
tuicr review comments --session <slug> --repo <ws-dir>
```

Then `tuicr review clear --session <slug> --repo <ws-dir>` so the next round
starts fresh.
