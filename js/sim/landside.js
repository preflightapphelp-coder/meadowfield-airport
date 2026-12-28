// update 17: the people side of the airport.
// Hwy 9 runs along one grid row (S.ls.hwy). Player-built road blocks link it to terminals; parking-lot blocks (2x2, 12 spaces)
// hold travelers' cars. Every airline departure sends a few parties of travelers by road: they park (paid parking), get dropped
// off when the lots are full, or mostly stay home when no road reaches the terminal. The share that made it scales the
// passenger fee and how many people walk out to board. Cars and walkers are drawn from S.ls.cars + S.simTime, so the co-op
// guest (who gets the host's snapshots and runs the same clock) sees the same cars without any extra messages.
import { LANDSIDE as L, BUILD, TERMINAL_KINDS, MAP, U25, U26, U33 } from './data.js';
import { CELL, cellCenter, ckey, occMap, blockCells, hwyRow, addBlock, rebuildPavement, cellBlockedByObjects } from './blocks.js';
import { inOBB, toWorld, rnd } from './util.js';
import { parcelAt } from './world.js';

const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const hwyZ = (S) => { const h = hwyRow(S); return h === null ? null : h * CELL + CELL / 2; };
export const hwyEastX = (z) => 372 + 10 * Math.sin(z / 120);   // where Hwy 9 meets the big north-south highway (scene ROAD)
export const HWY_WEST_X = MAP.x0 - 260;
const tierOf = (o) => (BUILD[o.kind] && BUILD[o.kind].tier) || 0;
const obb = (o, pad = 0) => ({ x: o.x, z: o.z, yaw: o.yaw, hw: o.w / 2 + pad, hd: o.d / 2 + pad });
// the landside entrance: the curb of an airline terminal, the back door of the Pilot Shack (models put landside at local -z)
export function landDoor(o) { return toWorld(o, 0, -o.d / 2 - (tierOf(o) >= 2 ? 9.5 : 1.6)); }
// update 24: Hwy 9 runs just outside the far (north) edge of the whole expandable map, so buying land never puts it through
// the airport. A free access road comes down from it to the edge of the starting land.
export const HWY_EDGE_GZ = Math.floor(MAP.z1 / CELL);   // z 490-500: the first row past the parcel grid
// update 24: buildings that get a paved driveway from a nearby road. side: -1 = local -z (landside), +1 = local +z.
// stop: where the asphalt ends (the curb / slab edge, from the centre), half: half-width of the front a driveway may meet,
// lane: centre line of a drop-off lane (airline terminals), fil: fillet radius where the driveway T's into the front.
export function frontSpec(o) {
  const B = BUILD[o.kind]; if (!B) return null;
  if (tierOf(o) >= 2) return { side: -1, stop: o.d / 2 + 9.7, half: B.w / 2 + 3, lane: o.d / 2 + 12.0, laneW: 4.6, fil: 3.5, term: true };
  switch (o.kind) {
    case 'shack': return { side: -1, stop: 5.25, half: 7.5, fil: 2.5 };
    case 'firestation': return { side: 1, stop: 6, half: 8, fil: 2.5 };
    case 'fuelpump': return { side: -1, stop: 2.5, half: 3.5, fil: 0 };
    case 'fuelfarm': return { side: -1, stop: o.d / 2, half: 8, fil: 2.5 };
    case 'tower': return { side: 1, stop: 3.75, half: 3.75, fil: 0 };
    // update 25: the new buildings all face the field (+z) and take their road on the landside (-z)
    case 'flightschool': return { side: -1, stop: o.d / 2, half: o.w / 2, fil: 2.5 };
    case 'diner': return { side: -1, stop: o.d / 2, half: o.w / 2, fil: 2.5 };
    case 'mxhangar': return { side: -1, stop: o.d / 2, half: 7, fil: 2.5 };
    case 'fbo': return { side: -1, stop: o.d / 2, half: o.w / 2 - 1, fil: 3 };
    // update 26: batch 2 also faces the field (+z) and takes its road on the landside (-z)
    case 'deicepad': return { side: -1, stop: o.d / 2, half: 6, fil: 2.5 };
    case 'rental': return { side: -1, stop: o.d / 2, half: o.w / 2 - 2, fil: 2.5 };
    case 'cargo': return { side: -1, stop: o.d / 2, half: 8, fil: 2.5 };
    case 'garage': return { side: -1, stop: o.d / 2, half: 5, fil: 2.5 };
    case 'weatherstation': return { side: -1, stop: o.d / 2, half: o.w / 2 - 1, fil: 2 };
    case 'obsdeck': return { side: -1, stop: o.d / 2, half: o.w / 2 - 1, fil: 2.5 };
    case 'skydive': return { side: -1, stop: o.d / 2, half: o.w / 2 - 1, fil: 2.5 };
    case 'helipad': return { side: -1, stop: o.d / 2, half: o.w / 2 - 1, fil: 2 };
    case 'celllot': return { side: -1, stop: o.d / 2, half: o.w / 2 - 2, fil: 3 };
    case 'security': return { side: -1, stop: o.d / 2, half: o.w / 2 - 1, fil: 2.5 };
    case 'museum': return { side: -1, stop: o.d / 2, half: o.w / 2 - 2, fil: 3 };
    case 'catering': return { side: -1, stop: o.d / 2, half: o.w / 2 - 1, fil: 2.5 };
    case 'longpark': return { side: -1, stop: o.d / 2, half: o.w / 2 - 2, fil: 3 };
    case 'solarfarm': return { side: -1, stop: o.d / 2, half: o.w / 2 - 2, fil: 2 };
    case 'mover': return { side: -1, stop: o.d / 2, half: o.w / 2 - 2, fil: 3 };
    case 'crewbase': return { side: -1, stop: o.d / 2, half: o.w / 2 - 2, fil: 3 };
    case 'subway': return { side: -1, stop: o.d / 2, half: o.w / 2 - 3, fil: 3 };
  }
  return null;
}
export const SVC_KINDS = ['firestation', 'fuelpump', 'fuelfarm', 'tower', 'flightschool', 'diner', 'mxhangar', 'fbo', 'deicepad', 'rental', 'cargo', 'garage', 'subway', 'weatherstation', 'obsdeck', 'skydive', 'helipad', 'celllot', 'security', 'museum', 'catering', 'longpark', 'solarfarm', 'mover', 'crewbase'];   // update 26: + batch 2
// update 26: the garage's entrance (cars drive in through the landside opening and park out of sight on the decks)
export const garageGate = (o, k = 0) => toWorld(o, 0, -o.d / 2 + k);
// update 25: the diner's own nose-in spaces on its landside forecourt (local -z), facing the building; aisle along the slab edge
export function dinerSpaces(o) {
  const out = [];
  for (let i = 0; i < U25.diner.spaces; i++) { const lx = -7.5 + i * 3; out.push({ ...toWorld(o, lx, -o.d / 2 + 3.9), yaw: o.yaw, lx }); }
  return out;
}
// the point a road should aim for (the middle of the curb / slab edge)
export function roadDoor(o) { const F = frontSpec(o); if (!F) return null; return toWorld(o, 0, F.side * (F.stop + (F.term ? 0 : 1.6))); }
export function lotSpaces(b) {
  // 2 rows of 6 nose-in spaces on a 20x20 lot, aisle along the middle
  const x0 = b.gx * CELL - CELL / 2, z0 = b.gz * CELL, out = [];
  for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) out.push({ x: x0 + 2.2 + i * 3.1, z: z0 + (r ? 16.2 : 3.8), yaw: r ? 0 : Math.PI });
  return out;
}

