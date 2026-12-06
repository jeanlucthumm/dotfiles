import type { EngineInterface as Api, Register } from 'claude-code'

const asBlockquote = (text: string) => text.trim().replace(/^/gm, '> ')

// Drop the selection into the draft at the cursor as its own paragraph,
// leaving the caret on a fresh line under it for the reply.
const quote = async ($: Api) => {
  const sel = await $.ui.selection()
  const text = sel?.text.trim()
  if (!text) {
    $.ui.toast('Select some text first')
    return
  }
  const box = await $.prompt.read()
  const before = box.text.slice(0, box.cursor)
  const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const res = await $.prompt.fill({ text: `${lead}${asBlockquote(text)}\n\n`, mode: 'insert' })
  if (!res.isFilled) $.ui.toast(`Couldn't insert quote (${res.refusal ?? 'unknown'})`)
}

export const register: Register = on => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box>
        <Button key="quote" label="+ quote ⌥q" hotkey="q" onPress={() => quote($)} />
      </Box>
    )
  })

  // Option+Q from the prompt, so the left hand can quote while the right
  // still holds the mouse selection. A ui.key hook must answer within 50 ms,
  // so take the key at once and run the quote on a timer.
  on('ui.key', { component: 'Prompt', key: 'q', meta: true }, ($, e, next) => {
    if (e.ctrl || e.shift) return next(e)
    $.clock.after(0, () => void quote($))
    return {}
  })
}
