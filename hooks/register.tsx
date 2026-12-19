import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Credits, ElevenLabs, Higgsfield } from '../types'

const PANE = 'credits'
const TITLE = 'Credits'
// Auto-refresh choices, in minutes; kept across sessions in $.store.
export const INTERVALS = [5, 15, 60] as const
export const DEFAULT_INTERVAL = 15
const INTERVAL_KEY = 'intervalMin'
export const intervalLabel = (min: number) => (min >= 60 ? `${min / 60} h` : `${min} min`)
export const parseInterval = (raw: unknown): number | undefined => {
  const text = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '')
  const n = text === '1h' || text === '60min' ? 60 : Number(text.replace(/min$|m$/, ''))
  return (INTERVALS as readonly number[]).includes(n) ? n : undefined
}

// The connectors as the session names them; the tool-name spelling is accepted.
const HIGGSFIELD = ['Higgsfield', 'claude.ai Higgsfield']
const ELEVENLABS = ['ElevenLabs', 'claude.ai ElevenLabs']

// Calls that spend credits: refresh after them.
const SPENDS = /^mcp__(Higgsfield__(generate|upscale|outpaint|reframe|remove_background|motion_control|voice_change|separate_stems|create_voice|execute_preset|ai_influencer_generate|gpu_|scene_builder_3d_generate|editing_room_render|ads_studio_generate|apps_invoke|canvas_run)|ElevenLabs__creative_(generate|edit|transcribe|design_voice|run_app|execute_sandbox))/

const snapshot = atom({ plugin: 'credits', key: 'snapshot' } as const, {
  errors: {},
  isLoading: false,
} as Credits, { shape: 'credits-1' })

const interval = atom({ plugin: 'credits', key: 'intervalMin' } as const, DEFAULT_INTERVAL)

type $Any = EngineInterface

