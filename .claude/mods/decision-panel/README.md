# decision-panel

One decision card at a time, in the band above the prompt. When JL quotes a line and asks
about it, the agent rewrites that part of the card, so the card gets better in place
instead of the answer landing in a new chat message. He answers yes or no, the card is
archived, and the next queued card takes its place. JL, after five cards in a day
(2026-12-10): "this is a major improvement on decision making workflow".

- Agent tools (deferred): `mcp__decision-panel__show`, `__edit`, `__close`, `__read`, `__focus`.
  A card goes up only when JL asks (`/background-decisions`, "put it in the panel");
  discussion-type calls stay in chat. `focus` brings a queued card up now ("let me do
  decision 5 first"); the open one goes back to the front of the queue, unanswered. `close`
  archives a card JL settled in chat, with his latest message attached by the mod, so the
  agent never retypes his answer (an optional note keeps conditions and follow-ups).
- Asking: select text anywhere (fullscreen) and type, paste or dictate: the first keystroke
  or paste quotes the selection ahead of it, once. A paste over about 800 characters (long
  dictation) lands as a `[Pasted text #N]` chip with no edit event; the quote goes in ahead
  of the chip by a fill, and the chip still expands on send. This mod does it for every selection, not just
  the card's, because only it knows when the card's band moves. ⌥q (the quote-reply mod)
  still quotes by hand. While a card is open, each of JL's prompts carries a short note
  telling the agent which section he quoted and to edit the card, then reply "·".
- What changed: no marks on the card; the band scrolls to the first change and the header
  shows the version. The agent's one-line note goes to the version history and archive.
- Files: `~/.local/share/decision-panel/sessions/<session id>.json` holds the queue and is
  restored after a restart. `~/.local/share/decision-panel/decided/<date>-<id>.md` holds
  each answer with the final card and its version notes.
- `/decisions` lists the open card, the queue and the latest answers.

How the engine treats a selection (measured 2026-12-10 in a throwaway fullscreen session):

- A selection in the transcript is anchored to its text. Output streaming past it and the
  prompt growing leave it alone.
- A selection in the card's band is screen cells: when the band moves, the same cells read
  other text. So a card selection made while a turn runs is not auto-quoted (⌥q it); one
  made before the turn still is, while it reads the same. A selection whose text changes
  right after a move is taken for drift.
- `$.ui.selection()` keeps the last selection after a click hides its highlight, after Esc,
  and through the turn of the prompt it went with; it clears when that turn ends. A prompt
  you send, or a press on the card, marks the selection then present as used. A click
  elsewhere can't be seen (no terminal pointer event), so typing after one still quotes.
- A drag made while lines are scrolling past captures a garbled span; select once they stop.

Loading: every new session loads it (`jl.claude.pluginDirs` in `~/nix`). A session that was
already running when it was added needs a restart: `CLAUDE_CODE_PLUGIN_DIRS` is read at
startup and `/reload-plugins` doesn't pick it up. To bring one in without a restart, load the
plugin-authoring skill there and copy this folder into the mods folder that skill names; delete
that copy before the session restarts, or two plugins named decision-panel load.

## Friction Notes

- 2026-12-09: Running sessions don't load the global plugin dir: `CLAUDE_CODE_PLUGIN_DIRS`
  is read at start, and `/reload-plugins` didn't help. Stopgap: a dev-mods copy.
- 2026-12-09: Auto-quote on a 0.5 s stillness timer quoted mid-drag. The terminal has no
  selection-end or mouse-up event; the quote now waits for the first keystroke.
- 2026-12-09: Feedback loop: a quote grew the prompt, moved the band, and the same screen
  cells read back as a new selection (4 quotes from one drag). Fixed with move timestamps.
- 2026-12-09: `prompt.change` doesn't fire on keystrokes and can't rewrite; `prompt.edit` does both.
- 2026-12-10: No way to reorder the queue or defer the open card (the workaround resolved a
  card with a non-answer). Added `focus`.
- 2026-12-10: `resolve` made the agent retype an answer JL had just given in chat ("what's the
  point of the resolve if I already message you"). Now `close`, which attaches his message.
- 2026-12-10: Yes awaited `$.prompt.submit`, which from a press resolves only once the
  session is idle: a press during a turn ran past the hook's 10 s budget. It no longer awaits.
- 2026-12-10: Auto-quote "stopped working" in the hub: every peer message starts a turn, and
  a card selection seen during any turn was marked used, even one made while idle whose
  text never changed. Now only a change of text during a turn counts as drift.
- 2026-12-10: Dictation (Granola, Whisper) didn't quote. Short pastes fire `prompt.edit` like
  keys, but a paste over about 800 characters becomes a chip and fires only `prompt.change`
  (origin `engine`). The mod now quotes ahead of a new chip.
- Card content problems (live status on cards, oversized glosses) are logged in the
  `/background-decisions` command's Friction Notes, not here.
