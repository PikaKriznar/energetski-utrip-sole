/* Digitalni dvojček šole: resnične stavbe (OpenStreetMap), resnično vreme (Open-Meteo),
   energijska ura (v zelenem / v rdečem) in "Kaj lahko jutri narediš bolje?".
   Vse, česar ne vemo, je ocena in je tako tudi označeno. Ocene zamenja vnos šole ali uvoz meritev (CSV). */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const D = window.ENERGY_DATA;
const T = 96, DT = 0.25;
const $ = (s, r = document) => r.querySelector(s);
const fmt = (x, d = 0) => Number(x).toLocaleString('sl-SI', { minimumFractionDigits: d, maximumFractionDigits: d });
const clock = (t) => { const m = Math.round(t * 15); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const parseIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const DAYS = ['ned', 'pon', 'tor', 'sre', 'čet', 'pet', 'sob'];
const MONTHS = ['januar', 'februar', 'marec', 'april', 'maj', 'junij', 'julij', 'avgust', 'september', 'oktober', 'november', 'december'];
const dayLabel = (d) => `${DAYS[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]}`;

// ---- Predpostavke (vse so na enem mestu, da jih lahko šola preveri) -------
const ASSUME = {
  kwhPerM2: 32,        // elektrika na m² ogrevane površine na leto (tipična OŠ brez električnega ogrevanja)
  m2PerPupil: 11,      // bruto površina na učenca
  floorH: 3.6,         // višina etaže
  pvM2PerKwp: 6,       // površina strehe na 1 kWp
  roofShare: 0.35,     // del strehe, primeren za panele
  pr: 0.85,            // izkoristek sistema
  priceDay: D.meta.priceHigh, priceNight: D.meta.priceLow,
  goal: 5,             // dnevni proračun = pričakovana poraba − 5 %
};
// Sezonski faktor porabe (poleti počitnice, pozimi več luči in črpalk)
const MONTH_F = [1.15, 1.1, 1.0, 0.95, 0.9, 0.85, 0.35, 0.35, 0.95, 1.0, 1.1, 1.15];
const T_REF = [0, 2, 6, 11, 15, 19, 21, 20, 16, 11, 5, 1]; // običajna dnevna temperatura v Kranju (°C, približno)
const TILT_GAIN = [1.45, 1.3, 1.15, 1.05, 1.0, 0.97, 0.98, 1.03, 1.12, 1.25, 1.4, 1.5]; // nagnjeni paneli proti vodoravni ploskvi

// Približen šolski koledar (prazniki + počitnice). Šola ga lahko popravi v kodi.
const HOLIDAYS = new Set(['01-01', '01-02', '02-08', '04-27', '05-01', '05-02', '06-25', '08-15', '10-31', '11-01', '12-25', '12-26']);
const BREAKS = [['12-24', '12-31'], ['01-01', '01-02'], ['06-25', '08-31'], ['10-27', '10-31'], ['04-28', '04-30']];
function isSchoolDay(d) {
  const wd = d.getDay(); if (wd === 0 || wd === 6) return false;
  const md = iso(d).slice(5);
  if (HOLIDAYS.has(md)) return false;
  return !BREAKS.some(([a, b]) => md >= a && md <= b);
}

// Oblika dneva iz splošnega modela (data.js): pouk + kuhinja, ali prazna šola.
const KIT = D.scenarios.sunny.byCap[100].base.series.kit;
const SHAPE_SCHOOL = D.base.map((v, t) => v + KIT[t]);
const NIGHT = D.base.slice(0, 20).reduce((a, b) => a + b, 0) / 20;
const SHAPE_OFF = D.base.map((v, t) => NIGHT * (1 + 0.15 * Math.sin(Math.PI * Math.max(0, Math.min(1, (t - 28) / 48)))));
const sum = (a) => a.reduce((x, y) => x + (y || 0), 0);
const SUM_SCHOOL = sum(SHAPE_SCHOOL) * DT, SUM_OFF = sum(SHAPE_OFF) * DT;

// ---- Prednastavljene šole -------------------------------------------------
const PRESETS = {
  'os-matije-copa-kranj': {
    id: 'os-matije-copa-kranj', name: 'OŠ Matije Čopa Kranj', address: 'Ulica Tuga Vidmarja 1, 4000 Kranj',
    query: 'Osnovna šola Matije Čopa', fallback: { lat: 46.2437, lon: 14.3633 },
    note: 'Mestna občina Kranj je leta 2026 s partnerjem GEN-I postavila sončne elektrarne na strehe sedmih osnovnih šol. Ali je med njimi ta šola in kolikšna je moč, preverite pri šoli in vnesite v »Podatki šole«.',
  },
};

// ---- Shranjevanje ------------------------------------------------------------
const store = {
  get(id) { try { return JSON.parse(localStorage.getItem(`eus-school:${id}`)); } catch (e) { return null; } },
  set(p) { try { localStorage.setItem(`eus-school:${p.id}`, JSON.stringify(p)); const ids = store.ids(); if (!ids.includes(p.id)) localStorage.setItem('eus-schools', JSON.stringify([...ids, p.id])); } catch (e) { /* zasebni način: deluje brez shranjevanja */ } },
  ids() { try { return JSON.parse(localStorage.getItem('eus-schools')) || []; } catch (e) { return []; } },
  remove(id) { try { localStorage.removeItem(`eus-school:${id}`); localStorage.setItem('eus-schools', JSON.stringify(store.ids().filter((x) => x !== id))); } catch (e) { /* ignore */ } },
};
const memory = {}; // za brskalnike brez localStorage
const loadProfile = (id) => memory[id] || store.get(id);
const saveProfile = (p) => { memory[p.id] = p; store.set(p); };
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'sola';

// ---- Odprti podatki: iskanje, stavbe, vreme ----------------------------------------
async function getJson(url, opts = {}, ms = 25000) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(timer); }
}
async function geocode(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=si&limit=6&accept-language=sl&q=${encodeURIComponent(q)}`;
  const res = await getJson(url, { headers: { Accept: 'application/json' } });
  return res.map((r) => ({ name: r.name || r.display_name.split(',')[0], label: r.display_name, lat: +r.lat, lon: +r.lon, isSchool: r.type === 'school' || r.category === 'amenity' && r.type === 'school' }))
    .sort((a, b) => b.isSchool - a.isSchool);
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
// Javni strežniki Overpass so pogosto preobremenjeni: poskusimo vse po vrsti, nazadnje uspešnega najprej.
let overpassFirst = 0;
async function overpass(query, ms = 25000) {
  let err;
  for (let k = 0; k < OVERPASS.length; k++) {
    const i = (overpassFirst + k) % OVERPASS.length;
    try {
      const r = await getJson(OVERPASS[i], { method: 'POST', body: `data=${encodeURIComponent(query)}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, ms);
      if (r && r.remark && /runtime error|timed out|out of memory/i.test(r.remark) && !(r.elements || []).length) throw new Error(r.remark);
      overpassFirst = i; return r;
    } catch (e) { err = e; }
  }
  throw err;
}
// Statični podatki iz repozitorija (tools/build_schools.py, tedensko v GitHub Actions).
const DATA_BASE = new URL('./data/', document.baseURI).href;
const staticJson = (path) => getJson(DATA_BASE + path, {}, 15000).catch(() => null);
function project(lat0, lon0) {
  const kx = Math.cos(lat0 * Math.PI / 180) * 111320, ky = 110540;
  return (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky];
}
const polyArea = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
const centroid = (p) => p.reduce(([a, b], [x, y]) => [a + x / p.length, b + y / p.length], [0, 0]);
function inside([x, y], poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// OSM poligoni: zunanji obroč + luknje (notranja dvorišča). Relacije so lahko razdeljene na več kosov poti.
const samePt = (a, b) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9;
function assemble(ways) {
  const pool = ways.filter((w) => w && w.length > 1).map((w) => w.slice()), rings = [];
  while (pool.length) {
    let cur = pool.shift(), guard = 0;
    while (!samePt(cur[0], cur[cur.length - 1]) && guard++ < 500) {
      const end = cur[cur.length - 1];
      const i = pool.findIndex((w) => samePt(w[0], end) || samePt(w[w.length - 1], end));
      if (i < 0) break;
      let w = pool.splice(i, 1)[0]; if (!samePt(w[0], end)) w = w.reverse();
      cur = cur.concat(w.slice(1));
    }
    if (cur.length > 3 && samePt(cur[0], cur[cur.length - 1])) rings.push(cur);
  }
  return rings;
}
function polysOf(el) {
  if (el.type === 'way' && el.geometry && el.geometry.length > 3) return [{ outer: el.geometry, holes: [] }];
  if (el.type !== 'relation' || !el.members) return [];
  const outers = assemble(el.members.filter((m) => m.role !== 'inner' && m.geometry).map((m) => m.geometry));
  const inners = assemble(el.members.filter((m) => m.role === 'inner' && m.geometry).map((m) => m.geometry));
  const polys = outers.map((o) => ({ outer: o, holes: [] }));
  const ll = (r) => r.map((g) => [g.lon, g.lat]);
  for (const h of inners) { const host = polys.find((q) => inside([h[0].lon, h[0].lat], ll(q.outer))); if (host) host.holes.push(h); }
  return polys;
}
const ringsOf = (el) => polysOf(el).map((q) => q.outer);
// Stavbe šole. Deluje za vse načine vrisa v OSM:
// (1) šola je območje (way/relation) → vse stavbe znotraj njega (tudi velike kampuse, prek bbox),
// (2) šola je le točka ali naslov → najbližje šolsko območje v 300 m, sicer skupina sosednjih stavb okoli točke.
function parseElements(res, P) {
  const schools = [], blds = [], parts = [];
  const local = (ring) => { const pts = ring.map((g) => P(g.lat, g.lon)); const f = pts[0], l = pts[pts.length - 1]; if (pts.length > 3 && f[0] === l[0] && f[1] === l[1]) pts.pop(); return pts; };
  for (const el of res.elements || []) {
    const tags = el.tags || {};
    polysOf(el).forEach((q, k) => {
      const item = { pts: local(q.outer), holes: q.holes.map(local), tags, id: `${el.type}${el.id}:${k}` };
      if (tags.amenity === 'school') schools.push(item);
      if (tags.building && tags.building !== 'no') blds.push(item);
      if (tags['building:part'] && tags['building:part'] !== 'no') parts.push(item);
    });
  }
  return { schools, blds, parts };
}
const minDist = (a, b) => Math.min(...a.pts.flatMap((p) => b.pts.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))));
function clusterAround(blds, maxStart = 120) {
  const near = blds.filter((b) => polyArea(b.pts) > 40).map((b) => ({ b, d: inside([0, 0], b.pts) ? 0 : Math.min(...b.pts.map((p) => Math.hypot(...p))) })).sort((x, y) => x.d - y.d);
  if (!near.length || near[0].d > maxStart) return [];
  const chosen = [near[0].b];
  const isSchoolish = (b) => /school|sports_hall|gymnasium|kindergarten/.test(b.tags.building) || b.tags.amenity === 'school';
  let grew = true;
  while (grew) {
    grew = false;
    for (const { b } of near) {
      if (chosen.includes(b)) continue;
      const d = Math.min(...chosen.map((c) => minDist(b, c)));
      if (d < 6 || (isSchoolish(b) && d < 40)) { chosen.push(b); grew = true; }
    }
  }
  return chosen;
}
async function fetchBuildings(lat, lon, osm) {
  const P = project(lat, lon);
  let site = null, chosen = [], allParts = [];
  if (!osm && schoolIndex) { // zadetek po naslovu: najbližja šola s seznama (do 150 m)
    const near = schoolIndex.map((x) => [Math.hypot(...P(x.lat, x.lon)), x]).sort((a, b) => a[0] - b[0])[0];
    if (near && near[0] < 150) osm = { t: near[1].t, id: near[1].id };
  }
  const pre = osm ? await staticJson(`buildings/${osm.t}${osm.id}.json`) : null;
  if (pre && (osm.t === 'w' || osm.t === 'r')) {
    const { schools, blds, parts } = parseElements(pre, P);
    site = schools[0] || null; allParts = parts;
    chosen = site ? blds.filter((b) => inside(centroid(b.pts), site.pts) || b.id.split(':')[0] === site.id.split(':')[0]) : blds;
  } else if (pre && osm.t === 'n') {
    const { schools, blds, parts } = parseElements(pre, P);
    allParts = parts;
    const dist = (x) => (inside([0, 0], x.pts) ? 0 : Math.min(...x.pts.map((q) => Math.hypot(...q))));
    site = schools.sort((x, y) => dist(x) - dist(y)).find((x) => dist(x) < 120) || null;
    if (site) chosen = blds.filter((b) => inside(centroid(b.pts), site.pts));
    if (!chosen.length) chosen = clusterAround(blds);
  }
  if (!chosen.length && osm && (osm.t === 'w' || osm.t === 'r')) {
    const sel = osm.t === 'w' ? `way(${osm.id})` : `rel(${osm.id})`;
    const first = await overpass(`[out:json][timeout:25];${sel};out tags geom;`);
    const el = (first.elements || [])[0];
    const bb = el && el.bounds;
    if (bb) {
      const pad = 0.0003;
      const box = `(${bb.minlat - pad},${bb.minlon - pad},${bb.maxlat + pad},${bb.maxlon + pad})`;
      const res = await overpass(`[out:json][timeout:25];(way["building"]${box};relation["building"]${box};way["building:part"]${box};relation["building:part"]${box};);out tags geom;`);
      const { blds, parts } = parseElements(res, P);
      allParts = parts;
      const s0 = parseElements(first, P);
      site = s0.schools[0] || null;
      if (site) chosen = blds.filter((b) => inside(centroid(b.pts), site.pts));
      if (el.tags && el.tags.building) chosen.push(...s0.blds);
    }
  }
  if (!chosen.length) {
    const res = await overpass(`[out:json][timeout:25];
(way(around:300,${lat},${lon})["amenity"="school"];relation(around:300,${lat},${lon})["amenity"="school"];)->.s;
(way(around:250,${lat},${lon})["building"];relation(around:250,${lat},${lon})["building"];way(around:250,${lat},${lon})["building:part"];relation(around:250,${lat},${lon})["building:part"];)->.b;
(.s;.b;);out tags geom;`);
    const { schools, blds, parts } = parseElements(res, P);
    allParts = parts;
    const dist = (x) => (inside([0, 0], x.pts) ? 0 : Math.min(...x.pts.map((p) => Math.hypot(...p))));
    schools.sort((x, y) => dist(x) - dist(y));
    site = schools.find((x) => dist(x) < 120) || null;
    if (site) chosen = blds.filter((b) => inside(centroid(b.pts), site.pts) || b.tags.amenity === 'school');
    if (!chosen.length) chosen = clusterAround(blds);
  }
  const seen = new Set();
  chosen = chosen.filter((b) => !seen.has(b.id) && seen.add(b.id) && polyArea(b.pts) > 25);
  // Deli stavb (building:part) z lastnimi višinami: pripadajo stavbi, v kateri leži njihovo središče.
  const buildings = chosen.map((b) => {
    const out = toBuilding(b);
    const mine = allParts.filter((q) => q.id.split(':')[0] !== b.id.split(':')[0] && inside(centroid(q.pts), b.pts));
    if (mine.length) { out.parts = mine.map(toBuilding); out.h = Math.max(...out.parts.map((q) => q.h + (q.roof ? q.roof.h : 0))); }
    return out;
  });
  return { site: site ? site.pts : null, buildings };
}

