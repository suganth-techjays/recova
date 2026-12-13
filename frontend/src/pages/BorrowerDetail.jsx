import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft, Bike, CalendarClock, ChevronDown, ChevronRight, CreditCard, Gavel, Gem, HandCoins, Headphones,
  Landmark, PhoneCall, ShoppingBag, Tv, Wallet,
} from 'lucide-react'
import { api } from '../api'
import { useApi, useLiveRefresh } from '../hooks'
import { date, dateTime, initials, LANGUAGE_LABELS, money } from '../format'
import {
  Badge, Card, DpdBadge, Empty, ErrorBox, OutcomeBadge, ScoreChip, Skeleton, StatusBadge, Toggle, useToast,
} from '../components/ui'

const PRODUCT_ICON = {
  credit_card: CreditCard, personal_loan: Landmark, two_wheeler_loan: Bike, consumer_durable: Tv, bnpl: ShoppingBag, gold_loan: Gem,
}
const STATUS_TONE = { overdue: 'rose', promised: 'teal', plan: 'indigo', disputed: 'amber', hardship: 'indigo', paid: 'green', current: 'sky' }

function AccountCard({ a }) {
  const [open, setOpen] = useState(false)
  const Icon = PRODUCT_ICON[a.product] || Wallet
  const util = a.credit_limit ? Math.min(100, (Number(a.outstanding) / Number(a.credit_limit)) * 100) : null
  return (
    <div className="card acct-card fade-in">
      <div className="acct-top">
        <div className="prod-icon"><Icon /></div>
        <div style={{ minWidth: 0 }}>
          <div className="cell-main">{a.product_label}</div>
          <div className="cell-sub mono">{a.reference}</div>
        </div>
        <span className="spacer" />
        <div className="col" style={{ gap: 4, alignItems: 'flex-end' }}>
          <Badge tone={STATUS_TONE[a.status] || ''}>{a.status_label}</Badge>
          {a.status !== 'paid' && <DpdBadge dpd={a.dpd} />}
        </div>
      </div>
      <div className="acct-total">{money(a.total_due)} <span className="small dim" style={{ fontWeight: 500, letterSpacing: 0 }}>due now</span></div>
      <div className="mt-8">
        <div className="kv"><span>{a.instalment ? 'Instalment due' : 'Minimum due'}</span><span>{money(a.amount_due)}</span></div>
        <div className="kv"><span>Late fee</span><span>{money(a.late_fee)}</span></div>
        <div className="kv"><span>Overdue interest</span><span>{money(a.interest_overdue)}</span></div>
        <div className="kv"><span>Due date</span><span>{date(a.due_date)}</span></div>
        <div className="kv"><span>Outstanding balance</span><span>{money(a.outstanding)}</span></div>
        <div className="kv"><span>Interest rate</span><span>{a.interest_rate}% a year</span></div>
      </div>
      {util !== null && (
        <div className="mt-8">
          <div className="kv"><span>Credit limit used</span><span>{Math.round(util)}% of {money(a.credit_limit, { compact: true })}</span></div>
          <div className="util"><div style={{ width: `${util}%` }} /></div>
        </div>
      )}
      <button className="btn ghost sm mt-8" onClick={() => setOpen(!open)}>{open ? <ChevronDown /> : <ChevronRight />}Ledger ({a.ledger?.length || 0})</button>
      {open && (
        <div className="ledger">
          {(a.ledger || []).map((e) => (
            <div key={e.id} className="ledger-row">
              <span className="dim mono tiny">{date(e.posted_on)}</span>
              <span>{e.description} <span className="dim tiny">· {e.kind_label}</span></span>
              <span className={`amt ${Number(e.amount) < 0 ? 'neg' : ''}`}>{money(e.amount, { decimals: 2 })}</span>
            </div>
          ))}
          {!a.ledger?.length && <div className="dim small">No entries.</div>}
        </div>
      )}
    </div>
  )
}

