import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Round, index, Book, limit, judge } from "../src/engine.js";
const json = (p) => JSON.parse(readFileSync(p));
const core = index(json("dict-core.json")),
  full = index(json("packs/dict-full.json"));
function frames(g, ms) {
  while (ms > 0) {
    g.tick(Math.min(ms, 50));
    ms -= 50;
  }
}
const stamp = (g, w) => {
  g.pool = [...w];
  g.picks = [];
  for (let i = 0; i < 4; i++) g.tap(i);
};
test("graph, stable IDs, full content and semantic groups", () => {
  for (const db of [core, full]) {
    const graph = new Map(),
      rev = new Map();
    let min = Infinity;
    for (const x of db.rows) {
      assert.equal(full.id.get(x.id).w, x.w);
      assert(
        x.d && x.s && x.b && x.b.length <= 18 && x.p.split(" ").length === 4,
      );
      min = Math.min(min, db.sound.get(x.z).filter((y) => y !== x).length);
      for (const [g, a, b] of [
        [graph, x.a, x.z],
        [rev, x.z, x.a],
      ]) {
        if (!g.has(a)) g.set(a, new Set());
        g.get(a).add(b);
      }
    }
    for (const g of [graph, rev]) {
      const seen = new Set(["yi"]);
      for (const k of seen) for (const n of g.get(k)) seen.add(n);
      assert.equal(seen.size, db.sound.size);
    }
    assert.equal(db.rows.length, db === core ? 380 : 3000);
    assert(db.word.get("一鸣惊人").d.includes("比喻"));
    assert(db.word.get("不可思议").d.length > 10);
    assert.equal(
      new Set(db.rows.filter((x) => x.t < 12).map((x) => x.t)).size,
      12,
    );
    assert(min >= 3);
    console.log(
      "rows, sounds, min successors",
      db.rows.length,
      db.sound.size,
      min,
    );
  }
});
test("three tiers, bonus time, thresholds and clutch", () => {
  for (const [prev, w, k, pts, bonus] of [
    ["一心二用", "涌泉相报", "sound", 100, 0],
    ["涌泉相报", "暴风骤雨", "tone", 150, 1.5],
    ["一心二用", "用兵如神", "gold", 200, 2.5],
  ]) {
    const g = new Round(core, 7);
    g.tail = core.word.get(prev);
    g.time = 1.5;
    stamp(g, w);
    assert.equal(g.fx.kind, k);
    assert(g.fx.clutch);
    assert.equal(g.score, pts);
    assert.equal(g.time, 18 + bonus);
    frames(g, 120);
    assert(Math.abs(g.time - (18 + bonus - 0.042)) < 1e-6);
  }
  assert.deepEqual(
    [0, 4, 5, 14, 15, 34, 35, 45, 55, 85].map(limit),
    [18, 18, 15, 15, 12, 12, 10, 9, 8, 8],
  );
});
test("wrong, unknown, repeated including far ledger, timeout all terminal", () => {
  for (const [w, reason, ms] of [
    ["风风风风", "invalid", 205],
    ["暴风骤雨", "wrong", 205],
    ["一心二用", "repeat", 650],
  ]) {
    const g = new Round(core, 2);
    if (ms === 650) g.chain.push(...core.rows.slice(1, 11));
    stamp(g, w);
    assert.equal(g.phase, "breaking");
    frames(g, ms - 1);
    assert.equal(g.phase, "breaking");
    g.undo();
    g.tap(0);
    assert.equal(g.picks.length, 4);
    g.tick(1);
    assert.equal(g.phase, "over");
    assert.equal(g.reason, reason);
  }
  const g = new Round(core, 1);
  g.paused = true;
  g.tick(20000);
  assert.equal(g.time, 18);
  g.paused = false;
  frames(g, 18000);
  assert.equal(g.reason, "timeout");
});
test("seeded pools, multi-step progression, hints, deadlock reroot", () => {
  for (const db of [core, full]) {
    const g = new Round(db, 9),
      other = new Round(db, 9);
    g.hint();
    g.hint();
    assert.equal(g.hints, 1);
    for (let i = 0; i < 120; i++) {
      assert.deepEqual(g.pool, other.pool);
      assert.equal(g.pool.length, i < 5 ? 8 : 12);
      assert(!g.used.has(g.main.id) && g.target && g.tail.z === g.main.a);
      assert(
        db.sound.get(g.main.z).filter((x) => !g.used.has(x.id) && x !== g.main)
          .length >= 2,
      );
      if (
        i >= 5 &&
        db.sound
          .get(g.tail.z)
          .some(
            (x) =>
              x.first === g.tail.last &&
              !g.used.has(x.id) &&
              db.sound.get(x.z).filter((y) => !g.used.has(y.id) && x !== y)
                .length >= 2,
          )
      )
        assert(g.legal.some((x) => x.first === g.tail.last));
      for (const round of [g, other])
        for (const id of round.target) round.tap(id);
      assert.equal(g.combo, i + 1);
    }
    assert.equal(g.hints, 13);
    const a = new Round(db, 81);
    for (const x of db.sound.get("yong")) a.used.add(x.id);
    a.deal();
    assert(a.wash && a.main.a === a.tail.z && !a.used.has(a.main.id));
  }
});
test("optional pack fails closed, merges only after selection, AI handoff", async () => {
  const g = new Round(core, 33, [], true);
  assert.equal(g.main.w, "涌泉相报");
  assert.equal(new Book().save(g), undefined);
  const pool = g.pool.slice();
  g.tap(g.target[0]);
  g.tap(g.target[1]);
  await g.preload(() => Promise.reject(Error("offline")));
  assert(!g.pending);
  await g.preload(async () => full.rows);
  assert.equal(g.picks.length, 2);
  assert.deepEqual(g.pool, pool);
  assert.equal(g.db, core);
  for (const i of g.target.slice(2)) g.tap(i);
  assert.equal(g.db.rows.length, 3000);
  assert.equal(g.main.w, "暴风骤雨");
  g.tap(g.target[0]);
  g.tick(500);
  const visible = g.pool.slice();
  const h = g.takeover();
  assert.equal(h.score + h.combo + h.picks.length, 0);
  assert.equal(h.time, 18);
  assert.deepEqual(h.pool, visible);
  assert.equal(judge(h.tail, h.tail, h.used), "repeat");
  stamp(h, "一心二用");
  assert.equal(h.fx.old, 0);
  assert.equal(h.fx.kind, "repeat");
});
test("compact book, previous versions, exact resume and clear", () => {
  const b = new Book('{"best":27}'),
    g = new Round(full, 9);
  assert.equal(b.best, 27);
  for (let i = 0; i < 3000; i++) {
    b.unlock(i);
    b.star(i);
  }
  assert.equal(b.stars.length, 200);
  // Synthetic maximal ledger checks the size budget, not resume validity.
  g.chain = full.rows;
  g.time = 4.2;
  const s = b.save(g),
    n = Buffer.byteLength(
      JSON.stringify({
        slot: s,
        "xd.resume.v1": JSON.stringify({ key: "slot", kind: "round" }),
      }),
    );
  console.log("maximal test store bytes", n);
  assert(n < 20000);
  const copy = new Book(s);
  assert(copy.has(2999));
  assert.equal(copy.restore(full), undefined);
  const active = new Round(full, 73);
  for (let i = 0; i < 10; i++) for (const id of active.target) active.tap(id);
  active.time = 4.2;
  const resumed = new Book(b.save(active)).restore(full);
  assert.equal(resumed.used.size, active.used.size);
  assert.equal(resumed.time, 4.2);
  assert.deepEqual(resumed.pool, active.pool);
  g.end("timeout");
  assert.equal(JSON.parse(b.save(g)).resumeSlot, null);
});
test("locale schemas, placeholders and nonempty values", () => {
  function shape(obj) {
    return typeof obj === "string"
      ? (assert(obj.trim() && !obj.includes("�")), obj.match(/\{\w+\}/g) || [])
      : Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, shape(v)]));
  }
  assert.deepEqual(
    shape(json("locales/en.json")),
    shape(json("locales/zh-CN.json")),
  );
});
test("hint normalizes tone and literal hits through save, then expires; tenth replenishes", () => {
  for (const [w, match] of [
    ["暴风骤雨", "tone"],
    ["用兵如神", "gold"],
  ]) {
    const g = new Round(core, 9);
    if (match === "tone") stamp(g, "涌泉相报");
    g.main = core.word.get(w);
    g.pool = [...w, ..."水火山人"];
    g.hint();
    const restored = new Book(new Book().save(g)).restore(core);
    for (const a of [g, restored]) {
      const points = a.score;
      assert(a.hinted && a.noCrit);
      stamp(a, w);
      assert.equal(a.fx.match, match);
      assert.equal(a.fx.kind, "sound");
      assert.equal(a.score - points, 100);
      assert.equal(a.max, 18);
      assert(!a.hinted && !a.noCrit);
      const next = full.sound
        .get(a.tail.z)
        .find((x) => x.first === a.tail.last);
      assert(next);
      a.db = full;
      stamp(a, next.w);
      assert(["tone", "gold"].includes(a.fx.kind));
    }
  }
  const g = new Round(core, 41);
  for (let i = 0; i < 9; i++) for (const id of g.target) g.tap(id);
  const score = g.score;
  g.hint();
  for (const id of g.target) g.tap(id);
  assert.deepEqual([g.combo, g.hints, g.score - score], [10, 2, 100]);
});
test("long frames cannot consume a replay, double end, or charge background time", () => {
  for (const delay of [700, 2000]) {
    const g = new Round(core, 17);
    g.time = 0.65;
    g.tick(delay);
    assert.equal(g.time, 0.55);
    g.paused = true;
    g.tick(delay);
    assert.equal(g.time, 0.55);
    g.paused = false;
    let ends = 0;
    const end = g.end.bind(g);
    g.end = (reason) => {
      ends++;
      end(reason);
    };
    stamp(g, "一心二用");
    assert.equal(g.tick(delay), 0);
    assert.equal(g.fx.age, 0);
    assert.equal(g.delay, 650);
    frames(g, 649);
    assert.equal(g.phase, "breaking");
    g.tick(1);
    assert.equal(g.reason, "repeat");
    frames(g, 1500);
    assert.equal(ends, 1);
  }
});
test("bad save rejects just the slot, valid incomplete legacy slots get defaults", () => {
  const g = new Round(core, 73),
    b = new Book();
  b.unlock(1);
  b.star(1);
  const data = JSON.parse(b.save(g)),
    raw = data.resumeSlot;
  for (const [k, v] of Object.entries({
    combo: -1,
    score: "22",
    time: 90,
    max: "NaN",
    seed: 1.5,
    phase: "over",
    hints: 99,
    hinted: "false",
    pool: [...raw.pool, "人"],
    ids: "oops",
    tail: 2,
    main: 0,
    roots: 0,
  })) {
    const x = new Book(
      JSON.stringify({ ...data, resumeSlot: { ...raw, [k]: v } }),
    );
    assert.equal(x.restore(full), undefined, k);
    assert.equal(x.slot, null, k);
    assert(x.has(1));
    assert.deepEqual(x.stars, [1]);
  }
  const malformed = new Book(
    JSON.stringify({
      ...data,
      starredIds: [-4, 1, 1, 3.1, 999999],
      best: "123",
    }),
  );
  malformed.slot.time = Infinity;
  assert(!malformed.restore(core));
  assert.deepEqual(malformed.stars, [1]);
  assert.equal(malformed.best, 0);
  const { ids, main, pool } = raw;
  const restored = new Book(
    JSON.stringify({ ...data, resumeSlot: { ids, main, pool } }),
  ).restore(core);
  assert.deepEqual(
    [
      restored.hints,
      restored.combo,
      restored.score,
      restored.time,
      restored.hinted,
    ],
    [2, 0, 0, 18, false],
  );
  assert(!readFileSync("src/main.js", "utf8").includes("innerHTML"));
});
test("wash root recorded chronologically without rewards, preserved and repeatable only as a loss", () => {
  const g = new Round(core, 27);
  for (const x of core.sound.get("yong")) g.used.add(x.id);
  g.deal();
  const root = g.tail;
  assert(g.wash && g.used.has(root.id) && g.roots.has(root.id));
  assert.equal(g.fx, undefined);
  assert.deepEqual([g.n, g.combo, g.score, g.pool.length], [0, 0, 0, 8]);
  assert(!g.legal.some((x) => x.id === root.id));
  const b = new Book(),
    resumed = new Book(b.save(g)).restore(core);
  assert(resumed.used.has(root.id));
  assert.deepEqual(resumed.roots, g.roots);
  assert.equal(resumed.chain.at(-1).id, root.id);
  for (const i of resumed.target) resumed.tap(i);
  const score = resumed.score;
  stamp(resumed, root.w);
  assert.equal(resumed.fx.old, 1);
  frames(resumed, 650);
  assert.deepEqual(
    [resumed.reason, resumed.n, resumed.combo, resumed.score],
    ["repeat", 1, 1, score],
  );
  assert.equal(JSON.parse(b.save(resumed)).resumeSlot, null);
});
test("full-only save survives core fallback including its terminal write", () => {
  const main = full.sound.get("yong").find((x) => !core.id.has(x.id));
  const g = new Round(full, 16);
  g.main = main;
  g.pool = [...main.w, ..."水火山人"];
  const original = new Book().save(g),
    b = new Book(original);
  assert.equal(b.restore(core), undefined);
  assert(b.needsFull);
  const fresh = new Round(core, 22);
  fresh.end("timeout");
  const recovered = new Book(b.save(fresh, true)).restore(full);
  assert.equal(recovered.main.id, g.main.id);
});

test("continuously slow foreground still reaches terminal state", () => {
  const g = new Round(core, 99);
  stamp(g, "一心二用");
  for (let i = 0; i < 8; i++) g.tick(701);
  assert.equal(g.reason, "repeat");
});
test("natural re-root survives real multi-step games, serialization and full pack switch", async () => {
  const g = new Round(core, 9);
  let washes = 0;
  for (let step = 0; step < 160; step++) {
    for (const id of g.target) g.tap(id);
    if (!g.wash) continue;
    washes++;
    const b = new Book(new Book().save(g)),
      copy = b.restore(core);
    assert.deepEqual(copy.used, g.used);
    assert.equal(copy.n, step + 1);
    assert.equal(copy.combo, step + 1);
    assert.equal(copy.score, g.score);
    assert(copy.used.has(copy.tail.id));
    assert.equal(copy.chain.length, copy.n + copy.roots.size + 1);
    if (washes === 1) {
      const root = copy.tail;
      await copy.preload(async () => full.rows);
      for (const k of copy.target) copy.tap(k);
      assert.equal(
        judge(copy.tail, copy.db.id.get(root.id), copy.used),
        "repeat",
      );
    }
  }
  console.log("natural washes", washes);
  assert(washes > 0);
});
