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

// The file as tail prints it: the File integration's header, then events.
const FILE =
  'Home Assistant notifications (Log started: 2026-12-10T08:00:00)\n' +
  '-'.repeat(80) +
  '\n' +
  line(A, 'wake', 1) +
  line(B, 'home.leave', 45) + // too old
  line(C, 'gym.arrive', 2).slice(0, 20) // split across chunks

function engine(on: On, seen: string[] = []) {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, seen.length ? { seen } : {})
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
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { clock, spawns, submitted }
}

test('fresh known events become turns; stale, unknown and header lines do not', async ($, on) => {
  const { clock, spawns, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(spawns[0]).toEqual(['tail', '-n', '50', '-F', '/run/ha-events/events.jsonl'])
  expect(submitted).toEqual([
    '[Home Assistant, 9:11 AM] Jean-Luc pressed the morning button: he is awake.',
    '[Home Assistant, 9:10 AM] Jean-Luc arrived at the gym.',
  ])

  // tail exits: the mod restarts it after a second and the replay delivers nothing twice.
  await clock.advance(1000)
  expect(spawns.length).toBe(2)
  expect(submitted.length).toBe(2)
})

test('ids delivered by an earlier session are not delivered again', async ($, on) => {
  const { clock, submitted } = engine(on, [A])
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toMatch(/gym/)
})

test('kinds limits what is delivered', { options: { kinds: 'gym.arrive, tv.on' } }, async ($, on) => {
  const { clock, submitted } = engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(submitted.length).toBe(1)
  expect(submitted[0]).toMatch(/gym/)
})
