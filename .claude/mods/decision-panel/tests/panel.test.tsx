import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, PromptBox, PromptChangeInput, PromptEditInput } from 'claude-code'

const BAND = {
  plugin: 'decision-panel',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 30,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 29 },
    view: {},
  },
} as const

// Decision 1 from the "mcp ⑂ extensions" session, as JL got it.
const DECISION_1 = {
  title: "What library-tool tells ChatGPT's model",
  fyi: [
    "**Statsig gates:** created by hand, per your rule that agents never write to Statsig. It's still your task: the library gate on staging only, targeted by user ID, plus the kill gate.",
    "**Screenshot permission (library-route):** keep the current check. It's the same one web's own screenshot route uses, and there's a TODO to move it to a proper central policy. Code owners see it in review, and it's cheap to change.",
    "**Run during an agent turn (live-route):** accepted. It's rare and reversible.",
    "**The ChatGPT tunnel run:** not a decision. It just needs you at the keyboard for about 45 minutes.",
  ],
  background:
    'The Library sends text that only the model sees. The tool description decides when the model opens the library. The lead text tells it what it\'s looking at. When you open a project, a hidden note tells it what "this" refers to.\n\n' +
    'You approved the early texts as recommended, including that library replIds count as valid. The build then added the new lines below. Nothing would show us if they made the model worse, and ChatGPT\'s review snapshots the tool description when we submit.',
  extra: [
    {
      id: 'lines',
      title: 'New lines, verbatim',
      body: [
        '1. **A project you can view but not edit, that can be copied:** "They can view it but not edit it, so update_app_using_prompt and ask_question don\'t apply to it. When they ask to change "this", offer to remix it into a copy they can edit: create_app_from_prompt with sourceReplId <id>."',
        '2. **A project you can\'t edit or copy:** "…tell them they can only view it, and offer to build something like it with create_app_from_prompt."',
        '3. **An empty library, or a search with no results:** "Nothing in the user\'s Replit <tab> matched "<query>". Offer to build it with create_app_from_prompt." / "The user has nothing in their Replit <tab> yet. Offer to build something with create_app_from_prompt."',
        '4. **The tool description:** "Open the user\'s Replit Library as an interactive browser: their projects, or the apps, slide decks, designs and design systems built inside them, with thumbnails and a click-through live preview. Use this when the user wants to see, browse, find, or show their Replit work (e.g. "show my Replit projects", "open my slides on Replit", "find my design system"). The widget also lets the user start a new project. Prefer search_apps when you only need a replId and nothing should be shown."',
        '5. **No personal workspace:** "The user\'s Replit account has no personal workspace, so the library has nothing to show. Reconnecting Replit and choosing a team workspace makes the library show that workspace."',
      ].join('\n'),
    },
  ],
  call: 'Ship these five as written, or edit some first.',
  risk: [
    '- Remix only ever comes as an offer after the user asks to change something they can\'t edit. Copying is web\'s own behavior for viewers, and `sourceReplId` already exists on main.',
    '- Each line is a one-line constant, so edits are cheap until we submit. After that, changing the description means another review.',
    "- Tomorrow's ChatGPT run exercises lines 1 to 3.",
  ].join('\n'),
  recommendation: "Ship all five as written. They follow web's behavior and point the model only at tools that already exist.",
  question: 'Ship them as written? (yes, or name the lines to change)',
}

const DECISION_2 = {
  title: 'Second decision',
  background: 'Some mechanism.',
  call: 'Do the thing.',
  risk: 'Small.',
  question: 'Do it?',
}

// What the person has selected, as $.ui.selection() reports it.
let selection: { text: string; requestId?: string } | undefined

