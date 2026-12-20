#!/usr/bin/env node
'use strict';
/**
 * GTOP map generator (offline tool, not used at runtime).
 *
 * Builds an ORIGINAL archipelago city (6 x 6 km) and writes:
 *   mapa/configuracion.json   world settings, palette, districts, surface table
 *   mapa/indice.json          list of sector files (GitHub Pages cannot list folders)
 *   mapa/sectores/sector_I_J.json   one file per 500 m sector
 *
 * Pipeline: islands -> road graph (grid with tiers, dead-end pruning) -> bridges
 *           -> 5 m raster (roads, blocks, sidewalks, parks) -> building lots -> props -> sectors.
 * Deterministic: same seed, same city.
 *
 * Usage: node herramientas/generar_mapa.js [outputDir]
 */
const fs = require('fs');
const path = require('path');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'mapa'));
const WORLD = 6000, SECTOR = 500, NSEC = WORLD / SECTOR, CELL = 5;
const RW = WORLD / CELL;          // raster width in cells (1200)
const SC = SECTOR / CELL;         // cells per sector side (100)
const LINE0 = 50, STEP = 100, NL = 60; // grid lines at 50 + 100k (never on a sector border)

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const SEED = 20261216;
const rng = mulberry32(SEED);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rr = (a, b) => a + (b - a) * rng();
const ri = (a, b) => Math.floor(rr(a, b + 1));
const pick = (arr) => arr[Math.floor(rng() * arr.length)];

/* ------------------------------------------------------------------ */
/* 1. Islands (original shapes: noisy ellipses) and lakes              */
/* ------------------------------------------------------------------ */
const ISLANDS = [
  { id: 'cobalto', name: 'Barrio Alto',       cx: 2000, cz: 1100, rx: 1700, rz: 700,  rot: 0,    s: [0.3, 1.7, 2.9] },
  { id: 'ambar',   name: 'Ámbar Residencial', cx: 4800, cz: 1300, rx: 650,  rz: 600,  rot: 0.3,  s: [1.1, 0.4, 2.2] },
  { id: 'darsena', name: 'Dársena',           cx: 3000, cz: 2150, rx: 250,  rz: 200,  rot: 0,    s: [2.0, 0.9, 1.3] },
  { id: 'gran',    name: 'Gran Sur',          cx: 3900, cz: 3800, rx: 1700, rz: 1300, rot: 0.15, s: [0.7, 2.4, 0.2] },
  { id: 'faro',    name: 'Faro Residencial',  cx: 1400, cz: 4200, rx: 600,  rz: 800,  rot: -0.1, s: [1.9, 1.2, 0.6] },
  { id: 'roca',    name: 'Roca',              cx: 700,  cz: 5300, rx: 320,  rz: 260,  rot: 0,    s: [0.5, 2.8, 1.4] },
];
const STRIP = { x0: 4600, z0: 3300, x1: 5800, z1: 3700 }; // airport peninsula
const LAKES = [
  { cx: 1500, cz: 1050, rx: 90, rz: 60 },
  { cx: 4100, cz: 4300, rx: 110, rz: 70 },
];

function islandNorm(isl, x, z) {
  const dx = x - isl.cx, dz = z - isl.cz;
  const c = Math.cos(isl.rot), s = Math.sin(isl.rot);
  const u = (dx * c + dz * s) / isl.rx, v = (-dx * s + dz * c) / isl.rz;
  const d = Math.hypot(u, v);
  const th = Math.atan2(v, u);
  const r = 1 + 0.07 * Math.sin(3 * th + isl.s[0]) + 0.045 * Math.sin(5 * th + isl.s[1]) + 0.025 * Math.sin(9 * th + isl.s[2]);
  return d / r; // <= 1 inside
}
function landFn(x, z) {
  if (x < 10 || z < 10 || x > WORLD - 10 || z > WORLD - 10) return false;
  for (const l of LAKES) {
    const u = (x - l.cx) / l.rx, v = (z - l.cz) / l.rz;
    if (u * u + v * v <= 1) return false;
  }
  if (x >= STRIP.x0 && x <= STRIP.x1 && z >= STRIP.z0 && z <= STRIP.z1) return true;
  for (const isl of ISLANDS) if (islandNorm(isl, x, z) <= 1) return true;
  return false;
}
function nearestIsland(x, z) {
  let best = 0, bd = 1e9;
  ISLANDS.forEach((isl, i) => { const d = islandNorm(isl, x, z); if (d < bd) { bd = d; best = i; } });
  return best;
}

