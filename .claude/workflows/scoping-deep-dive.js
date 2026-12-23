export const meta = {
  name: 'scoping-deep-dive',
  description:
    'Recursive, evidence-gathering scoping dive for a proposal. Parallel subagents each answer one question, write one findings file, and surface follow-up questions; the frontier expands round by round until it runs dry or hits a cap. Parameterized via args.',
  phases: [
    {
      title: 'Seed',
      detail:
        'when no seedQuestions are given, several blind seeders each skim the sources and propose questions; one merge pass dedups them into the round-1 frontier',
    },
    {
      title: 'Investigate',
      detail:
        'recursive rounds; one findings file per question; the frontier grows with new questions until dry or capped',
    },
  ],
}

// USAGE: Workflow({ name: 'scoping-deep-dive', args: { ... } })
//   goal          (required) string: what you are scoping, plus established background/context.
//   seedQuestions (optional) string[]: the initial questions to investigate. Omit to have
//                 blind seeder agents generate them from goal + whereToLook, so the invoking
//                 agent's hypotheses do not steer round 1. Provide only when the questions are
//                 themselves the deliverable (e.g. a reviewer handed you a list).
//   seedAgents    (optional) number, default 3: how many independent seeders run when generating.
//   seedPerAgent  (optional) number, default 6: questions each seeder proposes.
//   seedCap       (optional) number, default perRoundCap: max questions after the merge pass.
//   seedEffort    (optional) string, default 'medium': seeder reasoning effort (keep it quick).
//   findingsDir   (required) string: absolute dir to write findings files into (create it first).
//   whereToLook   (recommended) string: repos / paths / start-points to search, read-only.
//   resources     (optional) string: Notion / Slack / other resource hints to load via ToolSearch.
//   maxRounds     (optional) number, default 3: recursion depth.
//   perRoundCap   (optional) number, default 10: max questions investigated per round.
//   effort        (optional) string, default 'high': subagent reasoning effort.
// Returns: { findingsDir, seedSource, seedQuestions[], roundsRun, totalFiles, files[], unresolvedFrontier[] }.
//

const a = args || {}
const missing = []
if (!a.goal) missing.push('goal')
if (!a.findingsDir) missing.push('findingsDir (absolute path)')
if (missing.length) {
  log('scoping-deep-dive: missing required args: ' + missing.join(', '))
  return { error: 'missing required args', missing }
}

const FINDINGS_DIR = a.findingsDir
const MAX_ROUNDS = a.maxRounds || 3
const PER_ROUND_CAP = a.perRoundCap || 10
const EFFORT = a.effort || 'high'
const SEED_AGENTS = a.seedAgents || 3
const SEED_PER_AGENT = a.seedPerAgent || 6
const SEED_CAP = a.seedCap || PER_ROUND_CAP
const SEED_EFFORT = a.seedEffort || 'medium'

const CONTEXT = [
  'GOAL / BACKGROUND:',
  a.goal,
  '',
  a.whereToLook
    ? 'WHERE TO LOOK (read-only; ripgrep + Read with absolute paths):\n' + a.whereToLook + '\n'
    : '',
  a.resources
    ? 'OTHER RESOURCES (load on demand via ToolSearch; use if connected, skip gracefully if not):\n' +
      a.resources +
      '\n'
    : '',
  'RIGOR:',
  '- Separate CONFIRMED-from-primary-source from INFERRED. Cite concrete locators: file:line for code, doc title/URL, message permalink.',
  '- Prefer primary sources over existing summary docs (they may be stale or wrong).',
  '- Tag claims VERIFIED, INFERRED, or UNVERIFIABLE, and mark genuine unknowns.',
].join('\n')

