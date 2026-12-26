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
      !/^(index\.html|game\.js|style\.css|xd-i18n\.js|xd-play\.js|locales\/(en|zh-CN)\.json|dict-core\.json|packs\/dict-full\.json)$/.test(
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
          !/^(index\.html|game\.js|style\.css|xd-i18n\.js|xd-play\.js|locales\/(en|zh-CN)\.json|dict-core\.json|packs\/dict-full\.json)$/.test(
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
    // Feature regression: hint auto-complete + platform/local leaderboard + 0-word exclusion
    {
      const fPage = await browser.newPage({
        locale: "zh-CN",
        viewport: { width: 390, height: 844 },
      });
      fPage.setDefaultTimeout(5000);
      const fErrors = [];
      fPage.on("pageerror", (e) => fErrors.push(String(e)));
      await fPage.route("**/*", (route) => {
        const u = new URL(route.request().url()),
          path = u.pathname.slice(1);
        if (u.origin + "/" !== base) return route.abort();
        if (path === "host")
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: `<!doctype html><meta charset="utf-8"><style>*{margin:0;border:0}iframe{width:100vw;height:100vh}</style><script>
              window.log=[];
              window.ended=[];
              window.demoEnded=0;
              onmessage=e=>{
                const m=e.data;
                log.push(m);
                if(m&&m.__g&&m.type==="platform"){
                  const f=document.querySelector("iframe").contentWindow;
                  const reply=(data)=>f.postMessage({__h:1,type:"platform",v:1,id:m.id,ok:true,data},"*");
                  if(m.op==="hello") return reply({capabilities:{boards:true,globalBoard:true,rank:true},leaderboards:[{id:"classic"}]});
                  if(m.op==="session.begin") return reply({ok:true});
                  if(m.op==="session.end"){ ended.push(m.data.args[0]); return reply({ok:true}); }
                  if(m.op==="session.cancel") return reply({ok:true});
                  if(m.op==="view.globalBoard") return reply({
                    status:"ok",board:"classic",period:"all",total:2,
                    players:[
                      {id:"p1",name:"书圣",rank:1,score:599880,isMe:false},
                      {id:"p2",name:"我",rank:2,score:ended.at(-1)?.score||199950,isMe:true}
                    ]
                  });
                  if(m.op==="view.rank") return reply({status:"ranked",board:"classic",period:"all",scope:"global",rank:2,score:ended.at(-1)?.score||199950,best:ended.at(-1)?.score||199950,total:2});
                }
              };
            </script><iframe src="index.html?lang=zh-CN"></iframe>`,
          });
        if (
          !/^(index\.html|game\.js|style\.css|xd-i18n\.js|xd-play\.js|locales\/(en|zh-CN)\.json|dict-core\.json|packs\/dict-full\.json)$/.test(
            path,
          )
        )
          return route.abort();
        return route.fulfill({ path });
      });
      const ff = () => fPage.frames()[1];
      const fpost = (m) =>
        fPage.evaluate(
          (m) =>
            document
              .querySelector("iframe")
              .contentWindow.postMessage({ __h: 1, ...m }, "*"),
          m,
        );
      try {
        await fPage.goto(base + "host");
        await fPage.waitForFunction(() => log.some((x) => x.type === "ready"));
        // Verify no platform message fired before ready.
        assert(
          await fPage.evaluate(() => !log.some((x) => x.type === "platform")),
        );
        await fpost({ type: "init", mode: "ai", muted: true });
        await fpost({ type: "run", on: true });
        await fPage.waitForTimeout(260);
        // Demo must never submit platform score.
        assert.equal(await fPage.evaluate(() => ended.length), 0);
        await fpost({ type: "mode", mode: "human" });
        await fPage.waitForTimeout(120);
        // Pick 2 partial chars then trigger hint twice rapidly; must clear partial picks, deduct only 1 hint, auto-complete with +100 no crit.
        await ff().locator("#pool button").nth(0).click();
        await ff().locator("#pool button").nth(1).click();
        await ff().locator("#hint").click();
        await ff().locator("#hint").click({ force: true }).catch(() => {});
        await ff().waitForFunction(() =>
          document.querySelector("#word").textContent.includes("涌泉相报"),
        );
        assert.equal(await ff().locator("#hint small").textContent(), "1");
        assert((await ff().locator("#score").textContent()).includes("100"));
        assert(
          await fPage.evaluate(() => !log.some((x) => x.type === "haptic")),
        );
        // Use 2nd hint and confirm 0 hints disables #hint.
        await ff().locator("#hint").click();
        await ff().waitForFunction(
          () =>
            !document.querySelector("#word").textContent.includes("涌泉相报"),
        );
        assert.equal(await ff().locator("#hint small").textContent(), "0");
        assert.equal(await ff().locator("#hint").isDisabled(), true);
        // Lose intentionally to settle with 2 completed idioms -> single platform end & board render.
        const badPool = await ff()
          .locator("#pool button")
          .evaluateAll((a) => a.map((el) => el.ariaLabel));
        const tailChar = (await ff().locator("#word").textContent()).slice(-2, -1);
        const startIdx = badPool.findIndex((c) => c !== tailChar);
        for (const i of [
          startIdx,
          ...Array.from({ length: badPool.length }, (_, k) => k).filter(
            (k) => k !== startIdx,
          ),
        ].slice(0, 4))
          await ff().locator("#pool button").nth(i).click();
        await ff().waitForSelector("#veil.report");
        await fPage.waitForFunction(() => ended.length === 1);
        const submitted = await fPage.evaluate(() => ended[0].score);
        assert(submitted >= 200000 && submitted < 300000);
        await ff().locator('[data-do="board"]').click();
        await ff().waitForFunction(() =>
          document.querySelector("#panel").textContent.includes("书圣"),
        );
        await fPage.screenshot({ path: ".evidence/board-global.png" });
        // Verify tab buttons >= 44px and focus preservation across tab switches.
        const tabHeights = await ff()
          .locator(".board-tabs button")
          .evaluateAll((a) => a.map((el) => el.getBoundingClientRect().height));
        assert(tabHeights.length === 2 && tabHeights.every((h) => h >= 44));
        await ff().locator(".board-tabs button").nth(1).focus();
        await ff().locator(".board-tabs button").nth(1).click();
        await ff().waitForSelector(".board-row.me");
        const focusedAfterTab = await ff().evaluate(() => ({
          doAct: document.activeElement?.dataset?.do,
          i: document.activeElement?.dataset?.i,
        }));
        assert.deepEqual(focusedAfterTab, { doAct: "boardTab", i: "1" });
        // Verify zero overflow and >= 44px targets at both 320x568 portrait and 568x320 landscape.
        for (const [w, h] of [
          [320, 568],
          [568, 320],
        ]) {
          await fPage.setViewportSize({ width: w, height: h });
          await fPage.waitForTimeout(180);
          const check = await ff().evaluate(({ w, h }) => {
            const p = document.querySelector("#panel").getBoundingClientRect();
            const btns = Array.from(
              document.querySelectorAll("#panel .board-tabs button, #panel nav button"),
              (el) => el.getBoundingClientRect().height,
            );
            return {
              inside: p.left >= 0 && p.right <= w && p.top >= 0 && p.bottom <= h,
              minBtn: Math.min(...btns),
            };
          }, { w, h });
          assert(
            check.inside && check.minBtn >= 44,
            `board ${w}x${h} failed: ${JSON.stringify(check)}`,
          );
        }
        // Verify 568x320 landscape with real host safe area { top: 52, bottom: 97 }:
        // .list must remain >= 60px with visible rows, #panel scrollable, and tab/nav buttons >= 44px.
        await fPage.setViewportSize({ width: 568, height: 320 });
        await fpost({ type: "safe", safe: { top: 52, bottom: 97, left: 0, right: 0 } });
        await fPage.waitForTimeout(180);
        await fPage.screenshot({ path: ".evidence/board-568x320-safe.png" });
        const safeBoard = await ff().evaluate(() => {
          const panel = document.querySelector("#panel");
          const list = document.querySelector("#panel .list");
          const pRect = panel.getBoundingClientRect();
          const lRect = list.getBoundingClientRect();
          const rows = Array.from(
            list.querySelectorAll(".board-row"),
            (el) => el.getBoundingClientRect().height,
          );
          const tabBtns = Array.from(
            panel.querySelectorAll(".board-tabs button"),
            (el) => el.getBoundingClientRect().height,
          );
          const navBtns = Array.from(
            panel.querySelectorAll("nav button"),
            (el) => el.getBoundingClientRect().height,
          );
          const style = getComputedStyle(panel);
          panel.scrollTop = panel.scrollHeight;
          const navAfter = panel.querySelector("nav").getBoundingClientRect();
          panel.scrollTop = 0;
          return {
            panelInside:
              pRect.left >= 0 &&
              pRect.right <= 568 &&
              pRect.top >= 52 &&
              pRect.bottom <= 320 - 97,
            listHeight: Math.round(lRect.height * 10) / 10,
            rowCount: rows.length,
            minRowH: rows.length ? Math.min(...rows) : 0,
            scrollable:
              panel.scrollHeight > panel.clientHeight &&
              (style.overflowY === "auto" || style.overflowY === "scroll"),
            scrollHeight: panel.scrollHeight,
            clientHeight: panel.clientHeight,
            minTabH: tabBtns.length ? Math.min(...tabBtns) : 0,
            minNavH: navBtns.length ? Math.min(...navBtns) : 0,
            navReachable: navAfter.bottom <= pRect.bottom + 2,
          };
        });
        assert(
          safeBoard.panelInside &&
            safeBoard.listHeight >= 60 &&
            safeBoard.rowCount > 0 &&
            safeBoard.minRowH > 0 &&
            safeBoard.scrollable &&
            safeBoard.minTabH >= 44 &&
            safeBoard.minNavH >= 44 &&
            safeBoard.navReachable,
          `568x320 safe board failed: ${JSON.stringify(safeBoard)}`,
        );
        console.log("board 568x320 safe(52,97) OK", safeBoard);
        await fpost({ type: "safe", safe: { top: 0, bottom: 0, left: 0, right: 0 } });
        await fPage.setViewportSize({ width: 390, height: 844 });
        await fPage.waitForTimeout(120);
        // Restart and lose at 0 completed -> must NOT submit another platform score.
        await ff().locator('[data-do="restart"]').click();
        await ff().waitForSelector("#veil", { state: "hidden" });
        const p0 = await ff()
          .locator("#pool button")
          .evaluateAll((a) => a.map((el) => el.ariaLabel));
        const w0 = p0.findIndex((c) => !"涌永勇用拥庸咏泳".includes(c));
        for (const i of [
          w0,
          ...Array.from({ length: 8 }, (_, k) => k).filter((k) => k !== w0),
        ].slice(0, 4))
          await ff().locator("#pool button").nth(i).click();
        await ff().waitForSelector("#veil.report");
        await fPage.waitForTimeout(200);
        assert.equal(await fPage.evaluate(() => ended.length), 1);
        assert.deepEqual(fErrors, []);
        console.log(
          "hint auto-complete, 0-hint disable, platform+local board, 0-word exclusion OK",
        );
      } finally {
        await fPage.close();
      }
    }
    // 6. Long-locale HUD overflow regression: es ("Cadena de Modismos") at 390x844 and 320x568.
    {
      const esPage = await browser.newPage({
        viewport: { width: 390, height: 844 },
      });
      const esErrors = [];
      esPage.on("pageerror", (e) => esErrors.push(e.message));
      await esPage.route("**/*", (route) => {
        const path = new URL(route.request().url()).pathname.slice(1);
        if (path === "host")
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: `<meta charset="utf-8"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style>
            <script>
              window.log=[];
              onmessage=e=>{if(e.data?.__g) log.push(e.data);};
            </script><iframe src="index.html?lang=es"></iframe>`,
          });
        if (
          !/^(index\.html|game\.js|style\.css|xd-i18n\.js|xd-play\.js|locales\/[a-zA-Z-]+\.json|dict-core\.json|packs\/dict-full\.json)$/.test(
            path,
          )
        )
          return route.abort();
        return route.fulfill({ path });
      });
      const esf = () => esPage.frames()[1];
      const espost = (m) =>
        esPage.evaluate(
          (m) =>
            document
              .querySelector("iframe")
              .contentWindow.postMessage({ __h: 1, ...m }, "*"),
          m,
        );
      try {
        await esPage.goto(base + "host");
        await esPage.waitForFunction(() => log.some((x) => x.type === "ready"));
        await espost({ type: "init", mode: "human", muted: true });
        await espost({ type: "run", on: true });
        await esPage.waitForTimeout(200);
        await esPage.screenshot({ path: ".evidence/hud-es-390.png" });
        for (const [w, h] of [
          [390, 844],
          [320, 568],
        ]) {
          await esPage.setViewportSize({ width: w, height: h });
          await esPage.waitForTimeout(160);
          const hudCheck = await esf().evaluate(({ w }) => {
            const hud = document.querySelector("#hud").getBoundingClientRect();
            const brand = document.querySelector("#brand").getBoundingClientRect();
            const clock = document.querySelector("#clock").getBoundingClientRect();
            const score = document.querySelector("#score").getBoundingClientRect();
            const combo = document.querySelector("#combo").getBoundingClientRect();
            return {
              brandText: document.querySelector("#brand").textContent,
              clockText: document.querySelector("#clock").textContent,
              clockRight: Math.round(clock.right * 10) / 10,
              clockLeft: Math.round(clock.left * 10) / 10,
              clockWidth: Math.round(clock.width * 10) / 10,
              hudRight: Math.round(hud.right * 10) / 10,
              fitsViewport: clock.left >= 0 && clock.right <= w && clock.width > 0,
              fitsHud: clock.right <= hud.right + 1,
              noOverlap:
                (brand.width === 0 || brand.right <= score.left + 1) &&
                score.right <= combo.left + 1 &&
                combo.right <= clock.left + 1,
            };
          }, { w });
          assert(
            hudCheck.brandText === "Cadena de Modismos" &&
              hudCheck.fitsViewport &&
              hudCheck.fitsHud &&
              hudCheck.noOverlap,
            `es HUD ${w}x${h} failed: ${JSON.stringify(hudCheck)}`,
          );
          if (w === 390) console.log("hud es 390x844 OK", hudCheck);
        }
        assert.deepEqual(esErrors, []);
      } finally {
        await esPage.close();
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
