export const meta = {
  name: 'oncall-deep-dive',
  description:
    'Recursive, evidence-gathering incident dive. Parallel read-only investigators each answer one question against telemetry (Datadog), code, and comms, write one findings file, tag which candidate cause the evidence supports or refutes, and surface follow-up checks; the frontier expands round by round until dry or capped. Parameterized via args.',
  phases: [
    {
      title: 'Investigate',
      detail:
        'recursive rounds; one findings file per question; frontier grows with new checks until dry or capped',
    },
  ],
}

// USAGE: Workflow({ name: 'oncall-deep-dive', args: { ... } })
//   incident       (required) string: symptom description + established timeline/background.
//                  Include everything already known so investigators do not rediscover it.
//   seedQuestions  (required) string[]: the initial discriminating checks/questions.
//   findingsDir    (required) string: absolute dir to write findings files into (create it first).
//   timeWindow     (recommended) string: incident window, e.g. '2026-08-21T14:00Z to now'.
//                  Investigators anchor every telemetry query to it and compare against a
//                  pre-incident baseline window.
//   hypotheses     (recommended) string[]: candidate causes enumerated up front. Findings tag
//                  which one they support/refute; keeps the dive discriminating, not exploratory.
//   services       (optional) string: services/env tags in play, e.g. 'api, worker (env:production)'.
//   telemetryHints (optional) string: known-good queries, monitor/dashboard IDs, query gotchas.
//   whereToLook    (optional) string: repos / paths / start-points to read, read-only.
//   resources      (optional) string: Slack channels, Linear tickets, Rootly incident IDs, docs.
//   maxRounds      (optional) number, default 3.
//   perRoundCap    (optional) number, default 8.
//   effort         (optional) string, default 'high'.
// Returns: { findingsDir, roundsRun, totalFiles, files[], hypothesisLedger, unresolvedFrontier[] }.

const a = args || {}
const missing = []
if (!a.incident) missing.push('incident')
if (!Array.isArray(a.seedQuestions) || a.seedQuestions.length === 0)
  missing.push('seedQuestions (non-empty array)')
if (!a.findingsDir) missing.push('findingsDir (absolute path)')
if (missing.length) {
  log('oncall-deep-dive: missing required args: ' + missing.join(', '))
  return { error: 'missing required args', missing }
}

const FINDINGS_DIR = a.findingsDir
const MAX_ROUNDS = a.maxRounds || 3
const PER_ROUND_CAP = a.perRoundCap || 8
const EFFORT = a.effort || 'high'
const HYPOTHESES = Array.isArray(a.hypotheses) ? a.hypotheses : []

