export const bare = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300\u0301\u0304\u030c]/g, "")
    .normalize("NFC");
export function index(rows, db = newIndex()) {
  db.rows.push(...rows);
  addRows(db, rows);
  return db;
}
function newIndex() {
  const db = {
    rows: [],
    word: new Map(),
    id: new Map(),
    sound: new Map(),
    tone: new Map(),
    glyph: new Map(),
  };
  return db;
}
function addRows(db, rows) {
  for (const x of rows) {
    const p = x.p.split(" ");
    if (
      p.length !== 4 ||
      x.w.length !== 4 ||
      db.id.has(x.id) ||
      db.word.has(x.w)
    )
      throw Error("dictionary");
    Object.assign(x, { first: p[0], last: p[3], a: bare(p[0]), z: bare(p[3]) });
    db.word.set(x.w, x);
    db.id.set(x.id, x);
    for (const [map, key] of [
      [db.sound, x.a],
      [db.tone, x.first],
      [db.glyph, x.w[0]],
    ]) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(x);
    }
  }
  return db;
}
export const limit = (n) =>
  n < 5
    ? 18
    : (n < 15
        ? 15
        : n < 35
          ? 12
          : Math.max(8, 10 - Math.floor((n - 35) / 10))) * 1.5;
export const MAX_ELAPSED_DS = 99999;
export function encodeRank(completed, playMs) {
  if (!Number.isInteger(completed) || completed < 1) return 0;
  const elapsedDs = Math.min(
    MAX_ELAPSED_DS,
    Math.max(0, Math.round((Number.isFinite(playMs) ? playMs : 0) / 100)),
  );
  return completed * 100000 + (MAX_ELAPSED_DS - elapsedDs);
}
export function decodeRank(score) {
  if (!Number.isInteger(score) || score < 100000) return null;
  const completed = Math.floor(score / 100000);
  const elapsedDs = MAX_ELAPSED_DS - (score % 100000);
  return { completed, elapsedDs };
}
export function compareRank(a, b) {
  return (
    b.completed - a.completed ||
    a.elapsedDs - b.elapsedDs ||
    (a.at || 0) - (b.at || 0)
  );
}
export function judge(tail, x, used) {
  if (!x) return "invalid";
  if (used.has(x.id)) return "repeat";
  if (tail.z !== x.a) return "wrong";
  return tail.w[3] === x.w[0]
    ? "gold"
    : tail.last === x.first
      ? "tone"
      : "sound";
}
export const rewards = { sound: [100, 0], tone: [150, 1.5], gold: [200, 2.5] };
export function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}
function indices(pool, w) {
  const p = pool.slice(),
    ids = [];
  for (const c of w) {
    let i = p.indexOf(c);
    if (i < 0) return null;
    p[i] = null;
    ids.push(i);
  }
  return ids;
}
function extra(pool, w) {
  const p = pool.slice(),
    add = [];
  for (const c of w) {
    let i = p.indexOf(c);
    if (i < 0) add.push(c);
    else p[i] = null;
  }
  return add;
}
export class Round {
  constructor(db, seed, stars = [], demo = false, practice = false) {
    this.practice = practice;
    this.assisted = 0;
    this.miss = null;
    this.db = db;
    this.seed = seed;
    this.stars = stars;
    this.demo = demo;
    this.chain = [db.id.get(0)];
    this.used = new Set([0]);
    this.roots = new Set();
    this.tail = this.chain[0];
    this.score = this.combo = this.elapsed = this.playMs = 0;
    this.hints = 2;
    this.phase = "play";
    this.picks = [];
    this.auto = null;
    this.deal();
  }
  async preload(load) {
    try {
      const rows = await load();
      if (!Array.isArray(rows) || rows.length < 2500 || rows.length > 3500)
        return;
      const db = newIndex();
      for (let i = 0; i < rows.length; i += 150) {
        index(rows.slice(i, i + 150), db);
        if (i + 150 < rows.length)
          await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (
        this.db.rows.every((x) => db.id.get(x.id)?.w === x.w) &&
        db.rows.every((x) => db.sound.get(x.z)?.length >= 3 && uint(x.id))
      )
        this.pending = db;
    } catch {
      /* The core is independently playable. */
    }
  }
  get active() {
    return this.phase === "play" && !this.paused;
  }
  get target() {
    return this.main && indices(this.pool, this.main.w);
  }
  get n() {
    return this.chain.length - 1 - this.roots.size;
  }
  get legal() {
    return (this.db.sound.get(this.tail.z) || []).filter(
      (x) => !this.used.has(x.id) && indices(this.pool, x.w),
    );
  }
  freezeMiss(reason) {
    if (this.practice || this.demo || this.miss || reason === "complete")
      return;
    const prev = this.tail;
    const valid = (x) =>
      x &&
      this.db.id.get(x.id) === x &&
      x.a === prev.z &&
      !this.used.has(x.id) &&
      indices(this.pool, x.w);
    const rank = (x) => rewards[judge(prev, x, this.used)][0];
    const answer = valid(this.main)
      ? this.main
      : this.legal
          .filter(valid)
          .sort((a, b) => rank(b) - rank(a) || a.id - b.id)[0];
    this.miss = Object.freeze({
      reason,
      prev: Object.freeze({ ...prev }),
      w: this.picks.map((i) => this.pool[i]).join(""),
      answer: answer && Object.freeze({ ...answer }),
      match: answer && judge(prev, answer, this.used),
    });
  }
  deal(bonus = 0) {
    if (this.pending) {
      this.db = this.pending;
      this.pending = null;
      this.chain = this.chain.map((x) => this.db.id.get(x.id));
      this.tail = this.db.id.get(this.tail.id);
    }
    const db = this.db,
      r = rng(this.seed + Math.imul(this.n, 65537));
    const pick = (list) => list[Math.floor(r() * list.length)];
    const safe = (x) =>
      !this.used.has(x.id) &&
      db.sound.get(x.z).filter((y) => !this.used.has(y.id) && y !== x).length >=
        2;
    let options = db.sound.get(this.tail.z).filter(safe);
    this.wash = false;
    if (!options.length) {
      // Re-root the rhyme without discarding the ledger or awarding points.
      const roots = db.rows.filter(
        (root) =>
          !this.used.has(root.id) &&
          db.sound
            .get(root.z)
            .some(
              (x) =>
                x !== root &&
                safe(x) &&
                db.sound
                  .get(x.z)
                  .filter((y) => !this.used.has(y.id) && y !== x && y !== root)
                  .length >= 2,
            ),
      );
      if (!roots.length) {
        this.end("complete");
        return;
      }
      this.tail = pick(roots);
      // Keep chronology for replay and red-line lookup. A system seal is never a player step.
      this.roots.add(this.tail.id);
      this.chain.push(this.tail);
      this.used.add(this.tail.id);
      this.wash = true;
      options = db.sound
        .get(this.tail.z)
        .filter((x) => x !== this.tail && safe(x));
    }
    const early = options.filter((x) => [0, 1, 6].includes(x.t));
    const choices = this.n < 3 && early.length ? early : options;
    const forced = [1, 2, 3][this.n];
    const main = (this.main =
      options.find((x) => x.id === forced && (this.demo || this.n === 0)) ||
      pick(
        choices.concat(
          r() < 0.35 ? choices.filter((x) => this.stars.includes(x.id)) : [],
        ),
      ));
    const pool = [...main.w],
      size = this.n < 5 ? 8 : 12;
    const add = (w) => {
      const more = extra(pool, w);
      if (pool.length + more.length <= size) pool.push(...more);
    };
    const crit = options.filter(
      (x) => x !== main && x.first === this.tail.last,
    );
    if (size === 12 && crit.length) {
      const cost = (x) => extra(pool, x.w).length;
      const min = Math.min(...crit.map(cost));
      add(pick(crit.filter((x) => cost(x) === min)).w);
    }
    if (this.n >= 8 && r() < 0.6) add(pick(this.chain).w);
    const decoys = db.sound
      .get(this.tail.z)
      .filter((x) => x.w[0] !== main.w[0]);
    if (decoys.length && pool.length < size) pool.push(pick(decoys).w[0]);
    while (pool.length < size)
      pool.push(pick("风月花水火金木石天大人一心山河龙飞雨云日明不生无万千百"));
    for (let i = size - 1; i > 0; i--) {
      let j = Math.floor(r() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    this.pool = pool;
    this.retry = null;
    this.hinted = this.noCrit = false;
    this.auto = null;
    this.picks = [];
    this.time = this.max = limit(this.n) + bonus;
  }
  hint() {
    if (
      !this.active ||
      this.auto ||
      (!this.practice && (!this.hints || this.hinted))
    )
      return false;
    const target = this.target;
    if (!target || target.length !== 4) return false;
    this.picks = [];
    this.retry = null;
    if (this.practice && !this.hinted) {
      this.hinted = true;
      return true;
    }
    this.hinted = true;
    if (!this.practice) this.hints--;
    this.noCrit = true;
    this.auto = { seq: target, next: 0, wait: 0 };
    return true;
  }
  pollAuto(dt) {
    if (!this.active || !this.auto) return null;
    this.auto.wait -= dt;
    if (this.auto.wait > 0) return null;
    const idx = this.auto.seq[this.auto.next++];
    if (this.auto.next >= 4) this.auto = null;
    else this.auto.wait = 55;
    return idx;
  }
  undo(i = this.picks.length - 1) {
    if (this.active && !this.auto && i >= 0) this.picks.splice(i, 1);
  }
  tap(i, fromAuto = false) {
    if (
      !this.active ||
      (this.auto && !fromAuto) ||
      !this.pool[i] ||
      this.picks.includes(i)
    )
      return;
    this.retry = null;
    this.picks.push(i);
    if (this.picks.length < 4) return;
    const w = this.picks.map((i) => this.pool[i]).join(""),
      x = this.db.word.get(w),
      prev = this.tail;
    const match = judge(prev, x, this.used);
    // match records phonetics. Only kind drives points, sound, vibration and visuals.
    const kind = this.hinted && rewards[match] ? "sound" : match;
    const fx = (this.fx = {
      kind,
      match,
      w,
      prev,
      x,
      age: 0,
      old: x ? this.chain.findIndex((entry) => entry.id === x.id) : -1,
    });
    if (!rewards[kind]) {
      if (this.practice) {
        this.phase = "retry";
        this.retry = kind;
        this.delay = 220;
        return fx;
      }
      this.freezeMiss(kind);
      this.phase = "breaking";
      this.delay = kind === "repeat" ? 650 : 205;
      return fx;
    }
    fx.clutch = !this.practice && this.time <= 1.5;
    const [points, bonus] = rewards[kind];
    if (this.practice) {
      if (this.hinted) this.assisted++;
    } else {
      this.score += points;
      this.combo++;
      if (this.combo % 10 === 0) this.hints++;
    }
    this.chain.push(x);
    this.tail = x;
    this.used.add(x.id);
    this.deal(this.practice ? 0 : bonus);
    return fx;
  }
  end(reason) {
    this.freezeMiss(reason);
    this.phase = "over";
    this.reason = reason;
    this.elapsed = 0;
    this.paused = false;
    this.auto = null;
  }
  tick(ms) {
    if (this.paused || !Number.isFinite(ms) || ms <= 0) return 0;
    // Discard one stall during the replay, then allow bounded progress even at <10 fps.
    if (this.phase === "breaking" && ms > 100 && !this.fx.skippedStall) {
      this.fx.skippedStall = true;
      return 0;
    }
    ms = Math.min(100, ms);
    if (this.fx) this.fx.age += ms;
    if (this.phase === "breaking") {
      this.delay -= ms;
      if (this.delay <= 0) this.end(this.fx.kind);
    } else if (this.phase === "retry") {
      this.delay -= ms;
      if (this.delay <= 0) {
        this.picks = [];
        this.phase = "play";
        this.fx = null;
      }
    } else if (this.phase === "play" && this.practice) {
      return ms;
    } else if (this.phase === "play") {
      if (!this.demo) this.playMs += ms;
      if (!this.auto) {
        const slow = this.fx?.clutch
          ? Math.min(ms, Math.max(0, 120 + ms - this.fx.age))
          : 0;
        this.time = Math.max(0, this.time - (ms - 0.65 * slow) / 1000);
        if (this.time <= 1e-8) {
          this.time = 0;
          this.end("timeout");
        }
      }
    } else this.elapsed += ms;
    return ms;
  }
  takeover() {
    if (this.phase !== "play")
      return new Round(this.pending || this.db, this.seed, this.stars);
    this.demo = false;
    this.picks = [];
    this.score = this.combo = this.playMs = 0;
    this.fx = null;
    this.auto = null;
    this.time = this.max = limit(this.n);
    this.hints = 2;
    this.retry = null;
    this.hinted = this.noCrit = false;
    return this;
  }
}
const encode = (bytes) => btoa(String.fromCharCode(...bytes));
const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const uint = (x, max = 4095) => Number.isInteger(x) && x >= 0 && x <= max;
const packIds = (ids) => encode(new Uint8Array(Uint16Array.from(ids).buffer));
function unpackIds(s) {
  if (typeof s !== "string" || s.length > 10924) throw Error("invalid ID list");
  const ids = Array.from(new Uint16Array(decode(s).buffer));
  if (ids.some((id) => !uint(id)) || new Set(ids).size !== ids.length)
    throw Error("invalid ledger");
  return ids;
}
function parseSlot(s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return;
  const ids = unpackIds(s.ids),
    roots = new Set(unpackIds(s.roots === undefined ? "" : s.roots));
  if (
    ids[0] !== 0 ||
    roots.has(0) ||
    !Array.from(roots).every((id) => ids.includes(id))
  )
    return;
  const n = ids.length - 1 - roots.size;
  const slot = {
    seed: 0,
    combo: 0,
    score: uint(s.combo) ? s.combo * 100 : 0,
    playMs: 0,
    hinted: false,
    tail: ids.at(-1),
    max: limit(n),
    ...s,
  };

  if (s.combo === undefined && uint(s.score, 819200) && s.score > 0)
    slot.combo = Math.min(n, Math.floor(s.score / 100));
  if (s.max === undefined && Number.isFinite(s.time) && s.time > limit(n))
    slot.max = limit(n) + (s.time <= limit(n) + 1.5 ? 1.5 : 2.5);
  const { combo, score, hinted, max, tail, pool, main, seed, playMs } = slot;
  if (slot.hints === undefined)
    slot.hints = 2 + Math.floor(combo / 10) - (hinted ? 1 : 0);
  if (slot.time === undefined) slot.time = max;
  if (
    (s.phase !== undefined && s.phase !== "play") ||
    !uint(seed, 4294967295) ||
    !uint(combo, n) ||
    !uint(score, combo * 200) ||
    score < combo * 100 ||
    score % 50 !== 0 ||
    !uint(playMs, 86400000) ||
    typeof hinted !== "boolean" ||
    (s.noCrit !== undefined && typeof s.noCrit !== "boolean") ||
    !uint(slot.hints, 2 + Math.floor(combo / 10)) ||
    !Number.isFinite(max) ||
    ![0, 1.5, 2.5].includes(max - limit(n)) ||
    !Number.isFinite(slot.time) ||
    slot.time <= 0 ||
    slot.time > max ||
    !uint(tail) ||
    !uint(main) ||
    !Array.isArray(pool) ||
    pool.length !== (n < 5 ? 8 : 12) ||
    pool.some((c) => typeof c !== "string" || !/^[一-鿿]$/u.test(c))
  )
    return;
  // Older versions stored a newly washed tail outside the ledger.
  if (tail !== ids.at(-1)) {
    if (n === 0 || s.roots !== undefined || ids.includes(tail)) return;
    ids.push(tail);
    roots.add(tail);
  }
  if (
    ids.includes(main) ||
    ids.some((id, i) => roots.has(id) && roots.has(ids[i - 1]))
  )
    return;
  return { slot, ids, roots };
}
export class Book {
  constructor(raw) {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {}
    this.best = uint(data?.best, 819200) ? data.best : 0;
    this.bits = new Uint8Array(512);
    try {
      if (
        typeof data.unlockedBits === "string" &&
        data.unlockedBits.length <= 684
      )
        this.bits.set(decode(data.unlockedBits).slice(0, 512));
    } catch {}
    this.stars = Array.isArray(data?.starredIds)
      ? [...new Set(data.starredIds.filter((id) => uint(id)))].slice(-200)
      : [];
    this.board = Array.isArray(data?.board)
      ? data.board
          .map((row) => {
            if (
              !Array.isArray(row) ||
              row.length < 2 ||
              !uint(row[0], 4096) ||
              row[0] < 1 ||
              !uint(row[1], MAX_ELAPSED_DS)
            )
              return null;
            const at = Number.isSafeInteger(row[2]) && row[2] >= 0 ? row[2] : 0;
            return {
              completed: row[0],
              elapsedDs: row[1],
              at,
              score: encodeRank(row[0], row[1] * 100),
            };
          })
          .filter(Boolean)
          .sort(compareRank)
          .slice(0, 20)
      : [];
    this.slot = data?.resumeSlot;
    this.audioPrefs = {
      sfx: data?.audioPrefs?.sfx !== false,
      ambience: data?.audioPrefs?.ambience !== false,
    };
  }
  recordBoard(completed, playMs, at = Date.now()) {
    if (!Number.isInteger(completed) || completed < 1) return null;
    const elapsedDs = Math.min(
      MAX_ELAPSED_DS,
      Math.max(0, Math.round((Number.isFinite(playMs) ? playMs : 0) / 100)),
    );
    const entry = {
      completed,
      elapsedDs,
      at: Number.isSafeInteger(at) && at >= 0 ? at : 0,
      score: encodeRank(completed, elapsedDs * 100),
    };
    this.board.push(entry);
    this.board.sort(compareRank);
    if (this.board.length > 20) this.board.length = 20;
    return entry;
  }
  has(i) {
    return !!(this.bits[i >> 3] & (1 << (i & 7)));
  }
  unlock(i) {
    this.bits[i >> 3] |= 1 << (i & 7);
  }
  star(i) {
    if (!uint(i) || !this.has(i)) return;
    const a = this.stars,
      j = a.indexOf(i);
    if (j >= 0) a.splice(j, 1);
    else {
      a.push(i);
      if (a.length > 200) a.shift();
    }
  }
  save(g, preserve = false) {
    if (g.demo || g.practice) return;
    if (!preserve) this.best = Math.max(this.best, g.score);
    if (!preserve)
      this.slot =
        g.phase === "play"
          ? {
              ids: packIds(g.chain.map((x) => x.id)),
              roots: packIds(g.roots),
              seed: g.seed,
              score: g.score,
              combo: g.combo,
              playMs: Math.round(g.playMs),
              hints: g.hints,
              time: g.time,
              max: g.max,
              tail: g.tail.id,
              pool: g.pool.slice(),
              main: g.main.id,
              hinted: g.hinted,
              noCrit: g.noCrit,
            }
          : null;
    return JSON.stringify({
      v: 1,
      audioPrefs: this.audioPrefs,
      best: this.best,
      unlockedBits: encode(this.bits),
      starredIds: this.stars,
      board: this.board.map((x) => [x.completed, x.elapsedDs, x.at]),
      resumeSlot: this.slot,
    });
  }
  savePrefs(raw) {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {}
    if (!data || typeof data !== "object" || Array.isArray(data)) data = {};
    return JSON.stringify({ v: 1, ...data, audioPrefs: this.audioPrefs });
  }
  restore(db) {
    this.needsFull = false;
    if (this.slot == null) return;
    try {
      const parsed = parseSlot(this.slot);
      if (parsed) {
        const { slot: s, ids, roots } = parsed;
        const chain = ids.map((id) => db.id.get(id)),
          tail = db.id.get(s.tail),
          main = db.id.get(s.main);
        if (db.rows.length < 2500 && (!main || chain.some((x) => !x))) {
          this.needsFull = true;
          return;
        }
        if (
          main &&
          tail &&
          chain.every(Boolean) &&
          main.a === tail.z &&
          indices(s.pool, main.w)
        ) {
          const g = new Round(db, s.seed, this.stars);
          for (const k of [
            "hints",
            "score",
            "combo",
            "playMs",
            "time",
            "max",
            "hinted",
          ])
            g[k] = s[k];
          return Object.assign(g, {
            chain,
            roots,
            used: new Set(ids),
            tail,
            main,
            pool: s.pool.slice(),
            noCrit: s.hinted,
            auto: null,
          });
        }
      }
    } catch {
      /* Bad base64 or invalid Uint16 layout only invalidates this slot. */
    }
    this.slot = null;
  }
}
