// Validation report for the generated data. Usage: node tools/validate.mjs  (run after build-data.mjs)
import fs from 'fs'; import path from 'path'; import vm from 'vm'; import { fileURLToPath } from 'url';
import * as d3 from 'd3-geo'; import * as topoClient from 'topojson-client';
const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, '..', 'data'), RAW = path.join(HERE, 'raw'), TMP = path.join(HERE, 'build');
const J = f => JSON.parse(fs.readFileSync(f));
const C = J(path.join(OUT, 'countries.json')), topo = J(path.join(OUT, 'world.topo.json')), dist = J(path.join(OUT, 'dist.json'));
const info = J(path.join(TMP, 'build-info.json'));
const R = 6371.0088, RAD = Math.PI / 180, km = (a, b) => d3.geoDistance(a, b) * R;
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const byId = Object.fromEntries(C.map(c => [c.id, c])), N = C.length, ix = Object.fromEntries(dist.ids.map((d, i) => [d, i]));
const D = (a, b) => dist.km[ix[a] * N + ix[b]];

console.log('== 1. list / schema');
ok(N === 197, `197 playable (got ${N})`);
ok(new Set(C.map(c => c.id)).size === 197 && new Set(C.map(c => c.a3)).size === 197 && new Set(C.map(c => c.name)).size === 197, 'unique id / a3 / name');
ok(C.every(c => /^[A-Z]{2}$/.test(c.id) && /^[A-Z]{3}$/.test(c.a3)), 'id alpha-2, a3 alpha-3 format');
const CONTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'];
ok(C.every(c => CONTS.includes(c.continent)), 'continent in allowed set');
console.log('     per continent: ' + CONTS.map(k => `${k} ${C.filter(c => c.continent === k).length}`).join(', '));
ok(C.every(c => c.capital && c.capital.name && Number.isFinite(c.capital.lat) && Number.isFinite(c.capital.lon) && Array.isArray(c.capital.alt) && Array.isArray(c.alt)), 'every entry has capital name/lat/lon and alias arrays');
ok(C.every(c => c.centroid.length === 2 && c.bbox.length === 4 && c.area > 0 && typeof c.tiny === 'boolean' && Array.isArray(c.neighbors)), 'centroid/bbox/area/tiny/neighbors present');
ok(JSON.stringify(C.map(c => c.name)) === JSON.stringify(C.map(c => c.name).slice().sort((a, b) => a.normalize('NFD').replace(/[\u0300-\u036f]/g, '').localeCompare(b.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), 'en'))), 'sorted by name');
ok(JSON.stringify(dist.ids) === JSON.stringify(C.map(c => c.id)), 'dist.ids == countries.json order');
// alias collisions (same normalised string naming two different countries / capitals)
const nrm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
for (const [what, get] of [['country', c => [c.name, ...c.alt]], ['capital', c => [c.capital.name, ...c.capital.alt]]]) {
  const m = new Map(); for (const c of C) for (const s of new Set(get(c).map(nrm))) { if (!m.has(s)) m.set(s, []); m.get(s).push(c.id); }
  const col = [...m].filter(([, v]) => v.length > 1).map(([k, v]) => `"${k}"=${v.join('/')}`);
  console.log(`     ${what} name/alias collisions: ${col.join(', ') || 'none'}`);
}
const un = J(path.join(RAW, 'mledoze_countries.json'));
const unSet = new Set(un.filter(x => x.unMember && x.cca2 !== 'VA').map(x => x.cca2));
ok(unSet.size === 193 && [...unSet].every(x => byId[x]) && C.filter(c => !unSet.has(c.id)).map(c => c.id).sort().join() === 'PS,TW,VA,XK', '193 UN members (mledoze/countries unMember flag, minus its VA error) + PS, TW, VA, XK');

