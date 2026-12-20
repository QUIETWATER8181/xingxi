// 星汐 · 声境：一段无缝循环的环境配乐，加上随脚步与星迹响起的玻璃风铃。
const AMBIENT_SRC = (typeof window !== 'undefined' && window.__NOCTILUCA_AMBIENT__) || './public/ambient.m4a';

const PENTATONIC = [
  587.33, 659.25, 739.99, 880.00, 987.77,
  1174.66, 1318.51, 1479.98, 1760.00, 1975.53,
  2349.32, 2637.02, 2959.96, 3520.00, 3951.07,
];

export class DreamAudio {
  constructor() {
    this.audio = new Audio();
    this.audio.loop = true;
    this.audio.preload = 'auto';
    this.audio.src = AMBIENT_SRC;
    this.audio.volume = 0.74;
    this.muted = false;
    this.started = false;
    this.ducked = false;
    this.backgroundPaused = false;
    this.wasPlayingBeforeBackground = false;
    this.ctx = null;
    this.master = null;
    this.chimeBus = null;
    this.reverb = null;
    this.lastChime = 0;
  }

  async start() {
    if (this.backgroundPaused) return;
    this.initSynth();
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      await this.audio.play();
      this.started = true;
    } catch (err) {
      // 浏览器可能要求更直接的用户手势；main.js 会在下一次点击时重试。
      this.started = false;
    }
  }

  ensurePlaying() {
    if (this.backgroundPaused) return;
    if (!this.started) this.start();
  }

  // 页面进入后台 / 窗口失去焦点时暂停音乐与风铃；回来时恢复此前的播放状态。
  setBackgroundPaused(paused) {
    paused = !!paused;
    if (paused === this.backgroundPaused) return;
    this.backgroundPaused = paused;
    if (paused) {
      this.wasPlayingBeforeBackground = this.started && !this.audio.paused;
      if (!this.audio.paused) this.audio.pause();
      if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    } else {
      const shouldResume = this.wasPlayingBeforeBackground;
      this.wasPlayingBeforeBackground = false;
      if (shouldResume) {
        this.audio.play().then(() => { this.started = true; }).catch(() => {});
        if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      }
    }
  }

  initSynth() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.85;
      this.master.connect(ctx.destination);

      // 一段自制的长混响脉冲：指数衰减的立体声噪声
      const seconds = 3.2;
      const rate = ctx.sampleRate;
      const impulse = ctx.createBuffer(2, Math.floor(rate * seconds), rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
          const t = i / data.length;
          data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.8) * (i < rate * 0.012 ? i / (rate * 0.012) : 1);
        }
      }
      const convolver = ctx.createConvolver();
      convolver.buffer = impulse;
      const wet = ctx.createGain();
      wet.gain.value = 0.38;
      convolver.connect(wet); wet.connect(this.master);
      this.reverb = convolver;

      this.chimeBus = ctx.createGain();
      this.chimeBus.gain.value = 1.0;
      this.chimeBus.connect(this.master);
      this.chimeBus.connect(convolver);

      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (err) {
      this.ctx = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    this.audio.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.12);
    }
  }

  setDucked(ducked) {
    this.ducked = ducked;
    const target = this.muted ? 0 : ducked ? 0.36 : 0.74;
    // HTMLAudioElement 没有 setTargetAtTime，这里用简单的渐变
    const from = this.audio.volume;
    const start = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - start) / 450);
      this.audio.volume = from + (target - from) * (k * (2 - k));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /**
   * 玻璃/钟琴质感的单音。index 以 D 大调五声音阶递增。
   */
  playChime(index = 0, velocity = 0.55, pan = 0, delay = 0, bright = 1) {
    const ctx = this.ctx;
    if (!ctx || !this.chimeBus || this.muted || this.backgroundPaused) return;
    const freq = PENTATONIC[((index % PENTATONIC.length) + PENTATONIC.length) % PENTATONIC.length];
    const now = ctx.currentTime + Math.max(0, delay);
    const partials = [
      { ratio: 1.0, gain: 1.0, decay: 2.9 },
      { ratio: 2.006, gain: 0.26 * bright, decay: 1.9 },
      { ratio: 3.012, gain: 0.13 * bright, decay: 1.25 },
      { ratio: 4.23, gain: 0.06 * bright, decay: 0.8 },
    ];
    const baseGain = 0.15 * velocity;
    let panner = null;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(this.chimeBus);
    }
    const out = panner || this.chimeBus;
    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq * p.ratio;
      osc.detune.value = (Math.random() - 0.5) * 4;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(baseGain * p.gain, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
      osc.connect(g); g.connect(out);
      osc.start(now); osc.stop(now + p.decay + 0.08);
    }
  }

  playArpeggio(indices = [0, 2, 4, 7], velocity = 0.6, spacing = 0.14, pan = 0) {
    indices.forEach((n, i) => {
      this.playChime(n, velocity * (0.9 - i * 0.06), pan + (i - indices.length / 2) * 0.16, i * spacing, 1.15);
    });
  }

  playDiscover(id) {
    const seqs = {
      awaken: [0, 2, 4, 7],
      tree: [4, 7, 9, 11, 12],
      chime: [7, 9, 10, 12, 14],
      observatory: [0, 4, 7, 11, 14],
      garden: [5, 8, 10, 12, 15],
    };
    this.playArpeggio(seqs[id] || [0, 2, 4, 7], 0.72, 0.14, 0);
  }

  playFinale() {
    this.playArpeggio([0, 2, 4, 5, 7, 9, 10, 12, 14, 15], 0.72, 0.17, 0);
    this.playArpeggio([7, 11, 14], 0.4, 0.28, 0.5);
  }
}
