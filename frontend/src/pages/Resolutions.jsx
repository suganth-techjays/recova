import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock, Gavel, HandCoins } from 'lucide-react'
import { api } from '../api'
import { useApi, useLiveRefresh } from '../hooks'
import { date, dateTime, money } from '../format'
import { Badge, Card, Empty, ErrorBox, SkeletonRows, Tabs } from '../components/ui'

const tone = (s) => ({ open: 'amber', resolved: 'green', active: 'indigo', completed: 'green', broken: 'rose', pending: 'teal', kept: 'green' }[s] || '')

function Who({ r }) {
  return (
    <td>
      <Link to={`/borrowers/${r.borrower_id}`} className="cell-main">{r.borrower_name}</Link>
      <div className="cell-sub mono">{r.account_ref}</div>
    </td>
  )
}
const CallLink = ({ id }) => (id ? <Link to={`/calls/${id}`} className="btn ghost sm">Call #{id}</Link> : <span className="dim">—</span>)

export default function Resolutions() {
  const [tab, setTab] = useState('disputes')
  const disputes = useApi(() => api.disputes(), [])
  const plans = useApi(() => api.paymentPlans(), [])
  const promises = useApi(() => api.promises(), [])
  useLiveRefresh(() => { disputes.reload(true); plans.reload(true); promises.reload(true) }, (m) => m.type === 'call.status', 1500)
  const cur = { disputes, plans, promises }[tab]
  const upheld = (disputes.data || []).filter((d) => d.resolution === 'upheld').length

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Resolutions</h1>
          <p className="page-sub">Resolved on the call: the agent checks disputes against the ledger, offers only lender-approved plans, and books every promise with a reminder. Anything beyond policy goes to the supervisor desk.</p>
        </div>
        <div className="actions">
          <span className="pill"><Gavel size={14} /><strong>{upheld}</strong> charges reversed on the call</span>
        </div>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'disputes', label: 'Disputes', count: disputes.data?.length },
        { value: 'plans', label: 'Payment plans', count: plans.data?.length },
        { value: 'promises', label: 'Promises', count: promises.data?.length },
      ]} />
      <ErrorBox error={cur.error} onRetry={cur.reload} />
      <Card>
        {cur.loading && !cur.data ? <SkeletonRows rows={6} /> : !cur.data?.length ? <Empty title="Nothing here yet" /> : (
          <div className="table-wrap">
            {tab === 'disputes' && (
              <table className="t">
                <thead><tr><th>Borrower</th><th>Dispute</th><th>Ledger finding</th><th>Resolution</th><th className="num">Amount</th><th>Raised</th><th /></tr></thead>
                <tbody>{cur.data.map((d) => (
                  <tr key={d.id}>
                    <Who r={d} />
                    <td><div className="cell-main">{d.category_label}</div><div className="cell-sub" style={{ maxWidth: 260 }}>“{d.description}”</div></td>
                    <td className="small muted" style={{ maxWidth: 380 }}>{d.ledger_finding}</td>
                    <td><Badge tone={d.resolution === 'upheld' ? 'green' : d.resolution === 'investigating' ? 'amber' : 'outline'}>{d.resolution_label}</Badge><div className="mt-8"><Badge tone={tone(d.status)}>{d.status_label}</Badge></div></td>
                    <td className="num">{money(d.amount)}</td>
                    <td className="nowrap small">{dateTime(d.created_at)}</td>
                    <td><CallLink id={d.call} /></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {tab === 'plans' && (
              <table className="t">
                <thead><tr><th>Borrower</th><th>Plan</th><th>Schedule</th><th className="num">Total</th><th>Status</th><th /></tr></thead>
                <tbody>{cur.data.map((p) => (
                  <tr key={p.id}>
                    <Who r={p} />
                    <td><div className="cell-main row gap-6"><CalendarClock size={14} />{p.kind_label}</div><div className="cell-sub">{p.reason}</div>
                      {Number(p.late_fee_waived) > 0 && <Badge tone="green">late fee {money(p.late_fee_waived)} waived</Badge>}</td>
                    <td><div className="col" style={{ gap: 2 }}>{p.schedule?.map((s, i) => <span key={i} className="small mono">{date(s.date)} · {money(s.amount, { decimals: 2 })}</span>)}</div></td>
                    <td className="num">{money(p.total)}</td>
                    <td><Badge tone={tone(p.status)}>{p.status_label}</Badge></td>
                    <td><CallLink id={p.call} /></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {tab === 'promises' && (
              <table className="t">
                <thead><tr><th>Borrower</th><th className="num">Amount</th><th>Promised date</th><th>Status</th><th>Recorded</th><th /></tr></thead>
                <tbody>{cur.data.map((p) => (
                  <tr key={p.id}>
                    <Who r={p} />
                    <td className="num"><HandCoins size={13} style={{ marginRight: 6, verticalAlign: -2, color: 'var(--teal)' }} />{money(p.amount)}</td>
                    <td>{date(p.promised_date)}</td>
                    <td><Badge tone={tone(p.status)}>{p.status_label}</Badge></td>
                    <td className="small">{dateTime(p.created_at)}</td>
                    <td><CallLink id={p.call} /></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        )}
      </Card>
    </>
  )
}
