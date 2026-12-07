// update 25: building expansion, batch 1. Flight School trainers (touch-and-goes), Airport Diner fly-ins and local cars,
// Maintenance Hangar inspections / squawks and the Mechanic, Fuel Farm (cheaper fuel, truck tanks and refills), and the
// Private Jet FBO's business jets. Pure sim code: money / feed / spawning come in through a helper object H from sim.js,
// so there is no import cycle. Everything here is host-authoritative; the guest gets it through the normal snapshots and
// draws the mechanic and the diner's cars from the shared clock.
import { AC, BIZ, U25, acFor } from './data.js';
import { rnd, rr, pick, toWorld, inOBB, fmtMoney } from './util.js';
import { inc } from './data.js';   // update 31: amounts shown in text are the doubled income
import { buildings, obbOf } from './world.js';
import * as WX from './weather.js';
import { dinerCar, dinerConnected } from './landside.js';

export const has = (S, kind) => S.objects.some(o => o.type === 'building' && o.kind === kind);
const count = (S, kind) => S.objects.filter(o => o.type === 'building' && o.kind === kind).length;
let _hr = { t: -1, h: 12 };
const hourIn = (S, [a, b]) => { if (Math.abs(S.simTime - _hr.t) > 2000) _hr = { t: S.simTime, h: WX.localHour(S) }; return _hr.h >= a && _hr.h < b; };   // Intl is slow on phones: re-read every ~20 s
export function isWeekend(S, t) {   // update 31: on the game clock
  const d = WX.localDow(S, t); return d === 'Sat' || d === 'Sun';
}
const SCHOOL_TAILS = ['N172MF', 'N152MF', 'N738MF', 'N54MF', 'N9MF', 'N261MF'];
const BIZ_FROM = ['Meridian City', 'Summit City', 'Harbor Point', 'Cedar Bay', 'Port Halden'];
const BIZ_OPS = ['Northline Charter', 'Summit Jet', 'Harborline Exec', 'Cedar Air Charter', 'a private owner'];
const SQUAWKS_GA = ['a rough mag check', 'a flat nosewheel tire', 'a sticky starter', 'an alternator light', 'an oil seep on the cowling', 'a nav light out'];
const SQUAWKS_BIG = ['a hydraulic weep', 'a brake wear pin', 'an APU fault light', 'a cabin pressure sensor', 'a cracked landing light lens'];

