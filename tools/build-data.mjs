// Build script for the Atlas Hunt data layer.  Usage: node tools/build-data.mjs
// Inputs: tools/raw/*.geojson (Natural Earth, public domain; see fetch-raw.sh) + countries-table.mjs
// Outputs: data/countries.json, data/world.topo.json, data/dist.json, data/data.js
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mapshaper from 'mapshaper';
import * as d3 from 'd3-geo';
import polylabelMod from 'polylabel';
import * as topoServer from 'topojson-server';
import * as topoClient from 'topojson-client';
import { TABLE, fold } from './countries-table.mjs';

const polylabel = polylabelMod.default || polylabelMod;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.join(HERE, 'raw'), TMP = path.join(HERE, 'build'), OUT = path.join(HERE, '..', 'data');
fs.mkdirSync(TMP, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const R = 6371.0088, RAD = Math.PI / 180;
const SIMPLIFY_PCT = process.env.SIMPLIFY_PCT || '47';
const QUANT = process.env.QUANT || '1e5';
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------- assignment rules
// Natural Earth ADM0_A3 -> playable id (NE uses a few non-ISO codes)
const NE_A3 = { SDS: 'SS', KOS: 'XK', PSX: 'PS' };
const A3_TO_ID = Object.fromEntries(TABLE.map(t => [t.a3, t.id]));
// de-facto / leased / buffer pieces merged into a playable state (keyed by ADM0_A3)
const ADM0_MERGE = {
  SOL: 'SO',            // Somaliland -> Somalia
  CYN: 'CY', CNM: 'CY', // Northern Cyprus, UN buffer zone -> Cyprus
  ESB: 'CY', WSB: 'CY', // UK sovereign base areas (Dhekelia, Akrotiri): drawn as Cyprus
  KAB: 'KZ',            // Baikonur lease -> Kazakhstan
  USG: 'CU',            // Guantanamo Bay lease -> Cuba
  KAS: 'IN',            // Siachen Glacier (NE "indeterminate"; India-administered)
  ALD: 'FI',            // Aland -> Finland
  BRI: 'BR',            // Brazilian Island (BR/UY dispute, BR-administered)
  SPI: 'CL',            // Southern Patagonian Ice Field (undefined AR/CL boundary)
};
// subunits (SU_A3) re-attributed to a different playable state
const SU_MERGE = { RUC: 'UA' /* Crimea -> Ukraine */ };
// subunits (SU_A3) detached from their playable state into non-playable territory
const SU_DETACH = {
  GLP: 'Guadeloupe', GUF: 'French Guiana', MTQ: 'Martinique', MYT: 'Mayotte', REU: 'Réunion',
  NLY: 'Caribbean Netherlands', TKL: 'Tokelau', PFA: 'Paracel Islands', BVT: 'Bouvet Island',
  SEC: 'Ceuta', SEM: 'Melilla',
  // uninhabited remote islands that would otherwise drag their country's "closeness" far out to sea
  AUM: 'Macquarie Island', NZA: 'New Zealand Subantarctic Islands', NZK: 'Kermadec Islands',
  ZAI: 'Prince Edward Islands', CHS: 'Isla Salas y Gómez',
};
// polygons of a playable state detached by bounding box [w,s,e,n] (no subunit exists for them)
const POLY_DETACH = [
  { key: 'ES', box: [-5.6, 35.0, -1.9, 35.97], name: 'Plazas de soberanía' }, // Spanish rocks on/off the Moroccan coast
];
// land borders that Natural Earth draws as a single point (no shared arc)
const DISPLAY_SKIP = new Set(['T:Plazas de soberanía']); // 10m-only rocks hugging the Moroccan coast
const EXTRA_NEIGHBORS = [['BW', 'ZM']]; // ~150 m Kazungula border
const TERR_RENAME = {
  'Hong Kong S.A.R.': 'Hong Kong', 'Macao S.A.R': 'Macau', 'Aland': 'Åland',
  'French Southern and Antarctic Lands': 'French Southern and Antarctic Lands',
  'Indian Ocean Territories': 'Christmas and Cocos (Keeling) Islands',
  'Bajo Nuevo Bank (Petrel Is.)': 'Bajo Nuevo Bank', 'Saint Barthelemy': 'Saint Barthélemy',
};
function assign(p) {
  if (SU_MERGE[p.SU_A3]) return { kind: 'countries', key: SU_MERGE[p.SU_A3] };
  if (SU_DETACH[p.SU_A3]) return { kind: 'territories', key: 'T:' + SU_DETACH[p.SU_A3], name: SU_DETACH[p.SU_A3] };
  if (ADM0_MERGE[p.ADM0_A3]) return { kind: 'countries', key: ADM0_MERGE[p.ADM0_A3] };
  const id = NE_A3[p.ADM0_A3] || A3_TO_ID[p.ADM0_A3];
  if (id) return { kind: 'countries', key: id };
  const name = TERR_RENAME[p.ADMIN] || p.ADMIN;
  return { kind: 'territories', key: 'T:' + name, name };
}

// ---------------------------------------------------------------- geometry helpers
const vec = (lon, lat) => { const c = Math.cos(lat * RAD); return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)]; };
const chordKm = c => 2 * R * Math.asin(Math.min(1, c / 2));
const kmChord = km => 2 * Math.sin(km / R / 2);
const polysOf = g => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
// d3-geo wants clockwise exterior rings (spherical): fix winding so every polygon is < hemisphere
function rewind(poly) {
  return poly.map((ring, i) => {
    const a = d3.geoArea({ type: 'Polygon', coordinates: [ring] });
    const small = a < 2 * Math.PI;
    return (i === 0) === small ? ring : ring.slice().reverse();
  });
}
const polyAreaKm2 = poly => d3.geoArea({ type: 'Polygon', coordinates: poly }) * R * R;

