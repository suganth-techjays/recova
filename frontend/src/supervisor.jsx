// Supervisor desk state: pending hand-offs, shared across the app.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  AlertTriangle, BellRing, Check, ChevronDown, ChevronUp, Hand, MessageSquareQuote, ShieldQuestion, Timer, UserRound, X,
} from 'lucide-react'
import { api } from './api'
import { subscribe } from './live'
import { money, relative } from './format'
import { useTick } from './hooks'
import { Badge, useToast } from './components/ui'

const Ctx = createContext({ pending: [], all: [], decide: async () => {}, available: true })
// eslint-disable-next-line react-refresh/only-export-components
export const useSupervisor = () => useContext(Ctx)

export function SupervisorProvider({ children, waitSeconds = 45 }) {
  const [map, setMap] = useState(() => new Map())
  const [available, setAvailable] = useState(true)
  const toast = useToast()

  const upsert = useCallback((h) => {
    if (!h?.id) return
    setMap((prev) => {
      const next = new Map(prev)
      next.set(h.id, { ...(prev.get(h.id) || {}), ...h })
      return next
    })
  }, [])

  useEffect(() => {
    let alive = true
    const load = () => api.handoffs().then((list) => {
      if (!alive) return
      setAvailable(true)
      setMap((prev) => {
        const next = new Map(prev)
        ;(list || []).forEach((h) => next.set(h.id, { ...(prev.get(h.id) || {}), ...h }))
        return next
      })
    }).catch((e) => { if (alive && e.status === 404) setAvailable(false) })
    load()
    const id = setInterval(load, 20000)
    const unsub = subscribe((msg) => {
      if (msg.type === 'handoff.created' || msg.type === 'handoff.updated') {
        setAvailable(true)
        upsert(msg.handoff)
      }
    })
    return () => { alive = false; clearInterval(id); unsub() }
  }, [upsert])

  const decide = useCallback(async (id, decision, note = '') => {
    try {
      const h = await api.decide(id, { decision, note, decided_by: 'Supervisor' })
      upsert(h)
      const verb = { approve: 'Approved', decline: 'Declined', take_over: 'Taken over' }[decision]
      toast(`${verb}: ${h.borrower_name || 'hand-off'}. The agent has been told.`)
      return h
    } catch (e) {
      toast(e.message, 'err')
      throw e
    }
  }, [upsert, toast])

  const value = useMemo(() => {
    const all = [...map.values()].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    return { all, pending: all.filter((h) => h.status === 'pending'), decide, available, waitSeconds }
  }, [map, decide, available, waitSeconds])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

const SENT_TONE = { distressed: 'rose', angry: 'rose', frustrated: 'amber', anxious: 'amber', cooperative: 'green', positive: 'green', neutral: 'outline' }
// eslint-disable-next-line react-refresh/only-export-components
export const sentimentTone = (s) => SENT_TONE[(s || '').toLowerCase()] || 'outline'

function Countdown({ h, total }) {
  useTick(250)
  const started = new Date(h.created_at).getTime()
  const elapsed = Number.isFinite(started) ? (Date.now() - started) / 1000 : h.wait_seconds || 0
  const left = Math.max(0, total - elapsed)
  const pct = Math.max(0, Math.min(1, left / total))
  const color = pct > 0.5 ? '#2dd4bf' : pct > 0.2 ? '#fbbf24' : '#fb7185'
  return (
    <div className="countdown">
      <div className="row gap-6 small">
        <Timer size={14} color={color} />
        <span>Borrower on hold</span>
        <span className="spacer" />
        <b className="mono" style={{ color }}>{left > 0 ? `${Math.ceil(left)}s` : 'Callback booked'}</b>
      </div>
      <div className="countdown-track"><div style={{ width: `${pct * 100}%`, background: color }} /></div>
    </div>
  )
}

function Requested({ r }) {
  if (!r || !Object.keys(r).length) return null
  const parts = []
  if (r.instalments) parts.push(`${r.instalments} payments`)
  if (r.first_payment) parts.push(`first ${money(r.first_payment)}`)
  if (r.settlement_amount) {
    const v = Number(r.settlement_amount)
    parts.push(v > 0 && v <= 1 ? `settle for ${Math.round(v * 100)}% of the dues` : `settle for ${money(v)}`)
  }
  if (r.settlement_pct) parts.push(`settle for ${r.settlement_pct}% of the dues`)
  if (r.waive_late_fee) parts.push('late fee waived')
  Object.entries(r).forEach(([k, v]) => {
    if (!['instalments', 'first_payment', 'waive_late_fee', 'settlement_amount', 'settlement_pct'].includes(k) && v !== '' && v !== null && typeof v !== 'object') parts.push(`${k.replace(/_/g, ' ')}: ${v}`)
  })
  return <div className="req"><span className="dim tiny">Requested</span><div>{parts.join(' · ')}</div></div>
}

export function HandoffCard({ h, compact = false, onOpenCall }) {
  const { decide, waitSeconds } = useSupervisor()
  const [busy, setBusy] = useState(null)
  const [note, setNote] = useState('')
  const pending = h.status === 'pending'
  const Icon = h.kind === 'handoff' ? Hand : ShieldQuestion

  async function act(decision) {
    setBusy(decision)
    try { await decide(h.id, decision, note) } catch { /* toast shown */ } finally { setBusy(null) }
  }

  return (
    <div className={`handoff ${pending ? 'pending' : ''} fade-in`}>
      <div className="row gap-6">
        <div className="handoff-icon"><Icon /></div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="row gap-6 wrap">
            <b>{h.kind_label || (h.kind === 'handoff' ? 'Hand-off to a person' : 'Approval needed')}</b>
            <Badge tone="amber">{h.reason_label || h.reason}</Badge>
          </div>
          <div className="cell-sub">
            {h.borrower_name}{h.account_ref ? ` · ${h.account_ref}` : ''}{h.language ? ` · ${h.language}` : ''} · {relative(h.created_at)}
          </div>
        </div>
        {h.sentiment && <Badge tone={sentimentTone(h.sentiment)}>{h.sentiment}</Badge>}
        {!pending && <Badge tone={h.status === 'approved' ? 'green' : h.status === 'declined' ? 'rose' : h.status === 'taken_over' ? 'indigo' : 'outline'}>{h.status_label || h.status}</Badge>}
      </div>
      {pending && h.live !== false && <Countdown h={h} total={waitSeconds || 45} />}
      {h.summary && <div className="handoff-summary"><MessageSquareQuote size={13} />{h.summary}</div>}
      <Requested r={h.requested} />
      {h.recommendation && (
        <div className="handoff-rec"><span className="dim tiny">Agent recommends</span><div>{h.recommendation}</div></div>
      )}
      {!compact && h.talking_points?.length > 0 && (
        <ul className="talking">{h.talking_points.map((t, i) => <li key={i}>{t}</li>)}</ul>
      )}
      {pending ? (
        <>
          {!compact && <input className="input mt-8" placeholder="Note to the agent (optional)" value={note} onChange={(e) => setNote(e.target.value)} />}
          <div className="row gap-6 mt-8">
            <button className="btn sm primary" disabled={!!busy} onClick={() => act('approve')}><Check />{busy === 'approve' ? '…' : 'Approve'}</button>
            <button className="btn sm" disabled={!!busy} onClick={() => act('decline')}><X />{busy === 'decline' ? '…' : 'Decline'}</button>
            <button className="btn sm" disabled={!!busy} onClick={() => act('take_over')}><UserRound />{busy === 'take_over' ? '…' : 'Take over'}</button>
            <span className="spacer" />
            {onOpenCall && h.call_id && <button className="btn ghost sm" onClick={() => onOpenCall(h)}>Open call</button>}
          </div>
        </>
      ) : (h.decision_note || h.decided_by) && (
        <div className="cell-sub mt-8">{h.decided_by ? `${h.decided_by}` : ''}{h.decided_at ? ` · ${relative(h.decided_at)}` : ''}{h.decision_note ? ` · “${h.decision_note}”` : ''}</div>
      )}
    </div>
  )
}

// Floating dock that surfaces new hand-offs anywhere in the app.
export function HandoffDock() {
  const { pending } = useSupervisor()
  const loc = useLocation()
  const nav = useNavigate()
  const [collapsed, setCollapsed] = useState(false)
  const seen = useRef(new Set())
  const [flash, setFlash] = useState(false)

  useEffect(() => {
    const fresh = pending.some((h) => !seen.current.has(h.id))
    pending.forEach((h) => seen.current.add(h.id))
    if (fresh) {
      setCollapsed(false)
      setFlash(true)
      const t = setTimeout(() => setFlash(false), 1600)
      return () => clearTimeout(t)
    }
    return undefined
  }, [pending])

  const hidden = loc.pathname.startsWith('/supervisor') || loc.pathname.startsWith('/studio')
  if (hidden || !pending.length) return null
  const top = pending[0]
  return (
    <div className={`dock ${flash ? 'flash' : ''}`}>
      <div className="dock-head" onClick={() => setCollapsed(!collapsed)}>
        <BellRing size={16} className="ring-bell" />
        <b>Supervisor needed</b>
        <Badge tone="amber">{pending.length} pending</Badge>
        <span className="spacer" />
        {collapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </div>
      {!collapsed && (
        <div className="dock-body">
          <HandoffCard h={top} compact onOpenCall={(h) => nav(`/studio/${h.borrower_id}`)} />
          {pending.length > 1 && (
            <button className="btn ghost sm mt-8" onClick={() => nav('/supervisor')}><AlertTriangle />{pending.length - 1} more in the supervisor desk</button>
          )}
        </div>
      )}
    </div>
  )
}
