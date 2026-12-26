import { chromium } from "playwright-core";
import { readFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const fatal = setTimeout(() => {
  console.error("browser deadline");
  process.exit(2);
}, 100000);
const browser = await chromium.launch({
  channel: "chrome",
  timeout: 10000,
  args: ["--disable-background-networking", "--enable-unsafe-swiftshader"],
});
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: "zh-CN",
  });
  page.setDefaultTimeout(4500);
  page.on("pageerror", (e) => {
    errors.push(e);
    console.error(e);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.log("console", m.text());
  });
  const root = "http://127.0.0.1:19841/",
    requests = [];
  let fail = false;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin + "/" !== root) return route.abort();
    const path = url.pathname.slice(1);
    if (path === "host")
      return route.fulfill({
        contentType: "text/html",
        body: '<style>*{margin:0;border:0}iframe{width:100%;height:100%}</style><script>window.msg=[];onmessage=e=>msg.push(e.data)</script><iframe src="index.html?lang=zh-CN"></iframe>',
      });
    if (
      !/^(index.html|game.js|style.css|xd-i18n.js|xd-play.js|locales\/(en|zh-CN).json|dict-core.json|packs\/dict-full.json)$/.test(
        path,
      )
    )
      return route.abort();
    requests.push(path);
    if (path === "packs/dict-full.json") {
      await new Promise((r) => setTimeout(r, 350));
      if (fail) return route.fulfill({ status: 503, body: "offline" });
    }
    return route.fulfill({ path });
  });
  mkdirSync(".evidence", { recursive: true });
  const shot = (name) =>
    page.screenshot({ path: ".evidence/" + name + ".png" });
  const frame = () => page.frames()[1];
  const post = (m) =>
    page.evaluate(
      (m) =>
        document
          .querySelector("iframe")
          .contentWindow.postMessage({ __h: 1, ...m }, "*"),
      m,
    );
  const safe = { top: 99, bottom: 110, right: 60 };
  await page.addInitScript(() => {
    window.loadTrace = [];
    const native = window.fetch;
    window.fetch = (url, ...a) => {
      loadTrace.push({ url: String(url), t: performance.now() });
      return native.call(window, url, ...a);
    };
    if (parent === window)
      window.addEventListener("message", (e) => {
        if (e.data?.type === "ready" && !window.readyAt)
          window.readyAt = performance.timeOrigin + performance.now();
      });
  });
  await page.goto(root + "host");
  await page.waitForFunction(() => msg.some((x) => x.type === "ready"));
  const order = await frame().evaluate(() =>
    performance.getEntriesByType("resource").map((x) => x.name),
  );
  console.log(
    "at ready",
    order,
    "game.js SHA256",
    createHash("sha256").update(readFileSync("game.js")).digest("hex"),
  );
  assert(!order.some((x) => x.includes("dict-full")));
  await post({ type: "init", mode: "ai", safe, muted: true });
  await post({ type: "run", on: true, visit: "local" });
  await frame().waitForSelector(".picked");
  await shot("demo");
  assert(
    await page.evaluate(() =>
      msg.every((x) => !["store", "haptic"].includes(x.type)),
    ),
  );
  const pool = () =>
    frame()
      .locator("#pool button")
      .evaluateAll((a) => a.map((el) => el.ariaLabel));
  const before = await pool();
  const switchAt = await page.evaluate(() => performance.now());
  await post({ type: "mode", mode: "human" });
  await post({ type: "safe", safe: { ...safe, right: 0 } });
  await frame().waitForFunction(() => !document.querySelector(".picked"));
  const switchMs = (await page.evaluate(() => performance.now())) - switchAt;
  console.log("postMessage to cleared picks including driver (ms)", switchMs);
  assert.deepEqual(await pool(), before);
  await shot("takeover");
  const click = async (s) => frame().locator(s).first().click();
  const pick = async (c) =>
    click('#pool button[aria-label="' + c + '"]:not(.picked)');
  await pick("涌");
  await pick("泉");
  await click("#strip");
  const time = () => frame().locator("#clock").textContent();
  const paused = await time();
  await page.waitForTimeout(450);
  assert.equal(await time(), paused);
  await click('[data-do="resume"]');
  await click("#slots button:nth-child(2)");
  await pick("泉");
  await pick("相");
  await pick("报");
  await frame().waitForFunction(() =>
    document.querySelector("#word").textContent.includes("涌泉相报"),
  );
  await page.waitForTimeout(230);
  await shot("link");
  await frame().waitForFunction(() =>
    loadTrace.some((x) => x.url.includes("dict-full")),
  );
  const packTime = await frame().evaluate(
    () =>
      performance.timeOrigin +
      loadTrace.find((x) => x.url.includes("dict-full")).t,
  );
  const readyAt = await page.evaluate(() => window.readyAt);
  console.log("pack requested ms after ready", packTime - readyAt);
  assert(packTime - readyAt >= 1400);
  for (const [width, height, top, bottom] of [
    [320, 568, 72, 76],
    [430, 932, 99, 110],
    [626, 890, 76, 92],
    [890, 626, 52, 97],
    [1320, 760, 52, 70],
  ]) {
    await page.setViewportSize({ width, height });
    await post({ type: "safe", safe: { top, bottom, right: 0 } });
    await page.waitForTimeout(260);
    const metrics = await frame().evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      return {
        min: Math.min(
          ...Array.from(
            document.querySelectorAll(
              "#pool button,#slots button,#tools>button",
            ),
            (el) => Math.min(el.offsetWidth, el.offsetHeight),
          ),
        ),
        scene: rect("#scene").height,
        bottom: rect("#pool").bottom,
        hud: rect("#hud").left,
        word: document.querySelector("#word").textContent,
        gl: !!document.querySelector("#seals").getContext("webgl2"),
      };
    });
    console.log(width, height, metrics);
    await shot("screen-" + width);
    assert(
      metrics.min >= 44 &&
        metrics.bottom <= height - bottom + 1 &&
        metrics.hud >= 52 &&
        metrics.word.includes("涌泉相报"),
    );
  }
  async function narrow(count) {
    for (const [width, height, top, bottom] of [
      [320, 568, 72, 76],
      [568, 320, 52, 97],
    ]) {
      await page.setViewportSize({ width, height });
      for (const right of [0, 60]) {
        await post({ type: "safe", safe: { top, bottom, right } });
        await page.waitForTimeout(300);
        const bounds = await frame().evaluate(
          ({ top, bottom, right }) => {
            const rects = Array.from(
              document.querySelectorAll("#page button"),
              (el) => el.getBoundingClientRect(),
            );
            const failures = rects.flatMap((a, i) => {
              const overlap = rects
                .slice(i + 1)
                .some(
                  (b) =>
                    Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) &&
                    Math.min(a.right, b.right) > Math.max(a.left, b.left),
                );
              return a.width < 44 ||
                a.height < 44 ||
                a.top < top ||
                a.bottom > innerHeight - bottom ||
                a.left < 0 ||
                a.right > innerWidth - right ||
                overlap
                ? [{ i, overlap, ...a.toJSON() }]
                : [];
            });
            return {
              targets: rects.length,
              min: Math.min(...rects.flatMap((a) => [a.width, a.height])),
              failures,
            };
          },
          { top, bottom, right },
        );
        console.log("safe", width, height, right, count, bounds);
        if (right) await shot("narrow-" + width + "-" + count);
        assert.equal(bounds.targets, count + 7);
        assert.deepEqual(bounds.failures, []);
      }
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await post({ type: "safe", safe: { top: 72, bottom: 76, right: 0 } });
    await page.waitForTimeout(280);
  }
  await narrow(8);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page.keyboard.press("Backspace");
  assert.equal(await frame().locator(".picked").count(), 0);
  const wrong = (await pool()).findIndex(
    (c) => !"暴饱抱包豹宝保褒报刨爆鲍堡".includes(c),
  );
  assert(wrong >= 0);
  for (const i of [
    wrong,
    ...Array.from({ length: 8 }, (_, i) => i).filter((i) => i !== wrong),
  ].slice(0, 4))
    await click("#pool button:nth-child(" + (i + 1) + ")");
  await frame().waitForSelector("#veil.report");
  await shot("report");
  await click(".list div:first-child button");
  await click('[data-do="board"]');
  await frame().waitForSelector(".board-row");
  await shot("board");
  await click('[data-do="back"]');
  await click('[data-do="book"]');
  await shot("book");
  await page.keyboard.press("Enter");
  await frame().waitForSelector("#veil", { state: "hidden" });
  assert.equal(await frame().locator("#word").textContent(), "【一心二用】");
  console.log(
    "host takeover, hints, reading, undo, scoring, resize, keyboard, report, stars, restart OK",
  );
  await page.setViewportSize({ width: 320, height: 568 });
  await post({ type: "safe", safe: { top: 72, bottom: 76, right: 0 } });
  const rows = JSON.parse(readFileSync("packs/dict-full.json"));
  const { index } = await import("../src/engine.js");
  const dict = index(rows),
    used = new Set();
  for (let n = 0; n < 6; n++) {
    const chars = await pool(),
      tail = dict.word.get(
        (await frame().locator("#word").textContent()).slice(1, -1),
      );
    used.add(tail.id);
    const sol = dict.sound.get(tail.z).find((x) => {
      const a = chars.slice();
      return (
        !used.has(x.id) &&
        [...x.w].every((c) => {
          let i = a.indexOf(c);
          if (i < 0) return false;
          a.splice(i, 1);
          return true;
        })
      );
    });
    assert(sol);
    for (const c of sol.w) await pick(c);
    await frame().waitForFunction(
      (w) => document.querySelector("#word").textContent.includes(w),
      sol.w,
    );
    if (n === 4) {
      await page.waitForTimeout(420);
      assert.equal((await pool()).length, 12);
      const t3 = parseFloat(await time());
      assert(t3 > 19 && t3 <= 25.1, `expected 3-row 1.5x timer, got ${t3}`);
      await shot("expanded");
      await narrow(12);
      console.log(
        "320 expanded",
        await frame().evaluate(() =>
          ["#scene", "#slots button", "#pool button", "#pool"].map((s) => {
            const { x, y, width, height } = document
              .querySelector(s)
              .getBoundingClientRect();
            return [x, y, width, height];
          }),
        ),
      );
    }
  }
  await post({ type: "run", on: false });
  await page.waitForTimeout(90);
  const frozen = await time();
  await page.waitForTimeout(250);
  assert.equal(await time(), frozen);
  const data = await page.evaluate(
    () => msg.filter((x) => x.type === "store").at(-1).data,
  );
  assert.equal(JSON.parse(data["xd.resume.v1"]).key, "slot");
  assert.equal(JSON.parse(data.slot).resumeSlot.combo, 6);
  await post({ type: "mode", mode: "ai" });
  await post({ type: "run", on: true });
  await page.waitForTimeout(300);
  await post({ type: "mode", mode: "human", resume: true });
  await frame().waitForFunction(() =>
    document.querySelector("#combo").textContent.startsWith("6 "),
  );
  console.log("six links, 12-tile expansion, freeze and hosted resume OK");
  await page.setViewportSize({ width: 390, height: 844 });
  fail = true;
  await page.goto(root + "index.html?lang=en");
  await page.waitForSelector("#pool button");
  await page.locator('#pool button[aria-label="涌"]').first().click();
  await page.waitForTimeout(2000);
  assert.equal(await page.locator(".picked").count(), 1);
  for (const ch of "泉相报")
    await page
      .locator('#pool button[aria-label="' + ch + '"]:not(.picked)')
      .first()
      .click();
  assert.equal(await page.title(), "Idiom Chain");
  await page.waitForTimeout(900);
  await shot("en");
  await page.reload();
  await page.waitForFunction(() =>
    document.querySelector("#word")?.textContent.includes("涌泉相报"),
  );
  console.log("en, failed pack, standalone resume OK", requests.length);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForTimeout(250);
  assert(
    !(await page
      .locator("body")
      .evaluate((e) => /ui\.|_meta\.|�/.test(e.innerText))),
  );
  await shot("en-small");
  assert.deepEqual(errors, []);
  await page.close();
  const { regression } = await import("./regression.mjs");
  await regression(browser);
} finally {
  await browser.close();
  clearTimeout(fatal);
}
