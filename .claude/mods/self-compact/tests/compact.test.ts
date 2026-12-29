import type { On } from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'

const TOOL = 'mcp__self-compact__compact_after_turn'
const TURN_END = { answer: 'ok', turnId: 't', reason: 'answer', isAborted: false, durationMs: 1 } as const

// Hooks here stand for the engine. `run` plays what /compact does.
function engine($: Engine, on: On, run: () => Promise<{ text?: string }>) {
  const clock = mock.clock(on)
  mock.env(on, { HOME: '/home/test' })
  const seen = { runs: 0, prompts: [] as string[], notes: [] as string[], log: '' }
  on('session.id', () => ({ value: 'test-session' }))
  on('fs.read', () => ({ value: seen.log }))
  on('fs.write', (_, e) => {
    seen.log = String(e.text)
    return { value: undefined }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('classic.PostCompact', () => ({}))
  on('command.run', { command: 'compact' }, () => {
    seen.runs++
    return run()
  })
  on('prompt.submit', (_, e) => {
    seen.prompts.push(e.text)
    return { text: e.text }
  })
  on('session.append', (_, e, next) => {
    seen.notes.push(JSON.stringify(e.message.content))
    return next(e)
  })
  const endTurn = async (agentId?: string) => {
    await $.turn.complete({ ...TURN_END, agentId })
    await clock.settle()
  }
  const askAndEndTurn = async () => {
    await $.tool.call({ tool: TOOL })
    await endTurn()
  }
  const finish = (agent_id?: string) =>
    $.classic.PostCompact({ trigger: 'manual', compact_summary: 's', agent_id })
  return { seen, clock, endTurn, askAndEndTurn, finish }
}

test('the queued compaction runs /compact once, when the main turn ends', async ($, on) => {
  const t = engine($, on, async () => {
    await t.finish()
    return {}
  })
  await t.endTurn()
  expect(t.seen.runs).toBe(0) // nobody asked

  await $.tool.call({ tool: TOOL })
  await t.endTurn('a1') // a subagent's turn is not the end of ours
  expect(t.seen.runs).toBe(0)
  await t.endTurn()
  await t.endTurn()
  expect(t.seen.runs).toBe(1)
  expect(t.seen.log).toMatch(/ compacted\n$/)
  expect(t.seen.prompts.length + t.seen.notes.length).toBe(0)
})

test('a failure starts a turn that says why; repeats only leave a note', async ($, on) => {
  let works = false
  const t = engine($, on, async () => {
    if (!works) return { text: 'Compaction blocked by a hook' }
    await t.finish()
    return {}
  })
  await t.askAndEndTurn()
  expect(t.seen.prompts.length).toBe(1)
  expect(t.seen.prompts[0]).toMatch(/did not happen.* Cause: Compaction blocked by a hook$/)
  expect(t.seen.log).toMatch(/not compacted: Compaction blocked by a hook\n$/)

  await t.askAndEndTurn()
  expect(t.seen.prompts.length).toBe(1)
  expect(t.seen.notes.length).toBe(1)

  // Once one works, the next failure is news again.
  works = true
  await t.askAndEndTurn()
  works = false
  await t.askAndEndTurn()
  expect(t.seen.prompts.length).toBe(2)
})

test('a refused command is a failure too', async ($, on) => {
  // A hook that throws is skipped, so the kit rejects the call with an error of its own.
  const t = engine($, on, async () => {
    throw new Error('refused')
  })
  await t.askAndEndTurn()
  expect(t.seen.prompts[0]).toMatch(/Cause: HooksError/)
})

test('a refused command falls back to compacting directly', async ($, on) => {
  const t = engine($, on, async () => {
    throw new Error('refused')
  })
  on('session.compact', async () => {
    await t.finish()
    return { messages: [{ role: 'user', text: 'summary', toolUses: [] }] }
  })
  await t.askAndEndTurn()
  expect(t.seen.log).toMatch(/ compacted\n$/)
  expect(t.seen.prompts.length + t.seen.notes.length).toBe(0)
})

test('a cancelled compaction leaves a note, and the next failure still starts a turn', async ($, on) => {
  let text: string | undefined
  const t = engine($, on, async () => ({ text }))
  await t.askAndEndTurn()
  expect(t.seen.prompts.length).toBe(0)
  expect(t.seen.notes[0]).toMatch(/probably cancelled/)

  text = 'API error'
  await t.askAndEndTurn()
  expect(t.seen.prompts.length).toBe(1)
})

test('in a stopped session the compaction waits, says so once, and then runs', async ($, on) => {
  let isStopped = true
  const t = engine($, on, async () => {
    if (isStopped) return { text: 'the session was stopped and nobody has sent input since' }
    await t.finish()
    return {}
  })
  await t.askAndEndTurn()
  await t.endTurn()
  await t.endTurn()
  expect(t.seen.runs).toBe(3)
  expect(t.seen.prompts.length).toBe(0)
  expect(t.seen.notes.length).toBe(1)
  expect(t.seen.notes[0]).toMatch(/on hold/)

  isStopped = false // the person sent a message
  await t.endTurn()
  await t.endTurn()
  expect(t.seen.runs).toBe(4)
  expect(t.seen.log).toMatch(/ compacted\n$/)
})

test('/clear drops the request without a report', async ($, on) => {
  const t = engine($, on, async () => {
    await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } })
    return { text: 'Not enough messages to compact.' }
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  await t.askAndEndTurn()
  await t.endTurn()
  expect(t.seen.runs).toBe(1)
  expect(t.seen.prompts.length + t.seen.notes.length).toBe(0)
})

test("a subagent's compaction does not count as ours", async ($, on) => {
  const t = engine($, on, async () => {
    await t.finish('a1')
    return { text: 'API error' }
  })
  await t.askAndEndTurn()
  expect(t.seen.prompts.length).toBe(1)
})

test('asking again while one is queued does not queue a second', async ($, on) => {
  let release = () => {}
  const t = engine($, on, async () => {
    await new Promise<void>(resolve => (release = resolve))
    await t.finish()
    return {}
  })
  await $.tool.call({ tool: TOOL })
  await $.turn.complete(TURN_END)
  const again = await $.tool.call({ tool: TOOL })
  expect(JSON.stringify(again)).toMatch(/Already queued/)
  release()
  await t.clock.settle()
  await t.endTurn()
  expect(t.seen.runs).toBe(1)
})