/* ------------------------------------------------------------------ */
/* 2. Districts and kinds                                              */
/* ------------------------------------------------------------------ */
const D = (name, kind, shape) => ({ name, kind, shape });
const DISTRICTS = [
  D('Aeropuerto Cierzo', 'aeropuerto', { t: 'rect', x0: 4600, z0: 3300, x1: 5800, z1: 3700 }),
  D('Parque Meridiano', 'parque', { t: 'ell', cx: 1500, cz: 1050, rx: 330, rz: 240 }),
  D('Cobalto Centro', 'centro', { t: 'circ', cx: 2300, cz: 1050, r: 560 }),
  D('Muelle Norte', 'puerto', { t: 'rect', x0: 300, z0: 400, x1: 1250, z1: 700 }),
  D('Mercado Alto', 'comercial', { t: 'circ', cx: 3100, cz: 1100, r: 620 }),
  D('Plaza Ámbar', 'parque', { t: 'circ', cx: 4800, cz: 1300, r: 200 }),
  D('Ámbar Este', 'suburbio', { t: 'rect', x0: 5050, z0: 500, x1: 5600, z1: 2000 }),
  D('Dársena Vieja', 'industrial', { t: 'circ', cx: 3000, cz: 2150, r: 330 }),
  D('Barrio Nuevo', 'centro', { t: 'circ', cx: 3300, cz: 3300, r: 450 }),
  D('Polígono Sur', 'industrial', { t: 'rect', x0: 2300, z0: 4300, x1: 3300, z1: 5200 }),
  D('Puerto Sur', 'puerto', { t: 'rect', x0: 3300, z0: 4850, x1: 4400, z1: 5250 }),
  D('Parque del Valle', 'parque', { t: 'ell', cx: 4100, cz: 4300, rx: 360, rz: 260 }),
  D('Villas del Este', 'suburbio', { t: 'rect', x0: 4700, z0: 3800, x1: 5800, z1: 5300 }),
  D('Colina del Faro', 'parque', { t: 'circ', cx: 1300, cz: 3950, r: 200 }),
  D('Lomas del Faro', 'suburbio', { t: 'rect', x0: 700, z0: 4450, x1: 2100, z1: 5100 }),
  D('Parque Roca', 'parque', { t: 'circ', cx: 700, cz: 5300, r: 380 }),
];
const DEFAULT_START = DISTRICTS.length;
const DISTR = DISTRICTS.slice();
ISLANDS.forEach((isl) => DISTR.push({ name: isl.name, kind: 'residencial', shape: { t: 'island', id: isl.id }, def: true }));

function inShape(sh, x, z) {
  switch (sh.t) {
    case 'rect': return x >= sh.x0 && x <= sh.x1 && z >= sh.z0 && z <= sh.z1;
    case 'circ': return Math.hypot(x - sh.cx, z - sh.cz) <= sh.r;
    case 'ell': { const u = (x - sh.cx) / sh.rx, v = (z - sh.cz) / sh.rz; return u * u + v * v <= 1; }
  }
  return false;
}
function shapeCenter(sh) {
  if (sh.t === 'rect') return { x: (sh.x0 + sh.x1) / 2, z: (sh.z0 + sh.z1) / 2, r: Math.hypot(sh.x1 - sh.x0, sh.z1 - sh.z0) / 2 };
  if (sh.t === 'circ') return { x: sh.cx, z: sh.cz, r: sh.r };
  if (sh.t === 'ell') return { x: sh.cx, z: sh.cz, r: Math.max(sh.rx, sh.rz) };
  return null;
}
function districtIndex(x, z) {
  for (let i = 0; i < DEFAULT_START; i++) if (inShape(DISTR[i].shape, x, z)) return i;
  return DEFAULT_START + nearestIsland(x, z);
}

const KINDS = {
  centro:      { se: 1, build: true, slab: 4, w: [30, 60], d: [30, 55], gap: 0, fill: 0.96, styles: [[0, 0.72], [1, 0.28]] },
  comercial:   { se: 1, build: true, slab: 4, w: [25, 50], d: [25, 45], gap: 5, fill: 0.92, styles: [[1, 0.65], [2, 0.35]] },
  residencial: { se: 2, build: true, slab: 4, w: [20, 40], d: [20, 35], gap: 5, fill: 0.88, styles: [[2, 0.62], [3, 0.38]] },
  suburbio:    { se: 2, build: true, slab: 4, w: [10, 15], d: [10, 15], gap: 10, fill: 0.78, styles: [[3, 1]] },
  industrial:  { se: 3, build: true, slab: 6, w: [40, 80], d: [30, 60], gap: 10, fill: 0.82, styles: [[4, 0.62], [5, 0.2], [6, 0.18]] },
  puerto:      { se: 4, build: true, slab: 6, w: [20, 50], d: [20, 40], gap: 5, fill: 0.92, styles: [[6, 0.65], [4, 0.35]] },
  parque:      { se: Infinity, build: false, slab: 5 },
  aeropuerto:  { se: Infinity, build: true, slab: 6, w: [40, 80], d: [20, 30], gap: 10, fill: 0.55, styles: [[7, 1]] },
};
// "se": a tier-0 street exists on every N-th grid line (avenues/boulevards always exist).

