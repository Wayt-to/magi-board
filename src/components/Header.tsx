import type { Session, UsageReport } from '../api'
import { sessionState } from './Roster'
import { L, setLang, useLang } from '../i18n'

type VoteState = 'ok' | 'warn' | 'no' | 'none'

const VOTE_JP: Record<VoteState, string> = { ok: '承認', warn: '警告', no: '否定', none: '—' }

/** A usage limit: under 85% fine, 85–95% a warning, from 95% a rejection. */
function limitVote(pct: number | null): VoteState {
  if (pct === null) return 'none'
  return pct < 85 ? 'ok' : pct < 95 ? 'warn' : 'no'
}

function limitWhy(what: string, pct: number | null): string {
  const now = pct === null ? '' : L(` (şu an %${Math.round(pct)})`, ` (now ${Math.round(pct)}%)`)
  return L(`${what}: %85 altı onay, %85–95 uyarı, %95 ve üstü red`, `${what}: under 85% approve, 85–95% warn, 95% and up reject`) + now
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
  const lang = useLang()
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
          <span>{L(`${waiting} OTURUM ONAY BEKLİYOR`, `${waiting} SESSION${waiting > 1 ? 'S' : ''} AWAITING APPROVAL`)}</span>
        </button>
      )}

      <div className="votes">
        <Vote name="MELCHIOR·1" state={votes[0]} why={limitWhy(L('5 saatlik limit', '5-hour limit'), h5)} />
        <Vote name="BALTHASAR·2" state={votes[1]} why={limitWhy(L('7 günlük limit', '7-day limit'), d7)} />
        <Vote name="CASPER·3" state={votes[2]} why={L('onay bekleyen ajan yok mu', 'no agent waiting for approval?')} />
        <div className={`verdict ${verdict}`}>
          <span className="jp">{VERDICT.jp}</span>
          <span>{VERDICT.en}</span>
        </div>
      </div>

      <div className="counters">
        <div>
          <label>{L('CANLI', 'LIVE')}</label>
          <b>{live.length}</b>
        </div>
        <div>
          <label>{L('ÇALIŞIYOR', 'WORKING')}</label>
          <b className="o">{busy}</b>
        </div>
        <div>
          <label>{L('BEKLİYOR', 'WAITING')}</label>
          <b className={waiting ? 'r' : ''}>{waiting}</b>
        </div>
        <div>
          <label>{L('OTURUM', 'SESSIONS')}</label>
          <b>{sessions.length}</b>
        </div>
      </div>

      <div className="lang-switch" role="group" aria-label="Language">
        {(['tr', 'en'] as const).map((l) => (
          <button key={l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>
            {l.toUpperCase()}
          </button>
        ))}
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
