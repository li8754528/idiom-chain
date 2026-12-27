const random = (a, b) => a + Math.random() * (b - a);
const notes = [196, 220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33];
const floor = 0.0001;
function ramp(param, t, value, seconds) {
  const cur = param.value;
  param.cancelScheduledValues(t);
  param.setValueAtTime(cur, t);
  param.linearRampToValueAtTime(value, t + seconds);
}
export class Audio {
  nodes = new Set();
  sync(on, demo, play, practice, prefs, unlock) {
    this.on = on && prefs.sfx;
    if (!this.on || this.demo !== demo) {
      for (const node of this.nodes) {
        node.disconnect();
        node.stop();
      }
      this.nodes.clear();
    }
    this.demo = demo;
    this.want = on && !demo && play && prefs.ambience;
    this.practice = practice;
    if (unlock) this.unlocked = true;
    if (on && this.unlocked && (this.on || this.want)) {
      try {
        if (!this.ctx) {
          this.ctx = new AudioContext();
          this.ctx.onstatechange = () => this.refresh();
        }
        if (this.ctx.state !== "running" && !this.resuming) {
          this.resuming = this.ctx
            .resume()
            .catch(() => {})
            .then(() => {
              this.resuming = null;
              this.refresh();
            });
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
      // Schedule silence on the audio clock even when background timers are throttled.
      for (const o of bg.sources) o.stop(c.currentTime + 0.2);
      const release = () => {
        if (this.bg !== bg) return;
        clearTimeout(bg.cleanup);
        for (const n of bg.nodes) n.disconnect();
        this.bg = null;
        this.refresh();
      };
      bg.bed.onended = release;
      bg.cleanup = setTimeout(release, 220);
      return;
    }
    if (bg) return;
    const bgmGain = c.createGain(),
      t = c.currentTime;
    this.bg = {
      bgmGain,
      fadeEnd: t + 0.9,
      practice: this.practice,
      nodes: new Set([bgmGain]),
      sources: new Set(),
    };
    bgmGain.gain.setValueAtTime(floor, t);
    bgmGain.gain.linearRampToValueAtTime(1, t + 0.9);
    bgmGain.connect(c.destination);
    const low = this.filter(400),
      bed = c.createGain(),
      depth = c.createGain();
    this.bg.nodes.add(bed).add(depth);
    bed.gain.value = 0.007;
    depth.gain.value = 0.001;
    bed.connect(low);
    depth.connect(bed.gain);
    this.osc(0.07, depth);
    this.bg.bed = this.osc(130.81, bed);
    this.osc(196, bed).detune.value = 2;
    this.schedule();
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
  osc(freq, out) {
    const o = this.ctx.createOscillator();
    o.frequency.value = freq;
    o.connect(out);
    this.bg.nodes.add(o);
    this.bg.sources.add(o);
    o.start();
    return o;
  }
  schedule() {
    const bg = this.bg;
    bg.timer = setTimeout(
      () => {
        if (this.bg !== bg || bg.stopping) return;
        this.refresh();
        if (bg.stopping) return;
        const c = this.ctx,
          t = c.currentTime,
          end = t + random(1.8, 3.2),
          hz = notes[Math.floor(Math.random() * notes.length)],
          low = this.filter(900),
          env = c.createGain(),
          overtone = c.createGain();
        low.frequency.setValueAtTime(900, t);
        low.frequency.exponentialRampToValueAtTime(320, end);
        env.gain.setValueAtTime(floor, t);
        env.gain.linearRampToValueAtTime(
          random(0.024, 0.032),
          t + random(0.02, 0.035),
        );
        env.gain.exponentialRampToValueAtTime(floor, end);
        env.connect(low);
        overtone.gain.value = 0.25;
        overtone.connect(env);
        bg.nodes.add(env).add(overtone);
        const base = this.osc(hz, env),
          high = this.osc(hz * 2, overtone);
        high.type = "triangle";
        base.onended = () => {
          for (const n of [base, high, low, env, overtone]) {
            n.disconnect();
            bg.nodes.delete(n);
            bg.sources.delete(n);
          }
        };
        base.stop(end);
        high.stop(end);
        this.schedule();
      },
      1000 * (bg.practice ? random(4, 7.5) : random(2.8, 5.5)),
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
    a.gain.linearRampToValueAtTime(level * (this.demo ? 0.7 : 1), t + 0.004);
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
    o.stop(t + duration + 0.01);
  }
  hit(n, kind) {
    if (this.on && this.bg && !this.bg.stopping) {
      const param = this.bg.bgmGain.gain,
        t = this.ctx.currentTime;
      ramp(param, t, Math.min(0.65, param.value), 0.04);
      param.linearRampToValueAtTime(1, Math.max(t + 0.42, this.bg.fadeEnd));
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