// Master palette (hex). Indexes are referenced by building records.
const PALETTE = [
  '#d9d2c3', '#c8b8a0', '#a9b4bf', '#8e9aa6', '#e2ddd0', '#b5523e', '#9c6b4f', '#7e8f9e',
  '#d4a24f', '#5d7a8c', '#6f8f72', '#c9c4b8', '#4f5d6b', '#e8c9a0', '#a8564a', '#8a8f94',
  '#d8d8d4', '#3f6f8f', '#b0b6a8', '#c46b3a', '#2f6c8f', '#4e8b5a', '#b83a3a', '#e0e0e0',
];
const PAL = {
  centro: [2, 3, 7, 9, 12, 15, 16, 17, 23],
  comercial: [0, 1, 4, 8, 11, 13, 16, 18],
  residencial: [0, 1, 4, 5, 6, 13, 14, 18],
  suburbio: [0, 4, 5, 8, 10, 13, 16, 18],
  industrial: [3, 11, 15, 18, 12],
  puerto: [19, 20, 21, 22, 15],
  aeropuerto: [16, 23, 11, 3],
};

/* ------------------------------------------------------------------ */
/* 3. Road graph                                                       */
/* ------------------------------------------------------------------ */
const tierOf = (k) => (k % 10 === 7 ? 2 : (k % 5 === 2 ? 1 : 0));
const WIDTH = [10, 20, 30];
const nx = (i) => LINE0 + STEP * i;
const nid = (i, j) => j * NL + i;

const edges = new Map();            // key -> edge
const adj = new Map();              // node id -> Set(keys)
const bridgeLinks = [];             // {a, b}
const protectedNodes = new Set();

function addEdge(e) {
  edges.set(e.key, e);
  for (const n of [e.n0, e.n1]) { if (!adj.has(n)) adj.set(n, new Set()); adj.get(n).add(e.key); }
}
function removeEdge(key) {
  const e = edges.get(key); if (!e) return;
  edges.delete(key);
  for (const n of [e.n0, e.n1]) { const s = adj.get(n); if (s) { s.delete(key); if (!s.size) adj.delete(n); } }
}
function edgeValid(axis, i, j, tier) {
  const hw = WIDTH[tier] / 2;
  const xa = nx(i), za = nx(j);
  const xb = axis === 'x' ? xa + STEP : xa, zb = axis === 'z' ? za + STEP : za;
  for (let t = 0; t <= 1.001; t += 0.25) {
    const x = xa + (xb - xa) * t, z = za + (zb - za) * t;
    for (const o of [-hw, 0, hw]) {
      const px = axis === 'x' ? x : x + o, pz = axis === 'x' ? z + o : z;
      if (!landFn(px, pz)) return false;
    }
  }
  return true;
}
function makeEdge(axis, i, j, tier, forced) {
  return {
    key: axis + ':' + i + ':' + j, axis, i, j, tier, w: WIDTH[tier], forced: !!forced,
    n0: nid(i, j), n1: axis === 'x' ? nid(i + 1, j) : nid(i, j + 1),
  };
}

// 3a. candidate edges
for (let j = 0; j < NL; j++) {
  for (let i = 0; i < NL; i++) {
    for (const axis of ['x', 'z']) {
      if (axis === 'x' && i >= NL - 1) continue;
      if (axis === 'z' && j >= NL - 1) continue;
      const k = axis === 'x' ? j : i;         // index of the line the edge lies on
      const tier = tierOf(k);
      const mx = axis === 'x' ? nx(i) + STEP / 2 : nx(i);
      const mz = axis === 'z' ? nx(j) + STEP / 2 : nx(j);
      if (!edgeValid(axis, i, j, tier)) continue;
      if (tier === 0) {
        const kind = DISTR[districtIndex(mx, mz)].kind;
        const se = KINDS[kind].se;
        if (!Number.isFinite(se) || k % se !== 0) continue;
      }
      addEdge(makeEdge(axis, i, j, tier, false));
    }
  }
}

