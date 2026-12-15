import { useEffect, useMemo, useRef, useState } from 'react'
import type { Agent } from '../api'
import { STATE, hexPoints, magiName, shortModel, fmtTokens, totalTokens } from '../magi'
import { L } from '../i18n'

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

/** What it is doing now, or did last. */
export function activityOf(a: NamedAgent): { text: string; live: boolean } | null {
  if (a.state === 'waiting') return { text: `要承認 · ${L('onay bekliyor', 'awaiting approval')}`, live: true }
  if (a.state === 'active' && a.thinking) return { text: `◇ ${L('düşünüyor…', 'thinking…')}`, live: true }
  if (!a.last_tool) return a.state === 'active' ? { text: `▸ ${L('çalışıyor…', 'working…')}`, live: true } : null
  if (a.last_tool === 'SubagentHandback') return { text: `✓ ${L('rapor teslim edildi', 'report handed back')}`, live: false }
  const what = a.last_detail ? `${a.last_tool} · ${a.last_detail}` : a.last_tool
  if (a.state === 'active') {
    const quiet = !a.main && a.quiet_ms > 60_000 ? ` · ${L(`${Math.round(a.quiet_ms / 60_000)}dk sessiz`, `quiet ${Math.round(a.quiet_ms / 60_000)}m`)}` : ''
    return { text: `▸ ${what}${quiet}`, live: true }
  }
  return { text: `${L('son', 'last')}: ${what}`, live: false }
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
  /** decoration ring radius around MELCHIOR (ring layout) */
  ring?: number
  center: { x: number; y: number }
  slots?: { x: number; y: number }[]
  r?: number
  /** canvas size: at least the visible area, larger when the labels need room (then it scrolls) */
  w: number
  h: number
  boxW: Map<string, number>
  boxH: Map<string, number>
}

