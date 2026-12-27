const random = (a, b) => a + Math.random() * (b - a);
const notes = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25];
const floor = 0.0001;
function stop(source, at = 0) {
  try {
    source.stop(at);
  } catch {
    source.disconnect();
    source.onended?.();
  }
}
function ramp(param, t, value, seconds) {
  const cur = param.value;
  param.cancelScheduledValues(t);
  param.setValueAtTime(cur, t);
  param.linearRampToValueAtTime(value, t + seconds);
}
export class Audio {
  nodes = new Set();
  get activated() {
    // Older WebViews need an observed input event as proof of activation.
    return (
      globalThis.navigator?.userActivation?.hasBeenActive ?? this.gestureSeen
    );
  }
  sync(on, demo, play, practice, prefs, unlock) {
    this.on = on && !demo && prefs.sfx;
    if (!this.on || this.demo !== demo) {
      for (const node of this.nodes) {
        node.disconnect();
        stop(node);
      }
      this.nodes.clear();
    }
    this.demo = demo;
    this.want = on && !demo && play && prefs.ambience;
    this.practice = practice;
    if (unlock) this.unlocked = true;
    // Remember early host unlocks, but create nothing until the browser
    // has seen a gesture and the human session can actually play sound.
    if (
      this.unlocked &&
      (this.on || this.want) &&
      !document.hidden &&
      this.activated
    ) {
      try {
        if (!this.ctx) {
          this.ctx = new AudioContext();
          this.ctx.onstatechange = () => this.refresh();
        }
        if (this.ctx.state !== "running" && (!this.resuming || unlock)) {
          const p = this.ctx
            .resume()
            .catch(() => {})
            .then(() => {
              if (this.resuming === p) this.resuming = null;
              this.refresh();
            });
          this.resuming = p;
        }
      } catch {}
    }
    this.refresh();
  }
  refresh() {
    const c = this.ctx,
      bg = this.bg;
    if (!c || bg?.stopping) return;
    if (
      !this.want ||
      c.state !== "running" ||
      document.hidden ||
      (bg && bg.practice !== this.practice)
    ) {
      if (!bg) return;
      bg.stopping = true;
      clearTimeout(bg.timer);
      ramp(bg.bgmGain.gain, c.currentTime, floor, 0.2);
      const release = () => {
        if (this.bg !== bg) return;
        clearTimeout(bg.cleanup);
        for (const n of bg.nodes) n.disconnect();
        this.bg = null;
        this.refresh();
      };
      bg.lfo.onended = release;
      // Schedule silence on the audio clock even when background timers are throttled.
      for (const o of bg.sources) stop(o, c.currentTime + 0.2);
      if (this.bg === bg) bg.cleanup = setTimeout(release, 220);
      return;
    }
    if (bg) return;
    const bgmGain = c.createGain(),
      t = c.currentTime;
    this.bg = {
      bgmGain,
      fadeEnd: t + 0.9,
      pad: c.createGain(),
      practice: this.practice,
      nodes: new Set([bgmGain]),
      sources: new Set(),
    };
    bgmGain.gain.setValueAtTime(floor, t);
    bgmGain.gain.linearRampToValueAtTime(0.9, t + 0.35);
    bgmGain.gain.linearRampToValueAtTime(1, this.bg.fadeEnd);
    bgmGain.connect(c.destination);
    const low = this.filter(760),
      bed = c.createGain(),
      depth = c.createGain(),
      harmonic = c.createGain(),
      { pad } = this.bg;
    this.bg.nodes.add(bed).add(depth).add(harmonic).add(pad);
    bed.gain.value = 0.048;
    depth.gain.value = 0.0035;
    harmonic.gain.value = 0.28;
    harmonic.connect(bed);
    bed.connect(pad);
    pad.connect(low);
    depth.connect(bed.gain);
    this.bg.lfo = this.osc(0.09, depth);
    this.osc(196, bed);
    this.osc(261.63, bed).detune.value = 2;
    this.osc(392, harmonic);
    // Place the opening attack on the audio clock, independent of frame stalls.
    this.pluck(t + 0.46);
  }
  filter(hz) {
    const f = this.ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 0.7;
    f.frequency.value = hz;
    f.connect(this.bg.bgmGain);
    this.bg.nodes.add(f);
    return f;
  }
  osc(freq, out, at = 0, type = "sine") {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.connect(out);
    this.bg.nodes.add(o);
    this.bg.sources.add(o);
    o.start(at);
    return o;
  }
  pluck(t) {
    const bg = this.bg,
      c = this.ctx,
      end = t + random(1.65, 2.4),
      hz = notes[Math.floor(Math.random() * notes.length)],
      low = this.filter(1500),
      env = c.createGain(),
      overtone = c.createGain();
    // Leave room for the attack without increasing the combined peak.
    const pad = bg.pad.gain;
    pad.setValueAtTime(1, t - 0.05);
    pad.linearRampToValueAtTime(0.2, t + 0.01);
    pad.linearRampToValueAtTime(1, t + 0.38);
    low.frequency.setValueAtTime(1500, t);
    low.frequency.exponentialRampToValueAtTime(480, end);
    env.gain.setValueAtTime(floor, t);
    env.gain.linearRampToValueAtTime(random(0.103, 0.107), t + 0.025);
    env.gain.exponentialRampToValueAtTime(floor, end);
    env.connect(low);
    overtone.gain.value = 0.18;
    overtone.connect(env);
    bg.nodes.add(env).add(overtone);
    const base = this.osc(hz, env, t),
      high = this.osc(hz * 2, overtone, t, "triangle");
    base.onended = () => {
      for (const n of [base, high, low, env, overtone]) {
        n.disconnect();
        bg.nodes.delete(n);
        bg.sources.delete(n);
      }
    };
    stop(base, end);
    stop(high, end);
    const interval = bg.practice ? random(2.6, 4.6) : random(1.8, 3.4);
    bg.timer = setTimeout(
      () => {
        if (this.bg !== bg || bg.stopping) return;
        this.refresh();
        if (!bg.stopping) this.pluck(c.currentTime + 0.06);
      },
      1000 * (t - c.currentTime + interval - 0.06),
    );
  }
  tone(freq, end, duration, level, wave = "sine") {
    const c = this.ctx;
    if (!this.on || c?.state !== "running") return;
    const o = c.createOscillator(),
      a = c.createGain(),
      t = c.currentTime;
    o.type = wave;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(end, t + duration);
    a.gain.setValueAtTime(0.0001, t);
    a.gain.linearRampToValueAtTime(level, t + 0.004);
    a.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(a);
    a.connect(c.destination);
    o.onended = () => {
      this.nodes.delete(o);
      o.disconnect();
      a.disconnect();
    };
    this.nodes.add(o);
    o.start();
    stop(o, t + duration + 0.01);
  }
  hit(n, kind) {
    if (this.on && this.bg && !this.bg.stopping) {
      const param = this.bg.bgmGain.gain,
        t = this.ctx.currentTime;
      ramp(param, t, Math.min(0.48, param.value), 0.025);
      param.linearRampToValueAtTime(1, Math.max(t + 0.5, this.bg.fadeEnd));
    }
    this.tone(206, 62, 0.12, 0.18, "triangle");
    if (["wrong", "repeat", "invalid", "timeout"].includes(kind)) {
      for (const v of [377, 809, 1347, 2321])
        this.tone(v, v * 0.37, 0.29, 0.046, "triangle");
    } else {
      const f = [261.63, 293.66, 329.63, 392, 440][n % 5];
      this.tone(f, f, 0.3, 0.12);
      if (kind) this.tone(440, 440, 0.42, 0.08);
      if (kind === "gold" || kind === "tone")
        for (const k of [2, 3, 4.02]) this.tone(f * k, f * k, 0.7, 0.066);
    }
  }
}
