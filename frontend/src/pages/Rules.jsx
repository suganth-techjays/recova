import { useEffect, useState } from 'react'
import { Calculator, Clock, Globe, Hand, HeartHandshake, Lock, Save, Scale } from 'lucide-react'
import { api } from '../api'
import { useApi } from '../hooks'
import { configure } from '../format'
import { Card, ErrorBox, Skeleton, Toggle, useToast } from '../components/ui'
import { useMeta } from '../components/Layout'

const GROUPS = [
  {
    title: 'Market', icon: Globe, tone: ['var(--sky-bg)', 'var(--sky)'],
    desc: 'Who the agent speaks for, and the currency and time zone every rule is evaluated in.',
    fields: [
      { key: 'lender_name', label: 'Lender name', type: 'text', hint: 'Said in the opening line.' },
      { key: 'agent_name', label: 'Agent name', type: 'text', hint: 'The AI introduces itself with this name.' },
      { key: 'currency', label: 'Currency', type: 'select', options: ['INR', 'USD', 'GBP', 'EUR', 'AED', 'SGD', 'IDR', 'PHP'] },
      { key: 'time_zone', label: 'Time zone', type: 'select', options: ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Jakarta', 'Asia/Manila', 'Europe/London', 'America/New_York', 'America/Los_Angeles'] },
    ],
  },
  {
    title: 'Contact rules', icon: Clock, tone: ['var(--teal-bg)', 'var(--teal)'],
    desc: 'Checked before every dial and on every planned call. A call outside these rules is never placed.',
    fields: [
      { key: 'call_window_start', label: 'Calling hours start', type: 'time' },
      { key: 'call_window_end', label: 'Calling hours end', type: 'time' },
      { key: 'max_attempts_per_day', label: 'Attempts per borrower per day', type: 'number', min: 1 },
      { key: 'max_attempts_per_week', label: 'Attempts per borrower per week', type: 'number', min: 1 },
      { key: 'max_verification_attempts', label: 'Identity check attempts', type: 'number', min: 1, hint: 'After this, the agent ends the call without disclosing anything.' },
      { key: 'max_call_minutes', label: 'Maximum call length (minutes)', type: 'number', min: 1 },
    ],
  },
  {
    title: 'Offer limits', icon: Scale, tone: ['var(--indigo-bg)', '#a5b4fc'],
    desc: 'Every offer goes through check_offer. The agent can only propose plans that pass.',
    fields: [
      { key: 'max_instalments', label: 'Maximum instalments', type: 'number', min: 1 },
      { key: 'min_upfront_pct', label: 'Minimum first payment (%)', type: 'number', min: 0, max: 100 },
      { key: 'max_promise_days', label: 'Promise-to-pay window (days)', type: 'number', min: 1 },
      { key: 'allow_late_fee_waiver', label: 'Allow a one-time late fee waiver', type: 'bool' },
    ],
  },
  {
    title: 'Hardship relief', icon: HeartHandshake, tone: ['var(--amber-bg)', 'var(--amber)'],
    desc: 'Pre-approved relief the agent can offer on the call when a borrower reports job loss, illness or similar. Anything beyond it goes to a supervisor.',
    fields: [
      { key: 'hardship_max_instalments', label: 'Maximum hardship instalments', type: 'number', min: 1 },
      { key: 'hardship_min_upfront_pct', label: 'Minimum first payment (%)', type: 'number', min: 0, max: 100 },
      { key: 'hardship_max_deferral_days', label: 'Maximum due-date deferral (days)', type: 'number', min: 0 },
    ],
  },
]

GROUPS.push(
  {
    title: 'Human oversight', icon: Hand, tone: ['var(--amber-bg)', 'var(--amber)'],
    desc: 'When the agent must stop and ask a supervisor. The borrower waits on a short hold; if nobody answers in time, a priority human callback is booked.',
    fields: [
      { key: 'approval_required_beyond_policy', label: 'Ask a supervisor before any offer beyond policy', type: 'bool' },
      { key: 'approval_required_for_waiver', label: 'Ask a supervisor before waiving a late fee', type: 'bool' },
      { key: 'handoff_on_vulnerability', label: 'Hand off vulnerable borrowers (illness, bereavement, distress)', type: 'bool' },
      { key: 'handoff_on_request', label: 'Hand off when the borrower asks for a person', type: 'bool' },
      { key: 'supervisor_wait_seconds', label: 'Maximum hold while a supervisor decides (seconds)', type: 'number', min: 10, max: 180 },
    ],
  },
  {
    title: 'ROI assumptions', icon: Calculator, tone: ['var(--green-bg)', 'var(--green)'],
    desc: 'Estimates used only on the Impact page. Everything else there is measured from real calls.',
    fields: [
      { key: 'ai_cost_per_min', label: 'Gemini Live cost per minute', type: 'number', min: 0, step: '0.01' },
      { key: 'telephony_cost_per_min', label: 'Telephony cost per minute', type: 'number', min: 0, step: '0.01' },
      { key: 'human_cost_per_call', label: 'Human agent cost per call', type: 'number', min: 0, step: '0.01' },
    ],
  },
)

const hhmm = (v) => (v || '').slice(0, 5)

export default function Rules() {
  const toast = useToast()
  const meta = useMeta()
  const { data, error, loading, reload } = useApi(() => api.policy(), [])
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState(null)

  useEffect(() => { if (data) setForm(data) }, [data])
  const has = (k) => data && Object.prototype.hasOwnProperty.call(data, k)
  const dirty = form && data && GROUPS.some((g) => g.fields.some((f) => has(f.key) && String(form[f.key]) !== String(data[f.key])))

  async function save() {
    setSaving(true); setSaveErr(null)
    const payload = {}
    GROUPS.forEach((g) => g.fields.forEach((f) => {
      if (!has(f.key)) return
      let v = form[f.key]
      if (f.type === 'number') v = Number(v)
      if (f.type === 'time') v = hhmm(v)
      payload[f.key] = v
    }))
    try {
      const p = await api.savePolicy(payload)
      setForm(p)
      configure(p)
      meta.setMeta?.((m) => ({ ...m, lender_name: p.lender_name, agent_name: p.agent_name, currency: p.currency, time_zone: p.time_zone }))
      reload(true)
      toast('Rules saved. They apply to the next call and the next plan.')
    } catch (e) { setSaveErr(e.message) } finally { setSaving(false) }
  }

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Rules</h1>
          <p className="page-sub">The lender's policy. These are console settings, not prompts.</p>
        </div>
        <div className="actions">
          <button className="btn primary" onClick={save} disabled={!dirty || saving}><Save />{saving ? 'Saving…' : 'Save rules'}</button>
        </div>
      </div>
      <div className="code-banner"><Lock /><div><b>Enforced in code, outside the model.</b> Gemini proposes; these rules decide. The agent cannot talk its way past a limit, and every blocked attempt is logged.</div></div>
      <div className="mt-16"><ErrorBox error={error || saveErr} onRetry={error ? reload : undefined} /></div>
      {loading && !form ? <div className="grid g-2 mt-16"><Skeleton h={260} /><Skeleton h={260} /><Skeleton h={260} /><Skeleton h={260} /></div> : form && (
        <div className="grid g-2 mt-16">
          {GROUPS.map((g) => (
            <Card key={g.title}>
              <div className="card-body" style={{ paddingTop: 18 }}>
                <div className="rule-group-head">
                  <div className="rule-icon" style={{ background: g.tone[0], color: g.tone[1] }}><g.icon /></div>
                  <div><div style={{ fontWeight: 650 }}>{g.title}</div><div className="small muted">{g.desc}</div></div>
                </div>
                {!g.fields.some((f) => has(f.key)) && <div className="small dim mt-16">These settings appear once the server supports them.</div>}
                <div className="rule-grid">
                  {g.fields.filter((f) => has(f.key)).map((f) => (
                    <div key={f.key} className="field" style={f.type === 'bool' ? { gridColumn: '1 / -1' } : undefined}>
                      {f.type === 'bool' ? (
                        <div className="row"><Toggle on={!!form[f.key]} onChange={(v) => set(f.key, v)} label={f.label} /><span>{f.label}</span></div>
                      ) : (
                        <>
                          <label>{f.label}</label>
                          {f.type === 'select' ? (
                            <select className="select" value={form[f.key] || ''} onChange={(e) => set(f.key, e.target.value)}>
                              {[...new Set([form[f.key], ...f.options])].filter(Boolean).map((o) => <option key={o} value={o}>{o}</option>)}
                            </select>
                          ) : (
                            <input className={`input ${f.type !== 'text' ? 'mono' : ''}`} type={f.type} min={f.min} max={f.max} step={f.step}
                              value={f.type === 'time' ? hhmm(form[f.key]) : form[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
                          )}
                        </>
                      )}
                      {f.hint && <span className="hint">{f.hint}</span>}
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  )
}
