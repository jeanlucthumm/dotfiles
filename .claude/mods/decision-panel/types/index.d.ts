// One part of a card the agent can rewrite on its own: a section of the
// decision (fyi, background, call, risk, recommendation or an extra one).
export type Section = { id: string; title: string; body: string }

export type Decision = {
  id: string
  title: string
  // The session that pushed it, by its display name.
  from: string
  sections: Section[]
  question: string
  version: number
  // The version JL had in front of him when he last sent a prompt: edits
  // after it are highlighted until his next one.
  seen: number
  // What the latest version touched: section ids, 'title' or 'question'.
  changed: string[]
  // The bodies those sections had before the latest version, so the panel can
  // highlight the blocks that are new.
  prev: Record<string, string>
  // The agent's one line on what the latest version changed.
  note: string
  log: { version: number; note: string; at: string }[]
  createdAt: string
  updatedAt: string
}

export type ResolvedEntry = {
  id: string
  title: string
  answer: string
  resolvedAt: string
  file: string
}

export type Panel = {
  current: Decision | null
  queue: Decision[]
  // Resolved since the queue last ran empty, for "Decision 2 of 3".
  done: number
  resolved: ResolvedEntry[]
}

declare module 'claude-code' {
  interface PluginState {
    'decision-panel': { panel: Shaped<Panel> }
  }
}
