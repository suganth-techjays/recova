import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  Activity, ArrowLeftRight, ArrowUpRight, Brain, Check, CircleDot, Gauge, Hand, Headphones, Languages,
  Lightbulb, Loader2, Mic, MicOff, Phone, PhoneOff, Scissors, Search, ShieldCheck, Smartphone, Users,
  Wallet,
} from 'lucide-react'
import { api } from '../api'
import { useApi, useLive, useTick } from '../hooks'
import { BrowserCall } from '../audio/browserCall'
import { BUCKET_LABELS, duration, initials, LANGUAGE_LABELS, money, relative } from '../format'
import { Badge, Card, DpdBadge, Empty, ErrorBox, OutcomeBadge, ScoreRing, Skeleton, StatusBadge, useToast } from '../components/ui'
import {
  annotateTimeline, BargeMarker, Bubble, CheckList, latTone, median, Sparkline, ToolCard,
} from '../components/calls'
import { useMeta } from '../components/Layout'
import { HandoffCard, sentimentTone, useSupervisor } from '../supervisor'

const AI_WORDS = /\b(AI|A\.I\.|artificial intelligence|virtual assistant|digital assistant)\b|एआई|ஏஐ/i
const DETAIL_TOOLS = ['get_accounts', 'get_ledger', 'check_offer', 'record_promise', 'create_payment_plan', 'offer_relief_plan', 'raise_dispute']
const OFFER_TOOLS = ['check_offer', 'create_payment_plan', 'record_promise']
const LIVE = ['queued', 'ringing', 'in_progress']

function PickerList({ borrowers, loading, selected, onSelect }) {
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    const rows = (borrowers || []).filter((b) => !s || b.name.toLowerCase().includes(s) || b.phone.includes(s) || (b.city || '').toLowerCase().includes(s))
    return rows.sort((a, b) => Number(b.live_dial) - Number(a.live_dial) || (b.max_dpd ?? -99) - (a.max_dpd ?? -99))
  }, [borrowers, q])
  return (
    <>
      <div style={{ padding: '14px 14px 8px' }}>
        <div className="card-title" style={{ marginBottom: 10 }}><Users size={15} />Who should the agent call?</div>
        <div className="search"><Search /><input autoFocus className="input" placeholder="Search name, phone, city" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="picker-list">
        {loading && !borrowers ? Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} h={48} style={{ margin: '6px 4px' }} />) : list.map((b) => (
          <div key={b.id} className={`picker-item ${String(selected) === String(b.id) ? 'on' : ''}`} onClick={() => onSelect(b.id)}>
            <div className="avatar">{initials(b.name)}</div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="row gap-6" style={{ minWidth: 0 }}>
                <span className="cell-main" style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</span>
                {b.live_dial && <Badge tone="teal" icon={Smartphone}>Real phone</Badge>}
              </div>
              <div className="cell-sub">{money(b.total_due)} · {b.language_label || LANGUAGE_LABELS[b.language]} · {BUCKET_LABELS[b.bucket] || b.bucket}</div>
            </div>
          </div>
        ))}
        {borrowers && !list.length && <Empty title="No match" />}
      </div>
    </>
  )
}

