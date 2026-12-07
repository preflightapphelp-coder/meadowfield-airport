// Grid block pavement: runway / taxiway / stand blocks on a 10-unit grid (250 ft per block).
// Blocks are the saved truth; runway/taxiway/stand objects are DERIVED from them so the
// pathfinding graph, rendering and the rest of the sim keep working unchanged.
import { BUILD, FT_PER_UNIT, runwayCapFt } from './data.js';
import { distToSeg, inOBB, obbCorners, toWorld, compassOf, rwyNum } from './util.js';
import { nid, parcelAt } from './world.js';

export const CELL = 10;
// width classes: 1 narrow, 2 standard, 3 wide
// update 20 scale pass: wider runways/taxiways for the bigger planes (object scale ~4.5-5 ft/unit: runways ~55-90 ft,
// taxiways half that). Runway/taxiway objects are derived from blocks, so every save picks these up on load.
// (was RWY 6/9/13, TWY 3.6/5/7.5). Limited by the 10-unit grid so a parallel taxiway in the next square stays mostly clear.
export const RWY_W = { 1: 11, 2: 14, 3: 18 };
export const TWY_W = { 1: 5.5, 2: 7, 3: 9 };
export const WIDTH_NAME = { 1: 'narrow', 2: 'standard', 3: 'wide' };
export const WIDTH_COST = { 1: 0.75, 2: 1, 3: 1.5 };
const wdOf = (b) => (b && b.wd) || 2;
export const MIN_RWY_CELLS = 5;               // 1,250 ft (data.js minimum was 1,200 ft)
// cell edges sit on x = 10i±5 and z = 10j so they line up with the 70-unit land parcels
export const cellCenter = (gx, gz) => ({ x: gx * CELL, z: gz * CELL + CELL / 2 });
export const cellAt = (x, z) => ({ gx: Math.round(x / CELL), gz: Math.floor(z / CELL) });
export const ckey = (gx, gz) => gx + ',' + gz;
// update 17: Hwy 9 is one grid row (S.ls.hwy) across the map; nothing can be built on it
export const hwyRow = (S) => (S && S.ls && Number.isFinite(S.ls.hwy)) ? S.ls.hwy : null;
export const onHighway = (S, gx, gz) => { const h = hwyRow(S); return h !== null && gz === h; };
export const blockCells = (b) => {
  const n = (b.k === 'stand' || b.k === 'lot') ? (b.size || 2) : 1, out = [];   // update 17: parking lots are 2x2 like a ramp stand
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push({ gx: b.gx + i, gz: b.gz + j });
  return out;
};
export const blockTool = (b) => b.k === 'runway' ? 'runway' : b.k === 'taxiway' ? 'taxiway' : b.k === 'road' ? 'road' : b.k === 'lot' ? 'lot' : b.k === 'pad' ? 'pad' : ['', 'standS', 'standM', 'standL'][b.size];   // update 17 (update 24: concrete)
// update 24: concrete pads are neutral paving. They never block buildings, sit flush against anything, and other blocks may be
// laid over them (the concrete underneath is replaced).
export const PAD = 'pad';
export const TERMINAL_CURB_KINDS = ['regional', 'commuter', 'mainline', 'hub'];
// update 24: the built-in landside curb + drop-off lane of an airline terminal, in the building's local frame (landside = -z).
// Roads, lots and airside blocks may not pave over it; the driveway to it is drawn automatically.
export function curbRect(o) {
  const B = BUILD[o.kind];
  if (!B || !TERMINAL_CURB_KINDS.includes(o.kind)) return null;
  return { x0: -(B.w / 2 + 3), x1: B.w / 2 + 3, z0: -B.d / 2 - (o.kind === 'hub' ? 15 : 13.1), z1: -B.d / 2 };
}
// does the 10x10 square of cell (gx,gz) overlap a local-frame rectangle of building o (by more than `m`)?
export function cellHitsLocalRect(o, gx, gz, R, m = 1.0) {   // a road may lap a terminal lane by up to 1 unit (lanes snap to 0.6 into a row)
  const c = cellCenter(gx, gz), co = Math.cos(o.yaw), si = Math.sin(o.yaw);
  let lx0 = 1e9, lx1 = -1e9, lz0 = 1e9, lz1 = -1e9;
  for (const [dx, dz] of [[-5, 0], [5, 0], [-5, 10], [5, 10]]) {
    const x = c.x + dx - o.x, z = c.z - 5 + dz - o.z, lx = x * co - z * si, lz = x * si + z * co;
    lx0 = Math.min(lx0, lx); lx1 = Math.max(lx1, lx); lz0 = Math.min(lz0, lz); lz1 = Math.max(lz1, lz);
  }
  return lx1 > R.x0 + m && lx0 < R.x1 - m && lz1 > R.z0 + m && lz0 < R.z1 - m;
}
export const toolBlock = (tool) => {
  const B = BUILD[tool];
  return B && B.kind === 'block' ? { k: B.blockKind, size: B.standSize || 1 } : null;
};

export function occMap(S) {
  const m = new Map();
  for (const b of S.blocks || []) for (const c of blockCells(b)) m.set(ckey(c.gx, c.gz), b);
  return m;
}

// ------------------------------------------------------------------ runs (runways)
function runsFrom(cells) {
  const set = new Set(cells.map(c => ckey(c.gx, c.gz)));
  const has = (x, z) => set.has(ckey(x, z));
  const runs = [];
  for (const c of cells) {
    if (!has(c.gx - 1, c.gz) && has(c.gx + 1, c.gz)) { let e = c.gx; while (has(e + 1, c.gz)) e++; runs.push({ axis: 'x', fixed: c.gz, s: c.gx, e }); }
    if (!has(c.gx, c.gz - 1) && has(c.gx, c.gz + 1)) { let e = c.gz; while (has(c.gx, e + 1)) e++; runs.push({ axis: 'z', fixed: c.gx, s: c.gz, e }); }
  }
  return runs.map(r => ({ ...r, n: r.e - r.s + 1 }));
}
export function runwayRuns(S, extra = []) {
  const cells = (S.blocks || []).filter(b => b.k === 'runway').map(b => ({ gx: b.gx, gz: b.gz })).concat(extra);
  return runsFrom(cells);
}
function runGeom(r) {
  if (r.axis === 'x') { const z = r.fixed * CELL + CELL / 2; return { a: { x: r.s * CELL - CELL / 2, z }, b: { x: r.e * CELL + CELL / 2, z } }; }
  const x = r.fixed * CELL; return { a: { x, z: r.s * CELL }, b: { x, z: (r.e + 1) * CELL } };
}
export function runCells(r) { const out = []; for (let i = r.s; i <= r.e; i++) out.push(r.axis === 'x' ? { gx: i, gz: r.fixed } : { gx: r.fixed, gz: i }); return out; }

