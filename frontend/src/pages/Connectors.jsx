import { useState } from 'react'
import { ArrowRight, Database, FolderInput, Globe, RefreshCw, Server } from 'lucide-react'
import { api } from '../api'
import { useApi } from '../hooks'
import { dateTime, num, relative } from '../format'
import { Badge, Card, Empty, ErrorBox, Skeleton, useToast } from '../components/ui'

const KIND = {
  file_drop: { icon: FolderInput, tone: ['var(--sky-bg)', 'var(--sky)'], what: 'Reads the lender’s daily overdue file (CSV) from a drop folder or bucket.' },
  rest: { icon: Globe, tone: ['var(--teal-bg)', 'var(--teal)'], what: 'Pulls accounts and payments from the lender’s REST API.' },
  database: { icon: Database, tone: ['var(--amber-bg)', 'var(--amber)'], what: 'Read-only SQL against a lender reporting view.' },
  mcp: { icon: Server, tone: ['var(--indigo-bg)', '#a5b4fc'], what: 'Calls tools on the lender’s MCP server: list_overdue_accounts, get_ledger.' },
}

export default function Connectors() {
  const toast = useToast()
  const { data, error, loading, reload, setData } = useApi(() => api.connectors(), [])
  const [busy, setBusy] = useState(null)

  async function sync(c) {
    setBusy(c.id)
    try {
      const r = await api.syncConnector(c.id)
      setData((list) => list.map((x) => (x.id === r.id ? r : x)))
      toast(`${r.name}: ${r.last_sync_status}`)
    } catch (e) { toast(e.message, 'err') } finally { setBusy(null) }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Connectors</h1>
          <p className="page-sub">Recova plugs into whatever the lender already has. The agent only ever reads accounts through these sources, and pushes outcomes back.</p>
        </div>
      </div>
      <Card pad>
        <div className="flow">
          <span className="node">Lender systems</span><ArrowRight size={14} className="arrow" />
          <span className="node">File drop · REST · Database · MCP</span><ArrowRight size={14} className="arrow" />
          <span className="node" style={{ borderColor: 'rgba(45,212,191,0.35)' }}>Recova accounts and ledger</span><ArrowRight size={14} className="arrow" />
          <span className="node">Gemini plan + voice agent</span><ArrowRight size={14} className="arrow" />
          <span className="node">Outcomes back to the lender</span>
        </div>
      </Card>
      <div className="mt-16"><ErrorBox error={error} onRetry={reload} /></div>
      <div className="grid g-2 mt-16">
        {loading && !data ? [1, 2, 3, 4].map((i) => <Skeleton key={i} h={180} />) : !data?.length ? <Empty title="No connectors configured" /> : data.map((c) => {
          const k = KIND[c.kind] || KIND.rest
          const ok = c.last_sync_status && !/fail|error/i.test(c.last_sync_status)
          return (
            <Card key={c.id}>
              <div className="card-body" style={{ paddingTop: 18 }}>
                <div className="row">
                  <div className="conn-icon" style={{ background: k.tone[0], color: k.tone[1] }}><k.icon /></div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 650 }}>{c.name}</div>
                    <div className="row gap-6 mt-8"><Badge tone="outline">{c.kind_label}</Badge>
                      {c.enabled ? <Badge tone="green" dot>Enabled</Badge> : <Badge>Disabled</Badge>}</div>
                  </div>
                  <span className="spacer" />
                  <button className="btn sm" onClick={() => sync(c)} disabled={busy === c.id || !c.enabled}><RefreshCw className={busy === c.id ? 'spin' : ''} />Sync now</button>
                </div>
                <div className="small muted mt-16">{k.what}</div>
                {c.endpoint && <div className="json" style={{ marginTop: 10 }}>{c.endpoint}</div>}
                <div className="grid g-3 mt-16" style={{ gap: 10 }}>
                  <div><div className="tiny dim">Last sync</div><div className="small">{c.last_sync_at ? relative(c.last_sync_at) : 'Never'}</div><div className="tiny dim">{dateTime(c.last_sync_at)}</div></div>
                  <div><div className="tiny dim">Records</div><div className="small mono">{num(c.records_synced)}</div></div>
                  <div><div className="tiny dim">Result</div><div className="small" style={{ color: c.last_sync_status ? (ok ? 'var(--green)' : 'var(--rose)') : 'var(--text-3)' }}>{c.last_sync_status || '—'}</div></div>
                </div>
              </div>
            </Card>
          )
        })}
      </div>
    </>
  )
}