// ---- Seznam vseh šol v Sloveniji (OSM, shranjen v brskalnik za 30 dni) ----------
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\bp\.?\s?o\.?\s?s\b\.?/g, 'podruznicna osnovna sola ').replace(/\bo\.?\s?s\b\.?/g, 'osnovna sola ')
  .replace(/\bs\.?\s?c\b\.?/g, 'solski center ').replace(/[^a-z0-9]+/g, ' ').trim();
let schoolIndex = null;
async function loadSchoolIndex(force = false) {
  if (schoolIndex && !force) return schoolIndex;
  try {
    const c = JSON.parse(localStorage.getItem('eus-si-schools'));
    if (!force && c && c.v === 2 && Date.now() - c.at < 7 * 864e5) return (schoolIndex = c.list);
  } catch (e) { /* ni shranjeno */ }
  const pre = await staticJson('schools-si.json');
  if (pre && pre.list && pre.list.length) {
    pre.list.forEach((x) => { x.k = norm(`${x.n} ${x.a}`); });
    return (schoolIndex = pre.list);
  }
  const res = await overpass(`[out:json][timeout:90];area["ISO3166-1"="SI"][admin_level=2]->.si;(nwr["amenity"="school"](area.si););out center tags;`, 60000);
  const list = [];
  for (const el of res.elements || []) {
    const t = el.tags || {}, name = t.name || t['name:sl'] || t.official_name;
    if (!name) continue;
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null) continue;
    const street = [t['addr:street'] || t['addr:place'], t['addr:housenumber']].filter(Boolean).join(' ');
    const city = t['addr:city'] || t['addr:place'] || '';
    list.push({ t: el.type[0], id: el.id, n: name, a: [street, [t['addr:postcode'], city].filter(Boolean).join(' ')].filter(Boolean).join(', '), lat: +lat.toFixed(6), lon: +lon.toFixed(6), os: /osnovna sola|podruznicna|\bos\b/.test(norm(name)) ? 1 : 0 });
  }
  list.forEach((x) => { x.k = norm(`${x.n} ${x.a}`); });
  try { localStorage.setItem('eus-si-schools', JSON.stringify({ v: 2, at: Date.now(), list })); } catch (e) { /* prevelik ali zasebni način */ }
  return (schoolIndex = list);
}
function searchSchools(list, q, n = 8) {
  const all = norm(q).split(' ').filter(Boolean);
  if (!all.length) return [];
  // »osnovna šola« ipd. ni obvezno: podružnice so pogosto vpisane le kot »Podružnična šola X«.
  const SOFT = new Set(['osnovna', 'sola', 'podruznicna']);
  const words = all.some((w) => !SOFT.has(w)) ? all.filter((w) => !SOFT.has(w)) : all;
  const scored = [];
  for (const x of list) {
    if (!words.every((w) => x.k.includes(w))) continue;
    const nameN = norm(x.n);
    const score = words.reduce((s, w) => s + (new RegExp(`\\b${w}`).test(nameN) ? 2 : new RegExp(`\\b${w}`).test(x.k) ? 1 : 0.5), 0) + x.os;
    scored.push([score, x]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].n.length - b[1].n.length).slice(0, n).map((s) => s[1]);
}

