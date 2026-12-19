import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Credits, ElevenLabs, Higgsfield } from '../types'

const PANE = 'credits'
const TITLE = 'Credits'
const REFRESH_MS = 10 * 60 * 1000

// The connectors as the session names them; the tool-name spelling is accepted.
const HIGGSFIELD = ['Higgsfield', 'claude.ai Higgsfield']
const ELEVENLABS = ['ElevenLabs', 'claude.ai ElevenLabs']

// Calls that spend credits: refresh after them.
const SPENDS = /^mcp__(Higgsfield__(generate|upscale|outpaint|reframe|remove_background|motion_control|voice_change|separate_stems|create_voice|execute_preset|ai_influencer_generate|gpu_|scene_builder_3d_generate|editing_room_render|ads_studio_generate|apps_invoke|canvas_run)|ElevenLabs__creative_(generate|edit|transcribe|design_voice|run_app|execute_sandbox))/

const snapshot = atom({ plugin: 'credits', key: 'snapshot' } as const, {
  errors: {},
  isLoading: false,
} as Credits, { shape: 'credits-1' })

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

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'credits',
      description: 'Show remaining Higgsfield credits and ElevenLabs characters',
    })
    void $.ui.open({ id: PANE, title: TITLE })
    void refresh($)
    $.clock.every(REFRESH_MS, () => void refresh($))
    return next(e)
  })

  on('command.run', { command: 'credits' }, async $ => {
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
    const { Box, Text, Button } = $.ui.resolve(e)
    const c = await read($, snapshot)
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
          <Button key="refresh" hotkey="r" onPress={() => void refresh($)}>Refresh</Button>
        </Box>
      </Box>
    )
  })
}
