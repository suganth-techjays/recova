import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { money, shortDate } from '../format'

const AXIS = { stroke: '#6b7690', fontSize: 11, tickLine: false, axisLine: false }

function Tip({ active, payload, label, rows }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div className="chart-tip">
      <div className="tip-title">{shortDate(label)}</div>
      {rows.map((r) => (
        <div className="tip-row" key={r.key}><span>{r.label}</span><b>{r.fmt ? r.fmt(d[r.key]) : d[r.key] ?? '—'}</b></div>
      ))}
    </div>
  )
}

export function TrendChart({ data = [] }) {
  const rows = data.map((d) => ({ ...d, collected: Number(d.collected) || 0, promised: Number(d.promised) || 0 }))
  return (
    <div>
      <div className="chart-legend" style={{ marginBottom: 10 }}>
        <span><i style={{ background: 'rgba(99,102,241,0.55)' }} />Calls</span>
        <span><i style={{ background: '#2dd4bf' }} />Connected</span>
        <span><i style={{ background: 'linear-gradient(#34d39988,#34d39911)' }} />Collected</span>
        <span><i style={{ background: '#fbbf24', height: 3 }} />Compliance</span>
      </div>
      <ResponsiveContainer width="100%" height={250}>
        <ComposedChart data={rows} margin={{ top: 6, right: 4, left: -14, bottom: 0 }}>
          <defs>
            <linearGradient id="collectedFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#34d399" stopOpacity={0.35} />
              <stop offset="1" stopColor="#34d399" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(148,163,184,0.08)" vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} {...AXIS} minTickGap={16} />
          <YAxis yAxisId="calls" {...AXIS} allowDecimals={false} />
          <YAxis yAxisId="money" orientation="right" hide />
          <YAxis yAxisId="score" domain={[0, 100]} hide />
          <Tooltip cursor={{ fill: 'rgba(148,163,184,0.06)' }} content={<Tip rows={[
            { key: 'calls', label: 'Calls' }, { key: 'connected', label: 'Connected' },
            { key: 'collected', label: 'Collected', fmt: (v) => money(v) },
            { key: 'promised', label: 'Promised', fmt: (v) => money(v) },
            { key: 'compliance', label: 'Compliance', fmt: (v) => (v === null || v === undefined ? '—' : `${v}`) },
          ]} />} />
          <Area isAnimationActive={false} yAxisId="money" type="monotone" dataKey="collected" stroke="#34d399" strokeWidth={2} fill="url(#collectedFill)" />
          <Bar isAnimationActive={false} yAxisId="calls" dataKey="calls" fill="rgba(99,102,241,0.55)" radius={[4, 4, 0, 0]} barSize={10} />
          <Bar isAnimationActive={false} yAxisId="calls" dataKey="connected" fill="#2dd4bf" radius={[4, 4, 0, 0]} barSize={10} />
          <Line isAnimationActive={false} yAxisId="score" type="monotone" dataKey="compliance" stroke="#fbbf24" strokeWidth={2} dot={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

export function ScoreTrend({ data = [] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id="scoreStroke" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#2dd4bf" /><stop offset="1" stopColor="#6366f1" />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="rgba(148,163,184,0.08)" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} {...AXIS} minTickGap={16} />
        <YAxis domain={[Math.max(0, Math.min(...data.map((d) => d.score ?? 100)) - 10), 100]} {...AXIS} />
        <Tooltip content={<Tip rows={[{ key: 'score', label: 'Avg score' }, { key: 'calls', label: 'Calls scored' }]} />} />
        <Line isAnimationActive={false} type="monotone" dataKey="score" stroke="url(#scoreStroke)" strokeWidth={3} dot={{ r: 3, fill: '#2dd4bf', strokeWidth: 0 }} connectNulls />
      </LineChart>
    </ResponsiveContainer>
  )
}

export const PALETTE = ['#2dd4bf', '#6366f1', '#38bdf8', '#34d399', '#fbbf24', '#8b5cf6', '#fb7185', '#94a3b8', '#f472b6', '#a3e635', '#e2e8f0', '#64748b']

export function Donut({ data = [], valueKey = 'count', labelKey = 'label', center, size = 170 }) {
  const total = data.reduce((s, d) => s + Number(d[valueKey] || 0), 0)
  return (
    <div className="row" style={{ gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ width: size, height: size, position: 'relative' }}>
        <PieChart width={size} height={size}>
          <Pie data={data.length ? data : [{ [valueKey]: 1, [labelKey]: 'None' }]} dataKey={valueKey} nameKey={labelKey}
            cx="50%" cy="50%" innerRadius={size * 0.34} outerRadius={size * 0.48} paddingAngle={data.length > 1 ? 2 : 0}
            stroke="none" isAnimationActive={false}>
            {(data.length ? data : [{}]).map((_, i) => <Cell key={i} fill={data.length ? PALETTE[i % PALETTE.length] : 'rgba(148,163,184,0.12)'} />)}
          </Pie>
        </PieChart>
        <div className="ring-label">
          <div>
            <div className="ring-num" style={{ fontSize: 24 }}>{center ?? total}</div>
            <div className="tiny dim">calls</div>
          </div>
        </div>
      </div>
      <div className="col" style={{ gap: 6, flex: 1, minWidth: 150 }}>
        {data.map((d, i) => (
          <div key={d[labelKey]} className="row small" style={{ gap: 8 }}>
            <i style={{ width: 9, height: 9, borderRadius: 3, background: PALETTE[i % PALETTE.length], display: 'inline-block' }} />
            <span className="muted" style={{ flex: 1 }}>{d[labelKey]}</span>
            <span className="mono">{d[valueKey]}</span>
            <span className="dim mono" style={{ width: 36, textAlign: 'right' }}>{total ? Math.round((d[valueKey] / total) * 100) : 0}%</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function BarList({ data = [], valueKey = 'value', labelKey = 'label', format = (v) => v, colors, max, labelWidth = 110 }) {
  const top = max ?? Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0))
  return (
    <div className="barlist">
      {data.map((d, i) => (
        <div className="barlist-row" key={d[labelKey] ?? i} style={{ gridTemplateColumns: `${labelWidth}px 1fr auto` }}>
          <span className="muted" title={d[labelKey]} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d[labelKey]}</span>
          <div className="barlist-track">
            <div className="barlist-fill" style={{ width: `${(Number(d[valueKey]) / top) * 100}%`, background: colors ? colors[i % colors.length] : 'linear-gradient(90deg,#2dd4bf,#6366f1)' }} />
          </div>
          <span className="mono" style={{ minWidth: 64, textAlign: 'right' }}>{format(d[valueKey], d)}</span>
        </div>
      ))}
    </div>
  )
}
