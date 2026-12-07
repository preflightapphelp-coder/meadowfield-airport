// Update 19: terminals you can walk into. Pure sim + layout helpers (no DOM, no renderer), shared by host and co-op guest.
//
// Every building with a terminal tier (Pilot Shack = 1 ... International Hub = 5) has an interior "room". Rooms live far away
// from the field in plain world coordinates (x, z >= 6000), one slot per building, so walking, the camera, co-op poses and
// the partner's avatar all just work: a player inside simply has p.inside = building id and stands in that room.
// The room's fixed layout (counters, security, gate seats, baggage claim, cafe...) is derived from the terminal kind, so
// old saves get a default interior for free. Players add their own items (S.inside.t[id].items), which earn a little per
// traveler (shops, food), and small quick tasks pop up inside (broken kiosk or restroom, cafe restock, a lost passenger).
import { BUILD, CREWS } from './data.js';
import { toWorld, clamp, rnd } from './util.js';
import { terminalLayout } from './world.js';

export const INT = { x0: 6000, z0: 6000, step: 300 };
export const ROOMS = [null, { w: 26, d: 18, h: 4.6 }, { w: 44, d: 32, h: 6 }, { w: 58, d: 36, h: 6.5 }, { w: 74, d: 40, h: 7 }, { w: 92, d: 46, h: 8 }];
export const IN_CFG = { taskEvery: [300, 540], firstTask: 150, maxTasks: 2, lostLife: 240, crewAfter: 120, spendCap: 4, staffBoost: 0.04, kioskBoost: 0.05, brokenLoo: 0.8, stockPax: 140, reach: 3.2 };
export const XP_IN = { kiosk: 15, restroom: 15, restock: 10, lost: 12, place: 5 };
export const TASK_TXT = {
  kiosk: { icon: '🔧', label: 'Kiosk broken', act: '🔧 Fix kiosk', done: 'fixed a check-in kiosk' },
  restroom: { icon: '🚻', label: 'Restroom out of order', act: '🔧 Fix restroom', done: 'fixed the restroom' },
  restock: { icon: '☕', label: 'Out of stock', act: '📦 Restock', done: 'restocked the cafe' },
  lost: { icon: '❓', label: 'Lost passenger', act: '🙋 Help', done: 'helped a lost passenger find the way' },
};

// interior items the player can place (cards in the build tray's Inside tab use name + short + price, update 18 style)
export const INSIDE = {
  seat: { name: 'Bench seats', icon: '💺', short: 'Seats 3 waiting travelers', level: 1, tier: 1, cost: 300, hw: 1.9, hd: 0.7 },
  plant: { name: 'Potted plant', icon: '🪴', short: 'A little green, +cozy', level: 1, tier: 1, cost: 150, hw: 0.6, hd: 0.6 },
  vending: { name: 'Vending machine', icon: '🥤', short: 'Snacks: $0.20 a traveler', level: 1, tier: 1, cost: 900, hw: 0.8, hd: 0.6, spend: 0.2 },
  art: { name: 'Art panel', icon: '🖼️', short: 'A local painting, +cozy', level: 2, tier: 1, cost: 400, hw: 1.1, hd: 0.3 },
  cafe: { name: 'Coffee cart', icon: '☕', short: 'Coffee: $0.50 a traveler', level: 3, tier: 1, cost: 3500, hw: 1.6, hd: 1.0, spend: 0.5, stock: true },
  kiosk: { name: 'Check-in kiosk', icon: '🖥️', short: 'Self check-in, +5% spend', level: 5, tier: 2, cost: 2500, hw: 0.5, hd: 0.5 },
  infodesk: { name: 'Info desk', icon: '🛎️', short: 'Agents help lost travelers', level: 5, tier: 2, cost: 3000, hw: 1.6, hd: 0.8 },
  news: { name: 'Newsstand', icon: '📰', short: 'Papers: $0.40 a traveler', level: 6, tier: 2, cost: 5000, hw: 1.8, hd: 1.2, spend: 0.4 },
  shop: { name: 'Gift shop', icon: '🛍️', short: 'Souvenirs: $0.70 a traveler', level: 8, tier: 2, cost: 9000, hw: 2.4, hd: 1.6, spend: 0.7 },
  food: { name: 'Food stall', icon: '🍔', short: 'Burgers: $0.90 a traveler', level: 12, tier: 3, cost: 16000, hw: 2.4, hd: 1.6, spend: 0.9, stock: true },
  dutyfree: { name: 'Duty free', icon: '💎', short: 'Luxury: $1.50 a traveler', level: 20, tier: 5, cost: 40000, hw: 3.0, hd: 2.0, spend: 1.5 },
  remove: { name: 'Remove', icon: '🧹', short: 'Tap an item: half back', level: 1, tier: 1, cost: 0 },
};
export const INSIDE_ORDER = ['seat', 'plant', 'vending', 'art', 'cafe', 'kiosk', 'infodesk', 'news', 'shop', 'food', 'dutyfree', 'remove'];
export const TIER_NAME = ['', 'Pilot Shack', 'Regional Terminal', 'Commuter Terminal', 'Mainline Terminal', 'International Hub'];
// footprint half-sizes of the fixed fixtures (all axis-aligned in the room), and which ones you can't walk through
const FIX = {
  desk: { hw: 2.6, hd: 0.8, solid: 1 }, checkin: { hw: 2.0, hd: 0.7, solid: 1 }, carousel: { hw: 4.2, hd: 2.0, solid: 1 },
  security: { hw: 0.7, hd: 3.0, solid: 1, dx: -1.6 }, divider: { solid: 1 }, restroom: { hw: 3.0, hd: 2.2, solid: 1 },
  cafe: { hw: 2.2, hd: 1.4, solid: 1 }, shop: { hw: 2.8, hd: 1.8, solid: 1 }, food: { hw: 2.8, hd: 1.8, solid: 1 }, dutyfree: { hw: 3.2, hd: 2.0, solid: 1 },
  vending: { hw: 0.8, hd: 0.6, solid: 1 }, seat: { hw: 1.9, hd: 0.7, solid: 1 }, gateseats: { hw: 3.0, hd: 1.6, solid: 1 },
  kiosk: { hw: 0.5, hd: 0.5, solid: 1 }, plant: { hw: 0.6, hd: 0.6, solid: 1 }, gatedoor: { hw: 1.6, hd: 0.3 }, board: { hw: 2, hd: 0.2 }, oneway: { hw: 1.5, hd: 0.2 },
};
export const fixSize = (k) => FIX[k] || INSIDE[k] || { hw: 0.5, hd: 0.5 };

