// Browser call engine: streams the microphone (optionally mixed with synthetic
// background noise) to the agent as 16 kHz PCM16, and plays the agent's 24 kHz
// PCM16 replies gaplessly. A {"type":"clear"} message (barge-in) stops playback
// at once.
import { wsUrl } from '../api'

const OUT_RATE = 24000

function makeNoiseBuffer(ctx, kind, seconds = 4) {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const d = buf.getChannelData(0)
  if (kind === 'brown') {
    let last = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      last = (last + 0.02 * w) / 1.02
      d[i] = last * 3.5
    }
  } else {
    // pink (Paul Kellet's refined method)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + w * 0.0555179
      b1 = 0.99332 * b1 + w * 0.0750759
      b2 = 0.969 * b2 + w * 0.153852
      b3 = 0.8665 * b3 + w * 0.3104856
      b4 = 0.55 * b4 + w * 0.5329522
      b5 = -0.7616 * b5 - w * 0.016898
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11
      b6 = w * 0.115926
    }
  }
  return buf
}

class NoiseScene {
  constructor(ctx, out) {
    this.ctx = ctx
    this.out = out // GainNode the scene feeds
    this.nodes = []
    this.timers = []
    this.pink = makeNoiseBuffer(ctx, 'pink')
    this.brown = makeNoiseBuffer(ctx, 'brown')
  }

  stop() {
    this.timers.forEach(clearInterval)
    this.timers = []
    this.nodes.forEach((n) => { try { n.stop?.() } catch { /* already stopped */ } try { n.disconnect() } catch { /* noop */ } })
    this.nodes = []
  }

  loop(buffer, filter, gain) {
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    src.loopStart = Math.random()
    const g = this.ctx.createGain()
    g.gain.value = gain
    let node = src
    if (filter) { node.connect(filter); node = filter; this.nodes.push(filter) }
    node.connect(g)
    g.connect(this.out)
    src.start()
    this.nodes.push(src, g)
    return g
  }

  burst({ freq, q = 1, dur = 0.4, gain = 0.6, type = 'bandpass', buffer }) {
    const ctx = this.ctx
    const src = ctx.createBufferSource()
    src.buffer = buffer || this.pink
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const g = ctx.createGain()
    const t = ctx.currentTime
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.05, dur / 4))
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(f).connect(g).connect(this.out)
    src.start(t, Math.random() * 2)
    src.stop(t + dur + 0.05)
  }

  play(kind) {
    this.stop()
    const ctx = this.ctx
    if (kind === 'street') {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700
      this.loop(this.brown, lp, 0.9)
      const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1800; hp.Q.value = 0.4
      this.loop(this.pink, hp, 0.12)
      // passing vehicles and the odd horn
      this.timers.push(setInterval(() => {
        if (Math.random() < 0.55) this.burst({ freq: 260 + Math.random() * 300, q: 0.7, dur: 1.6 + Math.random() * 1.6, gain: 0.9, type: 'lowpass', buffer: this.brown })
        if (Math.random() < 0.12) this.hornish()
      }, 1300))
    } else if (kind === 'office') {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200
      this.loop(this.pink, lp, 0.18)
      // keyboard clicks and distant voices
      this.timers.push(setInterval(() => {
        const n = 2 + Math.floor(Math.random() * 6)
        for (let i = 0; i < n; i++) setTimeout(() => this.burst({ freq: 3500 + Math.random() * 2500, q: 3, dur: 0.035, gain: 0.35, type: 'bandpass' }), i * (70 + Math.random() * 90))
        if (Math.random() < 0.35) this.burst({ freq: 400 + Math.random() * 500, q: 4, dur: 0.7, gain: 0.25 })
      }, 900))
    } else if (kind === 'crowd') {
      // babble: several band-passed voices swelling and fading
      const formants = [320, 520, 780, 1100, 1700]
      formants.forEach((fr) => {
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fr; bp.Q.value = 2.2
        const g = this.loop(this.pink, bp, 0.35)
        const lfo = ctx.createOscillator(); lfo.frequency.value = 0.8 + Math.random() * 2.5
        const depth = ctx.createGain(); depth.gain.value = 0.25
        lfo.connect(depth).connect(g.gain)
        lfo.start()
        this.nodes.push(lfo, depth)
      })
      this.timers.push(setInterval(() => {
        this.burst({ freq: 250 + Math.random() * 900, q: 5, dur: 0.25 + Math.random() * 0.4, gain: 0.5 })
      }, 260))
    }
  }

  hornish() {
    const ctx = this.ctx
    const t = ctx.currentTime
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 410
    const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 515
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.09, t + 0.03)
    g.gain.setValueAtTime(0.09, t + 0.35)
    g.gain.linearRampToValueAtTime(0, t + 0.42)
    o1.connect(lp); o2.connect(lp); lp.connect(g).connect(this.out)
    o1.start(t); o2.start(t); o1.stop(t + 0.45); o2.stop(t + 0.45)
  }
}

export class BrowserCall {
  constructor({ callId, onMicLevel, onAgentLevel, onEnded, onError, onOpen }) {
    this.callId = callId
    this.onMicLevel = onMicLevel || (() => {})
    this.onAgentLevel = onAgentLevel || (() => {})
    this.onEnded = onEnded || (() => {})
    this.onError = onError || (() => {})
    this.onOpen = onOpen || (() => {})
    this.sources = new Set()
    this.nextTime = 0
    this.closed = false
    this.noiseLevel = 0.35
    this.noiseKind = 'off'
  }

