---
name: review-nvim
description: Pop an LSP-enabled Neovide code-review window for a jj workspace PR and auto-act on the comments when the user closes it. Trigger when the user says things like "lemme review in neovim", "open this in nvim", "let me look at the diff myself", "spin up a review window", or invokes /review-nvim. Works in any jj-colocated repo with .claude/worktrees workspaces.
---

# review-nvim

Launch a human code review of a jj workspace's PR commit in Neovide via
`review-pr`, then act on the comments that come back.

## Steps

1. **Pick the target workspace.** Infer it: the workspace this conversation is
   about, or the session's own worktree. If several are plausible, list
   candidates (`jj workspace list`) and ask. The target is a name under
   `<repo>/.claude/worktrees/` or a path to a jj workspace.

2. **Launch in background Bash** (never blocking the conversation):

   ```
   review-pr --spawn <workspace-name>
   ```

   A bare workspace name resolves relative to the CURRENT directory, so when
   the session's cwd is already inside a worktree (background sessions usually
   are), the name nests and fails with "no jj workspace at
   .../<ws>/.claude/worktrees/<ws>". Pass the absolute workspace path instead:
   `review-pr --spawn <repo>/.claude/worktrees/<workspace-name>`.

   **Base selection (stacked PRs):** the diff base defaults to `@-` (the
   tip's parent), so the review shows exactly one PR layer — right for the
   1-commit-per-PR workflow, including upper layers of a stack. Pass
   `--base 'trunk()'` only when Jean-Luc explicitly wants the whole
   unmerged stack as one combined view (any revset works; the script takes
   its merge-base with the tip). To review a mid-stack layer no workspace
   sits on, create a workspace on that commit first. Installed copies
   older than the `--base` flag always diff against merge-base with trunk
   (combined view); if `--base` errors as unknown, use the ad-hoc build
   below or rebuild via `nh`.

   If `review-pr` is not on PATH (home config not rebuilt yet), build it ad hoc:

   ```
   nix build --impure --expr 'let f = builtins.getFlake "path:/Users/jeanlucthumm/nix"; pkgs = import f.inputs.nixpkgs { system = "aarch64-darwin"; }; in pkgs.callPackage /Users/jeanlucthumm/nix/autoimport/packages/_derivations/review-pr.nix {}' -o /tmp/review-pr-bin
   /tmp/review-pr-bin/bin/review-pr --spawn <workspace-name>
   ```

3. **Tell the user the window is up** (one line: workspace, base rev), then
   keep working or chatting. Do not poll; the background task completes when
   they close the editor (`q`) and its stdout contains the review comments.

4. **When the comments arrive, act on them without being asked:**
   - `ISSUE`: must fix.
   - `QUESTION`: answer inline in chat; do not change code for these.
   - `NOTE`: use judgment; may include suggested changes.
   - `No comments. Review finished with nothing to address.` means a clean
     review: say so and move on.
   Report back what was fixed/answered when done. Remember comments reference
   `file:line` on the new side and `file:~line` on the old side of the diff.

## Debugging

- The nvim instance listens on `/tmp/review-pr-<name>.sock`; drive it with
  `nvim --server <sock> --remote-expr/--remote-send`. Verify LSP with a real
  request (hover/documentSymbol), not client attachment.
- Known gotchas (left pane has no LSP by design, tsserver OOM fix, statusline
  shows only progress) are in the `nvim-review-flow` memory for this project.

## Friction Notes

- 2026-11-24: Neovide was commented out of the nix config (broken 0.17.1 build), so `--spawn`
  failed with "neovide not found on PATH". Re-enabled the same day; if it's missing again,
  prepend a store copy (`ls -d /nix/store/*neovide*-signed`) to PATH.
- codediff.nvim is unpinned, so a major bump can break review.nvim (2026-11 v4:
  `vim/filetype ... gsub (a nil value)`). Check upstream review.nvim for a fix first. lazy
  loads the GitHub fork (no `dev = true`): fix in the local checkout, push, then
  `nvim --headless "+Lazy! update review.nvim" +qa`.
- On a large monorepo the first open can take a minute or more with a blank start screen (big tree,
  fresh git index). Wait; re-running `Review workspace` just stacks duplicate review tabs.
- Smoke test without the user: `review-pr --headless <throwaway jj repo>`, drive the socket.
  `--remote-expr` quoting is painful; use `luaeval('dofile("/path/step.lua")')`. To test an
  unpushed checkout, append `"+set rtp^=<checkout>"` before `"+Review workspace"` in a copy of
  the script (lazy resets rtp, so `--cmd` doesn't stick).
