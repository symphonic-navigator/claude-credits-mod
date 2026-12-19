export type Higgsfield = {
  credits: number
  plan: string
  freeGens: { kind: string; remaining: number }[]
}

export type ElevenLabs = {
  tier: string
  used: number
  limit: number
  resetsAt: number
  overage: string
}

export type Credits = {
  higgsfield?: Higgsfield
  elevenlabs?: ElevenLabs
  errors: { higgsfield?: string; elevenlabs?: string }
  updatedAt?: number
  isLoading: boolean
}

declare module 'claude-code' {
  interface PluginState {
    credits: { snapshot: Shaped<Credits>; intervalMin: number }
  }
}