// 3b. bridges
const BRIDGES = [
  { name: 'Puente de la Dársena',  axis: 'z', line: 2950, from: 1500, to: 2300, w: 20, hmax: 9 },
  { name: 'Puente del Canal',      axis: 'z', line: 3050, from: 2100, to: 2900, w: 20, hmax: 9 },
  { name: 'Puente Cobalto-Ámbar',  axis: 'x', line: 1250, from: 3300, to: 4400, w: 30, hmax: 11 },
  { name: 'Gran Puente del Este',  axis: 'z', line: 4350, from: 1500, to: 3100, w: 30, hmax: 13 },
  { name: 'Puente del Faro',       axis: 'x', line: 4250, from: 1700, to: 2700, w: 20, hmax: 9 },
  { name: 'Puente de la Roca',     axis: 'z', line: 950,  from: 4500, to: 5200, w: 20, hmax: 8 },
];
const bridges = [];
const bridgeReport = [];
for (const B of BRIDGES) {
  const pt = (s) => (B.axis === 'z' ? [B.line, s] : [s, B.line]);
  let s = B.from, w0 = null, w1 = null;
  if (!landFn(...pt(s))) { bridgeReport.push(B.name + ': FAIL start not on land'); continue; }
  for (; s <= B.to; s += 5) { if (!landFn(...pt(s))) { w0 = s; break; } }
  if (w0 === null) { bridgeReport.push(B.name + ': FAIL no water found'); continue; }
  for (s = w0; s <= B.to; s += 5) { if (landFn(...pt(s))) { w1 = s; break; } }
  if (w1 === null) { bridgeReport.push(B.name + ': FAIL no far shore'); continue; }
  const kA = Math.floor((w0 - 100 - LINE0) / STEP), kB = Math.ceil((w1 + 100 - LINE0) / STEP);
  const A = nx(kA), Bc = nx(kB);
  if (kA < 0 || kB >= NL || !landFn(...pt(A)) || !landFn(...pt(Bc))) { bridgeReport.push(B.name + ': FAIL endpoints'); continue; }
  const lineIdx = (B.line - LINE0) / STEP;
  const nodeOf = (k) => (B.axis === 'z' ? nid(lineIdx, k) : nid(k, lineIdx));
  // remove everything touching the corridor interior
  for (let k = kA + 1; k < kB; k++) {
    const n = nodeOf(k);
    if (adj.has(n)) for (const key of Array.from(adj.get(n))) removeEdge(key);
  }
  // forced inland roads from each end until they hook onto an avenue
  const forceRun = (kStart, dir) => {
    let k = kStart;
    for (let guard = 0; guard < 12; guard++) {
      const kn = k + dir;
      if (kn < 0 || kn >= NL) return false;
      const lo = Math.min(k, kn);
      const tier = Math.max(1, tierOf(lineIdx));
      const ei = B.axis === 'z' ? lineIdx : lo, ej = B.axis === 'z' ? lo : lineIdx;
      const ax = B.axis;
      if (!edgeValid(ax, ei, ej, tier)) return false;
      const key = ax + ':' + ei + ':' + ej;
      if (edges.has(key)) removeEdge(key);
      addEdge(makeEdge(ax, ei, ej, tier, true));
      k = kn;
      if (tierOf(k) >= 1 && k !== kStart) return true; // hooked on a perpendicular avenue
    }
    return true;
  };
  const okA = forceRun(kA, -1), okB = forceRun(kB, +1);
  protectedNodes.add(nodeOf(kA)); protectedNodes.add(nodeOf(kB));
  bridgeLinks.push({ a: nodeOf(kA), b: nodeOf(kB) });
  // profile
  const len = Bc - A, RL = Math.min(150, len / 2);
  const spans = [];
  for (let p = A; p < Bc; p += 25) {
    const q = Math.min(Bc, p + 25);
    const yOf = (u) => B.hmax * Math.min(1, (u - A) / RL, (Bc - u) / RL);
    spans.push({ s0: p, s1: q, y0: yOf(p), y1: yOf(q) });
  }
  bridges.push({ name: B.name, axis: B.axis, line: B.line, w: B.w, A, B: Bc, hmax: B.hmax, spans });
  bridgeReport.push(`${B.name}: OK ${A}..${Bc} (${len} m)${okA && okB ? '' : ' WARN hook'}`);
}

// 3c. prune dead ends
function degree(n) { return (adj.get(n) ? adj.get(n).size : 0) + (protectedNodes.has(n) ? 1 : 0); }
let pruned = 0;
for (let changed = true; changed;) {
  changed = false;
  for (const n of Array.from(adj.keys())) {
    if (!adj.has(n)) continue;
    if (degree(n) <= 1) { for (const key of Array.from(adj.get(n))) { removeEdge(key); pruned++; } changed = true; }
  }
}

// 3d. connected components (bridges count as links)
function components() {
  const link = new Map();
  const add = (a, b) => { if (!link.has(a)) link.set(a, new Set()); link.get(a).add(b); };
  for (const e of edges.values()) { add(e.n0, e.n1); add(e.n1, e.n0); }
  for (const b of bridgeLinks) { add(b.a, b.b); add(b.b, b.a); }
  const comp = new Map(); const sizes = [];
  for (const n of link.keys()) {
    if (comp.has(n)) continue;
    const id = sizes.length; let size = 0; const stack = [n]; comp.set(n, id);
    while (stack.length) { const c = stack.pop(); size++; for (const m of link.get(c)) if (!comp.has(m)) { comp.set(m, id); stack.push(m); } }
    sizes.push(size);
  }
  return { comp, sizes };
}
let { comp, sizes } = components();
const mainComp = sizes.indexOf(Math.max(...sizes));
// drop small disconnected fragments
for (const e of Array.from(edges.values())) if (comp.get(e.n0) !== mainComp) removeEdge(e.key);
({ comp, sizes } = components());
const finalComp = sizes.length;