// ------------------------------------------------------------------ terminal lanes as virtual taxiway cells
function laneCells(S) {
  const m = new Map();
  for (const o of S.objects) {
    if (o.type !== 'taxiway' || !o.parent) continue;
    const x0 = Math.min(o.a.x, o.b.x) - 10, x1 = Math.max(o.a.x, o.b.x) + 10, z0 = Math.min(o.a.z, o.b.z) - 10, z1 = Math.max(o.a.z, o.b.z) + 10;
    const c0 = cellAt(x0, z0), c1 = cellAt(x1, z1);
    for (let gx = c0.gx; gx <= c1.gx; gx++) for (let gz = c0.gz; gz <= c1.gz; gz++) {
      const cc = cellCenter(gx, gz);
      if (distToSeg(cc, o.a, o.b) >= 4.5) continue;
      const L2 = (o.b.x - o.a.x) ** 2 + (o.b.z - o.a.z) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((cc.x - o.a.x) * (o.b.x - o.a.x) + (cc.z - o.a.z) * (o.b.z - o.a.z)) / L2));
      m.set(ckey(gx, gz), { x: o.a.x + (o.b.x - o.a.x) * t, z: o.a.z + (o.b.z - o.a.z) * t });
    }
  }
  return m;
}
export function laneCellMap(S) { return laneCells(S); }