let _net = null, _key = '';
export function roadNet(S) {
  const h = hwyRow(S);
  const key = (S.ver && S.ver.layout) + ':' + h + ':' + (S.blocks || []).length + ':' + S.objects.length;
  if (_net && _net.S === S && _key === key) return _net;
  const roads = new Map(), prev = new Map(), q = [];
  for (const b of S.blocks || []) if (b.k === 'road') roads.set(ckey(b.gx, b.gz), b);
  if (h !== null) for (const [k, b] of roads) if (b.gz === h - 1 || b.gz === h + 1) { prev.set(k, null); q.push(b); }
  for (let qi = 0; qi < q.length; qi++) {
    const b = q[qi];
    for (const [dx, dz] of N4) { const k = ckey(b.gx + dx, b.gz + dz), nb = roads.get(k); if (nb && !prev.has(k)) { prev.set(k, ckey(b.gx, b.gz)); q.push(nb); } }
  }
  const conn = new Set(prev.keys());
  const toLoc = (o, p) => { const dx = p.x - o.x, dz = p.z - o.z, co = Math.cos(o.yaw), si = Math.sin(o.yaw); return { x: dx * co - dz * si, z: dx * si + dz * co }; };
  const terms = [];
  for (const o of S.objects) {
    if (o.type !== 'building' || !TERMINAL_KINDS.includes(o.kind)) continue;
    const door = landDoor(o), ob = obb(o, 7.5), F = frontSpec(o);
    let best = null, bd = 1e9, drawBest = null, dbd = 1e9;
    for (const [k, b] of roads) {
      const c = cellCenter(b.gx, b.gz);
      const l = toLoc(o, c), u = l.x, v = F ? F.side * l.z : -l.z;
      const inFront = F && Math.abs(u) <= F.half + 10 && v >= F.stop - 4 && v <= F.stop + 24;
      const d = Math.hypot(c.x - door.x, c.z - door.z);
      if (!inFront && d > 17 && !inOBB(c, ob)) continue;
      // prefer straight-in cells centered on the drop-off lane over side stubs
      const score = (F ? Math.abs(v - (F.term ? F.lane + 6 : F.stop + 5)) * 1.4 + Math.max(0, Math.abs(u) - (F.half - 4)) * 2.2 + Math.abs(u) * 0.15 : d);
      if (score < dbd) { dbd = score; drawBest = k; }
      if (conn.has(k) && score < bd) { bd = score; best = k; }
    }
    terms.push({ id: o.id, o, tier: tierOf(o), door, cell: best, drawCell: best || drawBest, conn: !!best });
  }
  // update 24: fire station, fuel pump, fuel farm and tower get a driveway from the nearest road (connected roads first)
  const svc = [];
  for (const o of S.objects) {
    if (o.type !== 'building' || !SVC_KINDS.includes(o.kind)) continue;
    const door = roadDoor(o), ob = obb(o, 7.5);
    let best = null, bd = 1e9;
    for (const [k, b] of roads) { const c = cellCenter(b.gx, b.gz), d = Math.hypot(c.x - door.x, c.z - door.z) - (conn.has(k) ? 3 : 0); if ((d <= 17 || inOBB(c, ob)) && d < bd) { bd = d; best = k; } }
    if (best) svc.push({ id: o.id, o, door, cell: best, conn: conn.has(best) });
  }
  const lots = [];
  const lotCellOwner = new Map();
  for (const b of S.blocks || []) {
    if (b.k !== 'lot') continue;
    const cells = blockCells(b), own = new Set(cells.map(c => ckey(c.gx, c.gz)));
    let access = null;
    for (const c of cells) for (const [dx, dz] of N4) { const k = ckey(c.gx + dx, c.gz + dz); if (!own.has(k) && conn.has(k)) { access = access || k; } }
    const ctr = { x: b.gx * CELL - CELL / 2 + CELL, z: b.gz * CELL + CELL };
    let term = null, td = 1e9;
    for (const t of terms) { const d = Math.hypot(t.door.x - ctr.x, t.door.z - ctr.z); if (d < td) { td = d; term = t; } }
    const entry = { id: b.id, b, cells, ctr, access, conn: !!access, spaces: lotSpaces(b), term };
    lots.push(entry);
    for (const c of cells) lotCellOwner.set(ckey(c.gx, c.gz), entry);
  }
  // propagate road access across directly touching parking lots
  let changed = true;
  while (changed) {
    changed = false;
    for (const l of lots) {
      if (l.conn) continue;
      for (const c of l.cells) for (const [dx, dz] of N4) {
        const nb = lotCellOwner.get(ckey(c.gx + dx, c.gz + dz));
        if (nb && nb !== l && nb.conn) { l.conn = true; l.access = nb.access; changed = true; break; }
      }
    }
  }
  // update 26: parking garages count as parking once their driveway reaches a road linked to Hwy 9
  const garages = [];
  for (const t of svc) {
    if (t.o.kind !== 'garage') continue;
    let term = null, td = 1e9;
    for (const q of terms) { const d = Math.hypot(q.door.x - t.o.x, q.door.z - t.o.z); if (d < td) { td = d; term = q; } }
    garages.push({ id: t.id, o: t.o, cell: t.cell, conn: t.conn, term });
  }
  _net = { S, h, roads, prev, conn, terms, lots, svc, garages };
  _key = key;
  return _net;
}
// road cells from Hwy 9 to `k` (first = the cell touching the highway)
export function roadPath(net, k) {
  const out = []; let cur = k, guard = 0;
  while (cur !== null && cur !== undefined && guard++ < 4000) { out.push(cur); cur = net.prev.get(cur); }
  return out.reverse().map(s => { const [gx, gz] = s.split(',').map(Number); return cellCenter(gx, gz); });
}