/* ------------------------------------------------------------------ */
/* 4. Raster: land, roads, corridors, district, surface types          */
/* ------------------------------------------------------------------ */
const N = RW * RW;
const LAND = new Uint8Array(N), ROAD = new Uint8Array(N), CORR = new Uint8Array(N);
const DIST = new Uint8Array(N), TYPE = new Uint8Array(N);

for (let j = 0; j < RW; j++) for (let i = 0; i < RW; i++) {
  const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL;
  LAND[j * RW + i] = landFn(x, z) ? 1 : 0;
  DIST[j * RW + i] = districtIndex(x, z);
}
function fillRect(arr, x0, z0, x1, z1, v) {
  const i0 = Math.max(0, Math.round(x0 / CELL)), i1 = Math.min(RW, Math.round(x1 / CELL));
  const j0 = Math.max(0, Math.round(z0 / CELL)), j1 = Math.min(RW, Math.round(z1 / CELL));
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) arr[j * RW + i] = v;
}
const nodeMaxW = new Map();
for (const e of edges.values()) {
  const xa = nx(e.i), za = nx(e.j), hw = e.w / 2;
  if (e.axis === 'x') fillRect(ROAD, xa, za - hw, xa + STEP, za + hw, 1);
  else fillRect(ROAD, xa - hw, za, xa + hw, za + STEP, 1);
  for (const n of [e.n0, e.n1]) nodeMaxW.set(n, Math.max(nodeMaxW.get(n) || 0, e.w));
}
for (const [n, w] of nodeMaxW) {
  const x = nx(n % NL), z = nx(Math.floor(n / NL)), hw = w / 2;
  fillRect(ROAD, x - hw, z - hw, x + hw, z + hw, 1);
}
for (const b of bridges) {
  const m = b.w / 2 + 5;
  if (b.axis === 'z') fillRect(CORR, b.line - m, b.A, b.line + m, b.B, 1);
  else fillRect(CORR, b.A, b.line - m, b.B, b.line + m, 1);
}
// airport runway (tarmac)
const RUNWAY = { x0: 4700, z0: 3470, x1: 5750, z1: 3530 };
for (let j = 0; j < RW; j++) for (let i = 0; i < RW; i++) {
  const idx = j * RW + i, x = (i + 0.5) * CELL, z = (j + 0.5) * CELL;
  const kind = DISTR[DIST[idx]].kind;
  let t = 0;
  if (ROAD[idx]) t = 3;
  else if (!LAND[idx]) t = 0;
  else if (CORR[idx]) t = 1;
  else {
    const coast = (i > 0 && !LAND[idx - 1]) || (i < RW - 1 && !LAND[idx + 1]) || (j > 0 && !LAND[idx - RW]) || (j < RW - 1 && !LAND[idx + RW]);
    if (coast) t = 2;
    else t = KINDS[kind].slab;
    if (t !== 2 && kind === 'aeropuerto' && x >= RUNWAY.x0 && x <= RUNWAY.x1 && z >= RUNWAY.z0 && z <= RUNWAY.z1) t = 7;
  }
  TYPE[idx] = t;
}

