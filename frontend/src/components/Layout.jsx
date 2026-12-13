import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BookOpen, CalendarClock, Gavel, Headset, LayoutDashboard, Lightbulb, Plug, PhoneCall, Radio, ShieldCheck,
  SlidersHorizontal, TrendingUp, Users, Wifi, WifiOff,
} from 'lucide-react'
import { api } from '../api'
import { configure, nowInZone } from '../format'
import { onConnection } from '../live'
import { useLive, useTick } from '../hooks'
import { Badge, Logo } from './ui'
import { HandoffDock, SupervisorProvider, useSupervisor } from '../supervisor'

function SupervisorBadge() {
  const { pending } = useSupervisor()
  if (!pending.length) return null
  return <span className="nav-badge"><Badge tone="amber" dot pulse>{pending.length}</Badge></span>
}

const MetaCtx = createContext({})
// eslint-disable-next-line react-refresh/only-export-components
export const useMeta = () => useContext(MetaCtx)

const NAV = [
  { group: 'Operate' },
  { to: '/', label: 'Command center', icon: LayoutDashboard, end: true },
  { to: '/studio', label: 'Live call studio', icon: Radio, live: true },
  { to: '/supervisor', label: 'Supervisor desk', icon: Headset, supervisor: true },
  { to: '/campaigns', label: 'Campaigns', icon: CalendarClock },
  { group: 'Portfolio' },
  { to: '/borrowers', label: 'Portfolio', icon: Users },
  { to: '/calls', label: 'Calls', icon: PhoneCall },
  { to: '/resolutions', label: 'Resolutions', icon: Gavel },
  { group: 'Intelligence' },
  { to: '/insights', label: 'Insights', icon: Lightbulb },
  { to: '/knowledge', label: 'Knowledge', icon: BookOpen },
  { to: '/impact', label: 'Impact & ROI', icon: TrendingUp },
  { group: 'Govern' },
  { to: '/compliance', label: 'Compliance', icon: ShieldCheck },
  { to: '/rules', label: 'Rules', icon: SlidersHorizontal },
  { to: '/connectors', label: 'Connectors', icon: Plug },
]

const TITLES = {
  '/': ['Command center', 'Portfolio health and live agent activity'],
  '/studio': ['Live call studio', 'Talk to the agent on a real phone line or in the browser'],
  '/campaigns': ['Campaigns', 'Gemini plans the day; the lender’s rules approve it'],
  '/borrowers': ['Portfolio', 'Every borrower and every liability'],
  '/calls': ['Calls', 'Every call, transcript, tool call and QA score'],
  '/resolutions': ['Resolutions', 'Disputes, payment plans and promises agreed on calls'],
  '/compliance': ['Compliance', 'Every call checked, not a sample'],
  '/rules': ['Rules', 'Lender policy enforced in code'],
  '/connectors': ['Connectors', 'Where account data comes from'],
  '/supervisor': ['Supervisor desk', 'Human oversight: approve, decline or take over in seconds'],
  '/insights': ['Insights', 'What borrowers are telling us, summarised by Gemini'],
  '/knowledge': ['Knowledge', 'The lender knowledge the agent cites on calls'],
  '/impact': ['Impact & ROI', 'Cost, recovery and scale, from real call data'],
}

export default function Layout() {
  const [meta, setMeta] = useState({ lender_name: '', agent_name: 'Ava', currency: 'INR', time_zone: 'Asia/Kolkata', supervisor_wait_seconds: 45, ready: false })
  const [live, setLive] = useState(() => new Map())
  const [wsUp, setWsUp] = useState(false)
  const loc = useLocation()
  useTick(15000)

  useEffect(() => {
    let alive = true
    const load = () => Promise.allSettled([api.policy(), api.overview()]).then(([p, o]) => {
      if (!alive) return
      const policy = p.status === 'fulfilled' ? p.value : {}
      const ov = o.status === 'fulfilled' ? o.value : {}
      const m = {
        lender_name: policy.lender_name || ov.lender_name || 'Lender',
        agent_name: policy.agent_name || ov.agent_name || 'Ava',
        currency: policy.currency || ov.currency || 'INR',
        time_zone: policy.time_zone || 'Asia/Kolkata',
        supervisor_wait_seconds: policy.supervisor_wait_seconds || 45,
        ready: true,
      }
      configure(m)
      setMeta(m)
      if (ov.live_calls) setLive(new Map(ov.live_calls.map((c) => [c.id, c])))
    })
    load()
    const id = setInterval(load, 30000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  useEffect(() => onConnection(setWsUp), [])

  useLive((msg) => {
    if (msg.type !== 'call.status' || !msg.call) return
    setLive((prev) => {
      const next = new Map(prev)
      if (['queued', 'ringing', 'in_progress'].includes(msg.call.status)) next.set(msg.call.id, msg.call)
      else next.delete(msg.call.id)
      return next
    })
  })

  const key = '/' + (loc.pathname.split('/')[1] || '')
  const [title, sub] = TITLES[key] || TITLES['/']
  const liveCount = live.size
  const ctx = useMemo(() => ({ ...meta, setMeta }), [meta])

  return (
    <MetaCtx.Provider value={ctx}>
     <SupervisorProvider waitSeconds={meta.supervisor_wait_seconds}>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand">
            <Logo />
            <div className="brand-text">
              <div className="brand-name">Recova</div>
              <div className="brand-tag">AI collections agent</div>
            </div>
          </div>
          {NAV.map((n, i) => n.group ? (
            <div key={i} className="nav-label">{n.group}</div>
          ) : (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              <n.icon /><span>{n.label}</span>
              {n.live && liveCount > 0 && <span className="nav-badge"><Badge tone="live" dot pulse>{liveCount}</Badge></span>}
              {n.supervisor && <SupervisorBadge />}
            </NavLink>
          ))}
          <div className="sidebar-foot">
            <div className="row">{wsUp ? <Wifi size={14} color="#34d399" /> : <WifiOff size={14} color="#fb7185" />}
              {wsUp ? 'Live events connected' : 'Reconnecting live events'}</div>
            <div className="mt-8">Voice: Gemini Live · Twilio</div>
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <div>
              <div className="topbar-title">{title}</div>
              <div className="topbar-sub">{sub}</div>
            </div>
            <div className="spacer" />
            {liveCount > 0 ? (
              <NavLink to="/studio" className="pill" style={{ borderColor: 'rgba(251,113,133,0.35)', color: '#fda4af' }}>
                <span className="dot pulse" /> <strong style={{ color: '#fecdd3' }}>{liveCount}</strong> live call{liveCount > 1 ? 's' : ''}
              </NavLink>
            ) : (
              <span className="pill"><span className="dot" style={{ color: '#34d399' }} />Agent ready</span>
            )}
            <span className="pill">Lender <strong>{meta.lender_name || '…'}</strong></span>
            <span className="pill">Agent <strong>{meta.agent_name}</strong></span>
            <span className="pill mono" title={meta.time_zone}>{nowInZone()}</span>
          </header>
          <main className="content">
            <div className="content-inner">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      <HandoffDock />
     </SupervisorProvider>
    </MetaCtx.Provider>
  )
}
