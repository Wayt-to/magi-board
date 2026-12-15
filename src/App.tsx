import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type Agent, type Launch, type Session, type UsageReport } from './api'
import { Header } from './components/Header'
import { Roster, sessionState } from './components/Roster'
import { MagiGraph, nameAgents } from './components/MagiGraph'
import { UsagePanel } from './components/UsagePanel'
import { LaunchDialog, type LaunchRequest } from './components/LaunchDialog'
import { ApprovalPanel } from './components/ApprovalPanel'
import { STATE, fmtTokens, relTime, shortModel, shortPath, totalTokens } from './magi'

function usePoll(fn: () => void, ms: number, deps: unknown[]) {
  useEffect(() => {
    fn()
    const t = setInterval(fn, ms)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

export default function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [selId, setSelId] = useState<string | null>(null)
  const [agents, setAgents] = useState<Agent[]>([])
  const [usage, setUsage] = useState<UsageReport | null>(null)
  const [selAgent, setSelAgent] = useState<string | null>('main')
  const [showComplete, setShowComplete] = useState(true)
  const [launch, setLaunch] = useState<LaunchRequest | null>(null)
  const [toast, setToast] = useState<{ msg: string; bad: boolean } | null>(null)
  const [now, setNow] = useState(Date.now())
  const [booted, setBooted] = useState(false)
  const [approvalId, setApprovalId] = useState<string | null>(null)
  const seenWaits = useRef(new Set<string>())

  const say = useCallback((msg: string, bad = false) => {
    setToast({ msg, bad })
    window.setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 4200)
  }, [])

  usePoll(() => setNow(Date.now()), 1000, [])
  usePoll(
    () =>
      void api
        .sessions()
        .then((s) => {
          setSessions(s)
          setBooted(true)
          setSelId((cur) => cur ?? s[0]?.id ?? null)
        })
        .catch((e) => say(String(e), true)),
    2000,
    [],
  )
  usePoll(() => void api.usage().then(setUsage).catch(() => {}), 5000, [])

  const session = useMemo(() => sessions.find((s) => s.id === selId) ?? null, [sessions, selId])

  // sessions waiting for the person; a new waiting episode opens the approval panel once
  const waiting = useMemo(() => sessions.filter((s) => s.live && sessionState(s).cls === 'waiting'), [sessions])
  useEffect(() => {
    for (const s of waiting) {
      const episode = `${s.id}@${s.live?.status_since ?? 0}`
      if (!seenWaits.current.has(episode)) {
        seenWaits.current.add(episode)
        setApprovalId((cur) => cur ?? s.id)
      }
    }
  }, [waiting])
  const approval = waiting.find((s) => s.id === approvalId) ?? null
  const sessPath = session?.path
  usePoll(
    () => {
      if (sessPath) void api.agents(sessPath).then(setAgents).catch(() => setAgents([]))
      else setAgents([])
    },
    1500,
    [sessPath],
  )
  const named = useMemo(() => nameAgents(agents), [agents])
  const agent = named.find((a) => a.id === selAgent) ?? named[0] ?? null

  // ── actions ──
  const selectSession = (s: Session) => {
    if (s.id !== selId) {
      setSelId(s.id)
      setAgents([])
      setSelAgent('main')
    }
  }

  const focus = async (s: Session) => {
    if (!s.live?.tty) return say('Bu oturumun terminali bulunamadı', true)
    try {
      const app = await api.focusTty(s.live.tty)
      say(`${app} içindeki oturuma geçildi`)
    } catch (e) {
      say(String(e), true)
    }
  }

  /** Open a session in iTerm2: its own tab if it runs, else `claude --resume` in a new window. */
  const goToTerminal = async (s: Session) => {
    if (s.live) return focus(s)
    try {
      await api.startITerm({ resume: s.id, model: null, fork: false, cwd: s.cwd })
      say('Oturum iTerm2 penceresinde devam ettiriliyor')
    } catch (e) {
      say(String(e), true)
    }
  }

  const doLaunch = async (l: Launch) => {
    setLaunch(null)
    try {
      await api.startITerm(l)
      say('iTerm2 penceresinde başlatıldı')
    } catch (e) {
      say(String(e), true)
    }
  }

  return (
    <div className={`app ${booted ? 'booted' : ''}`}>
      <div className="scanlines" />
      <div className="vignette" />
      <Header sessions={sessions} usage={usage} now={now} onAlert={() => setApprovalId(waiting[0]?.id ?? null)} />

      <main className="grid">
        <Roster
          sessions={sessions}
          selected={selId}
          now={now}
          onSelect={selectSession}
          onStart={(s) => setLaunch({ session: s, cwd: s.cwd })}
          onITerm={(s) => void goToTerminal(s)}
          onFocus={(s) => void focus(s)}
          onNew={() => setLaunch({ session: null, cwd: session?.cwd ?? null })}
        />

        <section className="panel topo">
          <header className="panel-head">
            <span className="jp">作戦配置図</span>
            <span className="ph-title">AGENT TOPOLOGY</span>
            <span className="ph-sess">{session ? session.title : '—'}</span>
            <label className="toggle">
              <input type="checkbox" checked={showComplete} onChange={(e) => setShowComplete(e.target.checked)} />
              <span>tamamlananlar</span>
            </label>
          </header>
          <div className="topo-body">
          {session ? (
            <MagiGraph
              agents={named}
              selected={agent?.id ?? null}
              showComplete={showComplete}
              onSelect={(a) => setSelAgent(a.id)}
              onOpen={(a) => {
                setSelAgent(a.id)
                void goToTerminal(session)
              }}
            />
          ) : (
            <div className="graph empty-graph">
              <span className="jp">選択待ち</span>
              <div>NO SESSION SELECTED</div>
            </div>
          )}
          {session && agent && (
            <div className={`agent-card s-${agent.state}`}>
              <div className="ac-head">
                <span className="ac-name">
                  {agent.name}
                  <small>·{agent.index}</small>
                </span>
                <span className="ac-state">
                  {STATE[agent.state].jp} {STATE[agent.state].en}
                </span>
              </div>
              <div className="ac-type">
                {agent.main ? 'ANA OTURUM' : agent.agent_type}
                {agent.background ? ' · ARKA PLAN' : ''}
              </div>
              {agent.description && <div className="ac-desc">{agent.description}</div>}
              <dl className="kv small">
                <dt>MODEL</dt>
                <dd>{shortModel(agent.model)}</dd>
                <dt>TOKEN</dt>
                <dd>{fmtTokens(totalTokens(agent.tokens))}</dd>
                <dt>BAĞLAM</dt>
                <dd>{fmtTokens(agent.context)}</dd>
                <dt>TUR</dt>
                <dd>{agent.turns}</dd>
                <dt>SON ARAÇ</dt>
                <dd>{agent.last_tool ?? '—'}</dd>
                <dt>SON İŞLEM</dt>
                <dd>{relTime(agent.last_activity, now)} önce</dd>
                {agent.state === 'active' && agent.quiet_ms > 60_000 && (
                  <>
                    <dt>DURUM</dt>
                    <dd className="hot">uzun araç çağrısı sürüyor</dd>
                  </>
                )}
              </dl>
              <div className="ac-actions">
                {session.live ? (
                  <button className="btn" onClick={() => void focus(session)} disabled={!session.live.tty}>
                    ◎ iTERM'E GİT
                  </button>
                ) : (
                  <>
                    <button className="btn primary" onClick={() => void goToTerminal(session)}>
                      ▶ iTERM'DE DEVAM
                    </button>
                    <button className="btn ghost" onClick={() => setLaunch({ session, cwd: session.cwd })}>
                      AYARLI…
                    </button>
                  </>
                )}
              </div>
              <div className="ac-hint">Node'a çift tıkla: iTerm'deki terminale git
              </div>
            </div>
          )}
          </div>
          {session && (
            <div className="topo-foot">
              <span>{shortPath(session.cwd)}</span>
              <span>{session.id}</span>
              <span>
                {named.filter((a) => !a.main).length} alt ajan · {named.filter((a) => a.state === 'active').length} aktif
              </span>
            </div>
          )}
        </section>

        <UsagePanel usage={usage} session={session} now={now} />

      </main>

      {approval && (
        <ApprovalPanel
          key={approval.id}
          session={approval}
          now={now}
          onClose={() => setApprovalId(null)}
          onFocus={() => void focus(approval)}
          onError={(m) => say(m, true)}
        />
      )}
      {launch && <LaunchDialog req={launch} onCancel={() => setLaunch(null)} onLaunch={(l) => void doLaunch(l)} />}
      {toast && <div className={`toast ${toast.bad ? 'bad' : ''}`}>{toast.msg}</div>}
      {!booted && (
        <div className="boot">
          <div className="boot-hex" />
          <div className="boot-text">MAGI SYSTEM BOOT</div>
          <div className="boot-jp">起動中</div>
        </div>
      )}
    </div>
  )
}