/* ------------------------------------------------------------------ */
/* 5. Building lots                                                    */
/* ------------------------------------------------------------------ */
const INNER = new Uint8Array(N), OCC = new Uint8Array(N);
const isBlock = (t) => t === 4 || t === 5 || t === 6;
for (let j = 1; j < RW - 1; j++) for (let i = 1; i < RW - 1; i++) {
  const idx = j * RW + i;
  if (!isBlock(TYPE[idx])) continue;
  let ok = 1;
  for (let dj = -1; dj <= 1 && ok; dj++) for (let di = -1; di <= 1; di++) if (!isBlock(TYPE[idx + dj * RW + di])) { ok = 0; break; }
  INNER[idx] = ok;
}
const buildings = [];
function weighted(list) { let r = rng(), a = 0; for (const [v, w] of list) { a += w; if (r <= a) return v; } return list[list.length - 1][0]; }
function closeness(di, x, z) {
  const c = shapeCenter(DISTR[di].shape);
  if (!c) return 0.3 + 0.4 * rng();
  return clamp(1 - Math.hypot(x - c.x, z - c.z) / c.r, 0, 1);
}
function heightFor(kind, style, t) {
  switch (kind) {
    case 'centro': return Math.round(26 + 150 * Math.pow(t, 1.25) * (0.55 + 0.45 * rng()));
    case 'comercial': return Math.round(14 + 24 * rng() + 18 * t);
    case 'residencial': return style === 3 ? Math.round(rr(6, 8.5)) : Math.round(12 + 24 * rng());
    case 'suburbio': return Math.round(rr(5.5, 8));
    case 'industrial': return style === 5 ? Math.round(rr(16, 30)) : style === 6 ? 2.6 * ri(1, 3) : Math.round(rr(8, 13));
    case 'puerto': return style === 6 ? Math.round(2.6 * ri(1, 4) * 10) / 10 : Math.round(rr(9, 12));
    case 'aeropuerto': return Math.round(rr(12, 15));
  }
  return 10;
}
function fits(i, j, w, d, di) {
  if (i + w >= RW || j + d >= RW) return false;
  for (let dj = 0; dj < d; dj++) for (let di2 = 0; di2 < w; di2++) {
    const idx = (j + dj) * RW + i + di2;
    if (!INNER[idx] || OCC[idx]) return false;
  }
  return true;
}
function mark(i, j, w, d, gap) {
  for (let dj = 0; dj < d + gap / CELL; dj++) for (let di2 = 0; di2 < w + gap / CELL; di2++) {
    const jj = j + dj, ii = i + di2;
    if (jj < RW && ii < RW) OCC[jj * RW + ii] = 1;
  }
}
function placeBuilding(i, j, w, d, kindName, di, style) {
  const x = (i + w / 2) * CELL, z = (j + d / 2) * CELL;
  const t = closeness(di, x, z);
  const h = heightFor(kindName, style, t);
  const pal = PAL[kindName] || PAL.residencial;
  buildings.push([Math.round(x * 10) / 10, Math.round(z * 10) / 10, w * CELL, d * CELL, h, style, pick(pal), Math.floor(rng() * 2147483647)]);
}
// control tower first (airport)
{
  const ti = Math.round(5000 / CELL), tj = Math.round(3370 / CELL);
  if (fits(ti, tj, 4, 4, 0)) { mark(ti, tj, 4, 4, 10); placeBuilding(ti, tj, 4, 4, 'aeropuerto', DIST[tj * RW + ti], 0); buildings[buildings.length - 1][4] = 46; }
}
for (let j = 0; j < RW; j++) for (let i = 0; i < RW; i++) {
  const idx = j * RW + i;
  if (!INNER[idx] || OCC[idx]) continue;
  const di = DIST[idx], kindName = DISTR[di].kind, K = KINDS[kindName];
  if (!K.build) continue;
  let w = ri(K.w[0] / CELL, K.w[1] / CELL), d = ri(K.d[0] / CELL, K.d[1] / CELL);
  const minW = K.w[0] / CELL, minD = K.d[0] / CELL;
  let placed = false;
  for (let attempt = 0; attempt < 4 && !placed; attempt++) {
    if (kindName === 'aeropuerto' && (j * CELL + d * CELL) > RUNWAY.z0 - 40 && (j * CELL) < RUNWAY.z1 + 40) break; // keep the runway clear
    if (fits(i, j, w, d, di)) {
      mark(i, j, w, d, K.gap);
      if (rng() < K.fill) placeBuilding(i, j, w, d, kindName, di, weighted(K.styles));
      placed = true;
    } else { w = Math.max(minW, w - 2); d = Math.max(minD, d - 2); }
  }
  if (!placed) OCC[idx] = 1;
}

/* ------------------------------------------------------------------ */
/* 6. Props: street lamps and trees                                    */
/* ------------------------------------------------------------------ */
const lamps = [], trees = [];
const cellAt = (x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL); return (i < 0 || j < 0 || i >= RW || j >= RW) ? -1 : j * RW + i; };
const sidewalkOk = (x, z) => { const c = cellAt(x, z); return c >= 0 && (TYPE[c] === 4 || TYPE[c] === 6) && !OCC[c]; };
const TREE_KINDS = { centro: 0.35, comercial: 0.6, residencial: 0.75, suburbio: 0.8 };
for (const e of edges.values()) {
  const xa = nx(e.i), za = nx(e.j), hw = e.w / 2;
  const mid = e.axis === 'x' ? [xa + 50, za] : [xa, za + 50];
  const kind = DISTR[districtIndex(mid[0], mid[1])].kind;
  const at = (t, o) => (e.axis === 'x' ? [xa + t, za + o] : [xa + o, za + t]);
  const lampT = e.tier >= 1 ? [25, 75] : [50];
  for (const t of lampT) for (const side of (e.tier >= 1 ? [-1, 1] : [((e.i + e.j) % 2) ? 1 : -1])) {
    const p = at(t, side * (hw + 1.2));
    if (sidewalkOk(p[0], p[1])) lamps.push(Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10);
  }
  const prob = TREE_KINDS[kind];
  if (prob) for (const t of [12, 38, 62, 88]) for (const side of [-1, 1]) {
    if (rng() > prob) continue;
    const p = at(t, side * (hw + 3.2));
    if (sidewalkOk(p[0], p[1])) trees.push(Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10, ri(0, 2));
  }
}
// park trees and yard trees
for (let z = 6; z < WORLD; z += 12) for (let x = 6; x < WORLD; x += 12) {
  const px = x + rr(-4, 4), pz = z + rr(-4, 4), c = cellAt(px, pz);
  if (c < 0) continue;
  const kind = DISTR[DIST[c]].kind;
  if (TYPE[c] === 5 && INNER[c] && rng() < 0.55) trees.push(Math.round(px * 10) / 10, Math.round(pz * 10) / 10, ri(0, 2));
  else if (INNER[c] && !OCC[c] && (kind === 'suburbio' || kind === 'residencial') && rng() < 0.18) trees.push(Math.round(px * 10) / 10, Math.round(pz * 10) / 10, ri(0, 1));
}