export function lsInit(S, gz = L.hwyGz) {
  return { v: 1, hwy: gz, cars: [], nid: 1, share: 1, got: 0, lost: 0, legacy: false };
}
export function airlineAccess(S) {
  const net = roadNet(S), at = net.terms.filter(t => t.tier >= 2);
  const lots = net.lots.filter(l => l.conn);
  const used = new Map(); for (const c of (S.ls && S.ls.cars) || []) used.set(c.l, (used.get(c.l) || 0) + 1);
  const gs = (net.garages || []).filter(g => g.conn), GS = U26.garage.spaces;
  const gUsed = new Map(); for (const c of (S.ls && S.ls.cars) || []) if (c.g) gUsed.set(c.g, (gUsed.get(c.g) || 0) + 1);
  const extraCap = (net.svc || []).reduce((a, s) => a + (s.conn ? (s.o.kind === 'celllot' ? U33.celllot.spaces : s.o.kind === 'longpark' ? U33.longpark.spaces : 0) : 0), 0);
  const total = lots.length * L.spaces + gs.length * GS + extraCap, taken = lots.reduce((a, l) => a + Math.min(L.spaces, used.get(l.id) || 0), 0) + gs.reduce((a, g) => a + Math.min(GS, gUsed.get(g.id) || 0), 0);   // update 33: + cell lot & long-term parking
  return { terminals: at.length, connected: at.filter(t => t.conn).length, shack: net.terms.some(t => t.tier < 2 && t.conn), lots: lots.length, lotsAll: net.lots.length, garages: gs.length, garagesAll: (net.garages || []).length, total, taken, free: total - taken };
}
function freeSpace(S, net, termId) {
  const used = new Map(); for (const c of S.ls.cars) { const m = used.get(c.l) || new Set(); m.add(c.s); used.set(c.l, m); }
  const lots = net.lots.filter(l => l.conn).sort((a, b) => (a.term && a.term.id === termId ? 0 : 1) - (b.term && b.term.id === termId ? 0 : 1) || 0);
  for (const l of lots) { const u = used.get(l.id) || new Set(); for (let s = 0; s < L.spaces; s++) if (!u.has(s)) return { lot: l, slot: s }; }
  // update 26: then the parking garages (more spaces, a little dearer)
  const gu = new Map(); for (const c of S.ls.cars) if (c.g) { const m = gu.get(c.g) || new Set(); m.add(c.s); gu.set(c.g, m); }
  for (const g of (net.garages || []).filter(g => g.conn)) { const u = gu.get(g.id) || new Set(); for (let s = 0; s < U26.garage.spaces; s++) if (!u.has(s)) return { garage: g, slot: s }; }
  return null;
}
// update 26: what helps travelers get here without a parking space: the subway (any station) and a road-linked rental center
export function assists(S, net = roadNet(S)) {
  const sub = S.objects.some(o => o.type === 'building' && o.kind === 'subway');
  const rent = (net.svc || []).some(t => t.o.kind === 'rental' && t.conn);
  return { sub, rent };
}
// one party of travelers for flight f: returns true if they made it to the airport
function party(S, f, h) {
  const net = roadNet(S), at = net.terms.filter(t => t.tier >= 2 && t.conn);
  const A = assists(S, net);
  // update 26: some parties ride the people mover in from Bellwater: no road or parking needed, a small transit fee
  if (A.sub && rnd(S) < U26.subway.share) { S.ls.rode = (S.ls.rode || 0) + 1; if (h && h.earn) h.earn(S, U26.subway.fee, 'transit'); return true; }
  if (!at.length) {
    if (S.ls.legacy) return true;   // an old save whose terminal could not be linked automatically keeps its old flow until a road exists
    return rnd(S) < L.noRoad;
  }
  // update 26: travelers returning a rental car drop it at the rental center and need no space of their own
  if (A.rent && rnd(S) < U26.rental.returnShare) { S.ls.returned = (S.ls.returned || 0) + 1; return true; }
  const sp = freeSpace(S, net, at[0].id);
  if (sp && S.ls.cars.length < L.maxCars) {
    const t0 = S.simTime + L.driveS * 1000, stay = L.stay[0] + rnd(S) * (L.stay[1] - L.stay[0]);
    const car = { i: S.ls.nid++, s: sp.slot, t0: Math.round(t0), t1: Math.round(t0 + stay * 1000), c: Math.floor(rnd(S) * 6), w: rnd(S) < 0.5 ? 1 : 0, f: f ? f.id : null };
    if (sp.garage) car.g = sp.garage.id; else car.l = sp.lot.id;   // update 26: a garage car
    S.ls.cars.push(car);
    if (h && h.earn) h.earn(S, sp.garage ? U26.garage.fee : L.fee, sp.garage ? 'garage' : 'carpark');
    S.ls.parkedToday = (S.ls.parkedToday || 0) + 1;
    return true;
  }
  if (rnd(S) < L.dropOff) return true;
  S.ls.turnedAway = (S.ls.turnedAway || 0) + 1;
  return false;
}
function settle(S, f, h, n) {
  for (let i = 0; i < n && (f.lsN || 0) < L.carsPerFlight; i++) { f.lsN = (f.lsN || 0) + 1; if (party(S, f, h)) f.lsGot = (f.lsGot || 0) + 1; }
}
// called every frame by the host sim
export function landTick(S, dt, h) {
  if (!S.ls) return;
  const now = S.simTime;
  if (S.ls.cars.length) S.ls.cars = S.ls.cars.filter(c => c.t1 + L.driveS * 1000 > now);
  for (const f of S.flights) {
    if (!f.airline || f.arcFirst || f.lsDone) continue;
    if (!['inbound', 'approach', 'rollout', 'taxiIn'].includes(f.phase)) continue;
    f.lsAcc = (f.lsAcc || 0) + dt * L.carsPerFlight / 80;
    const n = Math.floor(f.lsAcc); if (n > 0) { f.lsAcc -= n; settle(S, f, h, n); }
  }
}
// when an airline flight parks: the rest of its travelers decide now; returns the share (0..1) that made it
export function boardShare(S, f, h) {
  if (!S.ls || !f.airline || f.arcFirst) return 1;
  settle(S, f, h, L.carsPerFlight);
  f.lsDone = true;
  const share = (f.lsGot || 0) / L.carsPerFlight;
  S.ls.got += f.lsGot || 0; S.ls.lost += L.carsPerFlight - (f.lsGot || 0);
  S.ls.share = Math.round((S.ls.share * 0.7 + share * 0.3) * 100) / 100;
  // one-time, gentle hints in the feed
  if (h && h.feed && share < 1) {
    const acc = airlineAccess(S), who = f.call || 'The flight';
    if (!acc.connected && !S.ls.legacy && !S.ls.tipRoad) { S.ls.tipRoad = true; h.feed(S, 'story', `🚗 Only ${f.lsGot || 0} of ${L.carsPerFlight} carloads of travelers made it for ${who}: no road links Hwy 9 to your terminal yet. Build a 🛣️ Road to it.`, true); }
    else if (acc.connected && !acc.total && !S.ls.tipLot) { S.ls.tipLot = true; h.feed(S, 'story', `🅿️ Travelers drove in for ${who}, but with nowhere to park most went home. A 🚗 Parking lot next to the road fixes that.`, true); }
    else if (acc.total && acc.free === 0 && !S.ls.tipFull) { S.ls.tipFull = true; h.feed(S, 'story', `🅿️ The car park is full: some travelers for ${who} turned around. Another 🚗 Parking lot lets more of them fly.`, true); }
  }
  return share;
}

