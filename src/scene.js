import { ThemePreset as T } from "./theme.js";
import { InstancedMesh, serif } from "./mesh.js";
import { rng, rewards } from "./engine.js";
const $ = (s) => document.querySelector(s);
const tau = Math.PI * 2,
  clamp = (x) => Math.max(0, Math.min(1, x)),
  ease = (x) => 1 - (1 - clamp(x)) ** 3;
const dot = (c, x, y, r, color) => {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
};
function text(c, str, x, y, size, color, font = serif) {
  c.fillStyle = color;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = "bold " + size + "px " + font;
  c.fillText(str, x, y);
}
function stroke(c, pts, color, width = 1) {
  c.beginPath();
  c.moveTo(...pts[0]);
  for (const p of pts.slice(1)) c.lineTo(...p);
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke();
}
const box = (e) => e.getBoundingClientRect();
function paper(c, w, h, b, tier) {
  const r = rng(31415),
    { ground: G } = T;
  c.fillStyle = G.paper;
  c.fillRect(0, 0, w, h);
  const cloud = c.createLinearGradient(0, 0, 0, h);
  cloud.addColorStop(0, "#f9edd7");
  cloud.addColorStop(0.6, "#ede8d3");
  cloud.addColorStop(1, "#e3cfaa");
  c.fillStyle = cloud;
  c.fillRect(0, 0, w, h);
  const sunX = b.x + b.width * (h < 450 ? 0.9 : 0.79),
    sunY = b.y + b.height * (h < 450 ? 0.37 : 0.22);
  c.save();
  c.globalAlpha = 0.77;
  dot(c, sunX, sunY, Math.min(b.width * 0.086, b.height * 0.112), G.sun);
  c.restore();
  for (let j = 0; j < 5; j++) {
    const base = b.top + b.height * (0.34 + j * 0.13);
    const grad = c.createLinearGradient(
      0,
      base - b.height * 0.21,
      0,
      base + b.height * 0.13,
    );
    grad.addColorStop(0, j < 2 ? G.mist : G.ridge);
    grad.addColorStop(1, "#f6f0d900");
    const heights = [];
    let noise = 0;
    for (let x = 0; x <= w + 4; x += 4) {
      let q = (x - b.x) / b.width;
      noise = noise * 0.91 + (r() - 0.5) * 5;
      const y =
        base +
        b.height *
          (0.082 * Math.sin(q * 11 + j * 3) +
            0.036 * Math.sin(q * 24 + j) +
            0.022 * Math.cos(q * 38 + j * 7) -
            0.17 * Math.abs(q - 0.5)) +
        noise;
      heights.push([x, y]);
    }
    c.globalAlpha = 0.33 + T.comboAtmosphere[tier] * 0.68;
    c.fillStyle = grad;
    const ridge = new Path2D();
    ridge.moveTo(0, base + h);
    for (const p of heights) ridge.lineTo(...p);
    ridge.lineTo(w, h);
    c.fill(ridge);
    // Batch the dry-brush hatching and pines. Avoid thousands of separate strokes on mobile.
    const hatch = new Path2D(),
      trees = new Path2D();
    for (const [x, y] of heights) {
      hatch.moveTo(x, y);
      hatch.lineTo(x - r() * 9, y + r() * b.height * 0.13);
      if (
        j > 1 &&
        r() < 0.18 &&
        Math.abs(x - b.x - b.width / 2) > b.width * 0.29
      ) {
        const a = r() * 14 + 5;
        trees.moveTo(x, y);
        trees.lineTo(x, y - a);
        for (let z = 1; z < 6; z++) {
          trees.moveTo(x - z * 0.8, y - a + z * 2);
          trees.lineTo(x, y - a + z * 1.6);
          trees.lineTo(x + z * 0.8, y - a + z * 2);
        }
      }
    }
    c.globalAlpha = 0.1;
    c.strokeStyle = G.ridge;
    c.lineWidth = 0.8;
    c.stroke(hatch);
    c.strokeStyle = T.ink.text;
    c.lineWidth = 1.25;
    c.stroke(trees);
  }
  c.globalAlpha = 1;
  if (!paper.grain) {
    const tile = Object.assign(document.createElement("canvas"), {
      width: 136,
      height: 136,
    });
    const fibres = tile.getContext("2d");
    for (const color of ["#714f3114", "#ffffff26"]) {
      const path = new Path2D();
      for (let i = 0; i < 298; i++) {
        const x = r() * 136,
          y = r() * 136;
        path.moveTo(x, y);
        path.lineTo(x + r() * 8 - 4, y + r() * 3);
      }
      fibres.strokeStyle = color;
      fibres.lineWidth = 0.7;
      fibres.stroke(path);
    }
    paper.grain = c.createPattern(tile, "repeat");
  }
  c.fillStyle = paper.grain;
  c.fillRect(0, 0, w, h);
}
function burst(c, f, x, y, t, low) {
  const tag = f.x?.t ?? 12,
    age = f.age,
    duration = 720 + (tag % 5) * 90,
    u = clamp(age / duration);
  if (u === 1) return;
  const col = T.particlePalette[tag],
    r = rng(f.x?.id || 73);
  c.save();
  c.translate(x, y);
  c.globalAlpha = 1 - u;
  c.lineCap = "round";
  const n = low ? 30 : 118;
  c.fillStyle = col;
  c.strokeStyle = col;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = r() * tau,
      v = r() * 98 + 27,
      q = 1 - (1 - u) ** 2;
    let dx = Math.cos(a) * v * q,
      dy = Math.sin(a) * v * q - u * 46,
      d = r() * 3 + 0.9;
    switch (tag) {
      case 0:
        dy = -v * 3 * u + 280 * u * u;
        dx *= 0.68;
        break;
      case 1:
        dy = -v * u * 1.6;
        dx = dx * 0.43 + 10 * Math.sin(u * 15 + a);
        d *= 1.4;
        break;
      case 2:
        dx += 90 * u - 45;
        dy = dy * 0.45 + 9 * Math.sin(dx / 40 + u * 9);
        break;
      case 3:
        if (i < 5) {
          c.moveTo(0, 0);
          for (let j = 1; j < 8; j++)
            c.lineTo((dx * j) / 7 + r() * 15, (dy * j) / 7);
          continue;
        }
        break;
      case 4:
        dy += 92 * u * u;
        dx += Math.sin(u * 7 + a) * 17;
        break;
      case 5:
        c.moveTo(dx, dy - d * 2);
        c.lineTo(dx + d, dy);
        c.lineTo(dx, dy + d * 2);
        c.lineTo(dx - d, dy);
        c.closePath();
        continue;
      case 6:
        dx = (i / n - 0.5) * 206 * q;
        dy = 30 * Math.sin((i / n) * 10 - u * 9) * q - 62 * u + r() * 9;
        d *= 0.5 + i / n;
        break;
      case 7:
        c.moveTo(dx, dy);
        c.lineTo(dx * 1.24, dy * 1.24);
        continue;
      case 8:
        c.moveTo(dx - d * 2, dy);
        c.lineTo(dx + d * 2, dy);
        c.moveTo(dx, dy - 2 * d);
        c.lineTo(dx, dy + 2 * d);
        continue;
      case 9:
        c.rect(dx, dy + 110 * u * u, d * 1.7, d);
        continue;
      case 10:
        dy = 145 * u - r() * 112;
        dx += 11 * Math.sin(u * 6 + a);
        break;
      case 11:
        dx = 84 * Math.sin(a) ** 3 * q;
        dy =
          (-65 * Math.cos(a) + 24 * Math.cos(2 * a) + 10 * Math.cos(3 * a)) *
            q -
          30 * u;
        break;
      default:
        dx *= 1.33;
        dy *= 0.52;
    }
    c.moveTo(dx + d, dy);
    c.ellipse(
      dx,
      dy,
      d,
      tag === 4 || tag === 1 ? 2.2 * d : d * 0.76,
      a + u * 5,
      0,
      tau,
    );
  }
  if ([3, 7, 8].includes(tag)) {
    c.lineWidth = 1.25;
    c.stroke();
  } else c.fill();
  if (tag === 12 || tag === 2) {
    for (let i = 0; i < 8; i++)
      stroke(
        c,
        [
          [-95 * qEase(u), -12 + i * 3],
          [30, -24 + i * 3],
          [120 * qEase(u), -18 + i * 2],
        ],
        i % 2 ? "#fffcec" : T.ink.accent,
        1,
      );
  }
  c.restore();
}
const qEase = ease;
export class Scene {
  constructor() {
    this.mesh = new InstancedMesh($("#seals"));
    this.c = $("#ink").getContext("2d");
    this.fx = $("#effects").getContext("2d");
    const gl = this.mesh.g,
      ext = gl?.getExtension("WEBGL_debug_renderer_info"),
      gpu = ext
        ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "")
        : "";
    this.low =
      !gl ||
      /swiftshader|llvmpipe|software|basic render/i.test(gpu) ||
      (navigator.hardwareConcurrency || 8) <= 4 ||
      (navigator.deviceMemory || 8) <= 3;
    this.slow = 0;
    this.t = 0;
    this.pitch = T.lightingRig.angle;
    const shadow = Object.assign(document.createElement("canvas"), {
      width: 128,
      height: 128,
    });
    const ctx = shadow.getContext("2d");
    ctx.shadowColor = "#28170575";
    ctx.shadowBlur = 13;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = "#402a2044";
    ctx.beginPath();
    ctx.roundRect(19, 23, 90, 83, 10);
    ctx.fill();
    this.shadow = shadow;
  }
  resize() {
    const dpr = Math.min(this.low ? 1.25 : 2, devicePixelRatio || 1);
    const width = Math.round(innerWidth * dpr),
      height = Math.round(innerHeight * dpr);
    for (const canvas of document.querySelectorAll("canvas")) {
      if (
        canvas.width === width &&
        canvas.height === height &&
        this.dpr === dpr
      )
        continue;
      canvas.width = width;
      canvas.height = height;
      if (canvas.id !== "seals")
        canvas.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
      this.tier = -1;
    }
    this.dpr = dpr;
    this.layout();
  }
  layout() {
    this.b = box($("#scene"));
    this.cells = [...document.querySelectorAll("#pool button")].map(box);
    this.slots = [...document.querySelectorAll("#slots button")].map(box);
  }
  draw(g, dt, tr, ghost) {
    if (!this.low && dt > 37 && dt < 200) {
      if (++this.slow > 32) {
        this.low = true;
        this.resize();
      }
    } else this.slow = Math.max(0, this.slow - 0.2);
    this.t += dt * (g.fx?.clutch && g.fx.age < 120 ? 0.35 : 1);
    const t = this.t / 1000,
      c = this.c,
      e = this.fx,
      W = innerWidth,
      H = innerHeight;
    const f = g.fx,
      b = this.b,
      w = b.width,
      h = b.height,
      mid = b.left + w / 2;
    const tier = g.combo >= 10 ? 3 : g.combo >= 5 ? 2 : g.combo >= 3 ? 1 : 0;
    // The horizon belongs to the whole viewport. Host side controls move the interactive
    // scene only, so expanding the safe area never rebuilds the landscape on first touch.
    const paperKey = [tier, W, H].join("/");
    if (this.tier !== paperKey) {
      this.tier = paperKey;
      const portrait = W <= H;
      const landscapeWidth = portrait ? W : W * 0.62;
      const vista = {
        x: 0,
        top: portrait ? H * 0.12 : H * 0.1,
        y: portrait ? H * 0.12 : H * 0.1,
        width: landscapeWidth,
        height: portrait ? H * 0.4 : H * 0.71,
      };
      paper($("#paper").getContext("2d"), W, H, vista, tier);
    }
    c.clearRect(0, 0, W, H);
    e.clearRect(0, 0, W, H);
    let items = [];
    const report = g.phase === "over",
      zoom = report ? ease(g.elapsed / 600) : 0;
    const success = f && rewards[f.kind],
      age = f?.age ?? 1e5;
    const pulse = success ? Math.exp(-age / 175) * Math.sin(age / 58) : 0;
    const targetPitch = 40 - 2 * pulse - zoom * 25;
    this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-dt / 70));
    const shake = tier >= 2 ? 3 * pulse : 0;
    const size =
      Math.max(23, Math.min(w * 0.185, h * 0.325, 100)) * (1 + pulse * 0.06);
    const pySize = Math.min(21, size * 0.34);
    const pyLineOffset = Math.min(12, Math.max(8, pySize * 0.58 + 2));
    const needBelow = size * 0.62 + pySize * 0.5 + pyLineOffset + 7;
    const rawBaseline =
      b.top +
      h * ((h < 185 ? 0.55 : 0.64) - 0.31 * zoom) +
      Math.sin(t * 1.7) * 2 +
      shake;
    const baseline = report
      ? rawBaseline
      : Math.max(
          b.top + size * 0.55,
          Math.min(rawBaseline, b.bottom - needBelow),
        );
    const recent = g.chain.slice(-9);
    const sway = Math.sin(t) * w * 0.018;
    const path = (u) => [
      mid + Math.sin(u * 8.6) * w * 0.284 + sway,
      baseline - u * (baseline - b.top) * 0.91,
    ];
    c.save();
    c.beginPath();
    c.rect(b.x, b.y, w, h);
    c.clip();
    const birds = new Path2D();
    for (let j = 0; j < 4; j++) {
      const x = b.left + w * (0.16 + j * 0.051) + 10 * Math.sin(t * 0.6 + j),
        y = b.top + h * (0.14 + (j % 3) * 0.04),
        v = 3 * Math.sin(t * 3 + j);
      birds.moveTo(x - 6, y - v);
      birds.lineTo(x, y);
      birds.lineTo(x + 6, y - 3 - v);
    }
    c.lineWidth = 1.2;
    c.strokeStyle = "#345249ac";
    c.stroke(birds);
    const r = rng(832);
    // Cache local brush geometry. Move the path and its seals with the same transform.
    const inkKey = [w, h].join("/");
    if (this.inkKey !== inkKey) {
      this.inkKey = inkKey;
      const fibres = [new Path2D(), new Path2D()],
        specks = new Path2D();
      const noise = rng(380);
      const tall = h * (h < 185 ? 0.55 : 0.64);
      for (let i = 0; i < 8; i++) {
        const path = fibres[i % 2];
        for (let j = 0; j <= 52; j++) {
          const u = j / 52,
            weight = (1 - u) * Math.min(1, h / 205);
          const px =
              Math.sin(u * 8.6) * w * 0.284 + (i - 4 + noise()) * weight * 2.7,
            py = -u * tall * 0.91 + weight * (noise() * 6 + i);
          if (j === 0) path.moveTo(px, py);
          else path.lineTo(px, py);
        }
      }
      for (let i = 0; i < 25; i++) {
        const a = noise(),
          x = Math.sin(a * 8.6) * w * 0.284 + (noise() - 0.5) * 29,
          y = -a * tall * 0.91 + noise() * 12;
        specks.moveTo(x, y);
        specks.arc(x, y, 0.4 + noise() * 1.1, 0, tau);
      }
      this.brush = { fibres, specks, tall };
    }
    const { fibres, specks, tall } = this.brush;
    c.save();
    c.translate(mid + sway, baseline);
    c.scale(1, (baseline - b.top) / tall);
    c.lineCap = "round";
    c.lineWidth = 1.8;
    c.strokeStyle = "#21443672";
    c.stroke(fibres[0]);
    c.lineWidth = 1;
    c.strokeStyle = "#3e675b66";
    c.stroke(fibres[1]);
    c.fillStyle = "#33564b66";
    c.fill(specks);
    c.restore();
    const gold = tier > 1,
      dust = new Path2D();
    for (
      let i = 0;
      i < (tier === 3 ? (this.low ? 25 : 54) : tier === 2 ? 24 : 9);
      i++
    ) {
      const x = b.x + r() * w + Math.cos(t + i) * 8,
        y = b.y + ((r() * h + t * (gold ? 18 : 9)) % h);
      dust.rect(x, y, r() * 4 + 1, 1 + r() * 2);
    }
    c.fillStyle = gold ? "#c8973f99" : tier ? "#629b8860" : "#ac76573b";
    c.fill(dust);
    c.restore();
    function tile(x, y, s, char, mat, alpha = 1, shadow = true) {
      if (shadow) {
        if (alpha !== 1) c.globalAlpha = alpha;
        if (!this.low)
          c.drawImage(
            this.shadow,
            x - s * 0.66,
            y - s * 0.5,
            s * 1.36,
            s * 1.36,
          );
        else {
          c.fillStyle = "#402a2044";
          c.fillRect(x - s * 0.46, y - s * 0.26, s * 0.97, s * 0.91);
        }
        if (alpha !== 1) c.globalAlpha = 1;
      }
      items.push([x, y, s, char, mat, alpha]);
    }
    const put = tile.bind(this);
    // The outgoing seal is the actual previous tail, independent of the incoming word.
    const linking = success && age < 380 && !report;
    const shown = linking ? f.x : g.tail;
    const from = {
      x: mid + w * (h < 160 ? 0.424 : 0.346),
      y:
        h < 160
          ? Math.max(b.top + 35, baseline - size * 0.98)
          : baseline - size * 0.99,
      s: Math.max(17, size * 0.53),
    };
    const to = { x: mid - 1.5 * size * 1.12, y: baseline };
    let oldPoint;
    if (zoom < 1) {
      for (let j = 0; j < recent.length - 1; j++) {
        const k = recent.length - 1 - j,
          u = 0.32 + (0.65 * (k - 1)) / 7,
          [x, y] = path(u);
        const s = Math.min(size * 0.48, h * 0.106) * (1 - u * 0.48);
        if (linking && recent[j].id === f.prev.id) continue;
        const old = f?.kind === "repeat" && recent[j].id === f.x.id;
        if (old) oldPoint = [x, y];
        put(
          x,
          y,
          s,
          recent[j].w[3],
          old ? 3 : 1,
          (1 - zoom) * (old ? 1 : 0.76),
          false,
        );
      }
    }
    if (linking) put(from.x, from.y, from.s, f.prev.w[3], 1, 1, false);
    if (zoom > 0) {
      const count = g.chain.length,
        cols = Math.ceil(Math.sqrt(count * 1.8)),
        rows = Math.ceil(count / cols);
      const span = Math.min((w * 0.88) / cols, (h * 0.54) / rows, 54);
      let prev;
      for (let i = 0; i < count; i++) {
        const row = Math.floor(i / cols),
          col = i % cols,
          px = mid + ((row % 2 ? cols - 1 - col : col) - (cols - 1) / 2) * span,
          py = b.top + h * 0.12 + (row + 0.5) * span;
        if (prev) stroke(c, [prev, [px, py]], T.connector.line, 2);
        prev = [px, py];
        if (count < 190)
          put(
            px,
            py,
            span * 0.74,
            g.chain[i].w[3],
            i === count - 1 ? 2 : 1,
            zoom,
            false,
          );
        else dot(c, px, py, span * 0.37, T.ink.text);
      }
    }
    const gap = size * 1.12,
      lastX = mid + gap * 1.5;
    if (zoom < 1) {
      for (let i = 0; i < 4; i++) {
        const fall = success ? 1 - ease((age - i * 45) / 180) : 0;
        const jump =
          success && age < 380
            ? Math.sin(Math.PI * clamp((age - i * 45) / 180)) * 5
            : 0;
        const glyphY = baseline - size * 0.68 * fall + jump;
        if (!i) to.y = glyphY;
        put(
          mid + (i - 1.5) * gap,
          glyphY,
          size,
          shown.w[i],
          i === 3
            ? f?.kind === "gold" && age < 740
              ? 2
              : 1
            : i === 0 && success && f.kind !== "sound"
              ? 1
              : 0,
          (1 - zoom) * (1 - fall * 0.76),
        );
      }
      const labelY = Math.min(
        b.bottom - pyLineOffset - 4,
        baseline + size * 0.62 + pySize * 0.5 + 3,
      );
      text(e, shown.last, lastX, labelY, pySize, T.ink.accent, "Georgia");
      stroke(
        e,
        [
          [lastX - size * 0.29, labelY + pyLineOffset],
          [lastX + size * 0.29, labelY + pyLineOffset - 1],
        ],
        T.ink.accent,
        1.6,
      );
    }
    if (f && success && age < (g.wash ? 380 : 1150) && !report) {
      e.save();
      e.beginPath();
      e.rect(b.x, b.y, w, h);
      e.clip();
      burst(e, f, mid, baseline - size * 0.54, t, this.low);
      const u = clamp(age / 380),
        col = f.kind === "sound" ? T.ink.accent : T.connector.thread;
      if (u < 1) {
        e.save();
        e.strokeStyle = col;
        e.lineWidth = 2;
        const cx = (from.x + to.x) / 2,
          cy = Math.min(from.y, to.y) - size * 0.42;
        e.beginPath();
        e.moveTo(from.x, from.y);
        e.quadraticCurveTo(cx, cy, to.x, to.y);
        e.stroke();
        for (let j = 0; j < (f.kind === "sound" ? 1 : 2); j++) {
          e.beginPath();
          e.arc(from.x, from.y, (0.54 + u * 0.32 + j * 0.17) * from.s, 0, tau);
          e.stroke();
        }
        for (let j = 0; j < 12; j++) {
          const q = clamp(u - j / 70),
            r = 1 - q;
          dot(
            e,
            r * r * from.x + 2 * r * q * cx + q * q * to.x,
            r * r * from.y + 2 * r * q * cy + q * q * to.y,
            5 - j * 0.35,
            T.ink.text,
          );
        }
        e.restore();
      }
      const y =
        h < 208 ? b.top + 13 : Math.max(b.top + 38, baseline - size * 1.65);
      const msg = f.prev.last + " → " + f.x.first;
      const compact = h < 208;
      e.fillStyle = "#fff8e4e8";
      e.beginPath();
      if (compact) e.roundRect(mid - w * 0.46, b.top + 2, w * 0.92, 20, 6);
      else e.roundRect(mid - 94, y - 36, 188, 49, 10);
      e.fill();
      text(
        e,
        msg,
        h < 208 ? mid - w * 0.21 : mid,
        y,
        h < 208 ? Math.min(13, w * 0.055) : 17,
        T.ink.text,
        "Georgia",
      );
      text(
        e,
        g.practice
          ? tr("match" + f.match)
          : tr(f.clutch ? "clutch" : f.kind) +
              "  +" +
              rewards[f.kind][0] +
              (rewards[f.kind][1]
                ? "  +" + rewards[f.kind][1] + tr("duration")
                : ""),
        h < 208 ? mid + w * 0.23 : mid,
        h < 208 ? y : y - 24,
        h < 208 ? Math.min(11, w * 0.041) : 15,
        T.ink.accent,
      );
      if (f.kind === "gold" && age < 780) {
        e.save();
        e.translate(to.x + size * 0.38, to.y - size * 0.4);
        e.rotate(-0.15);
        e.fillStyle = "#b93320";
        e.fillRect(-14, -14, 28, 28);
        text(e, f.x.w[0], 0, 0, 21, "#ffeb99");
        e.restore();
      }
      e.restore();
      if (f.clutch && age >= 120 && age < 520) {
        e.fillStyle = "rgba(255,204,68," + 0.4 * (1 - (age - 120) / 400) + ")";
        e.fillRect(0, 0, W, H);
      }
    }
    if (g.wash && age >= 380 && age < 1150 && !report) {
      e.save();
      e.strokeStyle = "#fffbeb";
      e.lineWidth = 12;
      e.beginPath();
      e.arc(mid, baseline, (age - 380) * 0.35, 0, tau);
      e.stroke();
      text(e, tr("wash"), mid, b.top + 17, 18, T.ink.accent);
      e.restore();
    }
    if (g.phase === "breaking" || g.phase === "retry") {
      const p = this.slots[1],
        x = p.right,
        y = p.top + p.height / 2;
      const u = clamp(
        age / (g.practice ? 220 : f.kind === "repeat" ? 650 : 205),
      );
      if (f.kind === "repeat") {
        const distant = g.chain.length - 1 - f.old > 8;
        const [ox, oy] = distant
          ? [b.left + 44, b.top + 30]
          : oldPoint || [mid, baseline];
        stroke(
          e,
          [
            [x, y],
            [x + (ox - x) * ease(u * 2), y + (oy - y) * ease(u * 2)],
          ],
          "#c12219",
          3,
        );
        e.fillStyle = T.ink.accent;
        e.fillRect(ox - 38, oy - 12, 76, 24);
        text(e, f.w, ox, oy, 16, "white");
      }
      if (!g.practice)
        for (let i = 0; i < (this.low ? 31 : 58); i++)
          dot(
            e,
            x + (r() - 0.5) * 180 * (1 + u),
            y + (r() - 0.6) * 160 * u,
            r() * 5 * (1 - u),
            i % 3 ? T.ink.text : T.ink.accent,
          );
    }
    if (!report) {
      this.cells.forEach((p, i) => {
        if (!g.picks.includes(i) && g.pool[i])
          put(
            p.x + p.width / 2,
            p.y + p.height * 0.445,
            Math.min(p.width * 0.95, p.height * 0.92),
            g.pool[i],
            0,
          );
        if (i === ghost) {
          dot(e, p.x + p.width * 0.64, p.y + p.height * 0.65, 14, "#ffffff77");
          dot(e, p.x + p.width * 0.64, p.y + p.height * 0.65, 8, "white");
        }
      });
    }
    if (!g.practice && g.time <= 3 && g.active) {
      for (const x of [0, W])
        for (const y of [0, H]) {
          const grad = e.createRadialGradient(x, y, 0, x, y, 135);
          grad.addColorStop(
            0,
            "rgba(193,32,15," + (0.36 + 0.2 * Math.sin(t * 12)) + ")",
          );
          grad.addColorStop(1, "#b4110000");
          e.fillStyle = grad;
          e.fillRect(0, 0, W, H);
        }
      dot(e, W / 2, b.top + ((t * 75 * (4 - g.time)) % h), 3, T.ink.accent);
    }
    this.mesh.draw(items, W, H, this.pitch);
  }
}
