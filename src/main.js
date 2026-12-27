import {
  Round,
  index,
  Book,
  rewards,
  encodeRank,
  decodeRank,
} from "./engine.js";
import { Audio } from "./audio.js";
import { Scene } from "./scene.js";
const $ = (s) => document.querySelector(s),
  host = parent !== window,
  i18n = window.xdI18n;
const tr = (key, args) => i18n.t("ui." + key, args);
const send = (type, fields = {}) => {
  if (host) parent.postMessage({ __g: 1, type, ...fields }, "*");
};
let store = {};
try {
  if (host) store = JSON.parse(window.name).feedStore || {};
  else store.slot = localStorage.getItem("idiom-chain");
} catch {}
const book = new Book(store.slot),
  audio = new Audio(),
  scene = new Scene();
let game,
  db,
  ai = host,
  running = !host,
  muted = host,
  safe = {},
  visit,
  resume = !host,
  ready = false,
  last = 0,
  beat = 0,
  focus = -1;
let ghost = -1,
  wait = 450,
  popup = "",
  category = -1,
  fresh = false,
  expanding = 0,
  loadingResume = null,
  packState = "idle",
  packTimer = 0,
  preserveSlot = false,
  platform = null,
  platformRun = null,
  boardScope = "auto",
  remoteBoard = null,
  remoteRank = null,
  boardReq = 0,
  lastRunEntry = null;
const live = () => running && !document.hidden;
const sync = (unlock = false) =>
  audio.sync(
    live() && !muted && !popup,
    ai,
    (game?.active || game?.phase === "retry") && !loadingResume,
    !!game?.practice,
    book.audioPrefs,
    unlock,
  );
let parked = null,
  missExpanded = false;