const num = (v) => { const x = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : null; };
function toBuilding(b) {
  const t = b.tags, name = `${t.name || ''} ${t.description || ''}`.toLowerCase();
  const gym = /sports_hall|gymnasium|sports_centre/.test(`${t.building} ${t['building:part']}`) || t.leisure === 'sports_hall' || /telovadnic|dvoran/.test(name);
  const lv = num(t['building:levels']), minLv = num(t['building:min_level']);
  const levels = lv > 0 ? lv : gym ? 1 : 2;
  const shape = t['roof:shape'];
  const pitched = ['gabled', 'hipped', 'pyramidal', 'half-hipped', 'skillion'].includes(shape);
  let roofH = pitched ? num(t['roof:height']) : 0;
  if (pitched && roofH == null) { const rl = num(t['roof:levels']); roofH = rl != null ? rl * 2.6 : null; }
  const total = num(t.height);
  let wallTop = total != null && total > 2 ? total - (roofH || 0) : gym ? 8.5 : levels * ASSUME.floorH;
  const minH = num(t.min_height) ?? (minLv != null ? minLv * ASSUME.floorH : 0);
  const rd = (q) => q.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]);
  const area = polyArea(b.pts) - sum((b.holes || []).map(polyArea));
  const out = { pts: rd(b.pts), holes: (b.holes || []).map(rd), levels, h: Math.max(wallTop, minH + 2.5), minH, kind: gym ? 'gym' : 'school', area: Math.round(area), levelsKnown: lv != null || total != null };
  if (pitched) out.roof = { shape, h: roofH };
  const col = (v) => (/^#?[0-9a-f]{3,6}$|^[a-z]+$/i.test(v || '') ? v : null);
  if (col(t['building:colour'])) out.colour = t['building:colour'];
  if (col(t['roof:colour'])) out.roofColour = t['roof:colour'];
  return out;
}
function syntheticBuildings(pupils = 450) {
  const s = Math.sqrt(pupils / 450);
  const rect = (x, y, w, d) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
  return [
    { pts: rect(-35 * s, -7 * s, 70 * s, 14 * s), levels: 2, h: 7.2, kind: 'school' },
    { pts: rect(21 * s, 7 * s, 14 * s, 34 * s), levels: 2, h: 7.2, kind: 'school' },
    { pts: rect(-35 * s, 12 * s, 32 * s, 22 * s), levels: 1, h: 8.5, kind: 'gym' },
  ].map((b) => ({ ...b, area: Math.round(polyArea(b.pts)), levelsKnown: false }));
}

// Ocene, ki jih šola lahko prepiše.
function estimate(p) {
  const floor = sum(p.buildings.map((b) => b.area * (b.kind === 'gym' ? 1 : b.levels)));
  const roof = sum(p.buildings.filter((b) => b.area > 150).map((b) => b.area));
  const est = {
    floorArea: Math.round(floor),
    pupils: Math.max(60, Math.min(1300, Math.round(floor / ASSUME.m2PerPupil / 10) * 10)),
  };
  est.annualKwh = Math.round(floor * ASSUME.kwhPerM2 / 1000) * 1000;
  est.pvKwp = Math.round(Math.min(roof * ASSUME.roofShare / ASSUME.pvM2PerKwp, est.annualKwh / 1150));
  est.goal = ASSUME.goal;
  return est;
}
const val = (p, key) => (p.user && p.user[key] != null && p.user[key] !== '' ? +p.user[key] : p.est[key]);
const isUser = (p, key) => p.user && p.user[key] != null && p.user[key] !== '';

const PROFILE_V = 3; // povečaj, ko se spremeni branje stavb: shranjene šole se takrat ponovno naložijo
async function buildProfile({ id, name, address, lat, lon, note, osm }, onStep = () => {}) {
  const p = { v: PROFILE_V, id, name, address, lat, lon, note, osm, user: {}, sources: {}, created: new Date().toISOString() };
  onStep('Nalagam obrise stavb iz OpenStreetMap …');
  try {
    const r = await fetchBuildings(lat, lon, osm);
    p.site = r.site; p.buildings = r.buildings;
    p.sources.buildings = r.buildings.length ? 'osm' : 'synthetic';
  } catch (e) { p.buildings = []; p.sources.buildings = 'synthetic'; p.osmError = String(e.message || e); }
  if (!p.buildings.length) p.buildings = syntheticBuildings();
  p.est = estimate(p);
  return p;
}