// Everything the engine answers beneath the plugin, with the files it writes.
function engine(on: On) {
  selection = undefined
  on('ui.selection', () => ({ value: selection }))
  const files: Record<string, string> = {}
  const submitted: string[] = []
  on('tool.register', (_, e) => ({ value: { tool: `mcp__decision-panel__${e.name}` } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('fs.list', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // A file never written reads empty, which the plugin takes as nothing saved.
  on('fs.read', (_, e) => ({ value: files[e.path] ?? '' }))
  on('fs.write', (_, e) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  // Timers wait until a test moves this clock.
  const clock = mock.clock(on)
  // Whether a turn runs, as $.session.info() reports it.
  const session = { status: 'idle' as 'idle' | 'busy' }
  on('session.info', () => ({ value: { state: { status: session.status } } as never }))
  on('ui.scroll', () => ({}))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    // A plugin's prompt waits for idle before it enters, as the engine's does.
    if (e.origin.kind === 'plugin' && session.status === 'busy') return new Promise<never>(() => {})
    return { text: e.text, context: e.context }
  })
  return { files, submitted, clock, session }
}

const tool = (name: string) => `mcp__decision-panel__${name}`

test('a decision shows, is improved in place, and is closed', async ($, on) => {
  const { files } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const shown = await $.tool.call({ tool: tool('show'), ...DECISION_1 } as never)
  expect(JSON.stringify(shown)).toContain('Shown in JL')
  const queued = await $.tool.call({ tool: tool('show'), ...DECISION_2 } as never)
  expect(JSON.stringify(queued)).toContain('Queued as')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Decision 1 of 2/ }))?.text).toBe('Decision 1 of 2')
    expect(await ui.find({ type: 'Text', text: /Ship them as written/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'later' })).toBeDefined()
    await ui.unmount()
  }

  // He quotes the stale Statsig line and asks about it.
  const sent = await $.prompt.submit({
    text: "> Statsig gates: created by hand, per your rule that agents never write to Statsig.\n\nisn't this out of date?",
    wait: false,
    origin: { kind: 'composer' },
  })
  const context = 'context' in sent ? (sent.context ?? []).join('\n') : ''
  expect(context).toContain('He quoted its Decided without you')

  const edited = await $.tool.call({
    tool: tool('edit'),
    note: 'Statsig: agents create gates via reviewed manifests now',
    edits: [
      {
        section: 'fyi',
        old: "created by hand, per your rule that agents never write to Statsig. It's still your task: the library gate on staging only, targeted by user ID, plus the kill gate.",
        new: 'an agent creates them through reviewed `statsig/` manifests. Targeting and enablement stay yours: the library gate on staging only, targeted by user ID, plus the kill gate.',
      },
    ],
  } as never)
  expect(JSON.stringify(edited)).toContain('now v2')

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  // The card carries the new text and no change marks; the note is history only.
  expect(await ui.find({ type: 'Text', text: /Statsig: agents create/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /●/ })).toBeUndefined()
  expect((await ui.find({ type: 'Markdown', text: /reviewed `statsig\/` manifests/ }))).toBeDefined()
  await ui.unmount()

  // An edit naming text that isn't there is refused with a reason.
  const bad = await $.tool.call({
    tool: tool('edit'),
    note: 'x',
    edits: [{ section: 'risk', old: 'not on the card', new: 'y' }],
  } as never)
  expect(JSON.stringify(bad)).toContain('old text not found')

  // He settles it in chat; close keeps his message without the agent retyping it.
  await $.prompt.submit({
    text: '> Ship them as written?\n\nyes, ship all five',
    wait: false,
    origin: { kind: 'composer' },
  })
  const closed = await $.tool.call({ tool: tool('close'), note: 'line 4 waits for the store review' } as never)
  expect(JSON.stringify(closed)).toContain('with his latest message')
  expect(JSON.stringify(closed)).toContain('Next card up: \\"Second decision\\"')
  const archive = Object.entries(files).find(([path]) => path.includes('/decided/'))
  expect(archive?.[1]).toContain('**Closed**')
  expect(archive?.[1]).toContain('> Ship them as written?\n\nyes, ship all five')
  expect(archive?.[1]).toContain('**Note:** line 4 waits for the store review')
  expect(JSON.stringify(await $.tool.call({ tool: tool('read') } as never))).toContain(': yes, ship all five (')
  expect(archive?.[1]).toContain('yes, ship all five')
  expect(archive?.[1]).toContain('reviewed `statsig/` manifests')

  const next = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await next.find({ type: 'Text', text: /Decision 2 of 2/ }))?.text).toBe('Decision 2 of 2')
  await next.unmount()

  // The queue is on disk for a restart.
  const saved = Object.entries(files).find(([path]) => path.endsWith('/sessions/sess-1.json'))
  expect(saved?.[1]).toContain('Second decision')
})

test('Yes in the panel closes the card and tells the agent', async ($, on) => {
  const { submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_2 } as never)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'yes' })
  await ui.unmount()

  expect(submitted.some(t => t.includes('JL pressed Yes on decision "Second decision"'))).toBe(true)
  const empty = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await empty.find({ type: 'Button', key: 'yes' })).toBeUndefined()
  await empty.unmount()
})

test('a prompt with no card open carries no note', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const sent = await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
  expect('context' in sent ? (sent.context ?? []) : []).toEqual([])
})

