import { useState } from 'react'
import { Lightbulb, Languages, MessageCircleQuestion, Smile, Sparkles, TrendingUp } from 'lucide-react'
import { api } from '../api'
import { useApi } from '../hooks'
import { dateTime, relative } from '../format'
import { Badge, Card, Empty, ErrorBox, Skeleton, useToast } from '../components/ui'
import { BarList, Donut } from '../components/charts'
import NotReady from '../components/NotReady'

export default function Insights() {
  const toast = useToast()
  const { data, error, loading, reload, setData } = useApi(() => api.insights(), [])
  const [busy, setBusy] = useState(false)
  const missing = error && /not found|404/i.test(error)

  async function regenerate() {
    setBusy(true)
    try {
      setData(await api.regenerateInsights())
      toast('Insights refreshed by Gemini')
    } catch (e) { toast(e.message, 'err') } finally { setBusy(false) }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Insights</h1>
          <p className="page-sub">Gemini reads every call and tells the lender why people are not paying, what they ask most, and what to change in the product or process.</p>
        </div>
        <div className="actions">
          {data && <span className="pill">{data.calls_analysed} calls · {relative(data.generated_at)}</span>}
          <button className="btn primary" onClick={regenerate} disabled={busy || missing}><Sparkles />{busy ? 'Analysing…' : 'Regenerate with Gemini'}</button>
        </div>
      </div>
      {missing ? <Card><NotReady what="Insights" /></Card> : (
        <>
          <ErrorBox error={error} onRetry={reload} />
          {busy && (
            <div className="card glow"><div className="thinking">
              <div className="thinking-dots"><i /><i /><i /></div>
              <div style={{ fontWeight: 650 }}>Gemini is reading every transcript</div>
              <div className="small dim">Grouping reasons, questions and sentiment. Usually 20 to 40 seconds.</div>
            </div></div>
          )}
          {loading && !data ? <Skeleton h={300} /> : !data && !busy ? (
            <Card><Empty icon={Lightbulb} title="No insights yet"><button className="btn primary sm mt-8" onClick={regenerate}><Sparkles />Generate now</button></Empty></Card>
          ) : data && !busy && (
            <>
              <Card glow>
                <div className="card-body" style={{ paddingTop: 20 }}>
                  <div className="row gap-6"><Sparkles size={16} color="#2dd4bf" /><span className="small dim">Headline · {data.model} · {dateTime(data.generated_at)}</span></div>
                  <div style={{ fontSize: 21, fontWeight: 700, letterSpacing: '-0.02em', marginTop: 10, lineHeight: 1.35 }}>{data.headline}</div>
                </div>
              </Card>

              <div className="row mt-24" style={{ marginBottom: 12 }}><h3 style={{ margin: 0, fontSize: 15 }}>Themes</h3><Badge>{data.themes?.length || 0}</Badge></div>
              <div className="grid g-3">
                {(data.themes || []).map((t) => (
                  <div key={t.theme} className="theme-card fade-in">
                    <div className="row"><b style={{ fontSize: 15 }}>{t.theme}</b><span className="spacer" /><span className="theme-share grad-text">{t.share_pct}%</span></div>
                    <div className="tiny dim">{t.calls} calls</div>
                    {t.example_quote && <div className="quote">“{t.example_quote}”</div>}
                    {t.recommendation && <div className="insight-guidance"><Lightbulb /><div>{t.recommendation}</div></div>}
                  </div>
                ))}
              </div>

              <div className="grid g-3 mt-16">
                <Card title="Why borrowers are not paying" icon={TrendingUp}>
                  {(data.non_payment_reasons || []).length ? <BarList labelWidth={170} data={data.non_payment_reasons.map((r) => ({ label: r.reason, value: r.count }))} /> : <div className="dim small">No data.</div>}
                </Card>
                <Card title="Sentiment" icon={Smile}>
                  <Donut data={(data.sentiment_mix || []).map((s) => ({ label: s.sentiment, count: s.count }))} size={150} />
                </Card>
                <Card title="Languages" icon={Languages}>
                  <Donut data={(data.language_mix || []).map((s) => ({ label: s.language, count: s.count }))} size={150} />
                </Card>
              </div>

              <div className="grid g-2 mt-16">
                <Card title="What borrowers ask most" icon={MessageCircleQuestion}>
                  <div className="col" style={{ gap: 8 }}>
                    {(data.top_questions || []).map((q) => (
                      <div key={q.question} className="row" style={{ padding: '6px 0', borderBottom: '1px solid rgba(148,163,184,0.07)' }}>
                        <span style={{ flex: 1 }}>{q.question}</span><Badge tone="indigo">{q.count}×</Badge>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Opportunities for the lender" icon={Lightbulb}>
                  <div className="col" style={{ gap: 10 }}>
                    {(data.opportunities || []).map((o, i) => (
                      <div key={i} className="insight-guidance"><Lightbulb /><div>{o}</div></div>
                    ))}
                  </div>
                </Card>
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}