// ---- Vreme (Open-Meteo, brez ključa) -------------------------------------
const weatherCache = {};
async function fetchWeather(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = weatherCache[key];
  if (cached && Date.now() - cached.at < 30 * 60e3) return cached.days;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=shortwave_radiation,temperature_2m,cloud_cover&past_days=45&forecast_days=3&timezone=Europe%2FLjubljana`;
  const r = await getJson(url);
  const days = {};
  r.hourly.time.forEach((ts, i) => {
    const d = ts.slice(0, 10), h = +ts.slice(11, 13);
    days[d] = days[d] || { ghi: new Array(24).fill(null), temp: new Array(24).fill(null), cloud: new Array(24).fill(null) };
    days[d].ghi[h] = r.hourly.shortwave_radiation[i]; days[d].temp[h] = r.hourly.temperature_2m[i]; days[d].cloud[h] = r.hourly.cloud_cover[i];
  });
  const means = Object.values(days).map((d) => d.temp.filter((v) => v != null)).filter((a) => a.length > 12).map((a) => sum(a) / a.length);
  if (means.length) Object.defineProperty(days, '_ref', { value: sum(means) / means.length, enumerable: false });
  weatherCache[key] = { at: Date.now(), days };
  return days;
}
// Brez povezave: jasno nebo × naključna oblačnost (jasno označeno).
function synthWeather(date, lat, rng) {
  const doy = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / 864e5);
  const decl = 23.45 * Math.sin((2 * Math.PI / 365) * (284 + doy)) * Math.PI / 180, phi = lat * Math.PI / 180;
  const cloud = 0.25 + 0.75 * rng();
  const ghi = Array.from({ length: 24 }, (_, h) => {
    const ha = (h + 0.5 - 12) * 15 * Math.PI / 180;
    const sinAlt = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha);
    return Math.max(0, 1000 * sinAlt * 0.75) * (1 - 0.75 * cloud);
  });
  const m = date.getMonth();
  return { ghi, temp: Array.from({ length: 24 }, (_, h) => T_REF[m] + 4 * Math.sin((h - 9) / 24 * 2 * Math.PI) + (rng() - 0.5) * 6), cloud: new Array(24).fill(cloud * 100), synthetic: true };
}

// ---- Model dneva ---------------------------------------------------------------
function seeded(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; }; }
const kCache = {};
function scaleK(annual, year) {
  const key = `${annual}:${year}`;
  if (kCache[key]) return kCache[key];
  let tot = 0;
  for (let d = new Date(year, 0, 1); d.getFullYear() === year; d = addDays(d, 1)) tot += MONTH_F[d.getMonth()] * (isSchoolDay(d) ? SUM_SCHOOL : SUM_OFF);
  return (kCache[key] = annual / tot);
}
function expectedDay(p, date) {
  const k = scaleK(val(p, 'annualKwh'), date.getFullYear()) * MONTH_F[date.getMonth()];
  return (isSchoolDay(date) ? SHAPE_SCHOOL : SHAPE_OFF).map((v) => v * k);
}
const hourly = (arr24) => Array.from({ length: T }, (_, t) => {
  const x = t / 4 + 0.125 - 0.5, h = Math.floor(x), f = x - h;
  const a = arr24[Math.max(0, Math.min(23, h))] ?? 0, b = arr24[Math.max(0, Math.min(23, h + 1))] ?? 0;
  return a + (b - a) * f;
});
function dayModel(p, date, weather, now) {
  const key = iso(date), rng = seeded(`${p.id}:${key}`);
  const w = weather[key] || synthWeather(date, p.lat, seeded(`w:${p.id}:${key}`));
  const m = date.getMonth(), school = isSchoolDay(date);
  const exp = expectedDay(p, date);
  const tmean = sum(w.temp) / 24;
  const heatMonth = m <= 3 || m >= 9;
  // Referenca: povprečje zadnjih tednov na tej lokaciji (deluje za Koper in Kranjsko Goro), sicer tipična vrednost.
  const ref = weather._ref ?? T_REF[m];
  const tempF = heatMonth ? 1 + 0.008 * Math.max(-8, Math.min(12, ref - tmean)) : 1 + 0.006 * Math.max(0, tmean - 24);
  const peak = Math.max(...exp);
  const events = [];
  let load;
  const meter = p.meter && p.meter[key];
  if (meter) {
    load = meter.map((v) => (v == null ? null : v / DT));
  } else {
    // Šola, ki se trudi, porabi okoli 7 % manj od pričakovanega; dogodki (in mraz) jo potisnejo v rdeče.
    const dayNoise = 0.91 + (rng() - 0.5) * 0.06;
    load = exp.map((v) => v * tempF * dayNoise * (1 + (rng() - 0.5) * 0.06));
    if (school && rng() < 0.22) { events.push('night'); load = load.map((v, t) => (t < 26 || t >= 72 ? v + 0.12 * peak : v)); }
    if (!school && rng() < 0.2) { events.push('weekend'); load = load.map((v, t) => (t >= 32 && t < 80 ? v + 0.35 * peak : v)); }
    if (school && rng() < 0.2) { events.push('peak'); load = load.map((v, t) => (t >= 26 && t < 38 ? v + 0.3 * peak : v)); }
  }
  const kwp = val(p, 'pvKwp');
  const pv = hourly(w.ghi).map((g) => Math.max(0, kwp * (g / 1000) * ASSUME.pr * TILT_GAIN[m]));
  // Proračun upošteva vreme (v mrazu je dovoljeno malo več), da je rdeče posledica vedenja, ne zime.
  const budgetTotal = sum(exp) * DT * tempF * (1 - val(p, 'goal') / 100);
  // Do kje imamo podatke? Danes: do zdaj. Pretekli dnevi: cel dan.
  const isToday = key === iso(now);
  const nowStep = isToday ? Math.floor((now.getHours() * 60 + now.getMinutes()) / 15) : T;
  let lastStep = T;
  if (isToday) lastStep = nowStep + 1;
  if (meter) { lastStep = 0; meter.forEach((v, t) => { if (v != null) lastStep = t + 1; }); if (isToday) lastStep = Math.min(lastStep, nowStep + 1); }
  let cum = 0, cumBudget = 0, over = null, grid = 0, cost = 0, self = 0, used = 0, sun = 0;
  const cumArr = [];
  const budgetShape = exp.map((v) => v * DT * tempF * (1 - val(p, 'goal') / 100));
  for (let t = 0; t < T; t++) {
    if (t < lastStep && load[t] != null) {
      const e = load[t] * DT, s = Math.min(load[t], pv[t]) * DT;
      cum += e; used += e; self += s; sun += pv[t] * DT;
      const g = e - s; grid += g;
      cost += g * (t >= 24 && t < 88 ? ASSUME.priceDay : ASSUME.priceNight);
      if (over == null && cum > budgetTotal) over = t + 1;
    }
    cumBudget += budgetShape[t];
    cumArr.push(cum);
  }
  const budgetSoFar = sum(budgetShape.slice(0, lastStep));
  const projected = used + (isToday && !meter ? sum(exp.slice(lastStep)) * DT * tempF : 0);
  const done = lastStep >= T;
  const ok = done ? used <= budgetTotal : used <= budgetSoFar;
  const night = sum(load.slice(0, 26).concat(load.slice(72)).map((v) => v || 0)) * DT, nightExp = sum(exp.slice(0, 26).concat(exp.slice(72))) * DT;
  return {
    key, date, school, w, exp, load, pv, used, self, sun, grid, cost, budgetTotal, budgetSoFar, projected, over, done, ok, lastStep,
    isToday, tempF, tmean, events, kwp, meter: !!meter, synthetic: !!w.synthetic, night, nightExp, peak,
  };
}

// ---- Energijska ura (SVG) ------------------------------------------------------
function clockSvg(dm) {
  const C = 160, R0 = 92, R1 = 140, ang = (t) => (t / T) * 2 * Math.PI - Math.PI / 2;
  const pt = (r, t) => [C + r * Math.cos(ang(t)), C + r * Math.sin(ang(t))];
  const maxKw = Math.max(1, ...dm.exp.map((v) => v * 1.15), ...dm.load.map((v) => v || 0));
  const maxPv = Math.max(1, dm.kwp * 0.8, ...dm.pv);
  let bars = '';
  for (let t = 0; t < T; t++) {
    const l = dm.load[t];
    const a0 = ang(t + 0.12), a1 = ang(t + 0.88);
    const seg = (r0, r1, cls) => { const p = (r, a) => `${(C + r * Math.cos(a)).toFixed(1)} ${(C + r * Math.sin(a)).toFixed(1)}`; return `<path class="${cls}" d="M${p(r0, a0)} L${p(r1, a0)} A${r1} ${r1} 0 0 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 0 0 ${p(r0, a0)}Z"/>`; };
    if (dm.pv[t] > 0.05) bars += seg(R1 + 4, R1 + 4 + 16 * dm.pv[t] / maxPv, 'ck-sun');
    if (t >= dm.lastStep || l == null) { bars += seg(R0, R0 + (R1 - R0) * dm.exp[t] / maxKw, 'ck-future'); continue; }
    const h = (R1 - R0) * l / maxKw, s = Math.min(l, dm.pv[t]) / l;
    const overNow = dm.over != null && t >= dm.over - 1;
    bars += seg(R0, R0 + h * s, 'ck-self');
    bars += seg(R0 + h * s, R0 + h, overNow ? 'ck-over' : 'ck-grid');
  }
  // Notranji obroč: poraba proti proračunu
  const frac = dm.used / dm.budgetTotal;
  const arc = (r, f, cls) => {
    if (f <= 0) return '';
    const f1 = Math.min(f, 0.9999), a = -Math.PI / 2 + f1 * 2 * Math.PI;
    return `<path class="${cls}" d="M${C} ${C - r} A${r} ${r} 0 ${f1 > 0.5 ? 1 : 0} 1 ${(C + r * Math.cos(a)).toFixed(1)} ${(C + r * Math.sin(a)).toFixed(1)}"/>`;
  };
  const tone = dm.ok ? 'green' : 'red';
  const ticks = [0, 6, 12, 18].map((h) => { const [x, y] = pt(R1 + 30, h * 4); return `<text x="${x.toFixed(0)}" y="${(y + 5).toFixed(0)}" text-anchor="middle" class="ck-tick">${h}h</text>`; }).join('');
  let hand = '';
  if (dm.isToday) { const [x, y] = pt(R1 + 4, dm.lastStep); const [x0, y0] = pt(R0 - 8, dm.lastStep); hand = `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="ck-hand"/>`; }
  let overMark = '';
  if (dm.over != null) { const [x, y] = pt(R0 - 12, dm.over); overMark = `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" class="ck-overdot"/>`; }
  const big = dm.isToday && !dm.done ? (dm.ok ? 'Na poti v zelenem' : 'Že v rdečem') : (dm.ok ? 'V zelenem' : 'V rdečem');
  return `<svg viewBox="-20 -20 360 360" class="ck ck-${tone}" role="img" aria-label="Energijska ura: ${big}. Porabljeno ${fmt(dm.used)} od ${fmt(dm.budgetTotal)} kWh proračuna.">
    <circle cx="${C}" cy="${C}" r="${R0 - 12}" class="ck-face"/>
    <circle cx="${C}" cy="${C}" r="${R0 - 12}" class="ck-ring-bg"/>
    ${arc(R0 - 12, Math.min(1, frac), 'ck-ring')}${frac > 1 ? arc(R0 - 24, frac - 1, 'ck-ring-over') : ''}
    ${bars}${ticks}${hand}${overMark}
    ${dm.isToday && !dm.done ? `<text x="${C}" y="${C - 40}" text-anchor="middle" class="ck-small">${dm.ok ? 'zaenkrat' : 'danes'}</text><text x="${C}" y="${C - 14}" text-anchor="middle" class="ck-big">${dm.ok ? 'v zelenem' : 'že v rdečem'}</text>` : `<text x="${C}" y="${C - 14}" text-anchor="middle" class="ck-big">${big}</text>`}
    <text x="${C}" y="${C + 14}" text-anchor="middle" class="ck-num">${fmt(dm.used)} / ${fmt(dm.budgetTotal)} kWh</text>
    <text x="${C}" y="${C + 34}" text-anchor="middle" class="ck-small">${fmt(dm.cost, 2)} € za elektriko</text>
  </svg>`;
}

// ---- Kaj lahko jutri narediš bolje? ------------------------------------------
function bestWindow(dm) {
  let best = -1, at = 44;
  for (let t = 28; t <= 64; t++) { const s = sum(dm.pv.slice(t, t + 8)); if (s > best) { best = s; at = t; } }
  return [at, at + 8];
}
function tipsFor(p, dm, tomorrow) {
  const tips = [];
  const extraNight = dm.night - dm.nightExp * (1 - val(p, 'goal') / 100);
  if (dm.events.includes('night') || (dm.meter && extraNight > 0.06 * dm.budgetTotal)) {
    tips.push({ icon: '🌙', title: 'Pred odhodom ugasni vse', text: `Ponoči je šola porabila ${fmt(dm.night)} kWh${dm.meter ? '' : ', več kot običajno'}. Računalniki, projektorji in table v pripravljenosti porabljajo tudi, ko nikogar ni. Zadnji v učilnici pritisne stikalo.` });
  }
  if (dm.events.includes('weekend') || (!dm.school && !dm.ok)) {
    tips.push({ icon: '🏫', title: 'Prazna šola naj počiva', text: `Šola je bila prazna, a je porabila ${fmt(dm.used)} kWh. Preverite, kaj je ostalo prižgano: luči na hodnikih, telovadnica, grelniki vode.` });
  }
  if (dm.events.includes('peak')) {
    tips.push({ icon: '⏱️', title: 'Ne vse ob istem času', text: 'Zjutraj se je hkrati vklopilo veliko naprav (kuhinja, prezračevanje, računalnice). Pečice in pomivalni stroj naj začnejo pol ure kasneje.' });
  }
  if (dm.tempF > 1.03) {
    tips.push({ icon: '🪟', title: 'Zračite na kratko', text: `Bilo je mrzlo (povprečno ${fmt(dm.tmean)} °C). Proračun to že upošteva, a vsaka toplota, ki uide skozi okno, pomeni več dela za črpalke in prezračevanje. Okna odprite na široko za 5 minut, ne na kip cel dan, in zapirajte vrata na hodnik.` });
  }
  if (tomorrow) {
    const [a, b] = bestWindow(tomorrow);
    const sunKwh = sum(tomorrow.pv) * DT;
    if (val(p, 'pvKwp') > 0 && sunKwh > 5) tips.push({ icon: '☀️', title: `Jutri sonce najbolj sije med ${clock(a)} in ${clock(b)}`, text: `Takrat bodo paneli dali največ (jutri skupaj približno ${fmt(sunKwh)} kWh). Ta čas izkoristite za peko, pomivanje in polnjenje prenosnikov.` });
  }
  if (!tips.length) tips.push({ icon: '🔍', title: 'Poiščite skritega porabnika', text: 'Poraba je bila malo nad ciljem brez očitnega razloga. Razred, ki najde napravo, ki je ves dan prižgana brez potrebe, dobi točko.' });
  return tips.slice(0, 4);
}