  async start() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' })
    this.ctx = ctx
    if (ctx.state === 'suspended') await ctx.resume()
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    })
    await ctx.audioWorklet.addModule('/pcm-worklet.js')

    // Mic + noise mixed into what the agent hears.
    this.mic = ctx.createMediaStreamSource(this.stream)
    this.mix = ctx.createGain()
    this.mic.connect(this.mix)
    this.noiseBus = ctx.createGain()
    this.noiseBus.gain.value = 0
    this.noiseBus.connect(this.mix)
    // Quiet local monitor of the noise so the room hears the scene.
    this.noiseMonitor = ctx.createGain()
    this.noiseMonitor.gain.value = 0
    this.noiseBus.connect(this.noiseMonitor).connect(ctx.destination)
    this.scene = new NoiseScene(ctx, this.noiseBus)

    this.capture = new AudioWorkletNode(ctx, 'pcm-capture')
    this.mix.connect(this.capture)
    const sink = ctx.createGain()
    sink.gain.value = 0
    this.capture.connect(sink).connect(ctx.destination)

    // Agent playback path with an analyser for the level meter.
    this.playGain = ctx.createGain()
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 512
    this.playGain.connect(this.analyser)
    this.analyser.connect(ctx.destination)
    this.levelBuf = new Float32Array(this.analyser.fftSize)
    const tick = () => {
      if (this.closed) return
      this.analyser.getFloatTimeDomainData(this.levelBuf)
      let s = 0
      for (let i = 0; i < this.levelBuf.length; i++) s += this.levelBuf[i] * this.levelBuf[i]
      this.onAgentLevel(Math.sqrt(s / this.levelBuf.length))
      this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)

    await this.openSocket()
    this.capture.port.onmessage = (e) => {
      this.onMicLevel(e.data.level)
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(e.data.pcm)
    }
  }

  openSocket() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl(`/ws/browser-call/${this.callId}`))
      ws.binaryType = 'arraybuffer'
      this.ws = ws
      let opened = false
      ws.onopen = () => { opened = true; this.onOpen(); resolve() }
      ws.onmessage = (e) => {
        if (typeof e.data === 'string') {
          let msg
          try { msg = JSON.parse(e.data) } catch { return }
          if (msg.type === 'clear') this.flush()
          else if (msg.type === 'ended') this.finish()
          else if (msg.type === 'error') this.onError(msg.detail || 'Call error')
          return
        }
        this.play(e.data)
      }
      ws.onerror = () => { if (!opened) reject(new Error('Could not connect to the voice agent.')) }
      ws.onclose = () => { if (opened) this.finish() }
    })
  }

  play(arrayBuffer) {
    if (this.closed) return
    const pcm = new Int16Array(arrayBuffer)
    if (!pcm.length) return
    const buf = this.ctx.createBuffer(1, pcm.length, OUT_RATE)
    const ch = buf.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.connect(this.playGain)
    const now = this.ctx.currentTime
    if (this.nextTime < now + 0.03) this.nextTime = now + 0.06
    src.start(this.nextTime)
    this.nextTime += buf.duration
    this.sources.add(src)
    src.onended = () => this.sources.delete(src)
  }

  flush() {
    this.sources.forEach((s) => { try { s.stop() } catch { /* noop */ } })
    this.sources.clear()
    this.nextTime = this.ctx ? this.ctx.currentTime : 0
  }

  setNoise(kind, level = this.noiseLevel) {
    this.noiseKind = kind
    this.noiseLevel = level
    if (!this.scene) return
    if (kind === 'off') {
      this.scene.stop()
      this.noiseBus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05)
      this.noiseMonitor.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05)
      return
    }
    this.scene.play(kind)
    this.noiseBus.gain.setTargetAtTime(level, this.ctx.currentTime, 0.05)
    this.noiseMonitor.gain.setTargetAtTime(Math.min(0.25, level * 0.35), this.ctx.currentTime, 0.05)
  }

  setNoiseLevel(level) {
    this.noiseLevel = level
    if (this.noiseKind !== 'off' && this.ctx) {
      this.noiseBus.gain.setTargetAtTime(level, this.ctx.currentTime, 0.05)
      this.noiseMonitor.gain.setTargetAtTime(Math.min(0.25, level * 0.35), this.ctx.currentTime, 0.05)
    }
  }

  setMuted(muted) {
    if (this.stream) this.stream.getAudioTracks().forEach((t) => { t.enabled = !muted })
  }

  hangup() {
    try {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'hangup' }))
    } catch { /* noop */ }
    // Give the server a moment to close cleanly; then tear down.
    setTimeout(() => this.finish(), 1500)
  }

  finish() {
    if (this.closed) return
    this.closed = true
    cancelAnimationFrame(this.raf)
    // Let any queued goodbye audio finish before closing the context.
    const tail = this.ctx ? Math.max(0, this.nextTime - this.ctx.currentTime) : 0
    try { this.ws?.close() } catch { /* noop */ }
    this.stream?.getTracks().forEach((t) => t.stop())
    this.scene?.stop()
    setTimeout(() => { try { this.ctx?.close() } catch { /* noop */ } }, Math.min(tail, 8) * 1000 + 200)
    this.onAgentLevel(0)
    this.onMicLevel(0)
    this.onEnded()
  }
}