// runway markings
const marks = [];
for (let x = RUNWAY.x0 + 20; x < RUNWAY.x1 - 40; x += 30) marks.push([x, (RUNWAY.z0 + RUNWAY.z1) / 2 - 0.6, x + 15, (RUNWAY.z0 + RUNWAY.z1) / 2 + 0.6]);

/* ------------------------------------------------------------------ */
/* 7. Sectors                                                          */
/* ------------------------------------------------------------------ */
function rectsFor(sx, sz) {
  const rects = []; let active = new Map();
  for (let r = 0; r < SC; r++) {
    const gj = sz * SC + r, next = new Map(); let c = 0;
    while (c < SC) {
      const t = TYPE[gj * RW + sx * SC + c];
      if (t === 0) { c++; continue; }
      let c1 = c; while (c1 < SC && TYPE[gj * RW + sx * SC + c1] === t) c1++;
      const key = t + '|' + c + '|' + c1; let rc = active.get(key);
      if (rc) rc[4]++; else { rc = [t, c, r, c1 - c, 1]; rects.push(rc); }
      next.set(key, rc); c = c1;
    }
    active = next;
  }
  return rects;
}
const secOf = (x, z) => [clamp(Math.floor(x / SECTOR), 0, NSEC - 1), clamp(Math.floor(z / SECTOR), 0, NSEC - 1)];
const sectors = new Map();
const sector = (sx, sz) => {
  const k = sx + '_' + sz;
  if (!sectors.has(k)) sectors.set(k, { i: sx, j: sz, x0: sx * SECTOR, z0: sz * SECTOR, g: [], r: [], n: [], b: [], br: [], m: [], l: [], t: [] });
  return sectors.get(k);
};
for (let sz = 0; sz < NSEC; sz++) for (let sx = 0; sx < NSEC; sx++) {
  const g = rectsFor(sx, sz); if (g.length) sector(sx, sz).g = g;
}
for (const e of edges.values()) {
  const xa = nx(e.i), za = nx(e.j);
  const x2 = e.axis === 'x' ? xa + STEP : xa, z2 = e.axis === 'z' ? za + STEP : za;
  const [sx, sz] = secOf((xa + x2) / 2, (za + z2) / 2);
  sector(sx, sz).r.push([xa, za, x2, z2, e.w, e.tier, nodeMaxW.get(e.n0), nodeMaxW.get(e.n1)]);
}
for (const [n, w] of nodeMaxW) { const x = nx(n % NL), z = nx(Math.floor(n / NL)); const [sx, sz] = secOf(x, z); sector(sx, sz).n.push([x, z, w]); }
for (const b of buildings) { const [sx, sz] = secOf(b[0], b[1]); sector(sx, sz).b.push(b); }
for (const br of bridges) for (const sp of br.spans) {
  const r4 = (v) => Math.round(v * 100) / 100;
  const rec = br.axis === 'z' ? [br.line, sp.s0, br.line, sp.s1, r4(sp.y0), r4(sp.y1), br.w] : [sp.s0, br.line, sp.s1, br.line, r4(sp.y0), r4(sp.y1), br.w];
  const [sx, sz] = secOf((rec[0] + rec[2]) / 2, (rec[1] + rec[3]) / 2); sector(sx, sz).br.push(rec);
}
for (const m of marks) { const [sx, sz] = secOf(m[0], m[1]); sector(sx, sz).m.push(m); }
for (let k = 0; k < lamps.length; k += 2) { const [sx, sz] = secOf(lamps[k], lamps[k + 1]); sector(sx, sz).l.push(lamps[k], lamps[k + 1]); }
for (let k = 0; k < trees.length; k += 3) { const [sx, sz] = secOf(trees[k], trees[k + 1]); sector(sx, sz).t.push(trees[k], trees[k + 1], trees[k + 2]); }

/* ------------------------------------------------------------------ */
/* 8. Write files                                                      */
/* ------------------------------------------------------------------ */
fs.rmSync(path.join(OUT, 'sectores'), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'sectores'), { recursive: true });
const index = { version: 1, sectors: {} };
let totalBytes = 0;
for (const [k, s] of sectors) {
  const json = JSON.stringify(s);
  const file = `sectores/sector_${s.i}_${s.j}.json`;
  fs.writeFileSync(path.join(OUT, file), json);
  index.sectors[k] = { file, bytes: json.length };
  totalBytes += json.length;
}
fs.writeFileSync(path.join(OUT, 'indice.json'), JSON.stringify(index));