const practiceCount = () => tr("practiced", { n: game.n });
const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const formatSec = (ds) => (ds / 10).toFixed(1) + tr("timer");
function ensurePlatform() {
  if (!ready || game.practice || !host || !window.xdPlay) return null;
  if (!platform) {
    try {
      platform = window.xdPlay.connect({ api: 2 });
    } catch {
      return null;
    }
  }
  return platform;
}
function cancelPlatformRun() {
  if (!platformRun) return;
  const run = platformRun;
  platformRun = null;
  run.cancel();
}
function beginPlatformRun() {
  cancelPlatformRun();
  if (ai || game.practice || !ready) return;
  const p = ensurePlatform();
  if (p) platformRun = p.session.begin({ board: "classic" });
}
function loadRemoteBoard() {
  const p = ensurePlatform();
  if (!p) return;
  const req = ++boardReq;
  p.ready.then(async () => {
    if (req !== boardReq || popup !== "board") return;
    if (!p.capabilities.globalBoard) {
      remoteBoard = { status: "unavailable", players: [] };
      if (popup === "board") panel("board", false);
      return;
    }
    const [gb, rk] = await Promise.all([
      p.view.globalBoard({ board: "classic", period: "all", limit: 20 }),
      p.capabilities.rank
        ? p.view.rank({ board: "classic", period: "all", scope: "global" })
        : Promise.resolve(null),
    ]);
    if (req !== boardReq) return;
    remoteBoard = gb;
    remoteRank = rk;
    if (gb?.status === "ok" && gb.players.length && boardScope === "auto")
      boardScope = "platform";
    if (popup === "board") panel("board", false);
  });
}
function persist() {
  if (!game || game.practice || ai || loadingResume) return;
  store.slot = book.save(game, preserveSlot);
  if (book.slot)
    store["xd.resume.v1"] = JSON.stringify({ key: "slot", kind: "round" });
  else delete store["xd.resume.v1"];
  writeStore();
}
function writeStore() {
  if (host) send("store", { data: store });
  else
    try {
      localStorage.setItem("idiom-chain", store.slot);
    } catch {}
}
function state() {
  return {
    score: game.practice ? 0 : game.score,
    personalScore: ai || game.practice ? 0 : game.score,
    best: book.best,
    round: game.n + 1,
    over: game.phase === "over",
    label: game.practice
      ? practiceCount()
      : tr("status", { n: game.combo, s: game.score }),
    audio: audio.ctx?.state || "none",
  };
}
function push() {
  send("state", state());
  beat = performance.now();
}
function layout() {
  for (const k of ["top", "bottom", "right", "left"])
    document.documentElement.style.setProperty(
      "--" + k[0],
      (safe[k] || 0) + "px",
    );
  const page = $("#page"),
    tray = $("#tray"),
    pool = $("#pool");
  if (expanding > 0 && performance.now() > expanding) {
    expanding = 0;
    pool.classList.remove("expanding");
  }
  page.classList.toggle("human", !ai);
  page.classList.toggle("practice", game.practice);
  page.classList.toggle("narrow", tray.clientWidth < 298);
  page.classList.toggle("compact", $("#hud").clientWidth < 278);
  page.classList.toggle(
    "shallow",
    page.clientHeight < 460 && innerHeight > innerWidth,
  );
  page.classList.toggle(
    "tight",
    page.clientHeight < 500 || tray.clientWidth < 270,
  );
  if (game.practice) {
    label(
      $("#clock"),
      page.classList.contains("compact") ? "∞" : tr("untimed"),
    );
    $("#clock").style.transform = "";
    $("#track i").removeAttribute("style");
  }
  scene.resize();
}
function label(el, s) {
  if (el.textContent !== s) el.textContent = s;
}
function node(tag, ...children) {
  const el = document.createElement(tag);
  el.append(...children);
  return el;
}
function controls() {
  if (!game) return;
  document.title = tr("title");
  label($("#brand"), tr("title"));
  const practice = game.practice,
    modeBtn = $("#mode-btn");
  modeBtn.hidden = ai;
  modeBtn.disabled = !!game.auto || !game.active;
  modeBtn.ariaLabel = tr(practice ? "practice" : "classic");
  label(modeBtn, tr(practice ? "shortPractice" : "shortClassic") + " ▾");
  if (practice) label($("#score"), practiceCount());
  else
    $("#score").replaceChildren(
      node("small", tr("score") + " "),
      String(game.score),
    );
  label($("#combo"), game.combo + " " + tr("combo"));
  const undo = tr("undo");
  $("#undo").ariaLabel = undo;
  label($("#undo"), undo.length > 6 ? "↶" : undo);
  $("#undo").disabled = !!game.auto || !game.active;
  const hintKey = practice ? (game.hinted ? "solve" : "reveal") : "hintTip";
  $("#hint").replaceChildren(
    tr(practice && game.hinted ? "solveShort" : "hint"),
    node("small", practice ? "∞" : String(game.hints)),
  );
  $("#hint").disabled =
    (!practice && (!game.hints || game.hinted)) || !!game.auto || !game.active;
  $("#hint").classList.toggle("solve", practice && game.hinted);
  $("#hint").ariaLabel = tr(hintKey);
  $("#hint").title = tr(hintKey);
  const note = loadingResume
    ? "loading"
    : game.auto
      ? "autoing"
      : game.hinted
        ? "noCrit"
        : preserveSlot && !ai
          ? "kept"
          : "help";
  $("#cue").dir = i18n.dir;
  $("#slots").classList.toggle("retry", game.phase === "retry");
  if (game.retry)
    $("#cue").replaceChildren(tr(game.retry) + " · " + tr("tryAgain"));
  else if (practice && game.hinted && !game.auto)
    $("#cue").replaceChildren(node("b", game.main.w), game.main.p);
  else
    $("#cue").replaceChildren(
      node("b", tr("same", { p: game.tail.last })),
      tr(note),
    );
  const x = game.tail;
  label($("#word"), "【" + x.w + "】");
  label($("#pinyin"), x.p);
  label($("#meaning"), x.b);
  label($("#fresh"), fresh ? tr("new") : "");
  $("#strip").ariaLabel = tr("detail");
  const pool = $("#pool"),
    slots = $("#slots");
  if (!slots.childElementCount)
    for (let i = 0; i < 4; i++) {
      const el = document.createElement("button");
      el.dataset.do = "slot";
      el.dataset.i = i;
      slots.append(el);
    }
  if (pool.childElementCount !== game.pool.length) {
    const grow = pool.childElementCount === 8 && game.pool.length === 12;
    pool.classList.toggle("expanding", grow);
    pool.replaceChildren(
      ...game.pool.map((_, i) => {
        const el = document.createElement("button");
        el.dataset.do = "tap";
        el.dataset.i = i;
        return el;
      }),
    );
    expanding = grow ? performance.now() + 240 : 0;
  }
  const hinted = game.hinted ? game.target || [] : [];
  [...slots.children].forEach((el, i) => {
    label(el, game.phase === "breaking" ? "" : game.pool[game.picks[i]] || "");
    el.ariaLabel = tr("slot") + " " + (i + 1) + " " + el.textContent;
  });
  [...pool.children].forEach((el, i) => {
    el.ariaLabel = game.pool[i];
    el.classList.toggle("picked", game.picks.includes(i));
    el.classList.toggle(
      "target",
      hinted.includes(i) && !game.picks.includes(i),
    );
    el.classList.toggle("focus", focus === i);
  });
  pool.style.height =
    "calc(" +
    game.pool.length / 4 +
    " * var(--size) + " +
    ((game.pool.length / 4) * 9 - 2) +
    "px)";
  $("#tray").style.visibility = game.phase === "over" ? "hidden" : "";
  scene.layout();
}
const clockLabel = $("#clock"),
  trackInk = $("#track i");