test('a value an earlier version stored is declined', async ($, on) => {
  engine(on)
  on('state.get', () => ({ value: { value: { current: { title: 'old' } }, version: 1 } }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', key: 'yes' })).toBeUndefined()
  await ui.unmount()
})

// The prompt box as the person types into it: each key a prompt.edit, the
// splice applied beneath, as the editor would.
// The kit's types leave out the events only the engine raises (an edit, a
// change), though a test's $ raises them like any other.
type Raises = {
  edit: (e: PromptEditInput) => Promise<PromptBox>
  change: (e: PromptChangeInput) => Promise<unknown>
}

function promptBox($: Engine, on: On) {
  const prompt = $.prompt as unknown as Raises
  const draft = { text: '', cursor: 0 }
  on('prompt.read', () => ({ value: { ...draft } }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  on('prompt.edit', (_, e) => ({
    text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end),
    cursor: e.start + e.inputText.length,
  }))
  on('prompt.fill', (_, e) => {
    if ((e.mode ?? 'replace') === 'replace') {
      draft.text = e.text
      draft.cursor = e.cursor ?? e.text.length
    }
    return { isFilled: true }
  })
  return {
    draft,
    select: (text: string | undefined, requestId?: string) => {
      selection = text === undefined ? undefined : { text, ...(requestId ? { requestId } : {}) }
    },
    type: async (inputText: string) => {
      const box = await prompt.edit({
        origin: { kind: 'composer' },
        text: draft.text,
        cursor: draft.cursor,
        start: draft.cursor,
        end: draft.cursor,
        inputText,
      })
      draft.text = box.text
      draft.cursor = box.cursor
    },
    // A paste past the editor's limit: a chip, reported as the engine's change.
    pasteLong: async (chip: string) => {
      draft.text = draft.text.slice(0, draft.cursor) + chip + draft.text.slice(draft.cursor)
      draft.cursor += chip.length
      await prompt.change({ text: draft.text, cursor: draft.cursor, origin: { kind: 'engine' } } as PromptChangeInput)
    },
    // ⌥q: quote-reply fills the box, which the engine reports as a change.
    fill: async (text: string) => {
      draft.text += text
      draft.cursor = draft.text.length
      await prompt.change({ text: draft.text, cursor: draft.cursor, origin: { kind: 'plugin', name: 'quote-reply' } } as PromptChangeInput)
    },
  }
}

const LINE = 'Each line is a one-line constant, so edits are cheap until we submit.'

test('any selection is quoted at the first keystroke, ahead of it, once', async ($, on) => {
  const { clock } = engine(on)
  const box = promptBox($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // No selection: typing is typing.
  await box.type('h')
  expect(box.draft.text).toBe('h')

  // A transcript row, with no card open: quoted on its own paragraph, once.
  box.select('the build then added the new lines below', 'msg-1')
  await clock.advance(500)
  await box.type('m')
  await box.type('m')
  expect(box.draft.text).toBe('h\n\n> the build then added the new lines below\n\nmm')

  // Text from anywhere else on the screen: the same.
  box.draft.text = ''
  box.draft.cursor = 0
  await clock.advance(500)
  box.select('a line from somewhere else on the screen')
  await clock.advance(500)
  await box.type('w')
  expect(box.draft.text).toBe('> a line from somewhere else on the screen\n\nw')

  // A line of the card, as drawn (no markdown marks): the same.
  await $.tool.call({ tool: tool('show'), ...DECISION_1 } as never)
  box.draft.text = ''
  box.draft.cursor = 0
  await clock.advance(500)
  box.select(LINE)
  await clock.advance(500)
  await box.type('w')
  await box.type('h')
  expect(box.draft.text).toBe(`> ${LINE}\n\nwh`)

  // Selected and typed before the poll saw it: still quoted.
  await clock.advance(500)
  box.select('another row of the transcript', 'msg-2')
  await box.type('y')
  expect(box.draft.text).toBe(`> ${LINE}\n\nwh\n\n> another row of the transcript\n\ny`)

  // A paste of the selected text is not quoted on top of itself.
  box.select('pasted words', 'msg-3')
  await clock.advance(500)
  await box.type(' pasted words')
  expect(box.draft.text.endsWith('y pasted words')).toBe(true)
})

test('after a quote moves the band, the cells it leaves behind are not quoted', async ($, on) => {
  const { clock } = engine(on)
  const box = promptBox($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_1 } as never)

  box.select(LINE)
  await clock.advance(500)
  await box.type('w')
  // The prompt grew, the band moved up, and the same cells now read other card
  // lines, as JL saw. Typing on doesn't quote them.
  box.select("Tomorrow's ChatGPT run exercises lines 1 to 3.")
  await box.type('h')
  await clock.advance(250)
  await box.type('y')
  box.select('Ship these five as written, or edit some first.')
  await clock.advance(250)
  await box.type('?')
  expect(box.draft.text).toBe(`> ${LINE}\n\nwhy?`)

  // With the layout still, he selects another line and types: that one is quoted.
  await clock.advance(1000)
  box.select("Ship all five as written. They follow web's behavior")
  await clock.advance(500)
  await box.type('\n')
  expect(box.draft.text).toBe(`> ${LINE}\n\nwhy?\n\n> Ship all five as written. They follow web's behavior\n\n\n`)
})

test('after ⌥q, a fast keystroke quotes nothing more', async ($, on) => {
  const { clock } = engine(on)
  const box = promptBox($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_1 } as never)

  box.select(LINE)
  await clock.advance(500)
  // ⌥q (quote-reply) fills the box with no prompt.edit; the band moves and the
  // cells read another line before the next poll, and he types at once.
  await box.fill(`> ${LINE}\n\n`)
  box.select("Tomorrow's ChatGPT run exercises lines 1 to 3.")
  await box.type('w')
  expect(box.draft.text).toBe(`> ${LINE}\n\nw`)

  // And when the cells still read the quoted line, its copy in the draft keeps it out.
  box.select(LINE)
  await clock.advance(500)
  await box.type('h')
  expect(box.draft.text).toBe(`> ${LINE}\n\nwh`)
})

test('a selection made while the chat streams is not quoted; a fresh one after is', async ($, on) => {
  const { clock, session } = engine(on)
  const box = promptBox($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_1 } as never)

  // He selects a card line while a turn streams output, which moves the band,
  // so what the selection reads back drifts.
  session.status = 'busy'
  for (const text of [LINE, 'ach line is a one-line constant, so edits are cheap until we submit. A']) {
    box.select(text)
    await clock.advance(250)
  }
  await box.type('w')
  expect(box.draft.text).toBe('w')

  // The turn ends: the band redraws and moves, and the selection slides once more.
  session.status = 'idle'
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, maxRows: 28 } })
  await ui.unmount()
  box.select('h line is a one-line constant, so edits are cheap until we submit. Aft')
  await clock.advance(500)
  await box.type('h')
  expect(box.draft.text).toBe('wh')

  // A fresh selection once everything is still is quoted at the next key.
  await clock.advance(1000)
  box.select("Tomorrow's ChatGPT run exercises lines 1 to 3.")
  await clock.advance(500)
  await box.type('y')
  expect(box.draft.text).toBe("wh\n\n> Tomorrow's ChatGPT run exercises lines 1 to 3.\n\ny")
})

