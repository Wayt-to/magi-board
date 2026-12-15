import type { Session } from '../api'
import { shortPath } from '../magi'
import { sessionState } from './Roster'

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
          OTURUMU KAPAT
        </div>
        <div className="modal-sess">
          <b>{session.title}</b>
          <span>
            {shortPath(session.cwd)} · {session.id.slice(0, 8)} · {st.jp} {st.en}
          </span>
        </div>
        <ol className="close-steps">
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
        </ol>
        {st.cls === 'active' && <div className="close-warn">Oturum şu an çalışıyor: kapanış mesajı mevcut işin arkasına sıraya girer.</div>}
        {st.cls === 'waiting' && <div className="close-warn bad">Oturum onay bekliyor: önce onay panelinden cevapla.</div>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={onCancel}>
            VAZGEÇ
          </button>
          <button
            className="btn ghost danger"
            onClick={() => onClose(false)}
            disabled={st.cls !== 'idle'}
            title={st.cls === 'idle' ? 'Devir notu yazmadan /exit' : 'Yalnızca oturum boştayken'}
          >
            NOTSUZ KAPAT
          </button>
          <button className="btn primary" onClick={() => onClose(true)} disabled={st.cls === 'waiting'} autoFocus>
            ⏻ DEVİR NOTU + KAPAT
          </button>
        </div>
      </div>
    </div>
  )
}
