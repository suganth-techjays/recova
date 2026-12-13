import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Ban, CalendarClock, CheckCircle2, Cpu, Lock, Rocket, Scale, Sparkles, Target, Users,
} from 'lucide-react'
import { api } from '../api'
import { useApi, useLiveRefresh } from '../hooks'
import { dateTime, hourKey, money, relative, time, weekday } from '../format'
import { Badge, Card, DpdBadge, Empty, ErrorBox, OutcomeBadge, PurposeBadge, SkeletonRows, StatusBadge, useToast } from '../components/ui'

const STEPS = [
  { icon: Users, text: 'Reading every open account and its history' },
  { icon: Target, text: 'Ranking by days past due, amount and promises' },
  { icon: CalendarClock, text: 'Choosing the best time to reach each borrower' },
  { icon: Scale, text: 'Running every proposed call through the lender’s rules' },
]

function Thinking() {
  const [step, setStep] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setStep((s) => Math.min(STEPS.length - 1, s + 1)), 12000)
    return () => clearInterval(id)
  }, [])
  return (
    <div className="thinking">
      <div className="hero-orb live"><Sparkles /></div>
      <div className="thinking-dots"><i /><i /><i /></div>
      <div style={{ fontWeight: 650, fontSize: 16 }}>Gemini is planning today’s calls</div>
      <div className="small dim">This usually takes 30 to 60 seconds.</div>
      <div className="thinking-steps">
        {STEPS.map((s, i) => (
          <div key={s.text} className={i <= step ? 'on' : ''}><s.icon />{s.text}</div>
        ))}
      </div>
    </div>
  )
}

function Prio({ value }) {
  // 1 = highest priority
  const filled = Math.max(0, 6 - (value || 3))
  return (
    <span className="prio" title={`Priority ${value} (1 is highest)`}>
      {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= filled ? 'on' : ''} />)}
    </span>
  )
}

function PlanItem({ it }) {
  return (
    <div className={`plan-item ${it.approved ? '' : 'rejected'} ${it.fixed ? 'fixed' : ''}`}>
      <div className="row wrap gap-6">
        <span className="mono small" style={{ color: it.approved ? 'var(--teal)' : 'var(--rose)' }}>{time(it.scheduled_for)}</span>
        <Link to={`/borrowers/${it.borrower_id}`} className="cell-main">{it.borrower_name}</Link>
        <span className="dim small">{it.product_label}{it.account_ref ? ` · ${it.account_ref}` : ''}</span>
        <span className="mono small">{money(it.total_due)}</span>
        <DpdBadge dpd={it.dpd} />
        <PurposeBadge purpose={it.purpose} label={it.purpose_label} />
        {it.fixed && <Badge tone="amber" icon={Lock}>Borrower’s chosen time</Badge>}
        {it.language_label && <Badge tone="outline">{it.language_label}</Badge>}
        <span className="spacer" />
        <Prio value={it.priority} />
      </div>
      {it.reason && <div className="plan-reason"><Sparkles size={12} style={{ color: 'var(--teal)', marginRight: 6, verticalAlign: -1 }} />{it.reason}</div>}
      {it.opening_note && <div className="plan-opening">Opening: “{it.opening_note}”</div>}
      <div className="rule-verdict">
        {it.approved
          ? <Badge tone="green" icon={CheckCircle2}>Approved by rules</Badge>
          : <Badge tone="rose" icon={Ban}>Rejected by rules</Badge>}
        {!it.approved && <span style={{ color: '#fda4af' }}>{it.rule_reason}</span>}
        {it.call && (
          <span className="row gap-6" style={{ marginLeft: 'auto' }}>
            <StatusBadge status={it.call.status} label={it.call.status_label} />
            {it.call.outcome_label && <OutcomeBadge outcome={it.call.outcome} label={it.call.outcome_label} />}
            <Link to={`/calls/${it.call.id}`} className="btn ghost sm">Call</Link>
          </span>
        )}
      </div>
    </div>
  )
}

