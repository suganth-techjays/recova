import { useState } from 'react'
import { PhoneCall } from 'lucide-react'
import { api } from '../api'
import { useApi, useLiveRefresh } from '../hooks'
import { OUTCOME_LABELS, STATUS_LABELS } from '../format'
import { Card, Empty, ErrorBox, SkeletonRows } from '../components/ui'
import { CallTable } from '../components/calls'

export default function Calls() {
  const [status, setStatus] = useState('')
  const [outcome, setOutcome] = useState('')
  const [channel, setChannel] = useState('')
  const { data, error, loading, reload } = useApi(() => api.calls({ status, outcome, channel, limit: 300 }), [status, outcome, channel])
  useLiveRefresh(reload, (m) => m.type === 'call.status' || m.type === 'call.qa', 1000)

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Calls</h1>
          <p className="page-sub">Every call the agent placed or scheduled, with its outcome and compliance score. Open one for the transcript, tool calls and QA evidence.</p>
        </div>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <Card>
        <div className="row wrap" style={{ padding: 16, gap: 12 }}>
          <select className="select" style={{ width: 180 }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>{Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select className="select" style={{ width: 210 }} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">All outcomes</option>{Object.entries(OUTCOME_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select className="select" style={{ width: 150 }} value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">All channels</option><option value="phone">Phone</option><option value="browser">Browser</option>
          </select>
          <span className="spacer" />
          {data && <span className="dim small">{data.length} calls</span>}
        </div>
        {loading && !data ? <SkeletonRows rows={10} /> : !data?.length ? <Empty icon={PhoneCall} title="No calls match" /> : <CallTable calls={data} />}
      </Card>
    </>
  )
}
