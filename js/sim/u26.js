// update 26: building expansion, batch 2 (hub, cargo, winter and transit). De-icing Pad & Snowplow Barn (frost delays and snow
// cancellations), Rental Car Center (renters), Cargo Hangar (overnight FreightLine freighters), Airport Hotel (nightly rooms) and
// the Airport Subway (the people-mover train and its track). The Parking Garage and the travelers who ride the train or return a
// rental live in landside.js. Pure sim code: money / feed / spawning come in through the helper object H from sim.js (no import
// cycle). Host-authoritative; the guest draws the train from the shared clock, so it needs no extra messages.
import { AC, U26, MAP } from './data.js';
import { rnd, rr, pick, toWorld, inOBB, fmtMoney } from './util.js';
import { inc } from './data.js';   // update 31: amounts shown in text are the doubled income
import * as WX from './weather.js';
import { roadNet } from './landside.js';

export const has = (S, kind) => S.objects.some(o => o.type === 'building' && o.kind === kind);
const count = (S, kind) => S.objects.filter(o => o.type === 'building' && o.kind === kind).length;
let _hr = { t: -1, h: 12 };
const hourNow = (S) => { if (Math.abs(S.simTime - _hr.t) > 2000) _hr = { t: S.simTime, h: WX.localHour(S) }; return _hr.h; };   // Intl is slow on phones
const introRunning = (S) => !!(S.intro && S.intro.step !== 'done');

// ------------------------------------------------------------------ state (filled in by upgrade26 in world.js)
export function u26Init() { return { v: 1, saved: 0, frost: 0, cancels: 0, cancelSaves: 0, day: { land: 0, late: 0, cargo: 0 }, hotelNext: null, hotelLast: null }; }
function U(S) { if (!S.u26 || typeof S.u26 !== 'object') S.u26 = u26Init(); if (!S.u26.day) S.u26.day = { land: S.stats ? S.stats.landings : 0, late: 0, cargo: 0 }; return S.u26; }

// ------------------------------------------------------------------ De-icing Pad & Snowplow Barn
// icing: snow, or 32°F or colder (frost on the wings)
export function icing(S) { const w = WX.current(S); return !!w && (w.kind === 'snow' || w.tempF <= 32); }
// a parked plane that is ready to go: de-iced on the pad (on time + bonus) or a frost delay; returns the seconds to wait
export function frostCheck(S, f, H) {
  if (f.iceDone) return f.frostWait || 0;
  f.iceDone = true;
  if (!icing(S) || introRunning(S) || f.arcFirst || f.special === 'medevac') return 0;
  const D = U26.deice, sz = AC[f.cls].size, u = U(S);
  if (has(S, 'deicepad')) {
    const bonus = f.biz ? D.bizBonus : (D.bonus[sz] || 40), xp = D.xp[sz] || 3;
    f.deiced = 'pad'; u.saved++;
    H.earn(S, bonus, 'winter'); H.addXP(S, xp, 'winter');
    if (H.onceEvery(S, 'u26deice', 300)) H.feed(S, 'weather', `❄️ ${f.call} was de-iced on the pad and left on time: no frost delay (+${fmtMoney(inc(bonus))} winter on-time bonus, +${xp} XP).`, false, null, f.id);
    return 0;
  }
  let w = D.wait[sz] || 30;
  if (S.vehicles.some(v => v.type === 'deice')) w *= D.truckCut;
  f.frostWait = w; f.deiced = 'wait'; u.frost++;
  const first = !u.frostTip; u.frostTip = true;
  if (first || H.onceEvery(S, 'u26frost', 300)) H.feed(S, 'weather', `🥶 Frost: ${f.call} has to sit about ${Math.round(w)} s while it is de-iced before it can leave. A ❄️ De-icing Pad (Lv7) de-ices departures on the way out so they stay on time.`, first, null, f.id);
  return w;
}
// snow cancels some airline arrivals unless the pad keeps the schedule; true = cancelled (sim.js skips the spawn)
export function snowCancel(S, airline, H) {
  if (WX.current(S).kind !== 'snow' || introRunning(S) || !S.arc || S.arc.step !== 'done') return false;
  if (rnd(S) >= U26.deice.cancel) return false;
  const u = U(S), name = (H.airlineName && H.airlineName(airline)) || 'The airline';
  if (has(S, 'deicepad')) {
    u.cancelSaves++; u.saved++;
    H.earn(S, U26.deice.cancelBonus, 'winter'); H.addXP(S, U26.deice.cancelXP, 'winter');
    if (H.onceEvery(S, 'u26save', 600)) H.feed(S, 'weather', `❄️ ${name} kept its flight in the snow because your De-icing Pad can turn it around (+${fmtMoney(inc(U26.deice.cancelBonus))}, +${U26.deice.cancelXP} XP).`);
    return false;
  }
  u.cancels++;
  H.feed(S, 'weather', `🌨️ ${name} cancelled a flight to your field: snow and no de-icing. A ❄️ De-icing Pad (Lv7) keeps winter schedules running.`, u.cancels === 1);
  return true;
}

