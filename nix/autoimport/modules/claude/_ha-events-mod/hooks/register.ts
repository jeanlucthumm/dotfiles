import type { EngineInterface, Register } from 'claude-code'

// Home Assistant appends one JSON line per event to a file:
//   {"v":1,"id":"<ULID>","kind":"home.arrive","ts":<epoch s>}
// This mod follows the file and starts one turn per event. The line carries
// no text, so whoever can write the events file can only pick which kind the
// session hears about, and when.
//
// The protocol (the kinds below, the line's shape) is fixed here. The wording
// of each turn is the session's own: a JSON file in its working directory,
// seeded with these defaults, read again at every event so edits apply at
// once. A kind set to null there is muted; a kind left out uses its default;
// `_prefix` sets what goes before the text, {time} the event's local time.
// The harness's own frame already names the plugin, so the default prefix is
// just the time.
const DEFAULT_PREFIX = '[{time}]'
const DEFAULT_TEXT: Record<string, string> = {
  wake: 'Jean-Luc pressed the morning button: he is awake.',
  bed: 'Jean-Luc double-pressed the button: he is going to bed.',
  'home.arrive': 'Jean-Luc arrived home.',
  'home.leave': 'Jean-Luc left home.',
  'work.arrive': 'Jean-Luc arrived at work.',
  'work.leave': 'Jean-Luc left work.',
  'gym.arrive': 'Jean-Luc arrived at the gym.',
  'gym.leave': 'Jean-Luc left the gym.',
  'tv.on': 'The Apple TV turned on (Jean-Luc is home).',
  'tv.off': 'The Apple TV turned off.',
}

const ABOUT =
  'Wording of the Home Assistant turns the ha-events plugin starts in this session. ' +
  'Keys are event kinds; each value is the text after the prefix, so it can carry instructions too. ' +
  'null mutes a kind; a kind left out gets its default. _prefix is the prefix; {time} in it becomes ' +
  'the local time of the event. Read again at every event: edits apply at once.'

// Older than this, an event is dropped rather than delivered late: an "awake"
// from hours ago must not start the morning routine.
const MAX_AGE_MS: Record<string, number> = { 'tv.on': 10 * 60_000, 'tv.off': 10 * 60_000 }
const DEFAULT_MAX_AGE_MS = 30 * 60_000

// Ids already delivered, kept in $.store so a restart's replay of the file's
// last lines doesn't deliver them twice.
const SEEN_KEY = 'seen'
const SEEN_MAX = 200
const REPLAY_LINES = '50'
const ID = /^[0-9A-Z]{26}$/

type Event = { id: string; kind: string; ts: number }

export function parse(line: string): Event | undefined {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const { v, id, kind, ts } = value as Record<string, unknown>
  if (v !== 1 || typeof id !== 'string' || !ID.test(id)) return undefined
  if (typeof kind !== 'string' || !(kind in DEFAULT_TEXT)) return undefined
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return undefined
  return { id, kind, ts }
}

// The turn for an event in the session's wording; null when its kind is muted.
export function turn(file: string | undefined, event: Event): string | null {
  let table: Record<string, unknown> = {}
  let note = ''
  if (file !== undefined) {
    try {
      const parsed: unknown = JSON.parse(file)
      if (typeof parsed === 'object' && parsed !== null) table = parsed as Record<string, unknown>
    } catch {
      note = ' (The wording file is not valid JSON, so this is the default text.)'
    }
  }
  const text = table[event.kind]
  if (text === null) return null
  const prefix = typeof table._prefix === 'string' ? table._prefix : DEFAULT_PREFIX
  const body = typeof text === 'string' ? text : (DEFAULT_TEXT[event.kind] ?? event.kind)
  const at = new Date(event.ts * 1000).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  })
  return `${prefix.replaceAll('{time}', at)} ${body}${note}`.trim()
}

type Config = { file: string; wording: string }

async function deliver($: EngineInterface, config: Config, event: Event, seen: string[]) {
  if (seen.includes(event.id)) return
  const age = (await $.clock.now()) - event.ts * 1000
  if (age > (MAX_AGE_MS[event.kind] ?? DEFAULT_MAX_AGE_MS)) return
  // Marked before the submit: at most once beats a duplicate turn.
  seen.push(event.id)
  seen.splice(0, Math.max(0, seen.length - SEEN_MAX))
  await $.store.set(SEEN_KEY, seen)
  const file = await $.fs.read(config.wording).catch(() => undefined)
  const text = turn(typeof file === 'string' ? file : undefined, event)
  if (text !== null) await $.prompt.submit({ text })
}

async function seed($: EngineInterface, config: Config) {
  if (await $.fs.exists(config.wording)) return
  await $.fs.write(config.wording, JSON.stringify({ _about: ABOUT, _prefix: DEFAULT_PREFIX, ...DEFAULT_TEXT }, null, 2) + '\n')
}

async function follow($: EngineInterface, config: Config) {
  const stored = await $.store.get(SEEN_KEY)
  const seen = Array.isArray(stored) ? stored.filter(id => typeof id === 'string') : []
  let backoff = 1000
  for (;;) {
    const startedAt = await $.clock.now()
    let pending = ''
    try {
      // -F waits for a missing file and follows truncation and re-creation.
      const tail = $.process.spawn({ argv: ['tail', '-n', REPLAY_LINES, '-F', config.file] })
      for await (const { stream, text } of tail) {
        if (stream !== 'stdout') continue
        const lines = (pending + text).split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          const event = parse(line)
          if (event) await deliver($, config, event, seen)
        }
      }
      $.ui.log('ha-events: tail exited; restarting', { to: 'debug' })
    } catch (err) {
      $.ui.log(`ha-events: ${String(err)}`, { to: 'debug' })
    }
    if ((await $.clock.now()) - startedAt > 60_000) backoff = 1000
    await $.clock.sleep(backoff)
    backoff = Math.min(backoff * 2, 60_000)
  }
}

export const register: Register = (on, options) => {
  const config: Config = { file: String(options.file), wording: String(options.wording) }

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await seed($, config).catch(() => {})
    // Runs for the session's life; the module unloading is its only way out,
    // and rejects whatever it was waiting on.
    follow($, config).catch(() => {})
    return started
  })
}
