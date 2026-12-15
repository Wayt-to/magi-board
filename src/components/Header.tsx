import type { Session, UsageReport } from '../api'
import { sessionState } from './Roster'

type VoteState = 'ok' | 'warn' | 'no' | 'none'

const VOTE_JP: Record<VoteState, string> = { ok: '承認', warn: '警告', no: '否定', none: '—' }

/** A usage limit: under 85% fine, 85–95% a warning, from 95% a rejection. */
function limitVote(pct: number | null): VoteState {
  if (pct === null) return 'none'
  return pct < 85 ? 'ok' : pct < 95 ? 'warn' : 'no'
}

function Vote({ name, state, why }: { name: string; state: VoteState; why: string }) {
  return (
    <div className={`vote v-${state}`} title={why}>
      <span className="vote-name">{name}</span>
      <span className="vote-jp">{VOTE_JP[state]}</span>
    </div>
  )
}

export function Header({
  sessions,
  usage,
  now,
  onAlert,
}: {
  sessions: Session[]
  usage: UsageReport | null
  now: number
  onAlert: () => void
}) {
  const live = sessions.filter((s) => s.live)
  const waiting = live.filter((s) => sessionState(s).cls === 'waiting').length
  const busy = live.filter((s) => sessionState(s).cls === 'active').length
  const h5 = usage?.five_hour?.used_pct ?? null
  const d7 = usage?.seven_day?.used_pct ?? null
  const votes: VoteState[] = [limitVote(h5), limitVote(d7), waiting === 0 ? 'ok' : 'no']
  const verdict = votes.includes('no') ? 'no' : votes.includes('warn') ? 'warn' : 'ok'
  const VERDICT = {
    ok: { jp: '可決', en: 'APPROVED' },
    warn: { jp: '警告', en: 'WARNING' },
    no: { jp: '否決', en: 'REJECTED' },
  }[verdict]
  const d = new Date(now)
  const pad = (n: number) => String(n).padStart(2, '0')

  return (
    <header className={`top ${waiting ? 'alert' : ''}`} data-tauri-drag-region>
      <div className="brand">
        <svg viewBox="0 0 64 64" className="brand-hex">
          <polygon points="32,3 57,17.5 57,46.5 32,61 7,46.5 7,17.5" />
          <polygon points="32,12 49,22 49,42 32,52 15,42 15,22" className="in" />
        </svg>
        <div>
          <div className="brand-title">MAGI SYSTEM</div>
          <div className="brand-sub">
            <span className="jp">指揮盤</span> CLAUDE CODE COMMAND BOARD
          </div>
        </div>
      </div>

      {waiting > 0 && (
        <button className="alert-btn" onClick={onAlert}>
          <span className="jp">要承認</span>
          <span>{waiting} OTURUM ONAY BEKLİYOR</span>
        </button>
      )}

      <div className="votes">
        <Vote name="MELCHIOR·1" state={votes[0]} why={`5 saatlik limit: %85 altı onay, %85–95 uyarı, %95 ve üstü red${h5 !== null ? ` (şu an %${Math.round(h5)})` : ''}`} />
        <Vote name="BALTHASAR·2" state={votes[1]} why={`7 günlük limit: %85 altı onay, %85–95 uyarı, %95 ve üstü red${d7 !== null ? ` (şu an %${Math.round(d7)})` : ''}`} />
        <Vote name="CASPER·3" state={votes[2]} why="onay bekleyen ajan yok mu" />
        <div className={`verdict ${verdict}`}>
          <span className="jp">{VERDICT.jp}</span>
          <span>{VERDICT.en}</span>
        </div>
      </div>

      <div className="counters">
        <div>
          <label>CANLI</label>
          <b>{live.length}</b>
        </div>
        <div>
          <label>ÇALIŞIYOR</label>
          <b className="o">{busy}</b>
        </div>
        <div>
          <label>BEKLİYOR</label>
          <b className={waiting ? 'r' : ''}>{waiting}</b>
        </div>
        <div>
          <label>OTURUM</label>
          <b>{sessions.length}</b>
        </div>
      </div>

      <div className="clock">
        <div className="clock-time">
          {pad(d.getHours())}:{pad(d.getMinutes())}
          <small>:{pad(d.getSeconds())}</small>
        </div>
        <div className="clock-date">
          {d.getFullYear()}.{pad(d.getMonth() + 1)}.{pad(d.getDate())}
        </div>
      </div>
    </header>
  )
}
