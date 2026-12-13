import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity, ArrowUpRight, BookOpen, Brain, CalendarClock, Database, Gauge, Hand, HandCoins, Languages, Lightbulb,
  PhoneCall, PiggyBank, Radio, Scissors, ShieldCheck, Target, TrendingUp, Wallet,
} from 'lucide-react'
import { api } from '../api'
import { useApi, useLive, useLiveRefresh } from '../hooks'
import { BUCKET_LABELS, money, num, time } from '../format'
import {
  Badge, Card, CountUp, Empty, ErrorBox, PurposeBadge, ScoreRing, Skeleton, SkeletonRows, StatusBadge,
} from '../components/ui'
import { BarList, Donut, TrendChart } from '../components/charts'
import { CallTable, latTone } from '../components/calls'

const BRIEF = [
  { to: '/studio', icon: Scissors, title: 'Live voice, natural turn-taking', sub: 'Gemini Live, barge-in handled' },
  { to: '/studio', icon: Languages, title: 'Indian languages', sub: 'Hinglish and Tanglish code-switching' },
  { to: '/knowledge', icon: BookOpen, title: 'Grounded in lender knowledge', sub: 'Cited articles, figures from tools' },
  { to: '/resolutions', icon: Database, title: 'Real backend actions', sub: 'Plans, reversals, callbacks' },
  { to: '/supervisor', icon: Hand, title: 'Human oversight', sub: 'Approve, decline or take over' },
  { to: '/studio', icon: Gauge, title: 'Visible latency', sub: 'Per turn, median, p90' },
  { to: '/studio', icon: Brain, title: 'Real-time understanding', sub: 'Intent, sentiment, next step' },
  { to: '/impact', icon: PiggyBank, title: 'Commercially viable', sub: 'Cost per resolution, ROI at scale' },
]

function Kpi({ label, icon: Icon, value, format, foot, tone = 'teal', loading }) {
  const bg = { teal: 'var(--teal-bg)', indigo: 'var(--indigo-bg)', green: 'var(--green-bg)', amber: 'var(--amber-bg)', sky: 'var(--sky-bg)', rose: 'var(--rose-bg)' }[tone]
  const fg = { teal: 'var(--teal)', indigo: '#a5b4fc', green: 'var(--green)', amber: 'var(--amber)', sky: 'var(--sky)', rose: 'var(--rose)' }[tone]
  return (
    <div className="card kpi fade-in">
      <div className="kpi-icon" style={{ background: bg, color: fg }}><Icon /></div>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{loading ? <Skeleton h={30} w={120} /> : <CountUp value={value} format={format} />}</div>
      <div className="kpi-foot">{loading ? <Skeleton h={12} w={140} /> : foot}</div>
    </div>
  )
}

function LiveCalls({ calls }) {
  const [lines, setLines] = useState({})
  useLive((msg) => {
    if (msg.type !== 'call.transcript') return
    setLines((prev) => {
      const list = [...(prev[msg.call_id] || [])]
      const last = list[list.length - 1]
      if (last && last.partial && last.role === msg.role) list[list.length - 1] = { ...msg, partial: !msg.final }
      else list.push({ ...msg, partial: !msg.final })
      return { ...prev, [msg.call_id]: list.slice(-6) }
    })
  })
  if (!calls.length) {
    return (
      <Empty icon={Radio} title="No live calls right now">
        Start one from the <Link to="/studio" className="grad-text" style={{ fontWeight: 600 }}>Live call studio</Link> or launch a campaign.
      </Empty>
    )
  }
  return (
    <div className="col">
      {calls.map((c) => (
        <Link key={c.id} to={c.channel === 'browser' ? `/calls/${c.id}` : `/studio/${c.borrower_id}`} className="live-panel-item fade-in">
          <div className="row">
            <span className="bars" style={{ color: '#fb7185' }}><i /><i /><i /><i /></span>
            <span className="cell-main">{c.borrower_name}</span>
            <span className="dim small">{c.account_ref}</span>
            <span className="spacer" />
            <StatusBadge status={c.status} label={c.status_label} />
          </div>
          <div className="mini-transcript">
            {(lines[c.id] || []).map((l, i) => (
              <div key={i} className={l.role}><span className="who">{l.role === 'agent' ? 'Agent' : 'Borrower'}</span>{l.text}</div>
            ))}
            {!(lines[c.id] || []).length && <div className="dim">Waiting for speech…</div>}
          </div>
        </Link>
      ))}
    </div>
  )
}

