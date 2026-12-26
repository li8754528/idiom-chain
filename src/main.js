import { Round, index, Book, rewards } from "./engine.js";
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
  preserveSlot = false;
const live = () => running && !document.hidden;
const sync = () => audio.sync(live() && !muted, ai);
const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
function persist() {
  if (!game || ai || loadingResume) return;
  store.slot = book.save(game, preserveSlot);
  if (book.slot)
    store["xd.resume.v1"] = JSON.stringify({ key: "slot", kind: "round" });
  else delete store["xd.resume.v1"];
  if (host) send("store", { data: store });
  else
    try {
      localStorage.setItem("idiom-chain", store.slot);
    } catch {}
}
function state() {
  return {
    score: game.score,
    personalScore: ai ? 0 : game.score,
    best: book.best,
    round: game.n + 1,
    over: game.phase === "over",
    label: tr("status", { n: game.combo, s: game.score }),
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
  $("#score").replaceChildren(
    node("small", tr("score") + " "),
    String(game.score),
  );
  label($("#combo"), game.combo + " " + tr("combo"));
  label($("#undo"), tr("undo"));
  $("#hint").replaceChildren(tr("hint"), node("small", String(game.hints)));
  $("#hint").disabled = !game.hints || game.hinted;
  const note = loadingResume
    ? "loading"
    : game.hinted
      ? "noCrit"
      : preserveSlot && !ai
        ? "kept"
        : "help";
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
  const hinted = game.hinted ? game.target : [];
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
function clock() {
  const t = game.time;
  label($("#clock"), t.toFixed(1) + tr("timer"));
  $("#clock").style.transform =
    t <= 3 ? "translateX(" + 2 * Math.sin(t * 45) + "px)" : "";
  const bar = $("#track i");
  bar.style.transform = "scaleX(" + t / game.max + ")";
  bar.style.background = t <= 3 ? "#c13423" : "";
}
function panel(which) {
  popup = which;
  game.paused = which === "detail";
  const veil = $("#veil"),
    el = $("#panel");
  veil.hidden = !which;
  veil.className = which;
  el.replaceChildren();
  if (!which) return;
  function button(k, title = tr(k), id) {
    const b = node("button", title);
    b.dataset.do = k;
    if (id !== undefined) b.dataset.i = id;
    return b;
  }
  const list = node("section");
  list.className = "list";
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
  el.append(node("h2", tr(atlas ? "book" : "scroll")));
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
  } else
    el.append(
      node(
        "p",
        [
          tr(game.reason),
          tr("status", { n: game.combo, s: game.score }),
          tr("best") + " " + book.best,
        ].join(" · "),
      ),
    );
  if (!rows.length) list.textContent = tr("empty");
  for (const x of rows) {
    const marked = book.stars.includes(x.id),
      star = button("star", marked ? "★" : "☆", x.id);
    star.ariaLabel = tr(marked ? "unstar" : "star");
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
        star,
      ),
    );
  }
  el.append(
    list,
    node("nav", button(atlas ? "back" : "book"), button("restart")),
  );
  if (atlas)
    el.querySelector(".active").scrollIntoView({
      block: "nearest",
      inline: "center",
    });
}
function start(recover = false) {
  last = performance.now();
  const restored = recover && book.restore(db);
  game = restored || new Round(db, seed(), book.stars, ai);
  // The wait belongs to this exact round. A failed transfer has no future callback.
  const missing = recover && !restored && book.needsFull;
  loadingResume =
    missing && (packState === "loading" || packState === "idle") ? game : null;
  if (recover) preserveSlot = !!missing;
  else if (!ai && packState !== "failed") preserveSlot = false;
  if (loadingResume && ready && packState === "idle") fetchPack();
  ghost = focus = -1;
  wait = 55;
  fresh = false;
  panel("");
  controls();
  layout();
  clock();
  if (!ai && !loadingResume) book.unlock(game.tail.id);
}
function mode(next, restore = false) {
  if (!ready && !next) resume = restore;
  if (ai === next) return;
  if (!ai) persist();
  ai = next;
  sync();
  if (!ready) return;
  if (ai) start();
  else if (restore) start(true);
  else {
    game = game.takeover();
    if (packState !== "failed") preserveSlot = false;
    last = performance.now();
    ghost = focus = -1;
    fresh = false;
    wait = 0;
    panel("");
    controls();
    layout();
    book.unlock(game.tail.id);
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
function tap(i) {
  // Charge real elapsed time before the fourth character. The break animation
  // must receive its full duration even if input arrived between two frames.
  if (!ai && game.active) {
    advance(performance.now());
    if (!game.active) return;
  }
  const before = game.picks.length,
    fx = game.tap(i);
  if (!fx && before === game.picks.length) return;
  if (fx && rewards[fx.kind]) {
    fresh = !ai && !book.has(fx.x.id);
    focus = -1;
  }
  controls();
  if (!ai) scene.draw(game, 0, tr, ghost);
  audio.hit(before, fx?.kind);
  if (fx && rewards[fx.kind]) {
    if (!ai) {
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
  if (!ai && visit)
    send("activity", {
      visit,
      changed: true,
      input_action: "hit",
      level: game.n + 1,
    });
  if (fx) push();
}
function act(el) {
  if (!el || !ready || !live() || ai || loadingResume) return;
  const action = el.dataset.do,
    i = +el.dataset.i;
  sync();
  if (popup) {
    if (!el.closest("#panel")) return;
    switch (action) {
      case "resume":
        panel("");
        last = performance.now();
        break;
      case "book":
        category = -1;
        panel("book");
        break;
      case "filter":
        category = i;
        panel("book");
        break;
      case "back":
        panel("report");
        break;
      case "star": {
        book.unlock(i);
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
        start();
        persist();
        push();
        break;
    }
    return;
  }
  if (!game.active) return;
  if (action === "tap") return tap(i);
  if (action === "slot") game.undo(i);
  if (action === "undo") game.undo();
  if (action === "hint") {
    game.hint();
    persist();
  }
  if (action === "detail") panel("detail");
  controls();
}
addEventListener("click", (e) => act(e.target.closest("[data-do]")));
for (const event of ["contextmenu", "dragstart", "selectstart"])
  addEventListener(event, (e) => e.preventDefault());
addEventListener("keydown", (e) => {
  if (
    !ready ||
    !live() ||
    ai ||
    loadingResume ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey
  )
    return;
  const key = { Space: " ", KeyZ: "z" }[e.code] || e.key || e.code;
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[
    key
  ];
  if (!delta && ![" ", "Enter", "Backspace", "z", "Z"].includes(key)) return;
  e.preventDefault();
  if (e.repeat && !delta) return;
  if (popup) {
    if (key === "Enter")
      act($('#panel [data-do="restart"]') || $('#panel [data-do="resume"]'));
    return;
  }
  if (!game.active) return;
  if (delta) {
    const cols = getComputedStyle($("#pool")).gridTemplateColumns.split(
      " ",
    ).length;
    const move = Math.abs(delta) === 4 ? Math.sign(delta) * cols : delta;
    focus =
      ((focus < 0 ? 0 : focus) + move + game.pool.length) % game.pool.length;
  } else if (key === " ") {
    sync();
    tap(Math.max(0, focus));
  } else if (["Backspace", "z", "Z"].includes(key)) game.undo();
  controls();
});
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
  const dt = advance(now);
  if (ai) demo(dt);
  if (game.phase === "over" && !popup) {
    if (ai) {
      start();
    } else if (!game.handled) {
      game.handled = true;
      fresh = false;
      if (game.reason === "timeout") audio.hit(0, "timeout");
      persist();
      controls();
      push();
      send("round", { score: game.score, visit, result: "lose" });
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
      break;
    case "unlock":
      sync();
      break;
    case "restart":
      if (ready && ai) start();
      break;
    case "input":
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
  if (loadingResume === game && !ai) start(true);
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
  setInterval(() => {
    if (live() && performance.now() - beat > 800) push();
  }, 850);
  // Defer optional full-pack preload past the first second unless resume needs it now.
  packTimer = setTimeout(fetchPack, loadingResume ? 0 : 1500);
}
boot();
