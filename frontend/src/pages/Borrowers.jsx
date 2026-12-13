import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ban, Plus, Search, Smartphone, Upload, Users } from 'lucide-react'
import { api } from '../api'
import { useApi } from '../hooks'
import { BUCKET_LABELS, LANGUAGE_LABELS, PRODUCT_LABELS, money, relative } from '../format'
import { Badge, Card, DpdBadge, Drawer, Empty, ErrorBox, OutcomeBadge, SkeletonRows, useToast } from '../components/ui'

const STATUS_TONE = { overdue: 'rose', promised: 'teal', plan: 'indigo', disputed: 'amber', hardship: 'indigo', paid: 'green', current: 'sky' }

function AddBorrower({ open, onClose, onDone }) {
  const toast = useToast()
  const blank = { name: '', phone: '+91', date_of_birth: '', language: 'en', city: '', product: 'credit_card', amount_due: '', late_fee: '0', due_date: '' }
  const [f, setF] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [csv, setCsv] = useState(null)
  const fileRef = useRef(null)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  async function save() {
    setBusy(true); setErr(null)
    try {
      const b = await api.addBorrower(f)
      toast(`Added ${b.name}`)
      setF(blank)
      onDone(b)
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  async function upload(file) {
    if (!file) return
    setBusy(true); setErr(null)
    try {
      const r = await api.uploadCsv(file)
      setCsv(r)
      toast(`Imported ${r.created} borrower(s)`)
      onDone()
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <Drawer open={open} onClose={onClose} title="Add borrowers" footer={
      <><button className="btn ghost" onClick={onClose}>Close</button><button className="btn primary" disabled={busy || !f.name || !f.phone || !f.amount_due || !f.due_date} onClick={save}><Plus />Add borrower</button></>
    }>
      <ErrorBox error={err} />
      <div className="drop" onClick={() => fileRef.current?.click()}>
        <Upload size={20} /><div className="mt-8"><b>Upload a CSV</b> from the lender</div>
        <div className="tiny dim mt-8">Columns: name, phone, date_of_birth, language, city, product, amount_due, late_fee, due_date</div>
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => upload(e.target.files?.[0])} />
      </div>
      {csv && (
        <div className="small">
          <Badge tone="green">{csv.created} created</Badge>
          {csv.errors?.length > 0 && <div className="col mt-8 gap-4">{csv.errors.slice(0, 8).map((e) => <div key={e} className="dim">{e}</div>)}</div>}
        </div>
      )}
      <div className="row dim small"><span style={{ flex: 1, height: 1, background: 'var(--line)' }} />or add one<span style={{ flex: 1, height: 1, background: 'var(--line)' }} /></div>
      <div className="field"><label>Full name</label><input className="input" value={f.name} onChange={set('name')} /></div>
      <div className="grid g-2" style={{ gap: 12 }}>
        <div className="field"><label>Phone</label><input className="input mono" value={f.phone} onChange={set('phone')} /></div>
        <div className="field"><label>Date of birth</label><input className="input" type="date" value={f.date_of_birth} onChange={set('date_of_birth')} /><span className="hint">Used for the identity check</span></div>
        <div className="field"><label>Language</label>
          <select className="select" value={f.language} onChange={set('language')}>{Object.entries(LANGUAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label>City</label><input className="input" value={f.city} onChange={set('city')} /></div>
        <div className="field"><label>Product</label>
          <select className="select" value={f.product} onChange={set('product')}>{Object.entries(PRODUCT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label>Due date</label><input className="input" type="date" value={f.due_date} onChange={set('due_date')} /></div>
        <div className="field"><label>Amount due</label><input className="input mono" inputMode="decimal" value={f.amount_due} onChange={set('amount_due')} /></div>
        <div className="field"><label>Late fee</label><input className="input mono" inputMode="decimal" value={f.late_fee} onChange={set('late_fee')} /></div>
      </div>
    </Drawer>
  )
}

export default function Borrowers() {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [bucket, setBucket] = useState('')
  const [product, setProduct] = useState('')
  const [adding, setAdding] = useState(false)
  const { data, error, loading, reload } = useApi(() => api.borrowers({ bucket, product }), [bucket, product])

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (data || []).filter((b) => !s || b.name.toLowerCase().includes(s) || b.phone.includes(s) || (b.city || '').toLowerCase().includes(s))
  }, [data, q])

  const total = rows.reduce((a, b) => a + Number(b.total_due || 0), 0)

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Portfolio</h1>
          <p className="page-sub">{rows.length} borrowers · {money(total, { compact: true })} due across cards, loans and other dues.</p>
        </div>
        <div className="actions">
          <button className="btn primary" onClick={() => setAdding(true)}><Plus />Add borrowers</button>
        </div>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <Card>
        <div className="row wrap" style={{ padding: 16, gap: 12 }}>
          <div className="search" style={{ flex: 1, minWidth: 220 }}><Search /><input className="input" placeholder="Search name, phone or city" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <select className="select" style={{ width: 170 }} value={bucket} onChange={(e) => setBucket(e.target.value)}>
            <option value="">All buckets</option>{Object.entries(BUCKET_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select className="select" style={{ width: 200 }} value={product} onChange={(e) => setProduct(e.target.value)}>
            <option value="">All products</option>{Object.entries(PRODUCT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        {loading && !data ? <SkeletonRows rows={8} /> : !rows.length ? <Empty icon={Users} title="No borrowers match" /> : (
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Borrower</th><th>Products</th><th className="num">Total due</th><th>Days past due</th><th>Status</th><th>Last call</th><th>Next call</th></tr></thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id} className="clickable" onClick={() => nav(`/borrowers/${b.id}`)}>
                    <td>
                      <div className="row gap-6">
                        <span className="cell-main">{b.name}</span>
                        {b.live_dial && <Badge tone="teal" icon={Smartphone}>Real phone</Badge>}
                        {b.do_not_call && <Badge tone="rose" icon={Ban}>Do not call</Badge>}
                      </div>
                      <div className="cell-sub">{b.phone} · {b.city} · {b.language_label || LANGUAGE_LABELS[b.language]}</div>
                    </td>
                    <td><div className="row wrap gap-4">{(b.product_labels || b.products || []).map((p) => <Badge key={p} tone="outline">{PRODUCT_LABELS[p] || p}</Badge>)}</div></td>
                    <td className="num">{money(b.total_due)}</td>
                    <td><DpdBadge dpd={b.max_dpd} /></td>
                    <td><Badge tone={STATUS_TONE[b.status] || ''}>{b.status ? b.status[0].toUpperCase() + b.status.slice(1) : '—'}</Badge></td>
                    <td>{b.last_call ? <><OutcomeBadge outcome={b.last_call.outcome} label={b.last_call.outcome_label} /><div className="cell-sub">{relative(b.last_call.ended_at)}</div></> : <span className="dim">—</span>}</td>
                    <td>{b.next_call ? <><div className="small">{b.next_call.purpose_label}</div><div className="cell-sub">{relative(b.next_call.scheduled_for)}</div></> : <span className="dim">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <AddBorrower open={adding} onClose={() => setAdding(false)} onDone={(b) => { reload(true); if (b?.id) nav(`/borrowers/${b.id}`) }} />
    </>
  )
}