test('a transcript selection made while a turn streams is quoted', async ($, on) => {
  const { clock, session } = engine(on)
  const box = promptBox($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_1 } as never)

  // The turn runs and the band redraws for it.
  session.status = 'busy'
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: { ...BAND.props, isWorking: true } })
  await ui.unmount()

  // A finished row keeps its text while output streams under it.
  box.select('a line the agent wrote', 'msg-1')
  await clock.advance(750)
  await box.type('w')
  expect(box.draft.text).toBe('> a line the agent wrote\n\nw')

  // The message still streaming has no row id yet; nothing moved the band.
  box.draft.text = ''
  box.draft.cursor = 0
  await clock.advance(500)
  box.select('words still streaming in')
  await clock.advance(500)
  await box.type('h')
  expect(box.draft.text).toBe('> words still streaming in\n\nh')
})

test('a selection that went with a prompt is not quoted again', async ($, on) => {
  const { clock, session } = engine(on)
  const box = promptBox($, on)
  const send = async () => {
    await $.prompt.submit({ text: box.draft.text, wait: false, origin: { kind: 'composer' } })
    box.draft.text = ''
    box.draft.cursor = 0
    session.status = 'busy'
  }
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // Quoted by a keystroke, sent; it is still selected through the turn.
  box.select('first line', 'msg-1')
  await clock.advance(500)
  await box.type('w')
  await send()
  await clock.advance(500)
  await box.type('n')
  expect(box.draft.text).toBe('n')

  // The turn ends and the selection clears; a new one is quoted.
  session.status = 'idle'
  box.select(undefined)
  await clock.advance(500)
  box.select('second line', 'msg-2')
  await clock.advance(500)
  await box.type('x')
  expect(box.draft.text).toBe('n\n\n> second line\n\nx')

  // Quoted with ⌥q and sent with no keystroke after: the next prompt doesn't repeat it.
  box.draft.text = ''
  box.draft.cursor = 0
  box.select('third line', 'msg-3')
  await clock.advance(500)
  await box.fill('> third line\n\n')
  await send()
  await clock.advance(500)
  await box.type('z')
  expect(box.draft.text).toBe('z')
})

