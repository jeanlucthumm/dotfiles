import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { DEFAULT_LIMIT_MIN, denyText } from './register'

const HOUR = DEFAULT_LIMIT_MIN * 60_000

// The test's hooks stand for the engine beneath the mod: `tool.check` asks,
// `classic.PermissionRequest` stands for the person, `tool.run` for the tool.
const engine = (
  on: On,
  clock: ReturnType<typeof mock.clock>,
  person: { answerAfterMs: number; behavior: 'allow' | 'deny' },
  tool: { runsForMs: number },
  env: Record<string, string> = {},
) => {
  const seen = { ran: 0, notified: [] as string[][] }
  mock.env(on, env)
  on('tool.check', () => ({ decision: 'ask' }))
  on('classic.PermissionRequest', async () => {
    await clock.sleep(person.answerAfterMs)
    return person.behavior === 'allow'
      ? { decision: { behavior: 'allow' } }
      : { decision: { behavior: 'deny', message: 'no' } }
  })
  on('tool.run', async () => {
    await clock.sleep(tool.runsForMs)
    seen.ran++
    return { result: 'ran' }
  })
  on('process.run', (_, e) => {
    seen.notified.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return seen
}

test('an approval nobody answers is refused after an hour, and JL is pinged', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on, clock, { answerAfterMs: 10 * HOUR, behavior: 'allow' }, { runsForMs: 0 })

  const call = $.tool.call({ tool: 'Bash', command: 'gh pr review 1 --approve' })
  await clock.advance(HOUR - 1)
  await clock.advance(1)
  const result = await call

  expect(result.deny).toBe(denyText(DEFAULT_LIMIT_MIN))
  expect(seen.notified.length).toBe(1)
  expect(seen.notified[0]![0]).toBe('notify')

  // The late "yes" never runs it.
  await clock.advance(10 * HOUR)
  expect(seen.ran).toBe(0)
})

test('an approval answered in time runs, however long the tool takes', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on, clock, { answerAfterMs: HOUR / 2, behavior: 'allow' }, { runsForMs: 3 * HOUR })

  const call = $.tool.call({ tool: 'Bash', command: 'make' })
  await clock.advance(4 * HOUR)
  const result = await call

  expect(result.deny).toBe(undefined)
  expect(result.isError).toBe(undefined)
  expect(seen.ran).toBe(1)
  expect(seen.notified.length).toBe(0)
})

test('a person refusing in time is passed on as is', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on, clock, { answerAfterMs: 60_000, behavior: 'deny' }, { runsForMs: 0 })

  const call = $.tool.call({ tool: 'Bash', command: 'rm -rf x' })
  await clock.advance(2 * HOUR)
  const result = await call

  expect(`${result.deny ?? ''}${result.text ?? ''}`).not.toContain('timed out')
  expect(seen.ran).toBe(0)
  expect(seen.notified.length).toBe(0)
})

test('the minutes come from CLAUDE_PERMISSION_TIMEOUT_MIN', async ($, on) => {
  const clock = mock.clock(on)
  const seen = engine(on, clock, { answerAfterMs: 10 * HOUR, behavior: 'allow' }, { runsForMs: 0 }, {
    CLAUDE_PERMISSION_TIMEOUT_MIN: '1',
  })

  const call = $.tool.call({ tool: 'Bash', command: 'gh pr review 1 --approve' })
  await clock.advance(60_000)
  const result = await call

  expect(result.deny).toBe(denyText(1))
  expect(seen.ran).toBe(0)
})