console.log('== 2. geometry (world.topo.json)');
const fc = topoClient.feature(topo, topo.objects.countries), ft = topoClient.feature(topo, topo.objects.territories);
ok(fc.features.length === 197 && fc.features.every(f => byId[f.id]) && new Set(fc.features.map(f => f.id)).size === 197, '197 country geometries with matching ids');
ok(ft.features.every(f => f.properties && f.properties.name), `territories all named (${ft.features.length})`);
console.log('     territories: ' + ft.features.map(f => f.properties.name).sort().join(', '));
const F = Object.fromEntries(fc.features.map(f => [f.id, f]));
const bad = [], ratios = [], centBad = [];
for (const c of C) {
  const f = F[c.id], a = d3.geoArea(f) * R * R;
  if (!(a > 0) || a > 2e7 || !f.geometry || !f.geometry.coordinates.length) bad.push(c.id);
  ratios.push([c.id, a / c.area]);
  if (!d3.geoContains(f, c.centroid)) centBad.push(c.id);
}
ok(bad.length === 0, 'every country has non-empty, correctly wound geometry ' + bad.join());
ratios.sort((a, b) => a[1] - b[1]);
console.log('     simplified-area / source-area: min ' + ratios.slice(0, 6).map(r => `${r[0]} ${r[1].toFixed(2)}`).join(', ') + ' | max ' + ratios.slice(-4).map(r => `${r[0]} ${r[1].toFixed(2)}`).join(', '));
ok(ratios[0][1] > 0.35, 'no country lost its main polygon (drawn area / 10m source area > 0.35; low values are 50m-vs-10m generalisation of microstates, not simplification)');
ok(fc.features.every(f => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).some(p => p[0].length >= 4 && d3.geoArea({ type: 'Polygon', coordinates: p }) > 0)), 'every country keeps at least one non-degenerate polygon');
ok(centBad.length === 0, 'centroid inside own simplified polygon ' + centBad.join());
const d10 = J(path.join(TMP, 'dissolved_10m.geojson')), S = {};
for (const f of d10.features) { // rewind for d3
  const polys = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).map(p => p.map((r, i) => ((d3.geoArea({ type: 'Polygon', coordinates: [r] }) < 2 * Math.PI) === (i === 0)) ? r : r.slice().reverse()));
  S[f.properties.key] = { type: 'MultiPolygon', coordinates: polys };
}
const distTo = (g, p) => { if (d3.geoContains(g, p)) return 0; let m = Infinity; for (const poly of g.coordinates) for (const r of poly) for (let i = 0; i < r.length - 1; i++) { const a = r[i], b = r[i + 1], n = Math.max(1, Math.ceil(km(a, b) / 0.5)), it = d3.geoInterpolate(a, b); for (let k = 0; k < n; k++) { const d = km(it(k / n), p); if (d < m) m = d; } } return m; };
const cs = C.map(c => [c.id, distTo(S[c.id], c.centroid)]).filter(x => x[1] > 0);
ok(cs.every(x => x[1] < 5), 'centroid inside own 10m source polygon or < 5 km from it; outside: ' + (cs.map(x => `${x[0]} ${x[1].toFixed(1)} km`).join(', ') || 'none'));
ok(C.every(c => { const [w, s, e, n] = c.bbox, [x, y] = c.centroid; return y >= s && y <= n && (w <= e ? x >= w && x <= e : x >= w || x <= e); }), 'centroid inside own bbox');
console.log('     bbox crossing antimeridian (west > east): ' + C.filter(c => c.bbox[0] > c.bbox[2]).map(c => `${c.id} [${c.bbox}]`).join('; '));
console.log('     capital outside main-cluster bbox: ' + C.filter(c => { const [w, s, e, n] = c.bbox, x = c.capital.lon, y = c.capital.lat; return !(y >= s && y <= n && (w <= e ? x >= w && x <= e : x >= w || x <= e)); }).map(c => c.id).join(', '));
console.log('     tiny (' + C.filter(c => c.tiny).length + '): ' + C.filter(c => c.tiny).map(c => c.id).join(' '));
// shared-arc integrity of the simplified topology vs neighbour lists
const tn = topoClient.neighbors(topo.objects.countries.geometries), tg = topo.objects.countries.geometries, diff = [];
tg.forEach((g, i) => { const a = tn[i].map(j => tg[j].id).sort().join(), b = byId[g.id].neighbors.join(); if (a !== b) diff.push(`${g.id}: topo[${a}] list[${b}]`); });
console.log('     simplified-topology shared-arc neighbours vs neighbors[] differences: ' + (diff.join(' ; ') || 'none'));