export const tierOf = (b) => (b && b.type === 'building' && BUILD[b.kind] && BUILD[b.kind].tier) || 0;
export const roomOf = (b) => ROOMS[clamp(tierOf(b), 1, 5)];
export const insideBuildings = (S) => S.objects.filter(o => tierOf(o) >= 1);

// ---------------------------------------------------------------- fixed layout per terminal kind (cached)
const LAYOUTS = new Map();
export function layoutOf(kind) {
  let L = LAYOUTS.get(kind); if (L) return L;
  const B = BUILD[kind], t = B.tier, R = ROOMS[t], w = R.w, d = R.d;
  const F = [], spots = [];
  const add = (k, x, z, ex = {}) => { const f = { id: 'f' + F.length, k, x, z, ...ex }; F.push(f); return f; };
  const doors = { front: { x: 0, z: d / 2 }, gates: [] };
  if (t === 1) {
    add('desk', -5.5, -3.6, { post: { x: -5.5, z: -5.2, yaw: 0 } });
    add('seat', 3.5, -2); add('seat', 3.5, 1.6); add('seat', 9, -2);
    add('restroom', 9.8, -5.6);
    add('vending', -11.6, -6.6);
    add('board', 0, -d / 2 + 0.25);
    add('plant', -11.6, 6.6); add('plant', 11.6, 6.6);
    spots.push({ x: -8, z: 3 }, { x: 7, z: 4.5 }, { x: -2, z: 5 });
  } else {
    const n = B.gates || 2;
    for (let i = 0; i < n; i++) {
      const gx = (i - (n - 1) / 2) * (w / n);
      doors.gates.push({ x: gx, z: -d / 2 });
      add('gatedoor', gx, -d / 2 + 0.3, { gate: i });
      add('gateseats', gx - 5.2, -d / 2 + 7.5); add('gateseats', gx + 5.2, -d / 2 + 7.5);
      spots.push({ x: gx, z: -d / 2 + 11 });
    }
    // check-in counters (left of the entrance hall); agents stand behind them facing the doors
    const nc = [0, 0, 2, 3, 4, 6][t], cz = d / 2 - 9;
    for (let i = 0; i < nc; i++) { const cx = -w / 2 + 5.5 + i * 5; add('checkin', cx, cz, { post: { x: cx, z: cz - 1.7, yaw: 0 } }); }
    add('kiosk', -4.5, d / 2 - 4.5); add('kiosk', -6.5, d / 2 - 4.5); if (t >= 3) add('kiosk', -8.5, d / 2 - 4.5);
    // baggage claim on the right
    const nb = t >= 4 ? 2 : 1;
    for (let i = 0; i < nb; i++) add('carousel', w / 2 - 7.5 - i * 12, d / 2 - 9.5);
    // security across the middle: lanes with a scanner belt and an arch; glass dividers close the rest of the hall
    const nl = [0, 0, 1, 2, 2, 3][t], sz = 0;
    const lanes = [];
    for (let i = 0; i < nl; i++) { const lx = (i - (nl - 1) / 2) * 7; lanes.push(lx); add('security', lx, sz, { post: { x: lx + 2.7, z: sz + 1.2, yaw: -Math.PI / 2 }, path: lx + 0.6 }); }
    // dividers between the lanes, with a one-way arrivals gap near the right wall (arriving travelers skip security)
    const gapA = w / 2 - 5.2, gapB = w / 2 - 2.2;
    const wall = (a, b) => { if (b - a > 0.3) add('divider', (a + b) / 2, sz, { hw: (b - a) / 2, hd: 0.2 }); };
    let x = -w / 2;
    for (const lx of lanes) { wall(x, lx - 2.4); x = lx + 3.4; }
    wall(x, gapA); wall(gapB, w / 2);
    add('oneway', (gapA + gapB) / 2, sz);
    // airside: restrooms, cafe (+ shop, food court at bigger tiers), vending, plants
    add('restroom', -w / 2 + 3.4, -d / 2 + 13.5);
    add('cafe', w / 2 - 9.5, -d / 2 + 13.5);
    if (t >= 3) add('shop', -w / 2 + 11, -d / 2 + 13.5);
    if (t >= 4) add('food', w / 2 - 17.5, -d / 2 + 13.5);
    if (t >= 5) add('dutyfree', 0, -d / 2 + 14);
    add('vending', -w / 2 + 1.2, d / 2 - 15);
    add('plant', -w / 2 + 1.2, d / 2 - 1.2); add('plant', w / 2 - 1.2, d / 2 - 1.2);
    add('board', 5, d / 2 - 12);
    spots.push({ x: -w / 4, z: d / 2 - 5 }, { x: w / 4, z: d / 2 - 4 }, { x: 0, z: -d / 2 + 11 });
  }
  L = { kind, tier: t, w, d, h: R.h, fix: F, doors, spots, arrX: t >= 2 ? w / 2 - 3.7 : 0 };
  LAYOUTS.set(kind, L);
  return L;
}