// ---- old saves: pick a clear highway row and link existing airline terminals with a short free road (+ a free lot)
function cellFree(S, occ, gx, gz, hz) {
  const c = cellCenter(gx, gz);
  if (c.x < MAP.x0 + 5 || c.x > MAP.x1 - 5 || c.z < MAP.z0 + 1 || c.z > MAP.z1 - 1) return false;
  if (occ.has(ckey(gx, gz))) return false;
  for (const [dx, dz] of N4) { const o = occ.get(ckey(gx + dx, gz + dz)); if (o && o.k !== 'road' && o.k !== 'lot') return false; }
  for (const o of S.objects) {
    if (o.type === 'building' && inOBB(c, obb(o, 5))) return false;
    if (o.type === 'runway' && segDist(c, o.a, o.b) < o.w / 2 + 12) return false;
    if ((o.type === 'taxiway' || o.type === 'stand') && segDist(c, o.a, o.b) < (o.type === 'stand' ? 14 : 9)) return false;
  }
  return true;
}
function segDist(p, a, b) { const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; let t = L2 ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t); }
export function pickHighwayRow(S) {
  const occ = occMap(S);
  for (let gz = L.hwyGz; gz < Math.floor(MAP.z1 / CELL) - 2; gz++) {
    const z = gz * CELL + CELL / 2;
    let clear = true;
    for (const b of S.blocks || []) for (const c of blockCells(b)) if (Math.abs(c.gz - gz) <= 0) clear = false;
    if (clear) for (const o of S.objects) if (o.type === 'building' && Math.abs(o.z - z) < Math.max(o.w, o.d) / 2 + 8) { clear = false; break; }
    if (clear) for (const o of S.objects) if ((o.type === 'runway' || o.type === 'taxiway') && (Math.min(o.a.z, o.b.z) < z + 14 && Math.max(o.a.z, o.b.z) > z - 14)) { clear = false; break; }
    if (clear) return gz;
  }
  return L.hwyGz;
}
export function autoConnect(S, term, budget = 60, opts = {}) {
  // update 33: connect terminal curb cleanly to the nearest existing connected road (or Hwy 9 if none), straight-in
  const h = hwyRow(S); if (h === null) return false;
  const net = roadNet(S);
  const existing = net.terms.find(t => t.id === term.id);
  if (existing && existing.conn) return true;
  const occ = occMap(S), door = landDoor(term), F = frontSpec(term);
  const toLoc = (p) => { const dx = p.x - term.x, dz = p.z - term.z, co = Math.cos(term.yaw), si = Math.sin(term.yaw); return { x: dx * co - dz * si, z: dx * si + dz * co }; };
  const g0 = Math.round(door.x / CELL), z0 = Math.floor(door.z / CELL);
  const starts = [];
  for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
    const gx = g0 + dx, gz = z0 + dz, c = cellCenter(gx, gz);
    if (gz === h || !cellFree(S, occ, gx, gz)) continue;
    const l = toLoc(c), u = l.x, v = F ? F.side * l.z : -l.z;
    const ok = F ? (Math.abs(u) <= F.half + 4 && v >= F.stop - 2 && v <= F.stop + 22) : (Math.hypot(c.x - door.x, c.z - door.z) <= 19);
    if (ok) starts.push({ gx, gz, d: Math.abs(u) * 0.6 + Math.abs(v - (F ? F.lane + 6 : 16)) });
  }
  if (!starts.length) {
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
      const gx = g0 + dx, gz = z0 + dz, c = cellCenter(gx, gz);
      if (gz !== h && cellFree(S, occ, gx, gz) && Math.hypot(c.x - door.x, c.z - door.z) <= 19) starts.push({ gx, gz, d: Math.hypot(c.x - door.x, c.z - door.z) });
    }
  }
  starts.sort((a, b) => a.d - b.d);
  const prev = new Map(), q = [];
  for (const s of starts) { const k = ckey(s.gx, s.gz); if (!prev.has(k)) { prev.set(k, null); q.push({ gx: s.gx, gz: s.gz, n: 0 }); } }
  let end = null;
  for (let qi = 0; qi < q.length && !end; qi++) {
    const c = q[qi];
    if (c.gz === h - 1 || c.gz === h + 1) { end = c; break; }
    for (const [dx, dz] of N4) {
      if (net.conn.has(ckey(c.gx + dx, c.gz + dz))) { end = c; break; }
    }
    if (end) break;
    if (c.n >= budget) continue;
    for (const [dx, dz] of N4) {
      const gx = c.gx + dx, gz = c.gz + dz, k = ckey(gx, gz);
      if (prev.has(k) || gz === h || !cellFree(S, occ, gx, gz)) continue;
      prev.set(k, ckey(c.gx, c.gz)); q.push({ gx, gz, n: c.n + 1 });
    }
  }
  if (!end) return false;
  const cells = []; let k = ckey(end.gx, end.gz);
  while (k) { cells.push(k); k = prev.get(k); }
  for (const s of cells) { const [gx, gz] = s.split(',').map(Number); addBlock(S, { k: 'road', gx, gz }, null, { starter: true, auto: true }); occ.set(s, { k: 'road' }); }
  if (!opts.noLot && !(S.blocks || []).some(b => b.k === 'lot')) {
    const near = cells.slice().reverse().slice(0, 6);
    for (const s of near) {
      const [gx, gz] = s.split(',').map(Number);
      for (const [ox, oz] of [[1, 0], [-2, 0], [0, 1], [0, -2], [1, -1], [-2, -1], [-1, 1], [-1, -2]]) {
        const ax = gx + ox, az = gz + oz, cs = [[ax, az], [ax + 1, az], [ax, az + 1], [ax + 1, az + 1]];
        if (cs.some(([x, z]) => z === h) || !cs.every(([x, z]) => cellFree(S, occ, x, z))) continue;
        addBlock(S, { k: 'lot', gx: ax, gz: az, size: 2 }, null, { starter: true, auto: true });
        return true;
      }
    }
  }
  return true;
}

