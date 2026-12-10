import { atom, read, update } from 'claude-code'
import type { EngineInterface as Api, PromptChangeInput, PromptEditInput, Register, UiSelection } from 'claude-code'

import type { Decision, Panel, ResolvedEntry, Section } from '../types'

const PLUGIN = 'decision-panel'
const TOOLS = {
  show: `mcp__${PLUGIN}__show`,
  edit: `mcp__${PLUGIN}__edit`,
  close: `mcp__${PLUGIN}__close`,
  read: `mcp__${PLUGIN}__read`,
  focus: `mcp__${PLUGIN}__focus`,
} as const
const SELECT = `select:${Object.values(TOOLS).join(',')}`

const EMPTY: Panel = { current: null, queue: [], done: 0, resolved: [] }
// Change the tag when Panel's fields change: it declines what an older
// version stored, which outlives a reload.
const panel = atom({ plugin: 'decision-panel', key: 'panel' } as const, EMPTY, {
  shape: 'panel-1',
})

const TITLES: Record<string, string> = {
  fyi: 'Decided without you',
  background: 'Background',
  call: 'The call',
  risk: 'Risk',
  recommendation: 'Recommendation',
}
const LABEL: Record<string, string> = { ...TITLES, title: 'title', question: 'question' }

// The band's id, as the last draw saw it, for scrolling to what changed.
let bandId: string | undefined
let nameCache: string | undefined
// The open card, kept for the selection poll, which can't wait on state reads.
let openCard: Decision | null = null
// JL's latest prompt while cards were up: `close` keeps it with the card.
let lastPrompt: { text: string; at: string } | undefined

const pad = (n: number) => String(n).padStart(2, '0')
// Local time, as JL reads it in the archive.
const stamp = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
    .replace(/-$/, '') || 'decision'

const all = (p: Panel) => [...(p.current ? [p.current] : []), ...p.queue]

// ---------- where things live ----------

const home = ($: Api) => $.plugin.root.replace(/\/\.claude\/.*$/, '')
const dataDir = ($: Api) => `${home($)}/.local/share/decision-panel`

async function sessionFile($: Api) {
  return `${dataDir($)}/sessions/${await $.session.id()}.json`
}

// The session's display name lives in ~/.claude/sessions/<pid>.json.
async function sessionName($: Api): Promise<string> {
  if (nameCache !== undefined) return nameCache
  const id = await $.session.id()
  const dir = `${home($)}/.claude/sessions`
  try {
    for (const entry of await $.fs.list(dir)) {
      if (!entry.name.endsWith('.json')) continue
      try {
        const d = JSON.parse(String(await $.fs.read(`${dir}/${entry.name}`)))
        if (d.sessionId === id) return (nameCache = String(d.name ?? ''))
      } catch {
        // another session's file mid-write
      }
    }
  } catch {
    // no sessions folder
  }
  return (nameCache = '')
}

async function save($: Api, p: Panel) {
  openCard = p.current
  try {
    await $.fs.write(await sessionFile($), JSON.stringify(p, null, 1))
  } catch (err) {
    $.ui.toast(`decision-panel: could not save the queue (${String(err)})`)
  }
}

// ---------- the card as text ----------

function cardMarkdown(d: Decision, withIds: boolean): string {
  const out = [`# ${d.title}`, '', `${d.id} · v${d.version} · from ${d.from || 'unknown session'} · opened ${d.createdAt}`, '']
  for (const s of d.sections) {
    out.push(withIds ? `## ${s.title}  [section: ${s.id}]` : `## ${s.title}`, '', s.body, '')
  }
  out.push(withIds ? `**${d.question}**  [section: question]` : `**${d.question}**`)
  return out.join('\n')
}

function archiveMarkdown(d: Decision, answer: string, note: string, at: string): string {
  const log = d.log.map(l => `- v${l.version} (${l.at}): ${l.note}`).join('\n')
  return [
    cardMarkdown(d, false),
    '',
    '---',
    '',
    `**Closed** ${at}`,
    '',
    answer,
    ...(note ? ['', `**Note:** ${note}`] : []),
    '',
    '**Versions**',
    '',
    log,
    '',
  ].join('\n')
}

// ---------- quotes ----------