// ------------------------------------------------------------------ Cargo Hangar: overnight FreightLine feeders
const CARGO_FROM = ['the Meridian City sort hub', 'Port Halden', 'Summit City', 'Harbor Point', 'Granite Falls'];
export const cargoHours = (S) => { const h = hourNow(S); return h >= U26.cargo.from || h < U26.cargo.to; };
function asCargo(S, f) {
  delete f.pilot; f.story = null; f.special = null; f.emergency = null;
  f.cargo = true; f.paxN = 0; f.needsFuel = true; f.bags = false;
  f.call = 'FLF ' + Math.floor(rr(S, 200, 990));
  f.from = pick(S, CARGO_FROM); f.op = 'FreightLine Feeder';
  return f;
}
export function spawnU26(S, dt, H, cap) {
  const n = count(S, 'cargo');
  if (!n || !Number.isFinite(S.spawn.cargo)) return;
  if (!cargoHours(S)) { S.spawn.cargo = Math.min(S.spawn.cargo, 12); return; }   // the first freighter shows up soon after 9 pm (update 31: ~30 game min)
  S.spawn.cargo -= dt;
  if (S.spawn.cargo > 0) return;
  S.spawn.cargo = rr(S, ...U26.cargo.every);
  if (S.flights.filter(f => f.cargo).length >= U26.cargo.max * n || cap.air() >= cap.max + 1) return;
  let cls = null;
  if (rnd(S) < U26.cargo.jetChance && H.rwyOk('jet') && H.freeStands('jet') > H.inbound('jet')) cls = 'jet';
  else if (H.rwyOk('regional') && H.freeStands('regional') > H.inbound('regional')) cls = 'regional';
  if (!cls) { if (H.onceEvery(S, 'u26cargoNo', 1800)) H.feed(S, 'hold', '📦 A FreightLine freighter wanted to come in tonight, but there is no free ramp stand (2×2) with a runway long enough. Build a 🅿️ Ramp stand near the Cargo Hangar.', true); return; }
  const f = asCargo(S, H.spawnFlight(S, cls, null, null));
  if (H.onceEvery(S, 'u26cargo', 900)) H.feed(S, 'story', `📦 FreightLine ${f.call} is inbound from ${f.from} with overnight freight: ${fmtMoney(inc(U26.cargo.fee[cls]))} freight handling plus fuel. Load its freight with the baggage cart.`);
}

// ------------------------------------------------------------------ arrivals: freight fees, renters, the hotel's counters
export function rentalConnected(S) { try { return (roadNet(S).svc || []).some(t => t.o.kind === 'rental' && t.conn); } catch (e) { return false; } }
export function onParked26(S, f, H) {
  const u = U(S);
  if (f.cargo) {
    const fee = U26.cargo.fee[f.cls] || 700;
    H.earn(S, fee, 'freight'); H.addXP(S, U26.cargo.xp, 'freight');
    S.stats.cargo = (S.stats.cargo || 0) + 1; u.day.cargo++;
  }
  // rental cars: arriving airline passengers (and VIPs) pick up cars at a road-linked Rental Car Center
  if ((f.airline || f.biz || f.special === 'vip') && !f.arcFirst && (f.paxN || 0) > 0 && rentalConnected(S)) {
    const R = U26.rental;
    let n, each;
    if (f.biz || f.special === 'vip') { n = Math.round(Math.min(8, f.paxN) * R.bizShare); each = R.bizFee; }   // a VIP party rents a car or two
    else { n = Math.min(R.maxRenters, Math.round(f.paxN * R.share)); each = Math.round(rr(S, R.fee[0], R.fee[1])); }
    if (n > 0) {
      H.earn(S, n * each, 'rental'); S.stats.renters = (S.stats.renters || 0) + n;
      if (H.onceEvery(S, 'u26rent', 900)) H.feed(S, 'money', `🚙 ${n} passenger${n > 1 ? 's' : ''} off ${f.call} picked up rental cars (+${fmtMoney(inc(n * each))}).`);
    }
  }
}
export function onOutcome26(S, ontime) { if (!ontime && S.u26) U(S).day.late++; }