// ------------------------------------------------------------------ spawning (live)
function gaInbound(S) { return S.flights.filter(f => ['inbound', 'holding', 'approach', 'rollout', 'taxiIn'].includes(f.phase) && f.cls === 'ga').length; }
function asTrainer(S, f) {
  delete f.pilot; f.story = null; f.special = null; f.emergency = null;
  f.trainer = true; f.tng = Math.round(rr(S, U25.school.tng[0], U25.school.tng[1] + 0.49));
  const busy = new Set(S.flights.map(o => o.call));
  f.call = SCHOOL_TAILS.find(t => !busy.has(t)) || 'N' + Math.floor(rr(S, 10, 99)) + 'MF';
  f.from = 'the practice area'; f.needsFuel = rnd(S) < 0.45;
  return f;
}
function asBiz(S, f) {
  delete f.pilot; f.story = null; f.special = null;
  f.biz = true; f.needsFuel = true; f.spd = BIZ.app;
  f.paxN = Math.round(rr(S, BIZ.pax[0], BIZ.pax[1]));
  f.call = 'N' + Math.floor(rr(S, 100, 999)) + pick(S, ['XJ', 'CJ', 'LX', 'EX', 'QS']);
  f.from = pick(S, BIZ_FROM); f.op = pick(S, BIZ_OPS);
  return f;
}
// called from sim.js spawning() (live, host); airborne/maxAir passed in so the caps stay in one place
export function spawnU25(S, dt, H, cap) {
  const night = WX.nightFactor(S) > 0.6;
  // Flight School: steady trainers through the day (a second school adds half again)
  const ns = count(S, 'flightschool');
  if (ns && !night && hourIn(S, U25.school.day)) {
    S.spawn.school -= dt;
    if (S.spawn.school <= 0) {
      S.spawn.school = rr(S, ...U25.school.every) / Math.min(1.5, 1 + (ns - 1) * 0.5);
      const flying = S.flights.filter(f => f.trainer && f.phase !== 'parked').length;
      if (flying < 2 && cap.air() < cap.max + 1 && H.freeGA() > gaInbound(S)) { const f = asTrainer(S, H.spawnFlight(S, 'ga', null, null)); if (H.onceEvery(S, 'u25school', 900)) H.feed(S, 'story', `🎓 ${f.call} from the Flight School is up for pattern work: touch-and-goes pay lesson fees each time around.`); }
    }
  }
  // Airport Diner: extra daytime fly-ins (more on weekends) and locals driving in once a road links it to Hwy 9
  if (has(S, 'diner') && hourIn(S, U25.diner.day)) {
    S.spawn.diner -= dt;
    if (S.spawn.diner <= 0) {
      const wk = isWeekend(S);
      S.spawn.diner = rr(S, ...U25.diner.gaEvery) / (wk ? U25.diner.weekend : 1);
      if (cap.air() < cap.max && H.freeGA() > gaInbound(S)) { const f = H.spawnFlight(S, 'ga', null, null); f.diner = true; if (H.onceEvery(S, 'u25diner', 1200)) H.feed(S, 'story', `🍔 ${f.call} is flying in for a $100 hamburger at the diner${wk ? ' (weekend crowd!)' : ''}.`); }
    }
    S.spawn.dinerCar -= dt;
    if (S.spawn.dinerCar <= 0) {
      S.spawn.dinerCar = rr(S, ...U25.diner.carEvery) / (isWeekend(S) ? U25.diner.weekend : 1);
      const ds = buildings(S).filter(o => o.kind === 'diner');
      const o = ds[Math.floor(rnd(S) * ds.length)];
      const bill = o ? dinerCar(S, o, H) : 0;
      if (bill > 0) { H.earn(S, bill, 'diner'); if (H.onceEvery(S, 'u25dinercar', 1800)) H.feed(S, 'money', `🚗 Locals from Bellwater are driving out for lunch at the diner (+${fmtMoney(inc(bill))} a table).`); }
    }
  }
  // Private Jet FBO: visiting business jets (fewer at night)
  if (has(S, 'fbo')) {
    S.spawn.biz -= dt;
    if (S.spawn.biz <= 0) {
      S.spawn.biz = rr(S, ...U25.biz.every) * (night ? U25.biz.night : 1);
      if (cap.air() < cap.max + 1 && H.freeGA() > gaInbound(S)) { const f = asBiz(S, H.spawnFlight(S, 'ga', null, null)); H.feed(S, 'vip', `💼 Business jet ${f.call} (${f.op}) inbound from ${f.from} with ${f.paxN} VIP passengers: big ramp fees and a large Jet-A uplift.`, true); }
    }
  }
}