async function callJson($: $Any, servers: string[], tool: string): Promise<any> {
  let lastError = 'not connected'
  for (const server of servers) {
    try {
      const res = await $.mcp.call(server, tool, {})
      if (res.isError) {
        lastError = textOf(res.content) || 'error'
        continue
      }
      if (res.structuredContent) return res.structuredContent
      const text = textOf(res.content)
      return JSON.parse(text)
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(lastError)
}

function textOf(content: { type: string; text?: string }[]): string {
  const blocks = content.filter(b => b.type === 'text' && b.text)
  return blocks.at(-1)?.text ?? ''
}

export function parseHiggsfield(raw: any): Higgsfield {
  return {
    credits: Number(raw.credits ?? 0),
    plan: String(raw.subscription_plan_type ?? 'unknown'),
    freeGens: (raw.free_gens ?? []).map((g: any) => ({
      kind: (g.job_set_types ?? []).join(', ') || 'free',
      remaining: Number(g.remaining ?? 0),
    })),
  }
}

export function parseElevenLabs(raw: any): ElevenLabs {
  return {
    tier: String(raw.tier ?? 'unknown'),
    used: Number(raw.character_count ?? 0),
    limit: Number(raw.character_limit ?? 0),
    resetsAt: Number(raw.next_character_count_reset_unix ?? 0) * 1000,
    overage: raw.current_overage
      ? `${raw.current_overage.amount} ${String(raw.current_overage.currency).toUpperCase()}`
      : '0',
  }
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const short = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : fmt(n)

export function statusLine(c: Credits): string | undefined {
  const parts: string[] = []
  if (c.higgsfield) parts.push(`HF ${fmt(c.higgsfield.credits)} cr`)
  if (c.elevenlabs) parts.push(`11L ${short(c.elevenlabs.limit - c.elevenlabs.used)} chars`)
  return parts.length ? parts.join(' · ') : undefined
}

let inFlight: Promise<void> | undefined

function refresh($: $Any): Promise<void> {
  if (inFlight) return inFlight
  inFlight = (async () => {
    await update($, snapshot, s => ({ ...s, isLoading: true }))
    const [hf, el] = await Promise.allSettled([
      callJson($, HIGGSFIELD, 'balance').then(parseHiggsfield),
      callJson($, ELEVENLABS, 'account_get_usage').then(parseElevenLabs),
    ])
    const now = await $.clock.now()
    const next = await update($, snapshot, s => ({
      higgsfield: hf.status === 'fulfilled' ? hf.value : s.higgsfield,
      elevenlabs: el.status === 'fulfilled' ? el.value : s.elevenlabs,
      errors: {
        higgsfield: hf.status === 'rejected' ? String(hf.reason?.message ?? hf.reason) : undefined,
        elevenlabs: el.status === 'rejected' ? String(el.reason?.message ?? el.reason) : undefined,
      },
      updatedAt: now,
      isLoading: false,
    }))
    $.ui.status(statusLine(next ?? (await read($, snapshot))))
  })().finally(() => {
    inFlight = undefined
  })
  return inFlight
}

let timer: { cancel: () => void } | undefined

async function schedule($: $Any, min: number): Promise<void> {
  timer?.cancel()
  timer = $.clock.every(min * 60 * 1000, () => void refresh($))
  await update($, interval, () => min)
}

async function setInterval_($: $Any, min: number): Promise<void> {
  await $.store.set(INTERVAL_KEY, min)
  await schedule($, min)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'credits',
      description: 'Show remaining credits; /credits 5|15|1h sets the auto-refresh interval',
    })
    void $.ui.open({ id: PANE, title: TITLE })
    void refresh($)
    const stored = parseInterval(await $.store.get(INTERVAL_KEY))
    await schedule($, stored ?? DEFAULT_INTERVAL)
    return next(e)
  })

  on('command.run', { command: 'credits' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg) {
      const min = parseInterval(arg)
      if (!min) return { text: `Unknown interval "${arg}". Use 5, 15 or 1h.` }
      await setInterval_($, min)
      return { text: `Credits auto-refresh: every ${intervalLabel(min)}.` }
    }
    await $.ui.open({ id: PANE, title: TITLE })
    await refresh($)
    const c = await read($, snapshot)
    return { text: statusLine(c) ?? 'No credit data yet.' }
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (SPENDS.test(e.tool)) void refresh($)
    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Select } = $.ui.resolve(e)
    const c = await read($, snapshot)
    const every = await read($, interval)
    const terminal = e.surface === 'terminal'
    const track = terminal ? 'userMessageBackground' : 'promptBorder'
    const barHeight = terminal ? 1 : 0.3

    const bar = (pct: number, color: string) => (
      <Box width="100%" height={barHeight} backgroundColor={track}>
        <Box width={`${Math.max(0, Math.min(100, Math.round(pct)))}%`} height={barHeight} backgroundColor={color} />
      </Box>
    )

    const hf = c.higgsfield
    const el = c.elevenlabs
    const elLeft = el ? el.limit - el.used : 0
    const elPct = el && el.limit > 0 ? (elLeft / el.limit) * 100 : 0
    const date = (ms: number) => new Date(ms).toISOString().slice(0, 10)
    const time = (ms: number) =>
      new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold>Higgsfield</Text>
          {hf ? (
            <Box flexDirection="column">
              <Text>{fmt(hf.credits)} credits</Text>
              <Text dimColor>Plan: {hf.plan}</Text>
              {hf.freeGens.map(g => (
                <Text dimColor>Free {g.kind}: {g.remaining}</Text>
              ))}
            </Box>
          ) : (
            <Text dimColor>{c.errors.higgsfield ? `Unavailable: ${c.errors.higgsfield}` : 'Loading…'}</Text>
          )}
          {hf && c.errors.higgsfield && <Text color="warning">Stale: {c.errors.higgsfield}</Text>}
        </Box>

        <Box flexDirection="column">
          <Text bold>ElevenLabs</Text>
          {el ? (
            <Box flexDirection="column">
              <Text>{fmt(elLeft)} of {fmt(el.limit)} characters left</Text>
              {bar(elPct, elPct < 15 ? 'error' : elPct < 35 ? 'warning' : 'success')}
              <Text dimColor>Tier: {el.tier} · resets {date(el.resetsAt)}</Text>
              {el.overage !== '0' && !el.overage.startsWith('0 ') && <Text color="warning">Overage: {el.overage}</Text>}
            </Box>
          ) : (
            <Text dimColor>{c.errors.elevenlabs ? `Unavailable: ${c.errors.elevenlabs}` : 'Loading…'}</Text>
          )}
          {el && c.errors.elevenlabs && <Text color="warning">Stale: {c.errors.elevenlabs}</Text>}
        </Box>

        <Box flexDirection="row" gap={1}>
          <Text dimColor>
            {c.isLoading ? 'Refreshing…' : c.updatedAt ? `Updated ${time(c.updatedAt)}` : ''}
          </Text>
          <Box flexGrow={1} />
          <Select
            key="interval"
            label="Auto-refresh"
            options={INTERVALS.map(m => ({ value: String(m), label: `Every ${intervalLabel(m)}` }))}
            value={String(every)}
            onSelect={v => {
              const min = parseInterval(v)
              if (min) void setInterval_($, min)
            }}
          />
          <Button key="refresh" hotkey="r" onPress={() => void refresh($)}>Refresh</Button>
        </Box>
      </Box>
    )
  })
}