export default function CommandCenter() {
  const { data, error, loading, reload } = useApi(() => api.overview(), [], { interval: 15000 })
  useLiveRefresh(reload, (m) => m.type === 'call.status' || m.type === 'call.qa' || m.type === 'plan.updated', 800)
  const k = data?.kpis || {}
  const m = (v) => money(v, { compact: true })

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Good to see you. <span className="grad-text">{data?.agent_name || 'Ava'}</span> is on shift.</h1>
          <p className="page-sub">Collections for {data?.lender_name || 'your lender'}: every call disclosed, verified, policy-checked and scored.</p>
        </div>
        <div className="actions">
          <Link to="/campaigns" className="btn"><CalendarClock />Plan today</Link>
          <Link to="/studio" className="btn primary"><Radio />Start a live call</Link>
        </div>
      </div>

      <ErrorBox error={error} onRetry={reload} />

      <div className="grid g-4 mt-16">
        <Kpi loading={loading && !data} label="Total overdue" icon={Wallet} tone="rose" value={Number(k.total_overdue) || 0} format={m}
          foot={`${num(k.accounts_overdue)} accounts · ${num(k.borrowers)} borrowers`} />
        <Kpi loading={loading && !data} label="Collected, 7 days" icon={TrendingUp} tone="green" value={Number(k.collected_7d) || 0} format={m}
          foot={`${money(k.collected_today, { compact: true })} today · ${money(k.promised_amount, { compact: true })} promised`} />
        <Kpi loading={loading && !data} label="Promise rate" icon={Target} tone="indigo" value={k.promise_rate || 0} format={(n) => `${Math.round(n)}%`}
          foot={`${num(k.promises_pending)} pending · ${k.promise_kept_rate ?? '—'}% kept`} />
        <Kpi loading={loading && !data} label="Right-party contact" icon={PhoneCall} tone="sky" value={k.right_party_rate || 0} format={(n) => `${Math.round(n)}%`}
          foot={`${num(k.calls_7d)} calls in 7 days · ${num(k.calls_today)} today`} />
        <Kpi loading={loading && !data} label="Median response latency" icon={Gauge} tone={latTone(k.median_latency_ms) === 'bad' ? 'rose' : latTone(k.median_latency_ms) === 'mid' ? 'amber' : 'green'}
          value={k.median_latency_ms || 0} format={(n) => (k.median_latency_ms ? `${Math.round(n)} ms` : '—')} foot="end of borrower speech to first agent audio" />
        <Kpi loading={loading && !data} label="First-contact resolution" icon={HandCoins} tone="teal" value={k.first_contact_resolution || 0}
          format={(n) => (k.first_contact_resolution !== undefined ? `${Math.round(n)}%` : '—')} foot={`${num(k.disputes_resolved_on_call)} disputes resolved on the call`} />
        <Kpi loading={loading && !data} label="Handled without a human" icon={Hand} tone="amber" value={k.handoff_rate !== undefined ? 100 - k.handoff_rate : 0}
          format={(n) => (k.handoff_rate !== undefined ? `${Math.round(n)}%` : '—')} foot={`${num(k.handoffs_pending ?? 0)} waiting at the supervisor desk`} />
        <Kpi loading={loading && !data} label="Average compliance" icon={ShieldCheck} tone="green" value={k.avg_compliance || 0} format={(n) => `${Math.round(n)}`}
          foot="every call scored, not a sample" />
      </div>

      <div className="grid g-main mt-16">
        <Card title="Last 14 days" icon={Activity}>
          {data ? <TrendChart data={data.daily} /> : <Skeleton h={270} />}
        </Card>
        <Card title="Compliance, last 7 days" icon={ShieldCheck} actions={<Link to="/compliance" className="btn ghost sm">Details<ArrowUpRight /></Link>}>
          <div className="row" style={{ gap: 22, alignItems: 'center' }}>
            <ScoreRing value={data ? k.avg_compliance : null} size={132} stroke={11} label="avg score" />
            <div className="col" style={{ gap: 8, flex: 1 }}>
              <div className="small muted">Every call is scored automatically against the lender's checklist: AI disclosure, identity before details, figures from tools, offers within policy, respectful language.</div>
              <div className="row wrap gap-6">
                <Badge tone="green" dot>100% of calls scored</Badge>
                <Badge tone="indigo">Rules enforced in code</Badge>
              </div>
            </div>
          </div>
          <div className="mt-16">
            <div className="small dim" style={{ marginBottom: 10 }}>Outcomes, 7 days</div>
            {data ? <Donut data={data.outcomes_7d} size={150} /> : <Skeleton h={150} />}
          </div>
        </Card>
      </div>

      <div className="grid g-3 mt-16">
        <Card title="Live calls" icon={Radio} actions={data?.live_calls?.length ? <Badge tone="live" dot pulse>{data.live_calls.length} live</Badge> : null}>
          {data ? <LiveCalls calls={data.live_calls || []} /> : <Skeleton h={120} />}
        </Card>
        <Card title="Overdue by bucket" icon={Wallet}>
          {data ? (
            <BarList data={(data.buckets || []).map((b) => ({ ...b, label: b.label || BUCKET_LABELS[b.bucket], value: Number(b.amount) }))}
              format={(v, d) => <span>{money(v, { compact: true })} <span className="dim">· {d.accounts}</span></span>}
              colors={['#38bdf8', '#fbbf24', '#fb923c', '#fb7185', '#e11d48', '#34d399']} />
          ) : <Skeleton h={160} />}
          {data?.products?.length > 0 && (
            <>
              <div className="small dim mt-16" style={{ marginBottom: 10 }}>By product</div>
              <BarList data={data.products.map((p) => ({ ...p, value: Number(p.amount) }))}
                format={(v, d) => <span>{money(v, { compact: true })} <span className="dim">· {d.accounts}</span></span>} />
            </>
          )}
        </Card>
        <Card title="Up next" icon={CalendarClock} actions={<Link to="/campaigns" className="btn ghost sm">Campaigns<ArrowUpRight /></Link>}>
          {!data ? <SkeletonRows rows={4} h={30} /> : !data.upcoming_calls?.length ? (
            <Empty icon={CalendarClock} title="Nothing scheduled">Plan today with Gemini to fill the queue.</Empty>
          ) : (
            <div className="col" style={{ gap: 2 }}>
              {data.upcoming_calls.map((c) => (
                <Link key={c.id} to={`/borrowers/${c.borrower_id}`} className="row" style={{ padding: '8px 4px', borderBottom: '1px solid rgba(148,163,184,0.07)' }}>
                  <span className="mono small" style={{ width: 66, color: 'var(--teal)' }}>{time(c.scheduled_for)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="cell-main" style={{ fontSize: 13 }}>{c.borrower_name}</div>
                    <div className="cell-sub">{c.account_ref} · {c.product_label}</div>
                  </div>
                  <PurposeBadge purpose={c.purpose} label={c.purpose_label} />
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card className="mt-16" title="How Recova meets the brief" icon={Lightbulb}>
        <div className="brief-strip">
          {BRIEF.map((b) => (
            <Link key={b.title} to={b.to} className="brief-item"><b.icon /><div><b>{b.title}</b><span>{b.sub}</span></div></Link>
          ))}
        </div>
      </Card>

      <Card className="mt-16" title="Recent calls" icon={PhoneCall} actions={<Link to="/calls" className="btn ghost sm">All calls<ArrowUpRight /></Link>} bodyClass="" >
        {!data ? <SkeletonRows rows={5} /> : data.recent_calls?.length ? <CallTable calls={data.recent_calls} /> : <Empty title="No calls yet" />}
      </Card>
    </>
  )
}