// ------------------------------------------------------------------ Airport Hotel: rooms booked every night
export function hotelEstimate(S, nights = 1) {
  const n = count(S, 'hotel'); if (!n) return { rooms: 0, rate: U26.hotel.rate, total: 0, cap: 0 };
  const H = U26.hotel, d = U(S).day, land = Math.max(0, (S.stats.landings || 0) - (d.land || 0));
  const flown = (land * H.perLanding + Math.min(H.lateCap, d.late || 0) * H.perLate + (d.cargo || 0) * H.perCargo) / Math.max(1, nights);
  const cap = H.rooms * n, rooms = Math.min(cap, Math.round(H.base + S.level * H.perLevel + flown));
  return { rooms, rate: H.rate, total: rooms * H.rate * nights, cap, land, late: d.late || 0, cargo: d.cargo || 0 };
}
export function hotelTick(S, live, H) {
  const u = U(S);
  if (!has(S, 'hotel')) { u.hotelNext = null; return; }
  if (!Number.isFinite(u.hotelNext)) {   // first night from now on; today's counters start now
    u.hotelNext = WX.gameNow(S) + (24 - WX.localHour(S)) * 3600000;   // update 31: game-clock midnight
    u.day = { land: S.stats.landings || 0, late: 0, cargo: 0 };
    return;
  }
  const g = WX.gameNow(S);
  if (g < u.hotelNext) return;
  const nights = 1 + Math.floor((g - u.hotelNext) / 86400000);
  u.hotelNext += nights * 86400000;
  const E = hotelEstimate(S, nights);
  u.day = { land: S.stats.landings || 0, late: 0, cargo: 0 };
  if (!E.total) return;
  const paid = H.earn(S, E.total * WX.paceK, 'hotel');   // away: the old once-per-real-day pace
  u.hotelLast = { rooms: E.rooms, total: paid, nights, t: S.simTime };
  if (live) H.feed(S, 'money', `🏨 Airport Hotel: ${E.rooms} room${E.rooms === 1 ? '' : 's'} booked tonight by crews, late arrivals and delayed travelers (+${fmtMoney(paid)}).`, true);
}