// ---------------------------------------------------------------- state
export function inInit() { return { v: 1, slots: 0, t: {}, tasks: [], nid: 1, next: IN_CFG.firstTask }; }
export function ensureInside(S) { if (!S.inside || !S.inside.t) S.inside = inInit(); return S.inside; }
// the interior record for a building (created on first use: a slot in interior space, the player's items, empty cafes)
export function roomState(S, b, create) {
  const I = S.inside; let r = I && I.t[b.id];
  if (!r && create) { const J = ensureInside(S); r = J.t[b.id] = { slot: J.slots++, items: [], empty: {} }; }
  return r || null;
}
// room centre in world space (null until the room exists)
export function roomBase(S, b) { const r = roomState(S, b, false); return r ? { x: INT.x0 + r.slot * INT.step, z: INT.z0 } : null; }
export const toRoom = (base, lx, lz) => ({ x: base.x + lx, z: base.z + lz });
export const fromRoom = (base, x, z) => ({ x: x - base.x, z: z - base.z });
export function buildingOf(S, p) { return p && p.inside ? S.objects.find(o => o.id === p.inside && tierOf(o) >= 1) || null : null; }

// where a door leads outside (world point on the field + the yaw that faces away from the building)
export function outerDoor(b, door) {
  const t = tierOf(b), d = b.d;
  if (t <= 1) return { ...toWorld(b, 4.6, d / 2 + 2.6), yaw: b.yaw };
  if (door === 'front' || door === undefined || door === null) return { ...toWorld(b, 0, -d / 2 - 3.2), yaw: b.yaw + Math.PI };
  const L = terminalLayout(b.kind), g = L.gates[door] || L.gates[0];
  return t === 2 ? { ...toWorld(b, g.lx + 3.6, d / 2 + 2.4), yaw: b.yaw } : { ...toWorld(b, g.lx + 2.4, d / 2 + 2.2), yaw: b.yaw };
}
// doors you can walk into from the field: [{door, x, z, ix, iz}] (ix/iz = inward unit vector)
export function entryDoors(b) {
  const t = tierOf(b); if (!t) return [];
  const inn = (lx, lz, nlx, nlz, door) => { const p = toWorld(b, lx, lz), q = toWorld(b, lx + nlx, lz + nlz); return { door, x: p.x, z: p.z, ix: q.x - p.x, iz: q.z - p.z }; };
  if (t === 1) return [inn(4.6, b.d / 2 + 1.0, 0, -1, 'front')];
  const out = [inn(0, -b.d / 2 - 1.0, 0, 1, 'front')];
  terminalLayout(b.kind).gates.forEach((g, i) => out.push(inn(t === 2 ? g.lx + 3.6 : g.lx + 2.4, b.d / 2 + 1.0, 0, -1, i)));
  return out;
}
// where you appear inside after coming through a door (local room coords + yaw)
export function innerSpawn(b, door) {
  const L = layoutOf(b.kind);
  if (door === 'front' || door === undefined || door === null || !L.doors.gates.length) return { x: 0, z: L.d / 2 - 2.2, yaw: Math.PI };
  const g = L.doors.gates[door] || L.doors.gates[0];
  return { x: g.x, z: -L.d / 2 + 2.2, yaw: 0 };
}
// the door you are pushing against from inside (local coords + stick direction), or null
export function doorAt(b, lx, lz, ix, iz, need = 0.3) {
  const L = layoutOf(b.kind);
  if (Math.abs(lx - L.doors.front.x) < 2.4 && lz > L.d / 2 - 1.8 && iz > need) return 'front';
  for (let i = 0; i < L.doors.gates.length; i++) { const g = L.doors.gates[i]; if (Math.abs(lx - g.x) < 2.2 && lz < -L.d / 2 + 1.8 && iz < -need) return i; }
  return null;
}
export function nearDoor(b, lx, lz, r = 3.6) {
  const L = layoutOf(b.kind);
  if (Math.hypot(lx - L.doors.front.x, lz - L.d / 2) < r) return 'front';
  for (let i = 0; i < L.doors.gates.length; i++) { const g = L.doors.gates[i]; if (Math.hypot(lx - g.x, lz - g.z) < r) return i; }
  return null;
}