// ------------------------------------------------------------------ derive runway/taxiway/stand objects
const DIRS = [[0, -1], [0, 1], [-1, 0], [1, 0]]; // N S W E
export function rebuildPavement(S) {
  for (const o of S.objects) if (o.type === 'taxiway' && o.parent) o.w = TWY_W[2];   // update 24: terminal apron lanes are standard taxiway width (was 6)
  const old = S.objects.filter(o => o.derived);
  S.objects = S.objects.filter(o => !o.derived);
  const occ = occMap(S);
  const kindAt = (gx, gz) => { const b = occ.get(ckey(gx, gz)); return b ? b.k : null; };
  const derived = [];
  // runways
  const runs = runwayRuns(S);
  const valid = runs.filter(r => r.n >= MIN_RWY_CELLS);
  const rwCells = new Set();
  for (const r of valid) {
    const g = runGeom(r);
    const cells = runCells(r);
    cells.forEach(c => rwCells.add(ckey(c.gx, c.gz)));
    const sb = occ.get(ckey(cells[0].gx, cells[0].gz)), eb = occ.get(ckey(cells[cells.length - 1].gx, cells[cells.length - 1].gz));
    const id = `R${r.axis}${r.fixed}:${r.s}:${r.e}`;
    const prev = old.find(o => o.type === 'runway' && o.cellKeys && cells.some(c => o.cellKeys.includes(ckey(c.gx, c.gz))));
    const snowAvg = prev && prev.snow ? prev.snow.reduce((a, v) => a + v, 0) / prev.snow.length : 0;
    const broken = prev && prev.broken && distToSeg(prev.broken, g.a, g.b) < 9 ? prev.broken : null;
    // A14: a runway is as wide as its widest block; the whole run is repainted to match
    const wr = Math.max(...cells.map(c => wdOf(occ.get(ckey(c.gx, c.gz)))));
    for (const c of cells) { const bb = occ.get(ckey(c.gx, c.gz)); if (bb) bb.wd = wr; }
    const hazard = prev && prev.hazard && distToSeg(prev.hazard, g.a, g.b) < 9 ? prev.hazard : null;
    derived.push({
      id, type: 'runway', derived: true, a: g.a, b: g.b, w: RWY_W[wr], wr, axis: r.axis, hazard,
      ils: { a: !!(sb && sb.ils), b: !!(eb && eb.ils) }, apl: { a: !!(sb && sb.apl), b: !!(eb && eb.apl) }, gravel: cells.some(c => { const bb = occ.get(ckey(c.gx, c.gz)); return bb && bb.gravel; }), endBlocks: { a: sb && sb.id, b: eb && eb.id },
      cellKeys: cells.map(c => ckey(c.gx, c.gz)), snow: new Array(12).fill(snowAvg), broken, starter: !!(sb && sb.starter),
    });
  }
  assignDesignators(derived);
  S.shortRuns = runs.filter(r => r.n < MIN_RWY_CELLS).map(r => ({ ...runGeom(r), n: r.n }));
  // taxiways (segments between neighbouring cell centres)
  const lanes = laneCells(S);
  const seen = new Set();
  const addSeg = (p, q, k1, k2, wr) => {
    const key = k1 < k2 ? k1 + '|' + k2 : k2 + '|' + k1;
    if (seen.has(key)) return; seen.add(key);
    derived.push({ id: 'T' + key, type: 'taxiway', derived: true, a: p, b: q, w: TWY_W[wr], wr });
  };
  for (const b of S.blocks || []) {
    if (b.k !== 'taxiway') continue;
    const k1 = ckey(b.gx, b.gz), p = cellCenter(b.gx, b.gz);
    for (const [dx, dz] of DIRS) {
      const nx = b.gx + dx, nz = b.gz + dz, k2 = ckey(nx, nz), kind = kindAt(nx, nz);
      if (kind === 'taxiway') addSeg(p, cellCenter(nx, nz), k1, k2, Math.min(wdOf(b), wdOf(occ.get(k2))));
      else if (kind === 'runway' && rwCells.has(k2)) addSeg(p, cellCenter(nx, nz), k1, k2, wdOf(b));
      else if (!kind && lanes.has(k2)) addSeg(p, lanes.get(k2), k1, k2, wdOf(b));
    }
  }
  // update 27: connected ramps / stands / concrete share taxi access. Touching stands and concrete pads form one apron cluster; when
  // the cluster touches a taxiway (or terminal lane) anywhere, every stand in it is reachable through the cluster's own lane network
  // (S.aprLanes, derived: segments between the centres of touching apron squares + the link out to the taxiway square).
  const taxAt = (gx, gz) => { const k = ckey(gx, gz), kd = kindAt(gx, gz); return kd === 'taxiway' ? cellCenter(gx, gz) : (!kd && lanes.has(k)) ? lanes.get(k) : null; };
  // update 28: GA tie-down ramps get real taxilanes (see gaRampLayout); their squares leave the generic apron-lane network
  const GA = gaRampLayout(S, kindAt, taxAt);
  S.gaLanes = GA.lanes; S.gaStrips = GA.strips;
  const aprCells = new Map();
  for (const b of S.blocks || []) if (b.k === 'stand' || b.k === 'pad') for (const c of blockCells(b)) { const kk = ckey(c.gx, c.gz); if (!GA.cells.has(kk)) aprCells.set(kk, { gx: c.gx, gz: c.gz, b }); }
  const aprOk = [], aprLanes = [], viaApron = new Map(), seenC = new Set(), laneKey = new Set();
  const addLane = (a, b) => { const k = a.x.toFixed(1) + ',' + a.z.toFixed(1) + '|' + b.x.toFixed(1) + ',' + b.z.toFixed(1), k2 = b.x.toFixed(1) + ',' + b.z.toFixed(1) + '|' + a.x.toFixed(1) + ',' + a.z.toFixed(1); if (laneKey.has(k) || laneKey.has(k2)) return; laneKey.add(k); aprLanes.push({ a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z } }); };
  for (const [k0, c0] of aprCells) {
    if (seenC.has(k0)) continue;
    const cl = [], q = [c0]; seenC.add(k0);
    while (q.length) { const c = q.pop(); cl.push(c); for (const [dx, dz] of DIRS) { const kk = ckey(c.gx + dx, c.gz + dz), n = aprCells.get(kk); if (n && !seenC.has(kk)) { seenC.add(kk); q.push(n); } } }
    const stands = new Set(cl.filter(c => c.b.k === 'stand').map(c => c.b.id));
    const contacts = [];
    for (const c of cl) for (const [dx, dz] of DIRS) { const t = taxAt(c.gx + dx, c.gz + dz); if (t) contacts.push({ c, t }); }
    if (!contacts.length) continue;
    for (const c of cl) aprOk.push(ckey(c.gx, c.gz));   // this ramp / concrete cluster reaches a taxiway
    if (!stands.size) continue;
    const direct = new Set(contacts.filter(x => x.c.b.k === 'stand').map(x => x.c.b.id));
    if ([...stands].every(id => direct.has(id))) continue;   // every stand already touches a taxiway: nothing to add
    for (const c of cl) {
      for (const [dx, dz] of [[1, 0], [0, 1]]) { const n = aprCells.get(ckey(c.gx + dx, c.gz + dz)); if (n) addLane(cellCenter(c.gx, c.gz), cellCenter(n.gx, n.gz)); }
    }
    for (const x of contacts) addLane(cellCenter(x.c.gx, x.c.gz), x.t);
    // distance (in squares) from each cluster square out to the taxiway, to pick each stand's exit side
    const dist = new Map(), bq = [];
    for (const x of contacts) { const kk = ckey(x.c.gx, x.c.gz); if (!dist.has(kk)) { dist.set(kk, 0); bq.push(x.c); } }
    for (let i = 0; i < bq.length; i++) { const c = bq[i], d = dist.get(ckey(c.gx, c.gz)); for (const [dx, dz] of DIRS) { const kk = ckey(c.gx + dx, c.gz + dz); if (aprCells.has(kk) && !dist.has(kk)) { dist.set(kk, d + 1); bq.push(aprCells.get(kk)); } } }
    for (const id of stands) viaApron.set(id, { dist });
  }
  for (const kk of GA.cells) aprOk.push(kk);
  S.aprLanes = aprLanes; S.aprOk = aprOk;
  // stands
  const count = { 1: 0, 2: 0, 3: 0 };
  const names = { 1: 'Tie-down', 2: 'Ramp', 3: 'Jet stand' };
  for (const b of S.blocks || []) {
    if (b.k !== 'stand') continue;
    const n = b.size, x0 = b.gx * CELL - CELL / 2, z0 = b.gz * CELL, x1 = x0 + n * CELL, z1 = z0 + n * CELL;
    const ctr = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 };
    const gl = GA.spots.get(b.id);
    if (gl) {   // update 28: a tie-down on a laned GA ramp: in from the yellow taxilane, parked square to the row, nose to the lane
      count[n]++;
      derived.push({ id: `S${b.gx},${b.gz}`, type: 'stand', derived: true, block: b.id, a: gl.entry, b: gl.park, entries: [gl.entry], size: n, foot: { x0, z0, x1, z1 }, label: `${names[n]} ${count[n]}`, connected: true, starter: !!b.starter, ramp: true, pyaw: gl.pyaw, fill: gl.fill, row: gl.row });
      continue;
    }
    const entries = [];
    for (let i = 0; i < n; i++) {
      for (const [sx, sz] of [[b.gx + i, b.gz - 1], [b.gx + i, b.gz + n], [b.gx - 1, b.gz + i], [b.gx + n, b.gz + i]]) {
        const k = ckey(sx, sz);
        if (kindAt(sx, sz) === 'taxiway') entries.push(cellCenter(sx, sz));
        else if (!kindAt(sx, sz) && lanes.has(k)) entries.push(lanes.get(k));
      }
    }
    let connected = entries.length > 0;
    let entry = entries[0] || { x: ctr.x, z: z0 - CELL / 2 };
    const va = viaApron.get(b.id);
    if (va) {   // update 27: part of a connected ramp / apron cluster: every square of the stand is an entry into the cluster's lanes
      const hadDirect = entries.length > 0;
      for (const c of blockCells(b)) entries.push(cellCenter(c.gx, c.gz));
      connected = true;
      if (!hadDirect) {
        // the yellow lead-in is drawn from the middle of the edge that faces the way out (nearest the taxiway)
        let best = null;
        for (const [dx, dz] of DIRS) for (let i = 0; i < n; i++) {
          const ox = dx === 0 ? b.gx + i : dx < 0 ? b.gx - 1 : b.gx + n, oz = dz === 0 ? b.gz + i : dz < 0 ? b.gz - 1 : b.gz + n;
          const d = va.dist.get(ckey(ox, oz)); if (d === undefined) continue;
          if (!best || d < best.d) best = { d, dx, dz };
        }
        if (best) entry = { x: ctr.x + best.dx * n * CELL / 2, z: ctr.z + best.dz * n * CELL / 2 };
      }
    }
    count[n]++;
    derived.push({ id: `S${b.gx},${b.gz}`, type: 'stand', derived: true, block: b.id, a: entry, b: ctr, entries, size: n, foot: { x0, z0, x1, z1 }, label: `${names[n]} ${count[n]}`, connected, starter: !!b.starter });
  }
  S.objects.push(...derived);
  deriveMarkings(S, occ, derived.filter(o => o.type === 'runway'), rwCells, lanes);
  S.ver.layout++;
}