{ // overlap test: sum of feature areas vs area after planar union (mapshaper dissolve2)
  const mapshaper = (await import('mapshaper')).default, all = { type: 'FeatureCollection', features: [...fc.features, ...ft.features] };
  const out = await mapshaper.applyCommands('-i all.json -dissolve2 -o u.json format=geojson', { 'all.json': JSON.stringify(all) });
  const u = JSON.parse(out['u.json']), ug = u.features ? u.features[0].geometry : u.geometries[0];
  const polys = (ug.type === 'Polygon' ? [ug.coordinates] : ug.coordinates).map(p => p.map((r, i) => ((d3.geoArea({ type: 'Polygon', coordinates: [r] }) < 2 * Math.PI) === (i === 0)) ? r : r.slice().reverse()));
  const ua = d3.geoArea({ type: 'MultiPolygon', coordinates: polys }) * R * R, sa = all.features.reduce((s, f) => s + d3.geoArea(f), 0) * R * R;
  const holes = polys.reduce((s, p) => s + p.length - 1, 0);
  console.log(`     sum of feature areas ${sa.toFixed(0)} km2 vs union ${ua.toFixed(0)} km2 -> overlap ${(sa - ua).toFixed(0)} km2; interior holes in union (lakes/seas/gaps): ${holes}`);
  ok(Math.abs(sa - ua) < 500, 'features do not overlap (< 500 km2 total)');
}
console.log('== 3. capitals');
const ex = []; for (const c of C) { const d = distTo(S[c.id], [c.capital.lon, c.capital.lat]); if (d > 0) ex.push(`${c.id} ${c.capital.name} ${d.toFixed(1)} km outside`); if (d > 25) fails++; }
ok(!ex.some(e => parseFloat(e.split(' ').slice(-3)[0]) > 25), 'every capital inside own 10m polygon or within 25 km');
console.log('     capitals not strictly inside the 10m polygon: ' + (ex.join('; ') || 'none'));
const W = {}; for (const b of J(path.join(RAW, 'wikidata_capitals.json')).results.bindings) { const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value); if (m) (W[b.iso.value] = W[b.iso.value] || []).push([+m[1], +m[2], b.capLabel.value]); }
const wd = [], noWd = [];
for (const c of C) { const w = W[c.id]; if (!w) { noWd.push(c.id); continue; } const best = w.map(x => [km([x[0], x[1]], [c.capital.lon, c.capital.lat]), x[2]]).sort((a, b) => a[0] - b[0])[0]; wd.push([c.id, c.capital.name, best[0], best[1]]); }
wd.sort((a, b) => b[2] - a[2]);
console.log(`     coordinate cross-check vs Wikidata P36/P625 (${wd.length} compared; no Wikidata row: ${noWd.join() || 'none'})`);
console.log('     largest offsets: ' + wd.slice(0, 8).map(x => `${x[0]} ${x[1]} ${x[2].toFixed(1)} km (WD: ${x[3]})`).join('; '));
ok(wd.every(x => x[2] < 25), 'all capitals within 25 km of a Wikidata capital coordinate for the same country');
const ML = Object.fromEntries(un.map(x => [x.cca2, x]));
const f2 = s => nrm(s);
const capMis = C.filter(c => !ML[c.id].capital.some(k => [c.capital.name, ...c.capital.alt].map(f2).includes(f2(k)))).map(c => `${c.id} ${c.capital.name} vs ${ML[c.id].capital}`);
console.log('     capital-name cross-check vs mledoze/countries mismatches: ' + (capMis.join('; ') || 'none'));
console.log('     capital coordinate source != Natural Earth name match: ' + Object.entries(info.capSrc).filter(([k, v]) => v === 'manual').map(([k]) => `${k} (manual)`).join(', '));