// every solid box in the room (fixtures + placed items), local coords
export function solids(S, b) {
  const L = layoutOf(b.kind), out = [];
  for (const f of L.fix) { const z = FIX[f.k]; if (!z || !z.solid) continue; out.push({ x: f.x + (z.dx || 0), z: f.z, hw: f.hw || z.hw, hd: f.hd || z.hd, id: f.id }); }
  const r = roomState(S, b, false);
  if (r) for (const it of r.items) { const D = INSIDE[it.k]; if (!D) continue; const rot = Math.abs(Math.sin(it.yaw || 0)) > 0.5; out.push({ x: it.x, z: it.z, hw: rot ? D.hd : D.hw, hd: rot ? D.hw : D.hd, id: it.id }); }
  return out;
}
// keep a walker inside the room and out of the furniture (pushes out of the nearest edge)
export function collideRoom(S, b, lx, lz, rad = 0.7) {
  const L = layoutOf(b.kind);
  let x = clamp(lx, -L.w / 2 + rad, L.w / 2 - rad), z = clamp(lz, -L.d / 2 + rad, L.d / 2 - rad);
  for (const s of solids(S, b)) {
    const dx = x - s.x, dz = z - s.z, ox = s.hw + rad - Math.abs(dx), oz = s.hd + rad - Math.abs(dz);
    if (ox > 0 && oz > 0) { if (ox < oz) x += Math.sign(dx || 1) * ox; else z += Math.sign(dz || 1) * oz; }
  }
  return { x, z };
}