// update 28: GA ramp taxilanes. Touching 1x1 tie-down squares form a ramp. Its taxiway side is the side with the most taxiway
// contact; taxilanes run straight away from that taxiway along the boundary between PAIRED rows of tie-downs (planes park nose to
// the lane on both sides, tail to tail with the next pair), the classic GA ramp. A row that only touches the taxiway parks
// straight off it. Each spot is entered from the lane and parked square to its row (never sideways); `fill` grows with the
// distance down the lane so new arrivals take the furthest free spot first and nobody is boxed in.
// Returns { cells: Set of laned square keys, spots: Map blockId -> {entry, park, pyaw, fill, row}, lanes: [{a,b}], strips: [{a,b}] }
export const GA_LANE_OFF = 6.5;   // centre of a parked Cessna from the taxilane centreline
export function gaRampLayout(S, kindAt, taxAt) {
  const out = { cells: new Set(), spots: new Map(), lanes: [], strips: [] };
  const td = new Map();
  for (const b of S.blocks || []) if (b.k === 'stand' && (b.size || 1) === 1) td.set(ckey(b.gx, b.gz), b);
  const seen = new Set();
  const yawOf = (dx, dz) => Math.atan2(dx, dz);
  for (const [k0, b0] of td) {
    if (seen.has(k0)) continue;
    const cl = [], q = [b0]; seen.add(k0);
    while (q.length) { const c = q.pop(); cl.push(c); for (const [dx, dz] of DIRS) { const kk = ckey(c.gx + dx, c.gz + dz), n = td.get(kk); if (n && !seen.has(kk)) { seen.add(kk); q.push(n); } } }
    // taxiway side
    let D = null, best = 0;
    for (const [dx, dz] of DIRS) { const n = cl.filter(c => taxAt(c.gx + dx, c.gz + dz)).length; if (n > best) { best = n; D = [dx, dz]; } }
    if (!D) continue;
    const [dx, dz] = D, alongZ = dx === 0;
    // (v, u) frame: u grows away from the taxiway, v runs along it. W maps (possibly fractional) v,u to world.
    const U = (c) => -(c.gx * dx + c.gz * dz), V = (c) => alongZ ? c.gx : c.gz;
    const G = (v, u) => alongZ ? { gx: v, gz: -u * dz } : { gx: -u * dx, gz: v };
    const W = (v, u) => { const g = G(v, u); return { x: g.gx * CELL, z: g.gz * CELL + CELL / 2 }; };
    const cols = new Map();
    for (const c of cl) { const v = V(c); if (!cols.has(v)) cols.set(v, new Map()); cols.get(v).set(U(c), c); }
    const tAt = (v, u) => { const g = G(v, u); return taxAt(g.gx, g.gz); };
    const towards = yawOf(dx, dz);   // facing the taxiway
    const deep = [...cols.values()].some(m => { const us = [...m.keys()], u0 = Math.min(...us); return us.length > 1 || !tAt(V(m.get(u0)), u0 - 1); });
    if (!deep) {   // one row along the taxiway: park straight off it, nose back to the taxiway
      for (const [v, m] of cols) for (const [u, c] of m) {
        const e = tAt(v, u - 1); if (!e) continue;
        const park = W(v, u + 0.08);
        out.cells.add(ckey(c.gx, c.gz));
        out.spots.set(c.id, { entry: { x: e.x, z: e.z }, park, pyaw: towards, fill: 0, row: 0 });
      }
      continue;
    }
    // pair consecutive columns; an odd one out gets a lane along its outer edge
    const vs = [...cols.keys()].sort((a, b) => a - b), groups = [];
    for (let i = 0; i < vs.length;) {
      let j = i; while (j + 1 < vs.length && vs[j + 1] === vs[j] + 1) j++;
      for (let k = i; k + 1 <= j; k += 2) groups.push({ cols: [vs[k], vs[k + 1]], b: vs[k] + 0.5 });
      if ((j - i + 1) % 2) { const v = vs[j], s = (tAt(v + 1, Math.min(...cols.get(v).keys()) - 1) || !(cols.has(v - 1))) ? 1 : -1; groups.push({ cols: [v], b: v + 0.5 * s, single: true }); }
      i = j + 1;
    }
    let row = 0;
    for (const gp of groups) {
      row++;
      const us = new Set(); for (const v of gp.cols) for (const u of cols.get(v).keys()) us.add(u);
      const u0 = Math.min(...us);
      let u1 = u0; while (us.has(u1 + 1)) u1++;
      // where the lane leaves the taxiway
      const nb = gp.single ? [gp.cols[0], gp.cols[0] + Math.sign(gp.b - gp.cols[0])] : gp.cols;
      const t0 = tAt(nb[0], u0 - 1), t1 = tAt(nb[1], u0 - 1);
      if (!t0 && !t1) continue;
      const g0 = G(nb[0], u0 - 1), g1 = G(nb[1], u0 - 1);
      const pts = [];
      if (t0 && t1 && kindAt(g0.gx, g0.gz) === 'taxiway' && kindAt(g1.gx, g1.gz) === 'taxiway') pts.push(W(gp.b, u0 - 1));
      else { const t = t0 || t1; pts.push({ x: t.x, z: t.z }, W(gp.b, u0 - 0.5)); }
      for (let u = u0; u <= u1; u++) pts.push(W(gp.b, u));
      for (let i = 1; i < pts.length; i++) out.lanes.push({ a: pts[i - 1], b: pts[i] });
      if (gp.single) out.strips.push({ a: W(gp.b, u0 - 0.5), b: W(gp.b, u1 + 0.3) });   // the half of the lane outside the ramp gets paved too
      for (const v of gp.cols) for (const [u, c] of cols.get(v)) {
        if (u < u0 || u > u1) continue;
        const sg = Math.sign(v - gp.b), entry = W(gp.b, u), park = W(gp.b + sg * GA_LANE_OFF / CELL, u);
        out.cells.add(ckey(c.gx, c.gz));
        out.spots.set(c.id, { entry, park, pyaw: yawOf(entry.x - park.x, entry.z - park.z), fill: u - u0, row });
      }
    }
  }
  return out;
}

