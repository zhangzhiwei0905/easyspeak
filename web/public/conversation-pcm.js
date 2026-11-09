/* Streaming mono PCM16LE/16k capture. Weighted-area resampling preserves phase
 * across AudioWorklet blocks, including non-integral 44.1k/16k ratios. */
class ConversationPCM extends AudioWorkletProcessor {
  constructor() {
    super()
    this.muted = false
    this.ratio = sampleRate / 16000
    this.remaining = this.ratio
    this.sum = 0
    this.frame = new Int16Array(320)
    this.position = 0
    this.port.onmessage = ({ data }) => { this.muted = Boolean(data.muted) }
  }
  process(inputs, outputs) {
    for (const channel of outputs[0] || []) channel.fill(0)
    const channels = inputs[0]
    if (!channels?.length) return true
    for (let i = 0; i < channels[0].length; i++) {
      let value = 0
      for (const channel of channels) value += channel[i] / channels.length
      let available = 1
      while (available > 1e-9) {
        const amount = Math.min(available, this.remaining)
        this.sum += value * amount
        this.remaining -= amount
        available -= amount
        if (this.remaining <= 1e-9) {
          const sample = this.muted ? 0 : Math.max(-1, Math.min(1, this.sum / this.ratio))
          this.frame[this.position++] = Math.round(sample * (sample < 0 ? 32768 : 32767))
          this.sum = 0
          this.remaining = this.ratio
          if (this.position === 320) {
            // Explicit little endian, including on hypothetical big-endian hosts.
            const bytes = new ArrayBuffer(640)
            const view = new DataView(bytes)
            for (let j = 0; j < 320; j++) view.setInt16(j * 2, this.frame[j], true)
            this.port.postMessage(bytes, [bytes])
            this.position = 0
          }
        }
      }
    }
    return true
  }
}
registerProcessor('conversation-pcm', ConversationPCM)