test('Yes pressed during a turn returns at once', async ($, on) => {
  const { session, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_2 } as never)
  session.status = 'busy'

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const pressed = await Promise.race([
    ui.press({ key: 'yes' }).then(() => 'returned'),
    new Promise(resolve => setTimeout(() => resolve('stuck'), 3000)),
  ])
  expect(pressed).toBe('returned')
  await ui.unmount()

  expect(submitted.some(t => t.includes('JL pressed Yes on decision "Second decision"'))).toBe(true)
  const read = await $.tool.call({ tool: tool('read') } as never)
  expect(JSON.stringify(read)).toContain('No card is open')
})

test('focus brings a queued card up; the open one comes up next', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_2, title: 'Card one' } as never)
  await $.tool.call({ tool: tool('show'), ...DECISION_2, title: 'Card two' } as never)
  await $.tool.call({ tool: tool('show'), ...DECISION_2, title: 'Card three' } as never)
  await $.tool.call({ tool: tool('edit'), note: 'risk', edits: [{ section: 'risk', body: 'Tiny.' }] } as never)

  const listed = JSON.stringify(await $.tool.call({ tool: tool('read') } as never))
  expect(listed).toContain('Open: Decision 1')
  expect(listed).toContain('Decision 3: card-three')

  const focused = await $.tool.call({ tool: tool('focus'), id: 'card-three' } as never)
  expect(JSON.stringify(focused)).toContain('\\"Card one\\" comes up next')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Card three' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /Decision 1 of 3/ }))?.text).toBe('Decision 1 of 3')
  await ui.unmount()

  // Unknown ids are refused; answering it brings the first card back, edits kept.
  expect(JSON.stringify(await $.tool.call({ tool: tool('focus'), id: 'nope' } as never))).toContain('No queued card')
  // With no message of his seen, close needs his answer in the note.
  expect(JSON.stringify(await $.tool.call({ tool: tool('close') } as never))).toContain('give his answer in note')
  await $.tool.call({ tool: tool('close'), note: 'no (said in another session)' } as never)
  const back = JSON.stringify(await $.tool.call({ tool: tool('read') } as never))
  expect(back).toContain('# Card one')
  expect(back).toContain('v2')
})

test('a card selection made before a turn starts is still quoted, unless it drifts', async ($, on) => {
  const { clock, session } = engine(on)
  const box = promptBox($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: tool('show'), ...DECISION_1 } as never)

  // Selected while idle; a peer message starts a turn; the text holds.
  box.select(LINE)
  await clock.advance(500)
  session.status = 'busy'
  await clock.advance(1000)
  session.status = 'idle'
  await clock.advance(500)
  await box.type('w')
  expect(box.draft.text).toBe(`> ${LINE}\n\nw`)

  // Selected while idle, then the band moves under it during a turn: not quoted.
  box.draft.text = ''
  box.draft.cursor = 0
  await clock.advance(1000)
  box.select("Tomorrow's ChatGPT run exercises lines 1 to 3.")
  await clock.advance(500)
  session.status = 'busy'
  await clock.advance(250)
  box.select("Each line is a one-line constant, so edits are cheap until we submit. After that")
  await clock.advance(500)
  await box.type('h')
  expect(box.draft.text).toBe('h')
})

test('a long paste, which lands as a chip, is quoted ahead of it, once', async ($, on) => {
  const { clock } = engine(on)
  const box = promptBox($, on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // Dictation pastes a long utterance: the editor shows a chip and raises no edit.
  box.select('a line the agent wrote', 'msg-1')
  await clock.advance(500)
  await box.pasteLong('[Pasted text #1 +12 lines]')
  await clock.advance(10)
  expect(box.draft.text).toBe('> a line the agent wrote\n\n[Pasted text #1 +12 lines]')
  expect(box.draft.cursor).toBe(box.draft.text.length)

  // The same selection isn't quoted again by the next paste.
  await box.pasteLong('[Pasted text #2]')
  await clock.advance(10)
  expect(box.draft.text).toBe('> a line the agent wrote\n\n[Pasted text #1 +12 lines][Pasted text #2]')

  // With nothing selected, a long paste is left alone.
  box.select(undefined)
  await clock.advance(500)
  box.draft.text = ''
  box.draft.cursor = 0
  await box.pasteLong('[Pasted text #3]')
  await clock.advance(10)
  expect(box.draft.text).toBe('[Pasted text #3]')
})