// ------------------------------------------------------------------ Airport Subway: the elevated people-mover track and train
// The spur leaves the end of the platform, curves round and runs straight out to a portal at the nearest edge of the map
// (Bellwater is out past every edge: downtown across the water, the suburbs past the big highway, the waterfront to the west,
// the highway to the north). Edges whose spur would cross a runway are avoided whenever another edge is clear.
const TRACK_Y = 6.3;
const EDGES = [
  { dx: 0, dz: -1, at: (p) => ({ x: p.x, z: MAP.z0 - 26 }), name: 'downtown Bellwater' },
  { dx: 0, dz: 1, at: (p) => ({ x: p.x, z: MAP.z1 - 6 }), name: 'Hwy 9 park-and-ride' },
  { dx: -1, dz: 0, at: (p) => ({ x: MAP.x0 - 12, z: p.z }), name: 'the Bellwater waterfront' },
  { dx: 1, dz: 0, at: (p) => ({ x: MAP.x1 + 24, z: p.z }), name: 'the east Bellwater suburbs' },
];
export const TRAIN = { cars: 3, carLen: 7, gap: 0.7, y: TRACK_Y };
const _tracks = new Map();
function segDist(p, a, b) { const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz; let t = L2 ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t); }
function buildTrack(o, E) {
  const zt = -0.6;
  const dirOf = (sd) => { const p = toWorld(o, sd, 0); return { x: p.x - o.x, z: p.z - o.z }; };
  const sd = (dirOf(1).x * E.dx + dirOf(1).z * E.dz) >= (dirOf(-1).x * E.dx + dirOf(-1).z * E.dz) ? 1 : -1, dir = dirOf(sd);
  const stop = toWorld(o, -sd * (o.w / 2 - 2.5), zt), inn = toWorld(o, sd * (o.w / 2), zt), out = toWorld(o, sd * (o.w / 2 + 6), zt);
  const C = { x: out.x + dir.x * 14, z: out.z + dir.z * 14 }, Q = { x: C.x + E.dx * 14, z: C.z + E.dz * 14 };
  const curve = []; for (let i = 1; i <= 8; i++) { const t = i / 8, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t; curve.push({ x: a * out.x + b * C.x + c * Q.x, z: a * out.z + b * C.z + c * Q.z }); }
  const fwd = [stop, inn, out, ...curve], end = E.at(Q);
  if ((end.x - Q.x) * E.dx + (end.z - Q.z) * E.dz > 4) fwd.push(end);
  const pts = fwd.reverse(), L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return { pts, L, len: L[L.length - 1], sd, platform: [inn, stop], edge: E.name, dx: E.dx, dz: E.dz };
}
// polyline from the edge portal (index 0) to the platform stop (last), plus cumulative lengths; cached per station pose + layout
export function subwayTrack(o, S = null) {
  const rws = S ? S.objects.filter(r => r.type === 'runway') : [];
  const bld = S ? S.objects.filter(b => b.type === 'building' && b.id !== o.id) : [];
  const key = o.id + ':' + o.x + ':' + o.z + ':' + o.yaw + ':' + (S && S.ver ? S.ver.layout : '') + ':' + rws.length + ':' + bld.length;
  let T = _tracks.get(key); if (T) return T;
  if (_tracks.size > 24) _tracks.clear();
  let best = null;
  for (const E of EDGES) {
    const t = buildTrack(o, E);
    let hits = 0; const hitB = new Set();
    for (let i = 1; i < t.pts.length - 2; i++) {   // (the last two segments run through the station itself)
      const a = t.pts[i - 1], b = t.pts[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 4));
      let rh = false;
      for (let k = 0; k <= n; k++) {
        const p = { x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n };
        if (!rh && rws.some(r => segDist(p, r.a, r.b) < (r.w || 9) / 2 + 8)) rh = true;
        for (const q of bld) if (!hitB.has(q.id) && inOBB(p, { x: q.x, z: q.z, yaw: q.yaw, hw: q.w / 2, hd: q.d / 2 }, 2.5)) hitB.add(q.id);
      }
      if (rh) hits++;
    }
    t.score = t.len + hits * 5000 + hitB.size * 1500;   // never over a runway if it can help it, then around buildings, then short
    if (!best || t.score < best.score) best = t;
  }
  _tracks.set(key, best);
  return best;
}
export function trackAt(T, d) {
  d = Math.max(0, Math.min(T.len, d));
  let i = 1; while (i < T.pts.length - 1 && T.L[i] < d) i++;
  const a = T.pts[i - 1], b = T.pts[i], seg = (T.L[i] - T.L[i - 1]) || 1, k = Math.max(0, Math.min(1, (d - T.L[i - 1]) / seg));
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
// where the train is now: head distance along the track (null = away in Bellwater), state, and seconds since it last arrived.
// Runs off the shared sim clock, so host and guest see the same train. A longer spur gets a longer (but capped) run in.
export function trainTiming(T) { const P = U26.subway, run = Math.max(P.arrive, Math.min(26, T.len / 20)); return { run, dwell: P.dwell, every: Math.max(P.every, run * 2 + P.dwell + 30) }; }
export function trainState(S, o) {
  const T = subwayTrack(o, S), M = trainTiming(T), trainLen = TRAIN.cars * (TRAIN.carLen + TRAIN.gap);
  const u = ((S.simTime / 1000 + (hashStr(o.id) % 97)) % M.every + M.every) % M.every;
  const ease = (k) => 1 - (1 - k) * (1 - k);
  const span = Math.max(1, T.len - trainLen);
  if (u < M.run) return { head: trainLen + span * ease(u / M.run), state: 'arriving', since: -1, T };
  if (u < M.run + M.dwell) return { head: T.len, state: 'dwell', since: u - M.run, T };
  if (u < M.run * 2 + M.dwell) { const k = (u - M.run - M.dwell) / M.run; return { head: T.len - span * k * k, state: 'leaving', since: u - M.run, T }; }
  return { head: null, state: 'away', since: u - M.run, T };
}

// ------------------------------------------------------------------ offline (while you're both away)
export function offlineCargoRate(S, hour) { const n = count(S, 'cargo'); return n && (hour >= U26.cargo.from || hour < U26.cargo.to) ? U26.cargo.offline * Math.min(2, n) : 0; }
// extra money for one flight resolved while away (sim.js resolve); returns nothing
export function offlineExtras(S, cls, airline, kind, H, share) {
  const sz = AC[cls].size;
  if (kind === 'cargo') { H.earn(S, U26.cargo.fee[cls] || 700, 'freight'); S.stats.cargo = (S.stats.cargo || 0) + 1; U(S).day.cargo++; }
  if (icing(S) && has(S, 'deicepad')) { H.earn(S, U26.deice.bonus[sz] || 40, 'winter'); U(S).saved++; }
  if (airline && rentalConnected(S)) {
    const pax = [0, 0, 23, 115, 275][sz], n = Math.min(U26.rental.maxRenters, Math.round(pax * U26.rental.share));
    if (n > 0) { H.earn(S, n * Math.round((U26.rental.fee[0] + U26.rental.fee[1]) / 2), 'rental'); S.stats.renters = (S.stats.renters || 0) + n; }
  }
  if (airline && has(S, 'subway')) H.earn(S, Math.round(6 * U26.subway.share * U26.subway.fee), 'transit');   // ~6 parties per flight
  void share;
}
