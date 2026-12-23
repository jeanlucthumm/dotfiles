import { expect, test } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'

// Stands for the engine: records the context each prompt entered with.
function engine(on: On) {
  const seen: (readonly string[] | undefined)[] = []
  on('command.register', () => ({ value: { command: 'tone' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    seen.push(e.context)
    return { text: e.text, context: e.context }
  })
  return seen
}

const prompt = (kind: PromptOrigin['kind']) =>
  ({ text: 'hi', wait: false, origin: { kind } as PromptOrigin })

test('is off until switched on', async ($, on) => {
  const seen = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.prompt.submit(prompt('composer'))

  expect(seen).toEqual([undefined])
})

test('once on, reminds on human prompts only', async ($, on) => {
  const seen = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'tone', args: 'on', origin: { kind: 'composer' } } as never)

  await $.prompt.submit(prompt('composer'))
  await $.prompt.submit(prompt('bridge'))
  await $.prompt.submit(prompt('scheduled-trigger'))
  await $.prompt.submit(prompt('task-notification'))
  await $.prompt.submit(prompt('peer'))
  await $.prompt.submit(prompt('sdk'))

  expect(seen[0]?.[0]).toMatch(/Tone reminder/)
  expect(seen[1]?.[0]).toMatch(/Tone reminder/)
  expect(seen.slice(2)).toEqual([undefined, undefined, undefined, undefined])
})

test('skips slash commands', async ($, on) => {
  const seen = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'tone', args: 'on', origin: { kind: 'composer' } } as never)

  await $.prompt.submit({ ...prompt('composer'), command: { name: 'status', args: '' } })

  expect(seen).toEqual([undefined])
})

test('/tone toggles it for the session', async ($, on) => {
  const seen = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const run = (args: string) =>
    $.command.run({ command: 'tone', args, origin: { kind: 'composer' } } as never)

  expect((await run('')).text).toBe('Tone reminder on for this session.')
  await $.prompt.submit(prompt('composer'))
  expect((await run('off')).text).toBe('Tone reminder off for this session.')
  await $.prompt.submit(prompt('composer'))

  expect(seen[0]?.[0]).toMatch(/Tone reminder/)
  expect(seen[1]).toBeUndefined()
})

const BAND = {
  plugin: 'tone-reminder',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const

test('the band button toggles it, on every surface that takes input', async ($, on) => {
  const seen = engine(on)
  on('ui.toast', () => ({ value: {} }) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ key: 'tone' }))?.text).toBe('short replies: off')
    await ui.press({ key: 'tone' })
    expect((await ui.find({ key: 'tone' }))?.text).toBe('short replies: on')
    await $.prompt.submit(prompt('composer'))
    await ui.press({ key: 'tone' })
    await $.prompt.submit(prompt('composer'))
    await ui.unmount()
  }

  expect(seen.map(c => c?.[0] !== undefined)).toEqual([true, false, true, false])
})
