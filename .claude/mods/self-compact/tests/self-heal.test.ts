import { expect, mock, test } from 'claude-code/testing'

const TOOL = 'mcp__self-compact__compact_after_turn'

test('a tool the session dropped is registered again at the next turn', async ($, on) => {
  // Hooks here stand for the engine. `isListed` plays the session's tool list.
  const clock = mock.clock(on)
  mock.env(on, { HOME: '/home/test' })
  let isListed = false
  let registers = 0
  const written: { path: string; text: string }[] = []
  on('tool.register', () => {
    registers++
    isListed = true
    return { value: { tool: TOOL } }
  })
  on('tool.list', () => ({
    value: isListed ? [{ name: TOOL, description: 'Compact.', mcp: true }] : [],
  }))
  on('session.id', () => ({ value: 'test-session' }))
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  on('fs.write', (_, e) => {
    written.push(e)
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(registers).toBe(1)

  // Still listed: nothing to do.
  await $.turn.start({ text: '', turnId: 't1' })
  await clock.settle()
  expect(registers).toBe(1)

  // Dropped by the session: the next main-loop turn registers it again and logs it.
  isListed = false
  await $.turn.start({ text: '', turnId: 't2' })
  await clock.settle()
  expect(registers).toBe(2)
  expect(written.at(-1)?.path).toBe('/home/test/.local/state/self-compact/test-session.log')
  expect(written.map(w => w.text).join('')).toMatch(/missing \(turn start\)/)

  // A subagent's turn leaves it alone.
  isListed = false
  await $.turn.start({ text: '', turnId: 't3', agentId: 'a1' })
  await clock.settle()
  expect(registers).toBe(2)

  // Between turns, the minute timer catches it.
  await clock.advance(60_000)
  expect(registers).toBe(3)
})
