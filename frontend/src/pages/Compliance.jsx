import { Ban, CheckCheck, ListChecks, ShieldAlert, ShieldCheck, TrendingUp } from 'lucide-react'
import { api } from '../api'
import { useApi, useLiveRefresh } from '../hooks'
import { Badge, Card, CountUp, Empty, ErrorBox, ScoreRing, Skeleton, SkeletonRows } from '../components/ui'
import { BarList, ScoreTrend } from '../components/charts'
import { CallTable } from '../components/calls'

export default function Compliance() {
  const { data, error, loading, reload } = useApi(() => api.compliance(), [], { interval: 30000 })
  useLiveRefresh(reload, (m) => m.type === 'call.qa', 800)
  const daily = (data?.daily || []).filter((d) => d.calls > 0)

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Compliance</h1>
          <p className="page-sub">After every call, Gemini scores the transcript and tool log against the lender's checklist. Checks that can be proven from the tool log are decided in code, not by the model.</p>
        </div>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <div className="grid g-main-r">
        <Card glow>
          <div className="card-body" style={{ paddingTop: 20 }}>
            <div className="row" style={{ gap: 22, alignItems: 'center' }}>
              <ScoreRing value={data?.avg_score ?? null} size={150} stroke={12} label="average score" />
              <div className="col" style={{ gap: 14 }}>
                <div><div className="kpi-value">{data ? <CountUp value={data.calls_scored} /> : <Skeleton h={28} w={60} />}</div><div className="small dim">calls scored, every one</div></div>
                <div><div className="kpi-value" style={{ color: 'var(--green)' }}>{data ? <CountUp value={data.perfect_calls} /> : <Skeleton h={28} w={60} />}</div><div className="small dim">perfect calls</div></div>
                <Badge tone="indigo" icon={ShieldCheck}>Not a sample: 100% coverage</Badge>
              </div>
            </div>
          </div>
        </Card>
        <Card title="Score trend" icon={TrendingUp}>
          {!data ? <Skeleton h={220} /> : daily.length ? <ScoreTrend data={daily} /> : <Empty title="No scored calls yet" />}
        </Card>
      </div>

      <div className="grid g-2 mt-16">
        <Card title="Pass rate by check" icon={ListChecks}>
          {!data ? <SkeletonRows rows={6} h={20} /> : (
            <div className="col" style={{ gap: 14 }}>
              {(data.checks || []).map((c) => (
                <div key={c.key}>
                  <div className="row small"><span style={{ fontWeight: 550 }}>{c.label}</span><span className="spacer" />
                    {c.failed > 0 ? <Badge tone="rose">{c.failed} failed</Badge> : <Badge tone="green" icon={CheckCheck}>clean</Badge>}
                    <span className="mono" style={{ width: 44, textAlign: 'right' }}>{c.pass_rate}%</span>
                  </div>
                  <div className="barlist-track mt-8"><div className="barlist-fill" style={{ width: `${c.pass_rate}%`, background: c.pass_rate >= 95 ? 'linear-gradient(90deg,#2dd4bf,#34d399)' : c.pass_rate >= 80 ? '#fbbf24' : '#fb7185' }} /></div>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Blocked by the rules before dialling" icon={Ban}>
          {!data ? <SkeletonRows rows={4} h={20} /> : !(data.guardrail_blocks || []).length ? (
            <Empty icon={ShieldCheck} title="No contact attempts blocked yet">When a plan proposes a call outside calling hours, past an attempt cap or without consent, it shows here.</Empty>
          ) : (
            <BarList data={data.guardrail_blocks.map((g) => ({ label: g.rule, value: g.count }))} colors={['#fb7185', '#fbbf24', '#f472b6', '#fb923c']} />
          )}
          <div className="small dim mt-16">These are deterministic checks in code: calling hours, daily and weekly attempt caps, consent, do-not-call and one call at a time.</div>
        </Card>
      </div>

      <Card className="mt-16" title="Calls with a failed check" icon={ShieldAlert}>
        {!data ? <SkeletonRows rows={4} /> : (data.flagged || []).length ? <CallTable calls={data.flagged} /> : <Empty icon={ShieldCheck} title="No flagged calls" />}
      </Card>
      {loading && !data && null}
    </>
  )
}