// ---- 3D model ---------------------------------------------------------------
function createScene(host) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 0.6; controls.maxPolarAngle = Math.PI * 0.47;
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  scene.add(new THREE.HemisphereLight(0xdff1ff, 0x8a8f7a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); scene.add(sun); scene.add(sun.target);
  const group = new THREE.Group(); scene.add(group);
  let alive = true, radius = 60;
  const mats = {
    roof: new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.8 }),
    pitched: new THREE.MeshStandardMaterial({ color: 0xa8553d, roughness: 0.85, side: THREE.DoubleSide }),
    pv: new THREE.MeshStandardMaterial({ color: 0x1d3c78, roughness: 0.35, metalness: 0.3 }),
    edge: new THREE.LineBasicMaterial({ color: 0x5b6470, transparent: true, opacity: 0.5 }),
  };
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshStandardMaterial({ color: 0xd6e6c3, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const statusRing = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 96), new THREE.MeshBasicMaterial({ color: 0x1baf7a, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
  statusRing.rotation.x = -Math.PI / 2; statusRing.position.y = 0.08; scene.add(statusRing);
  const siteMat = new THREE.MeshStandardMaterial({ color: 0xb8c8a2, roughness: 1 });
  let aerial = null;

  // Fasada z okni: tekstura v metrih (ExtrudeGeometry da stenam UV v metrih), en kos = 3 m × 1 etaža.
  function facadeCanvas(gym) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 154;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#5d7389';
    if (gym) g.fillRect(6, 10, 116, 34); else g.fillRect(26, 36, 76, 70);
    g.fillStyle = 'rgba(255,255,255,.35)';
    if (gym) g.fillRect(62, 10, 4, 34); else g.fillRect(62, 36, 4, 70);
    return c;
  }
  const facadeImg = { school: facadeCanvas(false), gym: facadeCanvas(true) };
  const wallCache = {};
  function wallMat(kind, colour, h) {
    const key = `${kind}|${colour || ''}|${kind === 'gym' ? h.toFixed(1) : ''}`;
    if (wallCache[key]) return wallCache[key];
    const tex = new THREE.CanvasTexture(facadeImg[kind]);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const fh = kind === 'gym' ? h : ASSUME.floorH;
    tex.repeat.set(1 / 3, 1 / fh); tex.offset.set(0, -1 / fh);
    let col = new THREE.Color(kind === 'gym' ? 0xe3e8ee : 0xf2ede2);
    if (colour) { try { col = new THREE.Color(colour.startsWith('#') || !/^[0-9a-f]+$/i.test(colour) ? colour : `#${colour}`); } catch (e) { /* neznana barva */ } }
    return (wallCache[key] = new THREE.MeshStandardMaterial({ map: tex, color: col, roughness: 0.9 }));
  }
  const roofMat = (colour, pitched) => {
    if (!colour) return pitched ? mats.pitched : mats.roof;
    const m = (pitched ? mats.pitched : mats.roof).clone();
    try { m.color = new THREE.Color(/^[0-9a-f]{3,6}$/i.test(colour) ? `#${colour}` : colour); } catch (e) { /* ignore */ }
    return m;
  };
  // Usmerjen najmanjši pravokotnik (za strehe na dve kapi in štirikapnice).
  function obb(pts) {
    let best = null;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
      const a = Math.atan2(y2 - y1, x2 - x1), c = Math.cos(a), si = Math.sin(a);
      const us = pts.map(([x, y]) => x * c + y * si), vs = pts.map(([x, y]) => -x * si + y * c);
      const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
      const area = (u1 - u0) * (v1 - v0);
      if (!best || area < best.area) best = { area, a, u0, u1, v0, v1 };
    }
    let { a, u0, u1, v0, v1 } = best;
    const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
    let L = u1 - u0, W = v1 - v0;
    if (W > L) { [L, W] = [W, L]; a += Math.PI / 2; }
    const c = Math.cos(best.a), si = Math.sin(best.a);
    return { cx: uc * c - vc * si, cy: uc * si + vc * c, a, L, W, fill: polyArea(pts) / best.area };
  }
  function pitchedRoof(b) {
    const o = obb(b.pts);
    if (o.fill < 0.8) return null; // zapletena oblika: ostane ravna streha
    const rh = b.roof.h ?? Math.min(o.W * 0.32, 7);
    const c = Math.cos(o.a), si = Math.sin(o.a), y0 = b.h;
    const P = (u, v, z) => [o.cx + u * c - v * si, z, -(o.cy + u * si + v * c)];
    const L = o.L / 2, W = o.W / 2;
    const A = P(-L, -W, y0), B = P(L, -W, y0), C = P(L, W, y0), D = P(-L, W, y0);
    let tris;
    if (b.roof.shape === 'pyramidal') { const T = P(0, 0, y0 + rh); tris = [A, B, T, B, C, T, C, D, T, D, A, T]; }
    else if (b.roof.shape === 'skillion') { const C2 = P(L, W, y0 + rh), D2 = P(-L, W, y0 + rh); tris = [A, B, C2, A, C2, D2, B, C, C2, A, D2, D, D, C, C2, D, C2, D2]; }
    else {
      const inset = b.roof.shape === 'gabled' ? 0 : Math.min(W, L * 0.45);
      const R1 = P(-L + inset, 0, y0 + rh), R2 = P(L - inset, 0, y0 + rh);
      tris = [A, B, R2, A, R2, R1, C, D, R1, C, R1, R2, D, A, R1, B, C, R2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
    g.computeVertexNormals();
    return g;
  }
  function addVolume(b, parent) {
    const sh = shapeOf(b.pts);
    (b.holes || []).forEach((h) => { const hp = new THREE.Path(); h.forEach(([x, y], i) => (i ? hp.lineTo(x, y) : hp.moveTo(x, y))); sh.holes.push(hp); });
    const depth = Math.max(1, b.h - (b.minH || 0));
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const roofG = b.roof ? pitchedRoof(b) : null;
    const mesh = new THREE.Mesh(g, [roofMat(b.roofColour, false), wallMat(b.kind, b.colour, depth)]);
    mesh.position.y = b.minH || 0;
    mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), mats.edge); edges.position.y = mesh.position.y; parent.add(edges);
    if (roofG) { const r = new THREE.Mesh(roofG, roofMat(b.roofColour, true)); r.castShadow = true; parent.add(r); }
    return !roofG;
  }

  function shapeOf(pts, s = 1) {
    const [cx, cy] = centroid(pts);
    const sh = new THREE.Shape();
    pts.forEach(([x, y], i) => { const X = cx + (x - cx) * s, Y = cy + (y - cy) * s; i ? sh.lineTo(X, Y) : sh.moveTo(X, Y); });
    return sh;
  }
  function setProfile(p) {
    group.clear();
    const all = p.buildings.flatMap((b) => b.pts);
    const [cx, cy] = centroid(all);
    radius = Math.max(30, ...all.map(([x, y]) => Math.hypot(x - cx, y - cy)));
    group.position.set(-cx, 0, cy);
    if (p.site) {
      const g = new THREE.ShapeGeometry(shapeOf(p.site)); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, siteMat); m.position.y = 0.04; m.receiveShadow = true; group.add(m);
    }
    const pvLeft = Math.round(val(p, 'pvKwp') / 0.42); // en modul ≈ 420 W
    const flatRoofs = [];
    for (const b of p.buildings) {
      if (b.parts && b.parts.length) b.parts.forEach((q) => { if (addVolume(q, group)) flatRoofs.push(q); });
      else if (addVolume(b, group)) flatRoofs.push(b);
    }
    const byRoof = flatRoofs.filter((b) => !(b.holes && b.holes.length > 0 && b.area < 200)).sort((x, y) => y.area - x.area);
    const panelGeo = new THREE.BoxGeometry(1.7, 0.12, 1.0);
    const spots = [];
    for (const b of byRoof) {
      if (spots.length >= pvLeft || b.area < 60) continue;
      const xs = b.pts.map((q) => q[0]), ys = b.pts.map((q) => q[1]);
      const ok = (x, y) => [[-1.1, -0.8], [1.1, -0.8], [1.1, 0.8], [-1.1, 0.8]].every(([dx, dy]) => inside([x + dx, y + dy], b.pts) && !(b.holes || []).some((h) => inside([x + dx, y + dy], h)));
      for (let y = Math.min(...ys) + 1.5; y < Math.max(...ys) - 1.2; y += 1.9) {
        for (let x = Math.min(...xs) + 1.5; x < Math.max(...xs) - 1.2; x += 2.0) {
          if (spots.length >= pvLeft) break;
          if (ok(x, y)) spots.push([x, b.h + 0.45, -y]);
        }
      }
    }
    if (spots.length) {
      const inst = new THREE.InstancedMesh(panelGeo, mats.pv, spots.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.35, 0, 0));
      spots.forEach(([x, y, z], i) => inst.setMatrixAt(i, m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1))));
      inst.castShadow = true; group.add(inst);
    }
    ground.scale.setScalar(radius * 1.45); statusRing.scale.setScalar(radius * 1.35);
    loadAerial(p, cx, cy, radius * 1.45);
    camera.position.set(radius * 1.45, radius * 1.2, radius * 1.75); controls.target.set(0, 4, 0);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -radius * 1.6; sun.shadow.camera.right = sun.shadow.camera.top = radius * 1.6; sun.shadow.camera.far = radius * 8; sun.shadow.camera.updateProjectionMatrix();
    resize();
  }
  // Letalski posnetek pod modelom, da se vidi, ali se obrisi ujemajo z resnično šolo.
  const TILE_SOURCES = [
    (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  ];
  let aerialToken = 0;
  function loadAerial(p, cx, cy, R) {
    const token = ++aerialToken;
    if (aerial) { group.remove(aerial); aerial = null; }
    const kx = Math.cos(p.lat * Math.PI / 180) * 111320, ky = 110540;
    const toLL = (x, y) => [p.lat + y / ky, p.lon + x / kx];
    const [latN, lonW] = toLL(cx - R, cy + R), [latS, lonE] = toLL(cx + R, cy - R);
    let z = 19;
    const tx = (lon) => ((lon + 180) / 360) * 2 ** z;
    const ty = (lat) => { const r = lat * Math.PI / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };
    while (z > 15 && (Math.floor(tx(lonE)) - Math.floor(tx(lonW)) + 1) * (Math.floor(ty(latS)) - Math.floor(ty(latN)) + 1) > 30) z--;
    const x0 = Math.floor(tx(lonW)), x1 = Math.floor(tx(lonE)), y0 = Math.floor(ty(latN)), y1 = Math.floor(ty(latS));
    const canvas = document.createElement('canvas'); canvas.width = (x1 - x0 + 1) * 256; canvas.height = (y1 - y0 + 1) * 256;
    const g = canvas.getContext('2d');
    const loadTile = (x, y, k = 0) => new Promise((res) => {
      if (k >= TILE_SOURCES.length) return res(false);
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => { g.drawImage(img, (x - x0) * 256, (y - y0) * 256); res(k === 0 ? 'esri' : 'osm'); };
      img.onerror = () => loadTile(x, y, k + 1).then(res);
      img.src = TILE_SOURCES[k](z, x, y);
    });
    const jobs = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(loadTile(x, y));
    Promise.all(jobs).then((r) => {
      if (token !== aerialToken || !r.some(Boolean)) return;
      aerialSource = r.includes('esri') ? 'esri' : 'osm';
      const lon = (X) => (X / 2 ** z) * 360 - 180, lat = (Y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / 2 ** z))) * 180) / Math.PI;
      const W0 = (lon(x0) - p.lon) * kx, E0 = (lon(x1 + 1) - p.lon) * kx, N0 = (lat(y0) - p.lat) * ky, S0 = (lat(y1 + 1) - p.lat) * ky;
      // mehak krožni rob
      const px = (x) => ((x - W0) / (E0 - W0)) * canvas.width, py = (y) => ((N0 - y) / (N0 - S0)) * canvas.height;
      const rr = (R / (E0 - W0)) * canvas.width;
      const mask = g.createRadialGradient(px(cx), py(cy), rr * 0.82, px(cx), py(cy), rr);
      mask.addColorStop(0, 'rgba(0,0,0,1)'); mask.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalCompositeOperation = 'destination-in'; g.fillStyle = mask; g.fillRect(0, 0, canvas.width, canvas.height);
      const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
      const geo = new THREE.PlaneGeometry(E0 - W0, N0 - S0); geo.rotateX(-Math.PI / 2);
      aerial = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 1, depthWrite: false }));
      aerial.position.set((W0 + E0) / 2, 0.06, -(N0 + S0) / 2); aerial.receiveShadow = true; aerial.renderOrder = -1;
      group.add(aerial);
      group.children.filter((c) => c.material === siteMat).forEach((c) => { c.visible = false; });
      onAerial && onAerial(aerialSource);
    });
  }
  let aerialSource = null, onAerial = null;
  function setStatus(ok, hour = 12) {
    statusRing.material.color.set(ok == null ? 0x9aa3ad : ok ? 0x1baf7a : 0xd92d20);
    const az = ((hour - 12) / 12) * Math.PI, el = Math.max(0.15, Math.cos(((hour - 12.5) / 7) * Math.PI / 2) * 0.9);
    sun.position.set(Math.sin(az) * radius * 3, el * radius * 3 + 5, Math.cos(az) * radius * 3);
  }
  function resize() {
    const w = host.clientWidth || 400, h = host.clientHeight || 300;
    renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
    camera.aspect = w / h; camera.fov = Math.min(65, w < h ? 38 * h / w * 0.8 : 38); camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(host);
  (function loop() { if (!alive) return; requestAnimationFrame(loop); if (!host.offsetParent) return; controls.update(); renderer.render(scene, camera); })();
  return { setProfile, setStatus, onAerial(fn) { onAerial = fn; if (aerialSource) fn(aerialSource); }, dispose() { alive = false; ro.disconnect(); renderer.dispose(); renderer.domElement.remove(); } };
}

