import type { Session } from '../api'
import { shortPath } from '../magi'
import { sessionState } from './Roster'
import { L, getLang } from '../i18n'

interface Props {
  session: Session
  onCancel: () => void
  onClose: (note: boolean) => void
}

/** Confirms closing a live session: handoff note + /exit, or /exit alone. */
export function CloseDialog({ session, onCancel, onClose }: Props) {
  const st = sessionState(session)
  const file = `${shortPath(session.cwd)}/.ajan-ortami/DEVIR.md`
  return (
    <div className="modal-back" onClick={onCancel}>
      <div className="modal close-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="jp">終了手順</span>
          {L('OTURUMU KAPAT', 'CLOSE SESSION')}
        </div>
        <div className="modal-sess">
          <b>{session.title}</b>
          <span>
            {shortPath(session.cwd)} · {session.id.slice(0, 8)} · {st.jp} {st.en}
          </span>
        </div>
        <ol className="close-steps">
          {getLang() === 'en' ? (
            <>
              <li>
                The session gets a <code>[KAPANIŞ]</code> (close) message: Claude starts no new work and wraps up running
                subagents.
              </li>
              <li>
                It appends a handoff note to <code>{file}</code> (Done · Changed files · Open items · Next) and ends it with{' '}
                <code>DEVIR-TAMAM</code>.
              </li>
              <li>
                When its reply ends, <code>/exit</code> is sent and the app checks that the process has exited.
              </li>
            </>
          ) : (
            <>
              <li>
                Oturuma <code>[KAPANIŞ]</code> mesajı gider: Claude yeni iş başlatmaz, çalışan alt ajanları toparlar.
              </li>
              <li>
                Devir notunu <code>{file}</code> sonuna yazar (Yapılanlar · Değişen dosyalar · Yarım kalanlar · Sıradaki) ve{' '}
                <code>DEVIR-TAMAM</code> ile bitirir.
              </li>
              <li>
                Yanıtı bitince <code>/exit</code> gönderilir ve sürecin kapandığı doğrulanır.
              </li>
            </>
          )}
        </ol>
        {st.cls === 'active' && <div className="close-warn">
            {L(
              'Oturum şu an çalışıyor: kapanış mesajı mevcut işin arkasına sıraya girer.',
              'The session is working: the close message queues behind the current job.',
            )}
          </div>}
        {st.cls === 'waiting' && <div className="close-warn bad">
            {L('Oturum onay bekliyor: önce onay panelinden cevapla.', 'The session is waiting for approval: answer it in the approval panel first.')}
          </div>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={onCancel}>
            {L('VAZGEÇ', 'CANCEL')}
          </button>
          <button
            className="btn ghost danger"
            onClick={() => onClose(false)}
            disabled={st.cls !== 'idle'}
            title={st.cls === 'idle' ? L('Devir notu yazmadan /exit', '/exit without a handoff note') : L('Yalnızca oturum boştayken', 'Only while the session is idle')}
          >
            {L('NOTSUZ KAPAT', 'CLOSE WITHOUT NOTE')}
          </button>
          <button className="btn primary" onClick={() => onClose(true)} disabled={st.cls === 'waiting'} autoFocus>
            ⏻ {L('DEVİR NOTU + KAPAT', 'HANDOFF NOTE + CLOSE')}
          </button>
        </div>
      </div>
    </div>
  )
}
