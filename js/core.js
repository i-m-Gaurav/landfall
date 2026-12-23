/* Landfall core: data loading, lookups, search, random numbers, storage, colours.
   Plain script, everything hangs off window.LF. */
window.LF = {};
(function (LF) {
  'use strict';

  LF.REGIONS = [
    { id: 'world', name: 'World', view: [15, 20, 1] },
    { id: 'Africa', name: 'Africa', view: [18, 2, 1.55] },
    { id: 'Asia', name: 'Asia', view: [88, 30, 1.35] },
    { id: 'Europe', name: 'Europe', view: [14, 53, 2.6] },
    { id: 'North America', name: 'North America', view: [-95, 38, 1.5] },
    { id: 'South America', name: 'South America', view: [-60, -20, 1.7] },
    { id: 'Oceania', name: 'Oceania', view: [158, -18, 1.7] }
  ];

  /* ---------- text ---------- */
  var ODD = { 'ø': 'o', 'ð': 'd', 'þ': 'th', 'ł': 'l', 'ı': 'i', 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'đ': 'd', 'ə': 'a', 'ħ': 'h', 'ʻ': '', '’': '', "'": '' };
  LF.norm = function (s) {
    return String(s).toLowerCase()
      .replace(/[øðþłıæœßđəħʻ’']/g, function (c) { return ODD[c]; })
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ').replace(/\bsaint\b/g, 'st')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  };
  LF.esc = function (s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  };

  /* ---------- data ---------- */
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  function getJSON(name) {
    return fetch('data/' + name + '.json').then(function (r) {
      if (!r.ok) throw new Error(name + ' ' + r.status);
      return r.json();
    });
  }

  LF.load = async function () {
    var raw = null;
    if (location.protocol !== 'file:') {
      try {
        var parts = await Promise.all([getJSON('countries'), getJSON('world.topo'), getJSON('dist')]);
        raw = { countries: parts[0], topo: parts[1], dist: parts[2] };
      } catch (e) { raw = null; }
    }
    if (!raw) { await loadScript('data/data.js'); raw = window.ATLAS; }
    if (!raw || !raw.countries) throw new Error('The map data is missing.');

    LF.countries = raw.countries;
    LF.byId = {};
    LF.countries.forEach(function (c) { LF.byId[c.id] = c; });

    // distance matrix, indexed by its own id order
    LF.dist = raw.dist;
    LF.distIndex = {};
    raw.dist.ids.forEach(function (id, i) { LF.distIndex[id] = i; });

    var topo = raw.topo;
    var fc = topojson.feature(topo, topo.objects.countries);
    LF.features = [];
    LF.featById = {};
    fc.features.forEach(function (f) {
      var id = f.id || (f.properties && f.properties.id);
      if (!LF.byId[id]) return;
      f.id = id;
      LF.features.push(f);
      LF.featById[id] = f;
    });
    LF.territories = topo.objects.territories ? topojson.feature(topo, topo.objects.territories) : { type: 'FeatureCollection', features: [] };
    // Merged shapes, so the globe fills land in two passes and strokes every border once.
    LF.topo = topo;
    LF.lines = topojson.mesh(topo);
    var terr = topo.objects.territories ? topo.objects.territories.geometries : [];
    LF.landAll = topojson.merge(topo, topo.objects.countries.geometries.concat(terr));
    LF.landCache = {};

    // search keys
    LF.countries.forEach(function (c) {
      c.keys = { country: keysFor(c.name, c.alt), capital: keysFor(c.capital.name, c.capital.alt) };
      c.cap = [c.capital.lon, c.capital.lat];
    });
    LF.pools = {};
    LF.REGIONS.forEach(function (r) {
      LF.pools[r.id] = LF.countries.filter(function (c) { return r.id === 'world' || c.continent === r.id; })
        .map(function (c) { return c.id; });
    });
  };

  /* ---------- regions, one continent or several ----------
     A region is 'world', one continent ('Africa'), or several joined with '+'
     ('Africa+Asia'), always in the order of LF.REGIONS so each mix has one key. */
  var CONTINENTS = LF.REGIONS.slice(1).map(function (r) { return r.id; });
  var viewCache = {};
  LF.regionParts = function (key) {
    return key === 'world' ? [] : String(key).split('+');
  };
  LF.regionKey = function (parts) {
    var picked = CONTINENTS.filter(function (id) { return parts.indexOf(id) >= 0; });
    return !picked.length || picked.length === CONTINENTS.length ? 'world' : picked.join('+');
  };
  // Make a region ready to play and return its key, or null if it is not a real one.
  LF.useRegion = function (key) {
    if (key === 'world') return key;
    var parts = LF.regionParts(key);
    if (!parts.length || parts.some(function (id) { return CONTINENTS.indexOf(id) < 0; })) return null;
    key = LF.regionKey(parts);
    if (!LF.pools[key]) {
      LF.pools[key] = LF.countries.filter(function (c) { return parts.indexOf(c.continent) >= 0; })
        .map(function (c) { return c.id; });
    }
    return key;
  };
  // 'World', 'Africa', 'Africa and Asia', 'Africa, Asia and Europe'
  LF.regionName = function (key) {
    var parts = LF.regionParts(key);
    if (!parts.length) return 'World';
    if (parts.length === 1) return parts[0];
    return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
  };
  // Where to point the globe: [lon, lat, zoom].
  LF.regionView = function (key) {
    var one = LF.REGIONS.filter(function (r) { return r.id === key; })[0];
    if (one) return one.view;
    if (!viewCache[key]) {
      var c = d3.geoCentroid(LF.regionLand(key)), reach = 0;
      LF.pools[key].forEach(function (id) { reach = Math.max(reach, d3.geoDistance(c, LF.byId[id].cap)); });
      viewCache[key] = isFinite(c[0]) && isFinite(c[1]) && reach > 0
        ? [c[0], c[1], Math.max(1, Math.min(2.6, 0.9 / reach))]
        : LF.REGIONS[0].view;
    }
    return viewCache[key];
  };


  function keysFor(name, alt) {
    var seen = {}, out = [];
    [name].concat(alt || []).forEach(function (n) {
      var k = LF.norm(n);
      if (k && !seen[k]) { seen[k] = 1; out.push(k); }
      var noThe = k.replace(/^the /, '');
      if (noThe && !seen[noThe]) { seen[noThe] = 1; out.push(noThe); }
    });
    return out;
  }

  // All the land of one region as a single shape.
  LF.regionLand = function (region) {
    if (!LF.landCache[region]) {
      var inPool = {};
      LF.pools[region].forEach(function (id) { inPool[id] = 1; });
      LF.landCache[region] = topojson.merge(LF.topo, LF.topo.objects.countries.geometries.filter(function (g) { return inPool[g.id]; }));
    }
    return LF.landCache[region];
  };

  LF.label = function (type, id) {
    var c = LF.byId[id];
    return type === 'capital' ? c.capital.name : c.name;
  };
  LF.point = function (type, id) {
    var c = LF.byId[id];
    return type === 'capital' ? c.cap : c.centroid;
  };

  /* ---------- geometry ---------- */
  var RAD = Math.PI / 180, EARTH = 6371.0088;
  LF.haversine = function (a, b) {
    var dLat = (b[1] - a[1]) * RAD, dLon = (b[0] - a[0]) * RAD;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  // Countries: nearest edge to nearest edge (precomputed). Capitals: city to city.
  LF.distance = function (type, a, b) {
    if (a === b) return 0;
    if (type === 'capital') return Math.round(LF.haversine(LF.byId[a].cap, LF.byId[b].cap));
    var n = LF.dist.ids.length;
    return LF.dist.km[LF.distIndex[a] * n + LF.distIndex[b]];
  };
  // The farthest any place in the pool is from the target: the pale end of the colour scale.
  LF.farthest = function (type, target, pool) {
    var m = 1;
    pool.forEach(function (id) { var d = LF.distance(type, id, target); if (d > m) m = d; });
    return m;
  };
  LF.closeness = function (d, far) {
    var t = 1 - Math.pow(Math.min(1, d / far), 0.62);
    return Math.max(0, Math.min(1, t));
  };

  /* ---------- search ---------- */
  LF.search = function (type, pool, query, limit) {
    var q = LF.norm(query);
    if (!q) return [];
    var out = [];
    pool.forEach(function (id) {
      var c = LF.byId[id], keys = c.keys[type], best = 9;
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i], r;
        if (k === q) r = 0;
        else if (k.indexOf(q) === 0) r = 1;
        else if ((' ' + k).indexOf(' ' + q) >= 0) r = 2;
        else if (q.length >= 3 && k.indexOf(q) >= 0) r = 3;
        else continue;
        if (i > 0) r += 0.5;            // an alias ranks just under the main name
        if (r < best) best = r;
      }
      if (best < 9) out.push({ id: id, rank: best, label: LF.label(type, id) });
    });
    out.sort(function (a, b) { return a.rank - b.rank || a.label.localeCompare(b.label); });
    return out.slice(0, limit || 8);
  };

  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur[0] = i; var rowMin = i;
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > max) return max + 1;
      var prev2 = prev; prev = cur; cur = [];
    }
    return prev[b.length];
  }
  // Nearest spelling, for "did you mean". Returns an id or null.
  LF.nearestSpelling = function (type, pool, query) {
    var q = LF.norm(query);
    if (q.length < 4) return null;
    var max = q.length >= 8 ? 2 : 1, best = null, bestD = max + 1;
    pool.forEach(function (id) {
      LF.byId[id].keys[type].forEach(function (k) {
        var d = lev(q, k, max);
        if (d < bestD) { bestD = d; best = id; }
      });
    });
    return best;
  };
  // Which mode's list a typed name belongs to, to explain a miss ("that is a country, not a capital").
  LF.exactIn = function (type, query) {
    var q = LF.norm(query), hit = null;
    LF.countries.some(function (c) { if (c.keys[type].indexOf(q) >= 0) { hit = c.id; return true; } return false; });
    return hit;
  };

  /* ---------- random ---------- */
  // Uniform integer in [0, n) from the browser's cryptographic source, with
  // rejection sampling so that no value is favoured.
  LF.randInt = function (n) {
    if (n <= 1) return 0;
    var c = window.crypto || window.msCrypto;
    if (!c || !c.getRandomValues) return Math.floor(Math.random() * n);
    var limit = Math.floor(4294967296 / n) * n, buf = new Uint32Array(1);
    do { c.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % n;
  };
  LF.shuffle = function (arr, randInt) {
    var a = arr.slice(), r = randInt || LF.randInt;
    for (var i = a.length - 1; i > 0; i--) {
      var j = r(i + 1), t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  };
  // Seeded generator for the daily puzzle, so everyone gets the same one.
  LF.seeded = function (seedText) {
    var h = 1779033703 ^ seedText.length;
    for (var i = 0; i < seedText.length; i++) {
      h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    var s = (h ^ (h >>> 16)) >>> 0;
    function next() {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return (t ^ (t >>> 14)) >>> 0;
    }
    return function (n) {
      var limit = Math.floor(4294967296 / n) * n, v;
      do { v = next(); } while (v >= limit);
      return v % n;
    };
  };

  /* ---------- dates ---------- */
  LF.dateKey = function (d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  LF.dayNumber = function (key) {
    var p = key.split('-').map(Number);
    return Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(2026, 0, 1)) / 86400000);
  };

  /* ---------- storage (one browser only; the game works without it) ---------- */
  var mem = {}, PREFIX = 'landfall.v1.';
  LF.store = {
    get: function (key, fallback) {
      try {
        var v = window.localStorage.getItem(PREFIX + key);
        if (v != null) return JSON.parse(v);
      } catch (e) { /* fall through */ }
      return key in mem ? mem[key] : fallback;
    },
    set: function (key, value) {
      mem[key] = value;
      try { window.localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) { /* kept in memory */ }
    },
    clear: function () {
      mem = {};
      try {
        var del = [];
        for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf(PREFIX) === 0) del.push(k); }
        del.forEach(function (k) { localStorage.removeItem(k); });
      } catch (e) { /* nothing stored */ }
    }
  };

  /* ---------- colours ---------- */
  // Both ramps run pale (far) to dark (near), so closeness also reads as lightness.
  LF.PALETTES = {
    warm: { stops: ['#fff6c2', '#fee08b', '#fdbb55', '#fb8d3c', '#f15a2a', '#d7252b', '#a80f3d', '#6d0a3a'], found: null },
    safe: { stops: ['#fde725', '#b5de2b', '#6ece58', '#35b779', '#1f9e89', '#26828e', '#31688e', '#3e4989', '#482878', '#440154'], found: '#ff4d8d' }
  };
  function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  LF.heat = function (t, palette) {
    var stops = LF.PALETTES[palette || 'warm'].stops;
    var x = Math.max(0, Math.min(1, t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
    var a = hex(stops[i]), b = hex(stops[i + 1]);
    return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * f) + ',' + Math.round(a[1] + (b[1] - a[1]) * f) + ',' + Math.round(a[2] + (b[2] - a[2]) * f) + ')';
  };
  LF.rampCSS = function (palette) {
    return 'linear-gradient(90deg,' + LF.PALETTES[palette || 'warm'].stops.join(',') + ')';
  };

  /* ---------- numbers ---------- */
  LF.fmtDist = function (km, miles) {
    var v = miles ? km * 0.621371 : km;
    return Math.round(v).toLocaleString('en') + (miles ? ' mi' : ' km');
  };
})(window.LF);
