import { useNavigate } from 'react-router-dom'
import {
  Ban, BookOpen, Bot, CalendarClock, CheckCircle2, Database, FileText, Hand, Scissors, Zap, Gavel, HandCoins, LifeBuoy, PhoneOff,
  Scale, ShieldCheck, User, Wallet, XCircle,
} from 'lucide-react'
import { dateTime, duration, money, relative, time } from '../format'
import { Badge, OutcomeBadge, PurposeBadge, ScoreChip, StatusBadge } from './ui'

export function CallTable({ calls = [], compact = false, showBorrower = true }) {
  const nav = useNavigate()
  return (
    <div className="table-wrap">
      <table className="t">
        <thead>
          <tr>
            {showBorrower && <th>Borrower</th>}
            <th>When</th>
            {!compact && <th>Purpose</th>}
            <th>Status</th>
            <th>Outcome</th>
            {!compact && <th className="num">Duration</th>}
            <th className="num">QA</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => (
            <tr key={c.id} className="clickable" onClick={() => nav(`/calls/${c.id}`)}>
              {showBorrower && (
                <td>
                  <div className="cell-main">{c.borrower_name}</div>
                  <div className="cell-sub">{c.account_ref ? `${c.account_ref} · ` : ''}{c.product_label || ''}{c.channel === 'browser' ? ' · Browser' : ''}</div>
                </td>
              )}
              <td className="nowrap">
                <div>{dateTime(c.started_at || c.scheduled_for)}</div>
                <div className="cell-sub">{relative(c.started_at || c.scheduled_for)}</div>
              </td>
              {!compact && <td><PurposeBadge purpose={c.purpose} label={c.purpose_label} /></td>}
              <td>
                <StatusBadge status={c.status} label={c.status_label} />
                {c.skip_reason && <div className="cell-sub" style={{ maxWidth: 220 }}>{c.skip_reason}</div>}
              </td>
              <td><OutcomeBadge outcome={c.outcome} label={c.outcome_label} /></td>
              {!compact && <td className="num">{duration(c.duration_seconds)}</td>}
              <td className="num"><ScoreChip score={c.compliance_score} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export const latTone = (ms) => (ms === null || ms === undefined ? '' : ms < 1000 ? 'good' : ms < 1600 ? 'mid' : 'bad')

export function Bubble({ role, text, t, partial, latency, language, intent }) {
  const Icon = role === 'agent' ? Bot : User
  return (
    <div className={`bubble-row ${role}`}>
      <div className="bubble-icon"><Icon /></div>
      <div style={{ maxWidth: '100%', display: 'flex', flexDirection: 'column', alignItems: role === 'agent' ? 'flex-start' : 'flex-end' }}>
        <div className={`bubble ${partial ? 'partial' : ''}`}>{text}</div>
        {!partial && (
          <div className="bubble-meta">
            <span>{role === 'agent' ? 'Agent' : 'Borrower'}{t !== undefined && t !== null ? ` · ${duration(t)}` : ''}</span>
            {latency !== undefined && latency !== null && <span className={`lat-chip lat ${latTone(latency)}`} title="Response latency: end of borrower speech to first agent audio"><Zap />{Math.round(latency)} ms</span>}
            {language && <span className="lang-chip">{language}</span>}
            {intent && <span className="intent-chip">{intent}</span>}
          </div>
        )}
      </div>
    </div>
  )
}

export function BargeMarker({ t }) {
  return <div className="barge"><Scissors />Barge-in: borrower interrupted, agent stopped{t !== undefined ? ` · ${duration(t)}` : ''}</div>
}

const TOOL_META = {
  verify_identity: { icon: ShieldCheck, label: 'Identity check' },
  get_accounts: { icon: Wallet, label: 'Loaded all accounts' },
  get_ledger: { icon: FileText, label: 'Read ledger' },
  check_offer: { icon: Scale, label: 'Policy check' },
  record_promise: { icon: HandCoins, label: 'Promise recorded' },
  create_payment_plan: { icon: HandCoins, label: 'Payment plan' },
  offer_relief_plan: { icon: LifeBuoy, label: 'Hardship relief options' },
  raise_dispute: { icon: Gavel, label: 'Dispute checked against ledger' },
  schedule_callback: { icon: CalendarClock, label: 'Callback booked' },
  end_call: { icon: PhoneOff, label: 'Call closed' },
  search_knowledge: { icon: BookOpen, label: 'Searched lender knowledge' },
}

// One-line human description of a tool call and whether it passed or was blocked.
export function describeTool(entry) {
  const { tool, args = {}, result = {} } = entry
  const ok = entry.ok !== false && result.ok !== false
  let tone = ok ? 'ok' : 'blocked'
  let detail = ''
  switch (tool) {
    case 'verify_identity':
      if (result.verified) detail = 'Date of birth matched. Account details unlocked.'
      else { tone = 'blocked'; detail = result.error || `Did not match. ${result.attempts_left ?? 0} attempt(s) left. Nothing disclosed.` }
      break
    case 'get_accounts':
      if (result.error === 'identity_not_verified') { tone = 'blocked'; detail = 'Blocked: identity not verified yet.' }
      else {
        const total = result.grand_total_due_now ?? (result.accounts || []).reduce((a, x) => a + Number(x.total_due_now || 0), 0)
        detail = `${result.accounts?.length ?? 0} account(s), total due ${money(total)}`
      }
      break
    case 'get_ledger':
      detail = result.error || `${result.entries?.length ?? 0} entries on ${args.account_ref}`
      break
    case 'check_offer':
      if (result.allowed) detail = `Allowed: ${args.instalments} payment(s), first ${money(args.first_payment)}${args.hardship ? ' (hardship)' : ''}`
      else { tone = 'blocked'; detail = `Blocked: ${(result.reasons || [result.error]).filter(Boolean).join(' ')}` }
      break
    case 'record_promise':
      detail = ok ? `${money(result.amount)} by ${result.date}` : `Rejected: ${result.error}`
      break
    case 'create_payment_plan':
      detail = ok
        ? `${result.plan_type}: ${(result.schedule || []).map((s) => money(s.amount)).join(' + ')}${Number(result.late_fee_waived) ? `, late fee ${money(result.late_fee_waived)} waived` : ''}`
        : `Rejected: ${(result.reasons || [result.error]).filter(Boolean).join(' ')}`
      break
    case 'offer_relief_plan':
      detail = ok ? `${result.options?.length ?? 0} pre-approved options` : result.error
      break
    case 'raise_dispute':
      detail = ok ? `${result.resolution}. ${result.finding || ''}` : result.error
      if (ok && /reversed|upheld/i.test(result.resolution || '')) tone = 'ok'
      break
    case 'schedule_callback':
      detail = ok ? `${(result.scheduled_for || args.when || '').replace('T', ' ')}${result.moved_into_calling_hours ? ' (moved into calling hours)' : ''}${args.reason ? ` · ${args.reason}` : ''}` : result.error
      break
    case 'end_call':
      detail = ok ? `${args.outcome?.replace(/_/g, ' ')} · ${args.next_action || ''}` : result.error
      break
    case 'search_knowledge':
      detail = ok ? `“${args.query || ''}”` : result.error
      break
    default:
      if (/supervisor|handoff|hand_off|escalat|approval/i.test(tool)) {
        detail = result.decision ? `Supervisor decision: ${result.decision}${result.note ? ` · ${result.note}` : ''}` : (result.status || result.message || result.error || 'Asked a supervisor')
        return { tone: ok ? 'ok' : 'blocked', detail, icon: Hand, label: 'Supervisor involved', system: null }
      }
      detail = result.error || ''
  }
  let system = null
  if (ok) {
    if (tool === 'create_payment_plan' && result.plan_created) system = `Plan saved to the account${Number(result.late_fee_waived) ? `; ledger updated: -${money(result.late_fee_waived)} late fee` : ''}${result.reminder_call ? `; reminder call booked ${result.reminder_call.when}` : ''}`
    if (tool === 'raise_dispute' && Number(result.amount_reversed) > 0) system = `Ledger updated: -${money(result.amount_reversed)} reversed · new total due ${money(result.new_total_due)}`
    else if (tool === 'raise_dispute' && result.dispute_id) system = `Dispute #${result.dispute_id} logged on the account`
    if (tool === 'schedule_callback') system = `Callback${result.callback_id ? ` #${result.callback_id}` : ''} added to the call queue for ${(result.scheduled_for || args.when || '').replace('T', ' ')}`
    if (tool === 'record_promise' && result.recorded) system = `Promise saved${result.reminder_call ? `; reminder call booked ${result.reminder_call.when}` : ''}`
  }
  if (result.error === 'identity_not_verified') { tone = 'blocked'; detail = 'Blocked: identity not verified yet.'; system = null }
  return { tone, detail, system, ...(TOOL_META[tool] || { icon: FileText, label: tool }) }
}

export function CitationCard({ entry }) {
  const results = entry.result?.results || []
  return (
    <div className="cite">
      <div className="cite-head"><BookOpen />Grounded in lender knowledge<span className="spacer" /><span className="dim mono tiny">{entry.t !== undefined ? duration(entry.t) : ''}</span></div>
      {entry.args?.query && <div className="dim tiny" style={{ marginTop: 4 }}>search_knowledge · “{entry.args.query}”</div>}
      {results.length ? results.slice(0, 3).map((r) => (
        <div className="cite-item" key={r.id ?? r.title}><b>Grounded in: {r.title}</b>{r.snippet && <div>{r.snippet}</div>}</div>
      )) : <div className="cite-item"><div>{entry.result?.error || 'No matching article. The agent says it will check and call back.'}</div></div>}
    </div>
  )
}

export function ToolCard({ entry, showJson = false }) {
  if (entry.tool === 'search_knowledge' && entry.result?.ok !== false) return <CitationCard entry={entry} />
  const d = describeTool(entry)
  const Icon = d.icon
  return (
    <div className={`tool-card ${d.tone}`}>
      <div className="row gap-6">
        <Icon style={{ color: d.tone === 'blocked' ? '#fb7185' : '#2dd4bf' }} />
        <span className="tool-name">{entry.tool}</span>
        <span className="dim small">{d.label}</span>
        <span className="spacer" />
        {d.tone === 'blocked'
          ? <Badge tone="rose" icon={Ban}>Blocked by code</Badge>
          : <Badge tone="green" icon={CheckCircle2}>OK</Badge>}
        {entry.t !== undefined && <span className="dim mono tiny">{duration(entry.t)}</span>}
      </div>
      {d.detail && <div className="tool-detail">{d.detail}</div>}
      {d.system && <div className="sys-event"><Database />{d.system}</div>}
      {showJson && (
        <details>
          <summary className="dim tiny" style={{ cursor: 'pointer', marginTop: 6 }}>Arguments and result</summary>
          <div className="json">{JSON.stringify({ args: entry.args, result: entry.result }, null, 2)}</div>
        </details>
      )}
    </div>
  )
}

// Interleave transcript lines and tool calls by their `t` offsets.
export function mergeTimeline(transcript = [], tools = []) {
  const items = [
    ...transcript.map((x, i) => ({ kind: 'line', key: `l${i}`, t: x.t ?? i, i, ...x })),
    ...tools.map((x, i) => ({ kind: 'tool', key: `t${i}`, t: x.t ?? 0, i, entry: x })),
  ]
  return items.sort((a, b) => (a.t - b.t) || (a.kind === b.kind ? a.i - b.i : a.kind === 'line' ? -1 : 1))
}

export function CheckList({ checks = [] }) {
  if (!checks.length) return <div className="dim small">No checks yet.</div>
  return (
    <div>
      {checks.map((c) => (
        <div key={c.key} className={`check ${c.passed ? 'pass' : 'fail'}`}>
          <div className="ci">{c.passed ? <CheckCircle2 /> : <XCircle />}</div>
          <div>
            <div className="check-label">{c.label}</div>
            {c.evidence && <div className="check-ev">{c.evidence}</div>}
          </div>
        </div>
      ))}
    </div>
  )
}

export function CallLine({ c }) {
  return (
    <div className="row" style={{ gap: 10 }}>
      <StatusBadge status={c.status} label={c.status_label} />
      <span className="cell-main">{c.borrower_name}</span>
      <span className="dim small">{time(c.scheduled_for)}</span>
    </div>
  )
}


// Attach latency (agent lines) and language/intent (borrower lines) to timeline items.
export function annotateTimeline(items, latencies = [], insights = []) {
  const usedLat = new Set()
  const usedIns = new Set()
  return items.map((it) => {
    if (it.kind !== 'line') return it
    if (it.role === 'agent' && latencies.length) {
      let best = -1
      let bestD = 4
      latencies.forEach((l, i) => {
        if (usedLat.has(i) || l.t === undefined || it.t === undefined) return
        const d = Math.abs(l.t - it.t)
        if (d < bestD) { bestD = d; best = i }
      })
      if (best >= 0) { usedLat.add(best); return { ...it, latency: latencies[best].ms } }
    }
    if (it.role === 'borrower' && insights.length) {
      let best = insights.findIndex((x, i) => !usedIns.has(i) && x.text && it.text && x.text.trim() === it.text.trim())
      if (best < 0) {
        let bestD = 4
        insights.forEach((x, i) => {
          if (usedIns.has(i) || x.t === undefined || it.t === undefined) return
          const d = Math.abs(x.t - it.t)
          if (d < bestD) { bestD = d; best = i }
        })
      }
      if (best >= 0) {
        usedIns.add(best)
        return { ...it, language: insights[best].language, intent: insights[best].intent_label }
      }
    }
    return it
  })
}

export function median(nums) {
  const a = nums.filter((n) => Number.isFinite(n)).sort((x, y) => x - y)
  if (!a.length) return null
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

export function Sparkline({ values = [], width = 300, height = 46, max }) {
  if (!values.length) return <svg width="100%" height={height} className="spark" />
  const top = max ?? Math.max(1800, ...values)
  const step = values.length > 1 ? width / (values.length - 1) : width
  const pts = values.map((v, i) => [i * step, height - 4 - (Math.min(v, top) / top) * (height - 8)])
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  const y1000 = height - 4 - (1000 / top) * (height - 8)
  const y1600 = height - 4 - (1600 / top) * (height - 8)
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} preserveAspectRatio="none" className="spark">
      <defs>
        <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2dd4bf" stopOpacity=".3" /><stop offset="1" stopColor="#2dd4bf" stopOpacity="0" /></linearGradient>
      </defs>
      <line x1="0" x2={width} y1={y1000} y2={y1000} stroke="rgba(52,211,153,.35)" strokeDasharray="3 4" />
      <line x1="0" x2={width} y1={y1600} y2={y1600} stroke="rgba(251,191,36,.35)" strokeDasharray="3 4" />
      <path d={`${line} L${pts[pts.length - 1][0]},${height} L0,${height} Z`} fill="url(#sparkFill)" />
      <path d={line} fill="none" stroke="#2dd4bf" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="2.6" fill={values[i] < 1000 ? '#34d399' : values[i] < 1600 ? '#fbbf24' : '#fb7185'} />)}
    </svg>
  )
}
