import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Activity, ArrowLeft, Bot, Clock, Hand, Headphones, MessageSquareQuote, Phone, RefreshCw, ShieldCheck, Wrench } from 'lucide-react'
import { api } from '../api'
import { useApi, useLiveRefresh } from '../hooks'
import { dateTime, duration, money, date } from '../format'
import {
  Badge, Card, Empty, ErrorBox, OutcomeBadge, PurposeBadge, ScoreRing, Skeleton, StatusBadge, useToast,
} from '../components/ui'
import { annotateTimeline, Bubble, CheckList, latTone, median, Sparkline, ToolCard, mergeTimeline } from '../components/calls'
import { HandoffCard } from '../supervisor'

export default function CallDetail() {
  const { id } = useParams()
  const toast = useToast()
  const { data: c, error, loading, reload, setData } = useApi(() => api.call(id), [id])
  const [rerunning, setRerunning] = useState(false)
  const [showTools, setShowTools] = useState(true)
  useLiveRefresh(reload, (m) => (m.call_id && String(m.call_id) === String(id)) || (m.call && String(m.call.id) === String(id)), 700)

  async function rerun() {
    setRerunning(true)
    try {
      setData(await api.rerunQa(id))
      toast('QA re-run complete')
    } catch (e) { toast(e.message, 'err') } finally { setRerunning(false) }
  }

  if (loading && !c) return <div className="grid g-main"><Skeleton h={500} /><Skeleton h={500} /></div>
  if (error && !c) return <ErrorBox error={error} onRetry={reload} />
  if (!c) return null
  const timeline = annotateTimeline(mergeTimeline(c.transcript, showTools ? c.tool_log : []), c.latencies || [], c.insights || [])
  const lat = (c.latencies || []).map((l) => l.ms)
  const medLat = c.median_latency_ms ?? median(lat)

  return (
    <>
      <Link to="/calls" className="btn ghost sm" style={{ marginBottom: 12 }}><ArrowLeft />Calls</Link>
      <div className="page-head">
        <div>
          <div className="row wrap gap-6">
            <h1 className="page-title">Call #{c.id}</h1>
            <StatusBadge status={c.status} label={c.status_label} />
            <OutcomeBadge outcome={c.outcome} label={c.outcome_label} />
            <PurposeBadge purpose={c.purpose} label={c.purpose_label} />
            <Badge tone="outline" icon={c.channel === 'browser' ? Headphones : Phone}>{c.channel_label || c.channel}</Badge>
          </div>
          <p className="page-sub">
            <Link to={`/borrowers/${c.borrower_id}`} className="grad-text" style={{ fontWeight: 650 }}>{c.borrower_name}</Link>
            {' '}· {c.account_ref} {c.product_label} · {dateTime(c.started_at || c.scheduled_for)} · {duration(c.duration_seconds)}
            {c.languages?.length ? ` · ${c.languages.join(', ')}` : ''}
          </p>
        </div>
        <div className="actions">
          <Link to={`/studio/${c.borrower_id}`} className="btn"><Headphones />Call again</Link>
          {c.status === 'completed' && <button className="btn" onClick={rerun} disabled={rerunning}><RefreshCw className={rerunning ? 'spin' : ''} />{rerunning ? 'Scoring…' : 'Re-run QA'}</button>}
        </div>
      </div>

      <div className="grid g-main">
        <Card title="Conversation" icon={MessageSquareQuote} actions={
          <label className="row small muted" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={showTools} onChange={(e) => setShowTools(e.target.checked)} style={{ accentColor: '#2dd4bf' }} />Show tool calls
          </label>
        }>
          {!timeline.length ? <Empty icon={Bot} title={c.status === 'scheduled' ? 'This call has not happened yet' : 'No transcript'}>{c.skip_reason || c.context_note}</Empty> : (
            <div className="col" style={{ gap: 12 }}>
              {timeline.map((it) => it.kind === 'line'
                ? <Bubble key={it.key} role={it.role} text={it.text} t={it.t} latency={it.latency} language={it.language} intent={it.intent} />
                : <ToolCard key={it.key} entry={it.entry} showJson />)}
            </div>
          )}
        </Card>

        <div className="col" style={{ gap: 16 }}>
          <Card title="Compliance" icon={ShieldCheck} actions={<Badge tone={c.qa_status === 'done' ? 'green' : c.qa_status === 'failed' ? 'rose' : 'amber'}>QA {c.qa_status}</Badge>}>
            <div className="row" style={{ gap: 18, alignItems: 'center' }}>
              <ScoreRing value={c.compliance_score} size={110} label="score" />
              <div className="col small" style={{ gap: 6 }}>
                <div className="row gap-6"><Badge tone={c.ai_disclosed ? 'green' : 'rose'}>{c.ai_disclosed ? 'AI disclosed' : 'No AI disclosure'}</Badge></div>
                <div className="row gap-6"><Badge tone={c.identity_verified ? 'green' : 'amber'}>{c.identity_verified ? 'Identity verified' : 'Not verified'}</Badge></div>
                {c.sentiment && <div className="row gap-6"><Badge tone="outline">Sentiment: {c.sentiment}</Badge></div>}
              </div>
            </div>
            <div className="mt-16"><CheckList checks={c.compliance_checks} /></div>
          </Card>

          {c.handoffs?.length > 0 && (
            <Card title="Supervisor" icon={Hand}>
              <div className="col">{c.handoffs.map((h) => <HandoffCard key={h.id} h={h} compact />)}</div>
            </Card>
          )}

          <Card title="Voice quality" icon={Activity}>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <div><div className="tiny dim">Median response latency</div><div className={`big-lat lat ${latTone(medLat)}`} style={{ fontSize: 32 }}>{medLat ? Math.round(medLat) : '—'}<small>ms</small></div></div>
              <span className="spacer" />
              <div style={{ textAlign: 'right' }}><div className="tiny dim">Barge-ins handled</div><div style={{ fontSize: 22, fontWeight: 750 }}>{c.interruptions ?? 0}</div></div>
            </div>
            {lat.length > 0 && <div className="mt-8"><Sparkline values={lat} /></div>}
          </Card>

          <Card title="Summary" icon={Bot}>
            {c.summary ? <div className="summary-box">{c.summary}</div> : <div className="dim small">No summary yet.</div>}
            {c.next_action && <div className="mt-16"><div className="small dim">Next action</div><div style={{ fontWeight: 550 }}>{c.next_action}</div></div>}
            {c.context_note && <div className="mt-16"><div className="small dim">Context for this call</div><div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{c.context_note}</div></div>}
          </Card>

          {(c.promises?.length > 0 || c.plans?.length > 0 || c.disputes?.length > 0) && (
            <Card title="Agreed on this call" icon={Wrench}>
              <div className="col">
                {c.promises?.map((p) => <div key={`p${p.id}`} className="acct"><b>Promise</b> · {money(p.amount)} by {date(p.promised_date)} <Badge tone="teal">{p.status_label}</Badge></div>)}
                {c.plans?.map((p) => (
                  <div key={`pl${p.id}`} className="acct">
                    <b>{p.kind_label}</b> · {money(p.total)} {Number(p.late_fee_waived) > 0 && <Badge tone="green">late fee {money(p.late_fee_waived)} waived</Badge>}
                    <div className="col mt-8" style={{ gap: 2 }}>{p.schedule?.map((s, i) => <div key={i} className="kv"><span>{date(s.date)}</span><span>{money(s.amount, { decimals: 2 })}</span></div>)}</div>
                  </div>
                ))}
                {c.disputes?.map((x) => (
                  <div key={`d${x.id}`} className="acct">
                    <b>Dispute</b> · {x.category_label} <Badge tone={x.resolution === 'upheld' ? 'green' : 'amber'}>{x.resolution_label}</Badge>
                    <div className="small muted mt-8">{x.ledger_finding}</div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card title="Timing" icon={Clock}>
            <div className="kv"><span>Scheduled</span><span>{dateTime(c.scheduled_for)}</span></div>
            <div className="kv"><span>Started</span><span>{dateTime(c.started_at)}</span></div>
            <div className="kv"><span>Ended</span><span>{dateTime(c.ended_at)}</span></div>
            <div className="kv"><span>Duration</span><span>{duration(c.duration_seconds)}</span></div>
            <div className="kv"><span>Tool calls</span><span>{c.tool_log?.length || 0}</span></div>
          </Card>
        </div>
      </div>
    </>
  )
}