const norm = (s: string) =>
  s
    .replace(/[*_`#>[\]()|•·]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

// Which part of the card a quote in the prompt comes from, by shared runs of
// three words (a selection copies the drawn text, so markdown marks are gone).
function quotedPart(text: string, d: Decision): string | undefined {
  const quote = text
    .split('\n')
    .filter(l => /^\s*>/.test(l))
    .map(l => l.replace(/^\s*>\s?/, ''))
    .join(' ')
  const words = norm(quote).split(' ').filter(Boolean)
  if (words.length === 0) return undefined
  const runs =
    words.length < 3 ? [words.join(' ')] : words.slice(0, -2).map((_, i) => words.slice(i, i + 3).join(' '))
  const parts: [string, string][] = [
    ['title', d.title],
    ...d.sections.map(s => [s.id, s.body] as [string, string]),
    ['question', d.question],
  ]
  let best: string | undefined
  let bestHits = 0
  for (const [id, body] of parts) {
    const hay = norm(body)
    const hits = runs.filter(r => hay.includes(r)).length
    if (hits > bestHits) {
      best = id
      bestHits = hits
    }
  }
  return bestHits > 0 ? best : undefined
}

// The first part the latest version changed, to scroll the band to it.
function firstChangedKey(d: Decision): string | undefined {
  const part = ['title', ...d.sections.map(s => s.id), 'question'].find(id => d.changed.includes(id))
  return part === undefined ? undefined : `part:${part}`
}

// ---------- a selection is quoted at the next keystroke ----------

// Typing with text selected quotes it: no event marks the end of a mouse
// selection, so the quote waits for the person's first keystroke or paste
// after it (prompt.edit) and goes in ahead of what they typed. Each selection
// is quoted once. A poll tracks when the selection changes.
//
// A selection in a transcript row (it has a requestId) keeps its text while
// output streams and the prompt grows: the engine anchors it to the row. Any
// other is screen cells read back as drawn now, and the decision card's band
// moves: when the prompt box changes size, the band redraws to another
// layout or scrolls, or a turn's output is under way. After a move the same
// cells read other text. Each move stamps `lastMoveAt`; a change of such a
// selection's text with a move since the previous poll (less the time a move
// takes to be drawn) is the band moving, not the person: it marks the
// selection used until they select anew or it clears.
//
// The engine also keeps a selection after a click hides its highlight, and
// through the turn of the prompt it went with: a prompt of the person's, or a
// press on the card, marks the selection then present used.
const POLL_MS = 250
const DRAW_LAG_MS = 100
let lastMoveAt = Number.NEGATIVE_INFINITY
let lastPollAt = Number.NEGATIVE_INFINITY
let seenSelection: string | undefined
let seenFromCard = false
let usedSelection = false
// The band's layout as last drawn: a new one is a move.
let bandLayout: string | undefined

const movedSince = (t: number) => lastMoveAt >= t - DRAW_LAG_MS
const noteMove = async ($: Api) => {
  lastMoveAt = await $.clock.now()
}

function forgetSelection() {
  seenSelection = undefined
  seenFromCard = false
  usedSelection = false
}

// Card text, as the band draws it: short selections appear in it whole,
// longer ones share most of their three-word runs with it (the drawn text has
// no markdown marks and may hold the band's own labels).
function isFromCard(text: string, d: Decision): boolean {
  const hay = norm([d.title, ...d.sections.map(s => `${s.title} ${s.body}`), d.question].join(' '))
  const words = norm(text).split(' ').filter(Boolean)
  if (words.length < 3) return words.join(' ').length >= 4 && hay.includes(words.join(' '))
  const runs = words.slice(0, -2).map((_, i) => words.slice(i, i + 3).join(' '))
  return runs.filter(r => hay.includes(r)).length / runs.length >= 0.6
}

// As the quote-reply mod does on ⌥q: the selection as a > quote on its own
// paragraph, here ahead of what the person just typed at `start`.
function quoteAhead(draft: string, start: number, text: string): string {
  const before = draft.slice(0, start)
  const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  return `${lead}${text.replace(/^/gm, '> ')}\n\n`
}

// Takes in the selection as read now; `since` is when it was last read.
async function observe($: Api, sel: UiSelection, text: string, since: number) {
  const inRow = sel.requestId !== undefined
  const fromCard = !inRow && openCard !== null && isFromCard(text, openCard)
  if (!inRow && (fromCard || seenFromCard) && (await $.session.info()).state?.status === 'busy') {
    // A turn's output moves the band in ways no event shows, so a card
    // selection whose text changes during a turn can't be told from drift.
    // One made before the turn, still reading the same, stays good: a busy
    // hub starts a turn for every peer message.
    lastMoveAt = await $.clock.now()
    if (text === seenSelection) return
    seenSelection = text
    seenFromCard = fromCard
    usedSelection = true
    return
  }
  if (text === seenSelection) return
  usedSelection = !inRow && seenSelection !== undefined && movedSince(since)
  seenSelection = text
  seenFromCard = fromCard
}

async function pollSelection($: Api) {
  const now = await $.clock.now()
  const previous = lastPollAt
  lastPollAt = now
  const sel = await $.ui.selection()
  const text = sel?.text.trim()
  if (!sel || !text) return forgetSelection()
  await observe($, sel, text, previous)
}

// The selection present now is not to be quoted: it went with a prompt, or a
// press on the card took its highlight down.
async function dropSelection($: Api) {
  const text = (await $.ui.selection())?.text.trim()
  if (!text) return
  if (text !== seenSelection) seenFromCard = openCard !== null && isFromCard(text, openCard)
  seenSelection = text
  usedSelection = true
}

// The selection to quote now, marked used, when there is one not yet used
// that isn't already in the draft (⌥q put it there) or in what was inserted.
async function takeSelection($: Api, draft: string, inserted: string): Promise<string | undefined> {
  const sel = await $.ui.selection()
  const text = sel?.text.trim()
  if (!sel || !text) return undefined
  await observe($, sel, text, lastPollAt)
  if (usedSelection) return undefined
  usedSelection = true
  if (norm(draft).includes(norm(text)) || norm(inserted).includes(norm(text))) return undefined
  return text
}

// The edit with the selection's quote ahead of what was typed or pasted.
async function withQuote($: Api, e: PromptEditInput): Promise<PromptEditInput> {
  if (e.inputText === '') return e
  const text = await takeSelection($, e.text, e.inputText)
  return text === undefined ? e : { ...e, inputText: `${quoteAhead(e.text, e.start, text)}${e.inputText}` }
}

// A paste past the editor's size limit, as dictation apps make, lands as a
// chip ("[Pasted text #2 +40 lines]") through prompt.change, with no
// prompt.edit. A chip not seen before gets the quote ahead of it, by a fill.
const PASTE_CHIP = /\[Pasted text #(\d+)[^\]]*\]/g
const seenPastes = new Set<string>()

async function quoteAheadOfPaste($: Api, e: PromptChangeInput) {
  const fresh = [...e.text.matchAll(PASTE_CHIP)].filter(m => !seenPastes.has(m[1]!))
  for (const m of fresh) seenPastes.add(m[1]!)
  const chip = fresh.at(-1)?.[0]
  if (chip === undefined) return
  const text = await takeSelection($, e.text.replace(chip, ''), '')
  if (text === undefined) return
  // prompt.change only observes: the fill goes in once it has returned.
  $.clock.after(0, () => {
    void (async () => {
      const box = await $.prompt.read()
      const at = box.text.lastIndexOf(chip)
      if (at < 0) return
      const quote = quoteAhead(box.text, at, text)
      await $.prompt.fill({
        text: box.text.slice(0, at) + quote + box.text.slice(at),
        mode: 'replace',
        cursor: box.cursor >= at ? box.cursor + quote.length : box.cursor,
      })
    })().catch(() => {})
  })
}

// ---------- the changes the tools make ----------

type ShowIn = {
  title?: unknown
  fyi?: unknown
  background?: unknown
  extra?: unknown
  call?: unknown
  risk?: unknown
  recommendation?: unknown
  question?: unknown
  replace?: unknown
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

function buildSections(a: ShowIn): Section[] {
  const out: Section[] = []
  const add = (id: string, body: string, title = TITLES[id] ?? id) => {
    if (body) out.push({ id, title, body })
  }
  const fyi = Array.isArray(a.fyi) ? a.fyi.map(x => `- ${String(x).trim()}`).join('\n') : str(a.fyi)
  add('fyi', fyi)
  add('background', str(a.background))
  if (Array.isArray(a.extra)) {
    for (const x of a.extra as { id?: unknown; title?: unknown; body?: unknown }[]) {
      const title = str(x?.title)
      add(str(x?.id) || slug(title), str(x?.body), title || str(x?.id))
    }
  }
  add('call', str(a.call))
  add('risk', str(a.risk))
  add('recommendation', str(a.recommendation))
  return out
}

type EditIn = {
  section?: unknown
  body?: unknown
  old?: unknown
  new?: unknown
  title?: unknown
  remove?: unknown
}

// Applies edits to a card as one new version; throws with a message the model
// can act on when an edit can't be applied.
function applyEdits(d: Decision, edits: EditIn[], note: string, at: string): Decision {
  // The first edit since JL last sent a prompt starts a fresh set of marks.
  const isFresh = d.seen >= d.version
  const next: Decision = {
    ...d,
    sections: d.sections.map(s => ({ ...s })),
    changed: isFresh ? [] : [...d.changed],
    prev: isFresh ? {} : { ...d.prev },
  }
  const touch = (id: string, before: string) => {
    if (!(id in next.prev)) next.prev[id] = before
    if (!next.changed.includes(id)) next.changed.push(id)
  }
  const swap = (id: string, body: string, e: EditIn) => {
    if (typeof e.body === 'string') return e.body.trim()
    const old = typeof e.old === 'string' ? e.old : ''
    const neu = typeof e.new === 'string' ? e.new : undefined
    if (!old || neu === undefined) throw new Error(`edit of "${id}": give body, or old and new`)
    const at1 = body.indexOf(old)
    if (at1 < 0) throw new Error(`edit of "${id}": old text not found; call ${TOOLS.read} for the card as it stands`)
    if (body.indexOf(old, at1 + 1) >= 0) throw new Error(`edit of "${id}": old text occurs more than once; quote more of it`)
    return body.slice(0, at1) + neu + body.slice(at1 + old.length)
  }

  for (const e of edits) {
    const id = str(e.section)
    if (!id) throw new Error('every edit needs a section')
    if (id === 'title') {
      touch('title', next.title)
      next.title = swap(id, next.title, e)
      continue
    }
    if (id === 'question') {
      touch('question', next.question)
      next.question = swap(id, next.question, e)
      continue
    }
    const i = next.sections.findIndex(s => s.id === id)
    if (e.remove === true) {
      if (i < 0) throw new Error(`no section "${id}" to remove`)
      next.sections.splice(i, 1)
      next.changed = next.changed.filter(c => c !== id)
      continue
    }
    if (i < 0) {
      const body = str(e.body)
      if (!body) throw new Error(`no section "${id}"; to add it, give body and title`)
      const title = str(e.title) || TITLES[id] || id
      const at2 = next.sections.findIndex(s => s.id === 'call')
      next.sections.splice(at2 < 0 ? next.sections.length : at2, 0, { id, title, body })
      touch(id, '')
      continue
    }
    const s = next.sections[i]!
    touch(id, s.body)
    if (typeof e.body === 'string' || typeof e.old === 'string') s.body = swap(id, s.body, e)
    if (str(e.title)) s.title = str(e.title)
  }

  next.version = d.version + 1
  next.note = isFresh || !d.note ? note : `${d.note}; ${note}`
  next.log = [...d.log, { version: next.version, note, at }]
  next.updatedAt = at
  return next
}

const withCard = (p: Panel, id: string, fn: (d: Decision) => Decision): Panel => ({
  ...p,
  current: p.current?.id === id ? fn(p.current) : p.current,
  queue: p.queue.map(d => (d.id === id ? fn(d) : d)),
})

// His words without the lines he quoted, short enough for a list.
function gist(text: string): string {
  const own = text
    .split('\n')
    .filter(l => !/^\s*>/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return own.length > 120 ? `${own.slice(0, 119)}…` : own || '(only a quote)'
}

// `answer` goes in the archive whole; `summary` in the lists of latest answers.
async function resolveCard($: Api, id: string, answer: string, summary: string, note: string) {
  const p0 = await read($, panel)
  const d = all(p0).find(x => x.id === id)
  if (!d) throw new Error(`no open or queued card "${id}"`)
  const at = stamp()
  let file = `${dataDir($)}/decided/${at.slice(0, 10)}-${d.id}.md`
  // A refused write must not keep the card open: the answer still lands.
  await $.fs.write(file, archiveMarkdown(d, answer, note, at)).catch((err: unknown) => {
    file = `(not archived: ${String(err)})`
  })
  const entry: ResolvedEntry = { id: d.id, title: d.title, answer: summary, resolvedAt: at, file }
  const p1 = await update($, panel, p => {
    const wasCurrent = p.current?.id === id
    const queue = p.queue.filter(x => x.id !== id)
    const current = wasCurrent ? (queue.shift() ?? null) : p.current
    return {
      current,
      queue,
      done: current === null ? 0 : wasCurrent ? p.done + 1 : p.done,
      resolved: [...p.resolved, entry].slice(-50),
    }
  })
  await save($, p1)
  if (p1.current && p1.current.id !== p0.current?.id) scrollTo($, 'start')
  return { entry, next: p1.current }
}

function scrollTo($: Api, to: { key: string } | 'start') {
  const id = bandId
  if (id === undefined) return
  $.clock.after(150, () => {
    void $.ui.scroll({ in: id, to, block: 'nearest' }).catch(() => {})
  })
}

const isPersonsOwn = (kind: string) => kind === 'composer' || kind === 'bridge' || kind === 'sdk'

// ---------- the hooks ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      isDeferred: true,
      name: 'show',
      title: 'Decision panel: show',
      searchHint: 'decision panel card for JL: show a decision, edit it in place, close it',
      whenToUse: 'JL asked for a decision card: he ran /background-decisions or said to put it in the panel.',
      description:
        "Put a decision for JL in his decision panel: a card above his prompt that stays put while the chat scrolls. " +
        'Only when he asks for one: he ran /background-decisions, or said to put it in the panel. Otherwise decisions stay ' +
        'in chat, and so does any call that needs a discussion (people, ownership, anything with back-and-forth). One decision per card; ' +
        'if a card is already open, this one queues behind it and comes up when he answers that one. ' +
        'Fields are markdown, and each holds only what he needs to judge the call. ' +
        'Cards hold only what the decision turns on: live status, pending checks and answers to follow go in the chat, which JL reads ' +
        'alongside the card; write a pending answer as a condition ("if X, ...; if not, ...") and edit the card when it lands. ' +
        'Once it is shown, reply in chat with one line naming it, not its content. ' +
        `When he later quotes a line of the card and asks about it, answer by improving the card with ${TOOLS.edit}, not in chat.`,
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: "What's being decided, in about 8 words" },
          fyi: {
            description: 'Optional: what you decided yourself, one line each (shown above Background as "Decided without you")',
            anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
          },
          background: { type: 'string', description: 'Just the mechanism he needs to judge it' },
          extra: {
            type: 'array',
            description:
              'Optional sections between Background and The call, e.g. the verbatim text under review. Give each its own section so it can be edited alone.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Short id for edits, e.g. "lines"' },
                title: { type: 'string' },
                body: { type: 'string' },
              },
              required: ['title', 'body'],
            },
          },
          call: { type: 'string', description: "Exactly what he's deciding, plus a proposed option when you're confident in one" },
          risk: { type: 'string', description: 'Blast radius, how it is verified, what stops it' },
          recommendation: { type: 'string', description: 'Your recommendation and why, briefly' },
          question: { type: 'string', description: 'The yes/no question he answers' },
          replace: { type: 'string', description: "Optional: an open or queued card's id to rewrite whole, as its next version" },
        },
        required: ['title', 'background', 'call', 'risk', 'question'],
      },
    })
    await $.tool.register({
      isDeferred: true,
      name: 'edit',
      title: 'Decision panel: edit',
      searchHint: 'decision panel: improve the open decision card in place',
      whenToUse: 'JL quoted a line of the decision card above his prompt and asked about it, or part of the card is out of date.',
      description:
        'Improve a decision card in place, usually after JL quotes part of it and asks a question. Rewrite the part his ' +
        'question was about so the question no longer needs asking (add the missing mechanism, fix what was wrong or ' +
        'stale), instead of answering in chat. Keep the card short: replace, do not append a Q&A. ' +
        'Cards hold only what the decision turns on: live status, pending checks and answers to follow go in the chat, which JL reads ' +
        'alongside the card; write a pending answer as a condition ("if X, ...; if not, ...") and edit the card when it lands. ' +
        'Each edit names a section: fyi, background, call, risk, recommendation, an extra section\'s id, "title" or ' +
        '"question". Give body to replace it whole, or old and new to replace one exact passage of it (the source ' +
        `markdown, as ${TOOLS.read} shows it). A section id that does not exist yet is added before The call (give its title); ` +
        'remove: true drops one. All edits in one call make one new version, and the band scrolls to the first change; ' +
        'your note goes to the version history. Then reply in chat with just "·".',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The card; default the open one' },
          note: { type: 'string', description: 'One short line on what changed, for the version history ("Risk: says what stops a bad line")' },
          edits: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                section: { type: 'string' },
                body: { type: 'string', description: 'The whole new body' },
                old: { type: 'string', description: 'An exact passage to replace (with new)' },
                new: { type: 'string' },
                title: { type: 'string', description: "A new section's heading, or a new heading for this one" },
                remove: { type: 'boolean' },
              },
              required: ['section'],
            },
          },
        },
        required: ['note', 'edits'],
      },
    })
    await $.tool.register({
      isDeferred: true,
      name: 'close',
      title: 'Decision panel: close',
      searchHint: 'decision panel: close the card JL settled and bring up the next one',
      whenToUse: 'JL settled the decision card above his prompt in chat: yes, no, the changes he wants, or dropping it.',
      description:
        'Close a decision card once JL has settled it in chat: yes, no, the changes he wants, or dropping it. The ' +
        'final card is archived as a markdown file with his latest message attached automatically, so do not restate ' +
        'his answer; the next queued card takes its place. Then act on his answer.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The card; default the open one' },
          note: {
            type: 'string',
            description: 'Optional: what the archive should keep beside his message (conditions, follow-ups, or his answer when it came from elsewhere)',
          },
        },
      },
    })
    await $.tool.register({
      isDeferred: true,
      name: 'read',
      title: 'Decision panel: read',
      isReadOnly: true,
      searchHint: 'decision panel: read the open decision card and the queue',
      description:
        'Read decision cards as they stand, as markdown with each section\'s id for edit: the open card by default, ' +
        'plus the queue and the latest answers. Use it after a compaction, or before editing a card you have not seen.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'A card id; default the open one' } },
      },
    })
    await $.tool.register({
      isDeferred: true,
      name: 'focus',
      title: 'Decision panel: focus',
      searchHint: 'decision panel: bring a queued card up now; the open one waits next',
      whenToUse: 'JL wants a queued decision card up now, ahead of the open one ("let me do decision 5 first").',
      description:
        "Bring a queued decision card up in JL's panel now. The open card goes back to the front of the queue, " +
        'unanswered and with its versions kept, and comes up again once this one is answered. Use it when he takes ' +
        `the cards in another order; ${TOOLS.close} is only for cards he has settled. ${TOOLS.read} lists the queue with ` +
        'the numbers the panel shows ("Decision 5 of 6").',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'The queued card to bring up' } },
        required: ['id'],
      },
    })
    await $.command.register({
      name: 'decisions',
      description: 'The decision panel: the open card, the queue and the latest answers',
    })

    // After a restart the queue comes back from its file.
    const p = await read($, panel)
    if (p.current === null && p.queue.length === 0 && p.resolved.length === 0) {
      try {
        const saved = JSON.parse(String(await $.fs.read(await sessionFile($)))) as Panel
        if (saved && Array.isArray(saved.queue) && Array.isArray(saved.resolved)) await update($, panel, () => saved)
      } catch {
        // nothing saved for this session
      }
    }
    openCard = (await read($, panel)).current
    $.clock.every(POLL_MS, () => void pollSelection($).catch(() => {}))

    return next(e)
  })

  on('tool.call', { tool: TOOLS.show }, async ($, e) => {
    const a = e as unknown as ShowIn
    const title = str(a.title)
    const question = str(a.question)
    const sections = buildSections(a)
    const missing = ['background', 'call', 'risk'].filter(id => !sections.some(s => s.id === id))
    if (!title || !question || missing.length > 0) {
      return { deny: `Needs title, question and ${['background', 'call', 'risk'].join(', ')}; missing: ${[...(title ? [] : ['title']), ...(question ? [] : ['question']), ...missing].join(', ')}` }
    }
    const at = stamp()
    const from = await sessionName($)
    const replace = str(a.replace)
    const p0 = await read($, panel)

    if (replace) {
      const old = all(p0).find(d => d.id === replace)
      if (!old) return { deny: `No open or queued card "${replace}" to replace` }
      const oldParts: Record<string, string> = Object.fromEntries([
        ['title', old.title],
        ['question', old.question],
        ...old.sections.map(s => [s.id, s.body]),
      ])
      const newParts: Record<string, string> = Object.fromEntries([
        ['title', title],
        ['question', question],
        ...sections.map(s => [s.id, s.body]),
      ])
      const changed = Object.keys(newParts).filter(k => oldParts[k] !== newParts[k])
      const version = old.version + 1
      const d: Decision = {
        ...old,
        title,
        question,
        sections,
        version,
        changed,
        prev: Object.fromEntries(changed.map(k => [k, oldParts[k] ?? ''])),
        note: 'rewritten whole',
        log: [...old.log, { version, note: 'rewritten whole', at }],
        updatedAt: at,
      }
      const p1 = await update($, panel, p => withCard(p, old.id, () => d))
      await save($, p1)
      scrollTo($, 'start')
      return { result: `Card "${d.id}" is now v${version}. Reply in chat with just "·".` }
    }

    // A first card after an empty panel: no earlier message of his settles it.
    if (all(p0).length === 0) lastPrompt = undefined
    const taken = new Set([...all(p0).map(d => d.id), ...p0.resolved.map(r => r.id)])
    let id = slug(title)
    for (let n = 2; taken.has(id); n++) id = `${slug(title)}-${n}`
    const d: Decision = {
      id,
      title,
      from,
      sections,
      question,
      version: 1,
      seen: 1,
      changed: [],
      prev: {},
      note: '',
      log: [{ version: 1, note: 'shown', at }],
      createdAt: at,
      updatedAt: at,
    }
    const p1 = await update($, panel, p =>
      p.current === null ? { ...p, current: d, done: 0 } : { ...p, queue: [...p.queue, d] },
    )
    await save($, p1)
    if (p1.current?.id === id) {
      scrollTo($, 'start')
      return {
        result: `Shown in JL's decision panel as "${id}" (v1). In chat, write one line pointing at it (e.g. "Decision up in the panel: ${title}"), not its content.`,
      }
    }
    return {
      result: `Queued as "${id}" behind "${p1.current?.title}" (${p1.queue.length} waiting). It comes up when he answers the open card.`,
    }
  })

  on('tool.call', { tool: TOOLS.edit }, async ($, e) => {
    const a = e as unknown as { id?: unknown; note?: unknown; edits?: unknown }
    const p0 = await read($, panel)
    const id = str(a.id) || p0.current?.id || ''
    const d = all(p0).find(x => x.id === id)
    if (!d) return { deny: id ? `No open or queued card "${id}"` : 'No card is open' }
    const note = str(a.note) || 'edited'
    const edits = Array.isArray(a.edits) ? (a.edits as EditIn[]) : []
    if (edits.length === 0) return { deny: 'edits is empty' }
    let next: Decision
    try {
      next = applyEdits(d, edits, note, stamp())
    } catch (err) {
      return { deny: err instanceof Error ? err.message : String(err) }
    }
    const p1 = await update($, panel, p => withCard(p, d.id, () => next))
    await save($, p1)
    if (p1.current?.id === d.id) {
      const key = firstChangedKey(next)
      if (key) scrollTo($, { key })
    }
    const where = next.changed.map(c => LABEL[c] ?? next.sections.find(s => s.id === c)?.title ?? c).join(', ')
    return {
      result: `"${d.id}" is now v${next.version} (changed: ${where || 'nothing'}). Reply in chat with just "·".`,
    }
  })

  on('tool.call', { tool: TOOLS.close }, async ($, e) => {
    const a = e as unknown as { id?: unknown; note?: unknown }
    const note = str(a.note)
    const p0 = await read($, panel)
    const id = str(a.id) || p0.current?.id || ''
    if (!id) return { deny: 'No card is open' }
    const said = lastPrompt
    if (!said && !note) return { deny: 'No message of his was seen while cards were up: give his answer in note' }
    const answer = said ? `JL's latest message (${said.at}):\n\n${said.text}` : "No message of JL's was seen while cards were up."
    try {
      const { entry, next } = await resolveCard($, id, answer, said ? gist(said.text) : note, note)
      return {
        result:
          `Closed "${entry.title}", archived to ${entry.file}${said ? ' with his latest message' : ''}. ` +
          (next
            ? `Next card up: "${next.title}" (${next.id}). Act on his answer; when you reply, one line can point at the next card.`
            : 'The queue is empty, so the panel is gone. Act on his answer.'),
      }
    } catch (err) {
      return { deny: err instanceof Error ? err.message : String(err) }
    }
  })

  on('tool.call', { tool: TOOLS.read }, async ($, e) => {
    const a = e as unknown as { id?: unknown }
    const p = await read($, panel)
    const id = str(a.id) || p.current?.id || ''
    const d = all(p).find(x => x.id === id)
    const queue = p.queue.map((x, i) => `- Decision ${p.done + 2 + i}: ${x.id}: ${x.title}`).join('\n') || '(none)'
    const latest = p.resolved
      .slice(-5)
      .map(r => `- ${r.id}: ${r.answer} (${r.resolvedAt})`)
      .join('\n') || '(none)'
    const card = d ? `${d.id === p.current?.id ? `Open: Decision ${p.done + 1}\n\n` : ''}${cardMarkdown(d, true)}` : 'No card is open.'
    return { result: `${card}\n\n---\nQueued:\n${queue}\n\nLatest answers:\n${latest}` }
  })

  on('tool.call', { tool: TOOLS.focus }, async ($, e) => {
    const id = str((e as unknown as { id?: unknown }).id)
    const p0 = await read($, panel)
    if (p0.current?.id === id) return { result: `"${id}" is already the open card.` }
    const up = p0.queue.find(d => d.id === id)
    if (!up) return { deny: `No queued card "${id}"; queued: ${p0.queue.map(d => d.id).join(', ') || 'none'}` }
    const p1 = await update($, panel, p => {
      const rest = p.queue.filter(d => d.id !== id)
      const card = p.queue.find(d => d.id === id)
      return card ? { ...p, current: card, queue: p.current ? [p.current, ...rest] : rest } : p
    })
    await save($, p1)
    scrollTo($, 'start')
    return {
      result:
        `"${up.title}" is up now` +
        (p0.current ? `; "${p0.current.title}" comes up next, after it is answered.` : '.') +
        ' Reply in chat with one line naming it.',
    }
  })

  on('ui.scroll', async ($, e, next) => {
    if (e.component === 'AbovePrompt') await noteMove($)
    return next(e)
  })

  // A selection is quoted at the first keystroke or paste after it, ahead of
  // what was typed. ⌥q fills the box without an edit, so it never lands here,
  // and its quote in the draft keeps this one out. Every edit may move the
  // band, so it is stamped once the selection was looked at.
  on('prompt.edit', async ($, e, next) => {
    const isChange = e.inputText !== '' || e.start !== e.end
    try {
      return await next(await withQuote($, e))
    } finally {
      if (isChange) await noteMove($)
    }
  }).catch(($, e, next) => next(e))

  // A fill (⌥q, a plugin), a clear, a recalled entry, a long paste: the box
  // changed size. A long paste is quoted ahead of, as a typed key is.
  on('prompt.change', async ($, e, next) => {
    try {
      if (e.origin.kind === 'engine') await quoteAheadOfPaste($, e)
    } finally {
      await noteMove($)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'decisions' }, async $ => {
    const p = await read($, panel)
    const lines = [
      p.current ? `Open: ${p.current.title} (v${p.current.version})` : 'No card open.',
      ...p.queue.map((d, i) => `Queued ${i + 1}: ${d.title}`),
      ...(p.resolved.length ? ['', 'Latest answers:'] : []),
      ...p.resolved.slice(-5).reverse().map(r => `- ${r.resolvedAt}  ${r.title}: ${r.answer}\n  ${r.file}`),
      '',
      `Every answer: ${dataDir($)}/decided/`,
    ]
    return { text: lines.join('\n') }
  })

  // While a card is open, every prompt of his carries a short note: what the
  // card is, which part he quoted, and that the card is where answers go.
  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta || !isPersonsOwn(e.origin.kind)) return next(e)
    // The selection outlives the prompt it went with, through its turn.
    await dropSelection($)
    if (e.command) return next(e)
    const p = await read($, panel)
    lastPrompt = all(p).length > 0 ? { text: e.text, at: stamp() } : undefined
    const d = p.current
    if (!d) return next(e)
    if (d.seen < d.version) {
      await update($, panel, x =>
        x.current?.id === d.id ? { ...x, current: { ...x.current, seen: x.current.version } } : x,
      )
    }
    const part = quotedPart(e.text, d)
    const partName = part ? (LABEL[part] ?? d.sections.find(s => s.id === part)?.title ?? part) : undefined
    const note = [
      `[decision-panel] JL's decision panel, above his prompt, shows "${d.title}" (id ${d.id}, v${d.version}` +
        `${p.queue.length ? `; ${p.queue.length} more queued` : ''}).` +
        (partName ? ` He quoted its ${partName}.` : ''),
      `A question about the card: answer by improving the card with ${TOOLS.edit} (rewrite the part he asked about so ` +
        'the question no longer needs asking), then reply in chat with just "·". Answer in chat only what does not belong ' +
        'on the card, or when he asks for a chat answer.',
      `His answer to the card's question (yes, no, or what to change): act on it and close the card with ${TOOLS.close}, ` +
        'which keeps this message with it.',
      `If his message is about something else, ignore this note. Tools not loaded yet: ToolSearch "${SELECT}".`,
    ].join('\n')
    return next({ ...e, context: [...(e.context ?? []), note] })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const p = await read($, panel)
    const d = p.current
    const layout = d
      ? [d.id, d.version, p.done, p.queue.length, e.props.isWorking, e.props.maxRows, e.props.bodyColumns, e.props.scroll.offset].join(':')
      : undefined
    if (layout !== bandLayout) {
      bandLayout = layout
      await noteMove($)
    }
    if (!d) return next(e)
    bandId = e.requestId

    const { Box, Button, Markdown, Text } = $.ui.resolve(e)
    // No change marks: JL tells what changed by reading. Changes are in the version history.
    const n = p.done + 1 + p.queue.length

    const yes = async () => {
      await dropSelection($)
      const cur = (await read($, panel)).current
      if (!cur) return
      const { next: up } = await resolveCard($, cur.id, 'JL pressed Yes in the panel.', 'yes (pressed Yes in the panel)', '')
      // From a press, prompt.submit resolves only once the session is idle, so
      // awaiting it during a turn ran the press past its 10 s budget. The call
      // is made here, in the press, which is what its consent needs.
      void $.prompt
        .submit({
          text:
            `JL pressed Yes on decision "${cur.title}" (${cur.id}) in the decision panel, answering "${cur.question}". ` +
            `It is closed and archived; act on it as approved.${up ? ` Next card up: "${up.title}".` : ''}`,
          consent: 'Pressed Yes in the decision panel',
        })
        .catch((err: unknown) => $.ui.toast(`decision-panel: Yes was recorded, but telling the agent failed (${String(err)})`))
    }
    const later = async () => {
      await dropSelection($)
      const p1 = await update($, panel, x => {
        const [up, ...rest] = x.queue
        return x.current && up ? { ...x, current: up, queue: [...rest, x.current] } : x
      })
      await save($, p1)
      scrollTo($, 'start')
    }

    return (
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text color="claude" bold>
            {n > 1 ? `Decision ${p.done + 1} of ${n}` : 'Decision'}
          </Text>
          <Text dimColor wrap="truncate-end">
            {`${d.from ? `${d.from} · ` : ''}v${d.version}`}
          </Text>
        </Box>
        <Box key="part:title">
          <Text bold wrap="wrap">
            {d.title}
          </Text>
        </Box>
        {d.sections.map(s => (
          <Box key={`part:${s.id}`} flexDirection="column" marginTop={1}>
            <Text bold>{s.title}</Text>
            <Markdown text={s.body} />
          </Box>
        ))}
        <Box key="part:question" marginTop={1}>
          <Text bold color="claude" wrap="wrap">
            {d.question}
          </Text>
        </Box>
        <Box flexDirection="row" gap={1}>
          {/* No hotkeys: a click to select text can focus the band, and a typed "yes, but" must not press Yes. */}
          <Button key="yes" label="Yes" variant="primary" onPress={yes} />
          {p.queue.length > 0 ? <Button key="later" label="Later" onPress={later} /> : null}
          <Text dimColor wrap="truncate-end">
            {e.props.isWorking
              ? 'while the chat moves, select a line and press ⌥q to quote it'
              : 'select a line and type your question: the line is quoted first'}
          </Text>
        </Box>
      </Box>
    )
  })
}