// update 33: clean up auto-generated dead-end road stubs, link unconnected terminals, and link nearby unconnected parking lots.
// Never deletes player-placed roads (!b.auto && !b.frontage && !b.spur).
export function repairLandsideRoads(S) {
  if (!S || !S.ls) return false;
  const h = hwyRow(S); if (h === null) return false;
  S.blocks = S.blocks || [];
  let changed = false;

  // 1) Prune auto-generated dead-end road stubs (degree <= 1, not touching Hwy 9, lot, or serving any building)
  for (let pass = 0; pass < 12; pass++) {
    const net = roadNet(S);
    const keep = new Set();
    for (const t of net.terms) { if (t.cell) keep.add(t.cell); if (t.drawCell) keep.add(t.drawCell); }
    for (const s of net.svc || []) if (s.cell) keep.add(s.cell);
    const lotCells = new Set();
    for (const b of S.blocks) if (b.k === 'lot') for (const c of blockCells(b)) lotCells.add(ckey(c.gx, c.gz));
    const roadSet = new Set(S.blocks.filter(b => b.k === 'road').map(b => ckey(b.gx, b.gz)));
    const drop = new Set();
    for (const b of S.blocks) {
      if (b.k !== 'road') continue;
      if (!b.auto && !b.frontage && !b.spur) continue;   // never delete player-placed roads
      const k = ckey(b.gx, b.gz);
      if (keep.has(k) || b.gz === h - 1 || b.gz === h + 1) continue;
      let deg = 0, nearLot = false;
      for (const [dx, dz] of N4) {
        const nk = ckey(b.gx + dx, b.gz + dz);
        if (roadSet.has(nk)) deg++;
        if (lotCells.has(nk)) nearLot = true;
      }
      if (deg <= 1 && !nearLot) drop.add(b.id);
    }
    if (!drop.size) break;
    S.blocks = S.blocks.filter(b => !drop.has(b.id));
    changed = true;
  }

  // 2) Connect any unconnected airline terminals cleanly to the nearest connected road
  const terms = (S.objects || []).filter(o => o.type === 'building' && tierOf(o) >= 2);
  for (const t of terms) {
    const net = roadNet(S);
    const info = net.terms.find(x => x.id === t.id);
    if (!info || !info.conn) {
      if (autoConnect(S, t, 60, { noLot: true })) changed = true;
    }
  }

  // 3) Connect any unconnected parking lots within 6 cells of a connected road
  const net3 = roadNet(S);
  const occ = occMap(S);
  for (const lot of net3.lots) {
    if (lot.conn) continue;
    const prev = new Map(), q = [];
    for (const c of lot.cells) for (const [dx, dz] of N4) {
      const gx = c.gx + dx, gz = c.gz + dz, k = ckey(gx, gz);
      if (gz === h || prev.has(k) || !cellFree(S, occ, gx, gz)) continue;
      prev.set(k, null); q.push({ gx, gz, n: 0 });
    }
    let end = null;
    for (let qi = 0; qi < q.length && !end; qi++) {
      const c = q[qi];
      for (const [dx, dz] of N4) if (net3.conn.has(ckey(c.gx + dx, c.gz + dz))) { end = c; break; }
      if (end || c.n >= 5) continue;
      for (const [dx, dz] of N4) {
        const gx = c.gx + dx, gz = c.gz + dz, k = ckey(gx, gz);
        if (gz === h || prev.has(k) || !cellFree(S, occ, gx, gz)) continue;
        prev.set(k, ckey(c.gx, c.gz)); q.push({ gx, gz, n: c.n + 1 });
      }
    }
    if (end) {
      let k = ckey(end.gx, end.gz);
      while (k) {
        const [gx, gz] = k.split(',').map(Number);
        addBlock(S, { k: 'road', gx, gz }, null, { starter: true, auto: true });
        occ.set(k, { k: 'road' });
        k = prev.get(k);
      }
      changed = true;
    }
  }

  if (changed) {
    if (S.ver) S.ver.layout = (S.ver.layout || 0) + 1;
    rebuildPavement(S);
  }
  return changed;
}
export function migrateLandside(S) {
  if (S.ls) return false;
  const gz = pickHighwayRow(S);
  S.ls = lsInit(S, gz);
  S.blocks = S.blocks || [];
  const terms = S.objects.filter(o => o.type === 'building' && tierOf(o) >= 2);
  let linked = 0;
  for (const t of terms) if (autoConnect(S, t)) linked++;
  if (terms.length && linked < terms.length) S.ls.legacy = true;
  if (linked) { rebuildPavement(S); }
  S.ls.migrated = { terms: terms.length, linked };
  return true;
}
// ---- update 24: move Hwy 9 to the edge of the map; lay the free access road; keep every connected road connected
// `fromRow` is the row the highway used to run along (row 7 on every new field). Road squares that touched it are joined
// along that row to a straight access road that runs up to the new highway. A new field gets the access road only.
function spurFree(S, occ, gx, gz) {
  const c = cellCenter(gx, gz);
  if (c.x < MAP.x0 + 5 || c.x > MAP.x1 - 5 || parcelAt(c.x, c.z) < 0) return false;
  const o = occ.get(ckey(gx, gz)); if (o && o.k !== 'pad') return false;
  for (const [dx, dz] of N4) { const n = occ.get(ckey(gx + dx, gz + dz)); if (n && n.k !== 'road' && n.k !== 'lot' && n.k !== 'pad') return false; }
  if (cellBlockedByObjects(S, gx, gz, 'road')) return false;
  for (const o of S.objects) {
    if (o.type === 'building' && inOBB(c, obb(o, 5))) return false;
    if (o.type === 'runway' && segDist(c, o.a, o.b) < o.w / 2 + 12) return false;
    if ((o.type === 'taxiway' || o.type === 'stand') && segDist(c, o.a, o.b) < (o.type === 'stand' ? 14 : 9)) return false;
  }
  return true;
}
export function migrateHighway(S) {
  if (!S.ls) return false;
  const to = HWY_EDGE_GZ, from = Number.isFinite(S.ls.hwy) ? S.ls.hwy : L.hwyGz;
  if (from === to || S.ls.spur) return false;
  S.blocks = S.blocks || [];
  const occ = occMap(S);
  // road squares that touched the old highway (they are the ones that were connected)
  const touch = (S.blocks || []).filter(b => b.k === 'road' && (b.gz === from - 1 || b.gz === from + 1));
  const shack = S.objects.find(o => o.type === 'building' && o.kind === 'shack');
  const term = S.objects.find(o => o.type === 'building' && tierOf(o) >= 2);
  const prefX = touch.length ? touch.map(b => b.gx).sort((a, b) => a - b)[Math.floor(touch.length / 2)]
    : term ? Math.round(landDoor(term).x / CELL) : shack ? Math.round(shack.x / CELL) : -3;
  // 1) a straight access road from the old highway row up to the new highway, as near the preferred column as fits
  let spur = null;
  for (let d = 0; d <= 40 && !spur; d++) for (const gx of d ? [prefX - d, prefX + d] : [prefX]) {
    let ok = true;
    for (let gz = from; gz < to && ok; gz++) if (!spurFree(S, occ, gx, gz) && !(gz === from && !occ.has(ckey(gx, gz)))) ok = false;
    if (ok) { spur = []; for (let gz = from; gz < to; gz++) spur.push({ gx, gz }); break; }
  }
  if (!spur) {   // fall back to a winding path over free squares
    const prev = new Map(), q = [];
    for (let gx = Math.ceil((MAP.x0 + 5) / CELL); gx <= Math.floor((MAP.x1 - 5) / CELL); gx++) if (!occ.has(ckey(gx, from))) { prev.set(ckey(gx, from), null); q.push({ gx, gz: from, w: Math.abs(gx - prefX) }); }
    q.sort((a, b) => a.w - b.w);
    let end = null;
    for (let i = 0; i < q.length && !end; i++) {
      const c = q[i];
      if (c.gz === to - 1) { end = c; break; }
      for (const [dx, dz] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
        const gx = c.gx + dx, gz = c.gz + dz, k = ckey(gx, gz);
        if (gz < from || gz >= to || prev.has(k) || !spurFree(S, occ, gx, gz)) continue;
        prev.set(k, ckey(c.gx, c.gz)); q.push({ gx, gz });
      }
    }
    if (end) { spur = []; for (let k = ckey(end.gx, end.gz); k; k = prev.get(k)) { const [gx, gz] = k.split(',').map(Number); spur.push({ gx, gz }); } spur.reverse(); }
  }
  S.ls.hwy = to;
  S.ls.oldHwy = from;
  if (!spur) { if (touch.length) S.ls.legacy = true; S.ls.spur = { none: true }; S.ver.land = (S.ver.land || 0) + 1; rebuildPavement(S); return true; }
  const put = (gx, gz, extra = {}) => {
    const k = ckey(gx, gz), o = occ.get(k);
    if (o && o.k === 'pad') { S.blocks = S.blocks.filter(b => b !== o); occ.delete(k); }
    if (occ.has(k)) return;
    const b = addBlock(S, { k: 'road', gx, gz }, null, { starter: true, auto: true, spur: true, ...extra }); occ.set(k, b);
  };
  for (const c of spur) put(c.gx, c.gz);
  // 2) a frontage road along the old highway row from every road that touched it to the access road
  const sx = spur[0].gx;
  if (touch.length) {
    const xs = touch.map(b => b.gx).concat(sx), x0 = Math.min(...xs), x1 = Math.max(...xs);
    for (let gx = x0; gx <= x1; gx++) put(gx, from, { frontage: true });
  }
  const end = spur[0];
  S.ls.spur = { gx: end.gx, gz: end.gz, n: spur.length, linked: touch.length };
  S.ver.land = (S.ver.land || 0) + 1;
  rebuildPavement(S);
  return true;
}
// where the free access road meets the starting land (for "Show me" and hints)
export function spurEnd(S) { const sp = S.ls && S.ls.spur; return sp && Number.isFinite(sp.gx) ? cellCenter(sp.gx, sp.gz) : null; }