// ---- Uvoz meritev (CSV iz Moj elektro ali merilnika šole) ------------------------
function parseMeterCsv(text) {
  const out = {};
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const parseDate = (s) => {
    s = s.replace(/"/g, '').trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    m = s.match(/^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})\s+(\d{1,2}):(\d{2})/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
    return null;
  };
  const rows = [];
  for (const line of lines) {
    const cells = line.split(/[;\t]|,(?=\s*"?[\d-])/).map((c) => c.replace(/"/g, '').trim());
    const i = cells.findIndex((c) => parseDate(c));
    if (i < 0) continue;
    const v = cells.slice(i + 1).map((c) => parseFloat(c.replace(/\s/g, '').replace(',', '.'))).find((x) => Number.isFinite(x));
    if (v == null) continue;
    rows.push([parseDate(cells[i]), v]);
  }
  if (!rows.length) return null;
  // Oznaka konca intervala (00:15 = prvih 15 minut) → premik nazaj.
  const endStamped = rows[0][0].getMinutes() === 15 && rows[0][0].getHours() === 0;
  for (const [d0, v] of rows) {
    const d = endStamped ? new Date(d0.getTime() - 15 * 60e3) : d0;
    const key = iso(d), t = Math.floor((d.getHours() * 60 + d.getMinutes()) / 15);
    out[key] = out[key] || new Array(T).fill(null);
    out[key][t] = (out[key][t] || 0) + v;
  }
  return out;
}

// ---- Pogled ---------------------------------------------------------------------
const SOURCES_HTML = `
  <li><b>Stavbe</b>: obrisi in število nadstropij iz <a href="https://www.openstreetmap.org" target="_blank" rel="noopener">OpenStreetMap</a>. Natančnejše površine in etaže ima <a href="https://ipi.eprostor.gov.si/jgp/" target="_blank" rel="noopener">kataster stavb (GURS, e-prostor)</a>, višine pa <a href="https://gis.arso.gov.si/evode/profile.aspx?id=atlas_voda_Lidar@Arso" target="_blank" rel="noopener">lidar ARSO</a>.</li>
  <li><b>Vreme in sonce</b>: <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> (sevanje in temperatura po urah, zadnjih 45 dni in napoved).</li>
  <li><b>Poraba</b>: dokler šola ne uvozi meritev, je ocena iz površine (${ASSUME.kwhPerM2} kWh/m² na leto). Pravo 15-minutno porabo šola izvozi na <a href="https://mojelektro.si" target="_blank" rel="noopener">mojelektro.si</a> (merilno mesto šole) in jo uvozi tukaj. Letno porabo najdete na računu ali v <a href="https://www.energetska-izkaznica.si" target="_blank" rel="noopener">energetski izkaznici</a> stavbe.</li>
  <li><b>Sončna elektrarna</b>: moč (kWp) pove upravljavec (občina, šola). Brez podatka je ocena iz velikosti strehe.</li>`;

function mountTwin(host, profile, { onChange, onDelete } = {}) {
  let p = profile, weather = {}, weatherState = 'loading', sel = iso(new Date()), scene = null, aerialSrc = null;
  host.innerHTML = `
    <div class="twin">
      <div class="card twin-head">
        <div><h2 class="twin-name"></h2><p class="sub twin-addr"></p></div>
        <div class="twin-badges"></div>
      </div>
      <div class="twin-grid">
        <div class="card twin-3d"><div class="twin-canvas"></div><p class="twin-cap"></p></div>
        <div class="card twin-clock">
          <div class="day-nav"><button data-d="-1" aria-label="Prejšnji dan">‹</button><strong class="day-name"></strong><button data-d="1" aria-label="Naslednji dan">›</button></div>
          <div class="ck-host"></div>
          <div class="ck-legend"><span><i style="background:var(--pv)"></i>sonce s strehe</span><span><i style="background:var(--load)"></i>iz lastnega sonca</span><span><i style="background:#8a94a3"></i>iz omrežja</span><span><i style="background:#d92d20"></i>čez proračun</span></div>
          <p class="ck-sentence"></p>
        </div>
        <div class="card twin-side">
          <h2>Zadnji tedni</h2>
          <p class="sub cal-sum"></p>
          <div class="cal" role="group" aria-label="Dnevi v zelenem in rdečem"></div>
          <div class="twin-better"></div>
        </div>
      </div>
      <details class="card twin-data">
        <summary>Podatki šole in viri <span class="sub">(kaj je izmerjeno, kaj ocenjeno)</span></summary>
        <form class="twin-form">
          <label>Učencev <input name="pupils" type="number" min="10" step="10"></label>
          <label>Površina stavb (m²) <input name="floorArea" type="number" min="100" step="10"></label>
          <label>Letna poraba elektrike (kWh) <input name="annualKwh" type="number" min="1000" step="1000"></label>
          <label>Sončna elektrarna (kWp) <input name="pvKwp" type="number" min="0" step="1"></label>
          <label>Cilj: manj kot običajno (%) <input name="goal" type="number" min="0" max="40" step="1"></label>
          <div class="twin-form-actions"><button type="submit" class="btn-dark">Shrani</button><button type="button" data-act="reset">Nazaj na ocene</button></div>
        </form>
        <div class="twin-meter">
          <p><b>Prave meritve porabe</b> (CSV, 15-minutni intervali, npr. izvoz iz Moj elektro): <input type="file" accept=".csv,.txt" class="meter-file"></p>
          <p class="sub meter-state"></p>
        </div>
        <ul class="twin-sources">${SOURCES_HTML}</ul>
        <p class="sub twin-note"></p>
        <div class="twin-form-actions"><button type="button" data-act="export">Izvozi profil šole (JSON)</button>${onDelete ? '<button type="button" data-act="delete">Odstrani šolo</button>' : ''}</div>
      </details>
    </div>`;
  const now = () => new Date();

  function badges() {
    const b = (ok, txt, title) => `<span class="badge ${ok ? 'b-real' : 'b-est'}" title="${esc(title)}">${ok ? '●' : '○'} ${txt}</span>`;
    const hasMeter = p.meter && Object.keys(p.meter).length;
    $('.twin-badges', host).innerHTML =
      b(p.sources.buildings === 'osm', p.sources.buildings === 'osm' ? `Stavbe: OSM (${p.buildings.length})` : 'Stavbe: shematsko', 'Obrisi stavb')
      + b(weatherState === 'ok', weatherState === 'ok' ? 'Vreme: Open-Meteo' : weatherState === 'loading' ? 'Vreme: nalagam …' : 'Vreme: brez povezave', 'Sevanje in temperatura')
      + b(hasMeter, hasMeter ? 'Poraba: meritve' : 'Poraba: ocena', 'Poraba elektrike')
      + b(isUser(p, 'pvKwp'), isUser(p, 'pvKwp') ? `SE: ${fmt(val(p, 'pvKwp'))} kWp` : `SE: ocena ${fmt(val(p, 'pvKwp'))} kWp`, 'Moč sončne elektrarne');
  }
  function fillForm() {
    const f = $('.twin-form', host);
    for (const k of ['pupils', 'floorArea', 'annualKwh', 'pvKwp']) { f[k].value = isUser(p, k) ? p.user[k] : ''; f[k].placeholder = `ocena: ${p.est[k]}`; }
    f.goal.value = isUser(p, 'goal') ? p.user.goal : ''; f.goal.placeholder = `privzeto: ${ASSUME.goal}`;
    const days = p.meter ? Object.keys(p.meter).sort() : [];
    $('.meter-state', host).textContent = days.length ? `Uvoženih ${days.length} dni (${days[0]} – ${days[days.length - 1]}). Za te dni ura kaže meritve, ne ocene.` : 'Ni uvoženih meritev. Ura kaže oceno iz površine šole in pravega vremena.';
    $('.twin-note', host).textContent = p.note || '';
  }
  p.est.goal = p.est.goal ?? ASSUME.goal;

  function render() {
    const n = now(), date = parseIso(sel);
    const dm = dayModel(p, date, weather, n);
    const tom = dayModel(p, addDays(date, 1), weather, n);
    $('.twin-name', host).textContent = p.name;
    $('.twin-addr', host).textContent = `${p.address || ''} · ${fmt(val(p, 'pupils'))} učencev · ${fmt(val(p, 'floorArea'))} m²`;
    $('.day-name', host).textContent = sel === iso(n) ? `Danes, ${dayLabel(date).split(', ')[1]}` : dayLabel(date);
    $('.day-nav [data-d="1"]', host).disabled = sel >= iso(n);
    $('.ck-host', host).innerHTML = clockSvg(dm);
    const kind = dm.school ? 'šolski dan' : 'dan brez pouka';
    let s;
    if (dm.isToday && !dm.done) {
      s = dm.ok ? `Do ${clock(dm.lastStep)} je šola porabila ${fmt(dm.used)} kWh, manj kot je načrtovano do te ure. Če tako ostane, bo dan v zelenem.`
        : `Do ${clock(dm.lastStep)} je šola porabila ${fmt(dm.used)} kWh, več kot je načrtovano do te ure (${fmt(dm.budgetSoFar)} kWh).`;
      if (dm.over != null) s = `Današnji proračun (${fmt(dm.budgetTotal)} kWh) je bil porabljen že ob ${clock(dm.over)}. Vse od takrat je »na dolg«.`;
    } else {
      s = dm.ok ? `${dm.school ? 'Šolski dan' : 'Dan brez pouka'} v zelenem: porabili smo ${fmt(dm.used)} kWh, proračun je bil ${fmt(dm.budgetTotal)} kWh.`
        : `Proračun za ta ${kind} (${fmt(dm.budgetTotal)} kWh) je bil porabljen ob ${clock(dm.over ?? T)}. Do polnoči smo ga presegli za ${fmt(dm.used - dm.budgetTotal)} kWh.`;
    }
    if (dm.sun > 1) s += dm.sun - dm.self < 1 ? ` Sonce s strehe je dalo ${fmt(dm.sun)} kWh in šola je porabila vse.` : ` Sonce s strehe je dalo ${fmt(dm.sun)} kWh, šola je porabila ${fmt(dm.self)} kWh, ostalo je šlo v omrežje.`;
    if (dm.synthetic) s += ' (Vreme ni dosegljivo, uporabljeno je približno.)';
    $('.ck-sentence', host).textContent = s;
    // koledar
    const today = parseIso(iso(n));
    let start = addDays(today, -34); while (start.getDay() !== 1) start = addDays(start, -1);
    let cells = ['P', 'T', 'S', 'Č', 'P', 'S', 'N'].map((d) => `<span class="cal-h">${d}</span>`).join('');
    let green = 0, red = 0, gs = 0, rs = 0;
    for (let d = start; d <= addDays(today, 1); d = addDays(d, 1)) {
      const k = iso(d);
      if (d > today) { cells += `<span class="cal-d cal-future" title="Jutri">${d.getDate()}</span>`; continue; }
      const m = dayModel(p, d, weather, n);
      const cls = m.ok ? 'cal-green' : 'cal-red';
      if (k !== iso(today)) { if (m.ok) { green++; if (m.school) gs++; } else { red++; if (m.school) rs++; } }
      cells += `<button class="cal-d ${cls}${k === sel ? ' cal-sel' : ''}${m.school ? '' : ' cal-off'}${k === iso(today) ? ' cal-today' : ''}" data-day="${k}" aria-pressed="${k === sel}" title="${dayLabel(d)}: ${m.ok ? 'v zelenem' : 'v rdečem'}">${d.getDate()}</button>`;
    }
    $('.cal', host).innerHTML = cells;
    $('.cal-sum', host).textContent = `V zelenem ${green} od ${green + red} dni (šolski dnevi: ${gs} od ${gs + rs}). Prazni kvadratki so dnevi brez pouka.`;
    // jutri bolje
    const better = $('.twin-better', host);
    if (!dm.ok) {
      const tips = tipsFor(p, dm, tom);
      better.innerHTML = `<h2 class="better-title">Kaj lahko jutri narediš bolje?</h2>
        <p class="sub">Jutri (${dayLabel(addDays(date, 1))}) je cilj največ <b>${fmt(tom.budgetTotal)} kWh</b>.</p>
        <ul class="tips">${tips.map((t) => `<li><span class="tip-i" aria-hidden="true">${t.icon}</span><div><b>${esc(t.title)}</b><p>${esc(t.text)}</p></div></li>`).join('')}</ul>
        <button class="btn-dark" data-act="sim">Preizkusi ideje v simulaciji</button>`;
    } else {
      better.innerHTML = `<h2 class="better-title good">Tako naprej!</h2><p class="sub">Jutri je cilj največ <b>${fmt(tom.budgetTotal)} kWh</b>. ${dm.sun > 1 ? 'Elektrika s strehe je najcenejša: porabite jo takrat, ko sije sonce.' : ''}</p>`;
    }
    $('.twin-cap', host).textContent = `${p.sources.buildings === 'osm' ? 'Obrisi stavb: © sodelavci OpenStreetMap.' : 'Shematski model: za to lokacijo v OpenStreetMap ni obrisov stavb.'} ${aerialSrc === 'esri' ? 'Posnetek: Esri, Maxar, Earthstar Geographics.' : aerialSrc === 'osm' ? 'Podlaga: © OpenStreetMap.' : ''} Višine: ${p.buildings.every((b) => b.levelsKnown) ? 'iz OSM' : 'ocena (2 etaži), popravite v OSM z building:levels'}. Krog okoli šole je ${dm.ok ? 'zelen' : 'rdeč'}.`;
    badges();
    if (scene) scene.setStatus(dm.ok, dm.isToday ? n.getHours() + n.getMinutes() / 60 : 12);
  }

  host.addEventListener('click', (ev) => {
    const d = ev.target.closest('[data-d]'); if (d) { const x = iso(addDays(parseIso(sel), +d.dataset.d)); if (x <= iso(new Date())) { sel = x; render(); } return; }
    const c = ev.target.closest('[data-day]'); if (c) { sel = c.dataset.day; render(); return; }
    const a = ev.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'sim') document.querySelector('#tab-better')?.click();
    if (a.dataset.act === 'reset') { p.user = {}; saveProfile(p); fillForm(); scene?.setProfile(p); render(); onChange?.(p); }
    if (a.dataset.act === 'export') {
      const blob = new Blob([JSON.stringify({ ...p, meter: undefined }, null, 1)], { type: 'application/json' });
      const url = URL.createObjectURL(blob), l = document.createElement('a'); l.href = url; l.download = `${p.id}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    if (a.dataset.act === 'delete' && confirm(`Odstranim ${p.name} s tega zaslona?`)) onDelete?.(p);
  });
  $('.twin-form', host).addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = ev.target;
    p.user = {}; for (const k of ['pupils', 'floorArea', 'annualKwh', 'pvKwp', 'goal']) if (f[k].value !== '') p.user[k] = +f[k].value;
    saveProfile(p); scene?.setProfile(p); render(); onChange?.(p);
  });
  $('.meter-file', host).addEventListener('change', async (ev) => {
    const file = ev.target.files[0]; if (!file) return;
    const parsed = parseMeterCsv(await file.text());
    if (!parsed) { $('.meter-state', host).textContent = 'V datoteki nisem našla stolpcev z datumom in porabo. Pričakovano: datum in ura, nato kWh za 15 minut.'; return; }
    p.meter = { ...(p.meter || {}), ...parsed }; saveProfile(p); fillForm(); render();
  });

  fillForm(); render();
  import('three').then(() => { scene = createScene($('.twin-canvas', host)); scene.onAerial((src) => { aerialSrc = src; render(); }); scene.setProfile(p); render(); }).catch(() => { $('.twin-canvas', host).textContent = '3D modela ni bilo mogoče naložiti.'; });
  fetchWeather(p.lat, p.lon).then((w) => { weather = w; weatherState = 'ok'; render(); }).catch(() => { weatherState = 'off'; render(); });
  const tick = setInterval(() => { if (host.offsetParent && sel === iso(new Date())) render(); }, 60000);
  return { dispose() { clearInterval(tick); scene?.dispose(); host.innerHTML = ''; } };
}

// ---- Zavihek: prednastavljena šola ------------------------------------------------
async function ensurePreset(id, status) {
  let p = loadProfile(id);
  if (p && p.v === PROFILE_V && p.buildings && p.sources.buildings === 'osm') return p;
  const pre = PRESETS[id];
  let lat = pre.fallback.lat, lon = pre.fallback.lon, osm = null;
  status('Iščem šolo na zemljevidu …');
  try {
    const hit = searchSchools(await loadSchoolIndex(), pre.query, 1)[0];
    if (hit) { lat = hit.lat; lon = hit.lon; osm = { t: hit.t, id: hit.id }; }
  } catch (e) { /* seznam ni dosegljiv: poskusimo z iskanjem po naslovu */ }
  if (!osm) { try { const r = await geocode(pre.query); const hit = r.find((x) => x.isSchool) || r[0]; if (hit) { lat = hit.lat; lon = hit.lon; } } catch (e) { /* približne koordinate */ } }
  const fresh = await buildProfile({ ...pre, lat, lon, osm }, status);
  if (p) { fresh.user = p.user; fresh.meter = p.meter; }
  saveProfile(fresh);
  return fresh;
}
// Starejše shranjene šole ponovno naložimo z novim branjem stavb (vnosi šole ostanejo).
async function refreshProfile(p) {
  if (p.v === PROFILE_V && p.sources.buildings === 'osm') return p;
  const fresh = await buildProfile({ id: p.id, name: p.name, address: p.address, lat: p.lat, lon: p.lon, note: p.note, osm: p.osm });
  if (fresh.sources.buildings !== 'osm' && p.sources.buildings === 'osm') return p;
  fresh.user = p.user; fresh.meter = p.meter; saveProfile(fresh); return fresh;
}

const views = {};
async function showPreset(hostSel, id) {
  const host = $(hostSel);
  if (views[hostSel]) return;
  views[hostSel] = 'loading';
  host.innerHTML = '<div class="card twin-loading"><p>Pripravljam digitalnega dvojčka …</p></div>';
  const p = await ensurePreset(id, (msg) => { const el = $('.twin-loading p', host); if (el) el.textContent = msg; });
  views[hostSel] = mountTwin(host, p);
}

// ---- Zavihek: nova šola ---------------------------------------------------------
function showCustom(hostSel) {
  const host = $(hostSel);
  if (views[hostSel]) return;
  views[hostSel] = true;
  host.innerHTML = `
    <div class="card gen-card">
      <div class="gen-intro">
        <h2>Ustvari digitalnega dvojčka za katerokoli šolo v Sloveniji</h2>
        <p class="sub">Začnite tipkati ime šole ali kraj. Obrise stavb poiščemo v OpenStreetMap, vreme v Open-Meteo, porabo pa ocenimo iz površine, dokler šola ne uvozi meritev.</p>
      </div>
      <form class="gen-form" autocomplete="off">
        <input name="q" required placeholder="npr. OŠ Stražišče, Koper, Šolska ulica 2 Kranj" aria-label="Ime šole, kraj ali naslov" aria-describedby="gen-index">
        <button class="btn-dark">Poišči</button>
      </form>
      <p class="sub gen-index" id="gen-index">Nalagam seznam šol iz OpenStreetMap …</p>
      <div class="gen-results" aria-live="polite"></div>
      <div class="gen-saved"></div>
    </div>
    <div class="gen-twin"></div>`;
  let twin = null, list = [], hits = [];
  const out = $('.gen-results', host), input = $('.gen-form input', host);
  const saved = () => {
    const ids = store.ids().filter((id) => !PRESETS[id]);
    $('.gen-saved', host).innerHTML = ids.length ? `<span class="sub">Shranjene šole na tem zaslonu:</span> ${ids.map((id) => { const p = loadProfile(id); return p ? `<button class="chip" data-open="${esc(id)}">${esc(p.name)}</button>` : ''; }).join('')}` : '';
  };
  const open = (p) => {
    twin?.dispose();
    twin = mountTwin($('.gen-twin', host), p, { onDelete: (x) => { store.remove(x.id); delete memory[x.id]; twin.dispose(); twin = null; saved(); } });
    const u = new URL(location.href); u.searchParams.set('school', p.id); history.replaceState(null, '', u);
    saved();
    $('.gen-twin', host).scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const hitHtml = (h, i) => `<button class="gen-hit" data-i="${i}"><b>${h.school ? '🏫 ' : '📍 '}${esc(h.name)}</b><span>${esc(h.label || 'naslov ni vpisan v OSM')}</span></button>`;
  const showHits = (title, extra = '') => { out.innerHTML = hits.length ? `<p class="sub">${title}</p>${hits.map(hitHtml).join('')}${extra}` : extra; };
  const fromIndex = (x) => ({ name: x.n, label: x.a, lat: x.lat, lon: x.lon, school: true, osm: { t: x.t, id: x.id }, id: `osm-${x.t}${x.id}` });
  const byAddress = '<button type="submit" class="gen-more">Ni na seznamu? Išči po naslovu ali kraju</button>';
  input.addEventListener('input', () => {
    const q = input.value.trim();
    if (!list.length || q.length < 2) { if (!q) out.innerHTML = ''; return; }
    hits = searchSchools(list, q).map(fromIndex);
    showHits(hits.length ? 'Izberite šolo:' : '', hits.length ? byAddress : `<p class="sub">Na seznamu ni zadetka. Pritisnite »Poišči« za iskanje po naslovu.</p>`);
  });
  $('.gen-form', host).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = input.value.trim(); if (!q) return;
    out.innerHTML = '<p class="sub">Iščem po naslovu …</p>';
    let res = [];
    try { res = await geocode(q); } catch (e) { out.innerHTML = '<p class="sub">Iskanje ni uspelo (ni povezave do OpenStreetMap). Poskusite znova.</p>'; return; }
    hits = res.map((r) => ({ name: r.isSchool ? r.name : q, label: r.label.split(',').map((x) => x.trim()).filter((x, i) => !(i === 0 && x === r.name)).slice(0, 4).join(', '), lat: r.lat, lon: r.lon, school: r.isSchool, id: slug(r.isSchool ? r.name : q) }));
    // Iz najdenega kraja/naslova predlagamo še šole v bližini.
    if (list.length && res[0]) {
      const P = project(res[0].lat, res[0].lon);
      const near = list.map((x) => [Math.hypot(...P(x.lat, x.lon)), x]).filter(([d]) => d < 4000).sort((a, b) => a[0] - b[0]).slice(0, 6).map(([, x]) => fromIndex(x));
      hits = [...near, ...hits.filter((h) => !near.some((n) => n.name === h.name))];
    }
    showHits(hits.length ? 'Šole v bližini in zadetki po naslovu:' : '', hits.length ? '' : '<p class="sub">Ničesar nisem našla. Poskusite s krajem ali naslovom, npr. »Šolska ulica 2, Kranj«.</p>');
  });
  out.addEventListener('click', async (e) => {
    const b = e.target.closest('.gen-hit'); if (!b) return;
    const h = hits[+b.dataset.i];
    out.innerHTML = '<p class="sub gen-progress">Pripravljam …</p>';
    const p = await buildProfile({ id: h.id, name: h.name, address: h.label, lat: h.lat, lon: h.lon, osm: h.osm }, (m) => { const el = $('.gen-progress', host); if (el) el.textContent = m; });
    const old = loadProfile(h.id); if (old) { p.user = old.user; p.meter = old.meter; }
    saveProfile(p);
    out.innerHTML = p.sources.buildings === 'osm' ? `<p class="sub">Najdenih ${p.buildings.length} stavb. Ocene preverite pod »Podatki šole in viri«.</p>`
      : `<p class="sub">${p.osmError ? 'OpenStreetMap se ni odzval, zato je model zaenkrat shematski. Poskusite znova čez minuto.' : 'Za to šolo v OpenStreetMap ni obrisov stavb, zato je model shematski. Stavbe lahko kdorkoli doriše na openstreetmap.org.'}</p>`;
    open(p);
  });
  host.addEventListener('click', async (e) => { const b = e.target.closest('[data-open]'); if (b) { const p = loadProfile(b.dataset.open); if (p) open(await refreshProfile(p)); } });
  saved();
  loadSchoolIndex().then((l) => {
    list = l;
    const os = l.filter((x) => x.os).length;
    $('.gen-index', host).textContent = `Na seznamu je ${fmt(l.length)} šol iz OpenStreetMap (od tega ${fmt(os)} osnovnih in podružničnih). Ni vaše? Poiščite jo po naslovu.`;
    if (input.value.trim()) input.dispatchEvent(new Event('input'));
  }).catch(() => { $('.gen-index', host).textContent = 'Seznama šol ni bilo mogoče naložiti. Iščete lahko po imenu ali naslovu.'; });
  const want = new URLSearchParams(location.search).get('school');
  if (want && !PRESETS[want] && loadProfile(want)) refreshProfile(loadProfile(want)).then(open);
}

window.TWIN = {
  show(view) {
    if (view === 'twin') showPreset('#twin-host', 'os-matije-copa-kranj');
    if (view === 'custom') showCustom('#custom-host');
  },
  // za teste in za skripto: čisti model brez spleta
  _model: { dayModel, buildProfile, estimate, syntheticBuildings, parseMeterCsv, isSchoolDay, expectedDay, searchSchools, norm, clusterAround },
};
window.dispatchEvent(new Event('twin-ready'));