// ------------------------------------------------------------------ arrivals: food, VIP fees, lessons, maintenance needs
export function onParked(S, f, H) {
  if (f.trainer) {
    const L = U25.school; H.earn(S, L.lessonFee, 'lessons'); H.addXP(S, L.lessonXP, 'lessons');
    f.stay = rr(S, L.stay[0], L.stay[1]); f.stay0 = f.stay;
  }
  if (f.biz) { const v = (f.paxN || 0) * BIZ.vipFee; if (v) H.earn(S, v, 'vip'); }
  if (f.cls === 'ga' && !f.biz && !f.trainer && has(S, 'diner')) {
    const D = U25.diner;
    if (f.diner) { H.earn(S, D.gaFood, 'diner'); H.addXP(S, D.gaFoodXP, 'diner'); }
    else if (rnd(S) < D.anyGaFood) H.earn(S, D.anyGaFoodAmt, 'diner');
  }
  // maintenance: only once you have a Maintenance Hangar (never on the tutorial plane or the coached airline turn)
  if (!has(S, 'mxhangar') || f.first || f.arcFirst || f.special === 'medevac') return;
  const M = U25.mx, ch = f.biz ? M.bizChance : (M.chance[f.cls] || 0);
  if (rnd(S) >= ch) return;
  const squawk = rnd(S) < M.squawk, sz = AC[f.cls].size, mult = f.biz ? M.bizMult : 1;
  const pay = Math.round(((squawk ? M.squawkPay : M.inspectPay)[sz] || 300) * mult / 10) * 10;
  const what = squawk ? pick(S, f.cls === 'ga' && !f.biz ? SQUAWKS_GA : SQUAWKS_BIG) : (f.cls === 'ga' && !f.biz ? 'a 100-hour inspection' : 'a scheduled inspection');
  f.mx = { k: squawk ? 'squawk' : 'inspect', pay, xp: squawk ? M.xp.squawk : M.xp.inspect, what, done: false };
  const who = S.crews.mech > 0 ? 'Your mechanic is on it' : 'Walk up and tap 🔧, or hire a Mechanic (Crew tab)';
  if (squawk) H.feed(S, 'repair', `🔧 ${f.call} has a squawk: ${what}. It can't leave until it's fixed (+${fmtMoney(inc(pay))}). ${who}.`, S.crews.mech === 0);
  else if (H.onceEvery(S, 'u25insp', 240)) H.feed(S, 'repair', `🔧 ${f.call} is due ${what} while it's here (+${fmtMoney(inc(pay))}). ${who}.`);
}
export const mxPending = (f) => !!(f.mx && !f.mx.done);
export const mxBlocks = (f) => !!(f.mx && !f.mx.done && f.mx.k === 'squawk');
export function doMx(S, f, by, H) {
  if (!mxPending(f)) return false;
  f.mx.done = true; f.mxBy = null;
  H.earn(S, f.mx.pay, 'maintenance'); H.addXP(S, f.mx.xp, 'maintenance');
  S.stats.mx = (S.stats.mx || 0) + 1;
  H.feed(S, 'repair', `${by ? S.players[by].name : 'The mechanic'} ${f.mx.k === 'squawk' ? 'fixed ' + f.mx.what + ' on' : 'signed off ' + f.mx.what + ' for'} ${f.call} (+${fmtMoney(inc(f.mx.pay))}, +${f.mx.xp} XP).`, false, by);
  if (by) H.emit(S, { type: 'mx', by });
  return true;
}
// a player on foot does the job by hand: ~4 s next to the plane (host finishes it; the guest only runs its clock)
export function mxStart(S, slot, fid) {
  const p = S.players[slot], f = S.flights.find(f => f.id === fid);
  if (!p || p.vehicle || p.inside) return { ok: false, why: 'Walk up to the plane first' };
  if (!has(S, 'mxhangar')) return { ok: false, why: 'Build a Maintenance Hangar first' };
  if (!f || f.phase !== 'parked' || !mxPending(f)) return { ok: false, why: 'Nothing to inspect there' };
  if (Math.hypot(f.x - p.x, f.z - p.z) > AC[f.cls].rad + 7) return { ok: false, why: 'Walk closer to the plane' };
  if (f.mxBy && f.mxBy !== slot) return { ok: false, why: f.mxBy === 'mech' ? 'The mechanic is already on it' : 'Your partner is already on it' };
  p.mxJob = { fid, t: 0, dur: U25.mx.playerSecs }; f.mxBy = slot; p.target = null;
  return { ok: true, dur: U25.mx.playerSecs };
}
export function mxJobTick(S, slot, dt, host, H) {
  const p = S.players[slot], j = p && p.mxJob; if (!j) return;
  j.t = (j.t || 0) + dt;
  if (!host) return;
  const f = S.flights.find(f => f.id === j.fid);
  if (!f || f.phase !== 'parked' || !mxPending(f) || p.vehicle || Math.hypot(f.x - p.x, f.z - p.z) > AC[f.cls].rad + 10) { p.mxJob = null; if (f && f.mxBy === slot) f.mxBy = null; return; }
  if (j.t >= (j.dur || 4)) { p.mxJob = null; doMx(S, f, slot, H); }
}
export function nearbyMx(S, x, z, extra = 6) {
  if (!has(S, 'mxhangar')) return null;
  let best = null, bd = 1e9;
  for (const f of S.flights) { if (f.phase !== 'parked' || !mxPending(f) || f.mxBy === 'mech') continue; const d = Math.hypot(f.x - x, f.z - z); if (d < AC[f.cls].rad + extra && d < bd) { bd = d; best = f; } }
  return best;
}

