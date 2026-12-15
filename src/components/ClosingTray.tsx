import type { CloseProgress } from '../api'
import { L } from '../i18n'

export interface CloseJob extends CloseProgress {
  title: string
  started: number
}

interface Props {
  jobs: CloseJob[]
  now: number
  onCancel: (sid: string) => void
  onDismiss: (sid: string) => void
}

const LABEL: Record<CloseProgress['phase'], string> = {
  sent: '送信',
  writing: '記録中',
  exiting: '終了中',
  closed: '終了',
  error: '異常',
  cancelled: '中止',
}

/** Running and finished session closings, bottom right. */
export function ClosingTray({ jobs, now, onCancel, onDismiss }: Props) {
  if (!jobs.length) return null
  return (
    <div className="closing-tray">
      {jobs.map((j) => {
        const done = j.phase === 'closed' || j.phase === 'error' || j.phase === 'cancelled'
        return (
          <div key={j.sid} className={`closing p-${j.phase}`}>
            <div className="cl-head">
              <span className="cl-phase">
                {!done && <i className="spin">⬡</i>}
                {LABEL[j.phase]} · {L('KAPANIŞ', 'CLOSING')}
              </span>
              <span className="cl-time">
                {Math.round((now - j.started) / 1000)} {L('sn', 's')}
              </span>
              {done ? (
                <button onClick={() => onDismiss(j.sid)} title={L('Kapat', 'Dismiss')}>
                  ×
                </button>
              ) : (
                <button onClick={() => onCancel(j.sid)} title={L('Kapanışı iptal et, oturum açık kalsın', 'Cancel the close, keep the session open')}>
                  {L('İPTAL', 'CANCEL')}
                </button>
              )}
            </div>
            <div className="cl-title">{j.title}</div>
            <div className="cl-msg">{j.message}</div>
            {j.note && <pre className="cl-note">{j.note}</pre>}
            {j.file && done && <div className="cl-file">{j.file}</div>}
          </div>
        )
      })}
    </div>
  )
}