// ---------------------------------------------------------------- placing items
export function itemLocked(S, b, k) {
  const D = INSIDE[k]; if (!D) return 'Unknown item';
  if (!S.testMode && S.level < D.level) return `Unlocks at level ${D.level}`;
  if (tierOf(b) < D.tier) return `Needs a ${TIER_NAME[D.tier]} or bigger`;
  return null;
}
export function checkPlace(S, b, k, lx, lz, yaw = 0) {
  const D = INSIDE[k], L = layoutOf(b.kind);
  if (!D || k === 'remove') return { ok: false, why: 'Pick an item' };
  const rot = Math.abs(Math.sin(yaw)) > 0.5, hw = rot ? D.hd : D.hw, hd = rot ? D.hw : D.hd;
  if (Math.abs(lx) + hw > L.w / 2 - 0.4 || Math.abs(lz) + hd > L.d / 2 - 0.4) return { ok: false, why: 'Keep it inside the walls' };
  const doorsClear = [L.doors.front, ...L.doors.gates];
  for (const dr of doorsClear) if (Math.abs(lx - dr.x) < hw + 2.6 && Math.abs(lz - dr.z) < hd + 4) return { ok: false, why: 'Keep the doorway clear' };
  for (const s of solids(S, b)) if (Math.abs(lx - s.x) < hw + s.hw + 0.5 && Math.abs(lz - s.z) < hd + s.hd + 0.5) return { ok: false, why: 'Too close to something else' };
  for (const f of L.fix) if (f.k === 'security' && Math.abs(lx - f.path) < hw + 1.6 && Math.abs(lz - f.z) < hd + 4.5) return { ok: false, why: 'Keep the security lane clear' };
  const r = roomState(S, b, false);
  if (r && r.items.length >= 40) return { ok: false, why: 'This room is full (40 items)' };
  return { ok: true };
}

// ---------------------------------------------------------------- money: a little spend per traveler
export function shopKinds(S, b) {
  const L = layoutOf(b.kind), r = roomState(S, b, false), out = [];
  for (const f of L.fix) if (INSIDE[f.k] && INSIDE[f.k].spend) out.push({ id: f.id, k: f.k, x: f.x, z: f.z });
  if (r) for (const it of r.items) if (INSIDE[it.k] && INSIDE[it.k].spend) out.push(it);
  return out;
}
// global crew -> posts: agents fill check-in desks, screeners fill security lanes, biggest terminals first
export function staffing(S) {
  const res = new Map();
  let ag = (S.crews && S.crews.agent) || 0, sc = (S.crews && S.crews.screener) || 0;
  const bs = insideBuildings(S).slice().sort((a, b) => tierOf(b) - tierOf(a) || (a.id < b.id ? -1 : 1));
  for (const b of bs) {
    const L = layoutOf(b.kind);
    const ap = L.fix.filter(f => (f.k === 'checkin' || f.k === 'desk') && f.post), sp = L.fix.filter(f => f.k === 'security');
    const a = Math.min(ag, ap.length), s = Math.min(sc, sp.length); ag -= a; sc -= s;
    res.set(b.id, { agents: ap.slice(0, a), screeners: sp.slice(0, s), posts: ap.length + sp.length });
  }
  return res;
}
export function brokenSet(S, bid) { const s = new Set(); if (S.inside) for (const t of S.inside.tasks) if (t.b === bid && (t.k === 'kiosk' || t.k === 'restroom')) s.add(t.ref); return s; }
export function spendPerPax(S, b) {
  const r = roomState(S, b, false), n = {}, broken = brokenSet(S, b.id);
  let s = 0;
  for (const it of shopKinds(S, b)) {
    const D = INSIDE[it.k];
    if (D.stock && r && r.empty[it.id]) continue;
    const c = n[it.k] = (n[it.k] || 0) + 1;
    s += D.spend * Math.pow(0.5, c - 1);
  }
  const L = layoutOf(b.kind);
  const kiosks = [...L.fix.filter(f => f.k === 'kiosk'), ...(r ? r.items.filter(i => i.k === 'kiosk') : [])].filter(k => !broken.has(k.id)).length;
  let mult = 1 + Math.min(3, kiosks) * IN_CFG.kioskBoost;
  const st = staffing(S).get(b.id);
  if (st) mult += (st.agents.length + st.screeners.length) * IN_CFG.staffBoost;
  if (L.fix.some(f => f.k === 'restroom' && broken.has(f.id))) mult *= IN_CFG.brokenLoo;
  return Math.min(IN_CFG.spendCap, s * mult);
}
// which terminal a flight's travelers walk through
export function flightTerminal(S, f) {
  const st = f.plan && S.objects.find(o => o.id === f.plan.stand);
  if (st && st.parent) { const b = S.objects.find(o => o.id === st.parent); if (b && tierOf(b) >= 2) return b; }
  const want = f.cls === 'ga' ? 1 : 2;
  let best = null, bd = Infinity;
  for (const b of insideBuildings(S)) {
    const t = tierOf(b); if (want === 1 ? t !== 1 : t < 2) continue;
    const d = Math.hypot(b.x - f.x, b.z - f.z); if (d < bd) { bd = d; best = b; }
  }
  return best;
}
// called when a plane parks: shops earn per traveler, cafes and food stalls use up stock
export function shopSpend(S, f, H) {
  const b = flightTerminal(S, f); if (!b) return 0;
  const pax = f.cls === 'ga' ? 2 : (f.paxN || 0) + (f.boardN || 0);
  if (pax <= 0) return 0;
  const r = roomState(S, b, true);
  const amt = Math.round(spendPerPax(S, b) * pax);
  if (amt > 0) H.earn(S, amt, 'shops');
  // stock
  for (const it of shopKinds(S, b)) {
    if (!INSIDE[it.k].stock || r.empty[it.id]) continue;
    r.stock = r.stock || {};
    r.stock[it.id] = (r.stock[it.id] === undefined ? 1 : r.stock[it.id]) - pax / IN_CFG.stockPax;
    if (r.stock[it.id] <= 0 && !S.inside.tasks.some(t => t.k === 'restock' && t.ref === it.id)) {
      r.empty[it.id] = true; r.stock[it.id] = 0;
      addTask(S, b, 'restock', it, H);
    }
  }
  return amt;
}
export function offlineShopRate(S) {   // average spend per traveler across airline terminals (for the away recap)
  const bs = insideBuildings(S).filter(b => tierOf(b) >= 2); if (!bs.length) return 0;
  return bs.reduce((a, b) => a + spendPerPax(S, b), 0) / bs.length;
}

