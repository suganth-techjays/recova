// Formatting helpers. Currency and time zone come from the lender's policy and
// are set once at start-up via configure().
let currency = 'INR'
let timeZone = 'Asia/Kolkata'

export function configure(opts = {}) {
  if (opts.currency) currency = opts.currency
  if (opts.time_zone) timeZone = opts.time_zone
}
export const getTimeZone = () => timeZone
export const getCurrency = () => currency

const cache = {}
function nf(key, opts) {
  const k = key + currency
  if (!cache[k]) cache[k] = new Intl.NumberFormat('en-IN', opts)
  return cache[k]
}

export function money(v, { compact = false, decimals } = {}) {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  if (Number.isNaN(n)) return '—'
  if (compact && Math.abs(n) >= 100000) {
    return nf('c', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(n)
  }
  const d = decimals ?? (Math.abs(n) >= 1000 || Number.isInteger(n) ? 0 : 2)
  return nf(`m${d}`, { style: 'currency', currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(n)
}

export function num(v) {
  if (v === null || v === undefined) return '—'
  return new Intl.NumberFormat('en-IN').format(Number(v))
}

export function pct(v) {
  if (v === null || v === undefined) return '—'
  return `${Math.round(Number(v))}%`
}

function parse(v) {
  if (!v) return null
  // Plain dates (YYYY-MM-DD) are calendar dates: keep them as noon UTC so the
  // lender time zone never shifts them across midnight.
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T12:00:00Z`)
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

function fmt(v, opts) {
  const d = parse(v)
  if (!d) return '—'
  const plainDate = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  return new Intl.DateTimeFormat('en-IN', { timeZone: plainDate ? 'UTC' : timeZone, ...opts }).format(d)
}

export const date = (v) => fmt(v, { day: 'numeric', month: 'short', year: 'numeric' })
export const shortDate = (v) => fmt(v, { day: 'numeric', month: 'short' })
export const time = (v) => fmt(v, { hour: '2-digit', minute: '2-digit', hour12: true })
export const dateTime = (v) => fmt(v, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })
export const weekday = (v) => fmt(v, { weekday: 'short', day: 'numeric', month: 'short' })

export function hourKey(v) {
  const d = parse(v)
  if (!d) return '—'
  return new Intl.DateTimeFormat('en-IN', { timeZone, hour: '2-digit', hour12: true }).format(d)
}

export function relative(v) {
  const d = parse(v)
  if (!d) return '—'
  const diff = (d.getTime() - Date.now()) / 1000
  const abs = Math.abs(diff)
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (abs < 60) return rtf.format(Math.round(diff), 'second')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  return rtf.format(Math.round(diff / 86400), 'day')
}

export function duration(sec) {
  if (sec === null || sec === undefined) return '—'
  const s = Math.max(0, Math.round(sec))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

export function nowInZone() {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone, hour: '2-digit', minute: '2-digit', hour12: true, weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date())
}

export function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')
}

export const BUCKET_LABELS = {
  pre_due: 'Pre-due', '1_30': '1–30 DPD', '31_60': '31–60 DPD', '61_90': '61–90 DPD', '90_plus': '90+ DPD', paid: 'Paid',
}
export const PRODUCT_LABELS = {
  credit_card: 'Credit card', personal_loan: 'Personal loan', two_wheeler_loan: 'Two-wheeler loan',
  consumer_durable: 'Consumer durable loan', bnpl: 'Buy now, pay later', gold_loan: 'Gold loan',
}
export const LANGUAGE_LABELS = {
  en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', mr: 'Marathi', bn: 'Bengali',
}
export const OUTCOME_LABELS = {
  paid: 'Paid', promise: 'Promise to pay', plan_agreed: 'Payment plan agreed', hardship_plan: 'Hardship relief agreed',
  dispute: 'Dispute logged', dispute_resolved: 'Dispute resolved', callback: 'Callback booked', refused: 'Refused to pay',
  wrong_party: 'Wrong person', not_verified: 'Could not verify', no_answer: 'No answer', voicemail: 'Voicemail',
}
export const STATUS_LABELS = {
  scheduled: 'Scheduled', queued: 'Queued', ringing: 'Ringing', in_progress: 'Live', completed: 'Completed',
  no_answer: 'No answer', busy: 'Busy', failed: 'Failed', skipped: 'Skipped by rules', cancelled: 'Cancelled',
}
export const PURPOSE_LABELS = {
  reminder: 'Pre-due reminder', overdue: 'Overdue follow-up', promise_followup: 'Promise follow-up',
  broken_promise: 'Broken promise', callback: 'Requested callback', plan_instalment: 'Plan instalment reminder',
}

export const label = (map, key, fallback) => fallback || map[key] || key || '—'
