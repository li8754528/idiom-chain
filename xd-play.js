/* xd-play.js — TapTap Play platform features for published (open) games.
 * Copy this file into your game folder and load it with <script src="xd-play.js"></script>.
 * It only talks to the host page through postMessage. It never sees account IDs, emails, phone numbers or tokens.
 * Player names and avatars from the host are for showing rankings, friends and opponents inside your game only.
 *
 *   const platform = window.xdPlay.connect({ api: 2 });
 *   await platform.ready;                       // never rejects; capabilities are false when the host has none
 *   if (platform.capabilities.has('boards')) { const run = platform.session.begin({ board: 'classic' }); ... await run.end({ score }); }
 *
 * Wire format (host ↔ game, same channel as the other host messages):
 *   game → host  { __g: 1, type: 'platform', v: 1, id, op, data }
 *   host → game  { __h: 1, type: 'platform', v: 1, id, ok: true, data } | { ..., ok: false, error }
 *   host event   { __h: 1, type: 'platform', v: 1, op: 'event', data: { name, value } }
 * Docs: https://play.taptap.com/create/#platform-features */
(function () {
  'use strict';
  var SDK_VERSION = '1.8.0';
  var API = 2;
  if (typeof window === 'undefined') return;
  function older(a, b) {
    var x = String(a).split('.'), y = String(b).split('.');
    for (var i = 0; i < 3; i++) if ((+x[i] || 0) !== (+y[i] || 0)) return (+x[i] || 0) < (+y[i] || 0);
    return false;
  }
  // Loaded twice (e.g. an older copy and a newer one): keep the newest; an existing connection keeps working.
  if (window.xdPlay && window.xdPlay.api === API && !older(window.xdPlay.version, SDK_VERSION)) return;

  var CAPS = ['boards', 'achievements', 'rivals', 'friendBoard', 'globalBoard', 'rank', 'realtime', 'players', 'friends', 'invites', 'nearby', 'gamepad', 'pause', 'display', 'mic', 'camera'];
  var LIMITS = {
    messageBytes: 16384,   // one platform message (JSON) from the game
    frameBytes: 8192,      // one realtime / nearby frame
    helloMs: 4000,         // no answer to hello: run without platform features
    callMs: 10000,         // a request without an answer is dropped
    shareMs: 600000,       // the player may look at a picture for a while before sharing it
    copyChars: 10000,      // copyText
    shareBytes: 33554432,  // a shared picture or clip
    burst: 40, perSecond: 20,           // platform requests
    framesPerSecond: 30,                // frames per channel
    pending: 64,
  };
  var SESSION_METHODS = ['metric', 'event', 'mark', 'hint', 'pause', 'resume'];
  var ACTIONS = ['create', 'join', 'match', 'watch'];

  var conn = null;

  // Which tap this is. The host cannot see taps inside the game frame, so an invite says which tap asked for it and the
  // host takes each tap once. One press counts once, whatever events it fires; assistive tools may only send a click.
  var taps = 0, pressed = false;
  ['pointerdown', 'keydown', 'click'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (!e.isTrusted || e.repeat) return;
      if (type !== 'click' || !pressed) taps++;
      pressed = type !== 'click';
    }, true);
  });

  function sizeOf(v) {
    try { var s = JSON.stringify(v); return s === undefined ? 0 : s.length; } catch (e) { return Infinity; }
  }
  // Plain JSON copy: functions, DOM nodes and cycles are dropped or rejected, so nothing live reaches the host.
  function plain(v) {
    try { var s = JSON.stringify(v); return s === undefined ? null : JSON.parse(s); } catch (e) { return null; }
  }
  function err(code, message) { var e = new Error(message || code); e.code = code; return e; }

  function connect(opts) {
    if (!opts || opts.api !== API) throw err('bad_api', 'xdPlay.connect needs { api: 2 }');
    if (conn) return conn;
    var host = window.parent && window.parent !== window ? window.parent : null;
    var seq = 0, pending = new Map(), tokens = LIMITS.burst, lastRefill = Date.now();
    var caps = { boards: false, achievements: false, rivals: false, friendBoard: false, globalBoard: false, rank: false, realtime: false, players: false, friends: false, invites: false, nearby: false, gamepad: false, pause: false, display: false, mic: false, camera: false };
    var boards = [], achievements = [];
    var mode = null; // 'ai' | 'human' from the host's init / mode messages
    var listeners = new Map();
    var runs = new Map(), runSeq = 0;
    var order = null; // one send order for every run: a finished run's settlement reaches the host before the next run begins
    var posted = null; // resolves once every run message so far is on its way, so a rank read never overtakes a settlement
    var channels = new Map(), channelSeq = 0;
    var connected = false, settled = false;

    function take() {
      var now = Date.now();
      tokens = Math.min(LIMITS.burst, tokens + (now - lastRefill) * LIMITS.perSecond / 1000);
      lastRefill = now;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    }

    // Wait in short steps: when the game freezes the page while it starts, that counts as one step, not as silence from the host.
    function waitHello(p, ms) {
      var left = Math.ceil(ms / 500);
      clearTimeout(p.timer);
      (function step() { p.timer = setTimeout(--left > 0 ? step : p.hello, 500); })();
    }

    function request(op, data, file) {
      return new Promise(function (resolve, reject) {
        if (!host) return reject(err('unavailable', 'Not running inside TapTap Play.'));
        var body = plain(data === undefined ? {} : data);
        if (body === null && data !== null) return reject(err('bad_data', 'Data must be plain JSON.'));
        if (sizeOf(body) > LIMITS.messageBytes) return reject(err('too_large', 'Message is larger than ' + LIMITS.messageBytes + ' bytes.'));
        // Channel frames have their own per-channel limiter and, like the host, stay out of the shared request bucket,
        // so a game sending at the allowed frame rate can never starve session.end or channel close.
        var frame = op === 'realtime.send' || op === 'nearby.send' || op === 'device.frame';
        if (!frame && op !== 'device.stop' && (pending.size >= LIMITS.pending || !take())) return reject(err('rate_limited', 'Too many platform requests; slow down.'));
        if (seq >= Number.MAX_SAFE_INTEGER) seq = 0;
        var id = ++seq;
        if (frame) {
          try { host.postMessage({ __g: 1, type: 'platform', v: 1, id: id, op: op, data: body }, '*'); resolve(null); }
          catch (e) { reject(err('unavailable', 'The host cannot be reached.')); }
          return;
        }
        var expire = function () { pending.delete(id); reject(err('timeout', op + ' got no answer.')); };
        var p = { resolve: resolve, reject: reject, timer: 0, hello: op === 'hello' && expire };
        if (p.hello) waitHello(p, LIMITS.helloMs);
        else p.timer = setTimeout(expire, op === 'device.start' || op === 'shell.copyText' ? 35000 : op === 'shell.share' ? LIMITS.shareMs : LIMITS.callMs);
        pending.set(id, p);
        var message = { __g: 1, type: 'platform', v: 1, id: id, op: op, data: body };
        if (file) message.file = file;
        try { host.postMessage(message, '*'); }
        catch (e) { clearTimeout(p.timer); pending.delete(id); reject(err('unavailable', 'The host cannot be reached.')); }
      });
    }

    function emit(name, value, before) {
      var set = listeners.get(name);
      if (set) set.forEach(function (fn) { try { fn(value, before); } catch (e) { setTimeout(function () { throw e; }); } });
    }

    var pad = null, running = true;
    function setGamepad(value) {
      if (pad === value) return;
      var before = pad;
      pad = value ? Object.freeze(value) : null;
      emit('gamepad', pad, before);
    }
    var gamepad = Object.freeze({
      read: function () { return pad; },
      onChange: function (fn) { return conn.on('gamepad', fn); },
      onPress: function (button, fn) {
        return gamepad.onChange(function (next, before) {
          if (next && next[button] === true && !(before && before[button])) fn(next);
        });
      },
    });

    var hints = null;
    var display = Object.freeze({
      read: function () { return hints; },
      onChange: function (fn) { return conn.on('display', fn); },
      // Ask the native app for a wider output range while this game is visible: 'srgb', 'p3' or 'hdr'.
      requestColor: function (color) {
        if (!caps.display || ['srgb', 'p3', 'hdr'].indexOf(color) < 0) return Promise.resolve(false);
        return request('shell.requestColor', { color: color }).then(function (ok) { return ok === true; }, function () { return false; });
      },
    });
    function setPauseMode(mode) {
      if (!caps.pause || ['auto', 'tap', 'live'].indexOf(mode) < 0) return Promise.resolve(false);
      return request('shell.setPauseMode', { mode: mode }).then(function (ok) { return ok === true; }, function () { return false; });
    }

    // Copy text for the player. Call it from a tap. Resolves to true once copied.
    function copyText(value) {
      return request('shell.copyText', { text: text(value) }).then(function (ok) { return ok === true; }, function () { return false; });
    }

    // Share a result. Call it from a tap. Words open the system share sheet; a picture or clip is shown by the host first,
    // and the player taps to share or save it. Resolves to true once shared, saved or copied.
    function share(opts) {
      opts = opts || {};
      var file = opts.file, data = {}, no = function () { return false; };
      ['title', 'text', 'url', 'name'].forEach(function (k) { if (opts[k] !== undefined) data[k] = text(opts[k]); });
      if (file === undefined || file === null) return request('shell.share', data).then(function (ok) { return ok === true; }, no);
      if (typeof Blob !== 'function' || !(file instanceof Blob) || !file.size || file.size > LIMITS.shareBytes) return Promise.resolve(false);
      data.type = file.type.split(';')[0];
      if (data.name === undefined && file.name) data.name = text(file.name);
      return new Response(file).arrayBuffer().then(function (bytes) { return request('shell.share', data, bytes); })
        .then(function (ok) { return ok === true; }, no);
    }

    var samples = { mic:null, camera:null }, colorBox = 0, previewing = 0;
    var picture = null, pictured = false;   // the camera picture, on a canvas that is redrawn in place
    function dropPicture() {
      pictured = false;
      if (picture) picture.width = picture.height = 0;   // nothing of it stays behind
    }
    // Where an element is on screen, with the rounding of whichever of its two nearest boxes clips it.
    function boxOf(el) {
      if (!el || !el.isConnected) return {};
      var r = el.getBoundingClientRect(), radius = 0;
      for (var n = el, i = 0; n && n.nodeType === 1 && i < 2; n = n.parentNode, i++) {
        var s = getComputedStyle(n), v = parseFloat(s.borderTopLeftRadius) || 0;
        if (i && s.overflowX === 'visible') break;
        radius = Math.max(radius, /%$/.test(s.borderTopLeftRadius) ? v * r.width / 100 : v);
      }
      return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), radius: Math.round(radius) };
    }
    function media(kind) {
      var stopping;
      var api = {
        start: function (opts) {
          if (stopping) return stopping.then(function () { return api.start(opts); });
          if (!caps[kind]) return Promise.resolve({ ok:false, permission:'unsupported', reason:'unavailable' });
          opts = opts || {};
          if (kind === 'camera') { colorBox = 0; dropPicture(); }
          return request('device.start', { kind:kind, pitch:opts.pitch, bands:opts.bands, facingMode:opts.facingMode,
            picture:opts.picture === true || undefined, width:number(opts.width), height:number(opts.height), fps:number(opts.fps) })
            .catch(function () { return { ok:false, permission:'error', reason:'unavailable' }; });
        },
        stop: function () {
          samples[kind] = null;
          if (kind === 'camera') dropPicture();
          if (!caps[kind]) return Promise.resolve(false);
          if (!stopping) stopping = request('device.stop', { kind:kind }).catch(function () { return false; })
            .then(function (ok) { stopping = null; return ok; });
          return stopping;
        },
        read: function () { return samples[kind]; },
        onFrame: function (fn) { return conn.on(kind, fn); },
      };
      if (kind === 'camera') {
        api.motionDelta = api.read;
        // Average color of the center box (share of the picture, 0.1 to 1). The first call turns sampling on and returns null.
        api.sampleColor = function (opts) {
          var box = Math.min(1, Math.max(0.1, number(opts && opts.box) || 0.3));
          if (box !== colorBox && caps.camera) {
            colorBox = box;
            request('device.color', { box: box }).catch(function () {});
          }
          return samples.camera && samples.camera.color || null;
        };
        // The live picture, after start({ picture: true }): one canvas that always holds the newest frame, or null.
        api.picture = function () { return pictured ? picture : null; };
        api.onPicture = function (fn) { return conn.on('picture', fn); };
        // Show the picture without receiving it. The host draws it over this element while the camera runs, and taps still reach the game.
        api.preview = function (el) {
          var token = ++previewing, last = '', next = 0;
          if (!caps.camera) return false;
          (function follow() {
            if (token !== previewing) return;
            var now = performance.now();
            if (now >= next) {
              var box = boxOf(el), key = JSON.stringify(box);
              if (key !== last) { last = key; next = now + 100; request('device.preview', box).catch(function () {}); }
            }
            if (el) requestAnimationFrame(follow);
          })();
          return true;
        };
      }
      return Object.freeze(api);
    }
    var device = Object.freeze({ mic:media('mic'), camera:media('camera') });
    function onEvent(name, value) {
      // The host is here but its platform code is still downloading: give hello more time instead of playing without scores.
      if (name === 'loading') {
        pending.forEach(function (p) { if (p.hello) waitHello(p, 5 * LIMITS.helloMs); });
        return;
      }
      if (name === 'picture') {
        if (!value) return;
        if (running && mode !== 'ai') {
          if (!picture) picture = document.createElement('canvas');
          if (picture.width !== value.width || picture.height !== value.height) { picture.width = value.width; picture.height = value.height; }
          picture.getContext('2d').drawImage(value, 0, 0);
          pictured = true;
        }
        value.close();
        request('device.frame').catch(function () {});   // ready for the next one
        if (pictured) emit(name, picture);
        return;
      }
      if (name === 'mic' || name === 'camera') {
        if (!value && name === 'camera') { previewing++; colorBox = 0; dropPicture(); }
        if (!value || !running || mode === 'ai') { samples[name] = null; return; }
        if (Array.isArray(value.bands)) Object.freeze(value.bands);
        if (value.color) Object.freeze(value.color);
        emit(name, samples[name] = Object.freeze(value));
        return;
      }
      if (name === 'display') {
        if (value && typeof value === 'object') {
          hints = Object.freeze(value);
          emit(name, hints);
        }
        return;
      }
      if (name === 'capabilities') {   // online play can finish loading after the handshake
        if (!value || typeof value !== 'object') return;
        CAPS.forEach(function (k) { if (typeof value[k] === 'boolean') caps[k] = value[k]; });
        emit(name, capabilities);
        return;
      }
      if (name === 'gamepad') {
        if (!value || (running && mode !== 'ai')) setGamepad(value);
        return;
      }
      var parts = typeof name === 'string' ? name.split('.') : [];
      if ((parts[0] === 'realtime' || parts[0] === 'nearby') && value && Number.isSafeInteger(value.channel)) {
        var ch = channels.get(value.channel);
        if (!ch || ch.kind !== parts[0]) return;
        if (parts[1] === 'frame') ch._frame(value.frame, value.meta === undefined ? null : value.meta);
        else if (parts[1] === 'status') ch._status(value.status);
        else if (parts[1] === 'players' && ch._players) ch._players(value);
        else if (parts[1] === 'invite' && ch._invite) ch._invite(value.to, value);
        return;
      }
      emit(name, value);
    }

    // Only the parent window (the host) is trusted; everything else is ignored.
    window.addEventListener('message', function (e) {
      if (!host || e.source !== host) return;
      var m = e.data;
      if (!m || m.__h !== 1) return;
      if (m.type === 'run') {
        running = !!m.on;
        if (!running) { setGamepad(null); samples.mic = samples.camera = null; dropPicture(); }
        return;
      }
      if (m.type === 'init' || m.type === 'mode') {
        if (m.mode === 'ai' || m.mode === 'human') {
          mode = m.mode;
          if (mode === 'ai') { setGamepad(null); samples.mic = samples.camera = null; dropPicture(); }
          if (mode === 'ai') runs.forEach(function (r) { r._drop(); }); // the host already cleared them
        }
        return;
      }
      if (m.type === 'achievements.changed') { emit('achievements', null); return; }
      if (m.type !== 'platform' || m.v !== 1) return;
      if (m.op === 'event') { if (m.data && typeof m.data.name === 'string') onEvent(m.data.name, m.data.value); return; }
      if (!Number.isSafeInteger(m.id) || m.id <= 0) return;
      var p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok === true) p.resolve(m.data === undefined ? null : m.data);
      else p.reject(err(typeof m.error === 'string' ? m.error : (m.error && m.error.code) || 'failed'));
    });

    // Subscribe first (above), then shake hands.
    var ready = request('hello', { api: API, sdk: SDK_VERSION, local: true, device: true }).then(function (d) {
      var c = d && d.capabilities || {};
      CAPS.forEach(function (k) { caps[k] = c[k] === true; });
      if (caps.display && !hints && d.display) onEvent('display', d.display);
      boards = Array.isArray(d && d.leaderboards) ? plain(d.leaderboards) || [] : [];
      achievements = Array.isArray(d && d.achievements) ? plain(d.achievements) || [] : [];
      connected = true;
    }, function () { /* no platform features: the game keeps playing on its own */ }).then(function () { settled = true; return conn; });

    var capabilities = {};
    Object.defineProperty(capabilities, 'has', { value: function (name) { return caps[name] === true; } });
    CAPS.forEach(function (k) { Object.defineProperty(capabilities, k, { get: function () { return caps[k]; }, enumerable: true }); });
    Object.freeze(capabilities);

    // The game's own listener may get a takeover message before ours does. When it begins a round right there, go by that
    // message; the round would otherwise count as demo play and never reach the host.
    function modeNow() {
      var e = window.event, m = e && e.type === 'message' && e.source === host ? e.data : null;
      return m && m.__h === 1 && (m.mode === 'ai' || m.mode === 'human') ? m.mode : mode;
    }

    // session.begin returns a local handle at once; messages are sent in order after the handshake.
    function begin(options) {
      if (runSeq >= Number.MAX_SAFE_INTEGER) runSeq = 0;
      var run = ++runSeq;
      var inert = !host || modeNow() === 'ai' || (settled && !(caps.boards || caps.achievements));
      var finished = false, endPromise = null;
      if (!order) order = ready;
      function send(op, data) {
        var sent;
        posted = new Promise(function (resolve) { sent = resolve; });
        var p = order.then(function () {
          if (!(caps.boards || caps.achievements)) inert = true;
          var answer = inert ? null : request(op, data);
          sent();
          return answer;
        });
        order = p.then(function () {}, function () {});
        return p;
      }
      var opts = plain(options && typeof options === 'object' ? options : {}) || {};
      if (!inert) send('session.begin', { run: run, options: opts });
      var handle = { id: run };
      SESSION_METHODS.forEach(function (name) {
        handle[name] = function () {
          if (finished || inert) return false;
          var args = plain(Array.prototype.slice.call(arguments)) || [];
          send('session.' + name, { run: run, args: args }).catch(function () {});
          return true;
        };
      });
      handle.end = function (result) {
        if (endPromise) return endPromise;
        var wasInert = inert || finished;
        finished = true;
        runs.delete(run);
        endPromise = wasInert ? Promise.resolve(null) : send('session.end', { run: run, args: [plain(result === undefined ? {} : result)] }).catch(function () { return null; });
        return endPromise;
      };
      handle.cancel = function () {
        if (finished) return false;
        finished = true;
        runs.delete(run);
        if (!inert) send('session.cancel', { run: run, args: [] }).catch(function () {});
        return true;
      };
      // Whether each board of this round counts: { [board]: { eligible, reason?, local?, seed? } }.
      handle.status = function () {
        return inert ? Promise.resolve({}) : send('session.status', { run: run, args: [] }).then(function (d) { return d && typeof d === 'object' ? d : {}; }, function () { return {}; });
      };
      Object.defineProperty(handle, 'active', { get: function () { return !finished && !inert; } });
      handle._drop = function () { finished = true; inert = true; runs.delete(run); };
      runs.set(run, handle);
      return handle;
    }

    function roomCall(op, data, fallback) {
      return ready.then(function () {
        return caps.realtime ? request('realtime.' + op, data || {}) : fallback;
      }).catch(function () { return fallback; });
    }
    function openChannel(kind, options) {
      if (channelSeq >= Number.MAX_SAFE_INTEGER) channelSeq = 0;
      var id = ++channelSeq;
      var o = options && typeof options === 'object' ? options : {};
      var onFrame = typeof o.onFrame === 'function' ? o.onFrame : null;
      var onStatus = typeof o.onStatus === 'function' ? o.onStatus : null;
      var sent = [], closed = false, state = 'opening', tap = taps;
      var data = {};
      Object.keys(o).forEach(function (k) { if (typeof o[k] !== 'function') data[k] = o[k]; });
      data = plain(data) || {};
      if (ACTIONS.indexOf(data.action) < 0) data.action = data.code ? 'join' : 'create';
      if (data.code !== undefined && !(typeof data.code === 'string' && (/^[A-Za-z0-9]{1,16}$/.test(data.code) ||
          (kind === 'realtime' && /^[a-z0-9-]{2,20}\.[\w-]{32}$/.test(data.code))))) delete data.code;
      var ch = {
        id: id, kind: kind,
        get state() { return state; },
        get invitable() { return !closed && kind === 'realtime' && data.action !== 'watch' && data.invitable !== false; },
        onFrame: function (fn) { onFrame = typeof fn === 'function' ? fn : null; return ch; },
        onStatus: function (fn) { onStatus = typeof fn === 'function' ? fn : null; return ch; },
        send: function (value) {
          if (closed || state === 'unavailable' || state === 'closed' || state === 'error') return false;
          var now = Date.now();
          while (sent.length && now - sent[0] > 1000) sent.shift();
          if (sent.length >= LIMITS.framesPerSecond || sizeOf(value) > LIMITS.frameBytes) return false;
          sent.push(now);
          var v = plain(value);
          ready.then(function () { if (!closed) request(kind + '.send', { channel: id, value: v }).catch(function () {}); });
          return true;
        },
        close: function () {
          if (closed) return;
          closed = true;
          channels.delete(id);
          if (state !== 'unavailable') ready.then(function () { if (caps[kind]) request(kind + '.close', { channel: id }).catch(function () {}); });
          ch._status({ state: 'closed' });
        },
        _frame: function (frame, meta) { if (!closed && onFrame) { try { onFrame(frame, meta); } catch (e) { setTimeout(function () { throw e; }); } } },
        _status: function (s) {
          var st = s && typeof s === 'object' ? plain(s) || {} : { state: String(s) };
          if (typeof st.state !== 'string') return;
          state = st.state;
          if (kind === 'realtime' && state === 'ready') {
            ch.code = st.code;
            ch.inviteUrl = typeof st.inviteUrl === 'string' ? st.inviteUrl : '';
          }
          if (onStatus) { try { onStatus(st); } catch (e) { setTimeout(function () { throw e; }); } }
          if (st.state === 'closed' || st.state === 'error' || st.state === 'unavailable') {
            closed = true;
            channels.delete(id);
            if (ch._ended) ch._ended(st);
          }
        },
      };
      if (kind === 'realtime') {
        // Who sits where: [{ seat, id, name, avatar, isMe }]. A seat that is taken but missing here is an anonymous player.
        // status: 'ok' | 'syncing' | 'signed_out' (this player is a guest) | 'unavailable'
        var onPlayers = typeof o.onPlayers === 'function' ? o.onPlayers : null;
        var seats = function (d, reason) {
          var list = d && Array.isArray(d.players) ? d.players : [], out = { status: text(d && d.status) || 'unavailable', players: [] };
          if (reason || text(d && d.reason)) out.reason = reason || d.reason;
          list.slice(0, 32).forEach(function (x) {
            var p = person(x);
            if (p && Number.isInteger(x.seat)) out.players.push({ seat: x.seat, id: p.id, name: p.name, avatar: p.avatar, isMe: p.isMe });
          });
          return out;
        };
        ch.onPlayers = function (fn) { onPlayers = typeof fn === 'function' ? fn : null; return ch; };
        ch.players = function () {
          return ready.then(function () {
            if (!caps.players) return seats(null, 'not_supported');
            if (closed) return seats(null, 'closed');
            return request('realtime.players', { channel: id }).then(function (d) { return seats(d); }, function (e) { return seats(null, e.code); });
          });
        };
        ch._players = function (d) {
          if (closed || !onPlayers) return;
          try { onPlayers(seats(d)); } catch (e) { setTimeout(function () { throw e; }); }
        };
      }
      if (kind === 'realtime' && data.action !== 'watch') {
        ch.setInvitable = function (value) {
          if (closed || typeof value !== 'boolean') return Promise.resolve(false);
          data.invitable = value;
          return roomCall('setInvitable', { channel:id, value:value }, false);
        };
      }
      if (kind === 'realtime' && data.directInvite === true && (data.action === 'create' || data.action === 'join')) {
        ch.copyInvite = function () {
          return closed || data.invitable === false ? Promise.resolve(false) : roomCall('copyInvite', { channel:id }, false);
        };
        // Ask a friend from view.friends() to join this room. Call it from a tap, one friend per tap; it waits for the room to be ready.
        // Resolves once: { status, reason? } with status 'joined' | 'declined' | 'timeout' | 'full' | 'outdated' |
        // 'offline' | 'not_accepting' | 'rate_limited' | 'cancelled' | 'failed'. opts.onStatus also sees 'sent' and 'accepted'.
        // 'sent' says where the friend sees it: reach 'here' (they have Play open), 'phone' (a push went to their phone) or
        // 'later' (when they next open Play). It is told again when that changes.
        var invites = new Map();
        var STEPS = ['waiting', 'sent', 'accepted'];
        ch.invite = function (friendId, opts) {
          var key = text(friendId), fn = opts && typeof opts.onStatus === 'function' ? opts.onStatus : null, job = invites.get(key);
          if (job) { if (fn) job.fns.push(fn); return job.promise; }
          job = { fns: fn ? [fn] : [], status: 'waiting', reach: '', tap: taps };
          job.promise = new Promise(function (resolve) { job.resolve = resolve; });
          invites.set(key, job);
          ready.then(function () {
            if (closed) return ch._invite(key, { status: 'cancelled' });
            if (!caps.invites) return ch._invite(key, { status: 'failed', reason: 'not_supported' });
            return request('realtime.invite', { channel: id, to: key, tap: job.tap }).then(function (d) { ch._invite(key, d); },
              function (e) { ch._invite(key, { status: 'failed', reason: e.code }); });
          });
          return job.promise;
        };
        ch.cancelInvite = function (friendId) {
          return invites.has(text(friendId)) ? roomCall('cancelInvite', { channel: id, to: text(friendId) }, false) : Promise.resolve(false);
        };
        ch._invite = function (key, d) {
          var job = invites.get(key), status = text(d && d.status) || 'failed', step = STEPS.indexOf(status);
          var reach = status === 'sent' && ['here', 'phone', 'later'].indexOf(d.reach) >= 0 ? d.reach : '';
          if (!job || (step >= 0 && step <= STEPS.indexOf(job.status) && !(status === job.status && reach && reach !== job.reach))) return;
          job.status = status;
          job.reach = reach;
          var out = { status: status };
          if (reach) out.reach = reach;
          if (text(d && d.reason)) out.reason = d.reason;
          if (step < 0) { invites.delete(key); job.resolve(out); }
          job.fns.forEach(function (fn) { try { fn(out); } catch (e) { setTimeout(function () { throw e; }); } });
        };
        // The room is gone. Invites nobody answered are taken back by the host.
        ch._ended = function () { Array.from(invites.keys()).forEach(function (key) { ch._invite(key, { status: 'cancelled' }); }); };
      }
      channels.set(id, ch);
      ready.then(function () {
        if (closed) return;
        if (!caps[kind]) return ch._status({ state: 'unavailable', code: 'not_supported', message: kind === 'nearby' ? 'Nearby play is not available on this device.' : 'Live multiplayer is not available here.' });
        request(kind + '.open', ch.invite ? { channel: id, options: data, tap: tap } : { channel: id, options: data }).then(function (d) {
          if (!closed && state === 'opening') ch._status(d && d.status ? d.status : { state: 'open' });
        }, function (e) { if (!closed) ch._status({ state: 'error', code: e.code || 'failed', message: e.message }); });
      });
      return ch;
    }

    function text(v) { return typeof v === 'string' ? v : ''; }
    function number(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
    function boardData(opts, keys) {
      var o = opts && typeof opts === 'object' ? opts : {}, data = {};
      data.board = typeof o.board === 'string' ? o.board : (boards[0] && boards[0].id) || null;
      keys.forEach(function (k) { if (o[k] !== undefined && o[k] !== null) data[k] = o[k]; });
      return data;
    }
    // Known fields only. The avatar is an image the game can draw right away; the id works in this game only.
    function person(x) {
      if (!x || typeof x !== 'object' || !text(x.id)) return null;
      return { id: x.id, name: text(x.name), avatar: /^data:image\//.test(x.avatar) ? x.avatar : '',
        rank: number(x.rank), score: number(x.score), isMe: x.isMe === true };
    }

    // friendBoard and globalBoard share one shape.
    function people(name, opts) {
      return (posted || ready).then(function () {
        var data = boardData(opts, ['period', 'limit', 'cursor', 'avatars']);
        function result(status, d) {
          d = d || {};
          var out = { status: status, board: data.board, period: text(d.period) || null, me: person(d.me), players: [], total: number(d.total) || 0, next: number(d.next), targets: d.targets !== false };
          if (text(d.reason)) out.reason = d.reason;
          if (Array.isArray(d.players)) out.players = d.players.slice(0, 50).map(person).filter(Boolean);
          return out;
        }
        if (!caps[name] || !data.board) return result('unavailable', { reason: 'not_supported' });
        return request('view.' + name, data).then(function (d) { return result(text(d && d.status) || 'unavailable', d); },
          function (e) { return result('unavailable', { reason: e.code }); });
      });
    }

    var view = {
      boards: function () { return plain(boards) || []; },
      achievements: function () { return plain(achievements) || []; },
      // How far the current player is, during play. status: 'ok' | 'unavailable'. Read again after an 'achievements' event.
      progress: function () {
        return ready.then(function () {
          var none = { status: 'unavailable', items: [], completed: 0, total: 0, platinum: false };
          if (!caps.achievements) return none;
          return request('view.progress', {}).then(function (d) {
            if (!d || d.status !== 'ok' || !Array.isArray(d.items)) return none;
            return { status: 'ok', completed: number(d.completed) || 0, total: number(d.total) || 0, platinum: d.platinum === true,
              items: d.items.filter(function (x) { return x && text(x.id); }).map(function (x) { return { id: x.id, value: number(x.value) || 0, unlocked: x.unlocked === true }; }) };
          }, function () { return none; });
        });
      },
      // The public nickname of the player who is playing. Empty before takeover, for guests and offline.
      // A 'player' event brings it again at each takeover. Show it with textContent; do not save it or send it to a room.
      player: function () {
        return ready.then(function () { return request('view.player', {}); })
          .then(function (d) { return { nickname: text(d && d.nickname) || '' }; }, function () { return { nickname: '' }; });
      },
      // Anonymous targets only: values, never names, avatars or account IDs.
      rivals: function (opts) {
        var board = opts && typeof opts.board === 'string' ? opts.board : (boards[0] && boards[0].id) || null;
        return ready.then(function () {
          if (!caps.rivals || !board) return { targets: [] };
          return request('view.rivals', { board: board }).then(function (d) {
            var t = d && Array.isArray(d.targets) ? d.targets : [];
            return { targets: t.filter(function (x) { return x && typeof x.value === 'number' && isFinite(x.value); }).slice(0, 20).map(function (x) { return { value: x.value }; }) };
          }, function () { return { targets: [] }; });
        });
      },
      // The player and the players they follow on one board, best first, with name, avatar, rank and score.
      // status: 'ok' | 'signed_out' | 'off' (the player turned this off) | 'syncing' | 'unavailable'
      friendBoard: function (opts) { return people('friendBoard', opts); },
      // Everyone on the public board, best first. Same shape as friendBoard. Works for guests too; me is then null.
      globalBoard: function (opts) { return people('globalBoard', opts); },
      // Friends who are online now: players who follow each other. With { all: true } friends who are away come after them, as
      // state 'offline'. canInvite: room.invite(id) may reach them, on their phone when they are away.
      // status: 'ok' | 'signed_out' | 'off' (the player turned this off) | 'syncing' | 'unavailable'
      friends: function (opts) {
        var all = !!opts && opts.all === true, STATES = all ? ['playing', 'online', 'offline'] : ['playing', 'online'];
        return ready.then(function () {
          function result(status, d) {
            var out = { status: status, friends: [] };
            if (text(d.reason)) out.reason = d.reason;
            if (Array.isArray(d.friends)) d.friends.slice(0, all ? 200 : 50).forEach(function (x) {
              var p = person(x);
              if (p) out.friends.push({ id: p.id, name: p.name, avatar: p.avatar, state: STATES.indexOf(x.state) >= 0 ? x.state : 'online', canInvite: x.canInvite === true });
            });
            return out;
          }
          if (!caps.friends) return result('unavailable', { reason: 'not_supported' });
          return request('view.friends', all ? { all: true } : {}).then(function (d) { return result(text(d && d.status) || 'unavailable', d || {}); },
            function (e) { return result('unavailable', { reason: e.code }); });
        });
      },
      // The player's own place on one board and period. rank and score count the best score of that period.
      // status: 'ranked' | 'unranked' | 'syncing' | 'unavailable', with a reason unless ranked.
      rank: function (opts) {
        return (posted || ready).then(function () {
          var data = boardData(opts, ['period', 'scope']);
          function result(status, d) {
            d = d || {};
            var out = { status: status, board: data.board, period: text(d.period) || null, scope: d.scope === 'friends' ? 'friends' : 'global',
              rank: number(d.rank), score: number(d.score), best: number(d.best), total: number(d.total) };
            if (text(d.reason)) out.reason = d.reason;
            return out;
          }
          if (!caps.rank || !data.board) return result('unavailable', { reason: 'not_supported', scope: data.scope });
          return request('view.rank', data).then(function (d) { return result(text(d && d.status) || 'unavailable', d); },
            function (e) { return result('unavailable', { reason: e.code, scope: data.scope }); });
        });
      },
    };

    var shell = {
      // shell.open({ tab: 'boards' | 'achievements' | 'friends', board?, scope?: 'global' | 'friends', period? }) — the platform shows its own panel.
      // Also accepts the first-party form shell.open('hub', { tab }) and shell.open('boards').
      open: function (a, b) {
        var o = typeof a === 'string' ? Object.assign({}, b || {}, a === 'hub' ? {} : { tab: a }) : (a || {});
        var tab = o.tab;
        if (tab !== 'boards' && tab !== 'achievements' && tab !== 'friends') return Promise.resolve(false);
        var data = { tab: tab };
        ['board', 'scope', 'period'].forEach(function (k) { if (typeof o[k] === 'string') data[k] = o[k]; });
        return ready.then(function () {
          if (tab !== 'friends' && !caps[tab]) return false;
          return request('shell.open', data).then(function (shown) { return shown !== false; }, function () { return false; });
        });
      },
      realtime: {
        open: function (o) { return openChannel('realtime', o); },
        // A frame can only copy a link for its own channel. The host checks
        // the gesture and constructs the destination without taking text.
        link: function (code, opts) {
          if (!opts || !opts.direct || !code) return '';
          for (var ch of channels.values()) {
            if (ch.invitable && ch.code === code && ch.inviteUrl) return ch.inviteUrl;
          }
          return '';
        },
        activateInvite: function () { return roomCall('activateInvite', {}, false); },
        takeInvite: function () { return roomCall('takeInvite', {}, ''); },
        hasMatch: function (opts) { return roomCall('hasMatch', { mode:opts && opts.mode }, false); },
      },
      nearby: { open: function (o) { return openChannel('nearby', o); } },
    };

    var session = { begin: begin };

    var api = {
      api: API,
      version: SDK_VERSION,
      ready: null,
      get connected() { return connected; },
      capabilities: capabilities,
      session: Object.freeze(session),
      view: Object.freeze(view),
      shell: Object.freeze({ device: device, display: display, setPauseMode: setPauseMode, copyText: copyText, share: share, gamepad: gamepad, open: shell.open, realtime: Object.freeze(shell.realtime), nearby: Object.freeze(shell.nearby) }),
      on: function (name, fn) {
        if (typeof name !== 'string' || typeof fn !== 'function') return function () {};
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(fn);
        return function () { var s = listeners.get(name); if (s) s.delete(fn); };
      },
    };
    api.ready = ready;
    conn = Object.freeze(api);
    return conn;
  }

  window.xdPlay = Object.freeze({ api: API, version: SDK_VERSION, limits: Object.freeze(Object.assign({}, LIMITS)), connect: connect });
})();