async function dissolve(scale) {
  const g = JSON.parse(fs.readFileSync(path.join(RAW, `ne_${scale}_admin_0_map_subunits.geojson`)));
  const feats = [];
  for (const f of g.features) {
    const a = assign(f.properties), rules = POLY_DETACH.filter(r => r.key === a.key);
    let polys = polysOf(f.geometry);
    for (const r of rules) {
      const inBox = p => p[0].every(([x, y]) => x >= r.box[0] && x <= r.box[2] && y >= r.box[1] && y <= r.box[3]);
      const out = polys.filter(inBox); polys = polys.filter(p => !inBox(p));
      if (out.length) feats.push({ type: 'Feature', properties: { kind: 'territories', key: 'T:' + r.name, name: r.name }, geometry: { type: 'MultiPolygon', coordinates: out } });
    }
    feats.push({ type: 'Feature', properties: a, geometry: { type: 'MultiPolygon', coordinates: polys } });
  }
  // Western Sahara: Natural Earth's default (de-facto) view gives the Moroccan-administered part to Morocco.
  // Cut it back out with NE's own disputed-areas polygon so the whole territory is non-playable (UN depiction).
  const dispFile = scale === '50m' ? 'ne_50m_admin_0_breakaway_disputed_areas' : 'ne_10m_admin_0_disputed_areas';
  const ws = JSON.parse(fs.readFileSync(path.join(RAW, dispFile + '.geojson'))).features.filter(f => f.properties.ADM0_A3 === 'MAR' && /Sahara/.test(f.properties.BRK_NAME || f.properties.NAME || ''));
  if (ws.length !== 1) throw new Error('expected exactly one Moroccan-administered W. Sahara polygon at ' + scale);
  const inF = path.join(TMP, `assigned_${scale}.geojson`), cutF = path.join(TMP, `cut_${scale}.geojson`), outF = path.join(TMP, `dissolved_${scale}.geojson`);
  fs.writeFileSync(inF, JSON.stringify({ type: 'FeatureCollection', features: feats }));
  fs.writeFileSync(cutF, JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { kind: 'territories', key: 'T:Western Sahara', name: 'Western Sahara' }, geometry: ws[0].geometry }] }));
  await mapshaper.runCommands(`-i "${inF}" name=a -i "${cutF}" name=w -erase target=a source=w -merge-layers target=a,w force name=m -dissolve target=m key copy-fields=kind,name -o target=m "${outF}" format=geojson`);
  const d = JSON.parse(fs.readFileSync(outF));
  const map = new Map();
  for (const f of d.features) {
    let polys = polysOf(f.geometry).map(rewind);
    if (f.properties.key === 'MA') { // coastal slivers (< 0.1 km2 each) left where the 50m disputed-area coast differs from the subunit coast
      const n0 = polys.length; polys = polys.filter(p => !(p[0].every(q => q[1] < 27.66) && polyAreaKm2(p) < 1));
      if (n0 !== polys.length) log(`  ${scale}: dropped ${n0 - polys.length} Western Sahara coast slivers from Morocco`);
    }
    map.set(f.properties.key, { ...f.properties, polys, area: polys.reduce((s, p) => s + polyAreaKm2(p), 0) });
  }
  return map;
}