function clock() {
  if (game.practice) return;
  const t = game.time;
  label(clockLabel, t.toFixed(1) + tr("timer"));
  clockLabel.style.transform =
    t <= 3 ? "translateX(" + 2 * Math.sin(t * 45) + "px)" : "";
  trackInk.style.transform = "scaleX(" + t / game.max + ")";
  trackInk.style.background = t <= 3 ? "#c13423" : "";
}
function panel(which, refreshBoard = true) {
  const prevPopup = popup,
    activeBtn =
      prevPopup === which
        ? document.activeElement?.closest("#panel [data-do]")
        : null,
    focusDo = activeBtn?.dataset.do,
    focusI = activeBtn?.dataset.i;
  popup = which;
  game.paused = !!which && game.phase === "play";
  $("#page").inert = !!which;
  sync();
  const veil = $("#veil"),
    el = $("#panel");
  veil.hidden = !which;
  veil.className = which;
  const filterOffset =
    which === "book" && el.querySelector(".filters")?.scrollLeft;
  el.replaceChildren();
  if (!which) {
    return;
  }
  if (which !== prevPopup) el.scrollTop = 0;
  const restoreFocus = () => {
    if (!focusDo) return;
    const sel =
      focusI !== undefined
        ? `#panel [data-do="${focusDo}"][data-i="${focusI}"]`
        : `#panel [data-do="${focusDo}"]`;
    const target =
      $(sel) || $("#panel .board-tabs .active") || $("#panel nav button");
    target?.focus({ preventScroll: true });
  };
  function button(k, title = tr(k), id) {
    const b = node("button", title);
    b.dataset.do = k;
    if (id !== undefined) b.dataset.i = id;
    return b;
  }
  const list = node("section");
  list.className = "list";
  function starButton(id) {
    const marked = book.stars.includes(id),
      star = button("star", marked ? "★" : "☆", id);
    star.ariaLabel = tr(marked ? "unstar" : "star");
    return star;
  }
  if (which === "desk") {
    const modes = node("div"),
      switches = node("div");
    modes.className = "modes";
    switches.className = "switches";
    for (const k of ["classic", "practice"]) {
      const card = button(k);
      card.setAttribute(
        "aria-pressed",
        String(game.practice === (k === "practice")),
      );
      card.append(
        node(
          "small",
          tr(
            k === "practice"
              ? "untimed"
              : book.slot || parked
                ? "saved"
                : "timed",
          ),
        ),
      );
      modes.append(card);
    }
    for (const k of ["ambience", "sfx"]) {
      const toggle = button(k);
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-checked", String(book.audioPrefs[k]));
      toggle.disabled = muted;
      switches.append(toggle);
    }
    el.append(modes, switches);
    if (muted) el.append(node("p", tr("muted")));
    el.append(
      game.practice
        ? node(
            "nav",
            button("summary", tr("practiceScroll")),
            button("restart", tr("againPractice")),
            button("resume", tr("continuePractice")),
          )
        : node("nav", button("resume", tr("continueGame"))),
    );
    restoreFocus();
    return;
  }
  if (which === "detail") {
    const x = game.tail;
    list.append(node("p", x.d), node("p", tr("source") + " · " + x.s));
    el.append(
      node("h2", x.w),
      node("p", x.p + " · " + tr("pause")),
      list,
      node("nav", button("resume")),
    );
    return;
  }
  if (which === "board") {
    const hasRemote =
      remoteBoard?.status === "ok" && remoteBoard.players.length > 0;
    const showRemote =
      hasRemote && (boardScope === "platform" || boardScope === "auto");
    el.append(node("h2", tr("board")));
    const runDs = Math.round(game.playMs / 100);
    const summaryText =
      game.phase === "over" && game.combo >= 1
        ? tr("thisRun", { n: game.combo, t: formatSec(runDs) })
        : book.board.length
          ? tr("bestRun", {
              n: book.board[0].completed,
              t: formatSec(book.board[0].elapsedDs),
            })
          : tr("boardRule");
    el.append(node("p", summaryText));
    if (hasRemote) {
      const tabs = node("div");
      tabs.className = "board-tabs";
      const gBtn = button("boardTab", tr("boardGlobal"), 0);
      const lBtn = button("boardTab", tr("boardLocal"), 1);
      gBtn.classList.toggle("active", showRemote);
      lBtn.classList.toggle("active", !showRemote);
      tabs.append(gBtn, lBtn);
      el.append(tabs);
    }
    const addRow = (rankText, nameText, metaText, isMe) => {
      const row = node("div");
      row.className = isMe ? "board-row me" : "board-row";
      const r = node("span", rankText);
      r.className = "board-rank";
      const n = node("span", nameText);
      n.className = "board-name";
      const m = node("span", metaText);
      m.className = "board-meta";
      row.append(r, n, m);
      list.append(row);
    };
    if (showRemote) {
      for (const p of remoteBoard.players) {
        const dec = decodeRank(p.score);
        if (!dec) continue;
        addRow(
          "#" + (p.rank || "-"),
          p.name || (p.isMe ? tr("me") : tr("player")),
          tr("rankEntry", { n: dec.completed, t: formatSec(dec.elapsedDs) }),
          p.isMe,
        );
      }
      if (remoteRank?.status === "ranked" && remoteRank.rank) {
        const note = node("p", tr("myRank", { r: remoteRank.rank }));
        note.className = "board-note";
        el.append(note);
      }
    } else {
      if (!book.board.length) {
        const empty = node("p", tr("boardEmpty"));
        empty.className = "board-note";
        list.append(empty);
      } else {
        book.board.forEach((entry, idx) => {
          const isLast = lastRunEntry && entry === lastRunEntry;
          addRow(
            "#" + (idx + 1),
            isLast ? tr("currentRun") : tr("localRecord", { n: idx + 1 }),
            tr("rankEntry", {
              n: entry.completed,
              t: formatSec(entry.elapsedDs),
            }),
            isLast,
          );
        });
      }
      const note = node("p", tr("boardLocalNote"));
      note.className = "board-note";
      el.append(note);
    }
    el.append(list, node("nav", button("back"), button("restart")));
    restoreFocus();
    if (refreshBoard && host) loadRemoteBoard();
    return;
  }
  const atlas = which === "book",
    dict = game.pending || game.db;
  const rows = atlas
    ? dict.rows.filter(
        (x) =>
          book.has(x.id) &&
          (category === -1 ||
            (category === -2 && book.stars.includes(x.id)) ||
            x.t === category),
      )
    : game.chain.slice().reverse();
  const heading = node(
    "h2",
    tr(atlas ? "book" : game.practice ? "practiceScroll" : "scroll"),
  );
  if (atlas || game.practice) el.append(heading);
  else {
    const train = button("practice", tr("tryPractice"));
    const title = node("div", heading, train);
    title.className = "report-title";
    el.append(title);
  }
  if (atlas) {
    const filters = node("div");
    filters.className = "filters";
    for (let i = -2; i <= 12; i++) {
      const group = dict.rows.filter((x) =>
        i === -2 ? book.stars.includes(x.id) : i === -1 || x.t === i,
      );
      const title = tr(i === -2 ? "marked" : i === -1 ? "all" : "groups." + i);
      const b = button(
        "filter",
        title +
          " " +
          group.filter((x) => book.has(x.id)).length +
          "/" +
          group.length,
        i,
      );
      b.classList.toggle("active", category === i);
      filters.append(b);
    }
    el.append(filters);
  } else if (game.practice) {
    el.append(
      node(
        "p",
        (game.reason === "complete" ? tr("complete") + " · " : "") +
          tr("practiceStats", { n: game.n - game.assisted, a: game.assisted }),
      ),
    );
  } else {
    const parts = [
      tr(game.reason),
      tr("status", { n: game.combo, s: game.score }),
      tr("elapsed", { t: formatSec(Math.round(game.playMs / 100)) }),
      tr("best") + " " + book.best,
    ];
    el.append(node("p", parts.join(" · ")));
    const miss = game.miss;
    if (miss?.answer && game.reason !== "complete") {
      const { prev, answer: x, match } = miss;
      const card = node("section"),
        body = button("expand", ""),
        seal = node("strong", x.w[0]),
        pair = node(
          "span",
          prev.w[3] + " (" + prev.last + ") → ",
          seal,
          " (" + x.first + ")",
        ),
        row = node(
          "span",
          node("b", tr("example")),
          pair,
          node("small", tr("match" + match)),
        ),
        word = node(
          "span",
          node("b", x.w[0]),
          x.w.slice(1),
          " ",
          node("em", x.p),
        ),
        brief = node("span", node("span", x.b), node("i", "▾")),
        detail = node("span", x.d + " · " + tr("source") + " · " + x.s);
      card.className = "miss-card";
      row.className = "echo";
      pair.dir = word.dir = detail.dir = "ltr";
      seal.className = match;
      word.className = "answer";
      brief.className = "brief";
      detail.className = "full";
      body.setAttribute("aria-expanded", String(missExpanded));
      body.append(row, word, brief, detail);
      card.append(body);
      if (book.has(x.id)) card.append(starButton(x.id));
      el.append(card);
    }
  }
  if (!rows.length) list.textContent = tr("empty");
  for (const x of rows) {
    const name =
      (!atlas && game.roots.has(x.id) ? tr("wash") + " · " : "") + x.w;
    list.append(
      node(
        "div",
        node(
          "span",
          node("b", name),
          " ",
          node("em", x.p),
          node("small", x.d + " · " + x.s),
        ),
        ...(!game.practice && book.has(x.id) ? [starButton(x.id)] : []),
      ),
    );
  }
  el.append(
    list,
    game.practice
      ? node(
          "nav",
          button("classic"),
          button("restart", tr("againPractice")),
          ...(game.phase === "play"
            ? [button("resume", tr("continuePractice"))]
            : []),
        )
      : atlas
        ? node("nav", button("back"), button("restart"))
        : node("nav", button("book"), button("board"), button("restart")),
  );
  if (atlas) {
    // Center from the current position, including negative RTL offsets.
    const filtersEl = el.querySelector(".filters");
    if (filterOffset && filtersEl) {
      filtersEl.style.scrollBehavior = "auto";
      filtersEl.scrollLeft = filterOffset;
      filtersEl.style.scrollBehavior = "";
    }
    el.querySelector(".active")?.scrollIntoView({
      block: "nearest",
      inline: "center",
    });
  }
  restoreFocus();
}
function start(recover = false, practice = false) {
  last = performance.now();
  missExpanded = false;
  const restored = recover && (parked || book.restore(db));
  if (recover) parked = null;
  game = restored || new Round(db, seed(), book.stars, ai, practice);
  // The wait belongs to this exact round. A failed transfer has no future callback.
  const missing = recover && book.needsFull;
  loadingResume =
    missing && (packState === "loading" || packState === "idle") ? game : null;
  if (recover) preserveSlot = !!missing;
  else if (!ai && !practice && packState !== "failed") preserveSlot = false;
  if (loadingResume && ready && packState === "idle") fetchPack();
  lastRunEntry = null;
  ghost = focus = -1;
  wait = 55;
  fresh = false;
  panel("");
  controls();
  layout();
  clock();
  if (!ai && !practice && !loadingResume) {
    book.unlock(game.tail.id);
    beginPlatformRun();
  } else cancelPlatformRun();
}
function changeMode(practice) {
  if (game.practice === practice) {
    panel("");
    controls();
    last = performance.now();
    return;
  }
  if (practice) {
    if (!loadingResume && game.phase === "play") {
      persist();
      // If a full-only slot is protected, keep its playable fallback in memory.
      if (preserveSlot) parked = game;
    }
    cancelPlatformRun();
    start(false, true);
  } else start(true);
  push();
}
function mode(next, restore = false) {
  if (!ready && !next) resume = restore;
  if (ai === next) return;
  if (!ai) persist();
  ai = next;
  sync(!ai && audio.activated);
  if (!ready) return;
  if (ai) {
    parked = null;
    start();
  } else if (restore) start(true);
  else {
    game = game.takeover();
    if (packState !== "failed") preserveSlot = false;
    lastRunEntry = null;
    last = performance.now();
    ghost = focus = -1;
    fresh = false;
    wait = 0;
    panel("");
    controls();
    layout();
    book.unlock(game.tail.id);
    beginPlatformRun();
    clock();
    // Draw the human frame immediately before persisting so first touch paints first.
    scene.draw(game, 0, tr, ghost);
    schedule();
    persist();
  }
  push();
}
function advance(now) {
  const delta = now - last;
  last = Math.max(last, now);
  return loadingResume || !live() ? 0 : game.tick(delta);
}
function tap(i, fromAuto = false) {
  if (!ai && !fromAuto && game.auto) return;
  // Charge real elapsed time before the fourth character. The break animation
  // must receive its full duration even if input arrived between two frames.
  if (!ai && !fromAuto && game.active) {
    advance(performance.now());
    if (!game.active) return;
  }
  const before = game.picks.length,
    fx = game.tap(i, fromAuto);
  if (!fx && before === game.picks.length) return;
  if (fx && rewards[fx.kind]) {
    fresh = !ai && !game.practice && !book.has(fx.x.id);
    focus = -1;
  }
  controls();
  if (!ai) scene.draw(game, 0, tr, ghost);
  audio.hit(before, fx?.kind);
  if (fx && !game.active) sync();
  if (fx && rewards[fx.kind]) {
    if (!ai && !game.practice) {
      book.unlock(fx.x.id);
      if (fx.kind !== "sound") {
        const gold = fx.kind === "gold";
        if (host)
          send("haptic", {
            kind: "impact",
            style: gold ? "medium" : "light",
            duration: gold ? 25 : 15,
          });
        else navigator.vibrate?.(gold ? 25 : 15);
      }
    }
    persist();
  }
  if (!ai && !game.practice && visit)
    send("activity", {
      visit,
      changed: true,
      input_action: "hit",
      level: game.n + 1,
    });
  if (fx) push();
}
function act(el) {
  if (!el || el.disabled || !ready || !live() || ai) return;
  const action = el.dataset.do,
    i = +el.dataset.i;
  sync(true);
  if (popup) {
    if (!el.closest("#panel")) return;
    switch (action) {
      case "practice":
      case "classic":
        changeMode(action === "practice");
        break;
      case "summary":
        panel("report");
        break;
      case "ambience":
      case "sfx":
        if (muted) return;
        book.audioPrefs[action] = !book.audioPrefs[action];
        store.slot = book.savePrefs(store.slot);
        writeStore();
        el.setAttribute("aria-checked", String(book.audioPrefs[action]));
        sync();
        break;
      case "expand":
        missExpanded = !missExpanded;
        el.setAttribute("aria-expanded", String(missExpanded));
        break;
      case "resume":
        panel("");
        controls();
        last = performance.now();
        break;
      case "book":
        category = -1;
        panel("book");
        break;
      case "board":
        boardScope = "auto";
        panel("board", true);
        break;
      case "boardTab":
        boardScope = i === 1 ? "local" : "platform";
        panel("board", false);
        break;
      case "filter":
        category = i;
        panel("book");
        break;
      case "back":
        panel("report");
        break;
      case "star": {
        if (game.practice || !book.has(i)) return;
        book.star(i);
        persist();
        const active = book.stars.includes(i);
        el.textContent = active ? "★" : "☆";
        el.ariaLabel = tr(active ? "unstar" : "star");
        if (popup === "book") {
          const offset = $(".list").scrollTop;
          panel("book");
          $(".list").scrollTop = offset;
        }
        break;
      }
      case "restart":
        start(false, game.practice);
        persist();
        push();
        break;
    }
    return;
  }
  if (!game.active) return;
  if (action === "desk" && !game.auto) {
    if (!loadingResume) advance(performance.now());
    if (game.active) {
      clock();
      panel("desk");
    }
    return;
  }
  if (loadingResume) return;
  if (action === "hint" || action === "detail") {
    advance(performance.now());
    if (!game.active) return;
  }
  if (action === "detail") {
    panel("detail");
    return;
  }
  if (game.auto) return;
  if (action === "tap") return tap(i);
  if (action === "slot") game.undo(i);
  if (action === "undo") game.undo();
  if (action === "hint") {
    if (game.hint()) {
      const first = game.pollAuto(0);
      if (first !== null) tap(first, true);
      else controls();
      persist();
      return;
    }
  }
  controls();
}
function unlockAudio(event) {
  if (!event.isTrusted) return;
  audio.gestureSeen = true;
  if (ai || !live() || muted) return;
  if (!audio.unlocked || audio.ctx?.state !== "running") sync(true);
}
// Touch activation can arrive on pointerup instead of pointerdown.
for (const event of ["pointerdown", "pointerup", "keydown"])
  window.addEventListener(event, unlockAudio, true);
