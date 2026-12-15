import { useEffect, useState } from 'react'
import { api, type Session } from '../api'
import { parseDialog, type Dialog } from '../screen'
import { relTime, shortPath } from '../magi'
import { L } from '../i18n'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * EMERGENCY: a live session is waiting for the person. Mirrors the question / permission dialog
 * from its iTerm2 screen and answers it by pressing the same keys there.
 */
export function ApprovalPanel({
  session,
  now,
  onClose,
  onFocus,
  onError,
}: {
  session: Session
  now: number
  onClose: () => void
  onFocus: () => void
  onError: (m: string) => void
}) {
  const tty = session.live?.tty ?? null
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [read, setRead] = useState<'wait' | 'ok' | 'none' | 'err'>('wait')
  const [free, setFree] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!tty) {
      setRead('err')
      return
    }
    let alive = true
    const pull = () =>
      api
        .screenTail(tty)
        .then((lines) => {
          if (!alive) return
          const d = parseDialog(lines)
          setDialog(d)
          setRead(d ? 'ok' : 'none')
        })
        .catch(() => alive && setRead('err'))
    void pull()
    const t = setInterval(pull, 900)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [tty])

  const press = async (steps: (() => Promise<unknown>)[]) => {
    if (!tty || busy) return
    setBusy(true)
    try {
      for (const s of steps) {
        await s()
        await wait(180)
      }
    } catch (e) {
      onError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const choose = (key: string) => press([() => api.sendKeys(tty!, key), () => api.sendKeys(tty!, 'enter')])
  const answer = (key: string) => {
    const text = (free[key] ?? '').trim()
    if (!text) return choose(key)
    return press([
      () => api.sendKeys(tty!, key),
      () => api.sendTyped(tty!, text),
      () => api.sendKeys(tty!, 'enter'),
    ])
  }

  return (
    <div className="approval">
      <div className="ap-head">
        <span className="ap-lamp" />
        <span className="jp">要承認</span>
        <span className="ap-title">{L('ONAY BEKLENİYOR', 'AWAITING APPROVAL')}</span>
        <span className="ap-since">{session.live?.status_since ? relTime(session.live.status_since, now) : ''}</span>
        <button className="ap-x" onClick={onClose} title={L('Paneli kapat (oturum beklemeye devam eder)', 'Close the panel (the session keeps waiting)')}>
          ×
        </button>
      </div>
      <div className="ap-sess">
        <b>{session.title}</b>
        <span>{shortPath(session.cwd)}</span>
      </div>

      {read === 'wait' && <div className="ap-note">{L('Ekran okunuyor…', 'Reading the screen…')}</div>}
      {read === 'err' && (
        <div className="ap-note">
          {L(
            'Bu oturumun ekranı okunamıyor (iTerm2 dışında bir terminalde çalışıyor olabilir). Soruyu görmek ve cevaplamak için kendi terminaline geç.',
            "This session's screen can't be read (it may run in a terminal other than iTerm2). Switch to its terminal to see and answer the question.",
          )}
        </div>
      )}
      {read === 'none' && (
        <div className="ap-note">
          {L(
            'Ekranda seçenekli bir soru bulunamadı. Oturum yanıtını bekliyor olabilir; kendi terminaline geçip bakabilirsin.',
            'No question with options on the screen. The session may be waiting for your reply; switch to its terminal to look.',
          )}
        </div>
      )}

      {dialog && (
        <>
          {dialog.title && <div className="ap-kind">{dialog.title}</div>}
          {dialog.question && <div className="ap-question">{dialog.question}</div>}
          <div className="ap-options">
            {dialog.options.map((o) =>
              o.freeText ? (
                <div key={o.key} className="ap-opt free">
                  <div className="ap-opt-top">
                    <span className="ap-key">{o.key}</span>
                    <span className="ap-label">{o.label}</span>
                  </div>
                  <div className="ap-free">
                    <input
                      value={free[o.key] ?? ''}
                      placeholder={L('Cevabını yaz, Enter ile gönder', 'Type your answer, Enter to send')}
                      onChange={(e) => setFree({ ...free, [o.key]: e.target.value })}
                      onKeyDown={(e) => e.key === 'Enter' && void answer(o.key)}
                    />
                    <button className="btn primary small" disabled={busy} onClick={() => void answer(o.key)}>
                      {L('GÖNDER', 'SEND')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  key={o.key}
                  className={`ap-opt ${o.selected ? 'cur' : ''}`}
                  disabled={busy}
                  onClick={() => void choose(o.key)}
                >
                  <div className="ap-opt-top">
                    <span className="ap-key">{o.key}</span>
                    <span className="ap-label">{o.label}</span>
                  </div>
                  {o.description && <div className="ap-desc">{o.description}</div>}
                </button>
              ),
            )}
          </div>
        </>
      )}

      <div className="ap-foot">
        <button className="btn ghost small" onClick={onFocus} disabled={!tty}>
          ◎ {L('TERMİNALE GİT', 'GO TO TERMINAL')}
        </button>
        <button className="btn ghost small" disabled={!tty || busy} onClick={() => void press([() => api.sendKeys(tty!, 'esc')])}>
          ESC · {L('İPTAL', 'CANCEL')}
        </button>
        <span className="ap-hint">{L("Seçimler iTerm'deki oturuma tuş olarak gönderilir.", 'Choices are sent to the iTerm session as key presses.')}</span>
      </div>
    </div>
  )
}