// cosmetic helper for the renderer: where is car c at time t (sim ms)? null when it is gone
export function carPose(S, net, c, t) {
  if (c.d) return dinerCarPose(S, net, c, t);   // update 25
  if (c.g) return garageCarPose(S, net, c, t);   // update 26
  const lot = net.lots.find(l => l.id === c.l); if (!lot || !lot.access) return null;
  const sp = lot.spaces[c.s]; if (!sp) return null;
  const D = L.driveS * 1000;
  if (t >= c.t0 && t <= c.t1) return { x: sp.x, z: sp.z, yaw: sp.yaw, parked: true };
  let u; if (t < c.t0) u = 1 - (c.t0 - t) / D; else u = 1 - (t - c.t1) / D;
  if (u < 0 || u > 1) return null;
  const pts = carRoute(S, net, lot, c);
  if (!pts) return null;
  return { ...along(pts, u), parked: false };
}
const _routes = new Map(); let _routesKey = '';
function carRoute(S, net, lot, c) {
  const key = (net === _net ? _key : '') + ':' + lot.id + ':' + c.s + ':' + c.w;
  if (_routesKey !== _key) { _routes.clear(); _routesKey = _key; }
  if (_routes.has(key)) return _routes.get(key);
  const hz = hwyZ(S), path = roadPath(net, lot.access);
  if (!path.length) { _routes.set(key, null); return null; }
  const sp = lot.spaces[c.s] || lot.ctr;
  const startX = c.w ? Math.max(HWY_WEST_X, path[0].x - 150) : Math.min(hwyEastX(hz), path[0].x + 150);   // cars come into view on the highway ~150 out
  const lane = c.w ? 2 : -2;   // drive on the right
  const pts = [{ x: startX, z: hz + lane }, { x: path[0].x, z: hz + lane }, ...path, { x: lot.ctr.x, z: lot.ctr.z }, { x: sp.x, z: sp.z }];
  // update 24: the highway is far away now; cars come into view on the last ~240 units of their trip (same 12 s drive)
  let tot = 0; for (let i = 1; i < pts.length; i++) tot += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  while (tot > 240 && pts.length > 2) {
    const a = pts[0], b = pts[1], l = Math.hypot(b.x - a.x, b.z - a.z), cut = tot - 240;
    if (l <= cut) { pts.shift(); tot -= l; } else { pts[0] = { x: a.x + (b.x - a.x) * cut / l, z: a.z + (b.z - a.z) * cut / l }; tot -= cut; }
  }
  const r = { pts, tot };
  _routes.set(key, r);
  return r;
}
function along(r, u) {
  let d = u * r.tot, i = 1;
  while (i < r.pts.length - 1 && d > Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].z - r.pts[i - 1].z)) { d -= Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].z - r.pts[i - 1].z); i++; }
  const a = r.pts[i - 1], b = r.pts[i], Lg = Math.hypot(b.x - a.x, b.z - a.z) || 1, t = Math.min(1, d / Lg);
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}
// ---- update 25: locals driving in from Bellwater to the Airport Diner. Same clock-driven cars as the car park (the guest sees
// them from the synced list); they park on the diner's own forecourt and pay for lunch when they arrive.
export function dinerSvc(net, id) { return (net.svc || []).find(t => t.id === id && t.o.kind === 'diner') || null; }
// where a car (lot or diner) is parked, plus the door its people walk to
export function carSpot(net, c) {
  if (c.g) {   // update 26: garage cars are parked out of sight; their people walk out of the garage's front stair to the terminal
    const g = (net.garages || []).find(x => x.id === c.g); if (!g) return null;
    const o = g.o, sd = c.s % 2 ? 1 : -1;   // the stair towers at the two front corners
    return { sp: { ...toWorld(o, sd * (o.w / 2 - 1.6), o.d / 2 + 0.8), yaw: o.yaw }, hidden: true, door: g.term ? g.term.door : null, aisle: toWorld(o, sd * (o.w / 2 - 1.6), o.d / 2 + 3.5) };
  }
  if (c.d) { const t = dinerSvc(net, c.d); if (!t) return null; const sp = dinerSpaces(t.o)[c.s]; if (!sp) return null; return { sp, door: toWorld(t.o, sp.lx * 0.3, -t.o.d / 2 + 6.6), aisle: toWorld(t.o, sp.lx, -t.o.d / 2 + 1.0) }; }
  const lot = net.lots.find(l => l.id === c.l), sp = lot && lot.spaces[c.s]; if (!sp) return null;
  return { sp, door: lot.term ? lot.term.door : null, aisle: { x: sp.x, z: lot.ctr.z } };
}
function dinerCarPose(S, net, c, t) {
  const sv = dinerSvc(net, c.d); if (!sv || !sv.conn) return null;
  const sp = dinerSpaces(sv.o)[c.s]; if (!sp) return null;
  const D = L.driveS * 1000;
  if (t >= c.t0 && t <= c.t1) return { x: sp.x, z: sp.z, yaw: sp.yaw, parked: true };
  let u; if (t < c.t0) u = 1 - (c.t0 - t) / D; else u = 1 - (t - c.t1) / D;
  if (u < 0 || u > 1) return null;
  const key = (net === _net ? _key : '') + ':d' + c.d + ':' + c.s + ':' + c.w;
  if (_routesKey !== _key) { _routes.clear(); _routesKey = _key; }
  let r = _routes.get(key);
  if (r === undefined) {
    const hz = hwyZ(S), path = roadPath(net, sv.cell);
    if (!path.length) r = null;
    else {
      // the driveway: straight in from the road square to the forecourt aisle, then along it and nose-in to the space
      const o = sv.o, rc = path[path.length - 1], q = { x: rc.x - o.x, z: rc.z - o.z }, co = Math.cos(o.yaw), si = Math.sin(o.yaw);
      const lx = q.x * co - q.z * si, hf = Math.max(0, o.w / 2 - 6);
      const xk = Math.max(-hf, Math.min(hf, lx));
      const startX = c.w ? Math.max(HWY_WEST_X, path[0].x - 150) : Math.min(hwyEastX(hz), path[0].x + 150);
      const lane = c.w ? 2 : -2;
      const pts = [{ x: startX, z: hz + lane }, { x: path[0].x, z: hz + lane }, ...path, toWorld(o, xk, -o.d / 2 - 2), toWorld(o, xk, -o.d / 2 + 1.0), toWorld(o, sp.lx, -o.d / 2 + 1.0), { x: sp.x, z: sp.z }];
      let tot = 0; for (let i = 1; i < pts.length; i++) tot += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      while (tot > 240 && pts.length > 2) {
        const a = pts[0], b = pts[1], l = Math.hypot(b.x - a.x, b.z - a.z), cut = tot - 240;
        if (l <= cut) { pts.shift(); tot -= l; } else { pts[0] = { x: a.x + (b.x - a.x) * cut / l, z: a.z + (b.z - a.z) * cut / l }; tot -= cut; }
      }
      r = { pts, tot };
    }
    _routes.set(key, r);
  }
  if (!r) return null;
  return { ...along(r, u), parked: false };
}
// host only: every so often in the daytime a local car heads for a road-connected diner; returns the food bill (0 = none)
export function dinerCar(S, o, h) {
  if (!S.ls) return 0;
  const net = roadNet(S), sv = dinerSvc(net, o.id);
  if (!sv || !sv.conn || S.ls.cars.length >= L.maxCars) return 0;
  const used = new Set(S.ls.cars.filter(c => c.d === o.id).map(c => c.s));
  let slot = -1; for (let s = 0; s < U25.diner.spaces; s++) if (!used.has(s)) { slot = s; break; }
  if (slot < 0) return 0;
  const D = U25.diner, t0 = S.simTime + L.driveS * 1000, stay = D.carStay[0] + rnd(S) * (D.carStay[1] - D.carStay[0]);
  S.ls.cars.push({ i: S.ls.nid++, d: o.id, s: slot, t0: Math.round(t0), t1: Math.round(t0 + stay * 1000), c: Math.floor(rnd(S) * 6), w: rnd(S) < 0.5 ? 1 : 0 });
  return D.carFood;
}
export function dinerConnected(S) { try { const net = roadNet(S); return (net.svc || []).some(t => t.o.kind === 'diner' && t.conn); } catch (e) { return false; } }