const INVESTIGATION = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'confidence', 'summary', 'newQuestions', 'wroteFile'],
  properties: {
    question: { type: 'string' },
    summary: {
      type: 'string',
      description: '2-4 sentence evidence-grounded answer to the question',
    },
    answer: { type: 'string', description: 'the concrete finding/answer reached, if any' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low', 'unknown'] },
    keyEvidence: {
      type: 'array',
      description: 'the strongest 1-5 pieces of evidence',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'locator', 'note'],
        properties: {
          source: { type: 'string', description: 'code, doc, message, or other' },
          locator: { type: 'string', description: 'file:line, doc title/URL, or message permalink' },
          note: { type: 'string' },
        },
      },
    },
    newQuestions: {
      type: 'array',
      description:
        'specific, non-duplicative follow-up questions your findings genuinely raise (empty if resolved or a dead end)',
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
- Search the primary sources above (ripgrep + Read with absolute paths). Corroborate across sources where relevant.
- Consult any auxiliary resources (Notion / Slack / etc.) via ToolSearch if connected; skip gracefully if not.
- Separate confirmed-from-primary-source from inferred. Cite concrete locators.

WRITE YOUR FINDINGS TO EXACTLY THIS ONE FILE (create it; do not write or modify any other file):
${file}

Use this markdown structure in the file (no em dashes anywhere; use commas, periods, or colons):
# <the question>
_Round ${round}_

## Answer (confidence: high|medium|low|unknown)
<the answer, or the best partial answer>

## Evidence
- [source] <locator>: <what it shows>
(one bullet per piece; include file:line / doc URL / message permalink)

## Analysis
<reasoning, how the evidence connects, caveats, contradictions>

## New questions raised
- <specific follow-ups, or "none">

## Dead ends / ruled out
- <what you checked that did not pan out, or "none">

HARD CONSTRAINTS:
- Write ONLY the single file above. Do NOT create or modify any other file (each investigator owns exactly one file, so do not touch anyone else's).
- No em dashes anywhere in the file.
- Then return the structured summary. In newQuestions, list only specific, non-duplicative follow-ups that genuinely advance the investigation (not restatements of this question). Set deadEnd true with empty newQuestions if the thread is resolved or fruitless.`

const SEED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      description: 'specific, investigable questions, one sentence each, no answers',
      items: { type: 'string' },
    },
  },
}

const seedPrompt = (i) =>
  `${CONTEXT}

YOUR JOB (seeder ${i} of ${SEED_AGENTS}, working blind; the other seeders see the same brief and nothing from you):
Skim the primary sources above for a few minutes at most, then propose ${SEED_PER_AGENT} questions that a scoping investigation of this goal must answer before anyone commits to a plan. Do not answer them.

Aim for spread, not depth: premises that might be false, dependencies and who owns them, failure modes and rollback, prior art already in the codebase or history, constraints from policy or infrastructure, anything the goal text takes for granted. Prefer questions whose answer would change the plan. Each question must be specific enough that one investigator can resolve it from the sources (name the component, endpoint, table, doc, or decision it is about).

HARD CONSTRAINTS:
- Read only. Write no files.
- No em dashes anywhere.
- Return only the structured list.`

const mergePrompt = (candidates) =>
  `You are merging seed questions for a scoping investigation. Several independent seeders produced the candidates below from the same brief.

BRIEF:
${a.goal}

CANDIDATES:
${candidates.map((q, i) => `${i + 1}. ${q}`).join('\n')}

Produce the deduplicated frontier:
- Merge paraphrases and overlapping questions into one sharper question that covers both.
- Keep distinct angles even if they touch the same component; drop only true duplicates.
- Keep at most ${SEED_CAP} questions; when cutting, prefer the ones whose answer would most change a plan, and keep breadth over depth.
- Do not add questions of your own and do not answer any.
- No em dashes anywhere. Return only the structured list.`

const dedupNorm = (list) => {
  const out = []
  const s = new Set()
  for (const q of list) {
    const n = norm(q)
    if (n && !s.has(n)) {
      s.add(n)
      out.push(q)
    }
  }
  return out
}

let seeds = Array.isArray(a.seedQuestions) ? dedupNorm(a.seedQuestions) : []
let seedSource = 'provided'
if (!seeds.length) {
  seedSource = 'generated'
  phase('Seed')
  log(`Seed: ${SEED_AGENTS} blind seeder(s), ${SEED_PER_AGENT} question(s) each`)
  const seedSets = (
    await parallel(
      Array.from({ length: SEED_AGENTS }, (_, k) => k + 1).map((i) => () =>
        agent(seedPrompt(i), {
          schema: SEED_SCHEMA,
          phase: 'Seed',
          label: `seed:${i}`,
          effort: SEED_EFFORT,
        }),
      ),
    )
  ).filter(Boolean)
  const candidates = dedupNorm(seedSets.flatMap((r) => r.questions || []))
  log(`Seed: ${candidates.length} candidate(s) after exact dedup; merging`)
  const merged = await agent(mergePrompt(candidates), {
    schema: SEED_SCHEMA,
    phase: 'Seed',
    label: 'seed:merge',
    effort: 'low',
  })
  seeds = dedupNorm((merged && merged.questions) || []).slice(0, SEED_CAP)
  if (!seeds.length) seeds = candidates.slice(0, SEED_CAP)
  log(`Seed: ${seeds.length} question(s) in the round-1 frontier`)
}
if (!seeds.length) {
  log('scoping-deep-dive: no seed questions provided or generated')
  return { error: 'no seed questions', findingsDir: FINDINGS_DIR }
}

const seen = new Set()
let frontier = seeds.slice()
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

return {
  findingsDir: FINDINGS_DIR,
  seedSource,
  seedQuestions: seeds,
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
  unresolvedFrontier: frontier,
}