const GAP = 8 // node → label box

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
    const raw = new Map<string, Pos>()
    const boxW = new Map<string, number>()
    const boxHs = new Map<string, number>()
    const subs = visible.filter((a) => !a.main)
    const main = visible.find((a) => a.main)
    const empty: Layout = { pos: raw, triad: false, center: { x: size.w / 2, y: size.h / 2 }, w: size.w, h: size.h, boxW, boxH: boxHs }
    if (!main) return empty

    let triad = false
    let slots: { x: number; y: number }[] | undefined
    let r: number | undefined
    let ring: number | undefined

    if (subs.length <= 2 && subs.every((s) => s.depth <= 1)) {
      // the classic MAGI triangle: MELCHIOR on top with its box under it, BALTHASAR and CASPER below that
      triad = true
      const mainH = 150
      const subH = 220
      const M = 24
      const subW = Math.max(230, Math.min(380, (size.w - 2 * M - 48) / 2))
      const dx = subW / 2 + 24
      r = Math.max(52, Math.min(96, (size.h - 2 * M - mainH - subH - 3 * GAP - 40) / 2.92, dx / 1.6))
      raw.set(main.id, { x: 0, y: 0, r })
      boxW.set(main.id, Math.min(560, 2 * dx + subW - 40))
      boxHs.set(main.id, mainH)
      const sy = r + GAP + mainH + 22 + r * 0.92
      slots = [
        { x: -dx, y: sy },
        { x: dx, y: sy },
      ]
      subs.forEach((s, i) => {
        raw.set(s.id, { ...slots![i], r: r! * 0.92 })
        boxW.set(s.id, subW)
        boxHs.set(s.id, subH)
      })
    } else {
      // a ring around MELCHIOR, wide enough that neighbouring label boxes never overlap
      const boxH = 170
      const level1 = subs.filter((s) => s.parent === 'main' || !s.parent || !visible.some((v) => v.id === s.parent))
      const deeper = subs.filter((s) => !level1.includes(s))
      const n = level1.length
      const sub = n <= 8 ? 52 : n <= 14 ? 44 : 38
      const W = 250
      const mainR = 72
      raw.set(main.id, { x: 0, y: 0, r: mainR })
      boxW.set(main.id, 340)
      boxHs.set(main.id, boxH)
      const need = Math.max(W, boxH + 2 * sub) + 28 // centre-to-centre distance of ring neighbours
      ring = Math.max(n >= 3 ? need / (2 * Math.sin(Math.PI / n)) : 0, mainR + GAP + boxH + sub + 30, 230)
      level1.forEach((s, i) => {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, n)
        raw.set(s.id, { x: Math.cos(a) * ring!, y: Math.sin(a) * ring!, r: sub })
        boxW.set(s.id, W)
        boxHs.set(s.id, boxH)
      })
      // nested agents fan out beyond their parent, one label box apart
      const byParent = new Map<string, NamedAgent[]>()
      deeper.forEach((d) => byParent.set(d.parent!, [...(byParent.get(d.parent!) ?? []), d]))
      for (const [pid, kids] of byParent) {
        const p = raw.get(pid)
        if (!p) continue
        const base = Math.atan2(p.y, p.x)
        const rad = p.r + GAP + boxH + sub + 40
        const spread = (W + 24) / rad
        kids.forEach((k, i) => {
          const a = base + (i - (kids.length - 1) / 2) * spread
          raw.set(k.id, { x: p.x + Math.cos(a) * rad, y: p.y + Math.sin(a) * rad, r: sub * 0.85 })
          boxW.set(k.id, W)
          boxHs.set(k.id, boxH)
        })
      }
    }

    // bounding box of nodes + label boxes → canvas size and offset (centred when it fits)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const [id, p] of raw) {
      const half = Math.max(p.r, (boxW.get(id) ?? 0) / 2)
      minX = Math.min(minX, p.x - half)
      maxX = Math.max(maxX, p.x + half)
      minY = Math.min(minY, p.y - p.r - 14)
      maxY = Math.max(maxY, p.y + p.r + GAP + (boxHs.get(id) ?? 0))
    }
    for (const sl of slots ?? []) {
      minX = Math.min(minX, sl.x - (r ?? 0))
      maxX = Math.max(maxX, sl.x + (r ?? 0))
    }
    const M = 24
    const w = Math.max(size.w, maxX - minX + 2 * M)
    const h = Math.max(size.h, maxY - minY + 2 * M)
    const ox = (w - (maxX - minX)) / 2 - minX
    const oy = (h - (maxY - minY)) / 2 - minY
    const pos = new Map<string, Pos>()
    for (const [id, p] of raw) pos.set(id, { x: p.x + ox, y: p.y + oy, r: p.r })
    return {
      pos,
      triad,
      ring,
      r,
      center: { x: ox, y: oy },
      slots: slots?.map((sl) => ({ x: sl.x + ox, y: sl.y + oy })),
      w,
      h,
      boxW,
      boxH: boxHs,
    }
  }, [visible, size])

  // zoom: 1 = readable text; "fit" shows the whole canvas
  const [zoom, setZoom] = useState(1)
  const fitZoom = Math.min(1, size.w / layout.w, size.h / layout.h)
  const z = Math.max(0.25, Math.min(2, zoom))
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        // pinch / ⌘-wheel zooms
        setZoom((v) => Math.max(0.25, Math.min(2, v * Math.exp(-e.deltaY * 0.01))))
        return
      }
      // scroll by hand: WebKit can route trackpad scrolling to the wrong layer over SVG + overlays
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1
      const dx = e.deltaX * k
      const dy = e.deltaY * k
      const inner = (e.target as Element | null)?.closest?.('.n-box') as HTMLElement | null
      if (inner && dy !== 0) {
        const room = dy > 0 ? inner.scrollHeight - inner.clientHeight - inner.scrollTop : inner.scrollTop
        if (room > 0.5) {
          const step = dy > 0 ? Math.min(dy, room) : Math.max(dy, -room)
          inner.scrollTop += step
          el.scrollLeft += dx
          el.scrollTop += dy - step // what the box could not take goes to the map
          return
        }
      }
      el.scrollLeft += dx
      el.scrollTop += dy
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // a canvas larger than the view: start scrolled to MELCHIOR
  const mainKey = agents.find((a) => a.main)?.path
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.scrollLeft = (layout.w * z - el.clientWidth) / 2
    el.scrollTop = Math.max(0, layout.center.y * z - el.clientHeight / 2)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainKey, layout.w > size.w + 1, layout.h > size.h + 1])

  const main = visible.find((a) => a.main)
  const idSet = new Set(visible.map((a) => a.id))

  return (
    <div className="graph-wrap">
    <div className="graph" ref={box}>
      <div className="graph-canvas" style={{ width: layout.w * z, height: layout.h * z }}>
      <div className="graph-inner" style={{ width: layout.w, height: layout.h, transform: `scale(${z})` }}>
      <svg width={layout.w} height={layout.h} className="graph-svg">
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

        {/* decoration ring */}
        {main && layout.ring && <circle cx={layout.center.x} cy={layout.center.y} r={layout.ring} className="ring" />}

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
                {`${a.name}·${a.index} — ${a.main ? L('ana oturum', 'main session') : a.agent_type}\n${a.description ?? ''}\n${st.en} · ${shortModel(a.model)} · ${fmtTokens(totalTokens(a.tokens))} token`}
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
            </g>
          )
        })}
      </svg>
      {/* label boxes: plain HTML over the SVG (WebKit scrolls and hit-tests foreignObject badly) */}
      {visible.map((a) => {
        const p = layout.pos.get(a.id)
        if (!p) return null
        const w = layout.boxW.get(a.id) ?? 240
        const act = activityOf(a)
        const prompt = a.last_prompt
        const title = a.main ? null : a.description
        return (
          <div
            key={`box-${a.id}`}
            className={`n-box s-${a.state}`}
            style={{ left: p.x - w / 2, top: p.y + p.r + GAP, width: w, maxHeight: layout.boxH.get(a.id) ?? 170 }}
          >
            {act && <div className={`nb-act ${act.live ? 'live' : ''}`}>{act.text}</div>}
            {title && <div className="nb-title">{title}</div>}
            {prompt ? (
              <div className="nb-prompt">
                {a.main && <span className="nb-tag">{L('SON İSTEK', 'LAST PROMPT')}</span>}
                {prompt}
              </div>
            ) : (
              !title && <div className="nb-prompt dim">{a.description ?? '—'}</div>
            )}
          </div>
        )
      })}
      </div>
      </div>
    </div>
      <div className="zoom-bar" onDoubleClick={(e) => e.stopPropagation()}>
        <button onClick={() => setZoom((v) => Math.max(0.25, v / 1.2))} title={L('Uzaklaş (⌘ + tekerlek / sıkıştır)', 'Zoom out (⌘ + wheel / pinch)')}>
          −
        </button>
        <span>{Math.round(z * 100)}%</span>
        <button onClick={() => setZoom((v) => Math.min(2, v * 1.2))} title={L('Yakınlaş', 'Zoom in')}>
          +
        </button>
        <button onClick={() => setZoom(fitZoom)} title={L('Tamamını ekrana sığdır', 'Fit everything on screen')} disabled={fitZoom >= 0.999}>
          {L('SIĞDIR', 'FIT')}
        </button>
        <button onClick={() => setZoom(1)} title={L('Okunur boyut', 'Readable size')}>
          100%
        </button>
      </div>
      {hiddenCount > 0 && <div className="graph-note">{L(`${hiddenCount} tamamlanmış ajan gizli`, `${hiddenCount} finished agent${hiddenCount > 1 ? 's' : ''} hidden`)}</div>}
    </div>
  )
}
