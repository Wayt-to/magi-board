import { useState } from 'react'
import type { Limit, Session, UsageReport } from '../api'
import { ago, countdown, fmtTokens, modelColor, shortModel, totalTokens, workTokens } from '../magi'
import { L } from '../i18n'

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
        <span>{L('SIFIRLANMA', 'RESETS IN')}</span>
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
        <LimitGauge label={L('5 SAATLİK', '5 HOUR')} jp="五時間" limit={usage?.five_hour ?? null} now={now} />
        <LimitGauge label={L('7 GÜNLÜK', '7 DAY')} jp="七日間" limit={usage?.seven_day ?? null} now={now} />
        {usage?.spend && <LimitGauge label={L('HARCAMA', 'SPEND')} jp="予算" limit={usage.spend} now={now} />}
        {!usage?.five_hour && (
          <div className="hint">
            {usage?.statusline_hooked
              ? L(
                  'Limit verisi bekleniyor. Herhangi bir Claude oturumunda bir mesaj gönderildiğinde güncellenir.',
                  'Waiting for limit data. It updates when a message is sent in any Claude session.',
                )
              : L(
                  'Limit verisi için statusline kancası kurulu değil (~/.claude/magi/status).',
                  'The statusline hook for limit data is not installed (~/.claude/magi/status).',
                )}
          </div>
        )}
        {usage?.limits_updated_ms && <div className="stamp">
            {L('limit verisi', 'limit data')}: {ago(usage.limits_updated_ms, now)}
          </div>}

        <div className="sub-head">
          <span className="jp">消費</span> TOKEN
          <div className="seg mini">
            {(['5h', 'today', '7d'] as Win[]).map((k) => (
              <button key={k} className={win === k ? 'on' : ''} onClick={() => setWin(k)}>
                {k === '5h' ? L('5S', '5H') : k === 'today' ? L('BUGÜN', 'TODAY') : L('7G', '7D')}
              </button>
            ))}
          </div>
        </div>
        {w && (
          <>
            <div className="tok-grid">
              <div>
                <label>{L('GİRDİ', 'INPUT')}</label>
                <b>{fmtTokens(w.tokens.input)}</b>
              </div>
              <div>
                <label>{L('ÇIKTI', 'OUTPUT')}</label>
                <b>{fmtTokens(w.tokens.output)}</b>
              </div>
              <div>
                <label>{L('CACHE YAZ', 'CACHE WRITE')}</label>
                <b>{fmtTokens(w.tokens.cache_write)}</b>
              </div>
              <div>
                <label>{L('CACHE OKU', 'CACHE READ')}</label>
                <b>{fmtTokens(w.tokens.cache_read)}</b>
              </div>
            </div>
            <div className="tok-total">
              <span>
                {w.turns} {L('tur', 'turns')}
              </span>
              <span>
                {L('TOPLAM', 'TOTAL')} {fmtTokens(totalTokens(w.tokens))}
              </span>
            </div>

            <div className="sub-head">
              <span className="jp">機種</span> {L('MODEL DAĞILIMI', 'MODEL MIX')}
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
              {w.models.length === 0 && <div className="empty">{L('bu aralıkta kullanım yok', 'no usage in this window')}</div>}
              {w.models.map((m) => {
                const share = totalWork ? (workTokens(m.tokens) / totalWork) * 100 : 0
                return (
                  <div key={m.model} className="model-row">
                    <i style={{ background: modelColor(m.model) }} />
                    <span className="mname">{shortModel(m.model)}</span>
                    <span className="mturns">
                      {m.turns} {L('tur', 'turns')}
                    </span>
                    <span className="mtok">{fmtTokens(workTokens(m.tokens))}</span>
                    <span className="mshare">{share.toFixed(0)}%</span>
                  </div>
                )
              })}
            </div>
          </>
        )}

        <div className="sub-head">
          <span className="jp">推移</span> {L('SON 24 SAAT', 'LAST 24 HOURS')}
        </div>
        <div className="spark">
          {(usage?.hourly ?? []).map((v, i) => (
            <div key={i} style={{ height: `${(v / maxHour) * 100}%` }} title={`${L(`${23 - i} saat önce`, `${23 - i}h ago`)}: ${fmtTokens(v)}`} />
          ))}
        </div>

        {session && (
          <>
            <div className="sub-head">
              <span className="jp">個体情報</span> {L('SEÇİLİ OTURUM', 'SELECTED SESSION')}
            </div>
            <dl className="kv">
              <dt>MODEL</dt>
              <dd>{session.status?.model ?? shortModel(session.model)}</dd>
              <dt>{L('BAĞLAM', 'CONTEXT')}</dt>
              <dd>
                {session.status?.context_pct != null
                  ? `${Math.round(session.status.context_pct)}% · ${fmtTokens(session.context)}`
                  : fmtTokens(session.context)}
              </dd>
              {session.status?.cost_usd != null && (
                <>
                  <dt>{L('MALİYET', 'COST')}</dt>
                  <dd>${session.status.cost_usd.toFixed(2)}</dd>
                </>
              )}
              <dt>{L('TUR / İSTEM', 'TURNS / PROMPTS')}</dt>
              <dd>
                {session.turns} / {session.prompts}
              </dd>
              <dt>TOKEN</dt>
              <dd>{fmtTokens(totalTokens(session.tokens))}</dd>
              <dt>{L('DAL', 'BRANCH')}</dt>
              <dd>{session.git_branch ?? '—'}</dd>
              <dt>{L('SÜRÜM', 'VERSION')}</dt>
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
