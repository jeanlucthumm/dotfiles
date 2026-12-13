import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const NOW = Date.UTC(2026, 11, 10, 17, 12) // 09:12 in Los Angeles
const ts = (minutesAgo: number) => Math.floor((NOW - minutesAgo * 60_000) / 1000)
const line = (id: string, kind: string, minutesAgo: number) =>
  JSON.stringify({ v: 1, id, kind, ts: ts(minutesAgo) }) + '\n'

const A = '01KCA3Z5E8XQ0V7Y2N4M6P8R9A'
const B = '01KCA3Z5E8XQ0V7Y2N4M6P8R9B'
const C = '01KCA3Z5E8XQ0V7Y2N4M6P8R9C'
const D = '01KCA3Z5E8XQ0V7Y2N4M6P8R9D'

// What tail prints: a stray non-JSON line, then events.
const FILE =
  'not an event\n' +
  line(A, 'wake', 1) +
  line(B, 'home.leave', 45) + // too old
  line(C, 'gym.arrive', 2).slice(0, 20) // split across chunks

function engine(on: On, { seen = [] as string[], wording = undefined as string | undefined } = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, seen.length ? { seen } : {})
  const files = new Map<string, string>(wording === undefined ? [] : [['ha-events.json', wording]])
  const spawns: (readonly string[])[] = []
  const submitted: string[] = []
  on('process.spawn', async function* (_, e) {
    spawns.push(e.argv)
    yield { stream: 'stdout' as const, text: FILE }
    yield { stream: 'stderr' as const, text: 'tail: noise\n' }
    yield { stream: 'stdout' as const, text: line(C, 'gym.arrive', 2).slice(20) }
    yield { stream: 'stdout' as const, text: '{"v":1,"id":"' + D + '","kind":"door.unlock","ts":1}\n' }
    return { value: { code: 0, signal: null } }
  })
  // The engine hands the hooks the path resolved against the session's cwd.
  const name = (path: string) => path.split('/').pop() ?? path
  on('fs.exists', (_, e) => ({ value: files.has(name(e.path)) }))
  on('fs.read', (_, e) => {
    const text = files.get(name(e.path))
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(name(e.path), e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { clock, spawns, submitted, files }
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

test('fresh known events become turns; stale, unknown and junk lines do not', async ($, on) => {
  const { clock, spawns, submitted } = engine(on)
  await $.session.start(START)
  await clock.settle()
  expect(spawns[0]).toEqual(['tail', '-n', '50', '-F', '/run/ha-events/events.jsonl'])
  expect(submitted).toEqual([
    '[9:11 AM] Jean-Luc pressed the morning button: he is awake.',
    '[9:10 AM] Jean-Luc arrived at the gym.',
  ])

  // tail exits: the mod restarts it after a second and the replay delivers nothing twice.
  await clock.advance(1000)
  expect(spawns.length).toBe(2)
  expect(submitted.length).toBe(2)
})

test('ids delivered by an earlier session are not delivered again', async ($, on) => {
  const { clock, submitted } = engine(on, { seen: [A] })
  await $.session.start(START)
  await clock.settle()
  expect(submitted).toEqual(['[9:10 AM] Jean-Luc arrived at the gym.'])
})

test('a missing wording file is seeded with the defaults', async ($, on) => {
  const { clock, files } = engine(on)
  await $.session.start(START)
  await clock.settle()
  const seeded = JSON.parse(files.get('ha-events.json') ?? '{}')
  expect(seeded.wake).toBe('Jean-Luc pressed the morning button: he is awake.')
  expect(typeof seeded._about).toBe('string')
})

test('the wording file sets the text, and null mutes a kind', async ($, on) => {
  const wording = JSON.stringify({ wake: 'He is up. Run the morning routine.', 'gym.arrive': null })
  const { clock, submitted, files } = engine(on, { wording })
  await $.session.start(START)
  await clock.settle()
  expect(submitted).toEqual(['[9:11 AM] He is up. Run the morning routine.'])
  expect(files.get('ha-events.json')).toBe(wording) // not overwritten
})

test('_prefix in the wording file replaces the default prefix', async ($, on) => {
  const wording = JSON.stringify({ _prefix: '[hass {time}]', wake: 'up' })
  const { clock, submitted } = engine(on, { wording })
  await $.session.start(START)
  await clock.settle()
  expect(submitted[0]).toBe('[hass 9:11 AM] up')
})

test('a broken wording file falls back to the default text and says so', async ($, on) => {
  const { clock, submitted } = engine(on, { wording: '{ broken' })
  await $.session.start(START)
  await clock.settle()
  expect(submitted[0]).toBe(
    '[9:11 AM] Jean-Luc pressed the morning button: he is awake. ' +
      '(The wording file is not valid JSON, so this is the default text.)',
  )
})
