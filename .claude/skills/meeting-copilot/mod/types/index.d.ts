export type Card = { title: string; body: string; sources: string[]; at: string }
export type Live = { capturing: boolean; lines: string[]; drafts: string[] }

declare module 'claude-code' {
  interface PluginState {
    'meeting-copilot': { cards: Shaped<Card[]>; live: Shaped<Live> }
  }
}