export default function Campaigns() {
  const toast = useToast()
  const plans = useApi(() => api.plans(), [])
  const [selectedId, setSelectedId] = useState(null)
  const [plan, setPlan] = useState(null)
  const [planError, setPlanError] = useState(null)
  const [planning, setPlanning] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [filter, setFilter] = useState('all')

  const currentId = selectedId ?? plans.data?.[0]?.id ?? null

  useEffect(() => {
    if (!currentId) { setPlan(null); return }
    let alive = true
    api.plan(currentId).then((p) => alive && setPlan(p)).catch((e) => alive && setPlanError(e.message))
    return () => { alive = false }
  }, [currentId])

  useLiveRefresh(async () => {
    plans.reload(true)
    if (currentId) setPlan(await api.plan(currentId).catch(() => plan))
  }, (m) => m.type === 'plan.updated' || m.type === 'call.status', 1200)

  async function createPlan() {
    setPlanning(true)
    setPlanError(null)
    try {
      const p = await api.createPlan()
      setPlan(p)
      setSelectedId(p.id)
      plans.reload(true)
      toast(`Plan ready: ${p.counts?.approved ?? 0} calls approved, ${p.counts?.rejected ?? 0} rejected by rules`)
    } catch (e) {
      setPlanError(e.message)
    } finally {
      setPlanning(false)
    }
  }

  async function launch() {
    if (!plan) return
    setLaunching(true)
    try {
      const p = await api.launchPlan(plan.id)
      setPlan(p)
      plans.reload(true)
      toast(`Launched: ${p.counts?.approved ?? 0} calls scheduled`)
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setLaunching(false)
    }
  }

  const groups = useMemo(() => {
    const items = (plan?.items || []).filter((it) => filter === 'all' || (filter === 'approved' ? it.approved : !it.approved))
    const map = new Map()
    items.forEach((it) => {
      const k = hourKey(it.scheduled_for)
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(it)
    })
    return [...map.entries()]
  }, [plan, filter])

  const c = plan?.counts || {}

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Campaigns</h1>
          <p className="page-sub">Gemini proposes who to call, when and why. The lender’s rules approve or reject every call before it is dialled.</p>
        </div>
        <div className="actions">
          {plan?.status === 'draft' && (
            <button className="btn" onClick={launch} disabled={launching || planning}><Rocket />{launching ? 'Launching…' : 'Launch plan'}</button>
          )}
          <button className="btn primary" onClick={createPlan} disabled={planning}><Sparkles />{planning ? 'Planning…' : 'Plan today with Gemini'}</button>
        </div>
      </div>
      <ErrorBox error={plans.error || planError} onRetry={plans.error ? plans.reload : undefined} />

      <div className="grid mt-16" style={{ gridTemplateColumns: 'minmax(0, 280px) minmax(0, 1fr)' }}>
        <Card title="Plans" icon={CalendarClock}>
          {plans.loading && !plans.data ? <SkeletonRows rows={4} h={50} /> : !plans.data?.length ? (
            <Empty icon={Sparkles} title="No plans yet">Ask Gemini to plan today.</Empty>
          ) : (
            <div className="col" style={{ gap: 4 }}>
              {plans.data.map((p) => (
                <div key={p.id} className={`plan-list-item ${p.id === currentId ? 'on' : ''}`} onClick={() => setSelectedId(p.id)}>
                  <div className="row">
                    <span className="cell-main small">{weekday(p.plan_date)}</span>
                    <span className="spacer" />
                    <Badge tone={p.status === 'launched' ? 'teal' : p.status === 'completed' ? 'green' : 'outline'}>{p.status}</Badge>
                  </div>
                  <div className="cell-sub">{p.counts?.approved ?? 0} approved · {p.counts?.rejected ?? 0} rejected · {relative(p.created_at)}</div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <div className="col" style={{ gap: 16, minWidth: 0 }}>
          {planning ? (
            <div className="card glow"><Thinking /></div>
          ) : !plan ? (
            <div className="card glow">
              <div className="thinking">
                <div className="hero-orb"><Sparkles /></div>
                <div style={{ fontWeight: 650, fontSize: 17 }}>Let Gemini plan the day</div>
                <p className="muted" style={{ maxWidth: 520, margin: 0 }}>It reads every open account, recent calls, promises and preferred times, then proposes a call schedule. Callbacks the borrowers asked for are fixed. Calling hours, attempt caps and consent are enforced in code.</p>
                <button className="btn primary lg" onClick={createPlan}><Sparkles />Plan today with Gemini</button>
              </div>
            </div>
          ) : (
            <>
              <Card glow>
                <div className="card-body" style={{ paddingTop: 18 }}>
                  <div className="row wrap">
                    <Cpu size={16} color="#2dd4bf" />
                    <b>Plan for {weekday(plan.plan_date)}</b>
                    <Badge tone="outline">{plan.planner}</Badge>
                    <Badge tone={plan.status === 'launched' ? 'teal' : 'outline'}>{plan.status}</Badge>
                    <span className="spacer" />
                    <span className="dim small">Created {dateTime(plan.created_at)}</span>
                  </div>
                  {plan.summary && <div className="summary-box mt-16">{plan.summary}</div>}
                  {plan.strategy?.length > 0 && (
                    <ul className="strategy">{plan.strategy.map((s, i) => <li key={i}>{s}</li>)}</ul>
                  )}
                  <div className="counts-strip mt-16">
                    <div><b>{c.items ?? 0}</b><span>Proposed by Gemini</span></div>
                    <div><b style={{ color: 'var(--green)' }}>{c.approved ?? 0}</b><span>Approved by rules</span></div>
                    <div><b style={{ color: 'var(--rose)' }}>{c.rejected ?? 0}</b><span>Rejected by rules</span></div>
                    <div><b style={{ color: 'var(--amber)' }}>{c.fixed ?? 0}</b><span>Borrower-chosen times</span></div>
                    <div><b>{c.calls_done ?? 0}</b><span>Calls done</span></div>
                  </div>
                </div>
              </Card>

              <Card title="Timeline" icon={CalendarClock} actions={
                <div className="seg">
                  {[['all', 'All'], ['approved', 'Approved'], ['rejected', 'Rejected']].map(([v, l]) => (
                    <button key={v} className={filter === v ? 'on' : ''} onClick={() => setFilter(v)}>{l}</button>
                  ))}
                </div>
              }>
                {!groups.length ? <Empty title="No calls in this view" /> : groups.map(([hour, list]) => (
                  <div className="hour-group" key={hour}>
                    <div className="hour-label">{hour}</div>
                    <div className="hour-items">{list.map((it) => <PlanItem key={it.id} it={it} />)}</div>
                  </div>
                ))}
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  )
}
