// Tiny procedural sound: engine hum, boost, hits, pickups, countdown.
// All synthesized — no audio assets.
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.engine = null;
    this.enabled = true;
  }

  init() {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
      // engine: saw through lowpass
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 40;
      const filt = this.ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 300;
      const g = this.ctx.createGain();
      g.gain.value = 0.0;
      osc.connect(filt).connect(g).connect(this.master);
      osc.start();
      this.engine = { osc, filt, g };
    } catch { this.enabled = false; }
  }

  setEngine(speed, boosting, racing) {
    if (!this.engine) return;
    const t = this.ctx.currentTime;
    const target = racing ? 0.08 + Math.min(0.1, speed * 0.0015) : 0;
    this.engine.g.gain.setTargetAtTime(target, t, 0.1);
    this.engine.osc.frequency.setTargetAtTime(35 + speed * 2.6 + (boosting ? 30 : 0), t, 0.06);
    this.engine.filt.frequency.setTargetAtTime(250 + speed * 22, t, 0.1);
  }

  blip(freq = 660, dur = 0.09, type = 'square', vol = 0.2) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  noise(dur = 0.3, vol = 0.25, freq = 800) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(filt).connect(g).connect(this.master);
    src.start();
  }

  countdown(n) { this.blip(n === 0 ? 880 : 440, n === 0 ? 0.35 : 0.12, 'square', 0.25); }
  pickup() { this.blip(740, 0.08); this.blip(990, 0.1); }
  hit() { this.noise(0.25, 0.3, 300); this.blip(160, 0.2, 'sawtooth', 0.3); }
  gotHit() { this.noise(0.4, 0.4, 200); this.blip(110, 0.35, 'sawtooth', 0.35); }
  boostStart() { this.noise(0.5, 0.28, 1200); }
  pad() { this.blip(520, 0.12, 'triangle', 0.28); this.noise(0.3, 0.2, 1500); }
  driftBurst() { this.blip(620, 0.15, 'triangle', 0.3); }
  land() { this.noise(0.15, 0.2, 500); }
  fire() { this.blip(300, 0.12, 'sawtooth', 0.25); this.noise(0.15, 0.2, 2000); }
  checkpoint() { this.blip(660, 0.1); this.blip(880, 0.14); }
  finish() { for (let i = 0; i < 4; i++) setTimeout(() => this.blip(660 + i * 110, 0.18), i * 130); }
}
