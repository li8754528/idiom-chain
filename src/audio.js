export class Audio {
  nodes = new Set();
  sync(on, demo) {
    if (this.demo !== demo) {
      for (const node of this.nodes) {
        node.disconnect();
        node.stop();
      }
      this.nodes.clear();
    }
    this.on = on;
    this.demo = demo;
    if (!on) {
      for (const node of this.nodes) {
        node.disconnect();
        node.stop();
      }
      this.nodes.clear();
      this.ctx?.suspend().catch(() => {});
    } else
      try {
        this.ctx ??= new AudioContext();
        if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
      } catch {}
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