log('dissolving Natural Earth subunits into playable countries / territories ...');
const D10 = await dissolve('10m');
const D50 = await dissolve('50m');
const ids = TABLE.slice().sort((a, b) => fold(a.name).localeCompare(fold(b.name), 'en')).map(t => t.id);
const T = Object.fromEntries(TABLE.map(t => [t.id, t]));
for (const id of ids) if (!D10.has(id)) throw new Error('no 10m geometry for ' + id);

// ---------------------------------------------------------------- neighbours (10m topology, shared arcs)
log('computing neighbours from 10m topology ...');
const keys10 = [...D10.keys()];
const topo10 = topoServer.topology({ all: { type: 'GeometryCollection', geometries: keys10.map(k => ({ type: 'MultiPolygon', coordinates: D10.get(k).polys })) } });
const nb10 = topoClient.neighbors(topo10.objects.all.geometries);
const NB = {}, NB_ANY = {};
keys10.forEach((k, i) => {
  NB_ANY[k] = nb10[i].map(j => keys10[j]);
  NB[k] = NB_ANY[k].filter(x => T[x]);
});
for (const [a, b] of EXTRA_NEIGHBORS) { if (!NB[a].includes(b)) NB[a].push(b); if (!NB[b].includes(a)) NB[b].push(a); }
for (const k of Object.keys(NB)) NB[k].sort();

