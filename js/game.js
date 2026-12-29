/* Landfall game rules: modes, picking the mystery place, guesses, hints, progress.
   No DOM in here; ui.js draws whatever this file decides. */
(function (LF) {
  'use strict';
  var Game = LF.game = {};
  var store = LF.store;

  var DEFAULTS = {
    type: 'country', cadence: 'daily', region: 'world',
    miles: false, labels: true, spin: true,
    safe: false, review: false, sort: 'near'
  };
  Game.settings = {};
  Game.session = null;

  Game.boot = function (carried) {
    var saved = store.get('settings', {});
    for (var k in DEFAULTS) Game.settings[k] = k in saved ? saved[k] : DEFAULTS[k];
    if (carried && carried.settings) for (var j in DEFAULTS) if (j in carried.settings) Game.settings[j] = carried.settings[j];
    Game.settings.region = LF.useRegion(Game.settings.region) || 'world';
    Game.open(carried && carried.session);
  };
  Game.saveSettings = function () { store.set('settings', Game.settings); };

  /* ---------- which place is the answer ---------- */
  function modeKey(s) { return s.cadence + '.' + s.type + '.' + s.region; }
  Game.modeKey = function () { return modeKey(Game.settings); };
  Game.pool = function () { return LF.pools[Game.settings.region]; };
  // Learning: no mystery place. The player names every place in the region.
  Game.isLearn = function () { return Game.settings.cadence === 'learn'; };
  // Route: two countries are given; the player names the countries that link them by land.
  Game.isRoute = function () { return Game.settings.cadence === 'route'; };

  // Click: a country is named and the player clicks where it is, on a map with no borders.
  Game.isClick = function () { return Game.settings.cadence === 'click'; };
  // Click keeps its own shuffled deck, apart from the one Unlimited uses.
  Game.deckType = function () { return Game.isClick() ? 'click.country' : Game.settings.type; };

  /* ---------- route: the border graph of a region ---------- */
  var graphs = {};
  function graph(region) {
    if (graphs[region]) return graphs[region];
    var pool = LF.pools[region], inPool = {}, nb = {};
    pool.forEach(function (id) { inPool[id] = 1; nb[id] = []; });
    pool.forEach(function (id) {
      (LF.byId[id].neighbors || []).forEach(function (n) {
        if (!inPool[n]) return;
        if (nb[id].indexOf(n) < 0) nb[id].push(n);
        if (nb[n].indexOf(id) < 0) nb[n].push(id);
      });
    });
    return (graphs[region] = { nb: nb, pairs: null });
  }
  // Steps from one country to every country it can reach; allow limits which may be walked through.
  function walk(region, from, allow) {
    var nb = graph(region).nb, d = {}, prev = {}, q = [from];
    d[from] = 0;
    for (var i = 0; i < q.length; i++) {
      var u = q[i], list = nb[u] || [];
      for (var j = 0; j < list.length; j++) {
        var v = list[j];
        if (v in d || (allow && !allow[v])) continue;
        d[v] = d[u] + 1; prev[v] = u; q.push(v);
      }
    }
    return { d: d, prev: prev };
  }
  function between(prev, from, to) {
    var out = [], at = prev[to];
    while (at && at !== from) { out.unshift(at); at = prev[at]; }
    return out;
  }
  // Pairs worth playing: far enough apart to need thought, near enough to finish.
  function routePairs(region) {
    var g = graph(region);
    if (g.pairs) return g.pairs;
    var pool = LF.pools[region], good = [], rest = [];
    pool.forEach(function (a) {
      var d = walk(region, a).d;
      pool.forEach(function (b) {
        if (!(a < b) || !(d[b] >= 2)) return;
        if (d[b] >= 3 && d[b] <= 7) good.push([a, b]);
        else if (d[b] < 3) rest.push([a, b]);
      });
    });
    return (g.pairs = good.length ? good : rest);
  }
  function pickRoute(region, avoid) {
    var pairs = routePairs(region);
    if (!pairs.length) return null;
    var p = pairs[LF.randInt(pairs.length)];
    if (pairs.length > 1 && avoid && p[0] + p[1] === avoid) p = pairs[(pairs.indexOf(p) + 1) % pairs.length];
    return LF.randInt(2) ? [p[0], p[1]] : [p[1], p[0]];
  }

  // Daily: a seeded shuffle of the pool, one place per day, so nobody sees a
  // repeat until the whole pool has had its turn, and everyone gets the same one.
  function dailyOrder(type, region, cycle) {
    var ids = LF.pools[region].slice().sort();
    return LF.shuffle(ids, LF.seeded('landfall|' + type + '|' + region + '|' + cycle));
  }
  Game.dailyTarget = function (type, region, dateKey) {
    var n = LF.pools[region].length, day = LF.dayNumber(dateKey);
    var cycle = Math.floor(day / n), pos = ((day % n) + n) % n;
    var order = dailyOrder(type, region, cycle);
    if (n > 2) {
      // the first day of a new cycle must not repeat the last day of the one before
      var before = dailyOrder(type, region, cycle - 1);
      if (order[0] === before[n - 1]) { var t = order[0]; order[0] = order[1]; order[1] = t; }
    }
    return order[pos];
  };

  // Unlimited: a shuffled deck per mode, kept between visits. Every place comes
  // up once before any place comes up twice.
  function bagKey(type, region) { return 'deck.' + type + '.' + region; }
  function loadBag(type, region) {
    var pool = LF.pools[region], inPool = {};
    pool.forEach(function (id) { inPool[id] = 1; });
    var bag = store.get(bagKey(type, region), null);
    if (!bag || !Array.isArray(bag.queue)) bag = { queue: [], last: null, round: 0 };
    bag.queue = bag.queue.filter(function (id) { return inPool[id]; });
    return bag;
  }
  function drawFromBag(type, region) {
    var bag = loadBag(type, region), pool = LF.pools[region], review = false;
    if (!bag.queue.length) {
      bag.queue = LF.shuffle(pool);
      bag.round += 1;
      if (bag.queue.length > 1 && bag.queue[0] === bag.last) {
        var j = 1 + LF.randInt(bag.queue.length - 1), t = bag.queue[0];
        bag.queue[0] = bag.queue[j]; bag.queue[j] = t;
      }
    }
    var id = bag.queue.shift();
    if (bag.again && bag.again[id]) { review = true; delete bag.again[id]; }
    bag.last = id;
    store.set(bagKey(type, region), bag);
    return { id: id, review: review };
  }
  // Optional: a missed place returns a few rounds later, on top of its normal turn.
  function scheduleReview(type, region, id) {
    var bag = loadBag(type, region);
    if (bag.queue.indexOf(id) >= 0 || bag.queue.length < 3) return;
    var at = Math.min(bag.queue.length, 4 + LF.randInt(4));
    bag.queue.splice(at, 0, id);
    bag.again = bag.again || {};
    bag.again[id] = 1;
    store.set(bagKey(type, region), bag);
  }
  Game.deckProgress = function (type, region) {
    var bag = loadBag(type, region), total = LF.pools[region].length;
    var extra = bag.again ? Object.keys(bag.again).length : 0;
    if (!bag.round) return { seen: 0, total: total, round: 1 };
    return { seen: Math.max(0, Math.min(total, total - (bag.queue.length - extra))), total: total, round: bag.round };
  };

  /* ---------- sessions ---------- */
  function sessionKey(s) { return 'session.' + modeKey(s); }
  function validSession(s, set) {
    if (!s || s.type !== set.type || s.cadence !== set.cadence || s.region !== set.region) return false;
    if (s.cadence === 'route' && (!LF.byId[s.a] || !LF.byId[s.b] || s.a === s.b || LF.pools[set.region].indexOf(s.a) < 0 || LF.pools[set.region].indexOf(s.b) < 0)) return false;
    if (s.cadence !== 'learn' && s.cadence !== 'route' && (!LF.byId[s.target] || LF.pools[set.region].indexOf(s.target) < 0)) return false;
    if (s.cadence === 'daily' && s.date !== LF.dateKey()) return false;
    if (!Array.isArray(s.guesses)) return false;
    return s.guesses.every(function (g) { return LF.byId[g.id]; });
  }

  // Open the game for the current settings: resume it if one is in progress.
  Game.open = function (carried) {
    var set = Game.settings;
    Game.routeFallback = null;
    if (set.cadence === 'click' && set.type !== 'country') { set.type = 'country'; Game.saveSettings(); }
    if (set.cadence === 'route') {
      set.type = 'country';
      // a region of islands has nothing to cross: play the whole world instead
      if (!routePairs(set.region).length) { Game.routeFallback = LF.regionName(set.region); set.region = LF.useRegion('world') || 'world'; }
      Game.saveSettings();
    }
    var s = validSession(carried, set) ? carried : store.get(sessionKey(set), null);
    if (!validSession(s, set)) s = fresh();
    s.hints = s.hints || [];
    Game.session = s;
    derive();
    save();
    return s;
  };
  function fresh() {
    var set = Game.settings, s = { type: set.type, cadence: set.cadence, region: set.region, guesses: [], hints: [], done: null };
    if (set.cadence === 'learn') {
      s.target = null;
    } else if (set.cadence === 'route') {
      var old = Game.session && Game.session.cadence === 'route' ? Game.session : null;
      var r = pickRoute(set.region, old ? [old.a, old.b].sort().join('') : null);
      s.target = null; s.a = r[0]; s.b = r[1];
    } else if (set.cadence === 'daily') {
      s.date = LF.dateKey();
      s.target = Game.dailyTarget(set.type, set.region, s.date);
    } else {
      var d = drawFromBag(Game.deckType(), set.region);
      s.target = d.id; s.review = d.review;
    }
    return s;
  }
  Game.next = function () {
    if (Game.settings.cadence === 'daily') return Game.session;
    Game.session = fresh();
    derive(); save();
    return Game.session;
  };
  function derive() {
    var s = Game.session;
    if (s.cadence === 'route') {
      Game.far = 1;
      var fa = walk(s.region, s.a), fb = walk(s.region, s.b);
      routeInfo = { a: fa.d, b: fb.d, steps: fa.d[s.b], shortest: between(fa.prev, s.a, s.b) };
      s.guesses = s.guesses.filter(function (g) { return g.id !== s.a && g.id !== s.b; });
      return;
    }
    if (s.cadence === 'learn') {
      Game.far = 1;
      var inPool = {}, seen = {};
      LF.pools[s.region].forEach(function (id) { inPool[id] = 1; });
      s.guesses = s.guesses.filter(function (g) { var ok = inPool[g.id] && !seen[g.id]; seen[g.id] = 1; return ok; });
      return;
    }
    Game.far = LF.farthest(s.type, s.target, LF.pools[s.region]);
    // distances are recomputed, so a data update can never leave stale numbers behind
    s.guesses.forEach(function (g) { g.d = LF.distance(s.type, g.id, s.target); });
  }
  function save() { store.set(sessionKey(Game.session), Game.session); }

  /* ---------- route play ---------- */
  var routeInfo = null;
  // the fewest countries that have to be named, and how many guesses are allowed
  Game.routeNeed = function () { return routeInfo.steps - 1; };
  Game.routeLimit = function () { return Game.routeNeed() + 4; };
  Game.routeLeft = function () { return Math.max(0, Game.routeLimit() - Game.session.guesses.length); };
  Game.routeShortest = function () { return routeInfo.shortest.slice(); };
  // 'best': on a shortest way across. 'near': a small detour. 'off': no help.
  Game.routeKind = function (id) {
    var da = routeInfo.a[id], db = routeInfo.b[id];
    if (da == null || db == null) return 'off';
    return da + db === routeInfo.steps ? 'best' : da + db <= routeInfo.steps + 2 ? 'near' : 'off';
  };
  // The way across through the player's own guesses, or null if the ends are not joined yet.
  Game.routeMade = function () {
    var s = Game.session, allow = {};
    s.guesses.forEach(function (g) { allow[g.id] = 1; });
    allow[s.b] = 1;
    var w = walk(s.region, s.a, allow);
    return s.b in w.d ? between(w.prev, s.a, s.b) : null;
  };
  // The guesses joined to the start or the end, border to border, through other guesses.
  Game.routeLinked = function () {
    var s = Game.session, allow = {}, out = {};
    s.guesses.forEach(function (g) { allow[g.id] = 1; });
    [s.a, s.b].forEach(function (end) {
      var d = walk(s.region, end, allow).d;
      for (var id in d) if (id !== end) out[id] = 1;
    });
    return out;
  };
  Game.snapshot = function () { return { settings: Game.settings, session: Game.session }; };

  /* ---------- playing ---------- */
  Game.hasGuessed = function (id) {
    return Game.session.guesses.some(function (g) { return g.id === id; });
  };
  Game.guess = function (id) {
    var s = Game.session;
    if (s.done) return { error: 'done' };
    if (Game.pool().indexOf(id) < 0) return { error: 'outside' };
    if (s.cadence === 'route' && (id === s.a || id === s.b)) return { error: 'endpoint' };
    if (Game.hasGuessed(id)) return { error: 'repeat' };
    if (s.cadence === 'route') {
      s.guesses.push({ id: id });
      if (Game.routeMade()) s.done = 'won';
      else if (s.guesses.length >= Game.routeLimit()) { s.done = 'revealed'; s.out = true; }
      save();
      return { id: id, hit: false, route: true, kind: Game.routeKind(id), complete: !!s.done };
    }
    if (s.cadence === 'learn') {
      s.guesses.push({ id: id });
      if (s.guesses.length >= Game.pool().length) s.done = 'won';
      save();
      return { id: id, hit: false, learn: true, complete: !!s.done };
    }
    var d = LF.distance(s.type, id, s.target), prev = s.guesses[s.guesses.length - 1];
    var bestBefore = s.guesses.reduce(function (m, g) { return Math.min(m, g.d); }, Infinity);
    s.guesses.push({ id: id, d: d });
    var out = { id: id, d: d, hit: id === s.target, closest: d < bestBefore, trend: null };
    if (prev) out.trend = d < prev.d ? 'warmer' : d > prev.d ? 'colder' : 'same';
    if (out.hit) finish('won');
    save();
    return out;
  };
  Game.reveal = function () {
    if (Game.session.done) return;
    if (!Game.session.target) Game.session.done = 'revealed';
    else finish('revealed');
    save();
  };
  // Learning: the places not named yet.
  Game.remaining = function () {
    return Game.pool().filter(function (id) { return !Game.hasGuessed(id); });
  };
  // Learning hint: the first letter of an unnamed place that borders a named one.
  Game.neighbourLetter = function (id) {
    var s = Game.session, c = LF.byId[id];
    if (s.cadence !== 'learn' || s.done || !c || Game.pool().indexOf(id) < 0 || Game.hasGuessed(id)) return null;
    var touches = (c.neighbors || []).some(function (n) { return Game.hasGuessed(n); });
    return touches ? LF.label(s.type, id).charAt(0).toUpperCase() : null;
  };
  Game.color = function (d) {
    return LF.heat(LF.closeness(d, Game.far), Game.settings.safe ? 'safe' : 'warm');
  };

  /* ---------- hints ---------- */
  Game.hintKinds = function () {
    var s = Game.session, kinds = [];
    if (!s.target || s.cadence === 'click') return kinds;   // click: the answer is already named
    if (LF.regionParts(s.region).length !== 1) kinds.push('continent');
    if (s.type === 'country') kinds.push('borders');
    kinds.push('letter');
    kinds.push(s.type === 'country' ? 'capital' : 'country');
    return kinds;
  };
  Game.HINT_NAMES = { continent: 'Continent', borders: 'Neighbours', letter: 'First letter', capital: 'Capital', country: 'Country' };
  Game.hintText = function (kind) {
    var s = Game.session, c = LF.byId[s.target];
    if (kind === 'continent') return 'It is in ' + c.continent + '.';
    if (kind === 'letter') return 'The name starts with ' + LF.label(s.type, c.id).charAt(0).toUpperCase() + '.';
    if (kind === 'capital') return 'Its capital is ' + c.capital.name + '.';
    if (kind === 'country') return 'It is the capital of ' + c.name + '.';
    if (kind === 'borders') {
      var n = (c.neighbors || []).length;
      return n === 0 ? 'It has no land borders.' : n === 1 ? 'It has a land border with 1 country.' : 'It has land borders with ' + n + ' countries.';
    }
    return '';
  };
  Game.useHint = function (kind) {
    var s = Game.session;
    if (s.done || s.hints.indexOf(kind) >= 0 || Game.hintKinds().indexOf(kind) < 0) return;
    s.hints.push(kind); save();
  };

  /* ---------- progress ---------- */
  function finish(how) {
    var s = Game.session;
    // another tab may already have finished this same game: count it once
    var stored = store.get(sessionKey(s), null);
    var counted = stored && stored.done && stored.target === s.target && stored.date === s.date;
    s.done = how;
    if (counted) return;
    var stats = store.get('stats', { modes: {}, places: {} });
    var key = modeKey(s), m = stats.modes[key] || (stats.modes[key] = { played: 0, won: 0, sum: 0, best: 0, streak: 0, maxStreak: 0, last: null });
    var n = s.guesses.length;
    m.played += 1;
    if (how === 'won') { m.won += 1; m.sum += n; m.best = m.best ? Math.min(m.best, n) : n; }
    if (s.cadence === 'daily') {
      if (how === 'won') {
        // the day before this puzzle's own date, even if it was finished after midnight
        var dp = s.date.split('-').map(Number), y = new Date(dp[0], dp[1] - 1, dp[2] - 1);
        m.streak = m.last === LF.dateKey(y) ? m.streak + 1 : 1;
        m.maxStreak = Math.max(m.maxStreak, m.streak);
        m.last = s.date;
      } else { m.streak = 0; }
    }
    var places = stats.places[s.type] || (stats.places[s.type] = {});
    var p = places[s.target] || (places[s.target] = { n: 0, won: 0, sum: 0 });
    p.n += 1;
    if (how === 'won') { p.won += 1; p.sum += n; }
    store.set('stats', stats);
    s.record = how === 'won' && m.best === n && m.won > 1;
    // a place returns once; a second miss waits for its normal turn, so the deck always moves on
    if (s.cadence === 'unlimited' && Game.settings.review && !s.review && (how === 'revealed' || n >= 8)) scheduleReview(s.type, s.region, s.target);
  }
  Game.stats = function () { return store.get('stats', { modes: {}, places: {} }); };
  Game.modeStats = function (key) {
    var m = Game.stats().modes[key || modeKey(Game.settings)];
    return m || { played: 0, won: 0, sum: 0, best: 0, streak: 0, maxStreak: 0, last: null };
  };
  // A daily streak only counts if it reached yesterday or today.
  Game.liveStreak = function (m) {
    if (!m.last) return 0;
    var y = new Date(); y.setDate(y.getDate() - 1);
    return m.last === LF.dateKey() || m.last === LF.dateKey(y) ? m.streak : 0;
  };
  // Places that have taken the most effort so far.
  Game.hardest = function (type, limit) {
    var places = Game.stats().places[type] || {}, rows = [];
    Object.keys(places).forEach(function (id) {
      var p = places[id];
      if (!LF.byId[id]) return;
      var misses = p.n - p.won, avg = p.won ? p.sum / p.won : 0;
      var score = misses * 12 + avg;
      if (misses > 0 || avg >= 6) rows.push({ id: id, misses: misses, avg: avg, score: score });
    });
    rows.sort(function (a, b) { return b.score - a.score; });
    return rows.slice(0, limit || 8);
  };
  Game.foundCount = function (type, region) {
    var places = Game.stats().places[type] || {};
    return LF.pools[region].filter(function (id) { return places[id] && places[id].won > 0; }).length;
  };

  Game.shareText = function () {
    var s = Game.session, n = s.guesses.length;
    var region = LF.regionName(s.region);
    var what = s.type === 'capital' ? 'capital' : 'country';
    if (s.cadence === 'route') {
      var ends = LF.byId[s.a].name + ' → ' + LF.byId[s.b].name;
      return 'Landfall route · ' + ends + '\n' + (s.done === 'won' ? 'Crossed in ' : 'Not crossed after ') + n + (n === 1 ? ' guess' : ' guesses') +
        ' (shortest: ' + Game.routeNeed() + ')';
    }
    if (s.cadence === 'learn') {
      return 'Landfall learning · ' + region + ' ' + (s.type === 'capital' ? 'capitals' : 'countries') +
        '\nNamed ' + n + ' of ' + LF.pools[s.region].length;
    }
    var head = 'Landfall ' + (s.cadence === 'daily' ? s.date : s.cadence === 'click' ? 'click' : 'practice') + ' · ' + region + ' ' + what;
    var line = s.done === 'won'
      ? 'Found in ' + n + (s.cadence === 'click' ? (n === 1 ? ' click' : ' clicks') : (n === 1 ? ' guess' : ' guesses'))
      : 'Not found after ' + n + (s.cadence === 'click' ? (n === 1 ? ' click' : ' clicks') : (n === 1 ? ' guess' : ' guesses'));
    if (s.hints.length) line += ', ' + s.hints.length + (s.hints.length === 1 ? ' hint' : ' hints');
    var trail = s.guesses.slice(0, 12).map(function (g) {
      return g.id === s.target ? '🎯' : LF.fmtDist(g.d, Game.settings.miles);
    }).join(' → ');
    if (s.guesses.length > 12) trail += ' → …';
    return head + '\n' + line + (trail ? '\n' + trail : '');
  };
})(window.LF);
