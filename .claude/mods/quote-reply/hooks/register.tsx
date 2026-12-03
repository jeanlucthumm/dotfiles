import type { Register } from 'claude-code'

const asBlockquote = (text: string) => text.trim().replace(/^/gm, '> ')

export const register: Register = on => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const { Box, Button } = $.ui.resolve(e)

    // Drop the selection into the draft at the cursor as its own paragraph,
    // leaving the caret on a fresh line under it for the reply.
    const quote = async () => {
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

    return (
      <Box>
        <Button key="quote" label="+ quote" hotkey="q" onPress={quote} />
      </Box>
    )
  })
}
