import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Search, Sparkles } from 'lucide-react'
import { api } from '../api'
import { Badge, Card, Empty, ErrorBox, SkeletonRows } from '../components/ui'
import NotReady from '../components/NotReady'

export default function Knowledge() {
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [missing, setMissing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  const [cat, setCat] = useState('')

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(t)
  }, [q])

  useEffect(() => {
    let alive = true
    api.knowledge(debounced).then((d) => { if (alive) { setData(d); setError(null); setMissing(false) } })
      .catch((e) => { if (alive) { if (e.status === 404) setMissing(true); else setError(e.message) } })
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [debounced])

  const categories = useMemo(() => [...new Set((data || []).map((a) => a.category))], [data])
  const shown = useMemo(() => (data || []).filter((a) => !cat || a.category === cat), [data, cat])
  const current = useMemo(() => shown.find((a) => a.id === openId) || shown[0], [shown, openId])

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Knowledge</h1>
          <p className="page-sub">The lender's fee schedule, policies and FAQs. The agent answers questions by searching these articles with <span className="mono">search_knowledge</span> and cites them, so answers are grounded in the lender's own documents.</p>
        </div>
      </div>
      <ErrorBox error={error} />
      {missing ? <Card><NotReady what="The knowledge base" /></Card> : (
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 420px) minmax(0, 1fr)' }}>
          <Card>
            <div style={{ padding: 16 }}>
              <div className="search"><Search /><input className="input" placeholder="Search like a borrower would ask: “why late fee?”" value={q} onChange={(e) => setQ(e.target.value)} /></div>
              {categories.length > 0 && (
                <div className="row wrap gap-6 mt-8">
                  {['', ...categories].map((c) => (
                    <button key={c || 'all'} type="button" className={`badge ${cat === c ? 'sky' : 'outline'}`} style={{ cursor: 'pointer' }} onClick={() => setCat(c)}>{c || 'All'}</button>
                  ))}
                </div>
              )}
            </div>
            <div className="col" style={{ padding: '0 16px 16px', gap: 8 }}>
              {loading && !data ? <SkeletonRows rows={6} h={56} /> : !shown.length ? <Empty icon={BookOpen} title="No articles match" /> : shown.map((a) => (
                <div key={a.id} className={`kb-item ${current?.id === a.id ? 'on' : ''}`} onClick={() => setOpenId(a.id)}>
                  <div className="row gap-6">
                    <b style={{ fontSize: 13.5 }}>{a.title}</b>
                    <span className="spacer" />
                    {a.score !== null && a.score !== undefined && <span className="mono tiny" style={{ color: 'var(--sky)' }}>{Math.round(a.score * 100)}% match</span>}
                  </div>
                  <div className="row gap-6 mt-8 wrap">
                    <Badge tone="sky">{a.category}</Badge>
                    {a.uses > 0 && <span className="tiny dim">cited on {a.uses} call{a.uses === 1 ? '' : 's'}</span>}
                  </div>
                </div>
              ))}
            </div>
          </Card>
          <Card title={current?.title || 'Article'} icon={BookOpen} actions={current?.uses ? <Badge tone="teal" icon={Sparkles}>Cited on {current.uses} calls</Badge> : null}>
            {!current ? <Empty icon={BookOpen} title="Select an article" /> : (
              <>
                <div className="row wrap gap-6" style={{ marginBottom: 14 }}>
                  <Badge tone="sky">{current.category}</Badge>
                  {(current.tags || []).map((t) => <Badge key={t} tone="outline">{t}</Badge>)}
                </div>
                <div className="kb-body">{current.body}</div>
              </>
            )}
          </Card>
        </div>
      )}
    </>
  )
}
