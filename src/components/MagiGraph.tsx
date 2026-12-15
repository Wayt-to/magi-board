import { useEffect, useMemo, useRef, useState } from 'react'
import type { Agent } from '../api'
import { STATE, hexPoints, magiName, shortModel, fmtTokens, totalTokens } from '../magi'

export interface NamedAgent extends Agent {
  name: string
  index: number
}

/** Stable names: MELCHIOR for the session itself, the rest in launch order. */
export function nameAgents(agents: Agent[]): NamedAgent[] {
  const main = agents.filter((a) => a.main)
  const subs = agents.filter((a) => !a.main).sort((a, b) => (a.started_at ?? 0) - (b.started_at ?? 0))
  return [...main, ...subs].map((a, i) => ({ ...a, name: magiName(i), index: i + 1 }))
}

function clipType(t: string, n: number): string {
  const u = t.toUpperCase().replace('GENERAL-PURPOSE', 'GENERAL')
  return u.length > n ? u.slice(0, Math.max(3, n - 1)) + '…' : u
}

interface Pos {
  x: number
  y: number
  r: number
}

interface Layout {
  pos: Map<string, Pos>
  triad: boolean
  rings: number[]
  slots?: { x: number; y: number }[]
  r?: number
  xStretch?: number
}

interface Props {
  agents: NamedAgent[]
  selected: string | null
  showComplete: boolean
  onSelect: (a: NamedAgent) => void
  onOpen: (a: NamedAgent) => void
}

