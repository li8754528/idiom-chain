import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { index, Book, Round } from "../src/engine.js";

export async function regression(browser) {
  const core = index(JSON.parse(readFileSync("dict-core.json")));
  const full = index(JSON.parse(readFileSync("packs/dict-full.json")));
  const saved = new Round(full, 29);
  saved.main = full.sound.get("yong").find((x) => !core.id.has(x.id));
  saved.pool = [...saved.main.w, ..."水火山人"];
  const book = new Book();
  const original = book.save(saved);
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 390, height: 844 },
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const base = "http://127.0.0.1:19843/";
  let fixture, fail;
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url()),
      path = u.pathname.slice(1);
    if (u.origin + "/" !== base) return route.abort();
    if (path === "host")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><style>*{margin:0;border:0}iframe{width:100vw;height:100vh}</style><script>window.log=[];onmessage=e=>log.push(e.data)</script><iframe src="index.html?lang=zh-CN"></iframe>',
      });
    if (path === "packs/dict-full.json" && fail === "404")
      return route.fulfill({ status: 404, body: "missing" });
    if (path === "packs/dict-full.json" && fail === "json")
      return route.fulfill({ body: "{bad JSON" });
    if (
      !/^(index\.html|game\.js|style\.css|xd-i18n\.js|locales\/(en|zh-CN)\.json|dict-core\.json|packs\/dict-full\.json)$/.test(
        path,
      )
    )
      return route.abort();
    return route.fulfill({ path });
  });
  await page.addInitScript(() => {
    if (parent === window) return;
    const { slot, fail } = JSON.parse(parent.sessionStorage.scenario);
    window.name = JSON.stringify({
      feedStore: {
        slot,
        "xd.resume.v1": JSON.stringify({ key: "slot", kind: "round" }),
      },
    });
    const native = fetch;
    window.fetch = async (url, options) => {
      if (!String(url).includes("dict-full")) return native(url, options);
      window.packStarted = true;
      if (fail === "timeout")
        return new Promise((_, reject) =>
          options.signal.addEventListener(
            "abort",
            () => {
              window.done = true;
              reject(options.signal.reason);
            },
            { once: true },
          ),
        );
      await new Promise((r) => setTimeout(r, 350));
      const resp = await native(url, options);
      if (!resp.ok) window.done = true;
      const parse = resp.json.bind(resp);
      resp.json = async () => {
        try {
          return await parse();
        } finally {
          window.done = true;
        }
      };
      return resp;
    };
  });
  const f = () => page.frames()[1];
  const post = (m) =>
    page.evaluate(
      (m) =>
        document
          .querySelector("iframe")
          .contentWindow.postMessage({ __h: 1, ...m }, "*"),
      m,
    );
  const mode = () => post({ type: "mode", mode: "human", resume: true });
  const text = (s) => f().locator(s).textContent();
  const tap = (i) => f().locator("#pool button").nth(i).click();
  const shot = (name) =>
    page.screenshot({ path: ".evidence/" + name + ".png" });
  const open = async (slot, reason, waitPack = true) => {
    fail = reason;
    await page.goto(base + "index.html?lang=zh-CN");
    await page.evaluate(
      (data) => (sessionStorage.scenario = JSON.stringify(data)),
      { slot, fail },
    );
    await page.goto(base + "host");
    await page.waitForFunction(() => log.some((x) => x.type === "ready"));
    await post({ type: "init", mode: "ai", muted: true });
    await post({ type: "run", on: true });
    if (waitPack) await f().waitForFunction(() => window.packStarted);
  };
  const done = async () => {
    await f().waitForFunction(() => window.done, null, { timeout: 10500 });
    await page.waitForTimeout(85);
  };
  const stored = () =>
    page.evaluate(() => log.filter((x) => x.type === "store").at(-1)?.data);
  try {
    for (const reason of ["404", "json", "timeout"]) {
      for (const timing of ["before", "after"]) {
        await open(original, reason, timing === "after");
        if (timing === "after") await done();
        await mode();
        if (timing === "before") {
          await f().waitForFunction(() => window.packStarted, null, {
            timeout: 1000,
          });
          await f().waitForFunction(() =>
            document.querySelector("#cue").textContent.includes("正在续局"),
          );
          await done();
        }
        await f().waitForFunction(() =>
          document.querySelector("#cue").textContent.includes("原档已保留"),
        );
        const time = await text("#clock");
        await tap(0);
        assert.equal(await f().locator(".picked").count(), 1);
        await f().locator("#undo").click();
        assert.equal(await f().locator(".picked").count(), 0);
        await page.waitForTimeout(240);
        assert(parseFloat(await text("#clock")) < parseFloat(time));
        await post({ type: "run", on: false });
        await page.waitForFunction(() => log.some((m) => m.type === "store"));
        const store = await stored();
        assert.deepEqual(
          JSON.parse(store.slot).resumeSlot,
          JSON.parse(original).resumeSlot,
        );
        assert(store["xd.resume.v1"]);
        console.log(
          "resume",
          reason,
          timing,
          "input, undo, clock, original slot OK",
        );
      }
    }
    await open(original, "ok", false);
    await mode();
    await f().waitForFunction(() => window.packStarted, null, {
      timeout: 1000,
    });
    await f().waitForFunction(() =>
      document.querySelector("#cue").textContent.includes("正在续局"),
    );
    await post({ type: "mode", mode: "ai" });
    await post({ type: "mode", mode: "human" });
    await tap(0);
    await done();
    await page.waitForTimeout(150);
    assert.equal(await f().locator(".picked").count(), 1);
    console.log("stale completion leaves replacement round untouched");
    for (const word of ["用兵如神", "暴风骤雨"]) {
      const g = new Round(core, 6);
      if (word === "暴风骤雨") for (const i of g.target) g.tap(i);
      g.main = core.word.get(word);
      g.pool = [...word, ..."天地玄黄"];
      g.hint();
      await open(book.save(g), "ok");
      await mode();
      await f().waitForSelector(".target");
      assert((await text("#cue")).includes("本步无暴击"));
      for (let i = 0; i < 4; i++) await tap(i);
      await page.waitForFunction(() => log.some((x) => x.type === "store"));
      const slot = JSON.parse((await stored()).slot).resumeSlot;
      assert.equal(slot.score, g.score + 100);
      assert.equal(slot.max, 18);
      assert(!slot.hinted);
      assert(await page.evaluate(() => !log.some((x) => x.type === "haptic")));
      await shot(word === "用兵如神" ? "hint-gold" : "hint-tone");
      console.log(word, "hinted resume +100, max 18, no haptic OK");
    }
    for (const delay of [700, 2000]) {
      const g = new Round(core, 73);
      for (let i = 0; i < 9; i++) for (const k of g.target) g.tap(k);
      g.pool = [..."一心二用", ...g.main.w, ..."水火山人"];
      await open(book.save(g), "ok");
      await mode();
      await f().waitForFunction(
        () => document.querySelectorAll("#pool button").length === 12,
      );
      await page.waitForTimeout(380);
      await f().evaluate((ms) => {
        for (const btn of [...document.querySelectorAll("#pool button")].slice(
          0,
          4,
        ))
          btn.click();
        const start = performance.now();
        // Simulate a real blocked foreground task, bounded to the requested interval.
        while (performance.now() - start < ms) {}
        window.unblocked = performance.now();
      }, delay);
      await page.waitForTimeout(125);
      assert(await page.evaluate(() => !log.some((x) => x.type === "round")));
      if (delay === 2000) await shot("repeat");
      await page.waitForFunction(() => log.some((x) => x.type === "round"));
      const elapsed = await f().evaluate(
        () => performance.now() - window.unblocked,
      );
      assert(elapsed >= 640);
      await f().waitForSelector("#veil.report");
      await page.waitForTimeout(320);
      assert.equal(
        await page.evaluate(() => log.filter((x) => x.type === "round").length),
        1,
      );
      if (delay === 2000) await shot("scroll");
      console.log(
        "stall ms",
        delay,
        "replay visible ms after stall",
        elapsed,
        "single result OK",
      );
    }
    // QA regression: resize (890x626 -> 1320x760) and rotate (375x667 -> 667x375 -> 375x667)
    {
      const qaPage = await browser.newPage({
        locale: "zh-CN",
        viewport: { width: 890, height: 626 },
      });
      qaPage.setDefaultTimeout(5000);
      const qaErrors = [];
      qaPage.on("pageerror", (e) => qaErrors.push(String(e)));
      await qaPage.route("**/*", (route) => {
        const u = new URL(route.request().url()),
          path = u.pathname.slice(1);
        if (u.origin + "/" !== base) return route.abort();
        if (path === "host")
          return route.fulfill({
            contentType: "text/html",
            body: '<!doctype html><style>*{margin:0;border:0}iframe{width:100vw;height:100vh}</style><script>window.log=[];onmessage=e=>log.push(e.data)</script><iframe src="index.html?lang=zh-CN"></iframe>',
          });
        if (
          !/^(index\.html|game\.js|style\.css|xd-i18n\.js|locales\/(en|zh-CN)\.json|dict-core\.json|packs\/dict-full\.json)$/.test(
            path,
          )
        )
          return route.abort();
        return route.fulfill({ path });
      });
      await qaPage.addInitScript(() => {
        if (parent === window) return;
        window.__glTiles = [];
        window.__fxFrame = { texts: [], strokes: [] };
        const origBuf = WebGL2RenderingContext.prototype.bufferData;
        WebGL2RenderingContext.prototype.bufferData = function (
          target,
          data,
          usage,
          srcOffset,
          length,
        ) {
          if (usage === this.DYNAMIC_DRAW && data instanceof Float32Array) {
            const count = length || data.length;
            const tiles = [];
            for (let i = 0; i + 7 < count; i += 8) {
              tiles.push({
                x: data[i],
                y: data[i + 1],
                size: data[i + 2],
                kind: data[i + 5],
                alpha: data[i + 6],
              });
            }
            window.__glTiles = tiles;
          }
          return origBuf.apply(this, arguments);
        };
        const origClear = CanvasRenderingContext2D.prototype.clearRect;
        CanvasRenderingContext2D.prototype.clearRect = function () {
          if (this.canvas?.id === "effects")
            window.__fxFrame = { texts: [], strokes: [] };
          return origClear.apply(this, arguments);
        };
        const origFillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (str, x, y) {
          if (this.canvas?.id === "effects") {
            const m = this.font.match(/([\d.]+)px/);
            window.__fxFrame.texts.push({
              str: String(str),
              x,
              y,
              px: m ? parseFloat(m[1]) : 16,
            });
          }
          return origFillText.apply(this, arguments);
        };
        const origLineTo = CanvasRenderingContext2D.prototype.lineTo;
        const origMoveTo = CanvasRenderingContext2D.prototype.moveTo;
        let lastPts = [];
        CanvasRenderingContext2D.prototype.moveTo = function (x, y) {
          if (this.canvas?.id === "effects") lastPts = [[x, y]];
          return origMoveTo.apply(this, arguments);
        };
        CanvasRenderingContext2D.prototype.lineTo = function (x, y) {
          if (this.canvas?.id === "effects") lastPts.push([x, y]);
          return origLineTo.apply(this, arguments);
        };
        const origStroke = CanvasRenderingContext2D.prototype.stroke;
        CanvasRenderingContext2D.prototype.stroke = function () {
          if (this.canvas?.id === "effects" && lastPts.length === 2) {
            window.__fxFrame.strokes.push(lastPts.slice());
          }
          return origStroke.apply(this, arguments);
        };
      });
      const qf = () => qaPage.frames()[1];
      const qpost = (m) =>
        qaPage.evaluate(
          (m) =>
            document
              .querySelector("iframe")
              .contentWindow.postMessage({ __h: 1, ...m }, "*"),
          m,
        );
      const checkSync = async (label) => {
        const res = await qf().evaluate(() => {
          const tiles = window.__glTiles || [];
          const poolRects = Array.from(
            document.querySelectorAll("#pool button:not(.picked)"),
            (el) => el.getBoundingClientRect(),
          );
          const slotRects = Array.from(
            document.querySelectorAll("#slots button, #hint, #undo"),
            (el) => el.getBoundingClientRect(),
          );
          const strip = document
            .querySelector("#strip")
            .getBoundingClientRect();
          const poolTiles = tiles.slice(-poolRects.length);
          const diffs = poolRects.map((p, i) => {
            const t = poolTiles[i];
            const tx = p.x + p.width / 2,
              ty = p.y + p.height * 0.445;
            return {
              i,
              dx: t ? Math.abs(t.x - tx) : 999,
              dy: t ? Math.abs(t.y - ty) : 999,
              t,
              dom: { x: p.x, y: p.y, w: p.width, h: p.height },
            };
          });
          const maxErr = Math.max(
            ...diffs.map((d) => Math.max(d.dx, d.dy)),
          );
          const slotOverlap = poolTiles.some((t) => {
            const half = t.size / 2;
            return slotRects.some(
              (s) =>
                Math.min(t.y + half, s.bottom) >
                  Math.max(t.y - half, s.top) + 1 &&
                Math.min(t.x + half, s.right) >
                  Math.max(t.x - half, s.left) + 1,
            );
          });
          const fx = window.__fxFrame || { texts: [], strokes: [] };
          const pyText = fx.texts.find((t) => /^[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+$/i.test(t.str));
          const pyBottom = pyText ? pyText.y + pyText.px * 0.5 : -1;
          const lineBottom = fx.strokes.length
            ? Math.max(...fx.strokes.flat().map((pt) => pt[1]))
            : -1;
          return {
            poolCount: poolRects.length,
            maxErr,
            slotOverlap,
            stripTop: strip.top,
            pyText,
            pyBottom,
            lineBottom,
          };
        });
        assert(
          res.maxErr < 2,
          `${label}: WebGL/DOM tile mismatch ${res.maxErr}px >= 2px`,
        );
        assert(!res.slotOverlap, `${label}: WebGL tile overlaps slots/buttons`);
        assert(res.pyText, `${label}: tail pinyin text not captured`);
        assert(
          res.pyBottom < res.stripTop && res.lineBottom < res.stripTop,
          `${label}: tail pinyin (${res.pyBottom}/${res.lineBottom}) overlaps #strip (${res.stripTop})`,
        );
        console.log(label, "sync OK", {
          maxErr: +res.maxErr.toFixed(2),
          pyBottom: +res.pyBottom.toFixed(1),
          lineBottom: +res.lineBottom.toFixed(1),
          stripTop: +res.stripTop.toFixed(1),
        });
      };
      try {
        await qaPage.goto(base + "host");
        await qaPage.waitForFunction(() => log.some((x) => x.type === "ready"));
        await qpost({ type: "init", mode: "ai", muted: true });
        await qpost({ type: "run", on: true });
        await qpost({ type: "mode", mode: "human" });
        await qaPage.waitForTimeout(200);
        // Scenario 1: 890x626 -> 1320x760, idle 500ms
        await qaPage.setViewportSize({ width: 1320, height: 760 });
        await qaPage.waitForTimeout(500);
        await checkSync("qa-fix-resize 890x626->1320x760");
        await qaPage.screenshot({ path: ".evidence/qa-fix-resize.png" });
        // Scenario 2: 375x667 -> 667x375 -> 375x667, idle 500ms
        await qaPage.setViewportSize({ width: 375, height: 667 });
        await qaPage.waitForTimeout(260);
        await qaPage.setViewportSize({ width: 667, height: 375 });
        await qaPage.waitForTimeout(260);
        await qaPage.setViewportSize({ width: 375, height: 667 });
        await qaPage.waitForTimeout(500);
        await checkSync("qa-fix-rotate 375x667->667x375->375x667");
        await qaPage.screenshot({ path: ".evidence/qa-fix-rotate.png" });
        assert.deepEqual(qaErrors, []);
      } finally {
        await qaPage.close();
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
