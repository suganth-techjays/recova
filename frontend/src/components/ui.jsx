import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Inbox, X, XCircle } from 'lucide-react'
import { STATUS_LABELS, OUTCOME_LABELS, PURPOSE_LABELS } from '../format'

export function Logo({ size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <linearGradient id="rg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2DD4BF" />
          <stop offset="1" stopColor="#6366F1" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="38" height="38" rx="11" fill="#0D1119" stroke="rgba(148,163,184,0.25)" />
      <path d="M12 29V11h9a5.6 5.6 0 0 1 0 11.2h-4.2L25 29" fill="none" stroke="url(#rg)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="29.5" cy="12" r="2.4" fill="#2DD4BF" />
      <path d="M29.5 17.5v3M27 19h5" stroke="#6366F1" strokeWidth="0" />
    </svg>
  )
}

export function Card({ title, icon: Icon, actions, children, className = '', pad = false, glow = false, bodyClass = '' }) {
  return (
    <section className={`card ${pad ? 'pad' : ''} ${glow ? 'glow' : ''} ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h3 className="card-title">{Icon && <Icon />}{title}</h3>}
          {actions && <div className="row" style={{ marginLeft: 'auto' }}>{actions}</div>}
        </div>
      )}
      {title || actions ? <div className={`card-body ${bodyClass}`}>{children}</div> : children}
    </section>
  )
}

export function Badge({ tone = '', children, icon: Icon, dot, pulse, title }) {
  return (
    <span className={`badge ${tone}`} title={title}>
      {dot && <span className={`dot ${pulse ? 'pulse' : ''}`} />}
      {Icon && <Icon />}
      {children}
    </span>
  )
}

const STATUS_TONE = {
  scheduled: 'sky', queued: 'indigo', ringing: 'amber', in_progress: 'live', completed: 'green',
  no_answer: '', busy: 'amber', failed: 'rose', skipped: 'amber', cancelled: '',
}
export function StatusBadge({ status, label }) {
  const live = ['queued', 'ringing', 'in_progress'].includes(status)
  return <Badge tone={STATUS_TONE[status] || ''} dot={live} pulse={status === 'in_progress'}>{label || STATUS_LABELS[status] || status}</Badge>
}

const OUTCOME_TONE = {
  paid: 'green', promise: 'teal', plan_agreed: 'teal', hardship_plan: 'indigo', dispute: 'amber',
  dispute_resolved: 'green', callback: 'sky', refused: 'rose', wrong_party: '', not_verified: 'rose',
  no_answer: '', voicemail: '',
}
export function OutcomeBadge({ outcome, label }) {
  if (!outcome) return <span className="dim">—</span>
  return <Badge tone={OUTCOME_TONE[outcome] || ''}>{label || OUTCOME_LABELS[outcome] || outcome}</Badge>
}

export function PurposeBadge({ purpose, label }) {
  if (!purpose) return null
  const tone = { callback: 'sky', broken_promise: 'rose', promise_followup: 'teal', reminder: 'indigo', plan_instalment: 'indigo' }[purpose] || 'outline'
  return <Badge tone={tone}>{label || PURPOSE_LABELS[purpose] || purpose}</Badge>
}

export function ScoreChip({ score }) {
  if (score === null || score === undefined) return <span className="score none">—</span>
  const cls = score >= 90 ? 'good' : score >= 70 ? 'mid' : 'bad'
  return <span className={`score ${cls}`}>{score}</span>
}

export function DpdBadge({ dpd }) {
  if (dpd === null || dpd === undefined) return null
  if (dpd <= 0) return <Badge tone="sky">{dpd === 0 ? 'Due today' : `Due in ${-dpd}d`}</Badge>
  const tone = dpd <= 30 ? 'amber' : dpd <= 60 ? 'rose' : 'rose'
  return <Badge tone={tone}><span className="mono">{dpd}</span> DPD</Badge>
}

export function Skeleton({ h = 16, w = '100%', style }) {
  return <div className="skel" style={{ height: h, width: w, ...style }} />
}

export function SkeletonRows({ rows = 5, h = 38 }) {
  return (
    <div className="col" style={{ padding: 16 }}>
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} h={h} />)}
    </div>
  )
}

export function Empty({ icon: Icon = Inbox, title = 'Nothing here yet', children }) {
  return (
    <div className="empty">
      <Icon />
      <div className="empty-title">{title}</div>
      {children && <div className="small">{children}</div>}
    </div>
  )
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null
  return (
    <div className="error-box">
      <AlertTriangle />
      <div style={{ flex: 1 }}>
        <div>{error}</div>
        {onRetry && <button className="btn sm mt-8" onClick={() => onRetry()}>Try again</button>}
      </div>
    </div>
  )
}

export function Toggle({ on, onChange, disabled, label }) {
  return (
    <button type="button" aria-label={label} aria-pressed={!!on} disabled={disabled}
      className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />
  )
}

export function Seg({ options, value, onChange }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.icon && <o.icon />}{o.label}
        </button>
      ))}
    </div>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <button key={t.value} className={`tab ${value === t.value ? 'on' : ''}`} onClick={() => onChange(t.value)}>
          {t.label}{t.count !== undefined && <span className="badge">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Drawer({ open, onClose, title, children, footer }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={title}>
        <div className="drawer-head">
          <h3 style={{ margin: 0, fontSize: 17 }}>{title}</h3>
          <button className="btn ghost icon" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><X /></button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </>
  )
}

// Animated count-up for big numbers. `format` turns the number into text.
export function CountUp({ value, format = (n) => Math.round(n).toLocaleString('en-IN'), duration = 900 }) {
  const target = Number(value) || 0
  const [shown, setShown] = useState(target)
  const from = useRef(0)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      from.current = target
      setShown(target)
      return undefined
    }
    const start = performance.now()
    const a = from.current
    let raf
    const step = (t) => {
      const p = Math.min(1, (t - start) / duration)
      const e = 1 - (1 - p) ** 3
      setShown(a + (target - a) * e)
      if (p < 1) raf = requestAnimationFrame(step)
      else from.current = target
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, duration])
  return <>{format(shown)}</>
}

export function ScoreRing({ value, size = 96, stroke = 9, label, sub }) {
  const v = value === null || value === undefined ? null : Math.max(0, Math.min(100, Number(value)))
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const color = v === null ? '#6b7690' : v >= 90 ? '#34d399' : v >= 70 ? '#fbbf24' : '#fb7185'
  const id = `ring-${size}-${stroke}`
  return (
    <div className="ring-wrap" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={color} />
            <stop offset="1" stopColor={v !== null && v >= 90 ? '#2dd4bf' : color} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(148,163,184,0.12)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#${id})`} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={v === null ? c : c * (1 - v / 100)}
          style={{ transition: 'stroke-dashoffset 1s cubic-bezier(.2,.8,.2,1)' }} />
      </svg>
      <div className="ring-label">
        <div>
          <div className="ring-num" style={{ fontSize: size * 0.27 }}>{v === null ? '—' : <CountUp value={v} />}</div>
          {label && <div className="tiny dim">{label}</div>}
          {sub}
        </div>
      </div>
    </div>
  )
}

export function Meter({ level = 0, role = 'agent', bars = 18 }) {
  // A symmetric bar meter that reacts to a 0..1 level.
  const items = []
  for (let i = 0; i < bars; i++) {
    const center = 1 - Math.abs(i - (bars - 1) / 2) / ((bars - 1) / 2)
    const h = 4 + Math.max(0, Math.min(1, level * 2.2)) * 24 * (0.35 + 0.65 * center) * (0.75 + 0.25 * Math.sin(i * 1.7 + level * 9))
    items.push(<i key={i} className={level > 0.03 ? 'on' : ''} style={{ height: `${Math.max(4, h)}px` }} />)
  }
  return <div className={`meter ${role}`}>{items}</div>
}

const ToastCtx = createContext(() => {})
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const push = useCallback((text, kind = 'ok') => {
    const id = Math.random().toString(36).slice(2)
    setToasts((t) => [...t, { id, text, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'err' ? <XCircle /> : <CheckCircle2 />}
            <div>{t.text}</div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}
// eslint-disable-next-line react-refresh/only-export-components
export const useToast = () => useContext(ToastCtx)