// spawn: busiest intersection near the downtown
let spawn = null, bestD = 1e9;
for (const [n, set] of adj) {
  if (set.size < 3) continue;
  const x = nx(n % NL), z = nx(Math.floor(n / NL));
  const d = Math.hypot(x - 2350, z - 1050);
  if (d < bestD) { bestD = d; spawn = { x, z }; }
}
const config = {
  name: 'GTOP', version: 1, seed: SEED,
  worldSize: WORLD, sectorSize: SECTOR, sectorsPerSide: NSEC, cellSize: CELL,
  spawn: { x: spawn.x, y: 0.5, z: spawn.z },
  colors: { sky: '#9fc4e0', water: '#2f6f9a', road: '#3a3d42', ground: '#6b7f5a' },
  surface: {
    '1': { name: 'ground', h: 0, color: '#6b7f5a' }, '2': { name: 'sand', h: 0, color: '#d9c9a0' },
    '3': { name: 'road', h: 0.1, color: '#3a3d42' }, '4': { name: 'sidewalk', h: 0.25, color: '#a7a9a8' },
    '5': { name: 'grass', h: 0.12, color: '#5d9a4a' }, '6': { name: 'concrete', h: 0.2, color: '#8c8f92' },
    '7': { name: 'tarmac', h: 0.1, color: '#3d4146' },
  },
  palette: PALETTE,
  districts: DISTRICTS.map((d) => ({ name: d.name, kind: d.kind, shape: d.shape })),
  islands: ISLANDS.map((i) => ({ id: i.id, name: i.name, cx: i.cx, cz: i.cz, rx: i.rx, rz: i.rz })),
  bridges: bridges.map((b) => ({ name: b.name, axis: b.axis, line: b.line, from: b.A, to: b.B, width: b.w })),
};
fs.writeFileSync(path.join(OUT, 'configuracion.json'), JSON.stringify(config, null, 1));
// Road graph for the runtime AI (traffic): grid nodes id = j*NL + i at (50+100*i, 50+100*j).
// edges: [i, j, axis(0 = along x, 1 = along z), tier]; bridges: [axis, line, from, to, width] (straight links between two grid nodes)
fs.writeFileSync(path.join(OUT, 'red_vial.json'), JSON.stringify({
  nl: NL, origin: LINE0, step: STEP,
  edges: Array.from(edges.values()).map((e) => [e.i, e.j, e.axis === 'x' ? 0 : 1, e.tier]),
  bridges: bridges.map((b) => [b.axis === 'x' ? 0 : 1, b.line, b.A, b.B, b.w]),
}));

// low-res minimap (25 m per pixel): 0 water, 1 land, 2 road, 3 bridge, 4 park
{
  const MM = WORLD / 25, rows = [];
  const bridgeCells = new Set();
  for (const b of bridges) for (let p = b.A; p <= b.B; p += 10) {
    const x = b.axis === 'z' ? b.line : p, z = b.axis === 'z' ? p : b.line;
    for (let o = -10; o <= 10; o += 10) {
      const xx = b.axis === 'z' ? x + o : x, zz = b.axis === 'z' ? z : z + o;
      bridgeCells.add(Math.floor(zz / 25) * MM + Math.floor(xx / 25));
    }
  }
  for (let j = 0; j < MM; j++) {
    let row = '';
    for (let i = 0; i < MM; i++) {
      const idx = (j * 5 + 2) * RW + (i * 5 + 2);
      let v = 0;
      if (bridgeCells.has(j * MM + i)) v = 3;
      else if (ROAD[idx]) v = 2;
      else if (LAND[idx]) v = DISTR[DIST[idx]].kind === 'parque' ? 4 : 1;
      row += v;
    }
    rows.push(row);
  }
  fs.writeFileSync(path.join(OUT, 'minimapa.json'), JSON.stringify({ size: MM, cell: 25, rows }));
}

/* ---------------- report ---------------- */
const kindCount = {}; for (const b of buildings) kindCount[b[5]] = (kindCount[b[5]] || 0) + 1;
console.log('GTOP map generated in', OUT);
console.log('Sectors with content :', sectors.size, 'of', NSEC * NSEC);
console.log('Road edges           :', edges.size, '(pruned', pruned + ')');
console.log('Connected components :', finalComp, '(must be 1)');
console.log('Buildings            :', buildings.length, 'by style', JSON.stringify(kindCount));
console.log('Lamps / trees        :', lamps.length / 2, '/', trees.length / 3);
console.log('Spawn                :', JSON.stringify(spawn));
console.log('Sector JSON total    :', (totalBytes / 1024).toFixed(0), 'KB, max',
  (Math.max(...Array.from(sectors.values()).map((s) => JSON.stringify(s).length)) / 1024).toFixed(0), 'KB');
console.log('Bridges:\n  ' + bridgeReport.join('\n  '));
