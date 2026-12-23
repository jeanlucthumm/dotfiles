import { atom, read, update } from 'claude-code'
import type { EngineInterface as Api, PromptOrigin, Register } from 'claude-code'

// CLAUDE.md tone rules can fade after a few turns; when switched on, this
// re-states them next to every prompt the human typed. Hidden context: the
// model reads it, the person never sees it. Off by default: Opus 5.6 is already
// concise and takes style rules literally.
const REMINDER =
  'Tone reminder: keep messages short by default. User will ask questions where more details is needed. Thinking is unaffected.'

// Only a person's own words: Enter at the terminal, or the phone/web bridge.
// Loops, task notifications, peer sessions, coordinators and SDK turns are
// agent traffic where detail matters more than brevity. Subagents never raise
// prompt.submit at all.
const HUMAN: ReadonlySet<PromptOrigin['kind']> = new Set(['composer', 'bridge'])

const isOff = atom({ plugin: 'tone-reminder', key: 'isOff' } as const, true)

const setOff = async ($: Api, off: boolean) => {
  await update($, isOff, () => off)
  return `Tone reminder ${off ? 'off' : 'on'} for this session.`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tone',
      description: 'Toggle the keep-replies-short reminder for this session (on|off)',
    })

    return next(e)
  })

  on('command.run', { command: 'tone' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    const off = arg === 'off' ? true : arg === 'on' ? false : !(await read($, isOff))

    return { text: await setOff($, off), isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const off = await read($, isOff)
    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box>
        <Button
          key="tone"
          label={`short replies: ${off ? 'off' : 'on'}`}
          hotkey="t"
          onPress={async () => $.ui.toast(await setOff($, !off))}
        />
      </Box>
    )
  })

  on('prompt.submit', async ($, e, next) => {
    // Slash commands and engine meta prompts carry their own instructions.
    if (e.command || e.isMeta || !HUMAN.has(e.origin.kind) || (await read($, isOff))) {
      return next(e)
    }

    return next({ ...e, context: [...(e.context ?? []), REMINDER] })
  })
}
