// Recova mobile app call: open /m on the borrower's phone. When the console calls
// them, the phone rings full screen; Accept connects the call to the Gemini Live agent.
import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, Phone, PhoneOff, ShieldCheck, Volume2 } from 'lucide-react'
import { api } from '../api'
import { subscribe } from '../live'
import { BrowserCall } from '../audio/browserCall'

const css = `
.ph{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:space-between;
  padding:max(28px,env(safe-area-inset-top)) 22px max(34px,env(safe-area-inset-bottom));color:#e6eaf2;
  font-family:Inter,system-ui,sans-serif;overflow:hidden;
  background:radial-gradient(120% 70% at 50% 0%,#123a4a 0%,#0b1220 45%,#05070b 100%)}
.ph *{box-sizing:border-box}
.ph-top{text-align:center;margin-top:6vh;width:100%}
.ph-org{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#7dd3c7}
.ph-name{font-size:32px;font-weight:650;margin:10px 0 6px;letter-spacing:-.02em}
.ph-sub{font-size:15px;color:#a3adc2}
.ph-avatar{width:132px;height:132px;border-radius:50%;margin:5vh auto 0;display:grid;place-items:center;font-size:44px;font-weight:700;
  background:linear-gradient(135deg,#2dd4bf,#6366f1);color:#05131a;position:relative}
.ph-avatar.ring::before,.ph-avatar.ring::after{content:"";position:absolute;inset:-14px;border-radius:50%;border:2px solid #2dd4bf66;animation:phr 1.6s infinite}
.ph-avatar.ring::after{animation-delay:.8s}
.ph-avatar.talk{box-shadow:0 0 0 calc(var(--lv,0)*26px) #2dd4bf33;transition:box-shadow .08s}
@keyframes phr{from{transform:scale(.92);opacity:1}to{transform:scale(1.35);opacity:0}}
.ph-actions{display:flex;justify-content:space-around;width:100%;max-width:360px}
.ph-btn{display:flex;flex-direction:column;align-items:center;gap:10px;font-size:13px;color:#a3adc2;background:none;border:0}
.ph-circle{width:72px;height:72px;border-radius:50%;display:grid;place-items:center;border:0;color:#fff;cursor:pointer}
.ph-circle svg{width:30px;height:30px}
.ph-accept{background:#22c55e;animation:phb 1.2s infinite}.ph-decline{background:#ef4444}
.ph-soft{background:#ffffff1a}.ph-soft.on{background:#e6eaf2;color:#0b1220}
@keyframes phb{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
.ph-caps{width:100%;max-width:440px;min-height:120px;display:flex;flex-direction:column;gap:8px;justify-content:flex-end}
.ph-cap{font-size:15px;line-height:1.4;padding:10px 12px;border-radius:14px;background:#ffffff10;max-width:92%}
.ph-cap.b{align-self:flex-end;background:#2dd4bf22}
.ph-cap.p{opacity:.65}
.ph-time{font-family:"JetBrains Mono",monospace;font-size:17px;color:#a3adc2;margin-top:6px}
.ph-enable{margin-top:28px;padding:15px 26px;border-radius:14px;border:0;font-size:16px;font-weight:650;color:#04121a;
  background:linear-gradient(90deg,#2dd4bf,#6366f1)}
.ph-note{font-size:13px;color:#6b7690;text-align:center;max-width:320px;line-height:1.5}
.ph-badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#7dd3c7;background:#2dd4bf14;border:1px solid #2dd4bf33;padding:5px 10px;border-radius:999px;margin-top:12px}
`

function useRingtone() {
  const ref = useRef(null)
  const start = () => {
    stop()
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const gain = ctx.createGain()
    gain.gain.value = 0
    gain.connect(ctx.destination)
    for (const f of [440, 480]) {
      const o = ctx.createOscillator()
      o.frequency.value = f
      o.connect(gain)
      o.start()
    }
    let on = true
    const tick = () => {
      gain.gain.setTargetAtTime(on ? 0.12 : 0, ctx.currentTime, 0.02)
      if (navigator.vibrate && on) navigator.vibrate(900)
      on = !on
    }
    tick()
    const id = setInterval(tick, 1000)
    ref.current = { ctx, id }
  }
  const stop = () => {
    if (!ref.current) return
    clearInterval(ref.current.id)
    try { ref.current.ctx.close() } catch { /* noop */ }
    if (navigator.vibrate) navigator.vibrate(0)
    ref.current = null
  }
  return { start, stop }
}