// update 26: a car driving into a parking garage: along the roads to its driveway, in through the entrance, gone inside
function garageCarPose(S, net, c, t) {
  const g = (net.garages || []).find(x => x.id === c.g); if (!g || !g.conn) return null;
  const D = L.driveS * 1000;
  if (t >= c.t0 && t <= c.t1) return null;   // parked on a deck, out of sight
  let u; if (t < c.t0) u = 1 - (c.t0 - t) / D; else u = 1 - (t - c.t1) / D;
  if (u < 0 || u > 1) return null;
  const key = (net === _net ? _key : '') + ':g' + c.g + ':' + c.w;
  if (_routesKey !== _key) { _routes.clear(); _routesKey = _key; }
  let r = _routes.get(key);
  if (r === undefined) {
    const hz = hwyZ(S), path = roadPath(net, g.cell);
    if (!path.length) r = null;
    else {
      const o = g.o, startX = c.w ? Math.max(HWY_WEST_X, path[0].x - 150) : Math.min(hwyEastX(hz), path[0].x + 150), lane = c.w ? 2 : -2;
      const pts = [{ x: startX, z: hz + lane }, { x: path[0].x, z: hz + lane }, ...path, garageGate(o, -3), garageGate(o, 1), garageGate(o, 5)];
      let tot = 0; for (let i = 1; i < pts.length; i++) tot += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      while (tot > 240 && pts.length > 2) {
        const a = pts[0], b = pts[1], l = Math.hypot(b.x - a.x, b.z - a.z), cut = tot - 240;
        if (l <= cut) { pts.shift(); tot -= l; } else { pts[0] = { x: a.x + (b.x - a.x) * cut / l, z: a.z + (b.z - a.z) * cut / l }; tot -= cut; }
      }
      r = { pts, tot };
    }
    _routes.set(key, r);
  }
  if (!r) return null;
  return { ...along(r, u), parked: false };
}

