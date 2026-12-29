import type { EngineInterface as Api, Register, ToolSpec } from 'claude-code'

const TOOL = 'mcp__self-compact__compact_after_turn'
const SPEC: ToolSpec = {
  name: 'compact_after_turn',
  description:
    'Compact this conversation, as /compact does, once the current turn ends. ' +
    'Whether and when to compact is your call. If you do, run /pre-compact first so your ' +
    'notes are saved, then call this and end the turn.',
  inputSchema: { type: 'object', properties: {} },
  isDeferred: true,
}

// Remote-control sessions (2.1.321) lose every $.tool.register server partway
// through, often right after a client attaches, while the mod itself stays
// loaded. So check for the tool and register it again when it is gone.
const CHECK_EVERY_MS = 60_000
const MAX_RESTORES = 20 // per load; past this, drops are ignored
let restores = 0
let checking: Promise<void> | undefined // the timer and a turn start can overlap

// Log, one file per session: when the tool was dropped, and how each compaction ended.
// ~/.local/state/self-compact/<session id>.log
// The client attach/detach lines are clues to what drops the tool. They go when the
// re-registering above does.
let logPath: string | undefined
let logTail: Promise<void> = Promise.resolve()
function log($: Api, line: string): Promise<void> {
  logTail = logTail.then(async () => {
    logPath ??= `${await $.env.get('HOME')}/.local/state/self-compact/${await $.session.id()}.log`
    const old = await $.fs.read(logPath).then(String, () => '')
    await $.fs.write(logPath, `${old}${new Date().toISOString()} ${line}\n`)
  }).catch(() => {})
  return logTail
}

function check($: Api, when: string): void {
  checking ??= ensureTool($, when).finally(() => {
    checking = undefined
  })
}

async function ensureTool($: Api, when: string): Promise<void> {
  const tools = await $.tool.list().catch(() => undefined)
  if (!tools || tools.some(t => t.name === TOOL)) return
  if (++restores > MAX_RESTORES) return
  const servers = [...new Set(tools.filter(t => t.mcp).map(t => t.name.split('__')[1]))]
  await log($, `missing (${when}); MCP servers listed: ${servers.join(', ') || 'none'}`)
  await $.tool.register(SPEC).then(
    () => log($, `registered again (${restores}/${MAX_RESTORES})`),
    err => log($, `register failed: ${String(err)}`),
  )
}

// Context note: once per threshold crossing, a neutral note in the session's own
// conversation. The session decides whether and when to compact.
const LIMITS = { planner: 45, executor: 45 }
const PLANNER_NAME = /\b(planning|planner|design)\b/i
const REARM_GAP = 5 // re-arm once the fill drops this far under the threshold (it compacted)
const MARK = '[context note]'
const SUMMARY_START = 'This session is being continued' // first words of a compaction summary

// Per load: the session's role, and whether this crossing's note is out
// (undefined until checked against the conversation, which survives reloads).
let role: keyof typeof LIMITS | undefined
let noted: boolean | undefined

// The session's display name lives in ~/.claude/sessions/<pid>.json; the mod sits
// somewhere under ~/.claude.
async function sessionName($: Api): Promise<string> {
  const id = await $.session.id()
  const dir = $.plugin.root.replace(/\/\.claude\/.*$/, '/.claude/sessions')
  for (const entry of await $.fs.list(dir)) {
    if (!entry.name.endsWith('.json')) continue
    try {
      const d = JSON.parse(String(await $.fs.read(`${dir}/${entry.name}`)))
      if (d.sessionId === id) return String(d.name ?? '')
    } catch {
      // another session's file mid-write; skip it
    }
  }
  return ''
}

// True when this crossing's note is already in the conversation since the last
// compaction (a reload or restart forgets `noted`, the conversation doesn't).
async function noteSinceCompaction($: Api): Promise<boolean> {
  const messages = await $.session.messages()
  for (const m of [...messages].reverse()) {
    if (m.role !== 'user') continue
    if (m.text.startsWith(SUMMARY_START)) return false
    if (m.text.startsWith(MARK)) return true
  }
  return false
}

// The compaction the tool asked for: 'asked' until the main loop's turn ends, then
// 'queued' until it has run. 'held' is one the engine refused because the session was
// stopped; every turn end tries it again. A reload or /clear forgets the request.
let request: 'none' | 'asked' | 'queued' | 'held' = 'none'
let compacted = false // a compaction finished since the request was queued
let failures = 0 // in a row, cancelled ones left out