// taxiway names (A, B, C… by length), hold-short lines at every taxiway→runway junction, and signs
function deriveMarkings(S, occ, rws, rwCells, lanes) {
  const tw = (S.blocks || []).filter(b => b.k === 'taxiway');
  const runs = runsFrom(tw.map(b => ({ gx: b.gx, gz: b.gz }))).sort((a, b) => b.n - a.n || a.fixed - b.fixed || a.s - b.s);
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const names = runs.map((r, i) => ({ ...r, name: i < L.length ? L[i] : L[i % L.length] + Math.floor(i / L.length) }));
  const nameAt = (gx, gz, axisPref) => {
    const hit = names.filter(r => runCells(r).some(c => c.gx === gx && c.gz === gz));
    return (hit.find(r => r.axis === axisPref) || hit[0] || {}).name || null;
  };
  const rwAt = (gx, gz) => rws.find(r => r.cellKeys.includes(ckey(gx, gz)));
  const holds = [], signs = [];
  // update 27: compact signs, at most one per hold-short / junction, set back on the grass verge and clear of pavement and of each other
  const bld = S.objects.filter(o => o.type === 'building');
  const pave = S.objects.filter(o => o.type === 'runway' || o.type === 'taxiway' || o.type === 'stand');
  const cellBlocks = (S.blocks || []).filter(b => b.k === 'pad' || b.k === 'road' || b.k === 'lot' || b.k === 'stand');
  const clearAt = (x, z) => {
    const p = { x, z };
    for (const o of pave) {
      if (o.type === 'stand' && o.foot) { if (x > o.foot.x0 - 2 && x < o.foot.x1 + 2 && z > o.foot.z0 - 2 && z < o.foot.z1 + 2) return false; continue; }
      const lim = o.type === 'runway' ? o.w / 2 + 3 : o.type === 'taxiway' ? o.w / 2 + 2.6 : 8;
      if (distToSeg(p, o.a, o.b) < lim) return false;
    }
    for (const b of cellBlocks) for (const c of blockCells(b)) if (Math.abs(x - c.gx * CELL) < CELL / 2 + 1.8 && z > c.gz * CELL - 1.8 && z < c.gz * CELL + CELL + 1.8) return false;
    for (const o of bld) if (inOBB(p, { x: o.x, z: o.z, yaw: o.yaw, hw: o.w / 2, hd: o.d / 2 }, 2.5)) return false;
    return true;
  };
  const tryPlace = (cands, text, style, yaw) => {
    for (const c of cands) {
      if (signs.some(sg => Math.hypot(sg.x - c.x, sg.z - c.z) < 13)) continue;
      if (!clearAt(c.x, c.z)) continue;
      signs.push({ x: c.x, z: c.z, yaw, text, style }); return true;
    }
    return false;
  };
  for (const b of tw) {
    const c = cellCenter(b.gx, b.gz), w = TWY_W[wdOf(b)];
    for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const r = rwAt(b.gx + dx, b.gz + dz);
      if (!r) continue;
      // direction from runway towards the taxiway
      const ux = -dx, uz = -dz, rc = cellCenter(b.gx + dx, b.gz + dz);
      const off = r.w / 2 + 1.8;
      const hold = { x: rc.x + ux * off, z: rc.z + uz * off, ux, uz, w, rwy: r.id, twy: nameAt(b.gx, b.gz, dx ? 'x' : 'z') };
      holds.push(hold);
      // signs only where the taxiway actually leads away from the runway (skip cells of a row running alongside it)
      const along = dx === 0 ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]];
      const sideTw = along.filter(([ax, az]) => (occ.get(ckey(b.gx + ax, b.gz + az)) || {}).k === 'taxiway').length;
      if (sideTw === 2) continue;
      // pilot faces the runway: facing = (-ux,-uz); right-hand of facing (fx,fz) is (-fz, fx)
      const fx = -ux, fz = -uz, rx = -fz, rz = fx;
      const ends = rwEndsSimple(r);
      const leftHdgVec = { x: -rx, z: -rz };
      const leftEnd = ends.find(e => e.dx * leftHdgVec.x + e.dz * leftHdgVec.z > 0.5) || ends[0];
      const rightEnd = ends.find(e => e !== leftEnd) || ends[1];
      const yaw = Math.atan2(ux, uz); // sign face points back toward the taxiing plane
      const cands = [];
      for (const lat of [w / 2 + 3, w / 2 + 4.6, w / 2 + 6.5]) for (const sgn of [-1, 1]) for (const al of [1.4, 3.4]) cands.push({ x: hold.x + ux * al + sgn * rx * lat, z: hold.z + uz * al + sgn * rz * lat });
      tryPlace(cands, `${leftEnd.des}-${rightEnd.des}`, 'rwy', yaw);
    }
  }
  // direction signs where a named taxiway branches off another: one per junction square, on the verge away from the branch
  const usedJ = new Set();
  for (const r of names) {
    const cells = runCells(r);
    for (const c of cells) {
      let done = false;
      if (usedJ.has(ckey(c.gx, c.gz))) continue;
      for (const side of [1, -1]) {
        if (done) break;
        const nx = r.axis === 'x' ? c.gx : c.gx + side, nz = r.axis === 'x' ? c.gz + side : c.gz;
        if ((occ.get(ckey(nx, nz)) || {}).k !== 'taxiway') continue;
        const br = nameAt(nx, nz, r.axis === 'x' ? 'z' : 'x');
        if (!br || br === r.name) continue;
        for (const dir of [1, -1]) {
          if (done) break;
          const fx = r.axis === 'x' ? dir : 0, fz = r.axis === 'z' ? dir : 0;  // travel direction along the main taxiway
          const prevCell = { gx: c.gx - fx, gz: c.gz - fz };
          if ((occ.get(ckey(prevCell.gx, prevCell.gz)) || {}).k !== 'taxiway') continue;
          const rx = -fz, rz = fx;  // pilot's right
          const bx = (nx - c.gx), bz = (nz - c.gz);
          const right = bx * rx + bz * rz > 0;
          const cc = cellCenter(c.gx, c.gz), w = TWY_W[wdOf(occ.get(ckey(c.gx, c.gz)))];
          const cands = [];
          for (const lat of [w / 2 + 3, w / 2 + 4.6]) for (const sgn of (right ? [-1, 1] : [1, -1])) for (const al of [6.5, 8.5]) cands.push({ x: cc.x - fx * al + sgn * rx * lat, z: cc.z - fz * al + sgn * rz * lat });
          if (tryPlace(cands, right ? `${r.name}|${br}→` : `${r.name}|←${br}`, 'dir', Math.atan2(-fx, -fz))) {
            done = true;
            for (const q of [{ gx: c.gx, gz: c.gz }, { gx: nx, gz: nz }]) for (let ax = -1; ax <= 1; ax++) for (let az = -1; az <= 1; az++) usedJ.add(ckey(q.gx + ax, q.gz + az));
          }
        }
      }
    }
  }
  S.twyNames = names.map(r => ({ name: r.name, axis: r.axis, fixed: r.fixed, s: r.s, e: r.e }));
  S.holds = holds;
  S.signs = signs.slice(0, 60);
}
function rwEndsSimple(r) {
  const L = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z), dx = (r.b.x - r.a.x) / L, dz = (r.b.z - r.a.z) / L;
  return [{ key: 'a', dx, dz, des: (r.des && r.des.a) || rwyNum(compassOf(dx, dz)) }, { key: 'b', dx: -dx, dz: -dz, des: (r.des && r.des.b) || rwyNum(compassOf(-dx, -dz)) }];
}

