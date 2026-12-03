---
name: catchup-release-notes
description: Catch up on Claude Code releases since the last nix generation: what changed, what breaks in the config, what's worth adopting. Explicit use only: /catchup-release-notes [from-version].
disable-model-invocation: true
---

Range: the `claude-code-<ver>` in the previous generation's closure (`nix-store -qR` on the newest two `/nix/var/nix/profiles/system-*-link`; the Home Manager profile on HM-only hosts) up to `claude --version`. An argument overrides the from-version.

Source: `https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md`. Ten releases run ~200KB, mostly `Fixed`, so don't read the range raw: Added/Removed in full, then Changed and Improved minus cloud-provider and enterprise lines (Bedrock, Foundry, Vertex/Agent Platform, gateway, self-hosted runner, OTel, Windows, admin/managed settings). Grep Fixed only for something already hit.

Cross-check against the setup (`autoimport/modules/claude/` in ~/nix for settings, hooks, allow rules and rc units; `~/.claude/mods`; `~/.claude/skills`) for:

- breakage: removed or renamed settings, permission or hook semantics the config relies on;
- adoption: features worth wiring in, each with the concrete change. Propose, don't apply.

Write it as a new top section of `~/nix/proposals/claude-code-releases/PROPOSAL.md`, following that file's header. Chat gets the short version: versions, breakage verdict, what got proposed.
