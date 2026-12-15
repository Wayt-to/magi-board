import { invoke } from '@tauri-apps/api/core'

export interface Tokens {
  input: number
  output: number
  cache_read: number
  cache_write: number
}

export interface Live {
  pid: number
  status: string
  tty: string | null
  name: string | null
  kind: string | null
  started_at: number | null
  status_since: number | null
  version: string | null
}

export interface StatusInfo {
  context_pct: number | null
  context_size: number | null
  cost_usd: number | null
  model: string | null
  updated_ms: number
}

export interface Session {
  id: string
  project: string
  cwd: string | null
  title: string
  last_prompt: string | null
  git_branch: string | null
  model: string | null
  version: string | null
  started_at: number | null
  last_activity: number
  prompts: number
  turns: number
  tokens: Tokens
  context: number
  subagents: number
  subagents_running: number
  thinking: boolean
  live: Live | null
  status: StatusInfo | null
  path: string
  size: number
}

export type AgentState = 'active' | 'idle' | 'waiting' | 'complete' | 'failed' | 'stopped' | 'stale' | 'offline'

export interface Agent {
  id: string
  main: boolean
  parent: string | null
  depth: number
  agent_type: string
  description: string | null
  model: string | null
  state: AgentState
  background: boolean
  started_at: number | null
  last_activity: number
  turns: number
  tokens: Tokens
  context: number
  last_tool: string | null
  /** the last tool call's main argument: a command, a file, a pattern … */
  last_detail: string | null
  last_prompt: string | null
  path: string
  thinking: boolean
  quiet_ms: number
}

export interface Limit {
  used_pct: number
  resets_at: number | null
}

export interface ModelUse {
  model: string
  tokens: Tokens
  turns: number
}

export interface Window {
  tokens: Tokens
  turns: number
  models: ModelUse[]
}

export interface UsageReport {
  five_hour: Limit | null
  seven_day: Limit | null
  spend: Limit | null
  limits_updated_ms: number | null
  statusline_hooked: boolean
  window_5h: Window
  window_7d: Window
  today: Window
  hourly: number[]
}

export interface Launch {
  resume: string | null
  model: string | null
  fork: boolean
  cwd: string | null
  /** new conversation that starts from .ajan-ortami/DEVIR.md */
  handoff?: boolean
}

export interface CloseProgress {
  sid: string
  phase: 'sent' | 'writing' | 'exiting' | 'closed' | 'error' | 'cancelled'
  message: string
  note: string | null
  file: string | null
}

export const api = {
  sessions: () => invoke<Session[]>('list_sessions'),
  agents: (path: string) => invoke<Agent[]>('session_agents', { path }),
  usage: () => invoke<UsageReport>('usage'),
  startITerm: (launch: Launch) => invoke<void>('start_iterm', { launch }),
  closeSession: (req: { sid: string; pid: number; tty: string; cwd: string; title: string; note: boolean }) =>
    invoke<void>('close_session', { req }),
  cancelClose: (sid: string) => invoke<boolean>('cancel_close', { sid }),
  handoffNote: (cwd: string) => invoke<string | null>('handoff_note', { cwd }),
  focusTty: (tty: string) => invoke<string>('focus_tty', { tty }),
  sendTty: (tty: string, text: string) => invoke<string>('send_tty', { tty, text, enter: true }),
  sendTyped: (tty: string, text: string) => invoke<string>('send_tty', { tty, text, enter: false }),
  sendKeys: (tty: string, keys: string) => invoke<string>('send_keys', { tty, keys }),
  screenTail: (tty: string) => invoke<string[]>('screen_tail', { tty }),
}