// free squares where a taxiway block would connect to a terminal apron or a stand (shown while building)
export function connectionCells(S) {
  const occ = occMap(S), lanes = laneCells(S), out = new Map();
  const tryAdd = (gx, gz) => { const k = ckey(gx, gz); if (!occ.has(k) && !lanes.has(k) && !cellBlockedByObjects(S, gx, gz, 'taxiway')) out.set(k, { gx, gz }); };
  for (const k of lanes.keys()) { const [gx, gz] = k.split(',').map(Number); for (const [dx, dz] of DIRS) tryAdd(gx + dx, gz + dz); }
  for (const b of S.blocks || []) if (b.k === 'stand') for (let i = 0; i < b.size; i++) { tryAdd(b.gx + i, b.gz - 1); tryAdd(b.gx + i, b.gz + b.size); tryAdd(b.gx - 1, b.gz + i); tryAdd(b.gx + b.size, b.gz + i); }
  // update 24: the squares just outside a hangar / T-hangar door (an apron is drawn from the door to the taxiway)
  for (const o of S.objects) if (o.type === 'building' && APRON_KINDS.includes(o.kind)) for (const c of doorFrontCells(o)) tryAdd(c.gx, c.gz);   // update 25: + the new GA buildings
  return [...out.values()];
}
// update 25: buildings whose airside front (local +z) grows a flush apron out to a taxiway square in front of it
export const APRON_KINDS = ['hangar', 'thangar', 'flightschool', 'diner', 'mxhangar', 'fuelfarm', 'fbo', 'deicepad', 'cargo'];   // update 26: + De-icing Pad, Cargo Hangar
// update 24: free-standing grid squares in front of a hangar door (local +z), nearest first
export function doorFrontCells(o) {
  const out = [], seen = new Set();
  for (let lz = o.d / 2 + 4; lz <= o.d / 2 + 13; lz += 3) for (let lx = -o.w / 2 + 3; lx <= o.w / 2 - 3; lx += 3) {
    const p = toWorld(o, lx, lz), c = cellAt(p.x, p.z), k = ckey(c.gx, c.gz);
    if (seen.has(k)) continue; seen.add(k);
    const cc = cellCenter(c.gx, c.gz), q = { x: cc.x - o.x, z: cc.z - o.z }, co = Math.cos(o.yaw), si = Math.sin(o.yaw);
    const llz = q.x * si + q.z * co, llx = q.x * co - q.z * si;
    if (llz < o.d / 2 + 4.5 || Math.abs(llx) > o.w / 2 + 2) continue;
    out.push({ gx: c.gx, gz: c.gz, d: llz + Math.abs(llx) * 0.3 });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, 3);
}

// update 27: what a hangar's door faces. Nearest taxiway square, terminal lane, ramp / stand square or concrete pad square within
// ~1.5 squares in front of the door (the apron is drawn flush from the door to it). `connected` = it reaches a taxiway.
export function hangarFront(S, o) {
  const occ = occMap(S), lanes = laneCells(S), ok = new Set(S.aprOk || []);
  const co = Math.cos(o.yaw), si = Math.sin(o.yaw);
  let best = null;
  const lo = (x, z) => { const dx = x - o.x, dz = z - o.z; return { x: dx * co - dz * si, z: dx * si + dz * co }; };
  const x0 = Math.floor((o.x - 40) / CELL), x1 = Math.ceil((o.x + 40) / CELL), z0 = Math.floor((o.z - 40) / CELL), z1 = Math.ceil((o.z + 40) / CELL);
  for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
    const k = ckey(gx, gz), b = occ.get(k), c = cellCenter(gx, gz);
    let kind = b ? b.k : (lanes.has(k) ? 'lane' : null);
    if (kind !== 'taxiway' && kind !== 'lane' && kind !== 'stand' && kind !== 'pad') continue;
    const full = kind === 'stand' || kind === 'pad';
    const pts = full ? [[-5, -5], [5, -5], [-5, 5], [5, 5]].map(([dx, dz]) => lo(c.x + dx, c.z + dz)) : [lo(c.x, c.z)];
    const zmin = Math.min(...pts.map(p => p.z)), xs = pts.map(p => p.x);
    const xr0 = Math.min(...xs), xr1 = Math.max(...xs);
    if (xr1 < -o.w / 2 - 0.5 || xr0 > o.w / 2 + 0.5) { if (full || Math.abs(pts[0].x) > o.w / 2 + 4) continue; }
    const near = full ? zmin : pts[0].z, lim = full ? o.d / 2 + 15 : o.d / 2 + 22, lo0 = full ? o.d / 2 - 0.5 : o.d / 2 + 2;
    if (near < lo0 || near > lim) continue;
    if (!best || near < best.z) best = { z: near, kind, connected: kind === 'taxiway' || kind === 'lane' || ok.has(k) };
  }
  return best ? { ...best, gap: Math.max(0, best.z - o.d / 2) } : null;
}

// ------------------------------------------------------------------ validation helpers
export function cellBlockedByObjects(S, gx, gz, kind) {
  if (kind === PAD) return null;   // update 24: concrete goes right up under and around buildings and aprons
  const c = cellCenter(gx, gz);
  // update 24: an airline terminal's built-in curb and drop-off lane are reserved (the driveway to them is drawn for you)
  for (const o of S.objects) if (o.type === 'building') { const R = curbRect(o); if (R && cellHitsLocalRect(o, gx, gz, R)) return o; }
  if (kind === 'runway') {
    // runways need wingtip clearance from buildings and terminal aprons
    for (const o of S.objects) {
      if (o.type === 'building' && inOBB(c, { x: o.x, z: o.z, yaw: o.yaw, hw: o.w / 2, hd: o.d / 2 }, 9)) return o;
      if (o.parent && o.type === 'stand' && Math.hypot(c.x - o.b.x, c.z - o.b.z) < [0, 5.5, 9, 12, 17][o.size] + 9) return o;
      if (o.parent && o.type === 'taxiway' && distToSeg(c, o.a, o.b) < 12) return o;
    }
  }
  const pts = [c, { x: c.x - 4, z: c.z - 4 }, { x: c.x + 4, z: c.z - 4 }, { x: c.x - 4, z: c.z + 4 }, { x: c.x + 4, z: c.z + 4 }];
  for (const o of S.objects) {
    if (o.type === 'building') {
      const ob = { x: o.x, z: o.z, yaw: o.yaw, hw: o.w / 2, hd: o.d / 2 };
      if (pts.some(p => inOBB(p, ob, 0.3))) return o;
      if (obbCorners(ob).some(p => Math.abs(p.x - c.x) < 5 && Math.abs(p.z - c.z) < 5)) return o;
    } else if (o.parent && (o.type === 'taxiway' || o.type === 'stand')) {
      const lim = o.type === 'stand' ? [0, 10, 16, 22, 30][o.size] / 2 + 1 : 4;
      if (distToSeg(c, o.a, o.b) < lim) return o;
    }
  }
  return null;
}

// Overlap rules between block kinds (taxiways may touch anything: that is how things connect)
function adjacencyProblem(occ, taken, kind, c, ignore) {
  const kindAt = (gx, gz) => {
    const k = ckey(gx, gz);
    const b = occ.get(k);
    if (b && b.id !== ignore) return b.k;
    return taken.has(k) ? kind : null;
  };
  const n4 = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => kindAt(c.gx + dx, c.gz + dz));
  // update 17: roads and car parks stay landside, one square away from anything planes use
  const AIR = ['runway', 'taxiway', 'stand'], LAND = ['road', 'lot'];
  if (LAND.includes(kind) && n4.some(k => AIR.includes(k))) return 'Keep roads and parking a square away from taxiways, stands and runways';
  if (AIR.includes(kind) && n4.some(k => LAND.includes(k))) return 'Too close to a road or parking lot: leave one square between';
  if (kind === 'stand' && n4.includes('runway')) return 'Stands can\u2019t touch a runway: put a taxiway between';
  if (kind === 'runway') {
    if (n4.includes('stand')) return 'Runways can\u2019t touch a stand: put a taxiway between';
    // no 2x2 squares of runway = no runways side by side (crossings are fine)
    for (const [ox, oz] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const sq = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => [c.gx + ox + a, c.gz + oz + b]);
      if (sq.every(([x, z]) => (x === c.gx && z === c.gz) || kindAt(x, z) === 'runway')) return 'Runways can\u2019t sit side by side: leave at least one square between';
    }
  }
  return null;
}