console.log('== 4. distances');
let sym = true, diag = true, nb0 = true, non0 = true;
for (let i = 0; i < N; i++) { if (dist.km[i * N + i] !== 0) diag = false; for (let j = 0; j < N; j++) { if (dist.km[i * N + j] !== dist.km[j * N + i]) sym = false; if (i !== j) { const isN = C[i].neighbors.includes(C[j].id); if (isN && dist.km[i * N + j] !== 0) nb0 = false; if (!isN && dist.km[i * N + j] === 0) non0 = false; } } }
ok(dist.km.length === N * N && dist.km.every(Number.isInteger), '197x197 integers'); ok(sym, 'symmetric'); ok(diag, 'zero diagonal'); ok(nb0, 'all neighbours = 0'); ok(non0, 'no non-neighbour = 0');
ok(C.every(c => c.neighbors.every(n => byId[n] && byId[n].neighbors.includes(c.id) && n !== c.id)), 'neighbour lists symmetric, playable ids only');
const spots = [['FR', 'GB', '30-35 (Dover Strait 33)'], ['ES', 'MA', '~14 (Gibraltar)'], ['RU', 'US', '~4 (Diomedes)'], ['AU', 'PG', '~4-5 (Torres Strait islands) '], ['IN', 'LK', '30-55 (Palk Strait)'], ['FR', 'BR', 'thousands'], ['FR', 'ES', '0'], ['DK', 'SE', '~4 (Oresund)'], ['IT', 'TN', '~70 (Pantelleria) / 140 Sicily'], ['JP', 'KR', '~50 (Tsushima-Busan)'], ['CU', 'US', '~150 (Florida Keys)'], ['YE', 'DJ', '~20-30 (Bab-el-Mandeb)'], ['SG', 'ID', '~10-15'], ['NZ', 'AU', '~1500-2000'], ['IR', 'OM', '~55 (Hormuz)'], ['ID', 'TL', '0'], ['SA', 'BH', '~25 (causeway)'], ['GB', 'IE', '0'], ['AR', 'GB', 'thousands (Falklands detached)'], ['NL', 'VE', 'thousands (ABC islands detached)'], ['MG', 'MZ', '~400'], ['US', 'BS', '~80-90'], ['EE', 'FI', '~50'], ['TR', 'CY', '~65-70'], ['UA', 'RU', '0'], ['MA', 'MR', 'hundreds (Western Sahara between)'], ['MA', 'DZ', '0'], ['NA', 'ZW', 'tiny, not 0'], ['BW', 'ZM', '0']];
for (const [a, b, exp] of spots) console.log(`     ${byId[a].name} - ${byId[b].name}: ${D(a, b)} km   (expected ${exp})`);
console.log('     non-neighbour pairs closer than 3 km: ' + info.closeNonNb.join(', '));

console.log('== 5. neighbours');
const known = { RU: 14, CN: 14, BR: 9, DE: 9, CD: 9, FR: 8, IN: 6, US: 2, ZM: 8, AT: 8, TR: 8, SA: 7, MA: 1, MR: 3, DZ: 6 };
for (const [k, v] of Object.entries(known)) ok(byId[k].neighbors.length === v, `${byId[k].name}: ${byId[k].neighbors.length} neighbours (expected ${v}): ${byId[k].neighbors.join(' ')}`);
const a3 = Object.fromEntries(un.map(x => [x.cca3, x.cca2])); a3.UNK = 'XK';
const nd = [];
for (const c of C) { const theirs = ML[c.id].borders.map(b => a3[b]).filter(b => byId[b]).sort(), mine = c.neighbors; const plus = mine.filter(x => !theirs.includes(x)), minus = theirs.filter(x => !mine.includes(x)); if (plus.length || minus.length) nd.push(`${c.id}: ${plus.map(x => '+' + x).concat(minus.map(x => '-' + x)).join(' ')}`); }
console.log('     differences vs mledoze/countries "borders" (+ only ours, - only theirs): ' + (nd.join(' ; ') || 'none'));
console.log('     island / borderless entries: ' + C.filter(c => !c.neighbors.length).length);

console.log('== 6. data.js / sizes');
const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(OUT, 'data.js'), 'utf8'), ctx);
ok(JSON.stringify(ctx.window.ATLAS) === JSON.stringify({ countries: C, topo, dist }), 'data.js window.ATLAS identical to the three JSON files');
for (const f of ['countries.json', 'world.topo.json', 'dist.json', 'data.js']) console.log(`     ${f}: ${fs.statSync(path.join(OUT, f)).size} bytes (${(fs.statSync(path.join(OUT, f)).size / 1024).toFixed(1)} KB)`);
ok(fs.statSync(path.join(OUT, 'world.topo.json')).size <= 450 * 1024, 'world.topo.json <= 450 KB');
console.log('     arcs: ' + topo.arcs.length + ', display geometry taken from 10m: ' + info.from10.join('; '));
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL CHECKS PASSED');