const CONTEXT = [
  'INCIDENT / BACKGROUND (established facts; do not rediscover):',
  a.incident,
  '',
  a.timeWindow
    ? 'TIME WINDOW: ' +
      a.timeWindow +
      '\nAnchor every telemetry query to this window. Compare against a pre-incident baseline window of similar length before calling anything anomalous.\n'
    : '',
  a.services ? 'SERVICES IN PLAY: ' + a.services + '\n' : '',
  HYPOTHESES.length
    ? 'CANDIDATE CAUSES (tag every finding with which of these it supports or refutes):\n' +
      HYPOTHESES.map((h, i) => `  H${i + 1}. ${h}`).join('\n') +
      '\n'
    : '',
  a.telemetryHints
    ? 'TELEMETRY HINTS (known-good queries, monitor/dashboard IDs, gotchas):\n' +
      a.telemetryHints +
      '\n'
    : '',
  a.whereToLook
    ? 'WHERE TO LOOK IN CODE (read-only; ripgrep + Read with absolute paths):\n' +
      a.whereToLook +
      '\n'
    : '',
  a.resources
    ? 'OTHER RESOURCES (Slack / Linear / Rootly / docs; load tools on demand via ToolSearch, skip gracefully if not connected):\n' +
      a.resources +
      '\n'
    : '',
  'TOOL ACCESS:',
  '- Datadog via ToolSearch: search_datadog_spans, search_datadog_logs, get_datadog_metric, aggregate_spans, search_datadog_monitors, get_datadog_trace, get_change_stories. Load only what the question needs, in ONE ToolSearch call.',
  '- Datadog gotchas: quoted resource_name filters can silently match NOTHING, prefer unquoted wildcards and sanity-check that a broad version of the query returns rows before trusting a zero. Env/tag filters can also silently match nothing: retry bare and read the tag off returned rows. Mid-rollout the fleet is mixed, version probes flap. Low-traffic windows emit few rows, widen before concluding absence.',
  '',
  'RIGOR (oncall discipline):',
  '- Mark every claim MEASURED (you ran the query / read the code path yourself) or INFERRED. Cite concrete locators: the exact query + window for telemetry, file:line for code, permalink for messages.',
  '- Run the cheapest discriminating check first. Evidence consistent with two candidate causes confirms neither, say so explicitly.',
  '- A zero result is only evidence after you prove the query CAN match (run a broadened version).',
  '- Do not declare recovery or absence from a short window; check a window long enough for the failure cadence.',
  '- Be careful contradicting human input from Slack; flag the conflict instead of overruling it.',
  '',
  'HARD SAFETY CONSTRAINT: you are READ-ONLY. Never restart, scale, delete, deploy, edit code, change config, click approval buttons, or post to Slack/Linear/Rootly. Observation and file-writing only.',
].join('\n')

const INVESTIGATION = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'confidence', 'summary', 'newQuestions', 'wroteFile'],
  properties: {
    question: { type: 'string' },
    summary: {
      type: 'string',
      description: '2-4 sentence evidence-grounded answer, each claim marked measured or inferred',
    },
    answer: { type: 'string', description: 'the concrete finding reached, if any' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low', 'unknown'] },
    hypothesisImpact: {
      type: 'array',
      description:
        'effect of this finding on the candidate causes (use H1/H2/... labels from context, or name a new candidate)',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['hypothesis', 'effect', 'note'],
        properties: {
          hypothesis: { type: 'string', description: 'H-label or short name of the candidate cause' },
          effect: { type: 'string', enum: ['supports', 'refutes', 'inconclusive'] },
          note: { type: 'string', description: 'the one measured fact driving this verdict' },
        },
      },
    },
    keyEvidence: {
      type: 'array',
      description: 'the strongest 1-5 pieces of evidence',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'locator', 'note', 'measured'],
        properties: {
          source: { type: 'string', description: 'telemetry, code, message, or other' },
          locator: {
            type: 'string',
            description: 'exact query + time window, file:line, or message permalink',
          },
          note: { type: 'string' },
          measured: { type: 'boolean', description: 'true if you ran/read it yourself' },
        },
      },
    },
    newQuestions: {
      type: 'array',
      description:
        'specific, non-duplicative follow-up checks your findings genuinely raise, cheapest discriminating check first (empty if resolved or dead end)',
      items: { type: 'string' },
    },
    deadEnd: {
      type: 'boolean',
      description: 'true if this thread is fully resolved or not worth pursuing further',
    },
    wroteFile: {
      type: 'string',
      description: 'absolute path of the single findings file you wrote',
    },
  },
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const slug = (s) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)