// ------------------------------------------------------------------ the Mechanic: walks (or takes the shop cart) to the plane
const mxDoor = (o) => toWorld(o, 0, o.d / 2 + 1.5);
const planeSide = (f) => toWorld({ x: f.x, z: f.z, yaw: f.yaw }, -(AC[f.cls].rad * 0.45 + 1.4), AC[f.cls].rad * 0.25);
export function mechTick(S, dt, H) {
  if (!S.mx) return;
  const jobs = S.mx.jobs, M = U25.mx;
  // finish / drop jobs
  for (let i = jobs.length - 1; i >= 0; i--) {
    const j = jobs[i], f = S.flights.find(f => f.id === j.fid), el = (S.simTime - j.t0) / 1000;
    if (!j.done && (!f || f.phase !== 'parked' || !mxPending(f))) { if (f && f.mxBy === 'mech') f.mxBy = null; j.done = true; j.tb = el; }   // walks back from wherever the job ended
    if (!j.done && el >= j.out + j.work) { j.done = true; j.tb = el; doMx(S, f, null, H); }
    if (j.done && el >= j.tb + j.out * Math.min(1, j.tb / j.out)) { jobs.splice(i, 1); S.mx.n++; }
  }
  const n = S.crews.mech || 0;
  if (!n) return;
  const hs = buildings(S).filter(o => o.kind === 'mxhangar'); if (!hs.length) return;
  if (jobs.filter(j => !j.done).length >= n || jobs.length >= n + 2) return;
  const f = S.flights.find(f => f.phase === 'parked' && mxPending(f) && !f.mxBy);
  if (!f) return;
  let h = hs[0], hd = 1e9; for (const o of hs) { const d = Math.hypot(o.x - f.x, o.z - f.z); if (d < hd) { hd = d; h = o; } }
  const a = mxDoor(h), b = planeSide(f), straight = Math.hypot(b.x - a.x, b.z - a.z), cart = straight > 50;
  const r1 = (p) => ({ x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10 });
  // the cart keeps to the taxiways (like the crew trucks); a short walk goes straight across the ramp
  let pts = [r1(a), r1(b)];
  if (cart && H.route) { try { const r = H.route(a, b); if (r && r.length > 1) { const q = [a, ...r].map(r1); let L = 0; for (let i = 1; i < q.length; i++) L += Math.hypot(q[i].x - q[i - 1].x, q[i].z - q[i - 1].z); if (L < straight * 3 && q.length <= 60) pts = q; } } catch (e) { } }
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  f.mxBy = 'mech';
  jobs.push({ id: 'm' + (S.mx.n + 1), fid: f.id, t0: S.simTime, a: pts[0], b: pts[pts.length - 1], pts, out: Math.max(1, len) / (cart ? 9 : M.mechSpeed), work: M.mechWork * (f.mx.k === 'squawk' ? 1.4 : 1), cart, done: false });
  S.mx.n++;
}
// renderer: where is the mechanic of job j at sim time t? null once back inside
const _lens = new WeakMap();
function polyAt(pts, u) {   // point + heading at fraction u (0..1) of a polyline
  let L = _lens.get(pts);
  if (!L) { L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)); _lens.set(pts, L); }
  const tot = L[L.length - 1] || 1, d = Math.max(0, Math.min(1, u)) * tot;
  let i = 1; while (i < pts.length - 1 && L[i] < d) i++;
  const a = pts[i - 1], b = pts[i], seg = (L[i] - L[i - 1]) || 1, k = Math.min(1, Math.max(0, (d - L[i - 1]) / seg));
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}
export function mechPose(j, t) {
  const el = (t - j.t0) / 1000, pts = j.pts && j.pts.length > 1 ? j.pts : [j.a, j.b];
  if (el < 0) return null;
  if (!j.done || el < j.tb) {
    if (el < j.out) return { ...polyAt(pts, el / j.out), walking: true, cart: j.cart };
    const end = polyAt(pts, 1);
    return { x: end.x, z: end.z, yaw: end.yaw, walking: false, working: true, cart: j.cart };
  }
  const u0 = Math.min(1, j.tb / j.out), u = u0 - (el - j.tb) / j.out;   // back the same way from wherever it stopped
  if (u <= 0) return null;
  const p = polyAt(pts, u);
  return { ...p, yaw: p.yaw + Math.PI, walking: true, cart: j.cart };
}

