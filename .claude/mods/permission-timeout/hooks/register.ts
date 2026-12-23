import type { EngineInterface as Api, Register } from 'claude-code'

// A background session whose tool call hits an approval prompt nobody is
// watching waits until a person answers, possibly for hours, and anyone
// waiting on that session can't tell it is stuck. This caps the wait: once
// a call has sat an hour without being allowed to run, it is refused, so the
// session gets an error result it can act on.
//
// It only ever refuses. It never answers an ask with an allow, never touches
// the dialog's own answers, and never shortens a tool that is already
// running: the cap covers the time from the call to `tool.run`, which is
// the permission path (hooks, the classifier, the prompt).
//
// CLAUDE_PERMISSION_TIMEOUT_MIN overrides the hour (a live smoke test uses 1).
export const DEFAULT_LIMIT_MIN = 60

const limitMs = async ($: Api) => {
  const min = Number(await $.env.get('CLAUDE_PERMISSION_TIMEOUT_MIN'))
  return (Number.isFinite(min) && min > 0 ? min : DEFAULT_LIMIT_MIN) * 60_000
}

// Tools whose dialog is the call itself (a question, a plan to approve):
// out of scope, they wait for the person as before.
const PERSON_TOOLS: ReadonlySet<string> = new Set([
  'AskUserQuestion',
  'ExitPlanMode',
  'EnterPlanMode',
])

export const denyText = (min: number) =>
  `Permission prompt timed out: nobody answered within ${min} minutes, so this call was ` +
  'refused and did NOT run. Do not retry it in a loop. Tell whoever is waiting on you ' +
  'that you are blocked on this approval, or route the ask to someone who can approve ' +
  'it, then carry on with any work that does not need it.'

// The desktop ping names the call, so JL can tell which session it was.
const notify = async ($: Api, what: string, min: number) => {
  await $.process
    .run(['notify', '-t', 'Claude: approval timed out', `${what.slice(0, 120)}: denied after ${min} min unanswered`], {
      timeoutMs: 10_000,
    })
    .catch(() => undefined)
}

const describe = (e: { tool: string; command?: unknown }) =>
  typeof e.command === 'string' ? `${e.tool}: ${e.command}` : e.tool

export const register: Register = on => {
  // Calls that reached `tool.run` (allowed: the tool is running), and calls
  // this mod refused. Both keyed by tool_use_id; a reload starts them over.
  const running = new Set<string>()
  const expired = new Map<string, string>()

  // Belt and braces: an approval that lands after the refusal never runs it.
  const refuseExpired = (id: string) => {
    const text = expired.get(id)
    expired.delete(id)
    return text === undefined ? undefined : { deny: text }
  }

  on('tool.run', ($, e, next) => {
    const refused = refuseExpired(e.tool_use_id)
    if (refused) return refused
    running.add(e.tool_use_id)
    return next(e)
  }).catch(($, e, next) => refuseExpired(e.tool_use_id) ?? next(e))

  on('tool.call', async ($, e, next) => {
    const id = e.tool_use_id
    if (!id || PERSON_TOOLS.has(e.tool)) return next(e)

    const ms = await limitMs($)
    const pending = next(e)
    let expire!: () => void
    const timedOut = new Promise<'expired'>(resolve => {
      expire = () => resolve('expired')
    })
    const timer = $.clock.after(ms, () => expire())

    try {
      const first = await Promise.race([pending, timedOut])
      if (first !== 'expired') return first
      // Allowed and running: the cap is on waiting, not on the tool.
      if (running.has(id)) return await pending

      const min = ms / 60_000
      const text = denyText(min)
      expired.set(id, text)
      await notify($, describe(e as { tool: string; command?: unknown }), min)
      // Returning while `next` is pending aborts what runs beneath it, the
      // open prompt included.
      return { deny: text }
    } finally {
      timer.cancel()
      running.delete(id)
    }
  })
}
