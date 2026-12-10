# decision-panel

One decision card at a time, in the band above the prompt. When JL quotes a line and asks
about it, the agent rewrites that part of the card, so the card gets better in place
instead of the answer landing in a new chat message. He answers yes or no, the card is
archived, and the next queued card takes its place.

- Agent tools (deferred): `mcp__decision-panel__show`, `__edit`, `__resolve`, `__read`. A card goes up
  only when JL asks (`/background-decisions`, "put it in the panel"); discussion-type calls stay in chat.
- Asking: select text in the card (fullscreen) and type the question: the first keystroke
  quotes the selection ahead of it. Text selected anywhere else still waits for ⌥q (the
  quote-reply mod), and so does a selection made while a turn's output is moving the band.
  While a card is open, each of JL's prompts carries a short note telling the agent which
  section he quoted and to edit the card, then reply "·".
- What changed: no marks on the card; the band scrolls to the first change and the header
  shows the version. The agent's one-line note goes to the version history and archive.
- Files: `~/.local/share/decision-panel/sessions/<session id>.json` holds the queue and is
  restored after a restart. `~/.local/share/decision-panel/decided/<date>-<id>.md` holds
  each answer with the final card and its version notes.
- `/decisions` lists the open card, the queue and the latest answers.

Loading: every new session loads it (`jl.claude.pluginDirs` in `~/nix`). A session that was
already running when it was added needs a restart: `CLAUDE_CODE_PLUGIN_DIRS` is read at
startup and `/reload-plugins` doesn't pick it up. To bring one in without a restart, load the
plugin-authoring skill there and copy this folder into the mods folder that skill names; delete
that copy before the session restarts, or two plugins named decision-panel load.
