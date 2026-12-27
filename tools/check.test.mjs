import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  Round,
  index,
  Book,
  limit,
  judge,
  encodeRank,
  decodeRank,
} from "../src/engine.js";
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
const drainAuto = (g) => {
  const seq = [];
  let idx = g.pollAuto(0);
  if (idx !== null) {
    seq.push(idx);
    g.tap(idx, true);
  }
  while (g.auto && g.active) {
    const dt = g.tick(55);
    const next = g.pollAuto(dt);
    if (next !== null) {
      seq.push(next);
      g.tap(next, true);
    }
  }
  return seq;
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
    [18, 18, 22.5, 22.5, 18, 18, 15, 13.5, 12, 12],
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
    assert.equal(g.hint(), true);
    assert.equal(g.hint(), false);
    assert.equal(g.hints, 1);
    for (let i = 0; i < 120; i++) {
      assert.deepEqual(g.pool, other.pool);
      assert.equal(g.pool.length, i < 5 ? 8 : 12);
      assert([0, 1.5, 2.5].includes(g.max - limit(i)));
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
      if (g.auto) drainAuto(g);
      else for (const id of g.target) g.tap(id);
      for (const id of other.target) other.tap(id);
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
  for (let i = 1; i <= 25; i++) b.recordBoard(i, i * 3200, 1700000000000 + i);
  assert.equal(b.board.length, 20);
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
// Count code points, not UTF-16 units. Plain digits and Latin letters cost one.
const wide = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\u3000-\u303f\u30fc\ufe10-\ufe19\ufe30-\ufe4f\uff01-\uff60\uffe0-\uffe6\p{Emoji_Presentation}\p{Extended_Pictographic}]/u;
const howtoWidth = (text) =>
  [...text].reduce((sum, char) => sum + (wide.test(char) ? 3 : 1), 0);

test("TapTap Play weighted width counts CJK, full-width symbols and emoji", () => {
  assert.equal(howtoWidth("字あ한，！🎵"), 18);
  assert.equal(howtoWidth("Az 1!?é"), 7);
  assert.equal(howtoWidth("字".repeat(30)), 90);
  assert.equal(howtoWidth("字".repeat(30) + "a"), 91);
});

test("TapTap Play metadata and 2–4 howto lines within width 90", () => {
  function check(meta, path) {
    for (const key of ["title", "desc", "hint"])
      assert(typeof meta[key] === "string" && meta[key].trim(), path + "." + key);
    const lines = meta.howto;
    assert(Array.isArray(lines), path);
    assert(lines.length >= 2 && lines.length <= 4, path);
    const widths = lines.map((line, i) => {
      const label = path + ".howto[" + i + "]";
      assert(typeof line === "string" && line.trim(), label);
      const width = howtoWidth(line);
      assert(width <= 90, label + " width " + width + " exceeds 90");
      return width;
    });
    console.log(path, widths.join("/"), "max", Math.max(...widths));
  }
  const game = json("game.json");
  check(game, "game.json");
  for (const name of readdirSync("locales").filter((s) => s.endsWith(".json"))) {
    const path = "locales/" + name;
    check(json(path)._meta, path);
  }
  assert.deepEqual(game.howto, json("locales/zh-CN.json")._meta.howto);
});
test("locale schemas, placeholders and nonempty values", () => {
  function shape(obj) {
    return typeof obj === "string"
      ? (assert(obj.trim() && !obj.includes("�")), obj.match(/\{\w+\}/g) || [])
      : Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, shape(v)]));
  }
  const base = shape(json("locales/zh-CN.json"));
  const enDoc = json("locales/en.json");
  const flatStrings = (doc) => [
    doc._meta.title,
    doc._meta.desc,
    doc._meta.hint,
    ...doc._meta.howto,
    ...Object.values(doc.ui).flatMap((v) => (Array.isArray(v) ? v : [v])),
  ];
  const enFlat = flatStrings(enDoc);
  for (const lang of [
    "en",
    "zh-TW",
    "ja",
    "ko",
    "es",
    "fr",
    "de",
    "pt-BR",
    "ru",
    "id",
    "th",
    "vi",
    "ar",
  ]) {
    const doc = json(`locales/${lang}.json`);
    assert.deepEqual(shape(doc), base, lang);
    if (lang !== "en") {
      assert.equal(
        doc._meta.howto.filter((line, i) => line === enDoc._meta.howto[i])
          .length,
        0,
        `${lang} has untranslated howto lines`,
      );
      const overlap = flatStrings(doc).filter((s, i) => s === enFlat[i]).length;
      assert(
        overlap <= 5,
        `${lang} has too many English-identical strings (${overlap})`,
      );
    }
  }
});
test("14 locales contain all v1.2 UI keys", () => {
  const ui = json("locales/zh-CN.json").ui;
  for (const k of "classic practice shortClassic shortPractice tryPractice practiced untimed timed saved continueGame practiceScroll againPractice continuePractice practiceStats ambience sfx muted reveal solve solveShort tryAgain example matchgold matchtone matchsound".split(
    " ",
  ))
    assert(ui[k]);
  console.log(
    "14 locales",
    Object.keys(ui).length,
    "UI keys each, 25 new, matched schema and placeholders",
  );
});
test("hint auto-completes without crit or bonus, locks manual edits, survives pause, and replenishes at 10", () => {
  for (const [w, match] of [
    ["暴风骤雨", "tone"],
    ["用兵如神", "gold"],
  ]) {
    const g = new Round(core, 9);
    if (match === "tone") stamp(g, "涌泉相报");
    g.main = core.word.get(w);
    g.pool = [...w, ..."水火山人"];
    g.tap(5);
    g.tap(6);
    assert.equal(g.picks.length, 2);
    assert.equal(g.hint(), true);
    assert.equal(g.picks.length, 0);
    assert.equal(g.hint(), false);
    assert.equal(g.hints, 1);
    const restored = new Book(new Book().save(g)).restore(core);
    const points = g.score;
    const first = g.pollAuto(0);
    assert.equal(first, 0);
    g.tap(first, true);
    assert.equal(g.picks.length, 1);
    g.tap(5);
    g.undo();
    assert.equal(g.picks.length, 1);
    g.paused = true;
    assert.equal(g.tick(100), 0);
    assert.equal(g.pollAuto(100), null);
    g.paused = false;
    drainAuto(g);
    assert.equal(g.tail.w, w);
    assert.equal(g.fx.match, match);
    assert.equal(g.fx.kind, "sound");
    assert.equal(g.score - points, 100);
    assert.equal(g.max, 18);
    assert(!g.hinted && !g.noCrit && !g.auto);
    const rPoints = restored.score;
    assert(restored.hinted && restored.noCrit && !restored.auto);
    stamp(restored, w);
    assert.equal(restored.fx.kind, "sound");
    assert.equal(restored.score - rPoints, 100);
    assert.equal(restored.max, 18);
    for (const a of [g, restored]) {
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
  assert.equal(g.hint(), true);
  drainAuto(g);
  assert.deepEqual([g.combo, g.hints, g.score - score], [10, 2, 100]);
  g.hints = 0;
  assert.equal(g.hint(), false);
});
test("three-row 1.5x timer transitions and persists accurately", () => {
  const g = new Round(core, 19);
  for (let i = 0; i < 5; i++) {
    assert.equal(g.pool.length, 8);
    assert([0, 1.5, 2.5].includes(g.max - 18));
    if (i === 4) {
      assert.equal(g.hint(), true);
      drainAuto(g);
    } else {
      for (const id of g.target) g.tap(id);
    }
  }
  assert.equal(g.pool.length, 12);
  assert.equal(g.max, 22.5);
  assert.equal(g.time, 22.5);
  const b = new Book();
  const restored = new Book(b.save(g)).restore(core);
  assert.equal(restored.max, 22.5);
  assert.equal(restored.time, 22.5);
  assert.equal(restored.pool.length, 12);
});
test("leaderboard lossless encoding, ordering, playMs pause/demo exclusion and persistence", () => {
  assert.equal(encodeRank(0, 5000), 0);
  const fast2 = encodeRank(2, 12300);
  const slow2 = encodeRank(2, 12400);
  const slow3 = encodeRank(3, 500000);
  assert(slow3 > fast2 && fast2 > slow2);
  assert.deepEqual(decodeRank(fast2), { completed: 2, elapsedDs: 123 });
  assert.deepEqual(decodeRank(slow3), { completed: 3, elapsedDs: 5000 });
  assert(encodeRank(3000, 0) < 2147483647);

  const demoRound = new Round(core, 5, [], true);
  frames(demoRound, 2000);
  assert.equal(demoRound.playMs, 0);
  const human = demoRound.takeover();
  assert.equal(human.playMs, 0);
  frames(human, 1500);
  assert.equal(human.playMs, 1500);
  human.paused = true;
  frames(human, 3000);
  assert.equal(human.playMs, 1500);
  human.paused = false;
  frames(human, 500);
  assert.equal(human.playMs, 2000);
  const b = new Book();
  const resumed = new Book(b.save(human)).restore(core);
  assert.equal(resumed.playMs, 2000);
  frames(resumed, 700);
  assert.equal(resumed.playMs, 2700);

  const lb = new Book();
  assert.equal(lb.recordBoard(0, 1000), null);
  assert.equal(lb.board.length, 0);
  lb.recordBoard(4, 25000, 1);
  lb.recordBoard(6, 40000, 2);
  lb.recordBoard(6, 31200, 3);
  lb.recordBoard(5, 10000, 4);
  assert.deepEqual(
    lb.board.map((x) => [x.completed, x.elapsedDs]),
    [
      [6, 312],
      [6, 400],
      [5, 100],
      [4, 250],
    ],
  );
  const reloaded = new Book(lb.save(resumed));
  assert.deepEqual(
    reloaded.board.map((x) => [x.completed, x.elapsedDs]),
    [
      [6, 312],
      [6, 400],
      [5, 100],
      [4, 250],
    ],
  );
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

test("lost rounds freeze one available answer on both board sizes, including the last frame", () => {
  for (const size of [8, 12]) {
    for (const reason of ["invalid", "wrong", "repeat", "timeout"]) {
      const g = new Round(core, 42);
      while (g.pool.length < size) for (const i of g.target) g.tap(i);
      const bad =
        reason === "repeat"
          ? g.tail.w
          : reason === "wrong"
            ? core.rows.find((x) => !g.used.has(x.id) && x.a !== g.tail.z).w
            : "水水水水";
      const main = g.main,
        prev = g.tail;
      g.pool.splice(4, 4, ...bad);
      g.pool.splice(0, 4, ...main.w);
      for (let i = 4; i < 7; i++) g.tap(i);
      g.time = 0.001;
      if (reason === "timeout") {
        g.tick(1);
        g.tap(7);
      } else g.tap(7);
      const frozen = g.miss;
      assert.equal(frozen.reason, reason);
      assert.equal(frozen.w, reason === "timeout" ? bad.slice(0, 3) : bad);
      assert.deepEqual(frozen.prev, prev);
      assert.deepEqual(frozen.answer, main);
      assert.equal(frozen.match, judge(prev, main, g.used));
      assert(Object.isFrozen(frozen) && Object.isFrozen(frozen.answer));
      g.pending = full;
      g.main = null;
      g.pool = [];
      frames(g, 1500);
      assert.equal(g.reason, reason);
      assert.equal(g.miss, frozen);
    }
    const g = new Round(core, 11);
    while (g.pool.length < size) for (const i of g.target) g.tap(i);
    g.time = 0.001;
    for (const i of g.target) g.tap(i);
    assert(g.fx.clutch && !g.miss);
    g.end("complete");
    assert.equal(g.miss, null);
  }
});
test("miss fallback ranks glyph, tone, bare sound, numeric id, and checks multiplicity", () => {
  const db = index(
    [
      [0, "一心二用", "yī xīn èr yòng"],
      [1, "涌泉相报", "yǒng quán xiāng bào"],
      [5, "用用相报", "yòng yòng xiāng bào"],
      [7, "用泉相报", "yòng quán xiāng bào"],
      [3, "佣泉相报", "yòng quán xiāng bào"],
      [2, "佣泉报相", "yòng quán bào xiāng"],
    ].map(([id, w, p]) => ({ id, w, p })),
  );
  for (const [main, used, want] of [
    [1, [], 1],
    [5, [], 7],
    [7, [7], 2],
    [null, [7, 2], 3],
    [null, [7, 2, 3], 1],
    [null, [7, 2, 3, 1], undefined],
  ]) {
    const g = new Round(core, 23);
    g.db = db;
    g.tail = db.id.get(0);
    g.main = db.id.get(main);
    g.pool = [..."涌泉相报用佣山人"];
    used.forEach((i) => g.used.add(i));
    g.end("timeout");
    assert.equal(g.miss.answer?.id, want);
  }
});
test("practice retries the same tiles after 220 ms, never charges time or a classic reward", () => {
  const g = new Round(core, 13, [], false, true);
  g.time = 0.01;
  for (const [word, reason] of [
    ["一心二用", "repeat"],
    ["暴风骤雨", "wrong"],
    ["天天天天", "invalid"],
  ]) {
    g.pool = [...g.main.w, ...word];
    const pool = g.pool;
    for (let i = 4; i < 8; i++) g.tap(i);
    assert.equal(g.retry, reason);
    frames(g, 219);
    assert.equal(g.phase, "retry");
    assert.equal(g.picks.length, 4);
    g.tick(1);
    assert.equal(g.pool, pool);
    assert.equal(g.phase, "play");
    assert.deepEqual(g.picks, []);
    assert(!g.miss);
  }
  frames(g, 30000);
  assert.equal(g.time, 0.01);
  for (let i = 0; i < 30; i++) {
    if (i % 3) {
      assert(g.hint());
      assert(g.hinted && !g.auto);
    }
    if (i % 3 === 2) {
      assert(g.hint());
      drainAuto(g);
    } else for (const k of g.target) g.tap(k);
    assert.equal(g.n, i + 1);
    assert.equal(g.pool.length, i < 4 ? 8 : 12);
    assert(!g.fx.clutch);
    assert.equal(g.max, limit(i + 1));
  }
  assert.deepEqual(
    [g.score, g.combo, g.playMs, g.assisted, g.n - g.assisted],
    [0, 0, 0, 20, 10],
  );
  g.used = new Set(core.id.keys());
  g.deal();
  assert.equal(g.reason, "complete");
  assert.equal(g.miss, null);
});
test("classic book, protected slot and raw v1 preferences stay independent", () => {
  const raw = JSON.stringify({
    v: 1,
    best: 123,
    board: [[1, 23]],
    extra: 42,
    resumeSlot: { ids: "??" },
  });
  const b = new Book(raw),
    g = new Round(core, 123);
  assert.deepEqual(b.audioPrefs, { sfx: true, ambience: true });
  b.star(4);
  assert(!b.has(4) && !b.stars.length);
  g.score = 999;
  assert.equal(JSON.parse(b.save(g, true)).best, 123);
  g.practice = true;
  assert.equal(b.save(g), undefined);
  assert.equal(b.save(g, true), undefined);
  b.audioPrefs.ambience = false;
  assert.deepEqual(JSON.parse(b.savePrefs(raw)), {
    ...JSON.parse(raw),
    audioPrefs: { sfx: true, ambience: false },
  });
  assert.equal(b.restore(core), undefined);
  assert.equal(b.best, 123);
});
test("a delayed AudioContext unlock cannot start a muted, hidden or demo bed", async (t) => {
  const { Audio } = await import("../src/audio.js");
  const a = new Audio(),
    prefs = { ambience: true, sfx: true };
  let finish;
  globalThis.document = { hidden: false };
  globalThis.AudioContext = class {
    state = "suspended";
    resume() {
      return new Promise(
        (r) =>
          (finish = () => {
            this.state = "running";
            r();
          }),
      );
    }
    createGain() {
      throw Error("audio should remain silent");
    }
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.AudioContext;
  });
  a.sync(true, false, true, false, prefs, false);
  assert.equal(a.ctx, undefined);
  a.gestureSeen = true;
  a.sync(true, false, true, false, prefs, true);
  a.sync(false, false, true, false, prefs, true);
  finish();
  await a.resuming;
  assert(!a.bg);
  a.sync(true, true, true, false, prefs, true);
  a.sync(true, false, false, false, prefs, true);
  globalThis.document.hidden = true;
  a.sync(true, false, true, false, prefs, true);
  assert(!a.bg);
});
test("ambient-only early unlock waits for an activated, visible human session", async (t) => {
  const { Audio } = await import("../src/audio.js");
  const a = new Audio(),
    prefs = { sfx: false, ambience: true };
  const activation = { hasBeenActive: false };
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userActivation: activation },
  });
  globalThis.document = { hidden: false };
  let contexts = 0;
  globalThis.AudioContext = class {
    constructor() {
      contexts++;
    }
    state = "suspended";
    async resume() {}
  };
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
    delete globalThis.AudioContext;
    delete globalThis.document;
  });
  a.sync(true, true, true, false, prefs, true);
  assert.equal(a.unlocked, true);
  a.sync(true, false, true, false, prefs, false);
  assert.equal(contexts, 0);
  delete navigator.userActivation;
  a.sync(true, false, true, false, prefs, true);
  assert.equal(contexts, 0);
  navigator.userActivation = activation;
  activation.hasBeenActive = true;
  a.sync(true, true, true, false, prefs, true);
  a.sync(false, false, true, false, prefs, true);
  document.hidden = true;
  a.sync(true, false, true, false, prefs, true);
  document.hidden = false;
  a.sync(true, false, false, false, prefs, false);
  assert.equal(contexts, 0);
  a.sync(true, false, true, false, prefs, false);
  await a.resuming;
  assert.equal(contexts, 1);
  assert(a.want && !a.on && !a.bg);
});
test("repeated stops tolerate ended oscillators and release the fading graph once", async () => {
  const { Audio } = await import("../src/audio.js");
  const a = new Audio(),
    times = [],
    prefs = { sfx: true, ambience: true };
  const source = () => ({
    disconnect() {
      this.detached = true;
    },
    stop(t) {
      times.push(t);
      throw new Error("already stopped");
    },
  });
  const lfo = source(),
    pad = source(),
    fx = source();
  const gain = {
    value: 1,
    cancelScheduledValues() {},
    setValueAtTime() {},
    linearRampToValueAtTime(v, t) {
      assert.equal(v, 0.0001);
      assert.equal(t, 1.2);
    },
  };
  const bg = (a.bg = {
    lfo,
    bgmGain: { gain },
    sources: new Set([lfo, pad]),
    nodes: new Set([lfo, pad]),
  });
  a.ctx = { state: "running", currentTime: 1 };
  a.nodes.add(fx);
  for (let i = 0; i < 20; i++) a.sync(false, false, false, false, prefs, false);
  assert.deepEqual(times, [0, 1.2, 1.2]);
  assert(bg.stopping && fx.detached && pad.detached && lfo.detached);
  assert.equal(a.nodes.size, 0);
  assert.equal(a.bg, null);
  lfo.onended();
  lfo.onended();
  assert.equal(a.bg, null);
});
test("gesture unlock re-enters ctx.resume() after a stalled non-gesture resume", async (t) => {
  const { Audio } = await import("../src/audio.js");
  const a = new Audio(),
    prefs = { sfx: true, ambience: true };
  let resumeCalls = 0,
    resolveSecond,
    staleResolve;
  const param = (value = 0) => ({
    value,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
  });
  globalThis.document = { hidden: false };
  globalThis.AudioContext = class {
    state = "suspended";
    currentTime = 0;
    destination = {};
    resume() {
      resumeCalls++;
      if (resumeCalls === 1)
        return new Promise((r) => {
          staleResolve = r;
        });
      return new Promise((r) => {
        resolveSecond = () => {
          this.state = "running";
          r();
        };
      });
    }
    createGain() {
      return { gain: param(1), connect() {}, disconnect() {} };
    }
    createBiquadFilter() {
      return {
        type: "",
        Q: { value: 0 },
        frequency: param(0),
        connect() {},
        disconnect() {},
      };
    }
    createOscillator() {
      return {
        type: "",
        frequency: param(0),
        detune: { value: 0 },
        connect() {},
        disconnect() {},
        start() {},
        stop() {},
      };
    }
  };
  t.after(() => {
    clearTimeout(a.bg?.timer);
    clearTimeout(a.bg?.cleanup);
    delete globalThis.document;
    delete globalThis.AudioContext;
  });
  a.gestureSeen = true;
  a.unlocked = true;
  // Simulate returning from background: non-gesture sync triggers a resume() that stalls.
  a.sync(true, false, true, false, prefs, false);
  assert.equal(resumeCalls, 1);
  assert(a.resuming);
  assert.equal(a.bg, undefined);
  // Repeated non-gesture sync must not spam resume().
  a.sync(true, false, true, false, prefs, false);
  assert.equal(resumeCalls, 1);
  // User gesture (unlock=true) must re-enter ctx.resume() even while prior promise is pending.
  a.sync(true, false, true, false, prefs, true);
  assert.equal(resumeCalls, 2);
  const currentResuming = a.resuming;
  // If the earlier stalled resume resolves now, it must not clear the active gesture resume.
  staleResolve();
  await Promise.resolve();
  assert.equal(a.resuming, currentResuming);
  assert.equal(a.bg, undefined);
  // Gesture resume succeeds -> state becomes running, BGM and SFX recover.
  resolveSecond();
  await currentResuming;
  assert.equal(a.resuming, null);
  assert.equal(a.ctx.state, "running");
  assert(a.bg && !a.bg.stopping);
  a.hit(0, "sound");
  assert(a.nodes.size > 0);
});
