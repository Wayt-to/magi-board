import { useEffect, useState } from 'react'
import { api, type Launch, type Session } from '../api'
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
  const [note, setNote] = useState<string | null>(null)
  const [fromNote, setFromNote] = useState(false)

  // a handoff note in the project: offer a new conversation that starts from it
  useEffect(() => {
    if (!cwd) return setNote(null)
    let live = true
    api.handoffNote(cwd).then(
      (n) => live && setNote(n),
      () => live && setNote(null),
    )
    return () => {
      live = false
    }
  }, [cwd])
  const handoff = fromNote && !!note

  const go = () =>
    onLaunch({
      resume: session && !handoff ? session.id : null,
      model: model || null,
      fork: session && !handoff ? fork : false,
      cwd: cwd || null,
      handoff,
    })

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
        {note && (
          <div className="handoff-pick">
            <label className="check">
              <input type="checkbox" checked={fromNote} onChange={(e) => setFromNote(e.target.checked)} />
              <span>Devir notundan yeni oturum: yeni bir konuşma açılır, Claude .ajan-ortami/DEVIR.md'deki son notu okuyup devam eder</span>
            </label>
            {fromNote && <pre className="cl-note">{note}</pre>}
          </div>
        )}
        {session && !handoff && (
          <label className="check">
            <input type="checkbox" checked={fork} onChange={(e) => setFork(e.target.checked)} />
            <span>Kopyasını aç (--fork-session): asıl oturum değişmeden yeni bir dal başlar</span>
          </label>
        )}
        <div className="cmd-preview">
          $ claude{session && !handoff ? ` --resume ${session.id.slice(0, 8)}…` : ''}
          {session && !handoff && fork ? ' --fork-session' : ''}
          {model ? ` --model ${model}` : ''}
          {handoff ? ' "…DEVIR.md\'deki son notu oku ve devam et"' : ''}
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
