// Exercise the shipped bundle with an isolated host and native Web Audio.
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { index, Book, Round } from "../src/engine.js";
const json = (p) => JSON.parse(readFileSync(p));
const core = index(json("dict-core.json")),
  full = index(json("packs/dict-full.json"));
const browser = await chromium.launch({
  channel: "chrome",
  args: [
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=document-user-activation-required",
  ],
});
mkdirSync(".evidence", { recursive: true });
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  locale: "zh-CN",
});
const errors = [],
  external = [];
page.setDefaultTimeout(5000);
page.on("pageerror", (e) => (console.error(e.message), errors.push(e.message)));
const diagnostics = [];
page.on("console", (msg) => {
  if (!["warning", "error"].includes(msg.type())) return;
  if (
    msg.location().url.endsWith("/packs/dict-full.json") &&
    msg.text().includes("404") &&
    (tiny || fixture)
  )
    return;
  diagnostics.push(msg.text());
  console.log("unexpected console", msg.type(), msg.text());
});
const root = "http://127.0.0.1:19846/";
let fixture, release, tiny;
await page.route("**/*", async (r) => {
  const u = new URL(r.request().url()),
    path = u.pathname.slice(1);
  if (u.origin + "/" !== root || r.request().resourceType() === "media") {
    external.push(path);
    return r.abort();
  }
  if (path === "host")
    return r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><style>*{margin:0;border:none}iframe{width:100vw;height:100vh}</style><script>
  window.logs=[]; window.seedStore=${JSON.stringify(fixture)};
  onmessage=e=>{
    const m=e.data;
    if(!m?.__g)return;
    logs.push(m);
    if(location.search && m.type==="ready" && !window.booted) {
      window.booted=true;
      for (const ev of [{type:"init",mode:"ai",muted:false},{type:"run",on:true},{type:"mode",mode:"human"}])
        e.source.postMessage({__h:1,...ev},"*");
    }
    if(m.type==="platform") {
      const data=m.op==="hello"?{capabilities:{boards:true,globalBoard:true},leaderboards:[{id:"classic"}]}:
        m.op==="view.globalBoard"?{status:"ok",players:[{id:"test",name:"墨客",rank:1,score:299950}]}:{ok:true};
      e.source.postMessage({__h:1,type:"platform",v:1,id:m.id,ok:true,data},"*");
    }
  }</script><iframe src="index.html?lang=zh-CN"></iframe>`,
    });
  if (tiny && path === "dict-core.json") return r.fulfill({ json: tiny });
  if (tiny && path === "packs/dict-full.json")
    return r.fulfill({ status: 404, body: "offline" });
  if (path === "packs/dict-full.json" && fixture) {
    const code = await new Promise((res) => (release = res));
    if (code === 404) return r.fulfill({ status: 404, body: "offline" });
  }
  return r.fulfill({ path });
});
await page.addInitScript(() => {
  if (parent === window) return;
  addEventListener("message", (e) => {
    if (e.data?.__h && e.data.type === "mode")
      console.log("handoff", navigator.userActivation?.hasBeenActive);
  });

  if (parent.seedStore)
    window.name = JSON.stringify({
      feedStore: {
        slot: parent.seedStore,
        "xd.resume.v1": JSON.stringify({ key: "slot", kind: "round" }),
      },
    });
  const live = new Set(),
    stats = (window.soundStats = {
      max: 0,
      beds: 0,
      hits: 0,
      notes: 0,
      contexts: 0,
    });
  // Stable deal sequence, while Web Audio still uses native Math.random.
  const native = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = (arr) =>
    arr instanceof Uint32Array && arr.length === 1 ? arr.fill(13) : native(arr);
  const C = AudioContext;
  window.AudioContext = class extends C {
    constructor() {
      super();
      stats.contexts++;
      window.audioClock = this;
      window.meters = {};
      for (const name of ["mix", "note", "pad"]) {
        const meter = this.createAnalyser();
        meter.fftSize = 32768;
        meters[name] = meter;
      }
    }
  };
  // Parallel analysis taps capture the actual rendered samples without
  // changing the production signal path or replacing the audio clock.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    if (dest === this.context.destination) connect.call(this, meters.mix);
    if (this instanceof BiquadFilterNode)
      connect.call(
        this,
        this.frequency.value === 1500 ? meters.note : meters.pad,
      );
    return connect.call(this, dest, ...rest);
  };
  window.measure = (name, from, to) => {
    const meter = meters[name],
      samples = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(samples);
    const now = audioClock.currentTime,
      rate = audioClock.sampleRate;
    let max = 0,
      energy = 0,
      n = 0,
      peakAt = 0,
      first = null;
    for (let i = 0; i < samples.length; i++) {
      const t = now + (i - samples.length) / rate;
      if (t < from || t > to) continue;
      const a = Math.abs(samples[i]);
      if (first === null && a > 0.001) first = t;
      if (a > max) {
        max = a;
        peakAt = t;
      }
      energy += a * a;
      n++;
    }
    if (!n) throw Error("empty audio sample");
    const db = (v) => +(20 * Math.log10(Math.max(v, 1e-8))).toFixed(2);
    return { rms: db(Math.sqrt(energy / n)), peak: db(max), n, first, peakAt };
  };
  const set = AudioParam.prototype.setValueAtTime;
  AudioParam.prototype.setValueAtTime = function (hz, t) {
    if (hz === 206) stats.hits++;
    if (hz === 1500) stats.notes++;
    return set.call(this, hz, t);
  };
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...args) {
    const hz = this.frequency.value;
    if (Math.abs(hz - 0.09) < 0.001) {
      stats.started = this.context.currentTime;
      live.add(this);
      stats.beds = live.size;
      stats.max = Math.max(stats.max, live.size);
      this.addEventListener("ended", () => {
        live.delete(this);
        stats.beds = live.size;
      });
    }

    return start.apply(this, args);
  };
});
const f = () => page.frames()[1],
  loc = (s) => f().locator(s),
  act = (k) =>
    loc('[data-do="' + k + '"]')
      .first()
      .evaluate((b) => b.click());
const post = (type, extra = {}) =>
  page.evaluate((m) => frames[0].postMessage({ __h: 1, ...m }, "*"), {
    type,
    ...extra,
  });
const until = (fn, arg) => f().waitForFunction(fn, arg);
const pause = (ms) => page.waitForTimeout(ms);
const stats = () => f().evaluate(() => soundStats);
const beds = (n) => until((n) => soundStats.beds === n, n);
const saves = () =>
  page.evaluate(() =>
    logs.filter((m) => m.type === "store").map((m) => JSON.parse(m.data.slot)),
  );
const lastSave = async () => (await saves()).at(-1);
const shot = (name) =>
  page.screenshot({ path: ".evidence/v12-" + name + ".png" });
const pool = () =>
  loc("#pool button").evaluateAll((a) => a.map((x) => x.ariaLabel));
const play = (word) =>
  f().evaluate((word) => {
    for (const c of word) {
      const el = [
        ...document.querySelectorAll("#pool button:not(.picked)"),
      ].find((b) => b.ariaLabel === c);
      if (!el) throw Error("missing " + c + " in " + word);
      el.click();
    }
  }, word);
const bad = async () => {
  const chars = await pool();
  for (let i = 0; i < chars.length; i++) {
    const w = [...chars.slice(i), ...chars.slice(0, i)].slice(0, 4).join("");
    if (!full.word.has(w)) return play(w);
  }
  throw Error("no bad word");
};
async function open(slot, gesture = "demo") {
  fixture = slot;
  // Playwright evaluate() itself grants activation, so let the host take
  // over without any driver-side script before the first real gesture.
  if (gesture === "none") {
    const handoff = page.waitForEvent("console", (m) =>
      m.text().startsWith("handoff"),
    );
    await page.goto(root + "host?noGesture");
    assert.equal((await handoff).text(), "handoff false");
    await pause(80);
    return;
  }
  await page.goto(root + "host");
  await page.waitForFunction(() => logs.some((m) => m.type === "ready"));
  await post("init", { mode: "ai", muted: false });
  await post("run", { on: true });
  assert(await loc("#mode-btn").isHidden());
  if (gesture === "early") await post("unlock");
  await page.mouse.click(30, 110);
  await pause(60);
  assert.equal(
    (await stats()).contexts,
    0,
    "AI must not create an audio context",
  );
  assert.equal((await stats()).hits, 0);
  assert.equal((await stats()).beds, 0);
  await post("mode", { mode: "human", resume: !!slot });
  await loc("#mode-btn").waitFor({ state: "visible" });
}
const languages = ["es", "ar", "fr", "ru", "zh-CN"];
async function checkLayout(tag) {
  const result = await f().evaluate(() => {
    const $ = (s) => document.querySelector(s);
    const main = $("#veil").hidden,
      root = $(main ? "#page" : "#panel");
    const buttons = [...root.querySelectorAll("button")].filter(
      (b) => b.offsetWidth,
    );
    const bounds = root.getBoundingClientRect(),
      fail = [];
    const list = buttons.map((b) => b.getBoundingClientRect());
    // Only the visible part of an independently scrolled list can cover a sibling.
    const visible = list.map((r, i) => {
      const box = buttons[i].closest(".list");
      if (!box || getComputedStyle(box).overflowY === "visible") return r;
      const b = box.getBoundingClientRect();
      return {
        top: Math.max(b.top, r.top),
        bottom: Math.min(b.bottom, r.bottom),
        left: r.left,
        right: r.right,
      };
    });
    for (const [i, a] of list.entries()) {
      const el = buttons[i];
      if (
        a.width < 44 ||
        a.height < 44 ||
        (!el.closest(".filters") &&
          (a.left < bounds.left - 0.1 || a.right > bounds.right + 0.1)) ||
        (main && (a.top < bounds.top - 3 || a.bottom > bounds.bottom + 1)) ||
        visible
          .slice(i + 1)
          .some(
            (b) =>
              Math.min(visible[i].bottom, b.bottom) -
                Math.max(visible[i].top, b.top) >
                0.1 &&
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.1,
          )
      )
        fail.push([el.id || el.dataset.do, a.toJSON()]);
    }
    if (!main) {
      for (const el of [
        ...buttons,
        ...root.querySelectorAll(".miss-card,.list"),
      ]) {
        if (el.scrollWidth > el.clientWidth + 1)
          fail.push([
            "text overflow",
            el.dataset.do || el.className,
            el.innerText.slice(0, 42),
            el.scrollWidth,
            el.clientWidth,
          ]);
      }
      const train = $(".report-title button");
      if (
        train &&
        (getComputedStyle(train).whiteSpace !== "nowrap" ||
          train.offsetWidth > 112)
      )
        fail.push(["practice button", train.innerText, train.offsetWidth]);
      const card = $(".miss-card");
      if (
        card &&
        ($(".miss-card .full").dir !== "ltr" ||
          getComputedStyle(card).borderInlineStartWidth !== "3px")
      )
        fail.push(["card direction"]);
    } else if ($("#mode-btn").offsetWidth !== 44) fail.push(["mode width"]);
    if (root.scrollWidth > root.clientWidth + 1)
      fail.push(["width", root.scrollWidth, root.clientWidth]);
    if (main) {
      const hud = $("#hud"),
        cue = $("#cue");
      if (
        hud.scrollWidth > hud.clientWidth + 2 ||
        cue.scrollWidth > cue.clientWidth + 1 ||
        cue.scrollHeight > cue.clientHeight + 1
      )
        fail.push([
          "text",
          hud.scrollWidth,
          hud.clientWidth,
          cue.innerText,
          cue.scrollWidth,
          cue.clientWidth,
          cue.scrollHeight,
          cue.clientHeight,
        ]);
      const top = [...hud.children]
        .filter((el) => el.offsetWidth)
        .map((b) => b.getBoundingClientRect());
      if (top.some((a, i) => i > 0 && a.left < top[i - 1].right - 0.5))
        fail.push(["hud overlap", top.map((a) => [a.left, a.right])]);
    }
    return { fail, min: Math.min(...list.flatMap((b) => [b.width, b.height])) };
  });
  assert.deepEqual(result.fail, [], tag + " " + JSON.stringify(result.fail));
  return result.min;
}
async function checkBookAndBoard(tag) {
  await act("book");
  await checkLayout(tag + " book");
  const filters = loc(".filters button");
  const geometry = await filters.evaluateAll((all) => {
    const rects = all
      .map((el) => el.getBoundingClientRect())
      .sort((a, b) => a.left - b.left);
    return {
      count: rects.length,
      min: Math.min(...rects.map((r) => r.width)),
      max: Math.max(...rects.map((r) => r.width)),
      gap: Math.min(...rects.slice(1).map((r, i) => r.left - rects[i].right)),
    };
  });
  assert.equal(geometry.count, 15);
  assert(geometry.gap >= -0.5);
  await filters.nth(7).evaluate((b) => {
    b.scrollIntoView({ behavior: "instant", inline: "end", block: "nearest" });
    b.click();
  });
  await until(() => {
    const b = document.querySelector(".filters .active"),
      p = b.parentElement.getBoundingClientRect(),
      r = b.getBoundingClientRect();
    return (
      b.dataset.i === "5" &&
      Math.abs(r.left + r.width / 2 - p.left - p.width / 2) < 1.5
    );
  });
  await checkLayout(tag + " centered");
  console.log(tag, "filters", geometry);
  await shot(tag + "-book");
  await act("back");
  await act("board");
  await until(
    () => document.querySelectorAll(".board-tabs button").length === 2,
  );
  await checkLayout(tag + " global");
  await loc(".board-tabs button")
    .nth(1)
    .evaluate((b) => b.click());
  await checkLayout(tag + " local");
  await act("back");
}
async function layouts(report = false) {
  for (const [width, height, top, bottom] of [
    [320, 568, 72, 76],
    [390, 844, 99, 110],
    [568, 320, 52, 97],
    [1280, 720, 52, 70],
  ]) {
    await page.setViewportSize({ width, height });
    await post("safe", { safe: { top, bottom } });
    for (const lang of languages) {
      await post("locale", { lang });
      await until((l) => document.documentElement.lang === l, lang);
      await pause(70);
      const tag = [width, height, lang, report ? "report" : "practice"].join(
        "-",
      );
      const min = await checkLayout(tag);
      if (lang === "ar")
        assert.equal(
          await f().evaluate(() => document.documentElement.dir),
          "rtl",
        );
      if (report) {
        assert.equal(await loc(".miss-card .answer").count(), 1);
        await act("expand");
        await checkLayout(tag + " expanded");
        await act("expand");
        await checkBookAndBoard(tag);
      } else {
        await shot(tag);
        await act("detail");
        await checkLayout(tag + " detail");
        await act("resume");
        await act("desk");
        await checkLayout(tag + " desk");
        await act("summary");
        await checkLayout(tag + " summary");
        await act("resume");
      }
      console.log(tag, "min", min, "overflow/overlap 0");
      if (report) await shot(tag);
    }
  }
}
async function silent(label) {
  await beds(0);
  await pause(100);
  const peak = await f().evaluate(
    () => measure("mix", audioClock.currentTime - 0.06, Infinity).peak,
  );
  assert(peak < -90, label + " " + peak);
  console.log("silent", label, peak, "dBFS");
}
async function audioChecks() {
  await open(undefined, "none");
  assert.equal((await stats()).contexts, 0);
  await page.mouse.move(30, 110);
  await page.mouse.down();
  await beds(1);
  await page.mouse.up();
  assert.equal(await loc(".picked").count(), 0);
  await until(() => audioClock.currentTime - soundStats.started >= 0.77);
  const attack = await f().evaluate(() => {
    const start = soundStats.started;
    const note = measure("note", start, start + 0.8);
    const mix = measure("mix", start + 0.46, start + 0.8);
    return {
      firstMs: Math.round((note.first - start) * 1000),
      peakMs: Math.round((note.peakAt - start) * 1000),
      note: note.peak,
      mix: mix.peak,
    };
  });
  console.log("blank pointerdown opening", attack);
  assert(
    attack.firstMs >= 350 && attack.firstMs <= 650 && attack.peakMs <= 800,
  );
  for (const peak of [attack.note, attack.mix])
    assert(peak >= -21 && peak <= -16);
  await until(() => audioClock.currentTime - soundStats.started >= 1.75);
  const pad = await f().evaluate(() => {
    const t = soundStats.started;
    return ["pad", "mix"].map((name) => measure(name, t + 1.3, t + 1.7));
  });
  console.log(
    "steady pad and mix",
    pad.map((x) => [x.rms, x.n]),
  );
  for (const x of pad) assert(x.n > 10000 && x.rms >= -28 && x.rms <= -21);
  await post("mute", { muted: true });
  await silent("mute");
  await post("unlock");
  await pause(250);
  await silent("muted unlock");
  await post("mute", { muted: false });
  await beds(1);
  const hide = (hidden) =>
    f().evaluate((hidden) => {
      if (hidden)
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value: true,
        });
      else delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await hide(true);
  await silent("document.hidden");
  await hide(false);
  await beds(1);
  await act("detail");
  await silent("detail");
  await act("resume");
  await beds(1);
  await act("desk");
  await silent("desk");
  await act("ambience");
  await act("resume");
  await act("tap");
  await pause(130);
  const hit = await f().evaluate(
    () => measure("mix", audioClock.currentTime - 0.2, Infinity).peak,
  );
  console.log("isolated stamp peak", hit, "dBFS");
  assert(hit > attack.mix && hit > attack.note);
  await act("desk");
  await act("ambience");
  await act("resume");
  await beds(1);
  await post("mode", { mode: "ai" });
  await silent("demo");
  await pause(650);
  assert.equal((await stats()).hits, 1);
  await open(undefined, "none");
  assert.equal((await stats()).contexts, 0);
  await loc("#pool button").first().focus();
  await page.keyboard.press("ArrowRight");
  await beds(1);
  console.log("arrow key unlocked");
  await open(undefined, "none");
  await f().evaluate(() => {
    Object.defineProperty(navigator, "userActivation", { value: undefined });
  });
  await post("unlock");
  await pause(80);
  assert.equal((await stats()).contexts, 0);
  await page.touchscreen.tap(30, 110);
  await beds(1);
  assert.equal(await loc(".picked").count(), 0);
  console.log("blank touch unlocked without userActivation API");
  // Old WebView (no navigator.userActivation): clicking during AI demo must preserve gestureSeen for handoff.
  fixture = undefined;
  await page.goto(root + "host");
  await page.waitForFunction(() => logs.some((m) => m.type === "ready"));
  await f().evaluate(() => {
    Object.defineProperty(navigator, "userActivation", { value: undefined });
  });
  await post("init", { mode: "ai", muted: false });
  await post("run", { on: true });
  assert(await loc("#mode-btn").isHidden());
  await page.mouse.click(30, 110);
  await pause(60);
  assert.equal((await stats()).contexts, 0);
  assert.equal((await stats()).beds, 0);
  await post("mode", { mode: "human" });
  await post("unlock");
  await loc("#mode-btn").waitFor({ state: "visible" });
  await beds(1);
  assert.equal((await stats()).contexts, 1);
  assert.deepEqual(diagnostics, []);
  console.log("demo click handoff unlocked without userActivation API");
  await open(
    JSON.stringify({ v: 1, audioPrefs: { sfx: false, ambience: true } }),
    "early",
  );
  await beds(1);
  assert.equal((await stats()).hits, 0);
  console.log("early host unlock + ambience only OK");
}
try {
  await audioChecks();
  await open();
  await beds(1);
  await checkLayout("classic 390");
  await loc("#hint").tap();
  await until(() =>
    document.querySelector("#word").textContent.includes("涌泉相报"),
  );
  await loc("#mode-btn").click();
  const clock = await loc("#clock").innerText();
  await beds(0);
  assert.equal(await loc("#clock").innerText(), clock);
  await act("practice");
  await beds(1);
  const frozen = await lastSave();
  assert.equal(frozen.resumeSlot.combo, 1);
  assert.equal(frozen.best, 100);
  await pause(150);
  const marker = await page.evaluate(() => logs.length);
  const seen = new Set([0]);
  await bad();
  await until(() =>
    document.querySelector("#slots").classList.contains("retry"),
  );
  await until(() => !document.querySelector(".picked"));
  assert.match(await loc("#cue").innerText(), /再试一次/);
  for (let n = 0; n < 30; n++) {
    if (n % 3 === 0) {
      const word = (await loc("#word").textContent()).slice(1, -1),
        chars = await pool();
      const candidates = full.sound.get(full.word.get(word).z);
      const answer = candidates.find((x) => {
        const a = chars.slice();
        return (
          !seen.has(x.id) &&
          [...x.w].every((c) => {
            const i = a.indexOf(c);
            if (i < 0) return false;
            a.splice(i, 1);
            return true;
          })
        );
      });
      assert(answer);
      await play(answer.w);
    } else {
      await act("hint");
      assert.equal(await loc(".target").count(), 4);
      if (n % 3 === 1) await play(await loc("#cue b").textContent());
      else {
        await act("hint");
        assert(await loc("#mode-btn").isDisabled());
      }
    }
    await until(
      (n) =>
        document.querySelector("#score").textContent === "已练 " + n + " 词",
      n + 1,
    );
    seen.add(full.word.get((await loc("#word").textContent()).slice(1, -1)).id);
    assert.equal((await pool()).length, n < 4 ? 8 : 12);
    if (n === 9) {
      await post("run", { on: false });
      await beds(0);
      await post("run", { on: true });
      await beds(1);
    }
  }
  await act("desk");
  await act("summary");
  assert.match(
    await loc("#panel p").innerText(),
    /自主完成 10 词 · 辅助完成 20 词/,
  );
  assert.equal(
    await loc('[data-do="star"],[data-do="board"],[data-do="book"]').count(),
    0,
  );
  await act("resume");
  await layouts();
  await act("desk");
  await act("restart");
  assert.equal(await loc("#score").textContent(), "已练 0 词");
  const audit = await page.evaluate(
    (i) =>
      logs
        .slice(i)
        .filter(
          (m) =>
            ["store", "platform", "round"].includes(m.type) ||
            (m.type === "state" && (m.score || m.personalScore)),
        ),
    marker,
  );
  assert.deepEqual(audit, []);
  assert.deepEqual(await lastSave(), frozen);
  console.log(
    "30 practice steps, 10 independent / 20 assisted, retry, background, restart, protected fields and host writes",
    audit.length,
  );
  await act("desk");
  await post("mute", { muted: true });
  await post("unlock");
  await until(() => document.querySelector(".switches button").disabled);
  assert.equal(await loc(".switches button:disabled").count(), 2);
  await beds(0);
  await post("mute", { muted: false });
  await until(() => !document.querySelector(".switches button").disabled);
  await act("ambience");
  await act("resume");
  await pause(280);
  assert.equal((await stats()).beds, 0);
  let hits = (await stats()).hits;
  await act("tap");
  assert((await stats()).hits > hits);
  await act("desk");
  await act("ambience");
  await act("sfx");
  await act("resume");
  await beds(1);
  hits = (await stats()).hits;
  await act("undo");
  await act("tap");
  const beforeNote = (await stats()).notes;
  await f().waitForFunction((n) => soundStats.notes > n, beforeNote, {
    timeout: 8500,
  });
  console.log("native sparse note with SFX disabled OK");
  assert.equal((await stats()).hits, hits);
  const prefs = await lastSave();
  assert.deepEqual(prefs, {
    ...frozen,
    audioPrefs: { ambience: true, sfx: false },
  });
  await act("desk");
  await act("sfx");
  await act("resume");
  await beds(1);
  for (let i = 0; i < 20; i++) {
    switch (i % 5) {
      case 0:
        await post("run", { on: false });
        await beds(0);
        await post("run", { on: true });
        break;
      case 1:
        await post("mute", { muted: true });
        await post("unlock");
        await beds(0);
        await post("mute", { muted: false });
        break;
      case 2:
        await act("detail");
        await beds(0);
        await act("resume");
        break;
      case 3:
        await act("desk");
        await beds(0);
        await act("resume");
        break;
      case 4:
        await act("desk");
        await act("classic");
        await beds(1);
        assert.deepEqual(await pool(), frozen.resumeSlot.pool);
        await act("desk");
        await act("practice");
        break;
    }
    await beds(1);
  }
  await act("desk");
  await act("classic");
  await beds(1);
  for (const [width, height, top, bottom] of [
    [320, 568, 72, 76],
    [390, 844, 99, 110],
    [568, 320, 52, 97],
    [1280, 720, 52, 70],
  ]) {
    await page.setViewportSize({ width, height });
    await post("safe", { safe: { top, bottom } });
    for (const lang of languages) {
      await post("locale", { lang });
      await until((l) => document.documentElement.lang === l, lang);
      await pause(80);
      await checkLayout("classic " + width + " " + lang);
    }
  }
  console.log("classic HUDs 4 sizes × 5 languages OK");
  await bad();
  await loc(".miss-card").waitFor();
  await silent("report");
  assert.equal(await loc(".miss-card [data-do=star]").count(), 0);
  const answer = await loc(".answer").innerText();
  await act("book");
  await silent("book");
  await act("back");
  await act("board");
  await silent("board");
  await act("back");
  assert.equal(await loc(".answer").innerText(), answer);
  await layouts(true);
  assert.equal(await loc(".answer").innerText(), answer);
  const final = await lastSave();
  assert.equal(final.board[0][0], 1);
  assert.equal(final.resumeSlot, null);
  assert.equal(
    await page.evaluate(
      () => logs.filter((m) => m.op === "session.end").length,
    ),
    1,
  );
  const report = await stats();
  assert.equal(report.max, 1);
  assert.equal(report.contexts, 1);
  console.log(
    "audio 20 cycles, dual switches, classic resume and settlement",
    report,
  );
  await act("practice");
  await beds(1);
  assert.equal(await loc("#score").textContent(), "已练 0 词");
  const g = new Round(full, 19),
    book = new Book();
  g.main = full.sound.get("yong").find((x) => !core.id.has(x.id));
  g.pool = [...g.main.w, ..."天地风月"];
  book.unlock(g.main.id);
  const legacy = JSON.parse(book.save(g));
  delete legacy.audioPrefs;
  await open(JSON.stringify(legacy));
  await until(() =>
    document.querySelector("#cue").innerText.includes("正在续局"),
  );
  const pt = await loc("#mode-btn").evaluate((b) => {
    const r = b.getBoundingClientRect();
    return { x: (r.left + 22) / innerWidth, y: (r.top + 22) / innerHeight };
  });
  await post("input", { ev: { type: "tap", ...pt } });
  await loc(".desk").waitFor();
  await act("practice");
  release();
  await pause(800);
  assert(await loc("#page.practice").count());
  await post("input", { ev: { type: "keydown", code: "Enter" } });
  await loc(".desk").waitFor();
  await act("classic");
  await until(
    (w) => document.querySelector("#pool button").ariaLabel === w,
    g.pool[0],
  );
  assert.deepEqual(await pool(), g.pool);
  await bad();
  await loc(".miss-card [data-do=star]").waitFor();
  await act("expand");
  await loc(".miss-card [data-do=star]").click();
  assert.equal(
    await loc("[data-do=expand]").getAttribute("aria-expanded"),
    "true",
  );
  await page.waitForFunction(() =>
    logs.some(
      (m) => m.type === "store" && JSON.parse(m.data.slot).starredIds.length,
    ),
  );
  assert.deepEqual((await lastSave()).starredIds, [g.main.id]);
  await open(JSON.stringify(legacy));
  await until(() =>
    document.querySelector("#cue").innerText.includes("正在续局"),
  );
  release(404);
  await until(() =>
    document.querySelector("#cue").innerText.includes("原档已保留"),
  );
  await act("hint");
  await until(() =>
    document.querySelector("#word").innerText.includes("涌泉相报"),
  );
  const fallbackPool = await pool();
  await act("desk");
  await act("practice");
  await act("desk");
  await act("classic");
  assert.deepEqual(await pool(), fallbackPool);
  assert.deepEqual((await lastSave()).resumeSlot, legacy.resumeSlot);
  // A four-entry graph exhausts its safe continuations after one seal.
  tiny = [
    core.id.get(0),
    core.id.get(1),
    { id: 2, w: "报效有用", p: "bào xiào yǒu yòng" },
    { id: 3, w: "抱团有用", p: "bào tuán yǒu yòng" },
  ];
  await open();
  await play("涌泉相报");
  await loc("#veil.report").waitFor();
  assert.match(await loc("#panel p").innerText(), /全卷贯通/);
  assert.equal(await loc(".miss-card").count(), 0);
  const completeMark = await page.evaluate(() => logs.length);
  await act("practice");
  await play("涌泉相报");
  await loc("#veil.report").waitFor();
  assert.match(
    await loc("#panel p").innerText(),
    /全卷贯通.*自主完成 1 词 · 辅助完成 0 词/,
  );
  assert.equal(
    await loc('.miss-card,[data-do="star"],[data-do="board"]').count(),
    0,
  );
  assert.deepEqual(
    await page.evaluate(
      (i) =>
        logs
          .slice(i)
          .filter((m) => ["platform", "store", "round"].includes(m.type)),
      completeMark,
    ),
    [],
  );
  console.log(
    "tiny graph completion, classic / practice: 0 recommendations, 0 practice writes",
  );
  assert.deepEqual(diagnostics, []);
  console.log("unexpected console errors/warnings", diagnostics.length);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    "late full-only legacy resume, 404 protected fallback, forwarded input, previously unlocked star and expansion OK, external/media requests",
    external.length,
  );
} finally {
  await browser.close();
}
