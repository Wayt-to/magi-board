import { useMemo, useState } from 'react'
import type { Session } from '../api'
import { fmtTokens, relTime, shortModel, shortPath, totalTokens } from '../magi'
import { L } from '../i18n'

interface Props {
  sessions: Session[]
  selected: string | null
  now: number
  onSelect: (s: Session) => void
  onStart: (s: Session) => void
  onITerm: (s: Session) => void
  onFocus: (s: Session) => void
  onClose: (s: Session) => void
  closing: Set<string>
  onNew: () => void
}

export function sessionState(s: Session): { cls: string; jp: string; en: string } {
  if (!s.live) return { cls: 'offline', jp: '休止', en: 'OFFLINE' }
  const st = s.live.status.toLowerCase()
  if (/wait|permission|input|block|ask/.test(st)) return { cls: 'waiting', jp: '要承認', en: 'WAITING' }
  if (st === 'busy' || st === 'shell' || /run|work|stream/.test(st)) return { cls: 'active', jp: '稼働中', en: 'ACTIVE' }
  return { cls: 'idle', jp: '待機', en: 'IDLE' }
}

export function Roster({ sessions, selected, now, onSelect, onStart, onITerm, onFocus, onClose, closing, onNew }: Props) {
  const [filter, setFilter] = useState<'live' | 'all'>('all')
  const [q, setQ] = useState('')
  const live = sessions.filter((s) => s.live)
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return sessions
      .filter((s) => filter === 'all' || s.live)
      .filter(
        (s) =>
          !needle ||
          s.title.toLowerCase().includes(needle) ||
          (s.cwd ?? '').toLowerCase().includes(needle) ||
          s.id.startsWith(needle),
      )
  }, [sessions, filter, q])

  return (
    <section className="panel roster">
      <header className="panel-head">
        <span className="jp">搭乗者名簿</span>
        <span className="ph-title">SESSION ROSTER</span>
        <button className="btn small" onClick={onNew} title={L('Yeni Claude oturumu başlat', 'Start a new Claude session')}>
          + {L('YENİ', 'NEW')}
        </button>
      </header>
      <div className="roster-tools">
        <div className="seg">
          <button className={filter === 'live' ? 'on' : ''} onClick={() => setFilter('live')}>
            {L('CANLI', 'LIVE')} <b>{live.length}</b>
          </button>
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
            {L('TÜMÜ', 'ALL')} <b>{sessions.length}</b>
          </button>
        </div>
        <input className="search" placeholder={L('ara: başlık, klasör…', 'search: title, folder…')} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="roster-list">
        {shown.length === 0 && <div className="empty">{L('kayıt yok', 'nothing here')}</div>}
        {shown.map((s) => {
          const st = sessionState(s)
          const isSel = s.id === selected
          const ctx = s.status?.context_pct ?? null
          return (
            <div
              key={s.id}
              className={`sess s-${st.cls} ${isSel ? 'sel' : ''}`}
              onClick={() => onSelect(s)}
              onDoubleClick={() => (s.live ? onFocus(s) : onITerm(s))}
              title={L("Çift tıkla: iTerm'de aç", 'Double-click: open in iTerm')}
            >
              <div className="sess-lamp" />
              <div className="sess-main">
                <div className="sess-top">
                  <span className="sess-state">
                    {st.jp} <i>{st.en}</i>
                  </span>
                  <span className="sess-time">{relTime(s.last_activity, now)}</span>
                </div>
                <div className="sess-title">{s.title}</div>
                <div className="sess-meta">
                  <span>{shortPath(s.cwd)}</span>
                  <span>{shortModel(s.model)}</span>
                  <span>{fmtTokens(totalTokens(s.tokens))}</span>
                  {s.subagents > 0 && (
                    <span className={s.subagents_running ? 'hot' : ''}>
                      ⬡{s.subagents_running ? `${s.subagents_running}/` : ''}
                      {s.subagents}
                    </span>
                  )}
                </div>
                {ctx !== null && s.live && (
                  <div className="sess-ctx">
                    <div className="bar">
                      <div style={{ width: `${Math.min(100, ctx)}%` }} className={ctx > 80 ? 'hot' : ''} />
                    </div>
                    <span>CTX {Math.round(ctx)}%</span>
                  </div>
                )}
                {isSel && (
                  <div className="sess-actions" onClick={(e) => e.stopPropagation()}>
                    {s.live ? (
                      <>
                        <button className="btn" onClick={() => onFocus(s)} disabled={!s.live.tty}>
                          ◎ {L("iTERM'E GİT", 'GO TO iTERM')}
                        </button>
                        <button
                          className="btn ghost danger"
                          onClick={() => onClose(s)}
                          disabled={!s.live.tty || closing.has(s.id)}
                          title={L('Devir notu yazdır ve oturumu kapat', 'Have Claude write a handoff note, then close the session')}
                        >
                          {closing.has(s.id) ? L('KAPANIYOR…', 'CLOSING…') : `⏻ ${L('KAPAT', 'CLOSE')}`}
                        </button>
                      </>
                    ) : (
                      <>
                        <button className="btn primary" onClick={() => onITerm(s)} title={L("claude --resume, iTerm2'de", 'claude --resume, in iTerm2')}>
                          ▶ {L("iTERM'DE DEVAM ET", 'RESUME IN iTERM')}
                        </button>
                        <button className="btn ghost" onClick={() => onStart(s)} title={L('Model / kopya seçerek başlat', 'Start with a model / as a copy')}>
                          {L('AYARLI…', 'OPTIONS…')}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