// ---------------------------------------------------------------- quick tasks
function addTask(S, b, k, ref, H) {
  const I = ensureInside(S), L = layoutOf(b.kind);
  const T = { id: 't' + (I.nid++), b: b.id, k, ref: ref ? ref.id : null, x: ref ? ref.x : 0, z: ref ? ref.z : 0, t0: S.simTime };
  if (ref) { const fs = fixSize(ref.k); T.x = ref.x; T.z = ref.z + (fs.hd || 0.6) + 1.1; }   // stand on the visitor side
  if (k === 'lost') { const sp = L.spots[Math.floor(rnd(S) * L.spots.length) % L.spots.length] || { x: 0, z: 0 }; T.x = sp.x; T.z = sp.z; T.seed = Math.floor(rnd(S) * 997); T.to = L.doors.gates.length ? Math.floor(rnd(S) * L.doors.gates.length) % L.doors.gates.length : 'front'; }
  I.tasks.push(T);
  const nm = BUILD[b.kind].name;
  const what = { kiosk: `A check-in kiosk broke in the ${nm}`, restroom: `The restroom in the ${nm} is out of order`, restock: `The ${ref && INSIDE[ref.k] ? INSIDE[ref.k].name.toLowerCase() : 'cafe'} in the ${nm} ran out of stock`, lost: `A passenger is lost in the ${nm}` }[k];
  if (H && H.feed) H.feed(S, 'inside', `${TASK_TXT[k].icon} ${what}. Walk inside to sort it out (+${XP_IN[k]} XP).`, false);
  return T;
}
export function taskById(S, id) { return S.inside ? S.inside.tasks.find(t => t.id === id) : null; }
export function openTasks(S, bid) { return S.inside ? S.inside.tasks.filter(t => (!bid || t.b === bid) && !t.done) : []; }
// do a task by hand (inside, within reach). Returns {ok, why, xp}
export function doTask(S, slot, id, H) {
  const p = S.players[slot], T = taskById(S, id);
  if (!T || T.done) return { ok: false, why: 'Someone already sorted that out' };
  if (p.inside !== T.b) return { ok: false, why: 'Go inside first' };
  const b = S.objects.find(o => o.id === T.b), base = b && roomBase(S, b);
  if (!base) return { ok: false };
  const l = fromRoom(base, p.x, p.z);
  if (Math.hypot(l.x - T.x, l.z - T.z) > IN_CFG.reach + 1.5) return { ok: false, why: 'Walk closer first' };
  finishTask(S, T, slot, H);
  return { ok: true, xp: XP_IN[T.k], k: T.k };
}
function finishTask(S, T, slot, H) {
  const b = S.objects.find(o => o.id === T.b), r = b && roomState(S, b, true);
  if (T.k === 'restock' && r) { delete r.empty[T.ref]; if (r.stock) r.stock[T.ref] = 1; }
  const who = slot ? S.players[slot].name : (T.k === 'restroom' ? 'Maintenance crew' : 'A check-in agent');
  if (slot) { H.addXP(S, XP_IN[T.k], 'inside'); H.emit(S, { type: 'insideTask', by: slot, k: T.k }); }
  H.feed(S, 'inside', `${TASK_TXT[T.k].icon} ${who} ${TASK_TXT[T.k].done}${b ? ' in the ' + BUILD[b.kind].name : ''}${slot ? ` (+${XP_IN[T.k]} XP)` : ''}.`, false, slot || null);
  if (T.k === 'lost') { T.done = S.simTime; T.by = slot || 'crew'; }   // walks off to the gate for a few seconds (drawn), then goes
  else S.inside.tasks = S.inside.tasks.filter(t => t !== T);
}