// ------------------------------------------------------------------ fuel: farm pricing, truck tanks and refills
export const fuelSources = (S) => buildings(S).filter(o => o.kind === 'fuelpump' || o.kind === 'fuelfarm');
export const galNeed = (f) => f.biz ? BIZ.gal : (U25.fuel.gal[f.cls] || 100);
export const truckGal = (v) => Number.isFinite(v.gal) ? v.gal : U25.fuel.cap;
export function fuelCostOf(S, f) { const c = acFor(f).fuelCost || 0; return has(S, 'fuelfarm') ? Math.round(c * (1 - U25.fuel.farmCostCut)) : c; }
// can this truck do this plane? (always yes with no pump or farm on the field: the supplier tops trucks up, as before update 25)
export function truckCan(S, v, f) { return !fuelSources(S).length || truckGal(v) >= galNeed(f); }
export function useFuel(S, v, f) { if (!v || !fuelSources(S).length) return; v.gal = Math.max(0, truckGal(v) - galNeed(f)); }
function sourceNear(S, v) {
  let best = null;
  for (const o of fuelSources(S)) if (inOBB(v, obbOf(o), 7)) { if (!best || (o.kind === 'fuelfarm' && best.kind !== 'fuelfarm')) best = o; }
  return best;
}
export function refillSpot(S, v) {
  let best = null, bd = 1e9;
  for (const o of fuelSources(S)) { const d = Math.hypot(o.x - v.x, o.z - v.z) * (o.kind === 'fuelfarm' ? 0.6 : 1); if (d < bd) { bd = d; best = o; } }
  return best ? { o: best, p: toWorld(best, 0, best.d / 2 + 4) } : null;
}
// host: stopped fuel trucks next to the pump (one at a time) or the fuel farm (three at once, ~3x faster) fill up
export function fuelSupplyTick(S, dt) {
  const F = U25.fuel, bays = new Map();
  for (const v of S.vehicles) {
    if (v.type !== 'fuel') continue;
    const was = v.refill || null;
    v.refill = null;
    if (truckGal(v) >= F.cap || Math.abs(v.spd || 0) > 0.6) continue;
    const drv = v.driver && S.players[v.driver]; if (drv && drv.fuelJob) continue;
    const o = sourceNear(S, v); if (!o) continue;
    const farm = o.kind === 'fuelfarm', used = bays.get(o.id) || 0;
    if (used >= (farm ? F.farmBays : F.pumpBays)) { v.refill = 'wait'; continue; }
    bays.set(o.id, used + 1);
    v.gal = Math.min(F.cap, truckGal(v) + (farm ? F.farmRate : F.pumpRate) * dt);
    v.refill = farm ? 'farm' : 'pump';
    void was;
  }
}
export function refillAll(S) { if (!fuelSources(S).length) return; for (const v of S.vehicles) if (v.type === 'fuel') { v.gal = U25.fuel.cap; v.refill = null; } }

// ------------------------------------------------------------------ offline (while you're both away), per sim hour
export function offlineRates(S, day) {
  const r = { school: 0, diner: 0, biz: 0, cars: 0 };
  if (day) {
    r.school = Math.min(1.5, count(S, 'flightschool') ? 1 + (count(S, 'flightschool') - 1) * 0.5 : 0) * U25.school.offline;
    if (has(S, 'diner')) { r.diner = U25.diner.offlineGA; if (dinerConnected(S)) r.cars = U25.diner.offlineCars; }
  }
  if (has(S, 'fbo')) r.biz = U25.biz.offline * (day ? 1 : 1 / U25.biz.night);
  return r;
}
