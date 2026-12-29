/* Landfall globe: an orthographic canvas globe drawn with d3-geo.
   LF.globe.init(canvas, handlers) then LF.globe.set({...}) whenever the game changes. */
(function (LF) {
  'use strict';
  var G = LF.globe = {};
  var canvas, ctx, proj, path, dpr = 1, W = 0, H = 0, R = 100;
  var rot = [-15, -20, 0], zoom = 1, MINZ = 0.85, MAXZ = 14;
  var graticule = d3.geoGraticule10();
  var handlers = {};
  var colors = {};
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var anim = null, needs = false, pulseStart = 0;

  // What the game wants shown.
  var view = {
    type: 'country',      // or 'capital'
    pool: null,           // {id: true} for places in play
    region: 'world',
    fills: {},            // id -> css colour of a guessed place
    found: null,          // id of the answer once revealed
    labels: false,        // write names beside guessed places
    names: {},            // id -> label text
    blank: false,         // a bare globe: no land or borders, only the filled places
    noBorders: false      // land and coast, but no lines between countries
  };

  G.init = function (el, h) {
    canvas = el; ctx = canvas.getContext('2d'); handlers = h || {};
    proj = d3.geoOrthographic().clipAngle(90).precision(0.4);
    path = d3.geoPath(proj, ctx);
    readColors();
    resize();
    if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas.parentNode);
    window.addEventListener('resize', resize);
    bindPointer();
    bindKeys();
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', function () { readColors(); draw(); });
    new MutationObserver(function () { readColors(); draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
  };

  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    ['sea', 'sea-edge', 'land', 'land-off', 'border', 'grat', 'ink', 'page', 'accent', 'halo', 'found'].forEach(function (k) {
      colors[k] = cs.getPropertyValue('--' + k).trim();
    });
    if (!colors.found) colors.found = colors.accent;
    colors.font = cs.getPropertyValue('--font-body').trim() || 'sans-serif';
  }
  G.refreshColors = function () { readColors(); draw(); };

  function resize() {
    var box = canvas.parentNode.getBoundingClientRect();
    if (!box.width || !box.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = box.width; H = box.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    R = Math.max(60, Math.min(W, H) / 2 - 22);
    draw();
  }

  G.set = function (patch) {
    for (var k in patch) view[k] = patch[k];
    draw();
  };

  /* ---------- fast orthographic drawing ----------
     d3's general sphere clipping costs tens of milliseconds a frame on this much
     coastline. An orthographic globe only needs each vertex turned and dropped
     onto the screen, with the hidden part of a shape run along the edge of the disc. */
  var RADIAN = Math.PI / 180, shapeCache = {}, M = { c0: 1, s0: 0, cp: 1, sp: 0, cx: 0, cy: 0, s: 1 };
  function toXYZ(ring) {
    var a = new Float32Array(ring.length * 3);
    for (var i = 0; i < ring.length; i++) {
      var lon = ring[i][0] * RADIAN, lat = ring[i][1] * RADIAN, cl = Math.cos(lat);
      a[i * 3] = cl * Math.cos(lon); a[i * 3 + 1] = cl * Math.sin(lon); a[i * 3 + 2] = Math.sin(lat);
    }
    return a;
  }
  // A ring also carries a bounding cap and a polygon of its smaller side, used to
  // tell when the point opposite the camera lies inside it (see traceRing).
  function toRing(ring) {
    var a = toXYZ(ring), n = ring.length, sx = 0, sy = 0, sz = 0, i;
    for (i = 0; i < n; i++) { sx += a[i * 3]; sy += a[i * 3 + 1]; sz += a[i * 3 + 2]; }
    var len = Math.sqrt(sx * sx + sy * sy + sz * sz), minDot = 1;
    if (len < 1e-9) { a.cap = [0, 0, 1, -2]; }
    else {
      sx /= len; sy /= len; sz /= len;
      for (i = 0; i < n; i++) { var d = a[i * 3] * sx + a[i * 3 + 1] * sy + a[i * 3 + 2] * sz; if (d < minDot) minDot = d; }
      a.cap = [sx, sy, sz, minDot - 1e-6];
    }
    if (minDot < 0.9995) {                       // only shapes wider than about 2 degrees can matter
      var poly = { type: 'Polygon', coordinates: [ring] };
      if (d3.geoArea(poly) > 2 * Math.PI) poly = { type: 'Polygon', coordinates: [ring.slice().reverse()] };
      a.poly = poly;
    }
    return a;
  }
  function ringsOf(geom) {
    var out = [];
    if (!geom) return out;
    if (geom.type === 'Feature') return ringsOf(geom.geometry);
    if (geom.type === 'Polygon') geom.coordinates.forEach(function (r) { out.push(toRing(r)); });
    else if (geom.type === 'MultiPolygon') geom.coordinates.forEach(function (poly) { poly.forEach(function (r) { out.push(toRing(r)); }); });
    return out;
  }
  // Border lines, minus the artificial seams along the 180th meridian and at the poles.
  function linesOf(geom) {
    var out = [];
    geom.coordinates.forEach(function (line) {
      var run = [];
      for (var i = 0; i < line.length; i++) {
        var p = line[i], q = line[i - 1];
        var seam = q && ((Math.abs(p[0]) > 179.99 && Math.abs(q[0]) > 179.99) || (Math.abs(p[1]) > 89.9 && Math.abs(q[1]) > 89.9));
        if (seam) { if (run.length > 1) out.push(toXYZ(run)); run = []; }
        run.push(p);
      }
      if (run.length > 1) out.push(toXYZ(run));
    });
    return out;
  }
  function shape(key, make) { return shapeCache[key] || (shapeCache[key] = make()); }
  function setMatrix(cx, cy, s) {
    var lon0 = -rot[0] * RADIAN, lat0 = -rot[1] * RADIAN;
    M.c0 = Math.cos(lon0); M.s0 = Math.sin(lon0); M.cp = Math.cos(lat0); M.sp = Math.sin(lat0);
    M.cx = cx; M.cy = cy; M.s = s;
    // the point on the far side, directly opposite the camera
    M.anti = [-rot[0] + 180, rot[1]];
    var al = M.anti[0] * RADIAN, ap = M.anti[1] * RADIAN;
    M.ax = Math.cos(ap) * Math.cos(al); M.ay = Math.cos(ap) * Math.sin(al); M.az = Math.sin(ap);
  }
  var lastAng = null, started = false;
  // screen box of whatever has been traced since resetBox()
  var bx0 = 0, by0 = 0, bx1 = 0, by1 = 0;
  function resetBox() { bx0 = by0 = Infinity; bx1 = by1 = -Infinity; }
  function box(X, Y) { if (X < bx0) bx0 = X; if (X > bx1) bx1 = X; if (Y < by0) by0 = Y; if (Y > by1) by1 = Y; }
  function limbTo(ex, ey) {
    var ang = Math.atan2(-ey, ex), X = M.cx + M.s * ex, Y = M.cy - M.s * ey;
    box(X, Y);
    if (!started) { ctx.moveTo(X, Y); started = true; }
    else if (lastAng !== null) {
      var d = ang - lastAng;
      if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
      if (d > 0.1 || d < -0.1) ctx.arc(M.cx, M.cy, M.s, lastAng, ang, d < 0); else ctx.lineTo(X, Y);
    } else ctx.lineTo(X, Y);
    lastAng = ang;
  }
  function traceRing(a) {
    var n = a.length / 3, c0 = M.c0, s0 = M.s0, cp = M.cp, sp = M.sp, i, w, any = false;
    for (i = 0; i < n; i++) {
      w = a[i * 3] * c0 + a[i * 3 + 1] * s0;
      if (sp * a[i * 3 + 2] + cp * w > 0) { any = true; break; }
    }
    if (!any) return;
    // Hidden vertices are pushed out to the rim, which fills the side of the ring
    // away from the far point. If the land itself holds the far point, flip the disc.
    var cap = a.cap;
    if (a.poly && M.ax * cap[0] + M.ay * cap[1] + M.az * cap[2] > cap[3] && d3.geoContains(a.poly, M.anti)) {
      ctx.moveTo(M.cx + M.s, M.cy); ctx.arc(M.cx, M.cy, M.s, 0, 2 * Math.PI);
    }
    var px = 0, py = 0, pz = 0, pv = false, x, y, z, v, t, ix, iy, L;
    started = false; lastAng = null;
    for (i = 0; i < n; i++) {
      w = a[i * 3] * c0 + a[i * 3 + 1] * s0;
      x = a[i * 3 + 1] * c0 - a[i * 3] * s0;
      y = cp * a[i * 3 + 2] - sp * w;
      z = sp * a[i * 3 + 2] + cp * w;
      v = z >= 0;
      if (i > 0 && v !== pv) {            // the edge crosses the rim of the disc
        t = pz / (pz - z); ix = px + t * (x - px); iy = py + t * (y - py);
        L = Math.sqrt(ix * ix + iy * iy) || 1;
        limbTo(ix / L, iy / L);
      }
      if (v) {
        var VX = M.cx + M.s * x, VY = M.cy - M.s * y;
        box(VX, VY);
        if (!started) { ctx.moveTo(VX, VY); started = true; }
        else ctx.lineTo(VX, VY);
        lastAng = null;
      } else {
        L = Math.sqrt(x * x + y * y);
        if (L > 1e-6) limbTo(x / L, y / L);
      }
      px = x; py = y; pz = z; pv = v;
    }
    // no closePath: fill closes each ring itself, and closePath is very slow on a path this long
  }
  function fillShape(rings, color) {
    ctx.beginPath();
    for (var i = 0; i < rings.length; i++) traceRing(rings[i]);
    ctx.fillStyle = color; ctx.fill('evenodd');
  }
  function traceLine(a) {
    var n = a.length / 3, c0 = M.c0, s0 = M.s0, cp = M.cp, sp = M.sp, pen = false;
    for (var i = 0; i < n; i++) {
      var w = a[i * 3] * c0 + a[i * 3 + 1] * s0, z = sp * a[i * 3 + 2] + cp * w;
      if (z < 0) { pen = false; continue; }
      var X = M.cx + M.s * (a[i * 3 + 1] * c0 - a[i * 3] * s0), Y = M.cy - M.s * (cp * a[i * 3 + 2] - sp * w);
      if (pen) ctx.lineTo(X, Y); else { ctx.moveTo(X, Y); pen = true; }
    }
  }
  // A country's rings, each marked as part of the main landmass or an outlying piece.
  function featRings(id) {
    return shape('f:' + id, function () {
      var f = LF.featById[id], rings = ringsOf(f), g = f.geometry, firsts = [], bb = LF.byId[id].bbox, any = false;
      if (g.type === 'Polygon') g.coordinates.forEach(function (r) { firsts.push(r[0]); });
      else g.coordinates.forEach(function (poly) { poly.forEach(function (r) { firsts.push(r[0]); }); });
      rings.forEach(function (r, i) {
        var p = firsts[i], m = 0.5;
        var inLon = !bb ? true : bb[0] <= bb[2] ? (p[0] >= bb[0] - m && p[0] <= bb[2] + m) : (p[0] >= bb[0] - m || p[0] <= bb[2] + m);
        r.main = !bb || (inLon && p[1] >= bb[1] - m && p[1] <= bb[3] + m);
        if (r.main) any = true;
      });
      if (!any) rings.forEach(function (r) { r.main = true; });
      return rings;
    });
  }

  function strokeFeature(id, color, width) {
    var rings = shape('f:' + id, function () { return ringsOf(LF.featById[id]); });
    ctx.beginPath();
    for (var i = 0; i < rings.length; i++) traceLine(rings[i]);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  }

  /* ---------- drawing ---------- */
  function draw() { if (!needs) { needs = true; requestAnimationFrame(render); } }

  function visible(pt) {
    var c = [-rot[0], -rot[1]];
    return d3.geoDistance(pt, c) < Math.PI / 2 - 0.02;
  }

  function render(now) {
    needs = false;
    if (!ctx || !W || !LF.features) return;
    var s = R * zoom, cx = W / 2, cy = H / 2;
    proj.scale(s).translate([cx, cy]).rotate(rot);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    setMatrix(cx, cy, s);

    // soft halo behind the globe
    var halo = ctx.createRadialGradient(cx, cy, s * 0.96, cx, cy, s * 1.12);
    halo.addColorStop(0, colors.halo); halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, s * 1.12, 0, 7); ctx.fill();

    // sea, lit from the upper left
    var sea = ctx.createRadialGradient(cx - s * 0.35, cy - s * 0.4, s * 0.1, cx, cy, s);
    sea.addColorStop(0, colors.sea); sea.addColorStop(1, colors['sea-edge']);
    ctx.beginPath(); ctx.arc(cx, cy, s, 0, 7); ctx.fillStyle = sea; ctx.fill();

    ctx.beginPath(); path(graticule); ctx.strokeStyle = colors.grat; ctx.lineWidth = 0.6; ctx.stroke();

    // all land in the muted colour, then the region in play on top
    var pool = view.pool, fills = view.fills, i;
    var region = view.region || 'world';
    if (!view.blank) {
      fillShape(shape('all', function () { return ringsOf(LF.landAll); }), colors['land-off']);
      fillShape(shape('r:' + region, function () { return ringsOf(LF.regionLand(region)); }), colors.land);
    }
    for (var id in fills) {
      if (id === view.found || !LF.featById[id]) continue;
      ctx.globalAlpha = view.type === 'capital' ? 0.55 : 1;
      fillShape(featRings(id), fills[id]);
    }
    ctx.globalAlpha = 1;
    if (view.found && LF.featById[view.found]) {
      ctx.globalAlpha = view.type === 'capital' ? 0.45 : 1;
      fillShape(featRings(view.found), colors.found); ctx.globalAlpha = 1;
    }

    // coast and borders, each line once
    if (view.blank) {
      // a bare globe: just an outline round each place that is filled
      for (var oid in fills) if (LF.featById[oid]) strokeFeature(oid, colors.ink, 1.1);
    } else if (view.noBorders) {
      // coast only, and an outline round each place already picked
      var coast = shape('coast', function () {
        var rings = [];
        LF.landAll.coordinates.forEach(function (poly) { poly.forEach(function (r) { rings.push(r); }); });
        return linesOf({ coordinates: rings });
      });
      ctx.beginPath();
      for (i = 0; i < coast.length; i++) traceLine(coast[i]);
      ctx.strokeStyle = colors.border; ctx.lineWidth = Math.min(1.1, 0.45 + zoom * 0.08); ctx.stroke();
      for (var nid in fills) if (LF.featById[nid]) strokeFeature(nid, colors.ink, 0.9);
    } else {
      var lines = shape('lines', function () { return linesOf(LF.lines); });
      ctx.beginPath();
      for (i = 0; i < lines.length; i++) traceLine(lines[i]);
      ctx.strokeStyle = colors.border; ctx.lineWidth = Math.min(1.1, 0.45 + zoom * 0.08); ctx.stroke();
    }

    // small states get a marker so they can be seen
    for (i = 0; i < LF.countries.length; i++) {
      var c = LF.countries[i];
      if (!c.tiny || view.type === 'capital') continue;
      if (pool && !pool[c.id]) continue;
      if (view.blank && !fills[c.id]) continue;
      if (!visible(c.centroid)) continue;
      var p = proj(c.centroid), isFound = c.id === view.found, fill = fills[c.id];
      var areaPx = Math.sqrt(c.area || 1) / 6371 * s;       // rough on-screen size
      if (areaPx > 16 && !isFound) continue;                 // zoomed in far enough to see the shape
      var rr = fill || isFound ? 5 : 3;
      ctx.beginPath(); ctx.arc(p[0], p[1], rr, 0, 7);
      ctx.fillStyle = isFound ? colors.found : (fill || colors.land);
      ctx.fill(); ctx.strokeStyle = colors.ink; ctx.lineWidth = fill || isFound ? 1.4 : 0.8; ctx.stroke();
    }

    // capitals mode: a dot for every capital in play
    if (view.type === 'capital') {
      for (i = 0; i < LF.countries.length; i++) {
        var k = LF.countries[i];
        if (pool && !pool[k.id]) continue;
        if (!visible(k.cap)) continue;
        var q = proj(k.cap), kf = fills[k.id], kFound = k.id === view.found;
        ctx.beginPath(); ctx.arc(q[0], q[1], kf || kFound ? 5.5 : 2.2, 0, 7);
        if (kf || kFound) {
          ctx.fillStyle = kFound ? colors.found : kf; ctx.fill();
          ctx.strokeStyle = colors.ink; ctx.lineWidth = 1.4; ctx.stroke();
        } else {
          ctx.fillStyle = colors.ink; ctx.globalAlpha = 0.45; ctx.fill(); ctx.globalAlpha = 1;
        }
      }
    }

    // the answer: outline plus a ring that pulses a few times
    if (view.found) {
      var fpt = LF.point(view.type, view.found);
      if (LF.featById[view.found]) {
        strokeFeature(view.found, colors.ink, 1.6);
      }
      var t = reduceMotion ? 1 : Math.min(1, ((now || performance.now()) - pulseStart) / 2400);
      var phase = (t * 3) % 1;
      if (t < 1) { ring(fpt, 10 + phase * 26, colors.found, 3 * (1 - phase)); draw(); }
      ring(fpt, 10, colors.found, 2.5);
    }

    // names beside guessed places
    if (view.labels) {
      ctx.font = '600 12px ' + colors.font; ctx.textBaseline = 'middle';
      var done = [];
      var ids = Object.keys(fills); if (view.found && ids.indexOf(view.found) < 0) ids.push(view.found);
      ids.forEach(function (lid) {
        var pt = LF.point(view.type, lid);
        if (!visible(pt)) return;
        var xy = proj(pt), text = view.names[lid] || '';
        var w = ctx.measureText(text).width, x = xy[0] + 8, y = xy[1];
        for (var j = 0; j < done.length; j++) {
          if (Math.abs(done[j][1] - y) < 13 && x < done[j][0] + done[j][2] && x + w > done[j][0]) return;
        }
        done.push([x, y, w]);
        ctx.lineWidth = 3; ctx.strokeStyle = colors.page; ctx.strokeText(text, x, y);
        ctx.fillStyle = colors.ink; ctx.fillText(text, x, y);
      });
    }

    // edge of the sphere, with a little shading at the limb
    var limb = ctx.createRadialGradient(cx, cy, s * 0.72, cx, cy, s);
    limb.addColorStop(0, 'rgba(0,0,0,0)'); limb.addColorStop(1, 'rgba(10,25,35,0.16)');
    ctx.beginPath(); ctx.arc(cx, cy, s, 0, 7); ctx.fillStyle = limb; ctx.fill();
    ctx.strokeStyle = colors.ink; ctx.lineWidth = 1.5; ctx.stroke();

    if (handlers.onView) handlers.onView(-rot[0], -rot[1], zoom);
  }

  function ring(pt, radius, color, width) {
    if (!visible(pt) || width <= 0) return;
    var p = proj(pt);
    ctx.beginPath(); ctx.arc(p[0], p[1], radius, 0, 7);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  }

  G.renderNow = function () { render(performance.now()); };
  G.pulse = function () { pulseStart = performance.now(); draw(); };

  /* ---------- camera ---------- */
  function clampRot() {
    rot[1] = Math.max(-89, Math.min(89, rot[1]));
    rot[0] = ((rot[0] + 180) % 360 + 360) % 360 - 180;
  }
  G.zoomBy = function (factor) { G.flyTo(null, Math.max(MINZ, Math.min(MAXZ, zoom * factor)), 220); };

  // Turn to a [lon, lat] point (or keep the centre if null) and ease to a zoom level.
  G.flyTo = function (pt, z, ms) {
    var from = [-rot[0], -rot[1]], to = pt || from;
    var z0 = zoom, z1 = z == null ? zoom : Math.max(MINZ, Math.min(MAXZ, z));
    to = [to[0], Math.max(-80, Math.min(80, to[1]))];
    if (reduceMotion || ms === 0) { rot = [-to[0], -to[1], 0]; zoom = z1; clampRot(); anim = null; draw(); return; }
    var along = d3.geoInterpolate(from, to), start = performance.now(), dur = ms || 750;
    var far = d3.geoDistance(from, to);
    var token = anim = {};
    (function step(now) {
      if (anim !== token) return;
      var t = Math.min(1, (now - start) / dur), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      var p = along(e);
      rot = [-p[0], -p[1], 0];
      // long trips pull back a little on the way
      var dip = far > 0.6 ? Math.sin(Math.PI * e) * Math.min(0.35, far / 6) : 0;
      zoom = (z0 + (z1 - z0) * e) * (1 - dip);
      if (zoom < MINZ) zoom = MINZ;
      clampRot(); draw();
      if (t < 1) requestAnimationFrame(step); else anim = null;
    })(start);
  };
  G.zoomFor = function (id) {
    var c = LF.byId[id], span = Math.sqrt(Math.max(c.area || 1, 400)) / 6371;   // radians, roughly
    return Math.max(1.5, Math.min(9, 0.55 / span));
  };
  G.getZoom = function () { return zoom; };

  /* ---------- picking ---------- */
  function pick(x, y) {
    var s = R * zoom;
    if (Math.hypot(x - W / 2, y - H / 2) > s) return null;
    var ll = proj.invert([x, y]);
    if (!ll) return null;
    var pool = view.pool, best = null, bestD = 14, i, c, p, d;
    if (view.type === 'capital') {
      for (i = 0; i < LF.countries.length; i++) {
        c = LF.countries[i];
        if ((pool && !pool[c.id]) || !visible(c.cap)) continue;
        p = proj(c.cap); d = Math.hypot(p[0] - x, p[1] - y);
        if (d < bestD) { bestD = d; best = c.id; }
      }
      if (best) return best;
    } else {
      for (i = 0; i < LF.countries.length; i++) {
        c = LF.countries[i];
        if (!c.tiny || (pool && !pool[c.id]) || !visible(c.centroid)) continue;
        p = proj(c.centroid); d = Math.hypot(p[0] - x, p[1] - y);
        if (d < bestD) { bestD = d; best = c.id; }
      }
      if (best && bestD < 9) return best;
    }
    for (i = 0; i < LF.features.length; i++) {
      var f = LF.features[i];
      if (pool && !pool[f.id]) continue;
      if (d3.geoContains(f, ll)) return f.id;
    }
    return best;
  }

  /* ---------- input ---------- */
  function bindPointer() {
    var pts = {}, moved = 0, last = null, pinch0 = 0, zoom0 = 1, vel = [0, 0], lastT = 0, hoverT = 0;
    function count() { return Object.keys(pts).length; }
    function local(e) { var b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }

    canvas.addEventListener('pointerdown', function (e) {
      anim = null;
      pts[e.pointerId] = local(e);
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
      if (count() === 1) { moved = 0; last = pts[e.pointerId]; vel = [0, 0]; lastT = performance.now(); }
      if (count() === 2) { var a = Object.values(pts); pinch0 = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); zoom0 = zoom; moved = 99; }
      canvas.classList.add('dragging');
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = local(e);
      if (!pts[e.pointerId]) {
        var now = performance.now();
        if (e.pointerType === 'mouse' && handlers.onHover && now - hoverT > 40) { hoverT = now; handlers.onHover(pick(p[0], p[1]), p[0], p[1]); }
        return;
      }
      pts[e.pointerId] = p;
      if (count() === 2) {
        var a = Object.values(pts), dist = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]);
        if (pinch0 > 0) { zoom = Math.max(MINZ, Math.min(MAXZ, zoom0 * dist / pinch0)); draw(); }
        return;
      }
      var dx = p[0] - last[0], dy = p[1] - last[1];
      moved += Math.abs(dx) + Math.abs(dy);
      var k = 180 / (Math.PI * R * zoom), t = performance.now(), dt = Math.max(1, t - lastT);
      rot[0] += dx * k; rot[1] -= dy * k; clampRot();
      vel = [dx * k / dt, -dy * k / dt]; lastT = t; last = p;
      if (handlers.onHover) handlers.onHover(null);
      draw();
    });
    function up(e) {
      if (!pts[e.pointerId]) return;
      var p = pts[e.pointerId];
      delete pts[e.pointerId];
      if (count() === 1) { last = Object.values(pts)[0]; moved = 99; }
      if (count() > 0) return;
      canvas.classList.remove('dragging');
      if (moved < 6) { if (handlers.onPick) handlers.onPick(pick(p[0], p[1])); return; }   // a plain tap picks a place
      if (reduceMotion || performance.now() - lastT > 60) return;
      var token = anim = {}, prev = performance.now();
      (function glide(now) {
        if (anim !== token) return;
        var dt = Math.min(40, now - prev); prev = now;
        rot[0] += vel[0] * dt; rot[1] += vel[1] * dt; clampRot();
        vel[0] *= Math.pow(0.994, dt); vel[1] *= Math.pow(0.994, dt);
        draw();
        if (Math.abs(vel[0]) + Math.abs(vel[1]) > 0.004) requestAnimationFrame(glide); else anim = null;
      })(prev);
    }
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', function () { if (handlers.onHover) handlers.onHover(null); });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      anim = null;
      zoom = Math.max(MINZ, Math.min(MAXZ, zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016))));
      draw();
    }, { passive: false });
  }

  function bindKeys() {
    canvas.addEventListener('keydown', function (e) {
      var step = 12 / zoom, hit = true;
      if (e.key === 'ArrowLeft') rot[0] += step;
      else if (e.key === 'ArrowRight') rot[0] -= step;
      else if (e.key === 'ArrowUp') rot[1] -= step;
      else if (e.key === 'ArrowDown') rot[1] += step;
      else if (e.key === '+' || e.key === '=') zoom = Math.min(MAXZ, zoom * 1.3);
      else if (e.key === '-' || e.key === '_') zoom = Math.max(MINZ, zoom / 1.3);
      else hit = false;
      if (hit) { e.preventDefault(); anim = null; clampRot(); draw(); }
    });
  }
})(window.LF);