// host tick: new tasks now and then, hired crew sort out old ones, lost travelers give up, nobody gets stuck inside a demolished room
export function interiorTick(S, dt, H, quiet) {
  const I = ensureInside(S);
  for (const k of ['A', 'B']) {
    const p = S.players[k];
    if (p && ((p.inside && !buildingOf(S, p)) || (!p.inside && p.x > INT.x0 - 500))) { p.inside = null; p.x = -14; p.z = 6; p.target = null; }   // also: never left standing in the void
  }
  for (const b of insideBuildings(S)) if (!I.t[b.id]) roomState(S, b, true);   // a new terminal gets its default interior right away
  // tidy
  I.tasks = I.tasks.filter(t => S.objects.some(o => o.id === t.b) && !(t.k === 'lost' && t.done && S.simTime - t.done > 9000) && !(t.k === 'lost' && !t.done && S.simTime - t.t0 > IN_CFG.lostLife * 1000));
  for (const T of I.tasks) {
    if (T.done) continue;
    const age = (S.simTime - T.t0) / 1000;
    if (age < IN_CFG.crewAfter) continue;
    if ((T.k === 'kiosk' || T.k === 'restock') && S.crews && S.crews.agent > 0) finishTask(S, T, null, H);
    else if (T.k === 'restroom' && S.crews && S.crews.ops > 0) finishTask(S, T, null, H);
    else if (T.k === 'lost' && S.crews && S.crews.agent > 0 && hasInfoDesk(S, T.b)) finishTask(S, T, null, H);
  }
  if (quiet) return;
  I.next -= dt;
  if (I.next > 0) return;
  I.next = IN_CFG.taskEvery[0] + rnd(S) * (IN_CFG.taskEvery[1] - IN_CFG.taskEvery[0]);
  if (I.tasks.filter(t => !t.done).length >= IN_CFG.maxTasks) return;
  const bs = insideBuildings(S); if (!bs.length) return;
  const b = bs[Math.floor(rnd(S) * bs.length) % bs.length];
  const L = layoutOf(b.kind), r = roomState(S, b, true), busy = new Set(I.tasks.map(t => t.ref));
  const kiosks = [...L.fix.filter(f => f.k === 'kiosk'), ...r.items.filter(i => i.k === 'kiosk')].filter(k => !busy.has(k.id));
  const loos = L.fix.filter(f => f.k === 'restroom' && !busy.has(f.id));
  const opts = [];
  if (kiosks.length) opts.push('kiosk');
  if (loos.length) opts.push('restroom');
  if (!I.tasks.some(t => t.k === 'lost' && !t.done)) opts.push('lost');
  if (!opts.length) return;
  const k = opts[Math.floor(rnd(S) * opts.length) % opts.length];
  const ref = k === 'kiosk' ? kiosks[Math.floor(rnd(S) * kiosks.length) % kiosks.length] : k === 'restroom' ? loos[0] : null;
  addTask(S, b, k, ref, H);
}
export function hasInfoDesk(S, bid) {
  const b = S.objects.find(o => o.id === bid); if (!b) return false;
  if (tierOf(b) === 1) return true;   // the FBO counter
  const r = roomState(S, b, false);
  return !!(r && r.items.some(i => i.k === 'infodesk'));
}