addEventListener("click", (e) => act(e.target.closest("[data-do]")));
for (const event of ["contextmenu", "dragstart", "selectstart"])
  addEventListener(event, (e) => e.preventDefault());
function handleKey(e) {
  if (!ready || !live() || ai || e.metaKey || e.ctrlKey || e.altKey) return;
  const key = { Space: " ", KeyZ: "z" }[e.code] || e.key || e.code;
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[
    key
  ];
  if (!delta && ![" ", "Enter", "Backspace", "z", "Z"].includes(key)) return;
  e.preventDefault?.();
  if (e.repeat && !delta) return;
  if (popup) {
    if (
      (key === "Enter" || key === " ") &&
      document.activeElement?.closest("#panel [data-do]")
    ) {
      act(document.activeElement);
      return;
    }
    if (key === "Enter") {
      act($('#panel [data-do="resume"]') || $('#panel [data-do="restart"]'));
      return;
    }
    if (["Backspace", "z", "Z"].includes(key)) {
      act($('#panel [data-do="back"]') || $('#panel [data-do="resume"]'));
      return;
    }
    const navs = [...document.querySelectorAll("#panel button:not(:disabled)")];
    if (delta && navs.length) {
      const cur = navs.indexOf(document.activeElement);
      const next =
        (cur < 0 ? 0 : cur + Math.sign(delta) + navs.length) % navs.length;
      navs[next].focus();
    }
    return;
  }
  const focused = document.activeElement?.closest("#page button:focus-visible");
  if (key === "Enter" || (key === " " && focused && focus < 0)) {
    act(focused || $("#mode-btn"));
    return;
  }
  if (!game.active || game.auto || loadingResume) return;
  if (delta) {
    focused?.blur();
    const cols = getComputedStyle($("#pool")).gridTemplateColumns.split(
      " ",
    ).length;
    const move = Math.abs(delta) === 4 ? Math.sign(delta) * cols : delta;
    focus =
      ((focus < 0 ? 0 : focus) + move + game.pool.length) % game.pool.length;
  } else if (key === " ") {
    sync(true);
    tap(Math.max(0, focus));
  } else if (["Backspace", "z", "Z"].includes(key)) game.undo();
  controls();
}
addEventListener("keydown", handleKey);
function demo(dt) {
  if (game.phase !== "play") return;
  wait -= dt;
  if (wait > 0) return;
  if (ghost < 0) {
    ghost = game.n >= 5 ? game.picks.length : game.target[game.picks.length];
    wait = 155;
  } else {
    tap(ghost);
    ghost = -1;
    wait = game.picks.length ? 235 : 850;
  }
}
function update(now) {
  if (!live() || !ready) return;
  const retrying = game.phase === "retry";
  const dt = advance(now);
  if (retrying && game.active) {
    controls();
    sync();
  }
  if (ai) demo(dt);
  else if (game.auto && game.active) {
    const next = game.pollAuto(dt);
    if (next !== null) tap(next, true);
  }
  if (game.phase === "over" && !popup) {
    if (ai) {
      start();
    } else if (!game.handled) {
      game.handled = true;
      sync();
      if (!game.practice) {
        fresh = false;
        if (game.reason === "timeout") audio.hit(0, "timeout");
        if (game.combo >= 1) {
          lastRunEntry = book.recordBoard(game.combo, game.playMs);
          const rankScore = encodeRank(game.combo, game.playMs);
          if (platformRun) {
            const run = platformRun;
            platformRun = null;
            run.end({ score: rankScore });
          }
        } else {
          lastRunEntry = null;
          cancelPlatformRun();
        }
        persist();
        controls();
        push();
        send("round", { score: game.score, visit, result: "lose" });
      } else {
        controls();
        push();
      }
    }
    if (!ai && game.elapsed >= 600) panel("report");
  }
  if (expanding > 0) {
    scene.layout();
    if (now > expanding) {
      expanding = 0;
      $("#pool").classList.remove("expanding");
    }
  }
  clock();
  scene.draw(game, dt, tr, ghost);
  if (now - beat > 780) push();
}
let raf,
  hasRun = false;