// ---------------------------------------------------------------- distance matrix (10m, densified)
log('computing border-to-border distance matrix (10m source, edges densified to <= 2 km) ...');
const DENS_KM = 2, CH = 64;
function countryPoints(polys) {
  const pts = [];
  for (const poly of polys) for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a = vec(ring[i][0], ring[i][1]), b = vec(ring[i + 1][0], ring[i + 1][1]);
      pts.push(a[0], a[1], a[2]);
      const d = chordKm(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
      if (d > DENS_KM) {
        const n = Math.ceil(d / DENS_KM);
        for (let k = 1; k < n; k++) {
          const t = k / n; let x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, z = a[2] + (b[2] - a[2]) * t;
          const l = Math.hypot(x, y, z); pts.push(x / l, y / l, z / l);
        }
      }
    }
  }
  const P = Float64Array.from(pts), n = P.length / 3, nc = Math.ceil(n / CH);
  const rad = new Float64Array(nc);
  for (let c = 0; c < nc; c++) {
    const s = c * CH, e = Math.min(n, s + CH); let m = 0;
    for (let i = s + 1; i < e; i++) { const d = Math.hypot(P[3 * i] - P[3 * s], P[3 * i + 1] - P[3 * s + 1], P[3 * i + 2] - P[3 * s + 2]); if (d > m) m = d; }
    rad[c] = m;
  }
  return { P, n, nc, rad };
}
const PTS = Object.fromEntries(ids.map(id => [id, countryPoints(D10.get(id).polys)]));
function minChord(A, B) {
  const PA = A.P, PB = B.P; let ub = Infinity; const cand = [];
  const dd = new Float64Array(A.nc * B.nc);
  for (let i = 0; i < A.nc; i++) { const a = 3 * i * CH, ax = PA[a], ay = PA[a + 1], az = PA[a + 2];
    for (let j = 0; j < B.nc; j++) { const b = 3 * j * CH; const d = Math.hypot(ax - PB[b], ay - PB[b + 1], az - PB[b + 2]); dd[i * B.nc + j] = d; if (d < ub) ub = d; } }
  for (let i = 0; i < A.nc; i++) for (let j = 0; j < B.nc; j++) { const lb = dd[i * B.nc + j] - A.rad[i] - B.rad[j]; if (lb < ub) cand.push([lb, i, j]); }
  cand.sort((x, y) => x[0] - y[0]);
  let best2 = ub * ub;
  for (const [lb, i, j] of cand) {
    if (lb > 0 && lb * lb >= best2) break;
    const ae = Math.min(A.n, (i + 1) * CH), be = Math.min(B.n, (j + 1) * CH);
    for (let p = i * CH; p < ae; p++) { const x = PA[3 * p], y = PA[3 * p + 1], z = PA[3 * p + 2];
      for (let q = j * CH; q < be; q++) { const dx = x - PB[3 * q], dy = y - PB[3 * q + 1], dz = z - PB[3 * q + 2]; const d2 = dx * dx + dy * dy + dz * dz; if (d2 < best2) best2 = d2; } }
  }
  return Math.sqrt(best2);
}
const N = ids.length, closeNonNb = [];
let KM = new Int32Array(N * N);
// --reuse-dist: development shortcut, reuse data/dist.json (only valid if geometry rules did not change)
const prev = process.argv.includes('--reuse-dist') && fs.existsSync(path.join(OUT, 'dist.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'dist.json'))) : null;
if (prev && prev.ids.join() === ids.join()) { KM = Int32Array.from(prev.km); log('  (reused existing dist.json)'); }
else for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
  let km;
  if (NB[ids[i]].includes(ids[j])) km = 0;
  else {
    const raw = chordKm(minChord(PTS[ids[i]], PTS[ids[j]]));
    km = Math.max(1, Math.round(raw)); // non-neighbours never collapse to 0
    if (raw < 3) closeNonNb.push(`${ids[i]}-${ids[j]} ${raw.toFixed(2)}km`);
  }
  KM[i * N + j] = KM[j * N + i] = km;
}
log('  non-neighbour pairs closer than 3 km:', closeNonNb.join(', ') || 'none');

// ---------------------------------------------------------------- display geometry (50m, 10m fallback)
log('assembling display geometry ...');
const MIN_ISLET_KM2 = +(process.env.MIN_ISLET_KM2 || 0), from10 = [], skipped = [];
const display = [];
for (const k of keys10) {
  const a = D10.get(k), b = D50.get(k);
  let use = b, why = '', fine = false;
  if (!b) {
    if (NB_ANY[k].length || DISPLAY_SKIP.has(k)) { if (T[k]) throw new Error('playable ' + k + ' missing at 50m but has land borders'); skipped.push(k.replace('T:', '')); continue; } // its land is inside a neighbour's 50m polygon
    use = a; why = 'missing at 50m';
  } else if (T[k] && NB_ANY[k].length === 0) {
    // island microstates: 50m is too generalised (atolls vanish), 10m is cheap. Only when no other playable
    // country is within 25 km, so a 10m coast can never overlap a neighbour's 50m coast.
    const i = ids.indexOf(k); let nearest = Infinity; for (let j = 0; j < N; j++) if (j !== i) nearest = Math.min(nearest, KM[i * N + j]);
    if (a.area < 3000 && nearest > 25) { use = a; fine = true; why = 'island microstate'; }
    else if (b.area < 0.6 * a.area) { use = a; why = `50m area ${b.area.toFixed(0)} vs 10m ${a.area.toFixed(0)} km2`; }
  }
  if (use === a) from10.push(`${k.replace('T:', '')} (${why})`);
  display.push({ key: k, kind: a.kind, name: a.name, polys: use.polys, src: use === a ? '10m' : '50m', fine });
}
for (const k of D50.keys()) if (!D10.has(k)) throw new Error('50m-only key ' + k);
log('  taken from 10m:', from10.join('; '));
log('  not drawn (10m-only, land-bordering; covered by neighbour at 50m):', skipped.join('; '));
const DISP = Object.fromEntries(display.map(d => [d.key, d]));
const dispF = path.join(TMP, 'display.geojson'), topoF = path.join(TMP, 'world.topo.json');
fs.writeFileSync(dispF, JSON.stringify({ type: 'FeatureCollection', features: display.map(d => ({ type: 'Feature', properties: { key: d.key, kind: d.kind, name: d.name || null, fine: d.fine }, geometry: { type: 'MultiPolygon', coordinates: d.polys } })) }));
await mapshaper.runCommands(`-i "${dispF}" name=world -simplify weighted keep-shapes variable percentage='fine ? 1 : ${+SIMPLIFY_PCT / 100}' -o "${topoF}" format=topojson quantization=${QUANT}`);
const topoRaw = JSON.parse(fs.readFileSync(topoF));
const geoms = topoRaw.objects.world.geometries;
const mk = kind => ({ type: 'GeometryCollection', geometries: geoms.filter(g => g.properties.kind === kind).map(g => {
  const o = { type: g.type, arcs: g.arcs };
  if (kind === 'countries') o.id = g.properties.key; else o.properties = { name: g.properties.name };
  return o; }) });
const topo = { type: 'Topology', arcs: topoRaw.arcs, transform: topoRaw.transform, objects: { countries: mk('countries'), territories: mk('territories') } };
topo.objects.countries.geometries.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

// ---------------------------------------------------------------- capitals
log('locating capitals ...');
const places = JSON.parse(fs.readFileSync(path.join(RAW, 'ne_10m_populated_places.geojson'))).features;
const norm = s => fold(String(s || '')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const placeIdx = new Map();
for (const f of places) { const p = f.properties; for (const nm of new Set([p.NAME, p.NAMEASCII, ...(String(p.NAMEALT || '').split('|'))].map(norm))) { if (!nm) continue; if (!placeIdx.has(nm)) placeIdx.set(nm, []); placeIdx.get(nm).push(f); } }
function distToCountryKm(id, lon, lat) {
  if (d3.geoContains({ type: 'MultiPolygon', coordinates: D10.get(id).polys }, [lon, lat])) return 0;
  const { P, n } = PTS[id], v = vec(lon, lat); let m = Infinity;
  for (let i = 0; i < n; i++) { const d = Math.hypot(P[3 * i] - v[0], P[3 * i + 1] - v[1], P[3 * i + 2] - v[2]); if (d < m) m = d; }
  return chordKm(m);
}
const capSrc = {};
for (const id of ids) {
  const c = T[id].capital;
  if (c.lat != null) { capSrc[id] = 'manual'; continue; }
  let hit = null;
  for (const nm of [c.name, ...c.alt]) {
    const cands = (placeIdx.get(norm(nm)) || []).map(f => ({ f, d: distToCountryKm(id, f.geometry.coordinates[0], f.geometry.coordinates[1]), cap: /Admin-0 capital/.test(f.properties.FEATURECLA) ? 0 : 1 }))
      .filter(x => x.d <= 30).sort((x, y) => x.cap - y.cap || x.d - y.d);
    if (cands.length) { hit = cands[0].f; break; }
    if (nm === c.name) continue;
  }
  if (!hit) { // fall back to the Natural Earth national capital located in this country
    const c2 = places.filter(f => f.properties.FEATURECLA === 'Admin-0 capital').map(f => ({ f, d: distToCountryKm(id, f.geometry.coordinates[0], f.geometry.coordinates[1]) })).filter(x => x.d <= 5);
    if (c2.length === 1) { hit = c2[0].f; log(`  name differs: ${id} "${c.name}" matched to NE "${hit.properties.NAME}"`); }
  }
  if (!hit) throw new Error(`capital ${c.name} (${id}) not found in Natural Earth places; add a manual lat,lon to countries-table.mjs`);
  c.lon = +hit.geometry.coordinates[0].toFixed(4); c.lat = +hit.geometry.coordinates[1].toFixed(4);
  capSrc[id] = 'NE:' + hit.properties.NAME;
}

// ---------------------------------------------------------------- centroid, bbox, area
log('computing centroids / bboxes ...');
const BBOX_ALL = new Set(['KI']); // far-flung archipelagos: bbox covers every island group
const LINK_KM = 300, SEED_FRAC = 0.25;
function labelPoint(poly) {
  let la = 0, n = 0; for (const p of poly[0]) { la += p[1]; n++; } const k = Math.max(0.05, Math.cos(la / n * RAD));
  const pr = poly.map(r => r.map(([x, y]) => [x * k, y]));
  let w = Infinity, e = -Infinity, s = Infinity, nn = -Infinity; for (const [x, y] of pr[0]) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); nn = Math.max(nn, y); }
  const q = polylabel(pr, Math.max(1e-5, Math.min(e - w, nn - s) / 200));
  return [+(q[0] / k).toFixed(4), +q[1].toFixed(4)];
}
function mainCluster(polys, all) {
  const info = polys.map(p => { const ring = p[0], step = Math.max(1, Math.floor(ring.length / 80)); const v = []; for (let i = 0; i < ring.length; i += step) v.push(vec(ring[i][0], ring[i][1])); return { p, v, area: polyAreaKm2(p) }; });
  const big = Math.max(...info.map(i => i.area));
  const inC = info.map(i => all || i.area >= SEED_FRAC * big);
  const thr = kmChord(LINK_KM); let grew = true;
  const near = (a, b) => { for (const x of a.v) for (const y of b.v) if (Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < thr) return true; return false; };
  while (grew) { grew = false; for (let i = 0; i < info.length; i++) { if (inC[i]) continue; for (let j = 0; j < info.length; j++) if (inC[j] && near(info[i], info[j])) { inC[i] = grew = true; break; } } }
  return { largest: info.reduce((a, b) => a.area >= b.area ? a : b).p, members: info.filter((_, i) => inC[i]).map(i => i.p) };
}
function bboxOf(polys) {
  const lons = [], lats = []; for (const p of polys) for (const [x, y] of p[0]) { lons.push(x); lats.push(y); }
  lons.sort((a, b) => a - b);
  let gap = lons[0] + 360 - lons[lons.length - 1], w = lons[0], e = lons[lons.length - 1]; // gap across the antimeridian
  for (let i = 1; i < lons.length; i++) if (lons[i] - lons[i - 1] > gap) { gap = lons[i] - lons[i - 1]; w = lons[i]; e = lons[i - 1]; }
  const r = v => +v.toFixed(3);
  return [r(w), r(Math.min(...lats)), r(e), r(Math.max(...lats))]; // west > east  <=>  crosses the antimeridian
}
const TF = Object.fromEntries(topoClient.feature(topo, topo.objects.countries).features.map(f => [f.id, f]));
const countries = ids.map(id => {
  const t = T[id], d = DISP[id], { members } = mainCluster(d.polys, BBOX_ALL.has(id));
  const area = D10.get(id).area;
  // centroid = pole of inaccessibility of the largest polygon *as drawn* (simplified topology), so it is always on the visible shape
  const largest = polysOf(TF[id].geometry).map(p => [p, polyAreaKm2(p)]).reduce((a, b) => a[1] >= b[1] ? a : b)[0];
  const o = { id, a3: t.a3, name: t.name, alt: t.alt, continent: t.continent,
    capital: { name: t.capital.name, alt: t.capital.alt, lat: t.capital.lat, lon: t.capital.lon },
    centroid: labelPoint(largest), bbox: bboxOf(members), area: area >= 10 ? Math.round(area) : +area.toFixed(2), tiny: area < 3000, neighbors: NB[id] };
  return o;
});

// ---------------------------------------------------------------- write
const dist = { ids, km: Array.from(KM) };
fs.writeFileSync(path.join(OUT, 'countries.json'), JSON.stringify(countries));
fs.writeFileSync(path.join(OUT, 'world.topo.json'), JSON.stringify(topo));
fs.writeFileSync(path.join(OUT, 'dist.json'), JSON.stringify(dist));
fs.writeFileSync(path.join(OUT, 'data.js'), '/* generated by tools/build-data.mjs - geometry: Natural Earth (public domain) */\nwindow.ATLAS = ' + JSON.stringify({ countries, topo, dist }) + ';\n');
fs.writeFileSync(path.join(TMP, 'build-info.json'), JSON.stringify({ capSrc, from10, closeNonNb, displaySrc: Object.fromEntries(display.map(d => [d.key, d.src])) }, null, 1));
for (const f of ['countries.json', 'world.topo.json', 'dist.json', 'data.js']) log(`  ${f}: ${(fs.statSync(path.join(OUT, f)).size / 1024).toFixed(1)} KB`);
log('done.');