function Borrower360({ b, onChange, locked }) {
  if (!b) return <div style={{ padding: 16 }}><Skeleton h={60} /><Skeleton h={140} style={{ marginTop: 12 }} /></div>
  const accts = (b.accounts || []).filter((a) => a.status !== 'paid')
  const history = (b.calls || []).filter((c) => c.status !== 'scheduled').slice(0, 4)
  return (
    <div style={{ overflowY: 'auto', flex: 1 }}>
      <div className="who-card">
        <div className="row">
          <div className="avatar lg">{initials(b.name)}</div>
          <div style={{ minWidth: 0 }}>
            <div className="who-name">{b.name}</div>
            <div className="cell-sub">{b.phone}</div>
          </div>
        </div>
        <div className="row wrap gap-6 mt-8">
          <Badge tone="indigo" icon={Languages}>{b.language_label || LANGUAGE_LABELS[b.language]}</Badge>
          {b.city && <Badge tone="outline">{b.city}</Badge>}
          {b.live_dial && <Badge tone="teal" icon={Smartphone}>Real phone</Badge>}
        </div>
        {b.occupation && <div className="small dim mt-8">{b.occupation}</div>}
        <div className="row mt-16">
          <div><div className="tiny dim">Total due now</div><div style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.03em' }}>{money(b.total_due)}</div></div>
          <span className="spacer" />
          <button className="btn sm" disabled={locked} onClick={onChange}><ArrowLeftRight />Change</button>
        </div>
      </div>
      <div style={{ padding: '0 14px 14px' }}>
        <div className="row small dim" style={{ marginBottom: 8 }}><Wallet size={14} />Liabilities, shown here for the demo. The agent sees them only after the identity check.</div>
        {accts.length ? accts.map((a) => (
          <div key={a.id} className="acct">
            <div className="row gap-6">
              <span className="cell-main small">{a.product_label}</span>
              <span className="dim mono tiny">{a.reference}</span>
              <span className="spacer" />
              <DpdBadge dpd={a.dpd} />
            </div>
            <div className="kv"><span>Amount due</span><span>{money(a.amount_due)}</span></div>
            {Number(a.late_fee) > 0 && <div className="kv"><span>Late fee</span><span>{money(a.late_fee)}</span></div>}
            {Number(a.interest_overdue) > 0 && <div className="kv"><span>Overdue interest</span><span>{money(a.interest_overdue)}</span></div>}
            <div className="kv" style={{ fontWeight: 600 }}><span style={{ color: 'var(--text-2)' }}>Total due now</span><span>{money(a.total_due)}</span></div>
          </div>
        )) : <div className="dim small">No open accounts.</div>}
        {history.length > 0 && (
          <>
            <div className="small dim mt-16" style={{ marginBottom: 8 }}>Recent calls</div>
            <div className="mini-hist">
              {history.map((c) => (
                <Link key={c.id} to={`/calls/${c.id}`}>
                  <span className="mono tiny dim" style={{ width: 62 }}>{relative(c.started_at || c.scheduled_for)}</span>
                  <OutcomeBadge outcome={c.outcome} label={c.outcome_label} />
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Guardrails({ g, status }) {
  const items = [
    { key: 'disclosed', label: 'Disclosed it is an AI', state: g.disclosed ? 'done' : '' },
    { key: 'verified', label: 'Identity verified before any detail', sub: g.blockedBeforeVerify ? 'An early lookup was blocked by code' : null, state: g.verifyFailed ? 'fail' : g.verified ? 'done' : '' },
    { key: 'figures', label: 'Figures only from lender data', state: g.accounts ? 'done' : '' },
    { key: 'grounded', label: 'Answers grounded in knowledge', sub: g.grounded ? `${g.grounded} citation(s)` : null, state: g.grounded ? 'done' : '' },
    { key: 'offers', label: 'Every offer policy-checked', sub: g.offers ? `${g.offers} check(s)${g.blocked ? `, ${g.blocked} blocked` : ''}` : null, state: g.offers ? 'done' : '' },
    { key: 'next', label: 'Outcome and next action set', sub: g.nextAction || null, state: g.nextAction ? 'done' : '' },
  ]
  return (
    <div>
      {items.map((it) => (
        <div key={it.key} className={`guard ${it.state}`} style={{ padding: '7px 0' }}>
          <div className="gi">{it.state === 'done' ? <Check /> : it.state === 'fail' ? <PhoneOff /> : status === 'in_progress' ? <Loader2 className="spin" /> : <CircleDot />}</div>
          <div><div>{it.label}</div>{it.sub && <div className="gsub">{it.sub}</div>}</div>
        </div>
      ))}
    </div>
  )
}

function Wave({ level, bars = 40 }) {
  const items = []
  for (let i = 0; i < bars; i++) {
    const c = 1 - Math.abs(i - (bars - 1) / 2) / ((bars - 1) / 2)
    const h = 3 + Math.max(0, Math.min(1, level * 2.6)) * 30 * (0.3 + 0.7 * c) * (0.6 + 0.4 * Math.abs(Math.sin(i * 2.1 + level * 20)))
    items.push(<i key={i} style={{ height: `${Math.max(3, h)}px` }} />)
  }
  return <div className={`wave ${level > 0.03 ? 'on' : ''}`}>{items}</div>
}

export default function Studio() {
  const { borrowerId } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const meta = useMeta()
  const sup = useSupervisor()
  const list = useApi(() => api.borrowers(), [])
  const [detail, setDetail] = useState(null)
  const [picking, setPicking] = useState(false)
  const [call, setCall] = useState(null)
  const [items, setItems] = useState([])
  const [partials, setPartials] = useState({})
  const [levels, setLevels] = useState({ agent: 0, borrower: 0 })
  const [latencies, setLatencies] = useState([])
  const [insights, setInsights] = useState([])
  const [interruptions, setInterruptions] = useState(0)
  const [starting, setStarting] = useState(null)
  const [error, setError] = useState(null)
  const [qa, setQa] = useState(null)
  const [muted, setMuted] = useState(false)
  const engine = useRef(null)
  const bodyRef = useRef(null)
  const callRef = useRef(null)
  callRef.current = call
  useTick(1000)

  const selected = borrowerId
  const active = call && LIVE.includes(call.status)

  const loadDetail = useCallback(async (id) => {
    if (!id) return
    try {
      setDetail(await api.borrower(id))
    } catch (e) {
      if (e.status === 404) {
        toast('That borrower no longer exists. Pick another.', 'err')
        nav('/studio', { replace: true })
      } else setError(e.message)
    }
  }, [nav, toast])

  function reset() {
    setItems([]); setPartials({}); setQa(null); setLatencies([]); setInsights([]); setInterruptions(0)
  }

  useEffect(() => {
    setDetail(null)
    setPicking(false)
    if (!selected) return
    loadDetail(selected)
    api.calls({ borrower: selected, limit: 5 }).then((calls) => {
      const live = (calls || []).find((c) => LIVE.includes(c.status))
      if (live && !callRef.current) attach(live)
    }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  useEffect(() => () => engine.current?.finish(), [])

  useEffect(() => {
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items, partials])

  async function attach(c) {
    setCall(c)
    reset()
    try {
      const full = await api.call(c.id)
      setItems([
        ...(full.transcript || []).map((l, i) => ({ kind: 'line', key: `l${i}`, ...l })),
        ...(full.tool_log || []).map((e, i) => ({ kind: 'tool', key: `t${i}`, t: e.t, entry: e })),
      ].sort((a, b) => (a.t ?? 0) - (b.t ?? 0)))
      setLatencies(full.latencies || [])
      setInsights(full.insights || [])
      setInterruptions(full.interruptions || 0)
    } catch { /* keep empty */ }
  }

  const push = (item) => setItems((prev) => [...prev, { key: `${item.kind}-${prev.length}-${Math.random().toString(36).slice(2, 7)}`, ...item }])

  useLive((msg) => {
    const c = callRef.current
    if (!c) return
    if (msg.type === 'call.status' && msg.call?.id === c.id) {
      setCall((prev) => ({ ...prev, ...msg.call }))
      if (!LIVE.includes(msg.call.status)) {
        setLevels({ agent: 0, borrower: 0 })
        loadDetail(msg.call.borrower_id)
      }
      return
    }
    if (msg.call_id !== c.id) return
    switch (msg.type) {
      case 'call.transcript':
        if (msg.final) {
          setPartials((p) => ({ ...p, [msg.role]: '' }))
          push({ kind: 'line', role: msg.role, text: msg.text, t: msg.t })
        } else setPartials((p) => ({ ...p, [msg.role]: msg.text }))
        break
      case 'call.tool':
        push({ kind: 'tool', t: msg.entry?.t, entry: msg.entry })
        break
      case 'call.level':
        if (c.channel !== 'browser') setLevels((l) => ({ ...l, [msg.role]: msg.level }))
        break
      case 'call.latency':
        setLatencies((l) => [...l, { t: msg.t, ms: msg.ms }])
        break
      case 'call.interrupted':
        setInterruptions((n) => n + 1)
        setPartials((p) => ({ ...p, agent: '' }))
        push({ kind: 'barge', t: msg.t })
        break
      case 'call.insight':
        if (msg.insight) setInsights((l) => [...l, msg.insight])
        break
      case 'call.qa':
        api.call(c.id).then((full) => { setQa(full); setCall((prev) => ({ ...prev, ...full })) }).catch(() => {})
        break
      default:
    }
  })

  const guard = useMemo(() => {
    const g = { disclosed: false, verified: false, verifyFailed: false, accounts: false, offers: 0, blocked: 0, nextAction: '', blockedBeforeVerify: false, grounded: 0 }
    for (const it of items) {
      if (it.kind === 'line' && it.role === 'agent' && !g.disclosed && AI_WORDS.test(it.text)) g.disclosed = true
      if (it.kind !== 'tool') continue
      const { tool, result = {}, args = {} } = it.entry
      if (tool === 'verify_identity') {
        if (result.verified) g.verified = true
        else if (result.attempts_left === 0) g.verifyFailed = true
      }
      if (DETAIL_TOOLS.includes(tool) && result.error === 'identity_not_verified') g.blockedBeforeVerify = true
      if (tool === 'get_accounts' && result.ok !== false) g.accounts = true
      if (tool === 'search_knowledge' && result.results?.length) g.grounded += 1
      if (OFFER_TOOLS.includes(tool)) {
        g.offers += 1
        if (result.ok === false || result.allowed === false) g.blocked += 1
      }
      if (tool === 'end_call' && result.ok !== false) g.nextAction = args.next_action || 'Set'
    }
    if (call?.ai_disclosed) g.disclosed = true
    if (call?.identity_verified) g.verified = true
    if (call?.next_action) g.nextAction = call.next_action
    return g
  }, [items, call])

  const timeline = useMemo(() => annotateTimeline(items, latencies, insights), [items, latencies, insights])
  const lat = latencies.map((l) => l.ms)
  const lastLat = lat.length ? lat[lat.length - 1] : null
  const medLat = median(lat)
  const insight = insights[insights.length - 1]
  const callHandoffs = call ? sup.all.filter((h) => h.call_id === call.id) : []
  const pendingHere = callHandoffs.filter((h) => h.status === 'pending')
  const otherPending = sup.pending.filter((h) => !call || h.call_id !== call.id)

  async function start(channel) {
    if (!selected) return
    setError(null)
    setStarting(channel)
    reset()
    try {
      if (channel === 'browser' && !navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser cannot capture the microphone. Use Chrome over https or localhost.')
      }
      const c = await api.startCall({ borrower_id: Number(selected), channel })
      setCall(c)
      if (channel === 'browser') {
        const eng = new BrowserCall({
          callId: c.id,
          onMicLevel: (lv) => setLevels((l) => ({ ...l, borrower: lv })),
          onAgentLevel: (lv) => setLevels((l) => (Math.abs(l.agent - lv) > 0.01 ? { ...l, agent: lv } : l)),
          onEnded: () => { engine.current = null; setLevels({ agent: 0, borrower: 0 }) },
          onError: (m) => toast(m, 'err'),
        })
        engine.current = eng
        await eng.start()
        eng.setMuted(muted)
      } else {
        toast(c.channel === 'app' ? `Ringing ${c.borrower_name}’s phone` : `Dialling ${c.borrower_name} on ${c.phone}`)
      }
    } catch (e) {
      setError(e.message || String(e))
      engine.current?.finish()
      engine.current = null
    } finally {
      setStarting(null)
    }
  }

  async function hangup() {
    const c = callRef.current
    engine.current?.hangup()
    if (c) {
      try { const r = await api.hangup(c.id); setCall((p) => ({ ...p, ...r })) } catch (e) { toast(e.message, 'err') }
    }
  }

  const toggleMute = () => { const m = !muted; setMuted(m); engine.current?.setMuted(m) }

  const elapsed = call?.started_at ? (Date.now() - new Date(call.started_at).getTime()) / 1000 : 0
  const finished = call && !active
  const b = detail
  const listRow = (list.data || []).find((x) => String(x.id) === String(selected))
  const canDial = b?.live_dial ?? listRow?.live_dial
  const speaking = levels.agent > 0.02
  const listening = !speaking && levels.borrower > 0.04 && active
  const orbScale = 1 + Math.min(0.45, levels.agent * 2.2)
  const firstName = (b?.name || listRow?.name || '').split(' ')[0]

  return (
    <>
      <ErrorBox error={error || list.error} onRetry={list.error ? list.reload : undefined} />
      <div className="studio2" style={{ marginTop: error || list.error ? 12 : 0 }}>
        {/* Left: borrower 360 */}
        <Card className="">
          {!selected || picking ? (
            <PickerList borrowers={list.data} loading={list.loading} selected={selected} onSelect={(id) => { if (!active) nav(`/studio/${id}`); setPicking(false) }} />
          ) : (
            <Borrower360 b={b} locked={active} onChange={() => setPicking(true)} />
          )}
        </Card>

        {/* Centre: live conversation */}
        <Card className="glow">
          <div className="stage-top">
            <div className="stage-side">
              <div className="row gap-6 wrap">
                {call ? <StatusBadge status={call.status} label={call.status_label} /> : <Badge tone="outline">Idle</Badge>}
                {call?.channel && <Badge tone="outline" icon={call.channel === 'browser' ? Headphones : Phone}>{call.channel === 'phone' ? 'Phone · Twilio' : call.channel === 'app' ? 'Phone · Recova app' : 'Browser'}</Badge>}
              </div>
              <div className="timer" style={{ fontSize: 22, color: active ? 'var(--text)' : 'var(--text-3)' }}>{active ? duration(elapsed) : call?.duration_seconds ? duration(call.duration_seconds) : '0:00'}</div>
              <div className="tiny dim">{meta.agent_name || 'Ava'} · Gemini Live</div>
            </div>
            <div className={`orb-wrap ${speaking ? 'speaking' : ''}`}>
              <div className="orb-ring" /><div className="orb-ring" /><div className="orb-ring" />
              <div className={`orb ${!active ? 'idle' : listening ? 'listening' : ''}`} style={{ transform: `scale(${orbScale})` }} />
              <div className="orb-label">{!active ? (starting ? 'connecting' : 'ready') : speaking ? 'speaking' : listening ? 'listening' : 'thinking'}</div>
            </div>
            <div className="stage-side right">
              <div className="row gap-6 wrap" style={{ justifyContent: 'flex-end' }}>
                <span className="stat-chip" title="Median response latency this call"><Gauge /><b className={`lat ${latTone(medLat)}`}>{medLat ? `${Math.round(medLat)} ms` : '—'}</b></span>
                <span className="stat-chip" title="Borrower barge-ins handled"><Scissors /><b>{interruptions}</b> barge-ins</span>
              </div>
              <Wave level={levels.borrower} bars={30} />
              <div className="tiny dim">{firstName || 'Borrower'}{listening ? ' is speaking' : ''}</div>
            </div>
          </div>

          <div className="controls">
            {active ? (
              <>
                <button className="btn danger" onClick={hangup}><PhoneOff />Hang up</button>
                {call.channel === 'browser' && <button className="btn" onClick={toggleMute}>{muted ? <MicOff /> : <Mic />}{muted ? 'Unmute' : 'Mute'}</button>}
              </>
            ) : selected ? (
              <>
                <button className="btn primary" disabled={!!starting} onClick={() => start('browser')}><Headphones />{call ? 'Call again in browser' : 'Talk in browser'}</button>
                <button className="btn" disabled={!canDial || !!starting} title={canDial ? 'Rings the borrower’s phone (Recova app open at /m)' : 'Only borrowers enabled for live calls can be rung'} onClick={() => start('phone')}><Phone />Call their phone</button>
              </>
            ) : <span className="dim small">Pick a borrower on the left to start.</span>}
            <span className="spacer" />
          </div>

          <div className="stage-body" ref={bodyRef}>
            {!call && !starting && (
              <div className="hero-start">
                <h2 style={{ margin: 0, fontSize: 21, letterSpacing: '-0.02em' }}>{selected ? `Ready to call ${firstName}` : 'Pick a borrower to start'}</h2>
                <p className="muted small" style={{ margin: 0 }}>
                  {meta.agent_name || 'Ava'} says she is an AI, confirms the date of birth, then talks about the dues. Every figure comes from lender data, every offer is checked in code, and anything beyond policy goes to a supervisor.
                </p>
                <div className="row wrap" style={{ justifyContent: 'center' }}>
                  <span className="hint-chip"><Languages />Speak Hinglish or switch languages mid-sentence</span>
                  <span className="hint-chip"><Scissors />Interrupt her any time</span>
                </div>
                <div className="small dim">Use headphones for the browser call so the agent does not hear itself.</div>
              </div>
            )}
            {starting && !items.length && (
              <div className="hero-start"><Loader2 className="spin" size={22} color="#2dd4bf" /><div className="muted">{starting === 'phone' ? 'Ringing their phone…' : 'Connecting to Gemini Live…'}</div></div>
            )}
            {call && !starting && !items.length && active && (
              <div className="hero-start"><div className="muted">{call.status === 'in_progress' ? 'Connected. Waiting for the first words…' : call.status === 'ringing' ? 'Ringing…' : 'Placing the call…'}</div></div>
            )}
            {timeline.map((it) => {
              if (it.kind === 'line') return <Bubble key={it.key} role={it.role} text={it.text} t={it.t} latency={it.latency} language={it.language} intent={it.intent} />
              if (it.kind === 'barge') return <BargeMarker key={it.key} t={it.t} />
              return <ToolCard key={it.key} entry={it.entry} />
            })}
            {Object.entries(partials).filter(([, v]) => v).map(([role, text]) => <Bubble key={`p-${role}`} role={role} text={text} partial />)}
            {finished && (
              <div className="card pad fade-in" style={{ alignSelf: 'stretch', marginTop: 8 }}>
                <div className="row">
                  <ShieldCheck size={16} color="#2dd4bf" />
                  <b>Call ended</b>
                  {call.outcome_label && <Badge tone="teal">{call.outcome_label}</Badge>}
                  <span className="spacer" />
                  <Link to={`/calls/${call.id}`} className="btn sm">Open call record<ArrowUpRight /></Link>
                </div>
                {!qa ? (
                  <div className="row mt-16 muted small"><Loader2 className="spin" size={15} />Gemini is scoring the call against the compliance checklist…</div>
                ) : (
                  <div className="row mt-16" style={{ gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <ScoreRing value={qa.compliance_score} size={104} label="compliance" />
                    <div style={{ flex: 1, minWidth: 240 }}>
                      {qa.summary && <div className="summary-box">{qa.summary}</div>}
                      <div className="mt-8"><CheckList checks={qa.compliance_checks} /></div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Right: latency, understanding, supervisor, guardrails */}
        <div className="colx">
          {(pendingHere.length > 0 || otherPending.length > 0) && (
            <Card title="Supervisor needed" icon={Hand} actions={<Badge tone="amber" dot pulse>{pendingHere.length + otherPending.length} pending</Badge>}>
              <div className="col">
                {[...pendingHere, ...otherPending].slice(0, 2).map((h) => <HandoffCard key={h.id} h={h} onOpenCall={h.call_id !== call?.id ? (x) => nav(`/studio/${x.borrower_id}`) : undefined} />)}
              </div>
            </Card>
          )}

          <Card title="Response latency" icon={Activity}>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <div>
                <div className="tiny dim">Last turn</div>
                <div className={`big-lat lat ${latTone(lastLat)}`}>{lastLat ? Math.round(lastLat) : '—'}<small>ms</small></div>
              </div>
              <span className="spacer" />
              <div style={{ textAlign: 'right' }}>
                <div className="tiny dim">Median · {lat.length} turns</div>
                <div className={`lat ${latTone(medLat)}`} style={{ fontSize: 20 }}>{medLat ? `${Math.round(medLat)} ms` : '—'}</div>
              </div>
            </div>
            <div className="mt-8"><Sparkline values={lat.slice(-24)} /></div>
            <div className="lat-legend mt-8">
              <span><i style={{ background: 'var(--green)' }} />&lt;1s</span>
              <span><i style={{ background: 'var(--amber)' }} />1–1.6s</span>
              <span><i style={{ background: 'var(--rose)' }} />slower</span>
              <span className="spacer" />
              <span className="dim">speech end → first audio</span>
            </div>
          </Card>

          <Card title="Live understanding" icon={Brain} actions={insight ? <span className="dim tiny mono">{duration(insight.t)}</span> : null}>
            {!insight ? (
              <div className="dim small">After each borrower turn, Gemini reads intent, sentiment, language and key details, and suggests the next step for a supervisor watching the call.</div>
            ) : (
              <div className="col" style={{ gap: 10 }}>
                <div className="row wrap gap-6">
                  <span className="intent-big">{insight.intent_label || insight.intent}</span>
                </div>
                <div className="row wrap gap-6">
                  {insight.sentiment && <Badge tone={sentimentTone(insight.sentiment)} dot>{insight.sentiment}</Badge>}
                  {insight.language && <Badge tone="indigo" icon={Languages}>{insight.language}</Badge>}
                </div>
                {insight.text && <div className="quote">“{insight.text}”</div>}
                {insight.entities?.length > 0 && (
                  <div className="row wrap gap-6">{insight.entities.map((e, i) => <span key={i} className="entity"><span>{e.type}</span>{e.value}</span>)}</div>
                )}
                {insight.guidance && <div className="insight-guidance"><Lightbulb /><div><div className="tiny dim">Suggested next step</div>{insight.guidance}</div></div>}
                {insights.length > 1 && (
                  <div className="insight-hist">
                    {insights.slice(-5, -1).reverse().map((x, i) => (
                      <div key={i}><span className="tm">{duration(x.t)}</span><span className="intent-chip">{x.intent_label || x.intent}</span>{x.language && <span className="lang-chip">{x.language}</span>}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card title="Guardrails" icon={ShieldCheck} actions={active ? <Badge tone="live" dot pulse>Live</Badge> : null}>
            <Guardrails g={guard} status={call?.status} />
            {callHandoffs.filter((h) => h.status !== 'pending').map((h) => (
              <div key={h.id} className="row small mt-8 gap-6"><Hand size={14} color="#fbbf24" />Supervisor {h.status_label?.toLowerCase() || h.status}: {h.reason_label}</div>
            ))}
            {!sup.available && <div className="tiny dim mt-8">Supervisor desk not connected yet.</div>}
          </Card>
        </div>
      </div>
    </>
  )
}