export default function PhoneApp() {
  const [me, setMe] = useState(null)
  const [ready, setReady] = useState(false)
  const [state, setState] = useState('idle') // idle, ringing, connecting, live, ended
  const [call, setCall] = useState(null)
  const [caps, setCaps] = useState([])
  const [partial, setPartial] = useState({})
  const [secs, setSecs] = useState(0)
  const [muted, setMuted] = useState(false)
  const [level, setLevel] = useState(0)
  const [err, setErr] = useState('')
  const engine = useRef(null)
  const ring = useRingtone()
  const stateRef = useRef(state)
  useEffect(() => { stateRef.current = state }, [state])

  useEffect(() => {
    api.borrowers().then((rows) => setMe(rows.find((b) => b.live_dial) || rows[0])).catch((e) => setErr(e.message))
  }, [])

  useEffect(() => subscribe((msg) => {
    if (!me) return
    if (msg.type === 'call.status' && msg.call.borrower_id === me.id && msg.call.channel === 'app') {
      const c = msg.call
      if (c.status === 'ringing' && stateRef.current === 'idle') {
        setCall(c); setCaps([]); setPartial({}); setSecs(0); setState('ringing'); ring.start()
      } else if (['no_answer', 'cancelled', 'completed', 'failed'].includes(c.status) && stateRef.current === 'ringing') {
        ring.stop(); setState('idle')
      }
    }
    if (msg.type === 'call.transcript' && call && msg.call_id === call.id) {
      if (msg.final) {
        setCaps((c) => [...c.slice(-3), { role: msg.role, text: msg.text }])
        setPartial((p) => ({ ...p, [msg.role]: '' }))
      } else setPartial((p) => ({ ...p, [msg.role]: msg.text }))
    }
    if (msg.type === 'call.level' && call && msg.call_id === call.id && msg.role === 'agent') setLevel(msg.level)
  }), [me, call]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (state !== 'live') return undefined
    const id = setInterval(() => setSecs((s) => s + 1), 1000)
    return () => clearInterval(id)
  }, [state])

  async function enable() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true })
      s.getTracks().forEach((t) => t.stop())
      try { await navigator.wakeLock?.request('screen') } catch { /* optional */ }
      setReady(true)
    } catch (e) {
      setErr(`Microphone permission is needed: ${e.message}`)
    }
  }

  async function accept() {
    ring.stop()
    setState('connecting')
    try {
      const eng = new BrowserCall({
        callId: call.id,
        onAgentLevel: (lv) => setLevel(lv),
        onEnded: () => { engine.current = null; setState('ended'); setTimeout(() => setState('idle'), 2500) },
        onError: (m) => setErr(m),
      })
      engine.current = eng
      await eng.start()
      setState('live')
    } catch (e) {
      setErr(e.message || String(e))
      setState('idle')
    }
  }

  async function decline() {
    ring.stop()
    setState('idle')
    try { await api.hangup(call.id) } catch { /* noop */ }
  }

  function end() {
    engine.current?.hangup()
    api.hangup(call.id).catch(() => {})
    setState('ended')
    setTimeout(() => setState('idle'), 2500)
  }

  const toggleMute = () => { const m = !muted; setMuted(m); engine.current?.setMuted(m) }
  const mmss = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`
  const lender = 'Meridian Finance'

  return (
    <div className="ph">
      <style>{css}</style>
      {state === 'idle' && (
        <>
          <div className="ph-top">
            <div className="ph-org">Recova</div>
            <div className="ph-name">{me ? me.name : 'Loading…'}</div>
            <div className="ph-sub">{ready ? 'Ready. Calls from your lender will ring here.' : 'Enable calls to receive them on this phone.'}</div>
            <div className={`ph-avatar ${ready ? '' : ''}`} style={{ opacity: 0.35 }}><Phone size={46} /></div>
          </div>
          {!ready ? <button className="ph-enable" onClick={enable}>Enable calls</button>
            : <div className="ph-note">Keep this screen open. Hold the phone to your ear when you answer, or use speaker.</div>}
          {err && <div className="ph-note" style={{ color: '#fb7185' }}>{err}</div>}
        </>
      )}

      {state === 'ringing' && (
        <>
          <div className="ph-top">
            <div className="ph-org">Incoming call</div>
            <div className="ph-name">{lender}</div>
            <div className="ph-sub">Ava · AI assistant</div>
            <div className="ph-badge"><ShieldCheck size={14} />Verified lender call</div>
            <div className="ph-avatar ring">MF</div>
          </div>
          <div className="ph-actions">
            <div className="ph-btn"><button className="ph-circle ph-decline" onClick={decline}><PhoneOff /></button>Decline</div>
            <div className="ph-btn"><button className="ph-circle ph-accept" onClick={accept}><Phone /></button>Accept</div>
          </div>
        </>
      )}

      {(state === 'connecting' || state === 'live' || state === 'ended') && (
        <>
          <div className="ph-top">
            <div className="ph-org">{state === 'ended' ? 'Call ended' : state === 'connecting' ? 'Connecting…' : 'On call'}</div>
            <div className="ph-name">{lender}</div>
            <div className="ph-sub">Ava · AI assistant</div>
            <div className="ph-time">{mmss}</div>
            <div className="ph-avatar talk" style={{ '--lv': level }}>MF</div>
          </div>
          <div className="ph-caps">
            {caps.map((c, i) => <div key={i} className={`ph-cap ${c.role === 'borrower' ? 'b' : ''}`}>{c.text}</div>)}
            {partial.agent && <div className="ph-cap p">{partial.agent}</div>}
            {partial.borrower && <div className="ph-cap b p">{partial.borrower}</div>}
          </div>
          <div className="ph-actions">
            <div className="ph-btn"><button className={`ph-circle ph-soft ${muted ? 'on' : ''}`} onClick={toggleMute} disabled={state !== 'live'}>{muted ? <MicOff /> : <Mic />}</button>{muted ? 'Unmute' : 'Mute'}</div>
            <div className="ph-btn"><button className="ph-circle ph-decline" onClick={end} disabled={state === 'ended'}><PhoneOff /></button>End</div>
            <div className="ph-btn"><button className="ph-circle ph-soft on" disabled><Volume2 /></button>Speaker</div>
          </div>
        </>
      )}
    </div>
  )
}
