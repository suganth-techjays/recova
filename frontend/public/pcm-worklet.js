// Captures mono audio at the context rate, downsamples to 16 kHz PCM16 and
// posts ~40 ms frames to the main thread. Also reports an RMS level.
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000
    this.pos = 0
    this.out = new Int16Array(640) // 40 ms at 16 kHz
    this.n = 0
    this.acc = 0
    this.accN = 0
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    let sum = 0
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i]
    this.acc += sum
    this.accN += ch.length
    // simple decimation with linear interpolation
    while (this.pos < ch.length) {
      const i = Math.floor(this.pos)
      const f = this.pos - i
      const a = ch[i]
      const b = i + 1 < ch.length ? ch[i + 1] : a
      let s = a + (b - a) * f
      s = Math.max(-1, Math.min(1, s))
      this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff
      if (this.n === this.out.length) {
        const level = Math.sqrt(this.acc / Math.max(1, this.accN))
        this.port.postMessage({ pcm: this.out.buffer, level }, [this.out.buffer])
        this.out = new Int16Array(640)
        this.n = 0
        this.acc = 0
        this.accN = 0
      }
      this.pos += this.ratio
    }
    this.pos -= ch.length
    return true
  }
}
registerProcessor('pcm-capture', PcmCapture)