// Once a person stops a turn, mods can't run commands or start turns until that person
// sends something. Messages from other sessions and wake-ups don't count.
const STOPPED = /session was stopped/

// Runs the /compact command, because headless sessions (every remote-control child)
// refuse $.session.compact. Terminal sessions allow it even after a stop, so it is the
// fallback when the command is refused. A cancelled /compact answers {} just like one
// that worked, so the PostCompact hook tells them apart.
async function compact($: Api): Promise<void> {
  const isRetry = request === 'held'
  request = 'queued'
  compacted = false
  const reason = await $.command.run({ command: 'compact' }).then(
    r => r.text?.trim(),
    err => $.session.compact({}).then(r => r.skip, () => String(err)),
  )
  if (request !== 'queued') return // a /clear dropped it
  if (compacted) {
    request = 'none'
    return log($, 'compacted')
  }
  if (reason && STOPPED.test(reason)) {
    request = 'held'
    if (!isRetry) await reportHeld($)
    return
  }
  request = 'none'
  await reportFailure($, reason)
}

async function reportHeld($: Api): Promise<void> {
  await log($, 'on hold: the session was stopped')
  await note(
    $,
    `[self-compact] The compaction you queued is on hold: the session was stopped, so it ` +
      `can't run until the person sends a message here. It runs by itself after that turn.`,
  )
}

// The first failure starts a turn, so the person hears about it even when nothing
// else is coming. A repeat only leaves a note for the next turn, so a session that
// keeps retrying can't loop. So does a cancelled one: the person already knows.
async function reportFailure($: Api, reason: string | undefined): Promise<void> {
  if (reason) failures++
  const why = reason || 'no reason given, so it was probably cancelled'
  await log($, `not compacted: ${why}`)
  const text =
    `[self-compact] The compaction you queued did not happen, and the conversation is as long ` +
    `as before. Tell the person, and don't queue another until the cause is gone. Cause: ${why}`
  if (reason && failures === 1) {
    const isSent = await $.prompt.submit({ text }).then(r => r.drop === undefined, () => false)
    if (isSent) return
  }
  await note($, text)
}

// Leaves a note in the conversation. The model reads it at its next turn.
async function note($: Api, text: string): Promise<void> {
  await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register(SPEC)
    void log($, 'loaded, tool registered')
    $.clock.every(CHECK_EVERY_MS, () => check($, 'timer'))
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) check($, 'turn start')
    return next(e)
  })

  on('session.attach', async ($, e, next) => {
    void log($, `client attached: ${e.surface} ${e.clientId}`)
    return next(e)
  })

  on('session.detach', async ($, e, next) => {
    void log($, `client detached: ${e.surface} ${e.clientId} (${e.reason})`)
    return next(e)
  })

  on('tool.call', { tool: TOOL }, async () => {
    if (request === 'queued') {
      return { result: 'Already queued: it runs once the session is idle. End the turn now.' }
    }
    request = 'asked'
    return {
      result:
        'Compaction queued for when this turn ends. End the turn now. ' +
        'If it fails, a [self-compact] message will say so.',
    }
  }).catch(() => ({ deny: 'self-compact: could not queue the compaction' }))

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const isWaiting = request === 'asked' || request === 'held'
    if (isWaiting && e.agentId === undefined && !e.isAborted) {
      void compact($).catch(err => log($, `reporting failed: ${String(err)}`))
    }
    return done
  })

  on('classic.PostCompact', async ($, e, next) => {
    if (e.agent_id === undefined) {
      compacted = true
      failures = 0
    }
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') request = 'none'
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    const done = await next(e)
    const pct = e.context.percent
    if (pct === undefined || pct < Math.min(...Object.values(LIMITS)) - REARM_GAP) {
      noted = pct === undefined ? noted : false
      return done
    }
    role ??= PLANNER_NAME.test(await sessionName($)) ? 'planner' : 'executor'
    const limit = LIMITS[role]
    if (pct < limit - REARM_GAP) noted = false
    if (pct < limit || noted) return done
    noted = await noteSinceCompaction($)
    if (noted) return done
    noted = true
    const text =
      `${MARK} Your context is at ${pct}% of its window; the threshold for your role ` +
      `(${role}) is ${limit}%. Whether and when to compact is your call. The mechanism, if ` +
      `you use it: /pre-compact, then the ${TOOL} tool, which compacts once your turn ends.`
    await note($, text)
    return done
  }).catch(($, e, next) => next(e))
}
