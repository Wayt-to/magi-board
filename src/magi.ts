import type { AgentState, Tokens } from './api'
import { L } from './i18n'

/** Node names: the three MAGI, then the Angels, then numbered units. */
const NAMES = [
  'MELCHIOR', 'BALTHASAR', 'CASPER', 'SACHIEL', 'SHAMSHEL', 'RAMIEL', 'GAGHIEL', 'ISRAFEL',
  'SANDALPHON', 'MATARAEL', 'SAHAQUIEL', 'IREUL', 'LELIEL', 'BARDIEL', 'ZERUEL', 'ARAEL',
  'ARMISAEL', 'TABRIS', 'ADAM', 'LILITH',
]

export function magiName(index: number): string {
  return index < NAMES.length ? NAMES[index] : `UNIT-${String(index + 1).padStart(2, '0')}`
}

export const STATE: Record<AgentState, { jp: string; en: string; tone: string }> = {
  active: { jp: '稼働中', en: 'ACTIVE', tone: 'orange' },
  waiting: { jp: '要承認', en: 'WAITING', tone: 'red' },
  idle: { jp: '待機', en: 'IDLE', tone: 'amber' },
  complete: { jp: '完了', en: 'COMPLETE', tone: 'green' },
  failed: { jp: '失敗', en: 'FAILED', tone: 'red' },
  stopped: { jp: '中断', en: 'STOPPED', tone: 'grey' },
  stale: { jp: '停止', en: 'STALE', tone: 'grey' },
  offline: { jp: '休止', en: 'OFFLINE', tone: 'grey' },
}

export function fmtTokens(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'k'
  return String(n)
}

export const totalTokens = (t: Tokens) => t.input + t.output + t.cache_read + t.cache_write
/** Tokens that cost fresh compute: input, output and cache writes (cache reads are ~free). */
export const workTokens = (t: Tokens) => t.input + t.output + t.cache_write

/** Short age: "şimdi" / "now", 5dk / 5m, 3sa / 3h, 2g / 2d, 1ay / 1mo. */
export function relTime(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 45) return L('şimdi', 'now')
  if (s < 3600) return `${Math.round(s / 60)}${L('dk', 'm')}`
  if (s < 86400) return `${Math.round(s / 3600)}${L('sa', 'h')}`
  if (s < 86400 * 30) return `${Math.round(s / 86400)}${L('g', 'd')}`
  return `${Math.round(s / (86400 * 30))}${L('ay', 'mo')}`
}

/** An age as a phrase: "şimdi" / "just now", or "5dk önce" / "5m ago". */
export function ago(ms: number, now = Date.now()): string {
  const r = relTime(ms, now)
  if (now - ms < 45_000) return L('şimdi', 'just now')
  return L(`${r} önce`, `${r} ago`)
}

export function countdown(unixSec: number | null, now = Date.now()): string {
  if (!unixSec) return '—'
  let s = Math.max(0, Math.round(unixSec - now / 1000))
  const d = Math.floor(s / 86400)
  s -= d * 86400
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}${L('g', 'd')} ${h}${L('sa', 'h')}`
  if (h > 0) return `${h}${L('sa', 'h')} ${String(m).padStart(2, '0')}${L('dk', 'm')}`
  return `${m}${L('dk', 'm')}`
}

/** claude-opus-5-5 → OPUS 5.5 */
export function shortModel(m: string | null | undefined): string {
  if (!m) return '—'
  const x = m.replace(/^claude-/, '').replace(/\[.*\]$/, '')
  const parts = x.split('-')
  const family = parts[0]?.toUpperCase() ?? x
  const ver = parts.slice(1).filter((p) => /^\d+$/.test(p)).join('.')
  return ver ? `${family} ${ver}` : family
}

export function shortPath(p: string | null | undefined): string {
  if (!p) return '—'
  return p.replace(/^\/Users\/[^/]+/, '~')
}

export function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = []
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`)
  }
  return pts.join(' ')
}

export const models = (): { id: string; label: string }[] => [
  { id: '', label: L('VARSAYILAN (ayarlardaki)', 'DEFAULT (from settings)') },
  { id: 'opus', label: L('OPUS — en güçlü', 'OPUS — most capable') },
  { id: 'sonnet', label: L('SONNET — dengeli', 'SONNET — balanced') },
  { id: 'haiku', label: L('HAIKU — hızlı', 'HAIKU — fast') },
  { id: 'claude-fable-5-2', label: 'FABLE 5.2' },
  { id: 'claude-opus-5-5', label: 'claude-opus-5-5' },
  { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5' },
  { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5' },
]

export const MODEL_COLORS: Record<string, string> = {
  OPUS: '#ff8c1a',
  SONNET: '#ffd166',
  HAIKU: '#4dff88',
  FABLE: '#6edcff',
}

export function modelColor(m: string): string {
  return MODEL_COLORS[shortModel(m).split(' ')[0]] ?? '#b08860'
}
