import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Card, Live } from '../types'

const PLUGIN = 'meeting-copilot'
const PANE = 'meeting-copilot'
const TOOL = `mcp__${PLUGIN}__card`
// copilot.py points this symlink at the active capture session.
const SESSION = '/Users/jeanlucthumm/.local/share/meeting-copilot/current'
const TAIL_LINES = 6

const cards = atom({ plugin: 'meeting-copilot', key: 'cards' } as const, [] as Card[], {
  shape: 'cards-1',
})
const live = atom(
  { plugin: 'meeting-copilot', key: 'live' } as const,
  { capturing: false, lines: [], drafts: [] } as Live,
  { shape: 'live-1' },
)

const hhmm = () => new Date().toTimeString().slice(0, 5)

// draft.json holds each speaker's in-progress text; accept either
// { Me: "..." } or { Me: { text: "..." } } or [{ speaker, text }].
function parseDrafts(raw: string): string[] {
  try {
    const d = JSON.parse(raw)
    const pairs: [string, unknown][] = Array.isArray(d)
      ? d.map(x => [String(x?.speaker ?? ''), x?.text])
      : Object.entries(d ?? {})
    return pairs
      .map(([who, v]) => [who, typeof v === 'string' ? v : (v as { text?: string })?.text] as const)
      .filter(([, t]) => typeof t === 'string' && t.trim())
      .map(([who, t]) => `~ ${who}: ${String(t).trim()}`)
  } catch {
    return []
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'card',
      description:
        'Meeting copilot only: show one suggestion in the side pane, replacing the previous card. ' +
        'Use instead of writing the suggestion in chat; then reply in chat with just "·".',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'The point, ~6 words' },
          body: {
            type: 'string',
            description: 'Optional: 1-2 short lines (~120 chars), plain text. The pane is small; he follows up for more.',
          },
          sources: { type: 'array', items: { type: 'string' }, description: 'Links backing it' },
        },
        required: ['title'],
      },
      isDeferred: false,
    })
    await $.command.register({
      name: 'copilot-pane',
      description: 'Open the meeting copilot pane',
    })

    const poll = async () => {
      const now: Live = { capturing: false, lines: [], drafts: [] }
      if (await $.fs.exists(`${SESSION}/transcript.txt`)) {
        now.capturing = await $.fs.exists(`${SESSION}/pid`)
        const text = await $.fs.read(`${SESSION}/transcript.txt`)
        now.lines = text.trimEnd().split('\n').filter(Boolean).slice(-TAIL_LINES)
        if (now.capturing && (await $.fs.exists(`${SESSION}/draft.json`))) {
          now.drafts = parseDrafts(await $.fs.read(`${SESSION}/draft.json`))
        }
      }
      const was = await read($, live)
      if (JSON.stringify(was) !== JSON.stringify(now)) await update($, live, () => now)
    }
    void poll().catch(() => {})
    $.clock.every(1500, () => poll().catch(() => {}))

    return next(e)
  })

  on('command.run', { command: 'copilot-pane' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Copilot' })
    return { text: 'Copilot pane opened.' }
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    const a = e as unknown as { title?: unknown; body?: unknown; sources?: unknown }
    const title = String(a.title ?? '').trim()
    if (!title) return { deny: 'title is required' }
    const card: Card = {
      title: title.slice(0, 140),
      body: String(a.body ?? '').trim(),
      sources: Array.isArray(a.sources) ? a.sources.map(String).slice(0, 4) : [],
      at: hhmm(),
    }
    await update($, cards, list => [...list, card].slice(-10))
    const opened = await $.ui.open({ id: PANE, title: 'Copilot' })
    if (opened.isPlaced) return { result: 'Shown in the copilot pane.' }
    void $.ui.toast(`Copilot: ${card.title}`)
    return {
      result: `Card saved and toasted; pane waiting undrawn (${opened.reason}). It appears once the terminal is wide enough, or he runs /copilot-pane.`,
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = await read($, cards)
    const l = await read($, live)
    const [cur, ...older] = [...list].reverse()

    return (
      <Box flexDirection="column" gap={1}>
        {cur ? (
          <Box flexDirection="column" borderStyle="round" paddingX={1}>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text bold wrap="wrap">{cur.title}</Text>
              <Text dimColor>{cur.at}</Text>
            </Box>
            {cur.body && <Text wrap="wrap">{cur.body}</Text>}
            {cur.sources.map(s => (
              <Text dimColor wrap="truncate-middle">{s}</Text>
            ))}
          </Box>
        ) : (
          <Text dimColor>No suggestions yet.</Text>
        )}
        {older.length > 0 && (
          <Box flexDirection="column">
            {older.slice(0, 2).map(c => (
              <Text dimColor wrap="truncate-end">{`${c.at}  ${c.title}`}</Text>
            ))}
          </Box>
        )}
        <Box flexDirection="column">
          <Text dimColor={!l.capturing} color={l.capturing ? 'success' : undefined}>
            {l.capturing ? '● listening' : '○ not capturing'}
          </Text>
          {l.lines.map(x => (
            <Text dimColor wrap="truncate-end">{x}</Text>
          ))}
          {l.drafts.map(x => (
            <Text italic wrap="truncate-end">{x}</Text>
          ))}
        </Box>
      </Box>
    )
  })
}