function loop(now) {
  raf = 0;
  update(now);
  schedule();
}
function schedule() {
  if (live() && ready && !raf) raf = requestAnimationFrame(loop);
}
function visibility() {
  if (!live()) {
    persist();
    cancelAnimationFrame(raf);
    raf = 0;
  }
  last = performance.now();
  if (live() && ready && hasRun) scene.draw(game, 0, tr, ghost);
  if (live() && ready) hasRun = true;
  schedule();
  sync();
}
function syncGeometry() {
  if (!ready || !game) return;
  scene.layout();
  if (!raf) scene.draw(game, 0, tr, ghost);
}
if (typeof ResizeObserver === "function") {
  const observer = new ResizeObserver(syncGeometry);
  for (const el of [$("#pool"), $("#scene"), $("#slots"), $("#tray")])
    if (el) observer.observe(el);
}
$("#pool").addEventListener("transitionend", (e) => {
  if (e.propertyName !== "height") return;
  expanding = 0;
  $("#pool").classList.remove("expanding");
  syncGeometry();
});
addEventListener("resize", () => {
  expanding = 0;
  $("#pool").classList.remove("expanding");
  if (ready) {
    layout();
    if (!raf) scene.draw(game, 0, tr, ghost);
  }
});
document.addEventListener("visibilitychange", visibility);
addEventListener("pagehide", persist);
addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== parent || !m?.__h) return;
  switch (m.type) {
    case "init":
      safe = m.safe || safe;
      muted = !!m.muted;
      resume = !!m.resume;
      mode(m.mode !== "human", resume);
      sync();
      if (popup === "desk") panel("desk");
      if (ready) {
        layout();
        scene.draw(game, 0, tr, ghost);
        send("ready", state());
      }
      break;
    case "run":
      running = !!m.on;
      visit = m.visit || visit;
      visibility();
      break;
    case "mode":
      mode(m.mode === "ai", !!m.resume);
      break;
    case "safe":
      safe = m.safe || {};
      expanding = 0;
      $("#pool").classList.remove("expanding");
      if (ready) {
        layout();
        if (!raf) scene.draw(game, 0, tr, ghost);
      }
      break;
    case "mute":
      muted = !!m.muted;
      sync();
      if (popup === "desk") panel("desk");
      break;
    case "unlock":
      sync(true);
      break;
    case "restart":
      if (ready && ai) start();
      break;
    case "input":
      if (m.ev?.type === "keydown") handleKey(m.ev);
      if (m.ev?.type === "tap")
        act(
          document
            .elementFromPoint(m.ev.x * innerWidth, m.ev.y * innerHeight)
            ?.closest("[data-do]"),
        );
      break;
  }
});
async function fetchPack() {
  if (packState !== "idle") return;
  clearTimeout(packTimer);
  packTimer = 0;
  packState = "loading";
  const owner = game,
    controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Error("pack timeout"));
    }, 8000);
  });
  const download = async () => {
    const r = await fetch("packs/dict-full.json", {
      signal: controller.signal,
    });
    if (!r.ok) throw Error("pack");
    return r.json();
  };
  try {
    await owner.preload(() => Promise.race([download(), deadline]));
  } finally {
    clearTimeout(timer);
  }
  packState = owner.pending ? "ok" : "failed";
  if (owner.pending) {
    db = owner.pending;
    game.pending = db;
  }
  if (loadingResume === game && !ai && !game.practice) {
    const desk = popup === "desk";
    start(true);
    if (desk) panel("desk");
  }
}
async function boot() {
  const [rows] = await Promise.all([
    fetch("dict-core.json").then((r) => r.json()),
    i18n.ready,
  ]);
  db = index(rows);
  start(!ai && resume);
  ready = true;
  i18n.onLocaleChange(() => {
    controls();
    if (popup) panel(popup);
    layout();
  });
  scene.draw(game, 0, tr, ghost);
  // Let the initial WebGL2 shader pipeline commit before announcing ready.
  await Promise.race([
    new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    ),
    new Promise((resolve) => setTimeout(resolve, 250)),
  ]);
  last = performance.now();
  sync();
  schedule();
  send("ready", state());
  if (!ai && !game.practice && !loadingResume && !platformRun)
    beginPlatformRun();
  setInterval(() => {
    if (live() && performance.now() - beat > 800) push();
  }, 850);
  // Defer optional full-pack preload past the first second unless resume needs it now.
  packTimer = setTimeout(fetchPack, loadingResume ? 0 : 1500);
}
boot();
