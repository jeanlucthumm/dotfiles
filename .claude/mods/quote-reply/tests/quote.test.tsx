import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'quote-reply',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'terminal',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

test('quote drops the selection at the cursor on its own paragraph', async ($, on) => {
  let draft = { text: 'intro', cursor: 5 }
  const filled: string[] = []
  on('ui.selection', () => ({ value: { text: 'line one\nline two' } }))
  on('prompt.read', () => ({ value: draft }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'quote' })
  expect(filled[0]).toBe('\n\n> line one\n> line two\n\n')

  draft = { text: 'intro\n', cursor: 6 }
  await ui.press({ key: 'quote' })
  expect(filled[1]).toBe('\n> line one\n> line two\n\n')

  draft = { text: '', cursor: 0 }
  await ui.press({ key: 'quote' })
  expect(filled[2]).toBe('> line one\n> line two\n\n')
  await ui.unmount()
})

test('nothing selected inserts nothing', async ($, on) => {
  const filled: string[] = []
  on('ui.selection', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'quote' })
  expect(filled).toHaveLength(0)
  await ui.unmount()
})