// Validate placing blocks of `tool` anchored at each cell. Returns {cells:[{gx,gz,ok,why}], ok, why, cost, place:[...], parcels, runway}
export function previewBlocks(S, tool, anchors, opts = {}) {
  const tb = toolBlock(tool);
  const B = BUILD[tool];
  const occ = occMap(S);
  const ignore = opts.ignore || null;   // block id being moved
  const taken = new Set();
  // every square of the whole stroke counts as this kind when checking neighbours
  const batch = new Set(anchors.flatMap(a => blockCells({ k: tb.k, size: tb.size, gx: a.gx, gz: a.gz }).map(c => ckey(c.gx, c.gz))));
  const res = { cells: [], place: [], cost: 0, parcels: new Set(), ok: false, why: '' };
  for (const a of anchors) {
    const blk = { k: tb.k, size: tb.size, gx: a.gx, gz: a.gz };
    const cells = blockCells(blk);
    let why = null;
    for (const c of cells) {
      const k = ckey(c.gx, c.gz);
      const ob = occ.get(k);
      if (ob && ob.id !== ignore && !(ob.k === PAD && tb.k !== PAD)) { why = ob.k === tb.k ? 'Already built here' : `${{ runway: 'Runway', taxiway: 'Taxiway', stand: 'Stand', road: 'Road', lot: 'Parking lot', pad: 'Concrete' }[ob.k] || 'Something'} already here`; break; }   // update 24: other blocks may replace concrete
      if (onHighway(S, c.gx, c.gz)) { why = 'That is Hwy 9: build next to it'; break; }
      if (taken.has(k)) { why = 'Overlaps'; break; }
      const pi = parcelAt(cellCenter(c.gx, c.gz).x, cellCenter(c.gx, c.gz).z);
      if (pi < 0) { why = 'Outside the map'; break; }
      const hit = cellBlockedByObjects(S, c.gx, c.gz, tb.k);
      if (hit) { why = hit.type === 'building' ? (tb.k === 'runway' ? `Too close to the ${BUILD[hit.kind].name}` : curbRect(hit) && cellHitsLocalRect(hit, c.gx, c.gz, curbRect(hit)) ? `That is the ${BUILD[hit.kind].name}'s curb: stop a square short, the driveway is paved for you` : `Blocked by ${BUILD[hit.kind].name}`) : (tb.k === 'runway' ? 'Too close to a terminal apron' : 'Terminal apron'); break; }
      why = adjacencyProblem(occ, (tb.k === 'stand' || tb.k === 'lot') ? taken : batch, tb.k, c, ignore);
      if (why) break;
      if (!S.parcels[pi]) res.parcels.add(pi);
    }
    if (!why) cells.forEach(c => taken.add(ckey(c.gx, c.gz)));
    res.cells.push({ ...blk, ok: !why, why });
    if (!why) {
      const sized = tb.k === 'stand' || tb.k === 'lot', flat = sized || tb.k === 'road' || tb.k === PAD; if (!flat) blk.wd = opts.wd || 2; res.place.push(blk); res.cost += opts.ignore ? 0 : Math.round(B.cost * (flat ? 1 : WIDTH_COST[opts.wd || 2]));
      if (tb.k !== PAD) for (const c of cells) { const ob = occ.get(ckey(c.gx, c.gz)); if (ob && ob.k === PAD && ob.id !== ignore) (res.replace = res.replace || new Set()).add(ob.id); }   // update 24
    }
  }
  res.parcels = [...res.parcels];
  res.replace = res.replace ? [...res.replace] : [];
  if (!res.place.length) { res.why = res.cells.find(c => c.why)?.why || 'Nothing to place'; return res; }
  if (res.parcels.length && !S.testMode) { res.why = 'Needs land you don’t own'; return res; }
  if (!S.testMode && S.wallet < res.cost) { res.why = `Needs $${res.cost.toLocaleString()}`; return res; }
  if (tb.k === 'runway') {
    const extra = res.place.map(p => ({ gx: p.gx, gz: p.gz }));
    let base = (S.blocks || []).filter(b => b.k === 'runway' && b.id !== ignore).map(b => ({ gx: b.gx, gz: b.gz }));
    const runs = runsFrom(base.concat(extra));
    const capFt = S.testMode ? 99999 : runwayCapFt(S.level);
    const long = runs.find(r => r.n * CELL * FT_PER_UNIT > capFt + 1);
    if (long) { res.why = `Max runway ${capFt.toLocaleString()} ft at level ${S.level}`; return res; }
    if (runs.some(r => r.n * CELL > 560)) { res.why = 'Too long for the map'; return res; }
    const validRuns = runs.filter(r => r.n >= MIN_RWY_CELLS);
    if (!S.testMode && S.level < 12 && validRuns.length > 1) { res.why = 'Second runway unlocks at level 12'; return res; }
    // describe the run the first placed block belongs to
    const p0 = extra[0];
    const mine = runs.filter(r => runCells(r).some(c => c.gx === p0.gx && c.gz === p0.gz)).sort((a, b) => b.n - a.n)[0];
    if (mine) res.runway = { n: mine.n, ft: mine.n * CELL * FT_PER_UNIT, axis: mine.axis, valid: mine.n >= MIN_RWY_CELLS };
  }
  res.ok = true;
  return res;
}

export function rowAnchors(start, end, size) {
  const dx = end.gx - start.gx, dz = end.gz - start.gz;
  const out = [];
  if (Math.abs(dx) >= Math.abs(dz)) { const s = Math.sign(dx) || 1; for (let i = 0; i <= Math.abs(dx); i += size) out.push({ gx: start.gx + s * i, gz: start.gz }); }
  else { const s = Math.sign(dz); for (let i = 0; i <= Math.abs(dz); i += size) out.push({ gx: start.gx, gz: start.gz + s * i }); }
  return out;
}

// update 24: every square of the rectangle between two corners (concrete), capped so one tap can't pave the county
export function rectAnchors(a, b, max = 16) {
  const out = [], sx = Math.sign(b.gx - a.gx) || 1, sz = Math.sign(b.gz - a.gz) || 1;
  const nx = Math.min(max, Math.abs(b.gx - a.gx) + 1), nz = Math.min(max, Math.abs(b.gz - a.gz) + 1);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) out.push({ gx: a.gx + sx * i, gz: a.gz + sz * j });
  return out;
}

