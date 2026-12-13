import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  ArrowUpRight, Bot, Gauge, Languages, PiggyBank, Scissors, SlidersHorizontal, Target, TrendingUp, UserRound, Wallet,
} from 'lucide-react'
import { api } from '../api'
import { useApi } from '../hooks'
import { money, num } from '../format'
import { Badge, Card, CountUp, ErrorBox, Skeleton } from '../components/ui'
import { BarList } from '../components/charts'
import { latTone } from '../components/calls'
import NotReady from '../components/NotReady'

function Metric({ icon: Icon, label, value, sub, tone }) {
  return (
    <div className="card kpi">
      <div className="kpi-label"><Icon />{label}</div>
      <div className="kpi-value" style={tone ? { color: tone } : undefined}>{value}</div>
      {sub && <div className="kpi-foot">{sub}</div>}
    </div>
  )
}

export default function Impact() {
  const { data, error, loading, reload } = useApi(() => api.impact(), [])
  const missing = error && /not found|404/i.test(error)
  const m = data?.metrics || {}
  const a = data?.assumptions || {}
  const scale = (data?.scale || []).map((r) => ({
    ...r, label: `${num(r.accounts_per_month)} / mo`, ai: Number(r.ai_cost), human: Number(r.human_cost), saved: Number(r.savings),
  }))

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Impact &amp; ROI</h1>
          <p className="page-sub">Computed from this lender's real calls: what each resolved account costs with the AI agent versus a human calling floor, and what that means at scale.</p>
        </div>
        <div className="actions">
          <Link to="/rules" className="btn"><SlidersHorizontal />Edit assumptions</Link>
        </div>
      </div>
      {missing ? <Card><NotReady what="Impact and ROI" /></Card> : (
        <>
          <ErrorBox error={!missing ? error : null} onRetry={reload} />
          {loading && !data ? <div className="grid g-3"><Skeleton h={220} /><Skeleton h={220} /><Skeleton h={220} /></div> : data && (
            <>
              <div className="grid g-main">
                <Card glow>
                  <div className="card-body" style={{ paddingTop: 20 }}>
                    <div className="small dim">Cost per resolved account</div>
                    <div className="vs mt-16">
                      <div className="vs-col ai">
                        <div className="row gap-6 small"><Bot size={15} color="#2dd4bf" />Recova AI agent</div>
                        <div className="hero-metric grad-text mt-8"><CountUp value={Number(m.cost_per_resolved) || 0} format={(n) => money(n, { decimals: 2 })} /></div>
                        <div className="tiny dim">{money(m.cost_per_call, { decimals: 2 })} per call · AI + telephony</div>
                      </div>
                      <div className="vs-x">VS</div>
                      <div className="vs-col">
                        <div className="row gap-6 small"><UserRound size={15} />Human calling floor</div>
                        <div className="hero-metric mt-8" style={{ color: 'var(--text-2)' }}>{money(m.human_cost_per_resolved, { decimals: 2 })}</div>
                        <div className="tiny dim">{money(a.human_cost_per_call, { decimals: 2 })} per call (assumption)</div>
                      </div>
                    </div>
                    <div className="row wrap mt-16 gap-16">
                      <div><div className="hero-metric" style={{ color: 'var(--green)' }}><CountUp value={m.savings_pct || 0} format={(n) => `${Math.round(n)}%`} /></div><div className="small dim">lower cost per resolution</div></div>
                      <div><div className="hero-metric"><CountUp value={m.roi_multiple || 0} format={(n) => `${Math.round(n)}×`} /></div><div className="small dim">recovered per rupee of AI spend</div></div>
                    </div>
                  </div>
                </Card>
                <Card title="Where it lands" icon={Wallet}>
                  <div className="col" style={{ gap: 14 }}>
                    <div><div className="tiny dim">Recovered and promised</div><div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.03em' }}>{money(m.recovered_amount, { compact: true })}</div></div>
                    <div className="row">
                      <div style={{ flex: 1 }}><div className="tiny dim">AI spend so far</div><div className="mono" style={{ fontSize: 18 }}>{money(m.ai_cost_total, { decimals: 2 })}</div></div>
                      <div style={{ flex: 1 }}><div className="tiny dim">Call minutes</div><div className="mono" style={{ fontSize: 18 }}>{m.minutes}</div></div>
                    </div>
                    <div className="row">
                      <div style={{ flex: 1 }}><div className="tiny dim">Calls / connected</div><div className="mono" style={{ fontSize: 18 }}>{num(m.calls)} / {num(m.connected)}</div></div>
                      <div style={{ flex: 1 }}><div className="tiny dim">Avg handle time</div><div className="mono" style={{ fontSize: 18 }}>{m.avg_handle_time_s ? `${Math.floor(m.avg_handle_time_s / 60)}m ${m.avg_handle_time_s % 60}s` : '—'}</div></div>
                    </div>
                  </div>
                </Card>
              </div>

              <div className="grid g-6 mt-16">
                <Metric icon={Target} label="First-contact resolution" value={`${m.first_contact_resolution ?? '—'}%`} sub="resolved on the first connected call" />
                <Metric icon={PiggyBank} label="Promise rate" value={`${m.promise_rate ?? '—'}%`} sub="of verified calls" />
                <Metric icon={Bot} label="Resolved without a human" value={`${m.resolved_without_human_pct ?? '—'}%`} sub={`hand-off rate ${m.handoff_rate ?? '—'}%`} />
                <Metric icon={Gauge} label="Median latency" value={<span className={`lat ${latTone(m.median_latency_ms)}`}>{m.median_latency_ms ?? '—'} ms</span>} sub={`p90 ${m.p90_latency_ms ?? '—'} ms`} />
                <Metric icon={Scissors} label="Interruptions handled" value={num(m.interruptions_handled)} sub="borrower barge-ins" />
                <Metric icon={Languages} label="Languages" value={(m.languages || []).length} sub={(m.languages || []).slice(0, 3).map((l) => l.language).join(', ')} />
              </div>

              <div className="grid g-main mt-16">
                <Card title="At scale: monthly cost" icon={TrendingUp}>
                  {scale.length ? (
                    <>
                      <ResponsiveContainer width="100%" height={260}>
                        <BarChart data={scale} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                          <CartesianGrid stroke="rgba(148,163,184,0.08)" vertical={false} />
                          <XAxis dataKey="label" stroke="#6b7690" fontSize={11} tickLine={false} axisLine={false} />
                          <YAxis stroke="#6b7690" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => money(v, { compact: true })} width={70} />
                          <Tooltip cursor={{ fill: 'rgba(148,163,184,0.06)' }} contentStyle={{ background: '#141925', border: '1px solid rgba(148,163,184,0.2)', borderRadius: 10 }} formatter={(v) => money(v)} />
                          <Legend wrapperStyle={{ fontSize: 12 }} />
                          <Bar isAnimationActive={false} dataKey="human" name="Human floor" fill="rgba(148,163,184,0.45)" radius={[5, 5, 0, 0]} />
                          <Bar isAnimationActive={false} dataKey="ai" name="Recova AI" fill="#2dd4bf" radius={[5, 5, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                      <div className="table-wrap mt-8">
                        <table className="t">
                          <thead><tr><th>Accounts a month</th><th className="num">Recova AI</th><th className="num">Human floor</th><th className="num">Saved</th></tr></thead>
                          <tbody>{scale.map((r) => (
                            <tr key={r.accounts_per_month}><td className="mono">{num(r.accounts_per_month)}</td><td className="num" style={{ color: 'var(--teal)' }}>{money(r.ai_cost)}</td><td className="num">{money(r.human_cost)}</td><td className="num" style={{ color: 'var(--green)' }}>{money(r.savings)}</td></tr>
                          ))}</tbody>
                        </table>
                      </div>
                    </>
                  ) : <div className="dim small">No scale projection yet.</div>}
                </Card>
                <div className="col" style={{ gap: 16 }}>
                  <Card title="Languages on calls" icon={Languages}>
                    {(m.languages || []).length ? <BarList data={m.languages.map((l) => ({ label: l.language, value: l.calls }))} format={(v) => `${v} calls`} /> : <div className="dim small">No language data yet.</div>}
                  </Card>
                  <Card title="Editable assumptions" icon={SlidersHorizontal} actions={<Link to="/rules" className="btn ghost sm">Rules<ArrowUpRight /></Link>}>
                    <div className="assume">
                      <div><b>{money(a.ai_cost_per_min, { decimals: 2 })}</b><span>Gemini Live per minute</span></div>
                      <div><b>{money(a.telephony_cost_per_min, { decimals: 2 })}</b><span>Telephony per minute</span></div>
                      <div><b>{money(a.human_cost_per_call, { decimals: 2 })}</b><span>Human cost per call</span></div>
                      {a.human_calls_per_agent_day && <div><b>{a.human_calls_per_agent_day}</b><span>Human calls per agent a day</span></div>}
                      {a.ai_concurrent_lines && <div><b>{a.ai_concurrent_lines}</b><span>Concurrent AI lines</span></div>}
                    </div>
                    <div className="tiny dim mt-8"><Badge tone="amber">Assumptions</Badge> These are estimates set by the lender, not measured. Everything else on this page comes from real calls.</div>
                  </Card>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}
