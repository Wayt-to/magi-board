import { useState } from 'react'
import type { Launch, Session } from '../api'
import { MODELS, shortPath } from '../magi'

export interface LaunchRequest {
  session: Session | null
  cwd: string | null
}

interface Props {
  req: LaunchRequest
  onCancel: () => void
  onLaunch: (launch: Launch) => void
}

export function LaunchDialog({ req, onCancel, onLaunch }: Props) {
  const { session } = req
  const [model, setModel] = useState('')
  const [fork, setFork] = useState(false)
  const [cwd, setCwd] = useState(req.cwd ?? session?.cwd ?? '')

  const go = () =>
    onLaunch({ resume: session?.id ?? null, model: model || null, fork: session ? fork : false, cwd: cwd || null })

  return (
    <div className="modal-back" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Enter' && go()}>
        <div className="modal-head">
          <span className="jp">{session ? '再起動' : '起動'}</span>
          {session ? 'OTURUMU BAŞLAT' : 'YENİ OTURUM'}
        </div>
        {session && (
          <div className="modal-sess">
            <b>{session.title}</b>
            <span>
              {shortPath(session.cwd)} · {session.id.slice(0, 8)}
            </span>
          </div>
        )}
        <label className="field">
          <span>MODEL</span>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>KLASÖR</span>
          <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="~ (ev dizini)" disabled={!!session} />
        </label>
        {session && (
          <label className="check">
            <input type="checkbox" checked={fork} onChange={(e) => setFork(e.target.checked)} />
            <span>Kopyasını aç (--fork-session): asıl oturum değişmeden yeni bir dal başlar</span>
          </label>
        )}
        <div className="cmd-preview">
          $ claude{session ? ` --resume ${session.id.slice(0, 8)}…` : ''}
          {session && fork ? ' --fork-session' : ''}
          {model ? ` --model ${model}` : ''}
        </div>
        <div className="modal-actions">
          <button className="btn ghost" onClick={onCancel}>
            VAZGEÇ
          </button>
          <button className="btn primary" onClick={go} autoFocus>
            ▶ iTERM'DE BAŞLAT
          </button>
        </div>
      </div>
    </div>
  )
}
