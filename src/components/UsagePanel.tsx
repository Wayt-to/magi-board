import { useState } from 'react'
import type { Limit, Session, UsageReport } from '../api'
import { countdown, fmtTokens, modelColor, relTime, shortModel, totalTokens, workTokens } from '../magi'

function LimitGauge({ label, jp, limit, now }: { label: string; jp: string; limit: Limit | null; now: number }) {
  const pct = limit?.used_pct ?? null
  const segs = 20
  const lit = pct === null ? 0 : Math.round((Math.min(100, pct) / 100) * segs)
  const tone = pct === null ? 'none' : pct >= 90 ? 'red' : pct >= 70 ? 'amber' : 'ok'
  return (
    <div className={`gauge t-${tone}`}>
      <div className="gauge-head">
        <span className="jp">{jp}</span>
        <span className="gauge-label">{label}</span>
        <span className="gauge-pct">{pct === null ? '--' : Math.round(pct)}<small>%</small></span>
      </div>
      <div className="segs">
        {Array.from({ length: segs }, (_, i) => (
          <div key={i} className={i < lit ? 'on' : ''} />
        ))}
      </div>
      <div className="gauge-foot">
        <span>SIFIRLANMA</span>
        <b>{limit ? countdown(limit.resets_at, now) : '—'}</b>
      </div>
    </div>
  )
}

type Win = '5h' | 'today' | '7d'

export function UsagePanel({ usage, session, now }: { usage: UsageReport | null; session: Session | null; now: number }) {
  const [win, setWin] = useState<Win>('5h')
  const w = usage ? (win === '5h' ? usage.window_5h : win === 'today' ? usage.today : usage.window_7d) : null
  const totalWork = w ? workTokens(w.tokens) : 0
  const maxHour = Math.max(1, ...(usage?.hourly ?? [0]))

  return (
    <section className="panel usage">
      <header className="panel-head">
        <span className="jp">活動限界</span>
        <span className="ph-title">USAGE LIMITS</span>
      </header>

      <div className="usage-body">
        <LimitGauge label="5 SAATLİK" jp="五時間" limit={usage?.five_hour ?? null} now={now} />
        <LimitGauge label="7 GÜNLÜK" jp="七日間" limit={usage?.seven_day ?? null} now={now} />
        {usage?.spend && <LimitGauge label="HARCAMA" jp="予算" limit={usage.spend} now={now} />}
        {!usage?.five_hour && (
          <div className="hint">
            {usage?.statusline_hooked
              ? 'Limit verisi bekleniyor. Herhangi bir Claude oturumunda bir mesaj gönderildiğinde güncellenir.'
              : 'Limit verisi için statusline kancası kurulu değil (~/.claude/magi/status).'}
          </div>
        )}
        {usage?.limits_updated_ms && <div className="stamp">limit verisi: {relTime(usage.limits_updated_ms, now)} önce</div>}

        <div className="sub-head">
          <span className="jp">消費</span> TOKEN
          <div className="seg mini">
            {(['5h', 'today', '7d'] as Win[]).map((k) => (
              <button key={k} className={win === k ? 'on' : ''} onClick={() => setWin(k)}>
                {k === '5h' ? '5S' : k === 'today' ? 'BUGÜN' : '7G'}
              </button>
            ))}
          </div>
        </div>
        {w && (
          <>
            <div className="tok-grid">
              <div>
                <label>GİRDİ</label>
                <b>{fmtTokens(w.tokens.input)}</b>
              </div>
              <div>
                <label>ÇIKTI</label>
                <b>{fmtTokens(w.tokens.output)}</b>
              </div>
              <div>
                <label>CACHE YAZ</label>
                <b>{fmtTokens(w.tokens.cache_write)}</b>
              </div>
              <div>
                <label>CACHE OKU</label>
                <b>{fmtTokens(w.tokens.cache_read)}</b>
              </div>
            </div>
            <div className="tok-total">
              <span>{w.turns} tur</span>
              <span>TOPLAM {fmtTokens(totalTokens(w.tokens))}</span>
            </div>

            <div className="sub-head">
              <span className="jp">機種</span> MODEL DAĞILIMI
            </div>
            <div className="model-bar">
              {w.models.map((m) => (
                <div
                  key={m.model}
                  style={{ flex: Math.max(workTokens(m.tokens), 1), background: modelColor(m.model) }}
                  title={`${m.model}: ${fmtTokens(workTokens(m.tokens))}`}
                />
              ))}
            </div>
            <div className="model-list">
              {w.models.length === 0 && <div className="empty">bu aralıkta kullanım yok</div>}
              {w.models.map((m) => {
                const share = totalWork ? (workTokens(m.tokens) / totalWork) * 100 : 0
                return (
                  <div key={m.model} className="model-row">
                    <i style={{ background: modelColor(m.model) }} />
                    <span className="mname">{shortModel(m.model)}</span>
                    <span className="mturns">{m.turns} tur</span>
                    <span className="mtok">{fmtTokens(workTokens(m.tokens))}</span>
                    <span className="mshare">{share.toFixed(0)}%</span>
                  </div>
                )
              })}
            </div>
          </>
        )}

        <div className="sub-head">
          <span className="jp">推移</span> SON 24 SAAT
        </div>
        <div className="spark">
          {(usage?.hourly ?? []).map((v, i) => (
            <div key={i} style={{ height: `${(v / maxHour) * 100}%` }} title={`${23 - i} saat önce: ${fmtTokens(v)}`} />
          ))}
        </div>

        {session && (
          <>
            <div className="sub-head">
              <span className="jp">個体情報</span> SEÇİLİ OTURUM
            </div>
            <dl className="kv">
              <dt>MODEL</dt>
              <dd>{session.status?.model ?? shortModel(session.model)}</dd>
              <dt>BAĞLAM</dt>
              <dd>
                {session.status?.context_pct != null
                  ? `${Math.round(session.status.context_pct)}% · ${fmtTokens(session.context)}`
                  : fmtTokens(session.context)}
              </dd>
              {session.status?.cost_usd != null && (
                <>
                  <dt>MALİYET</dt>
                  <dd>${session.status.cost_usd.toFixed(2)}</dd>
                </>
              )}
              <dt>TUR / İSTEM</dt>
              <dd>
                {session.turns} / {session.prompts}
              </dd>
              <dt>TOKEN</dt>
              <dd>{fmtTokens(totalTokens(session.tokens))}</dd>
              <dt>DAL</dt>
              <dd>{session.git_branch ?? '—'}</dd>
              <dt>SÜRÜM</dt>
              <dd>{session.live?.version ?? session.version ?? '—'}</dd>
              {session.live && (
                <>
                  <dt>PID / TTY</dt>
                  <dd>
                    {session.live.pid} · {session.live.tty?.replace('/dev/', '') ?? '—'}
                  </dd>
                </>
              )}
            </dl>
          </>
        )}
      </div>
    </section>
  )
}