export function MagiGraph({ agents, selected, showComplete, onSelect, onOpen }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 500 })
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  const visible = useMemo(
    () => agents.filter((a) => a.main || showComplete || !['complete', 'stopped'].includes(a.state)),
    [agents, showComplete],
  )
  const hiddenCount = agents.length - visible.length

  const layout = useMemo<Layout>(() => {
    const { w, h } = size
    const pos = new Map<string, Pos>()
    const cx = w / 2
    const cy = h / 2
    const subs = visible.filter((a) => !a.main)
    const main = visible.find((a) => a.main)
    if (!main) return { pos, triad: false, rings: [] }

    // the classic MAGI triangle while there are at most two subagents
    if (subs.length <= 2 && subs.every((s) => s.depth <= 1)) {
      const r = Math.min(w / 6.4, h / 4.4, 100)
      const dx = Math.min(w / 2 - r - 8, r * 2.5)
      const top = cy - r * 1.05
      const bottom = cy + r * 1.05
      pos.set(main.id, { x: cx, y: top, r })
      const slots = [
        { x: cx - dx, y: bottom },
        { x: cx + dx, y: bottom },
      ]
      subs.forEach((s, i) => pos.set(s.id, { ...slots[i], r: r * 0.92 }))
      return { pos, triad: true, rings: [], slots, r }
    }

    const level1 = subs.filter((s) => s.parent === 'main' || !s.parent || !visible.some((v) => v.id === s.parent))
    const deeper = subs.filter((s) => !level1.includes(s))
    const n = level1.length
    const minDim = Math.min(w, h)
    const sub = n <= 8 ? 52 : n <= 14 ? 42 : n <= 24 ? 34 : 28
    const mainR = Math.min(76, minDim * 0.13)
    pos.set(main.id, { x: cx, y: cy, r: mainR })
    const twoRings = n > 14
    const rInner = Math.min(minDim * (twoRings ? 0.27 : 0.34), twoRings ? 210 : 300)
    const rOuter = Math.min(minDim * 0.43, 360)
    const rings = twoRings ? [rInner, rOuter] : [rInner]
    const xStretch = Math.min(1.6, w / h)
    level1.forEach((s, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n
      const rad = twoRings && i % 2 ? rOuter : rInner
      pos.set(s.id, { x: cx + Math.cos(a) * rad * xStretch, y: cy + Math.sin(a) * rad, r: sub })
    })
    // deeper agents fan out beyond their parent
    const byParent = new Map<string, NamedAgent[]>()
    deeper.forEach((d) => byParent.set(d.parent!, [...(byParent.get(d.parent!) ?? []), d]))
    for (const [pid, kids] of byParent) {
      const p = pos.get(pid)
      if (!p) continue
      const base = Math.atan2(p.y - cy, (p.x - cx) / xStretch)
      kids.forEach((k, i) => {
        const spread = 0.45
        const a = base + (i - (kids.length - 1) / 2) * spread
        const rad = p.r + 95
        pos.set(k.id, { x: p.x + Math.cos(a) * rad, y: p.y + Math.sin(a) * rad, r: sub * 0.8 })
      })
    }
    return { pos, triad: false, rings, xStretch }
  }, [visible, size])

  const main = visible.find((a) => a.main)
  const idSet = new Set(visible.map((a) => a.id))

  return (
    <div className="graph" ref={box}>
      <svg width={size.w} height={size.h} className="graph-svg">
        <defs>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#ff8c1a" strokeWidth="1" opacity="0.18" />
          </pattern>
        </defs>

        {/* decoration rings */}
        {main &&
          layout.rings.map((r, i) => (
            <ellipse
              key={i}
              cx={size.w / 2}
              cy={size.h / 2}
              rx={r * (layout.xStretch ?? 1)}
              ry={r}
              className="ring"
            />
          ))}

        {/* triad: the MAGI triangle, with vacant slots */}
        {layout.triad && main && (
          <>
            {(() => {
              const m = layout.pos.get(main.id)!
              const pts = [m, ...(layout.slots ?? [])]
              return (
                <polygon
                  className="triad-line"
                  points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
                />
              )
            })()}
            {(layout.slots ?? []).slice(visible.length - 1).map((s, i) => (
              <g key={`ghost-${i}`} className="ghost">
                <polygon points={hexPoints(s.x, s.y, (layout.r ?? 80) * 0.92)} />
                <text x={s.x} y={s.y - 6} className="ghost-name">
                  {magiName(visible.length + i)}
                </text>
                <text x={s.x} y={s.y + 16} className="ghost-sub">
                  空席 · NO SUBAGENT
                </text>
              </g>
            ))}
          </>
        )}

        {/* edges */}
        {visible
          .filter((a) => !a.main)
          .map((a) => {
            const pid = a.parent && idSet.has(a.parent) ? a.parent : main?.id
            const p = pid ? layout.pos.get(pid) : undefined
            const c = layout.pos.get(a.id)
            if (!p || !c) return null
            return (
              <line
                key={`e-${a.id}`}
                x1={p.x}
                y1={p.y}
                x2={c.x}
                y2={c.y}
                className={`edge s-${a.state}`}
              />
            )
          })}

        {/* nodes */}
        {visible.map((a) => {
          const p = layout.pos.get(a.id)
          if (!p) return null
          const st = STATE[a.state]
          const big = p.r >= 60
          const mid = p.r >= 40
          return (
            <g
              key={a.id}
              className={`node s-${a.state} ${a.main ? 'main' : ''} ${selected === a.id ? 'sel' : ''}`}
              onClick={() => onSelect(a)}
              onDoubleClick={() => onOpen(a)}
            >
              <title>
                {`${a.name}·${a.index} — ${a.main ? 'ana oturum' : a.agent_type}\n${a.description ?? ''}\n${st.en} · ${shortModel(a.model)} · ${fmtTokens(totalTokens(a.tokens))} token`}
              </title>
              {selected === a.id && <polygon className="sel-ring" points={hexPoints(p.x, p.y, p.r + 12)} />}
              <polygon className="hex-fill" points={hexPoints(p.x, p.y, p.r)} />
              <polygon className="hex-hatch" points={hexPoints(p.x, p.y, p.r)} fill="url(#hatch)" />
              <polygon className="hex-inner" points={hexPoints(p.x, p.y, p.r - 6)} />
              <text x={p.x} y={p.y - p.r * (big ? 0.18 : 0.1)} className="n-name" style={{ fontSize: p.r * (big ? 0.27 : 0.3) }}>
                {a.name}
              </text>
              <text x={p.x} y={p.y + p.r * (big ? 0.14 : 0.24)} className="n-idx" style={{ fontSize: p.r * (big ? 0.2 : 0.17) }}>
                {a.main ? `MAIN · ${a.index}` : mid ? clipType(a.agent_type, Math.floor(p.r / 5.2)) + ` · ${a.index}` : `·${a.index}`}
              </text>
              {mid && (
                <text x={p.x} y={p.y + p.r * (big ? 0.45 : 0.55)} className="n-state" style={{ fontSize: p.r * (big ? 0.15 : 0.22) }}>
                  {st.jp} {big ? st.en : ''}
                </text>
              )}
              {big && (
                <text x={p.x} y={p.y + p.r * 0.7} className="n-model" style={{ fontSize: p.r * 0.15 }}>
                  {shortModel(a.model)}
                </text>
              )}
              {!a.main && a.state === 'active' && a.quiet_ms > 60_000 && (
                <text x={p.x} y={p.y + p.r + 14} className="n-quiet">
                  uzun iş · {Math.round(a.quiet_ms / 60_000)}dk sessiz
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {hiddenCount > 0 && <div className="graph-note">{hiddenCount} tamamlanmış ajan gizli</div>}
    </div>
  )
}