function Timeline({ d }) {
  const items = useMemo(() => {
    const out = []
    ;(d.calls || []).forEach((c) => out.push({
      at: c.started_at || c.scheduled_for, color: c.status === 'scheduled' ? '#38bdf8' : '#2dd4bf',
      title: <><PhoneCall size={14} />{c.purpose_label}<StatusBadge status={c.status} label={c.status_label} />{c.outcome && <OutcomeBadge outcome={c.outcome} label={c.outcome_label} />}{c.compliance_score !== null && c.compliance_score !== undefined && <ScoreChip score={c.compliance_score} />}</>,
      sub: c.summary || c.skip_reason || c.next_action, link: c.status === 'scheduled' ? null : `/calls/${c.id}`,
    }))
    ;(d.promises || []).forEach((p) => out.push({
      at: p.created_at, color: '#34d399',
      title: <><HandCoins size={14} />Promise of {money(p.amount)} by {date(p.promised_date)}<Badge tone={p.status === 'kept' ? 'green' : p.status === 'broken' ? 'rose' : 'teal'}>{p.status_label}</Badge></>,
      sub: p.account_ref,
    }))
    ;(d.plans || []).forEach((p) => out.push({
      at: p.created_at, color: '#6366f1',
      title: <><CalendarClock size={14} />{p.kind_label}: {money(p.total)} in {p.schedule?.length} payments<Badge tone="indigo">{p.status_label}</Badge></>,
      sub: `${p.account_ref}${Number(p.late_fee_waived) ? ` · late fee ${money(p.late_fee_waived)} waived` : ''}${p.reason ? ` · ${p.reason}` : ''}`,
    }))
    ;(d.disputes || []).forEach((x) => out.push({
      at: x.created_at, color: '#fbbf24',
      title: <><Gavel size={14} />Dispute: {x.category_label}<Badge tone={x.resolution === 'upheld' ? 'green' : x.status === 'open' ? 'amber' : 'outline'}>{x.resolution_label || x.status_label}</Badge></>,
      sub: x.ledger_finding || x.description,
    }))
    ;(d.payments || []).forEach((p) => out.push({
      at: p.paid_at, color: '#34d399',
      title: <><Wallet size={14} />Payment received: {money(p.amount)}</>,
      sub: `${p.account_ref} · ${p.method}${p.reference ? ` · ${p.reference}` : ''}`,
    }))
    return out.filter((x) => x.at).sort((a, b) => new Date(b.at) - new Date(a.at))
  }, [d])
  if (!items.length) return <Empty title="No activity yet" />
  return (
    <div className="timeline">
      {items.map((it, i) => {
        const body = (
          <>
            <div className="tl-dot"><i style={{ background: it.color }} /></div>
            <div className="tl-title">{it.title}</div>
            {it.sub && <div className="tl-sub">{it.sub}</div>}
            <div className="tl-time">{dateTime(it.at)}</div>
          </>
        )
        return it.link
          ? <Link key={i} to={it.link} className="tl-item" style={{ display: 'block' }}>{body}</Link>
          : <div key={i} className="tl-item">{body}</div>
      })}
    </div>
  )
}

export default function BorrowerDetail() {
  const { id } = useParams()
  const toast = useToast()
  const { data: d, error, loading, reload, setData } = useApi(() => api.borrower(id), [id])
  useLiveRefresh(reload, (m) => (m.type === 'call.status' && String(m.call?.borrower_id) === String(id)) || m.type === 'call.qa', 1000)

  async function patch(field, value) {
    const prev = d
    setData({ ...d, [field]: value })
    try {
      const r = await api.patchBorrower(id, { [field]: value })
      setData((cur) => ({ ...cur, ...r }))
      toast('Saved')
    } catch (e) {
      setData(prev)
      toast(e.message, 'err')
    }
  }

  if (loading && !d) return <><Skeleton h={90} /><div className="grid g-3 mt-16"><Skeleton h={260} /><Skeleton h={260} /><Skeleton h={260} /></div></>
  if (error && !d) return <ErrorBox error={error} onRetry={reload} />
  if (!d) return null
  const open = (d.accounts || []).filter((a) => a.status !== 'paid')
  const paid = (d.accounts || []).filter((a) => a.status === 'paid')

  return (
    <>
      <Link to="/borrowers" className="btn ghost sm" style={{ marginBottom: 12 }}><ArrowLeft />Portfolio</Link>
      <Card glow>
        <div className="card-body" style={{ paddingTop: 18 }}>
          <div className="profile">
            <div className="avatar lg">{initials(d.name)}</div>
            <div style={{ minWidth: 0 }}>
              <h1 className="profile-name">{d.name}</h1>
              <div className="muted small">{d.phone} · {d.city} · {d.occupation} · {d.language_label || LANGUAGE_LABELS[d.language]} · DOB on file {d.date_of_birth ? '✓' : '—'}{d.external_id ? ` · Lender ID ${d.external_id}` : ''}</div>
            </div>
            <span className="spacer" />
            <div style={{ textAlign: 'right' }}>
              <div className="small dim">Total due now</div>
              <div style={{ fontSize: 28, fontWeight: 750, letterSpacing: '-0.03em' }}>{money(d.total_due)}</div>
            </div>
            <Link to={`/studio/${d.id}`} className="btn primary lg"><Headphones />Call now</Link>
          </div>
          <div className="flags mt-16">
            <div className="flag"><Toggle on={d.consent} onChange={(v) => patch('consent', v)} label="Consent to contact" />Consent to contact</div>
            <div className="flag"><Toggle on={d.do_not_call} onChange={(v) => patch('do_not_call', v)} label="Do not call" />Do not call</div>
            <div className="flag"><Toggle on={d.live_dial} onChange={(v) => patch('live_dial', v)} label="Real phone calls" />Real phone calls enabled</div>
            <div className="flag">
              Language
              <select className="select" style={{ width: 140, height: 30 }} value={d.language} onChange={(e) => patch('language', e.target.value)}>
                {Object.entries(LANGUAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          </div>
        </div>
      </Card>

      <div className="row mt-24" style={{ marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>Liabilities</h3>
        <Badge>{open.length} open</Badge>{paid.length > 0 && <Badge tone="green">{paid.length} paid</Badge>}
      </div>
      <div className="grid g-3">
        {[...open, ...paid].map((a) => <AccountCard key={a.id} a={a} />)}
      </div>

      <Card className="mt-16" title="Activity" icon={CalendarClock}>
        <Timeline d={d} />
      </Card>
    </>
  )
}
