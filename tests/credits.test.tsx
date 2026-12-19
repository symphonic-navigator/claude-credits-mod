import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'credits',
  component: 'Pane',
  requestId: 'credits',
  props: {
    title: 'Credits',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const HF = { credits: 1184.75, subscription_plan_type: 'plus', free_gens: [{ job_set_types: ['cameo'], remaining: 3 }] }
const EL = {
  tier: 'creator',
  character_count: 7203,
  character_limit: 231454,
  next_character_count_reset_unix: 1800138736,
  current_overage: { amount: '0', currency: 'usd' },
}

const RUN = { command: 'credits', args: '', origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 80 } }

const json = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v) }], isError: false })

test('pane and status show both balances', async ($, on) => {
  const statuses: (string | undefined)[] = []
  on('command.register', () => ({ value: { command: 'credits' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 1_766_100_000_000 }))
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('mcp.call', (_, e) => {
    if (e.server === 'Higgsfield' && e.tool === 'balance') return { value: json(HF) }
    if (e.server === 'ElevenLabs' && e.tool === 'account_get_usage') return { value: json(EL) }
    throw new Error('not connected')
  })

  const out = await $.command.run(RUN)
  expect(out.text).toBe('HF 1,185 cr · 11L 224k chars')
  expect(statuses.at(-1)).toBe('HF 1,185 cr · 11L 224k chars')

  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /credits$/ }))?.text).toBe('1,185 credits')
    expect((await ui.find({ type: 'Text', text: /characters left/ }))?.text).toBe('224,251 of 231,454 characters left')
    expect((await ui.find({ type: 'Text', text: /Free cameo/ }))?.text).toBe('Free cameo: 3')
    await ui.unmount()
  }
})

test('a missing connector shows as unavailable', async ($, on) => {
  on('command.register', () => ({ value: { command: 'credits' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 0 }))
  on('ui.status', () => ({ value: undefined }))
  on('mcp.call', (_, e) => {
    if (e.server === 'Higgsfield') return { value: json(HF) }
    throw new Error('not connected')
  })

  const out = await $.command.run(RUN)
  expect(out.text).toBe('HF 1,185 cr')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Unavailable/ }))?.text).toMatch(/^Unavailable: /)
  await ui.unmount()
})

test('the auto-refresh interval defaults to 15 min and can be switched', async ($, on) => {
  const stored: Record<string, unknown> = {}
  const timers: number[] = []
  on('command.register', () => ({ value: { command: 'credits' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 0 }))
  on('ui.status', () => ({ value: undefined }))
  on('mcp.call', () => ({ value: json(HF) }))
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  on('store.set', (_, e) => {
    stored[e.key] = e.value
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', (_, e) => {
    timers.push(e.ms)
    return { value: undefined }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(timers.at(-1)).toBe(15 * 60 * 1000)

  const out = await $.command.run({ ...RUN, args: '1h' })
  expect(out.text).toBe('Credits auto-refresh: every 1 h.')
  expect(stored.intervalMin).toBe(60)
  expect(timers.at(-1)).toBe(60 * 60 * 1000)

  const bad = await $.command.run({ ...RUN, args: '7' })
  expect(bad.text).toBe('Unknown interval "7". Use 5, 15 or 1h.')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.select({ key: 'interval', value: '5' })
  expect(stored.intervalMin).toBe(5)
  expect(timers.at(-1)).toBe(5 * 60 * 1000)
  await ui.unmount()
})