export function addBlock(S, blk, by, extra = {}) {
  const b = { id: nid(S, 'b'), k: blk.k, gx: blk.gx, gz: blk.gz, by: by || null, ...extra };
  if (blk.wd && blk.k !== 'stand' && blk.k !== 'lot' && blk.k !== 'road' && blk.k !== PAD) b.wd = blk.wd;
  if (blk.k === 'stand' || blk.k === 'lot') b.size = blk.size;
  S.blocks.push(b);
  return b;
}

// ------------------------------------------------------------------ snapping buildings to the grid
export function snapBuilding(kind, x, z, yaw, laneZ) {
  yaw = Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2);
  x = Math.round(x / 5) * 5; z = Math.round(z / 5) * 5;
  if (laneZ != null) {
    // put the apron lane exactly on a row/column of cell centres so taxiway blocks next to it connect
    const fz = Math.round(Math.cos(yaw)), fx = Math.round(Math.sin(yaw));
    if (fz !== 0) { const lz = z + fz * laneZ; const t = Math.round((lz - 5) / CELL) * CELL + 5; z = t - fz * laneZ; }
    else { const lx = x + fx * laneZ; const t = Math.round(lx / CELL) * CELL; x = t - fx * laneZ; }
  }
  return { x, z, yaw };
}

// ------------------------------------------------------------------ migrate old (prototype 1) path pavement
export function migrateToBlocks(S) {
  if (S.blocks) return false;
  S.blocks = [];
  const occ = new Map();
  const put = (k, gx, gz, extra = {}) => {
    const key = ckey(gx, gz);
    if (occ.has(key) || cellBlockedByObjects(S, gx, gz)) return null;
    const b = addBlock(S, { k, gx, gz }, null, extra); occ.set(key, b); return b;
  };
  const olds = S.objects.filter(o => !o.parent && (o.type === 'runway' || o.type === 'taxiway' || o.type === 'stand'));
  S.objects = S.objects.filter(o => !olds.includes(o));
  for (const o of olds.filter(o => o.type === 'runway')) {
    const ax = Math.abs(o.b.x - o.a.x) >= Math.abs(o.b.z - o.a.z);
    const ca = cellAt(o.a.x, o.a.z), cb = cellAt(o.b.x, o.b.z), mid = cellAt((o.a.x + o.b.x) / 2, (o.a.z + o.b.z) / 2);
    const s = ax ? Math.min(ca.gx, cb.gx) : Math.min(ca.gz, cb.gz), e = ax ? Math.max(ca.gx, cb.gx) : Math.max(ca.gz, cb.gz);
    for (let i = s; i <= e; i++) {
      const gx = ax ? i : mid.gx, gz = ax ? mid.gz : i;
      const b = put('runway', gx, gz, { starter: !!o.starter });
      const aEnd = ax ? (o.a.x < o.b.x ? i === s : i === e) : (o.a.z < o.b.z ? i === s : i === e);
      if (b && o.ils && ((aEnd && o.ils.a) || (!aEnd && (i === s || i === e) && o.ils.b))) b.ils = true;
      if (b && o.apl && ((aEnd && o.apl.a) || (!aEnd && (i === s || i === e) && o.apl.b))) b.apl = true;
      if (b && o.gravel) b.gravel = true;
    }
  }
  for (const o of olds.filter(o => o.type === 'taxiway')) {
    let c = cellAt(o.a.x, o.a.z); const t = cellAt(o.b.x, o.b.z);
    put('taxiway', c.gx, c.gz, { starter: !!o.starter });
    let guard = 0;
    while ((c.gx !== t.gx || c.gz !== t.gz) && guard++ < 200) {
      if (Math.abs(t.gx - c.gx) >= Math.abs(t.gz - c.gz)) c = { gx: c.gx + Math.sign(t.gx - c.gx), gz: c.gz };
      else c = { gx: c.gx, gz: c.gz + Math.sign(t.gz - c.gz) };
      put('taxiway', c.gx, c.gz, { starter: !!o.starter });
    }
  }
  for (const o of olds.filter(o => o.type === 'stand')) {
    const n = Math.min(3, Math.max(1, o.size || 1));
    const c0 = cellAt(o.a.x, o.a.z), dx = o.b.x - o.a.x, dz = o.b.z - o.a.z, m = Math.floor((n - 1) / 2);
    const a = Math.abs(dz) >= Math.abs(dx)
      ? { gx: c0.gx - m, gz: dz > 0 ? c0.gz + 1 : c0.gz - n }
      : { gx: dx > 0 ? c0.gx + 1 : c0.gx - n, gz: c0.gz - m };
    const cells = blockCells({ k: 'stand', size: n, gx: a.gx, gz: a.gz });
    if (cells.some(cc => occ.has(ckey(cc.gx, cc.gz)) || cellBlockedByObjects(S, cc.gx, cc.gz))) continue;
    const b = addBlock(S, { k: 'stand', size: n, gx: a.gx, gz: a.gz }, null, { starter: !!o.starter });
    cells.forEach(cc => occ.set(ckey(cc.gx, cc.gz), b));
  }
  S.flights = []; S.standOcc = {}; S.rwyLock = {};
  if (S.undo) S.undo = { A: [], B: [] };
  rebuildPavement(S);
  return true;
}

// Parallel runway designators: same number -> L/R (or L/C/R), ordered left to right as seen from the approach end.
export function assignDesignators(rws) {
  const ends = [];
  for (const r of rws) {
    if (r.type !== 'runway') continue;
    const L = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z), dx = (r.b.x - r.a.x) / L, dz = (r.b.z - r.a.z) / L;
    r.des = {};
    for (const [key, thr, ex, ez] of [['a', r.a, dx, dz], ['b', r.b, -dx, -dz]]) {
      const num = rwyNum(compassOf(ex, ez));
      r.des[key] = num;
      // pilot's right-hand vector when facing (ex, ez) is (-ez, ex)
      ends.push({ r, key, num, off: thr.x * -ez + thr.z * ex });
    }
  }
  const groups = {};
  for (const e of ends) (groups[e.num] = groups[e.num] || []).push(e);
  for (const num in groups) {
    // collinear pieces share a position; letters go by distinct lateral positions
    const offs = [...new Set(groups[num].map(e => Math.round(e.off)))].sort((p, q) => p - q);
    if (offs.length < 2) continue;
    const letters = offs.length === 2 ? ['L', 'R'] : offs.length === 3 ? ['L', 'C', 'R'] : offs.map((_, i) => i === 0 ? 'L' : i === offs.length - 1 ? 'R' : 'C');
    for (const e of groups[num]) e.r.des[e.key] = num + letters[offs.indexOf(Math.round(e.off))];
  }
}
