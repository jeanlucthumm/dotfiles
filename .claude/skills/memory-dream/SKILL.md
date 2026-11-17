---
name: memory-dream
description: Deep consolidation ("dream") of one ~/memory/projects folder: merge facts into their home doc, cut executed and superseded content, fix the index. Explicit use only: /memory-dream <folder>.
disable-model-invocation: true
---

Consolidate the memory folder in $ARGUMENTS (a `~/memory/projects/<name>` dir; ask if missing). The goal is docs that read as current truth, not a fresher index. The memory conventions in `~/.claude/CLAUDE.md` ("Updating memory") are the spec.

You coordinate; fresh subagents read and edit. Snapshot the folder to `$TMPDIR` first. Small folder: one subagent. Big folder: one per group of subfolders, disjoint scopes. Give each its scope plus the Docs, Index and Rails sections. Route the cross-scope findings they report to the owning agent. Write the root index last, from their reports, and report a fix if this folder's line in the parent `~/memory/projects` index went stale (don't edit it). Finish with a fresh read-only auditor comparing against the snapshot for lost content and stale present-tense claims; fix what it finds.

## Docs (most of the work)

- One home per fact: merge facts restated across docs into their home; point to it from elsewhere.
- Delete instruction-shaped content for executed work: done plan nodes, launch instructions, superseded snapshots and meeting prep. The home doc keeps a dated work-log line as residue. Whole spent docs go the same way, citing their admission bar. Before deleting, move durable know-how (gotchas, traps, how-tos still true) to its home; only executed-work instructions die.
- Fix contradictions at the source. Every present-tense claim in a home doc (Context, Reference, not just lines you touch) must match its latest work-log entries and any plan or run-state doc. Finished workstream sections collapse to one line pointing at the log.
- Facts that may still matter but have no home (unsourced, undated, off-topic) go verbatim to `_archive/<today>.md` with an origin note.
- Skill friction sections found in docs: report them (which skill, the notes) instead of archiving.
- Relative dates become absolute, except in quoted speech and frozen evidence files.

## Index

- Index and map lines say what an entry is, never its status; status lives in the home doc. Strip status from lines you touch.
- One line per live file or subdir, under a `## Index` (add one if missing); fix dead references. Leave "See its CLAUDE.md" pointers alone when CLAUDE.md symlinks to AGENTS.md.

## Rails

- Freshness: before rewriting anything that states current state, read its sources (home doc, plan or run-state doc) to the latest dated entry. Read-only live checks (gh, dig) are fine; record results as "measured <date>".
- Coverage: checklist every doc in scope; skip nothing silently.
- Stay in scope: report cross-scope fixes instead of making them.
- Itemized edits. A fully spent doc may be deleted or cut to a stub; never regenerate a live doc whole. No style edits beyond consolidation.
- Only `.md` files in scope. Leave frozen evidence alone (findings/, evidence/, resources/, round-numbered Q&A dirs). Don't stage or commit.

## Report

Per doc: facts merged, executed content deleted, contradictions fixed, items archived. Then cross-scope findings, skill friction found, and index changes. A near no-op is fine.

## Friction Notes

- 2026-11-17: review patches must be built from real files only; `diff -ruN` follows the CLAUDE.md -> AGENTS.md symlinks and doubles those hunks.
- 2026-11-17: the undated-fact quarantine archived a real note (`user-notes.md`). Pending JL's review on whether the rule is too eager.
- 2026-11-17 (chat-adapter): with one subagent covering the root doc, its brief must carve out the root `## Index`, or the subagent and the coordinator both write it.
- 2026-11-17 (chat-adapter): the auditor found a durable fix plus its owners buried in a deleted run-state log (goval-iac "Busy" wedge). Run-state sections hide how-tos inside narrative, so sweep them line by line before cutting.
