import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Hand, Headset, History, ShieldQuestion, Timer } from 'lucide-react'
import { HandoffCard, useSupervisor } from '../supervisor'
import { Badge, Card, Empty, Tabs } from '../components/ui'
import NotReady from '../components/NotReady'

export default function Supervisor() {
  const { pending, all, available, waitSeconds } = useSupervisor()
  const nav = useNavigate()
  const [tab, setTab] = useState('all')
  const history = all.filter((h) => h.status !== 'pending')
  const filtered = history.filter((h) => tab === 'all' || h.status === tab)
  const decided = history.filter((h) => h.decided_at && h.created_at)
  const avgDecision = decided.length
    ? Math.round(decided.reduce((s, h) => s + (new Date(h.decided_at) - new Date(h.created_at)) / 1000, 0) / decided.length)
    : null

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Supervisor desk</h1>
          <p className="page-sub">The agent handles routine calls alone and asks a person when judgment is needed: an offer beyond policy, a settlement, a vulnerable borrower, or a request for a human. The borrower waits on a short hold while you decide.</p>
        </div>
        <div className="actions">
          <span className="pill"><Timer size={14} />Hold limit <strong>{waitSeconds}s</strong></span>
          <span className="pill"><CheckCircle2 size={14} />Avg decision <strong>{avgDecision !== null ? `${avgDecision}s` : '—'}</strong></span>
        </div>
      </div>
      {!available ? <Card><NotReady what="The supervisor desk" /></Card> : (
        <div className="grid g-main-r">
          <Card title="Waiting for you" icon={Headset} actions={pending.length ? <Badge tone="amber" dot pulse>{pending.length}</Badge> : null}>
            {!pending.length ? (
              <Empty icon={ShieldQuestion} title="Nothing needs you right now">When the agent asks for approval or a hand-off, it appears here and as an alert anywhere in the console.</Empty>
            ) : (
              <div className="col">{pending.map((h) => <HandoffCard key={h.id} h={h} onOpenCall={(x) => nav(`/studio/${x.borrower_id}`)} />)}</div>
            )}
          </Card>
          <Card title="History" icon={History}>
            <Tabs value={tab} onChange={setTab} tabs={[
              { value: 'all', label: 'All', count: history.length },
              { value: 'approved', label: 'Approved', count: history.filter((h) => h.status === 'approved').length },
              { value: 'declined', label: 'Declined', count: history.filter((h) => h.status === 'declined').length },
              { value: 'taken_over', label: 'Taken over', count: history.filter((h) => h.status === 'taken_over').length },
              { value: 'expired', label: 'Expired', count: history.filter((h) => h.status === 'expired').length },
            ]} />
            {!filtered.length ? <Empty icon={Hand} title="No decisions yet" /> : (
              <div className="col">{filtered.map((h) => <HandoffCard key={h.id} h={h} compact />)}</div>
            )}
          </Card>
        </div>
      )}
    </>
  )
}