// ---------------------------------------------------------------- commands (called from commands.js)
export function cmdGoIn(S, slot, cmd, H) {
  const p = S.players[slot], b = S.objects.find(o => o.id === cmd.id);
  if (!b || tierOf(b) < 1) return { ok: false, why: 'Nothing to go into there' };
  if (p.vehicle) return { ok: false, why: 'Hop out of the vehicle first' };
  if (H.introOn(S)) return { ok: false, why: 'Look after your first plane first, then you can go inside.' };
  if (BUILD[b.kind] && b.kind === 'shack' && H.worn && H.worn(S, b)) return { ok: false, why: 'Fix up the FBO first' };
  const r = roomState(S, b, true);
  const base = { x: INT.x0 + r.slot * INT.step, z: INT.z0 };
  const sp = innerSpawn(b, cmd.door);
  p.inside = b.id; p.door = cmd.door === undefined ? 'front' : cmd.door;
  p.x = base.x + sp.x; p.z = base.z + sp.z; p.yaw = sp.yaw; p.target = null; p.moving = false;
  H.emit(S, { type: 'goIn', by: slot, id: b.id });
  return { ok: true, id: b.id };
}
export function cmdGoOut(S, slot, cmd, H) {
  const p = S.players[slot], b = buildingOf(S, p);
  p.target = null;
  if (!b) { p.inside = null; return { ok: true }; }
  const L = layoutOf(b.kind);
  const door = cmd.door === undefined || cmd.door === null ? 'front' : (cmd.door === 'front' || !L.doors.gates.length ? 'front' : clamp(+cmd.door | 0, 0, L.doors.gates.length - 1));
  const o = outerDoor(b, door);
  p.inside = null; p.x = o.x; p.z = o.z; p.yaw = o.yaw; p.moving = false;
  H.emit(S, { type: 'goOut', by: slot, id: b.id });
  return { ok: true };
}
export function cmdPlace(S, slot, cmd, H) {
  const p = S.players[slot], b = buildingOf(S, p);
  if (!b) return { ok: false, why: 'Go inside a terminal first' };
  const D = INSIDE[cmd.k]; if (!D || cmd.k === 'remove') return { ok: false, why: 'Pick an item' };
  const lock = itemLocked(S, b, cmd.k); if (lock) return { ok: false, why: lock };
  const yaw = Math.abs(Math.sin(+cmd.yaw || 0)) > 0.5 ? Math.PI / 2 : ((+cmd.yaw || 0) > 2 ? Math.PI : 0);
  const x = Math.round((+cmd.x || 0) * 2) / 2, z = Math.round((+cmd.z || 0) * 2) / 2;
  const c = checkPlace(S, b, cmd.k, x, z, yaw); if (!c.ok) return c;
  if (!S.testMode && S.wallet < D.cost) return { ok: false, why: `Needs ${'$' + D.cost.toLocaleString()}` };
  const r = roomState(S, b, true), I = ensureInside(S);
  const it = { id: 'i' + (I.nid++), k: cmd.k, x, z, yaw };
  r.items.push(it);
  H.spend(S, D.cost, 'inside');
  H.addXP(S, XP_IN.place, 'build');
  H.feed(S, 'build', `${p.name || 'Someone'} added a ${D.name.toLowerCase()} inside the ${BUILD[b.kind].name}.`, false, slot);
  I.ver = (I.ver || 0) + 1;
  return { ok: true, id: it.id };
}
export function cmdRemove(S, slot, cmd, H) {
  const p = S.players[slot], b = buildingOf(S, p);
  if (!b) return { ok: false, why: 'Go inside a terminal first' };
  const r = roomState(S, b, false), it = r && r.items.find(i => i.id === cmd.id);
  if (!it) return { ok: false, why: 'Tap one of your own items (built-in ones stay)' };
  r.items = r.items.filter(i => i !== it);
  delete r.empty[it.id]; if (r.stock) delete r.stock[it.id];
  if (S.inside) S.inside.tasks = S.inside.tasks.filter(t => t.ref !== it.id);
  const back = Math.round((INSIDE[it.k].cost || 0) / 2);
  if (back) H.refund(S, back);
  S.inside.ver = (S.inside.ver || 0) + 1;
  return { ok: true, back, name: INSIDE[it.k].name };
}
// item under a local point (placed items only)
export function itemAt(S, b, lx, lz) {
  const r = roomState(S, b, false); if (!r) return null;
  let best = null, bd = 2.2;
  for (const it of r.items) { const D = INSIDE[it.k]; const d = Math.max(0, Math.abs(lx - it.x) - D.hw, Math.abs(lz - it.z) - D.hd); if (d < bd) { bd = d; best = it; } }
  return best;
}

// update 19: old saves (and new terminals) get the interior record lazily; this just makes sure the container exists
export function migrateInside(S) {
  const had = !!(S.inside && S.inside.t);
  ensureInside(S);
  for (const k of ['A', 'B']) if (S.players[k] && S.players[k].inside === undefined) S.players[k].inside = null;
  if (S.crews) { if (S.crews.agent === undefined) S.crews.agent = 0; if (S.crews.screener === undefined) S.crews.screener = 0; }
  for (const b of insideBuildings(S)) roomState(S, b, true);
  return !had;
}