const investigatePrompt = (q, file, round) =>
  `${CONTEXT}

INVESTIGATE THIS QUESTION (round ${round}):
${q}

METHOD:
- Start with the cheapest check that discriminates between candidate causes; escalate to expensive sweeps only if it is inconclusive.
- Corroborate telemetry against code (does the code path explain the numbers?) and against comms where relevant.
- Record the exact query and window for every telemetry claim so it is re-runnable.

WRITE YOUR FINDINGS TO EXACTLY THIS ONE FILE (create it; do not write or modify any other file):
${file}

Use this markdown structure in the file (no em dashes anywhere; use commas, periods, or colons):
# <the question>
_Round ${round}_

## Answer (confidence: high|medium|low|unknown)
<the answer, or the best partial answer; mark each claim measured or inferred>

## Hypothesis impact
- <H-label or candidate name>: supports|refutes|inconclusive, <the measured fact>
(one bullet per affected candidate cause, or "none")

## Evidence
- [measured|inferred] [telemetry|code|message] <locator>: <what it shows>
(telemetry locators are the exact query + time window)

## Analysis
<reasoning, how the evidence connects, caveats, contradictions, what a zero result was validated against>

## New questions raised
- <specific follow-up checks, cheapest first, or "none">

## Dead ends / ruled out
- <what you checked that did not pan out, with the query/path that ruled it out, or "none">

HARD CONSTRAINTS:
- READ-ONLY: no restarts, deploys, config changes, approvals, or posts to any external system. Writing the one findings file is your only mutation.
- Write ONLY the single file above. Each investigator owns exactly one file; touch no one else's.
- No em dashes anywhere in the file.
- Then return the structured summary. In newQuestions, list only specific, non-duplicative checks that genuinely advance the investigation. Set deadEnd true with empty newQuestions if the thread is resolved or fruitless.`

const seen = new Set()
let frontier = a.seedQuestions.slice()
const manifest = []
let counter = 0
let round = 0

while (frontier.length && round < MAX_ROUNDS) {
  round++
  phase(`Round ${round}`)
  const batch = frontier.slice(0, PER_ROUND_CAP)
  const overflow = frontier.slice(PER_ROUND_CAP)
  if (overflow.length) {
    log(`Round ${round}: capping at ${PER_ROUND_CAP}; deferring ${overflow.length} question(s) to next round`)
  }
  batch.forEach((q) => seen.add(norm(q)))
  log(`Round ${round}: investigating ${batch.length} question(s)`)

  const items = batch.map((q) => {
    counter++
    const idx = counter
    return {
      q,
      idx,
      round,
      file: `${FINDINGS_DIR}/r${round}-${String(idx).padStart(2, '0')}-${slug(q)}.md`,
    }
  })

  const results = (
    await parallel(
      items.map((it) => () =>
        agent(investigatePrompt(it.q, it.file, it.round), {
          schema: INVESTIGATION,
          phase: `Round ${round}`,
          label: `r${it.round}:${slug(it.q).slice(0, 22)}`,
          effort: EFFORT,
        }).then((r) => (r ? { ...r, file: it.file, idx: it.idx, round: it.round } : null)),
      ),
    )
  ).filter(Boolean)

  manifest.push(...results)

  const fresh = []
  for (const r of results) {
    for (const nq of r.newQuestions || []) {
      const n = norm(nq)
      if (n && !seen.has(n)) {
        seen.add(n)
        fresh.push(nq)
      }
    }
  }
  frontier = overflow.concat(fresh)
  log(`Round ${round} complete: ${results.length} file(s) written, ${fresh.length} new question(s), ${frontier.length} queued`)
}

// Aggregate hypothesis verdicts across all findings so the caller sees which
// candidate causes gained or lost ground without re-reading every file.
const hypothesisLedger = {}
for (const m of manifest) {
  for (const hi of m.hypothesisImpact || []) {
    const key = hi.hypothesis
    if (!hypothesisLedger[key]) hypothesisLedger[key] = { supports: [], refutes: [], inconclusive: [] }
    hypothesisLedger[key][hi.effect].push({ note: hi.note, file: m.file })
  }
}

return {
  findingsDir: FINDINGS_DIR,
  roundsRun: round,
  totalFiles: manifest.length,
  files: manifest.map((m) => ({
    round: m.round,
    idx: m.idx,
    question: m.question,
    confidence: m.confidence,
    summary: m.summary,
    file: m.file,
    newQuestions: m.newQuestions,
    deadEnd: m.deadEnd,
  })),
  hypothesisLedger,
  unresolvedFrontier: frontier,
}
