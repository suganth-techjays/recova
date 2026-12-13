// Thin fetch wrapper for the Recova API (see API contract).
async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, options)
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    let detail = data?.detail || data?.non_field_errors?.[0]
    if (!detail && data && typeof data === 'object') {
      detail = Object.entries(data)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : v}`)
        .join('; ')
    }
    const err = new Error(detail || `Request failed (${res.status})`)
    err.status = res.status
    throw err
  }
  return data
}

const body = (method, payload) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload ?? {}),
})

const qs = (params = {}) => {
  const p = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.set(k, v)
  })
  const s = p.toString()
  return s ? `?${s}` : ''
}

export const api = {
  overview: () => request('/overview/'),
  compliance: () => request('/compliance/'),

  calls: (params) => request(`/calls/${qs(params)}`),
  call: (id) => request(`/calls/${id}/`),
  startCall: (payload) => request('/calls/', body('POST', payload)),
  cancelCall: (id) => request(`/calls/${id}/cancel/`, body('POST')),
  hangup: (id) => request(`/calls/${id}/hangup/`, body('POST')),
  rerunQa: (id) => request(`/calls/${id}/rerun_qa/`, body('POST')),

  borrowers: (params) => request(`/borrowers/${qs(params)}`),
  borrower: (id) => request(`/borrowers/${id}/`),
  addBorrower: (payload) => request('/borrowers/', body('POST', payload)),
  patchBorrower: (id, payload) => request(`/borrowers/${id}/`, body('PATCH', payload)),
  uploadCsv: (file) => {
    const form = new FormData()
    form.append('file', file)
    return request('/borrowers/upload_csv/', { method: 'POST', body: form })
  },

  plans: () => request('/plans/'),
  plan: (id) => request(`/plans/${id}/`),
  createPlan: () => request('/plans/', body('POST')),
  launchPlan: (id) => request(`/plans/${id}/launch/`, body('POST')),

  policy: () => request('/policy/'),
  savePolicy: (payload) => request('/policy/', body('PUT', payload)),

  disputes: () => request('/disputes/'),
  paymentPlans: () => request('/payment-plans/'),
  promises: () => request('/promises/'),

  handoffs: (params) => request(`/handoffs/${qs(params)}`),
  decide: (id, payload) => request(`/handoffs/${id}/decide/`, body('POST', payload)),

  knowledge: (q) => request(`/knowledge/${qs({ q })}`),
  impact: () => request('/impact/'),
  insights: () => request('/insights/'),
  regenerateInsights: () => request('/insights/', body('POST')),

  connectors: () => request('/connectors/'),
  syncConnector: (id) => request(`/connectors/${id}/sync/`, body('POST')),
}

export function wsUrl(path) {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${window.location.host}${path}`
}