// the share of travelers expected to make it right now (offline catch-up and the Airport tab)
export function expectedShare(S) {
  if (!S.ls) return 1;
  const a = airlineAccess(S), A = assists(S);
  let b;
  if (!a.connected) b = S.ls.legacy ? 1 : L.noRoad;
  else {
    b = !a.total ? L.dropOff : Math.max(L.dropOff, Math.min(1, a.total / (L.carsPerFlight * 3)));
    if (A.rent) b = U26.rental.returnShare + (1 - U26.rental.returnShare) * b;   // update 26: rental returns need no space
  }
  if (A.sub) b = U26.subway.share + (1 - U26.subway.share) * b;   // update 26: the people mover
  return b;
}

// ---- update 34: terminal frontage roads. Every airline terminal gets a real full-width road along its whole curb, joined to the
// main road network, so the access road is never a tiny stub beside the building. Only adds road squares on empty ground in front
// of the terminal (never removes anything, never touches player roads), so it is safe to run on every load.
export function repairTerminalFronts(S) {
  if (!S || !Array.isArray(S.blocks)) return false;
  let changed = false;
  const terms = (S.objects || []).filter(o => o.type === 'building' && TERMINAL_KINDS.includes(o.kind) && tierOf(o) >= 2);
  for (const t of terms) {
    const F = frontSpec(t); if (!F || !F.term) continue;
    let net = roadNet(S);
    let info = net.terms.find(x => x.id === t.id);
    if (!info || !info.conn) { try { if (autoConnect(S, t, 60, { noLot: true })) { changed = true; _net = null; net = roadNet(S); info = net.terms.find(x => x.id === t.id); } } catch (e) { } }
    if (!info || !info.conn) continue;   // no road reaches this terminal yet: nothing to extend
    const occ = occMap(S);
    const front = [];
    const R = Math.ceil((F.half + 16) / CELL) + 2;
    const c0 = cellAt2(t.x, t.z);
    for (let gx = c0.gx - R; gx <= c0.gx + R; gx++) for (let gz = c0.gz - R; gz <= c0.gz + R; gz++) {
      const c = cellCenter(gx, gz);
      const dx = c.x - t.x, dz = c.z - t.z, co = Math.cos(t.yaw), si = Math.sin(t.yaw);
      const u = dx * co - dz * si, v = F.side * (dx * si + dz * co);
      // the row of squares directly outside the reserved curb / drop-off lane, along the terminal front
      if (Math.abs(u) > F.half + 5.5) continue;
      if (v < F.stop + 2 || v > F.stop + 13) continue;
      front.push({ gx, gz, u, v });
    }
    if (!front.length) continue;
    // keep only the row nearest the curb (smallest v band)
    const vmin = Math.min(...front.map(f => f.v));
    const row = front.filter(f => f.v < vmin + 5.5);
    const added = [];
    for (const f of row) {
      const k = ckey(f.gx, f.gz);
      if (occ.has(k)) continue;
      if (cellBlockedByObjects(S, f.gx, f.gz, 'road')) continue;
      if (!parcelOwned(S, f.gx, f.gz)) continue;
      let bad = false;
      for (const [dx, dz] of N4) { const o = occ.get(ckey(f.gx + dx, f.gz + dz)); if (o && o.k !== 'road' && o.k !== 'lot') bad = true; }
      if (bad) continue;
      const b = addBlock(S, { k: 'road', gx: f.gx, gz: f.gz }, null, { auto: true, front: true });
      occ.set(k, b); added.push(f);
    }
    if (added.length) {
      // if the new frontage does not touch the connected network, lay a short connector
      _net = null;
      const n2 = roadNet(S);
      const linked = row.some(f => n2.conn.has(ckey(f.gx, f.gz)));
      if (!linked) { try { autoConnect(S, t, 60, { noLot: true }); } catch (e) { } }
      changed = true;
    }
  }
  if (changed) { _net = null; S.ver = S.ver || {}; S.ver.layout = (S.ver.layout || 0) + 1; rebuildPavement(S); }
  return changed;
}
function cellAt2(x, z) { return { gx: Math.floor((x + CELL / 2) / CELL), gz: Math.floor(z / CELL) }; }
function parcelOwned(S, gx, gz) {
  const c = cellCenter(gx, gz);
  try { const p = parcelAt(c.x, c.z); return p < 0 || !S.parcels || !!S.parcels[p]; } catch (e) { return true; }
}

// ---- update 34: drop-off cars drive in along the real road network to the terminal curb and drive back out the same way.
// Returns { pts, cum, total, inLen } : pts[0] is out on the road network, the curb stop is at distance inLen, and the rest is the way out.
const _tRoutes = new Map(); let _tKey = '';
export function terminalCarRoute(S, net, term, j = 0, M = 4) {
  if (!term || !term.conn || !term.cell) return null;
  const key = term.id + ':' + j + ':' + M;
  if (_tKey !== _key) { _tRoutes.clear(); _tKey = _key; }
  if (_tRoutes.has(key)) return _tRoutes.get(key);
  const o = term.o, F = frontSpec(o);
  const path = roadPath(net, term.cell);
  if (!path.length) { _tRoutes.set(key, null); return null; }
  const w = o.w;
  const x0 = (-0.3 + (j + 0.5) / M * 0.6) * w * 0.5 + ((0) % 3 - 1);
  const curb = toWorld(o, x0, -o.d / 2 - 11.4);
  // lane direction along the terminal front (local +x)
  const inb = path.slice();
  // from the serving road square, step onto the drop-off lane and along it to the stop
  const last = inb[inb.length - 1];
  const join = Math.hypot(last.x - curb.x, last.z - curb.z) > 2 ? [curb] : [];
  let pts = [...inb, ...join];
  // trim the far end: keep the last ~170 units so cars are seen driving the nearby network, not crossing the whole map
  let tot = 0; for (let i = 1; i < pts.length; i++) tot += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  while (tot > 170 && pts.length > 2) {
    const a = pts[0], b = pts[1], l = Math.hypot(b.x - a.x, b.z - a.z), cut = tot - 170;
    if (l <= cut) { pts.shift(); tot -= l; } else { pts[0] = { x: a.x + (b.x - a.x) * cut / l, z: a.z + (b.z - a.z) * cut / l }; tot -= cut; }
  }
  const inLen = tot;
  // way out: back along the drop-off lane to its end, then out along the road network (reverse of the way in)
  const back = pts.slice(0, -1).reverse();
  const full = [...pts, ...back];
  const cum = [0];
  for (let i = 1; i < full.length; i++) cum.push(cum[i - 1] + Math.hypot(full[i].x - full[i - 1].x, full[i].z - full[i - 1].z));
  const r = { pts: full, cum, total: cum[cum.length - 1], inLen };
  _tRoutes.set(key, r);
  return r;
}
export function terminalCarPose(route, d) {
  const { pts, cum } = route;
  let i = 1;
  while (i < pts.length - 1 && d > cum[i]) i++;
  const a = pts[i - 1], b = pts[i], l = cum[i] - cum[i - 1] || 1, t = Math.max(0, Math.min(1, (d - cum[i - 1]) / l));
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}
