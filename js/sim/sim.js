// Authoritative simulation. Pure JS, no DOM: this whole folder can run on a Node server later.
import { REQ_WIDTH, vehicleCost, SECOND_AIRLINE_VISITS, skylineTier, INCOME_MULT, LEVEL_UP_BONUS, CLOCK_RATE, DAY_REAL_S, inc } from './data.js';
import { buildGoalTick } from './u31.js';   // update 31: build / expansion goals
import { MAP, AC, AIRLINES, GA_ORIGINS, LIVE, OFFLINE, XP, LEVEL_XP, MAX_LEVEL, CREWS, VEHICLES, WEATHER_KINDS, SEASONS, BUILD, RENT, PAVED_FEE_BONUS, ARC, BIZ, U25, U33, acFor } from './data.js';
import { spawnU25, onParked, mxBlocks, mxPending, doMx, mxJobTick, mechTick, fuelSupplyTick, refillAll, refillSpot, truckCan, truckGal, useFuel, fuelCostOf, galNeed, fuelSources, offlineRates, has as hasB } from './u25.js';
import { spawnU26, onParked26, onOutcome26, frostCheck, snowCancel, offlineCargoRate, offlineExtras } from './u26.js';   // update 26
import { u33Tick, u33Nightly, isHolidayRush, lightningHold, hasB as hasB33 } from './u33.js';   // update 33
import { U29, padMouth, padSpot, padBusy, sweepPick, sprayFor } from './u29.js';   // update 29
import { rnd, rr, pick, clamp, yawOf, turnTo, angDiff, compassOf, rwyNum, distToSeg, projT, pushOut, toWorld, fmtMoney, fmtDur } from './util.js';
import { buildGraph, dijkstra, chain, nearestNode, nodesToPts, onPavement, edgeBetween } from './graph.js';
import { nid, objById, vehById, runways, stands, buildings, obbOf, highestTier, parcelAt } from './world.js';
import * as WX from './weather.js';
import { ensureGoals, goalTick, patienceFor, flightMood, recordMood, pickPilot, isReady, doBags, doPush, doRespond, hazards, clearHazard, inspectTick, specialKind } from './jobs.js';

// ---------------------------------------------------------------- feed / events / money / xp
const cool = new Map();
export function onceEvery(S, key, sec) {
  const k = S.code + key, now = S.simTime;
  const last = cool.get(k);
  if (last !== undefined && now - last < sec * 1000 && now >= last) return false;
  cool.set(k, now); return true;
}
export function feed(S, kind, text, imp = false, by = null, fid = null) {
  // A5: never log the same line twice in a row within a few seconds (double commits, repeated rebuilds)
  const last = S.feed[S.feed.length - 1];
  if (last && last.text === text && last.by === by && Math.abs((S.lastTick || Date.now()) - (last.rt || 0)) < 4000) return last;
  const e = { t: S.simTime, rt: S.lastTick || Date.now(), kind, text, imp, by };
  if (fid) e.fid = fid;   // A3: feed/toast entries about a plane can open its fix options
  S.feed.push(e);
  if (S.feed.length > 300) S.feed.splice(0, S.feed.length - 300);
  emit(S, { type: 'feed', e });
  return e;
}
export function emit(S, ev) { if (!S._events) Object.defineProperty(S, '_events', { value: [], writable: true, enumerable: false }); S._events.push(ev); }
// update 15: keep the wallet in whole cents so float dust (10909.99315…) never shows up in saves or tests
const cents = (x) => Math.round(x * 100) / 100;
export function earn(S, amt, why) {
  amt = cents((+amt || 0) * INCOME_MULT);   // update 31: every source of income pays double, applied here and only here
  S.stats.income += amt;
  if (why) { const by = S.stats.by || (S.stats.by = {}); by[why] = (by[why] || 0) + amt; }   // update 9: where the money comes from
  if (!S.testMode) S.wallet = cents(S.wallet + amt);
  return amt;
}
// update 31: cash that is not income (the level-up bonus): never multiplied
export function grant(S, amt, why) {
  S.stats.bonus = (S.stats.bonus || 0) + amt;
  if (why) { const by = S.stats.by || (S.stats.by = {}); by[why] = (by[why] || 0) + amt; }
  if (!S.testMode) S.wallet = cents(S.wallet + amt);
  return amt;
}
// update 31: +$5,000 for every level the airport has reached that has not been paid yet (S.levelBonusPaidTo). Idempotent: the host
// is the only one running it, the co-op guest just receives the new wallet in the next snapshot.
export function payLevelBonus(S) {
  if (!Number.isFinite(S.levelBonusPaidTo)) S.levelBonusPaidTo = 1;
  const n = Math.max(0, (S.level | 0) - S.levelBonusPaidTo);
  S.levelBonusPaidTo = Math.max(S.levelBonusPaidTo, S.level | 0);
  if (!n || S.testMode) return 0;
  return grant(S, n * LEVEL_UP_BONUS, 'levelbonus');
}
export function spend(S, amt, why) {
  S.stats.spent += amt; if (!S.testMode) S.wallet = cents(S.wallet - amt);
  if (why) { const c = S.stats.cost || (S.stats.cost = {}); c[why] = (c[why] || 0) + amt; }   // update 10: what the money went on (fuel)
}
export function levelFor(xp) { let l = 1; for (let i = 1; i <= MAX_LEVEL; i++) if (xp >= LEVEL_XP[i]) l = i; return l; }
export function addXP(S, n, why) {
  if (!n) return;
  S.xp += n;
  const nl = levelFor(S.xp);
  if (nl > S.level) {
    const oldTier = skylineTier(S.level);
    S.level = nl;
    if (skylineTier(nl) > oldTier) feed(S, 'info', ['', '🏙️ Bellwater is growing: new mid-rise blocks and town lots are going up along the waterfront.', '🏙️ Bellwater keeps growing: taller towers now fill the downtown skyline.', '🏙️ Bellwater has a real skyline now: skyscrapers downtown and new neighbourhoods around the field!'][skylineTier(nl)], true);
    const bonus = payLevelBonus(S);   // update 31: +$5,000 per level gained
    feed(S, 'level', `Airport level ${nl}! ${S.testMode ? '' : `New unlocks are ready.${bonus ? ` Level-up bonus: +${fmtMoney(bonus)}.` : ''}`}`.trim(), true);
    emit(S, { type: 'levelup', level: nl, bonus });
  }
}

// ---------------------------------------------------------------- graph cache
let G = { key: null, g: null };
export function getGraph(S) {
  const key = S.code + ':' + S.ver.layout;
  if (G.key !== key) {
    const g = buildGraph(S);
    g.allStands = new Set(stands(S).map(s => s.id));
    G = { key, g };
  }
  return G.g;
}

// ---------------------------------------------------------------- runway helpers
export function rwyLen(r) { return Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z); }
export function rwyEnds(r) {
  const L = rwyLen(r), dx = (r.b.x - r.a.x) / L, dz = (r.b.z - r.a.z) / L;
  const hA = compassOf(dx, dz), hB = (hA + 180) % 360;
  return [
    { key: 'a', thr: r.a, far: r.b, dx, dz, hdg: hA, num: (r.des && r.des.a) || rwyNum(hA), L },
    { key: 'b', thr: r.b, far: r.a, dx: -dx, dz: -dz, hdg: hB, num: (r.des && r.des.b) || rwyNum(hB), L },
  ];
}
export function rwyName(r) { const e = rwyEnds(r); const n = [e[0].num, e[1].num].sort(); return `${n[0]}/${n[1]}`; }
export function snowAvg(r) { return r.snow ? r.snow.reduce((a, b) => a + b, 0) / r.snow.length : 0; }

// Is this runway end usable right now for class cls? op = 'arr'|'dep'
export function rwyStatus(S, r, end, cls, op = 'arr') {
  const E = typeof end === 'string' ? rwyEnds(r).find(e => e.key === end) : end;
  if (cls && E.L < AC[cls].need) return { open: false, why: `${AC[cls].name} needs a longer runway than RWY ${E.num}`, kind: 'length' };
  if (cls && (r.wr || 2) < REQ_WIDTH[cls].rwy) return { open: false, why: `${AC[cls].name} needs a ${['', 'narrow', 'standard', 'wide'][REQ_WIDTH[cls].rwy]} runway (RWY ${E.num} is ${['', 'narrow', 'standard', 'wide'][r.wr || 2]})`, kind: 'length' };
  if (WX.stormActive(S)) return { open: false, why: 'Thunderstorm overhead: ground stop', kind: 'wx' };
  if (op === 'arr' && WX.lowVis(S) && !(r.ils && r.ils[E.key])) {
    // update 10: PAPI + approach lights are enough for low clouds (fog still needs an ILS)
    const lights = r.apl && r.apl[E.key] && WX.current(S).kind === 'lowcloud';
    if (!lights) return { open: false, why: `${WX.weatherLabel(WX.current(S))}: RWY ${E.num} has no ${WX.current(S).kind === 'lowcloud' ? 'approach lights or ILS' : 'ILS'}`, kind: 'wx' };
  }
  if (cls) {
    const wc = WX.windComponents(S, E.hdg);
    if (wc.cross > WX.crosswindLimit(cls)) return { open: false, why: `Crosswind ${Math.round(wc.cross)} kt on RWY ${E.num}`, kind: 'wx' };
  }
  if (snowAvg(r) > 0.45) return { open: false, why: `Snow on RWY ${rwyName(r)}: needs plowing`, kind: 'snow' };
  if (r.hazard) return { open: false, why: r.hazard.kind === 'fod' ? `Debris on RWY ${rwyName(r)}` : `Birds on RWY ${rwyName(r)}`, kind: 'hazard' };
  if (r.broken && WX.nightFactor(S) > 0.5) return { open: false, why: `RWY ${rwyName(r)} edge lights out (night)`, kind: 'broken' };
  return { open: true };
}

// ---------------------------------------------------------------- flights
function callsign(S, airline) {
  if (airline) return AIRLINES[airline].code + ' ' + Math.floor(rr(S, 101, 989));
  const L = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  return 'N' + Math.floor(rr(S, 100, 999)) + L[Math.floor(rnd(S) * L.length)] + L[Math.floor(rnd(S) * L.length)];
}
function freeStands(S, cls) {
  const need = AC[cls].size;
  return stands(S).filter(s => !S.standOcc[s.id] && s.size >= need).sort((a, b) => (a.size - b.size) || ((b.gate ? 1 : 0) - (a.gate ? 1 : 0)) * (cls === 'ga' ? -1 : 1) || ((b.fill || 0) - (a.fill || 0)));   // update 28: GA ramps fill back to front
}
import { introTick, introBlocks, introOn } from './intro.js';
import { CREW_OF, crewPost, doorOf, walkLeg, crewHopOut } from './crew.js';   // update 28: visible crew workers
import { prepTick, weatherBeat } from './prep.js';
import { cozyTick, cozyParked, cozyHold } from './cozy.js';
import { landTick, boardShare, expectedShare, hwyZ } from './landside.js';
import { occMap, ckey, CELL } from './blocks.js';
import { interiorTick, shopSpend, offlineShopRate, buildingOf, roomBase, collideRoom } from './interior.js';
const LS_H = { earn: (...a) => earn(...a), feed: (...a) => feed(...a) };
// update 25: helpers for sim/u25.js (no import cycle)
const U_H = { earn: (...a) => earn(...a), spend: (...a) => spend(...a), feed: (...a) => feed(...a), addXP: (...a) => addXP(...a), emit: (...a) => emit(...a), onceEvery: (...a) => onceEvery(...a), spawnFlight: (...a) => spawnFlight(...a), freeGA: () => 0,
  freeStands: () => 0, inbound: () => 0, rwyOk: () => false, airlineName: (k) => (AIRLINES[k] ? AIRLINES[k].name : 'The airline'), rwyName: (r) => rwyName(r) };   // update 26: + stands / runway checks for freighters
export function u25Helpers() { return U_H; }
const IN_H = { earn: (...a) => earn(...a), feed: (...a) => feed(...a), addXP: (...a) => addXP(...a), emit: (...a) => emit(...a) };   // update 19
const INTRO_H = { feed: (...a) => feed(...a), emit: (...a) => emit(...a), spend: (...a) => spend(...a), addXP: (...a) => addXP(...a), spawnFlight: (...a) => spawnFlight(...a), earn: (...a) => earn(...a), nid: (...a) => nid(...a), placeNear: (...a) => placeNear(...a) };
// update 10: the tutorial's first plane appears on final, ~156 units out, so the whole landing happens near the strip.
// It is flagged here and placed the moment its landing plan (and so its runway end) is known.
function placeNear(S, f) { f.snapNear = true; }
function snapToFinal(S, f, rwy, dist = 180) {   // update 12: 180 out and a slower final: the first landing takes ~10 s
  const E = rwyEnds(rwy).find(e => e.key === f.plan.end); if (!E) return;
  f.x = E.thr.x - E.dx * dist; f.z = E.thr.z - E.dz * dist; f.y = 24; f.yaw = yawOf(E.dx, E.dz); f.spd = AC[f.cls].app; f.slowFinal = 0.85;
}
export function introHelpers() { return INTRO_H; }
export function spawnFlight(S, cls, airline = null, special = undefined) {
  const ang = rnd(S) * Math.PI * 2;
  if (special === undefined) special = specialKind(S);
  if (special === 'vip' && !stands(S).some(s => s.size >= 3)) special = null;
  const hol = isHolidayRush(S);
  if (!special && hol && cls !== 'ga' && rnd(S) < U33.holiday.charterChance) special = 'charter';
  if (!special && hol && stands(S).some(st => st.size >= 3) && rnd(S) < U33.holiday.vipChance * 0.35) special = 'vip';
  if (special === 'vip') { cls = 'jet'; airline = null; }
  const f = {
    id: nid(S, 'f'), cls, airline, call: callsign(S, airline),
    from: airline ? pick(S, AIRLINES[airline].dests) : pick(S, GA_ORIGINS),
    phase: 'inbound', x: fieldCentre(S).x + Math.cos(ang) * 340, y: 55, z: fieldCentre(S).z + Math.sin(ang) * 340, yaw: 0, pitch: 0, roll: 0, spd: AC[cls].app,
    paxN: cls === 'ga' ? 0 : Math.round(rr(S, [0, 0, 16, 90, 220][AC[cls].size] * 0.8, [0, 0, 30, 140, 330][AC[cls].size]) * (hol ? U33.holiday.paxMult : 1)),
    t: 0, delay: 0, holdT: 0, wait: 0, needsFuel: cls === 'ga' ? rnd(S) < 0.8 : true, fueled: false, bags: cls === 'ga', msgs: {},
    plan: null, path: null, pi: 0, tryT: 0,
  };
  f.yaw = yawOf(-f.x, -f.z);
  f.special = special || null;
  if (airline && S.arc && S.arc.step !== 'done' && !S.firstPay && !S.flights.some(o => o.arcFirst)) f.arcFirst = true;   // update 11: the coached first turnaround
  if (special === 'vip') { f.call = 'VIP ' + Math.floor(rr(S, 10, 99)); f.from = pick(S, ['Meridian City', 'Summit City', 'Harbor Point']); }
  else if (special === 'medevac') { f.call = 'MEDIC ' + Math.floor(rr(S, 2, 40)); f.from = pick(S, ['Granite Falls', 'Willow Creek', 'Cedar Bay']); }
  else if (cls === 'ga') {
    const pi = pickPilot(S);
    if (pi >= 0) {
      const P = S.pilots[pi];
      f.pilot = pi; f.call = P.tail;
      if (P.student && !P.soloDone && rnd(S) < 0.5) { f.story = 'solo'; f.from = 'Bellwater Flight School'; }
      else if (rnd(S) < 0.03) f.story = 'proposal';
    }
  }
  if (S.vehicles.some(v => v.type === 'fire') && rnd(S) < 0.03) f.emergency = { responded: false, t: 0 };
  S.flights.push(f);
  S.stats.flightsSeen++;
  return f;
}

const ROLL = { ga: 28, regional: 48, jet: 72, heavy: 110 };
const LIFT = { ga: 40, regional: 62, jet: 92, heavy: 130 };

function tryClear(S, f, g) {
  const cls = f.cls;
  const free = freeStands(S, cls).filter(s => g.standNodes[s.id]);
  if (!free.length) return { why: `No free ${['', 'tie-down', 'ramp stand', 'jet gate', 'widebody gate'][AC[cls].size]} for a ${AC[cls].name}`, kind: 'stand' };
  let lastWhy = null;
  const ends = [];
  for (const r of runways(S)) for (const E of rwyEnds(r)) {
    const st = rwyStatus(S, r, E, cls, 'arr');
    if (!st.open) { if (!lastWhy || st.kind !== 'length') lastWhy = st; continue; }
    const busy = S.flights.filter(o => o !== f && o.plan && o.plan.rwy === r.id).length;
    ends.push({ r, E, score: WX.windComponents(S, E.hdg).head - busy * 6 });
  }
  if (!ends.length) return lastWhy || { why: 'No runway long enough', kind: 'length' };
  ends.sort((a, b) => b.score - a.score);
  // prefer gates for airlines, tie-downs for GA (already sorted)
  for (const s of free.slice(0, 8)) {
    const res = dijkstra(g, g.standNodes[s.id].park, new Set([s.id]), REQ_WIDTH[cls].twy);
    for (const { r, E } of ends) {
      const list = (g.runwayNodes[r.id] || []).map(n => ({ node: n.node, along: (E.key === 'a' ? n.t : 1 - n.t) * E.L }))
        .sort((a, b) => a.along - b.along);
      const minRoll = Math.min(ROLL[cls] + 10, E.L * 0.85);
      let exit = list.find(n => n.along >= minRoll && isFinite(res.dist[n.node]));
      if (!exit) exit = list.slice().reverse().find(n => n.along >= 20 && isFinite(res.dist[n.node]));
      if (!exit) continue;
      const ids = chain(res, exit.node);
      return { plan: { rwy: r.id, end: E.key, stand: s.id, exitNode: exit.node, exitAlong: exit.along, path: nodesToPts(g, ids) } };
    }
  }
  // explain whether width is the problem
  const s0 = free[0], any = dijkstra(g, g.standNodes[s0.id].park, new Set([s0.id]));
  if (ends.some(({ r }) => (g.runwayNodes[r.id] || []).some(n => isFinite(any.dist[n.node]))) && REQ_WIDTH[cls].twy > 1)
    return { why: `${AC[cls].name} needs ${['', 'narrow', 'standard', 'wide'][REQ_WIDTH[cls].twy]} or wider taxiways all the way to the stand`, kind: 'route' };
  return { why: `No taxi route from a runway to a free stand`, kind: 'route' };
}

function tryDepart(S, f, g, src = null, avoid = null) {
  const sn = g.standNodes[f.plan.stand];
  if (!sn && src === null) return { why: 'Stand removed', kind: 'route' };
  const mw = REQ_WIDTH[f.cls].twy;
  const pen = corPen(S, f);
  const res = src !== null ? dijkstra(g, src, null, mw, avoid, pen) : dijkstra(g, sn.park, new Set([f.plan.stand]), mw, avoid, pen);
  let lastWhy = null;
  const opts = [];
  for (const r of runways(S)) for (const E of rwyEnds(r)) {
    const st = rwyStatus(S, r, E, f.cls, 'dep');
    if (!st.open) { lastWhy = st; continue; }
    const nodes = g.runwayNodes[r.id];
    if (!nodes) continue;
    const endNode = E.key === 'a' ? nodes[0].node : nodes[nodes.length - 1].node;
    if (!isFinite(res.dist[endNode])) { lastWhy = { why: `No taxi route to RWY ${E.num}`, kind: 'route' }; continue; }
    opts.push({ r, E, endNode, score: WX.windComponents(S, E.hdg).head * 3 - res.dist[endNode] * 0.05 });
  }
  if (!opts.length) return lastWhy || { why: 'No runway', kind: 'route' };
  opts.sort((a, b) => b.score - a.score);
  const o = opts[0];
  const ids = chain(res, o.endNode).reverse();
  return { rwy: o.r.id, end: o.E.key, path: nodesToPts(g, ids) };
}

// B3: traffic flies in and out around the middle of the runways you've built (the map is big now)
const FC = { key: null, c: { x: 0, z: 0 } };
export function fieldCentre(S) {
  const k = S.code + ':' + (S.ver && S.ver.layout);
  if (FC.key === k) return FC.c;
  const rw = S.objects.filter(o => o.type === 'runway');
  FC.key = k; FC.c = rw.length ? { x: rw.reduce((a, r) => a + (r.a.x + r.b.x) / 2, 0) / rw.length, z: rw.reduce((a, r) => a + (r.a.z + r.b.z) / 2, 0) / rw.length } : { x: 0, z: 0 };
  return FC.c;
}
const GROUND = new Set(['rollout', 'taxiIn', 'taxiOut', 'pushback', 'holdShort', 'lineup', 'towed']);
// physical spacing check (backs up the node reservations)
function blockedAhead(S, f, fwdYaw) {
  const fx = Math.sin(fwdYaw), fz = Math.cos(fwdYaw);
  for (const o of S.flights) {
    if (o === f || !GROUND.has(o.phase) || o.phase === 'rollout') continue;
    const dx = o.x - f.x, dz = o.z - f.z, d = Math.hypot(dx, dz);
    const need = (AC[f.cls].rad + AC[o.cls].rad) * 0.8 + 2;
    if (d < need && d > 0.01 && (dx * fx + dz * fz) / d > 0.55) return o;
  }
  return null;
}

// Node reservations: a plane may only move toward a graph node it holds; nodes are released once its tail is clear.
const CLAIMS = { key: null, map: new Map() };
function claims(S) { const k = S.code + ':' + S.ver.layout; if (CLAIMS.key !== k) { CLAIMS.key = k; CLAIMS.map = new Map(); for (const f of S.flights) f.held = []; } return CLAIMS.map; }
function claimNode(S, f, n) {
  const M = claims(S), o = M.get(n);
  if (o && o !== f.id && S.flights.some(x => x.id === o)) return o;
  M.set(n, f.id);
  if (!f.held) f.held = [];
  if (!f.held.includes(n)) f.held.push(n);
  return null;
}
export function releaseClaims(S, f, keep = []) {
  const M = claims(S);
  for (const n of f.held || []) if (!keep.includes(n) && M.get(n) === f.id) M.delete(n);
  f.held = (f.held || []).filter(n => keep.includes(n));
}
function pruneClaims(S, f, g) {
  if (!f.held || !f.held.length) return;
  const M = claims(S), rad = AC[f.cls].rad, tgt = f.path && f.path[f.pi];
  f.held = f.held.filter(n => {
    const nd = g.nodes[n];
    if (!nd) { M.delete(n); return false; }
    if (tgt && tgt.n === n) return true;
    if (Math.hypot(nd.x - f.x, nd.z - f.z) <= rad + 3) return true;
    if (M.get(n) === f.id) M.delete(n);
    return false;
  });
}
export function claimOwner(S, n) { return claims(S).get(n); }

// ---- A2: corridor locks. A corridor is a single-lane stretch between junctions; traffic in it flows one way at a time.
// A plane locks every corridor on its remaining route (all or nothing) before it moves, so two planes can never
// meet nose to nose between junctions. Same-direction traffic shares a corridor (node claims keep the spacing).
const CORS = { key: null, map: new Map(), acq: new WeakMap() };
const COR_PH = new Set(['taxiIn', 'taxiOut', 'holdShort', 'pushback', 'towed']);
function corMap(S) {
  claims(S);
  if (CORS.key !== CLAIMS.key) { CORS.key = CLAIMS.key; CORS.map = new Map(); CORS.acq = new WeakMap(); for (const f of S.flights) f.cors = []; }
  return CORS.map;
}
function pathCors(g, path, from) {
  const out = [];
  for (let i = Math.max(1, from); i < path.length; i++) {
    const a = path[i - 1].n, b = path[i].n;
    if (a === undefined || b === undefined || !g.nodes[a] || !g.nodes[b]) continue;
    const e = edgeBetween(g, a, b);
    if (!e || e.cor === undefined) continue;
    const c = g.cors[e.cor], dir = c.idx.get(b) > c.idx.get(a) ? 1 : -1;
    if (!out.length || out[out.length - 1].cid !== e.cor) out.push({ cid: e.cor, dir });
  }
  return out;
}
const liveGround = (S, id) => S.flights.find(x => x.id === id && COR_PH.has(x.phase));
// who (if anyone) holds a corridor on this route in the opposite direction
function corConflict(S, f, need) {
  const M = corMap(S);
  for (const { cid, dir } of need) {
    const L = M.get(cid);
    if (!L || L.dir === dir) continue;
    for (const id of L.ids) { if (id === f.id) continue; const o = liveGround(S, id); if (o) return o; }
  }
  return null;
}
function corAcquire(S, f, g) {
  const need = pathCors(g, f.path, f.pi);
  const o = corConflict(S, f, need);
  if (o) return o;
  corRelease(S, f);
  const M = corMap(S);
  for (const { cid, dir } of need) {
    let L = M.get(cid);
    if (!L || L.dir !== dir) { L = { dir, ids: new Set() }; M.set(cid, L); }
    L.ids.add(f.id); f.cors.push(cid);
  }
  CORS.acq.set(f.path, true);
  return null;
}
export function corRelease(S, f, keep = null) {
  const M = corMap(S);
  f.cors = (f.cors || []).filter(cid => {
    if (keep && keep.has(cid)) return true;
    const L = M.get(cid);
    if (L) { L.ids.delete(f.id); if (!L.ids.size) M.delete(cid); }
    return false;
  });
}
// routing cost: steer around corridors other planes are using
function corPen(S, f) {
  const M = corMap(S);
  return (e) => { if (e.cor === undefined) return 0; const L = M.get(e.cor); if (!L) return 0; for (const id of L.ids) if (id !== f.id && liveGround(S, id)) return 160; return 0; };
}

// A2 auto-recovery: the FBO tug pulls a stuck plane clear onto a free stand (never onto another plane)
export function autoTow(S, f, g) {
  g = g || getGraph(S);
  const st = freeStands(S, f.cls).find(s => g.standNodes[s.id] && !S.flights.some(o => o !== f && Math.hypot(o.x - s.b.x, o.z - s.b.z) < AC[o.cls].rad + AC[f.cls].rad));
  if (!st) return false;
  releaseClaims(S, f); corRelease(S, f);
  if (f.crossing && S.rwyLock[f.crossing] === f.id) delete S.rwyLock[f.crossing];
  for (const k in S.rwyLock) if (S.rwyLock[k] === f.id) delete S.rwyLock[k];
  f.crossing = null;
  if (f.plan && f.plan.stand && S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
  const wasDep = f.phase === 'taxiOut' || f.phase === 'holdShort';
  f.plan = { ...(f.plan || {}), stand: st.id };
  S.standOcc[st.id] = f.id;
  f.x = st.b.x; f.z = st.b.z; f.y = 0; f.yaw = Number.isFinite(st.pyaw) ? st.pyaw : yawOf(st.b.x - st.a.x, st.b.z - st.a.z); f.spd = 0; f.parkYaw = Number.isFinite(st.pyaw) ? st.pyaw : undefined;
  f.path = null; f.pi = 0; f.stuck = false; f.stuckT = 0; f.wait = 0; f.dep = null; f.req = false; f.cleared = false;
  f.phase = 'parked'; f.waitT = 0;
  if (wasDep) { f.stay = 25 + rnd(S) * 30; f.depT = 0; f.pushReady = false; }
  else { const [a, b] = AC[f.cls].stay; f.stay = rr(S, a, b); f.needsPush = f.cls !== 'ga'; if (f.cls === 'ga') emit(S, { type: 'gaParked', fid: f.id }); }
  feed(S, 'jam', `🚜 The FBO tug towed ${f.call} to ${st.label || 'a free stand'} to clear the jam.`, true, null, f.id);
  return true;
}

function canEnterRunway(S, rid, f) {
  if (S.rwyLock[rid] && S.rwyLock[rid] !== f.id) return false;
  if (S.flights.some(o => o !== f && o.plan && o.plan.rwy === rid && ((o.phase === 'approach' && o.leg === 2 && Math.hypot(o.x - f.x, o.z - f.z) < 160) || o.phase === 'rollout'))) return false;
  if (S.flights.some(o => o !== f && o.dep && o.dep.rwy === rid && ['lineup', 'takeoff'].includes(o.phase))) return false;
  return true;
}

// returns true when the path is finished, 'hold' when a departure reached its hold-short line
function followPath(S, f, dt, speed, reverse = false) {
  if (!f.path || f.pi >= f.path.length) return true;
  const g = getGraph(S);
  const A = AC[f.cls];
  pruneClaims(S, f, g);
  corMap(S);
  let corBlock = null;
  if (!CORS.acq.get(f.path)) corBlock = corAcquire(S, f, g);
  else if (f.cors && f.cors.length) corRelease(S, f, new Set(pathCors(g, f.path, f.pi).map(c => c.cid)));
  const tgt = f.path[f.pi], prev = f.path[f.pi - 1];
  const dx = tgt.x - f.x, dz = tgt.z - f.z, d = Math.hypot(dx, dz);
  const moveYaw = d > 0.01 ? yawOf(dx, dz) : f.yaw;
  const tn = tgt.n !== undefined ? g.nodes[tgt.n] : null, pn = prev && prev.n !== undefined ? g.nodes[prev.n] : null;
  let stopAt = -1, why = null, blocker = null;
  // 1) runway entry: stop at the hold-short line; one aircraft on a runway at a time
  if (f.crossing && (!tn || tn.rwy !== f.crossing) && (!pn || pn.rwy !== f.crossing)) {
    if (S.rwyLock[f.crossing] === f.id) delete S.rwyLock[f.crossing];
    f.crossing = null;
  }
  if (tn && tn.rwy && !(pn && pn.rwy === tn.rwy) && f.crossing !== tn.rwy) {
    const r = objById(S, tn.rwy);
    const holdD = (r ? r.w / 2 : 4.5) + 2 + A.rad * 0.9;
    const restOnRwy = f.path.slice(f.pi).every(q => q.n !== undefined && g.nodes[q.n] && g.nodes[q.n].rwy === tn.rwy);
    if (f.phase === 'taxiOut' && restOnRwy && f.dep && f.dep.rwy === tn.rwy) {
      if (d <= holdD + 0.3) { f.wait = 0; return 'hold'; }
      stopAt = holdD; why = 'hold';
    } else if (canEnterRunway(S, tn.rwy, f)) { S.rwyLock[tn.rwy] = f.id; f.crossing = tn.rwy; }
    else { stopAt = holdD; why = 'rwy'; }
  }
  // 2a) corridor lock: wait here (at the junction) until the single-lane stretch ahead is free of opposing traffic
  if (corBlock) { stopAt = d; why = 'cor'; blocker = corBlock; }
  // 2) node reservation (yield at junctions, no head-on overlap)
  if (stopAt < 0 && tn) {
    const o = claimNode(S, f, tgt.n);
    if (o) { stopAt = A.rad + 3; why = 'node'; blocker = S.flights.find(x => x.id === o); }
  }
  // 3) physical spacing to whatever is ahead
  if (stopAt < 0) {
    const b = blockedAhead(S, f, moveYaw);
    // a plane that is itself waiting for a node we hold gives way to us, so it can't block us
    let yields = b && b.path && b.path[b.pi] && b.path[b.pi].n !== undefined && claimOwner(S, b.path[b.pi].n) === f.id && (b.wait || 0) > 0.5;
    // mutual "you first" standoff: the plane heading more directly away from the other goes first
    if (b && !yields && b.blockBy === f.id && b.mvYaw !== undefined) {
      const al = (yaw, p, q) => { const vx = q.x - p.x, vz = q.z - p.z, l = Math.hypot(vx, vz) || 1; return (Math.sin(yaw) * vx + Math.cos(yaw) * vz) / l; };
      const af = al(moveYaw, f, b), ab = al(b.mvYaw, b, f);
      yields = af < ab - 0.05 || (Math.abs(af - ab) <= 0.05 && f.id < b.id);
    }
    if (b && !yields) { stopAt = d; why = 'ahead'; blocker = b; }
  }
  f.blockBy = why === 'ahead' && blocker ? blocker.id : null; f.mvYaw = moveYaw;
  if (stopAt >= 0 && d <= stopAt + 0.3) {
    f.wait += dt; f.delay += dt;
    if (why === 'node' || why === 'ahead' || why === 'cor') {
      f.stuckT = (f.stuckT || 0) + dt;
      if (f.stuckT > 20 && !f.stuck) {
        f.stuck = true;
        if (!f.msgs.stuck && (f.msgs.stuck = true)) feed(S, 'jam', `🚧 ${f.call} is stuck on the taxiway${blocker ? ' (waiting for ' + blocker.call + ')' : ''}. Tap it to Reroute, Send it to a free stand, or Tow it.`, true, null, f.id);
      }
      // A2 auto-recovery: try a new route at ~30 s; if that fails, the plane that can best give way is towed clear
      f.autoT = (f.autoT || 0) - dt;
      if (f.stuckT > 30 && f.autoT <= 0) {
        f.autoT = 8;
        const r = reroute(S, f, f.phase === 'taxiIn');
        if (r.ok) { if (!f.msgs.autoRe && (f.msgs.autoRe = true)) feed(S, 'jam', `↪️ ${f.call} found another way round.`, false, null, f.id); return false; }
        if (f.stuckT > 38) {
          // prefer pulling a departure back (it can try again later) over an arrival
          const dep = (x) => x && (x.phase === 'taxiOut' || x.phase === 'holdShort');
          const victim = blocker && dep(blocker) && !dep(f) && blocker.stuck ? blocker : f;
          if (autoTow(S, victim, g)) return false;
        }
      }
      if (f.stuckT > 240) { releaseFlight(S, f); f.phase = 'departed'; S.stats.departures++; recordMood(S, f, 0.2); feed(S, 'jam', `The FBO towed ${f.call} off the field to end the gridlock (no free stand to park it on).`, false); }
    }
    return false;
  }
  f.stuckT = 0; f.stuck = false;
  f.wait = Math.max(0, f.wait - dt * 0.5);
  let sp = speed;
  if (f.pi + 1 < f.path.length && d < 6) {
    const n = f.path[f.pi + 1];
    const turn = Math.abs(angDiff(moveYaw, yawOf(n.x - tgt.x, n.z - tgt.z)));
    sp *= clamp(1 - turn / Math.PI * 1.2, 0.35, 1);
  }
  let step = sp * dt;
  if (stopAt >= 0) step = Math.min(step, d - stopAt);
  if (step >= d) { f.x = tgt.x; f.z = tgt.z; f.pi++; }
  else { f.x += dx / d * step; f.z += dz / d * step; }
  if (!reverse && d > 0.2) f.yaw = turnTo(f.yaw, moveYaw, dt * 2.6);
  return f.pi >= f.path.length;
}

// update 29: route a pad-de-iced departure via the De-icing Pad. Uses the departure path when it already passes the node in front
// of a pad; otherwise stand -> pad node, then pad node -> runway (the plane turns round on the pad), when that adds at most
// U29.detour of taxiing and never runs one corridor both ways. Returns { k (index of the pad node in d.path), n, pid } or null.
function padPlan(S, f, g, d) {
  const pads = S.objects.filter(o => o.type === 'building' && o.kind === 'deicepad');
  if (!pads.length || !d.path || d.path.length < 2) return null;
  const sn = g.standNodes[f.plan.stand]; if (!sn) return null;
  const len = (p) => { let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z); return L; };
  const L0 = len(d.path);
  let best = null;
  for (const o of pads) {
    if (padBusy(S, o.id, f)) continue;
    const mk = 'u29m:' + o.id; let n = g[mk];
    if (n === undefined) { n = padMouth(g, o); g[mk] = n; }
    if (n < 0) continue;
    const k = d.path.findIndex((q, i) => i >= 1 && q.n === n);
    if (k >= 1) { best = { k, n, pid: o.id, path: d.path, L: L0 }; break; }
    const mw = REQ_WIDTH[f.cls].twy;
    const r1 = dijkstra(g, sn.park, new Set([f.plan.stand]), mw, null, corPen(S, f));
    const ids = chain(r1, n); if (!ids) continue;
    const first = nodesToPts(g, ids.reverse());
    const second = tryDepart(S, f, g, n);
    if (!second.path || second.rwy !== d.rwy) continue;
    const path = [...first, ...second.path.slice(1)], L = len(path);
    if (L > L0 + U29.detour) continue;
    const cs = pathCors(g, path, 1).map(c => c.cid);
    if (new Set(cs).size !== cs.length) continue;   // never the same single-lane stretch twice (both ways)
    if (!best || L < best.L) best = { k: first.length - 1, n, pid: o.id, path, L };
  }
  if (!best) return null;
  d.path = best.path;
  return { k: best.k, n: best.n, pid: best.pid };
}
// update 29: on the De-icing Pad: roll in, spray (the scene draws the glycol mist), pivot to face the taxiway, wait for a gap, roll out
function deiceTick(S, f, dt, g) {
  const z = f.dz;
  if (!z || !f.path) { f.phase = 'taxiOut'; f.padDone = true; f.dz = null; return; }
  const pad = objById(S, z.pid);
  if (!pad && z.st !== 'out') z.st = 'out';
  const roll = (to, spd) => {
    const dx = to.x - f.x, dz = to.z - f.z, d = Math.hypot(dx, dz);
    if (d < 0.05) return true;
    const want = yawOf(dx, dz);
    f.yaw = turnTo(f.yaw, want, dt * 1.4);
    const al = Math.max(0.12, Math.cos(angDiff(f.yaw, want)));
    const step = Math.min(d, spd * al * Math.min(1, 0.35 + d / 4) * dt);
    f.x += dx / d * step; f.z += dz / d * step; f.spd = step / Math.max(dt, 1e-3);
    return d - step < 0.05;
  };
  if (z.st === 'in') { if (roll(padSpot(pad), U29.rollSpd)) { z.st = 'spray'; z.t0 = S.simTime; f.spd = 0; } return; }
  if (z.st === 'spray') { f.spd = 0; if ((S.simTime - z.t0) / 1000 >= sprayFor(f)) { z.st = 'turn'; z.t0 = S.simTime; } return; }
  if (z.st === 'turn') {
    const want = yawOf(z.kx - f.x, z.kz - f.z);
    f.yaw = turnTo(f.yaw, want, dt * U29.pivot);
    if (Math.abs(angDiff(f.yaw, want)) < 0.03) { f.yaw = want; z.st = 'wait'; z.wt = 0; }
    return;
  }
  if (z.st === 'wait') {
    z.wt = (z.wt || 0) + dt;
    const rad = AC[f.cls].rad, K = f.path[f.padK];
    const busy = S.flights.some(o => o !== f && GROUND.has(o.phase) && Math.hypot(o.x - z.kx, o.z - z.kz) < (rad + AC[o.cls].rad) * 0.9 + 2);
    const owner = K && K.n !== undefined ? claimOwner(S, K.n) : null;
    const cor = corConflict(S, f, pathCors(g, f.path, f.pi));
    if ((busy || (owner && owner !== f.id) || cor) && z.wt < 90) return;
    if (K && K.n !== undefined) claimNode(S, f, K.n);
    z.st = 'out'; return;
  }
  // 'out': back onto the taxiway node, then carry on along the route
  if (roll({ x: z.kx, z: z.kz }, U29.rollSpd)) {
    f.x = z.kx; f.z = z.kz; f.phase = 'taxiOut'; f.padDone = true; f.dz = null; f.wait = 0; f.stuckT = 0;
    CORS.acq.delete(f.path);   // re-lock the corridors ahead before moving on
    if (!pad) f.needReroute = true;
  }
}

// player fixes for stuck planes: new route avoiding nodes other planes hold, or a different free stand
export function reroute(S, f, toStand = false) {
  const g = getGraph(S);
  const M = claims(S);
  const avoid = new Set([...M.entries()].filter(([n, id]) => id !== f.id).map(([n]) => n));
  const start = nearestNode(g, f, 12);
  if (start < 0) return { ok: false, why: 'Not on the taxiway network' };
  avoid.delete(start);
  const mw = REQ_WIDTH[f.cls].twy;
  if (f.phase === 'taxiOut' && !toStand) {
    const d = tryDepart(S, f, g, start, avoid);
    if (!d.path) return { ok: false, why: d.why || 'No clear route' };
    if (corConflict(S, f, pathCors(g, d.path, 1))) return { ok: false, why: 'Every route is blocked by oncoming traffic' };
    f.dep = d; f.path = d.path; f.pi = 0; f.stuck = false; f.stuckT = 0;
    return { ok: true };
  }
  const want = toStand || f.phase !== 'taxiIn' ? null : f.plan && f.plan.stand;
  const cands = want ? [objById(S, want)].filter(Boolean) : freeStands(S, f.cls).filter(s => g.standNodes[s.id]).concat(f.plan && f.plan.stand ? [objById(S, f.plan.stand)].filter(Boolean) : []);
  for (const st of cands) {
    const res = dijkstra(g, g.standNodes[st.id].park, new Set([st.id]), mw, avoid, corPen(S, f));
    const ids = chain(res, start);
    if (!ids) continue;
    if (f.plan && f.plan.stand && S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
    f.plan = { ...(f.plan || {}), stand: st.id };
    S.standOcc[st.id] = f.id;
    const np = nodesToPts(g, ids);
    if (corConflict(S, f, pathCors(g, np, 1))) continue;
    f.path = np; f.pi = 0; f.stuck = false; f.stuckT = 0;
    if (f.phase === 'taxiOut' || f.phase === 'holdShort') { f.phase = 'taxiIn'; f.dep = null; f.cleared = false; f.req = false; }
    return { ok: true, stand: st.label };
  }
  return { ok: false, why: 'No clear route to a free stand right now' };
}

function releaseFlight(S, f) {
  releaseClaims(S, f); corRelease(S, f);
  if (f.crossing && S.rwyLock[f.crossing] === f.id) delete S.rwyLock[f.crossing];
  if (f.plan) {
    if (S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
    if (S.rwyLock[f.plan.rwy] === f.id) delete S.rwyLock[f.plan.rwy];
  }
  if (f.dep && S.rwyLock[f.dep.rwy] === f.id) delete S.rwyLock[f.dep.rwy];
  for (const v of S.vehicles) if (v.task && v.task.fid === f.id) { v.task = null; }
}

function recordOutcome(S, f, ontime) {
  onOutcome26(S, ontime);   // update 26: late flights fill hotel rooms
  S.stats.recent.push({ t: S.simTime, ok: ontime ? 1 : 0, a: f.airline || null });
  if (S.stats.recent.length > 60) S.stats.recent.shift();
  if (f.airline && S.contracts[f.airline]) {
    const c = S.contracts[f.airline];
    c.flights++; if (ontime) c.ontime++;
    const before = c.sat;
    c.sat = clamp(c.sat + (ontime ? 3 : -7), 0, 100);
    if (before >= 50 && c.sat < 50) feed(S, 'airline', `${AIRLINES[f.airline].name} is unhappy (on-time ${Math.round(c.ontime / c.flights * 100)}%, wants ${Math.round(AIRLINES[f.airline].ontime * 100)}%).`, true);
  }
}

function holdFix(S, f) {
  const idx = S.flights.filter(o => o.phase === 'holding').indexOf(f);
  const C = fieldCentre(S);
  return { x: C.x - 190, z: C.z + 170, r: 42, alt: 44 + Math.max(0, idx) * 7 };
}

function updateFlight(S, f, dt, g) {
  const A = acFor(f);   // update 25: a business jet has its own speeds, fees and fuel
  f.t += dt;
  if (f.cors && f.cors.length && !COR_PH.has(f.phase)) corRelease(S, f);
  const rwy = f.plan ? objById(S, f.plan.rwy) : null;
  if (f.needReroute) {
    f.needReroute = false;
    if (f.phase === 'taxiIn') {
      const sn = g.standNodes[f.plan.stand];
      const res = sn ? dijkstra(g, sn.park, new Set([f.plan.stand])) : null;
      const start = nearestNode(g, f, 8);
      const ids = res && start >= 0 ? chain(res, start) : null;
      if (ids) { f.path = nodesToPts(g, ids); f.pi = 0; }
      else if (!autoTow(S, f, g)) { f.phase = 'parked'; f.stay = 5; f.msgs.dep = false; }   // update 32: cut off by a change: the FBO tug tows it to a free stand
    } else if (f.phase === 'taxiOut') {
      const start = nearestNode(g, f, 8);
      const d = start >= 0 ? tryDepart(S, f, g, start) : {};
      if (d.path) { f.dep = d; f.path = d.path; f.pi = 0; }
      else if (!autoTow(S, f, g)) { f.phase = 'holdShort'; f.dep = f.dep || {}; f.stuck = true; }   // update 32: tow it back to a stand if it can
      if (!f.padDone && f.padK > 0) f.padK = -1;   // update 29: a new route skips the pad (the plane is still de-iced on time)
    }
  }
  if ((f.phase === 'rollout' || f.phase === 'approach') && f.plan && !rwy) { releaseFlight(S, f); f.plan = null; f.phase = f.phase === 'rollout' ? 'departed' : 'inbound'; return; }
  switch (f.phase) {
    case 'inbound':
    case 'holding': {
      f.holdT += dt;
      f.tryT -= dt;
      if (f.tryT <= 0) {
        f.tryT = 2;
        const c = tryClear(S, f, g);
        if (c.plan) {
          f.plan = c.plan; S.standOcc[c.plan.stand] = f.id;
          f.phase = 'approach'; f.leg = 0;
          if (f.snapNear) { f.snapNear = false; snapToFinal(S, f, objById(S, f.plan.rwy)); }
          if (f.holdT > 20) f.delay += f.holdT;
          return;
        }
        f.why = c.why;
        if (!f.msgs.hold && f.holdT > 6) {
          f.msgs.hold = true;
          if (onceEvery(S, 'hold:' + c.kind, 60)) feed(S, 'hold', `${f.call} holding: ${c.why}.`, c.kind === 'route' || c.kind === 'stand');
        }
      }
      if (f.holdT > LIVE.holdLimit) {
        f.phase = 'divert'; f.delay += f.holdT;
        S.stats.diverts++; S.stats.wx.diverted++;
        recordOutcome(S, f, false);
        recordMood(S, f, 0.25);
        feed(S, 'divert', `${f.call} diverted to ${f.from}. ${f.why || ''}`.trim(), f.why ? /ILS|Thunder|Crosswind|Snow|lights/.test(f.why) : false);
        return;
      }
      const H = holdFix(S, f);
      if (f.phase === 'inbound') {
        const tx = H.x + H.r, tz = H.z;
        moveAir(f, tx, H.alt, tz, A.app, dt);
        if (Math.hypot(tx - f.x, tz - f.z) < 8) { f.phase = 'holding'; f.ha = 0; }
      } else {
        f.ha = (f.ha || 0) + A.app / H.r * dt;
        const tx = H.x + Math.cos(f.ha) * H.r, tz = H.z + Math.sin(f.ha) * H.r;
        moveAir(f, tx, H.alt, tz, A.app, dt);
      }
      return;
    }
    case 'approach': {
      if (!rwy) { f.phase = 'inbound'; f.plan = null; return; }
      const E = rwyEnds(rwy).find(e => e.key === f.plan.end);
      const faf = { x: E.thr.x - E.dx * 130, z: E.thr.z - E.dz * 130, y: 22 };
      const iaf = { x: E.thr.x - E.dx * 210, z: E.thr.z - E.dz * 210, y: 32 };
      const td = { x: E.thr.x + E.dx * 10, z: E.thr.z + E.dz * 10, y: 0.2 };
      const legs = [iaf, faf, td];
      const L = legs[f.leg];
      if (f.leg === 0) {
        // skip the initial fix if we're already roughly lined up behind the FAF
        const along = (f.x - E.thr.x) * E.dx + (f.z - E.thr.z) * E.dz;
        if (along < -120 && distToSeg(f, iaf, faf) < 40) f.leg = 1;
      }
      const fin = f.leg === 2, sp = fin ? A.app * 0.7 * (f.slowFinal || 1) : A.app;
      moveAir(f, L.x, L.y, L.z, sp, dt, fin);
      const dd = Math.hypot(L.x - f.x, L.z - f.z);
      if (f.leg < 2 && dd < 9) f.leg++;
      if (fin) {
        const dThr = Math.hypot(E.thr.x - f.x, E.thr.z - f.z);
        if (dThr < 75 && !f.locked) {
          const st = rwyStatus(S, rwy, E, f.cls, 'arr');
          if ((S.rwyLock[rwy.id] && S.rwyLock[rwy.id] !== f.id) || !st.open) {
            // go around
            if (S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
            f.plan = null; f.phase = 'inbound'; f.y += 2; f.goArounds = (f.goArounds || 0) + 1;
            if (f.goArounds === 1 && onceEvery(S, 'ga', 30)) feed(S, 'hold', `${f.call} went around: ${st.open ? 'runway busy' : st.why}.`);
            return;
          }
          // update 33: wind shear go-arounds during severe storms
          const wk = WX.current(S)?.kind;
          if (!f.shearChecked && (wk === 'tstorm' || wk === 'storm') && !f.first && !f.arcFirst) {
            f.shearChecked = true;
            const shChance = wk === 'tstorm' ? 0.22 : 0.08;
            if (rnd(S) < shChance) {
              if (S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
              f.plan = null; f.phase = 'inbound'; f.y = Math.max(f.y + 4, 24); f.goArounds = (f.goArounds || 0) + 1;
              if (onceEvery(S, 'shear', 20)) feed(S, 'weather', `💨 Wind shear! ${f.call} is going around to try again.`, true, null, f.id);
              return;
            }
          }
          S.rwyLock[rwy.id] = f.id; f.locked = true;
        }
        if (dd < 3 || ((f.x - td.x) * E.dx + (f.z - td.z) * E.dz) > 0) {
          f.phase = 'rollout'; f.y = 0; f.pitch = 0; f.roll = 0; f.along = 10;
          const vt = A.taxi + 1;
          const dist = Math.max(10, f.plan.exitAlong - 10);
          f.decel = Math.max(1, (f.spd * f.spd - vt * vt) / (2 * dist));
          if (f.trainer && f.tng > 0) {   // update 25: a student's touch-and-go: a lesson fee, then full power again
            f.tngRun = true; f.decel = Math.min(f.decel, 2);
            earn(S, U25.school.tngFee, 'lessons'); addXP(S, U25.school.tngXP, 'lessons');
            S.stats.tng = (S.stats.tng || 0) + 1;
            return;
          }
          const cbMult = (f.airline && hasB33(S, 'crewbase')) ? (1 + U33.crewbase.payoutBonus) : 1;
          const fee = Math.round(A.fees.landing * (rwy.gravel ? 1 : 1 + PAVED_FEE_BONUS) * cbMult);   // update 10 + 33
          earn(S, fee, 'landing');
          S.stats.landings++; S.stats.wx.landed++;
        }
      }
      return;
    }
    case 'rollout': {
      const E = rwyEnds(rwy).find(e => e.key === f.plan.end);
      if (f.tngRun && f.along >= 10 + Math.min(18, E.L * 0.25)) {   // update 25: touch-and-go: back to takeoff power on the same runway
        f.tngRun = false; f.tng--; f.tngClimb = true;
        if (S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
        f.dep = { rwy: rwy.id, end: f.plan.end }; f.plan = null; f.locked = false;
        f.phase = 'takeoff'; f.t = 0;
        return;
      }
      f.spd = Math.max(A.taxi + 1, f.spd - f.decel * dt);
      f.along += f.spd * dt;
      f.x = E.thr.x + E.dx * f.along; f.z = E.thr.z + E.dz * f.along;
      f.yaw = yawOf(E.dx, E.dz);
      if (f.along >= f.plan.exitAlong - 0.5) {
        const nx = f.plan.path[1];
        if (nx && nx.n !== undefined && claimOwner(S, nx.n) && claimOwner(S, nx.n) !== f.id) {
          // planned exit is blocked: roll on to the next free exit, or stop at the end and call for help
          const alt = altExit(S, f, rwy, E, g);
          if (alt) { f.plan.exitAlong = alt.along; f.plan.path = alt.path; f.plan.exitNode = alt.node; return; }
          f.spd = Math.max(0, f.spd - 8 * dt);
          f.along = Math.min(f.along, E.L - AC[f.cls].rad);
          f.stuckT = (f.stuckT || 0) + dt;
          if (!f.stuck && f.stuckT > 20) { f.stuck = true; feed(S, 'jam', `🚧 ${f.call} can't get off RWY ${rwyName(rwy)}: every exit is blocked. Tap it to Reroute, Send it to a free stand, or Tow it.`, true, null, f.id); }
          if (f.stuckT > 30) autoTow(S, f, g);
          return;
        }
        // A2: re-plan from this exit around busy corridors; if oncoming traffic still owns the way, try a later exit
        let tp = f.plan.path;
        const sn = g.standNodes[f.plan.stand];
        if (sn) { const res = dijkstra(g, sn.park, new Set([f.plan.stand]), REQ_WIDTH[f.cls].twy, null, corPen(S, f)); const ids = chain(res, f.plan.exitNode); if (ids && ids.length > 1) tp = nodesToPts(g, ids); }
        if (corConflict(S, f, pathCors(g, tp, 1))) {
          const alt = altExit(S, f, rwy, E, g);
          if (alt && !corConflict(S, f, pathCors(g, alt.path, 1))) { f.plan.exitAlong = alt.along; f.plan.path = alt.path; f.plan.exitNode = alt.node; return; }
          f.spd = Math.max(0, f.spd - 8 * dt); f.along = Math.min(f.along, E.L - AC[f.cls].rad);
          f.stuckT = (f.stuckT || 0) + dt;
          if (f.stuckT > 30 && autoTow(S, f, g)) return;
          return;
        }
        f.plan.path = tp;
        if (S.rwyLock[rwy.id] === f.id) delete S.rwyLock[rwy.id];
        f.locked = false; f.stuckT = 0;
        f.phase = 'taxiIn'; f.path = f.plan.path; f.pi = 1; f.spd = A.taxi; f.wait = 0;
      }
      return;
    }
    case 'taxiIn': {
      const done = followPath(S, f, dt, f.towBy ? 3.5 : A.taxi * (S.weather.wet > 0.5 ? 0.85 : 1));
      if (done) {
        f.phase = 'parked';
        const [a, b] = A.stay;
        f.stay = rr(S, a, b); if (f.arcFirst) f.stay = ARC.stay; f.stay0 = f.stay;   // update 11: the terminal's passengers follow this clock; update 12: the first flight boards in ~70 s
        const st = objById(S, f.plan.stand);
        const pp = f.path[f.path.length - 2];
        if (pp) f.yaw = yawOf(f.x - pp.x, f.z - pp.z); else if (st) f.yaw = yawOf(st.b.x - st.a.x, st.b.z - st.a.z);
        // update 28: a GA ramp spot is squared up to its row (the line crew swings it round, nose to the taxilane), and the plane
        // lets go of the lane nodes behind it so the lane stays open for everyone else
        f.parkYaw = st && Number.isFinite(st.pyaw) ? st.pyaw : undefined;
        { const last = f.path[f.path.length - 1]; releaseClaims(S, f, last && last.n !== undefined ? [last.n] : []); corRelease(S, f); }
        if (f.towBy) { const tv = S.vehicles.find(v => v.id === f.towBy); f.towBy = null; if (tv && !tv.driver && !tv.parked) tv.task = { kind: 'home', pts: route(S, g, tv, tv.home), i: 0 }; }
        // update 17: only the travelers who could drive in (road + parking) board and pay the passenger fee
        const share = f.airline ? boardShare(S, f, LS_H) : 1;
        f.boardN = f.paxN ? Math.round(f.paxN * share) : 0; f.parkT = S.simTime;
        try { if (!f.arcFirst) shopSpend(S, f, IN_H); } catch (e) { }   // update 19: shops and food inside earn a little per traveler
        earn(S, A.fees.park + Math.round(A.fees.pax * share) + (f.special === 'vip' ? 5000 : f.special === 'medevac' ? 1500 : 0), 'parking');
        addXP(S, f.biz ? BIZ.xpLand : XP.landing[f.cls], 'landing');
        try { onParked(S, f, U_H); } catch (e) { }   // update 25: lessons, diner food, VIP fees, maintenance needs
        try { onParked26(S, f, U_H); } catch (e) { }   // update 26: freight fees, rental cars
        cozyParked(S, f);
        goalTick(S, 'land', null);
        f.waitT = 0; f.needsPush = f.cls !== 'ga';
        if (f.special === 'medevac') f.stay = Math.min(f.stay, 40);
        if (f.story === 'solo' && S.pilots && S.pilots[f.pilot]) { S.pilots[f.pilot].soloDone = true; feed(S, 'story', `🎓 ${S.pilots[f.pilot].name} just landed a first solo! The flight school instructors are cheering on the ramp.`, true); }
        if (f.story === 'proposal' && S.pilots && S.pilots[f.pilot]) feed(S, 'story', `💍 ${S.pilots[f.pilot].name} proposed during a sunset flight over Bellwater. The answer was yes!`, true);
        if (f.special === 'vip') feed(S, 'vip', `⭐ VIP jet ${f.call} is on the ramp: fast service pays (+$5,000). They won't wait long.`, true);
        if (f.special === 'medevac') feed(S, 'vip', `🚑 ${f.call} medevac parked: quick fuel and turn, please (+$1,500).`, true);
        if (f.cls === 'ga') emit(S, { type: 'gaParked', fid: f.id });
        feed(S, 'arrive', `${f.call} (${f.airline ? AIRLINES[f.airline].name : A.name}) from ${f.from} parked at ${st ? st.label || 'a stand' : 'a stand'}.`);
      }
      return;
    }
    case 'parked': {
      f.stay -= dt;
      if (f.parkYaw !== undefined && f.parkYaw !== null) { f.yaw = turnTo(f.yaw, f.parkYaw, dt * 1.4); if (Math.abs(angDiff(f.yaw, f.parkYaw)) < 0.002) { f.yaw = f.parkYaw; f.parkYaw = null; } }
      if (f.emergency && !f.emergency.responded) {
        f.emergency.t += dt;
        if (f.emergency.t > 90 && !f.msgs.emerg) { f.msgs.emerg = true; S.safetyHits = (S.safetyHits || 0) + 1; feed(S, 'rescue', `🚨 Nobody met ${f.call}'s emergency landing with the fire truck. Safety rating dropped.`, true); f.emergency.responded = true; f.emergency.missed = true; }
      }
      // update 12: Prairie Hop's own ramp crew covers the very first flight while it boards (bags ~25 s, fuel ~45 s after parking)
      if (f.arcFirst && !f.gaveUp) {
        const el = (f.stay0 || 0) - f.stay;
        if (!f.bags && el > ARC.bagsAt) { f.bags = true; feed(S, 'bags', `${AIRLINES[f.airline].name}'s ramp crew loaded ${f.call}'s bags this once.`, true); }
        if (f.needsFuel && !f.fueled && el > ARC.fuelAt) {
          f.fueled = true; f.crewFuel = true;
          const m = inc(AC[f.cls].fuel) - (AC[f.cls].fuelCost || 0);
          if (S.crewArc) S.crewArc.missed = (S.crewArc.missed || 0) + m;
          feed(S, 'fuel', `${f.call} was fuelled by ${AIRLINES[f.airline].name}'s own truck this once, so you missed ${fmtMoney(m)} of fuel sales.`, true);
        }
      }
      if (f.stay > 0) return;
      const P = patienceFor(f);
      const pending = !f.gaveUp && ((f.needsFuel && !f.fueled) || !f.bags || mxBlocks(f));   // update 25: a squawk keeps it on the ground
      if (pending) {
        f.waitT += dt; f.delay += dt;
        const forWhat = f.needsFuel && !f.fueled ? 'fuel' : !f.bags ? 'bags' : 'a mechanic';
        if (f.waitT > P && !f.msgs.impatient) { f.msgs.impatient = true; if (onceEvery(S, 'imp', 45)) feed(S, 'hold', `😠 ${f.call} is getting impatient waiting for ${forWhat}.`, true); }
        if (f.waitT < P * 2) return;
        f.gaveUp = true;
        if (mxBlocks(f)) { f.mx.done = true; f.mx.lost = true; f.mxBy = null; }
        feed(S, 'fuel', `${f.call} gave up waiting and left without ${forWhat === 'fuel' ? 'fuel' : forWhat === 'bags' ? 'its bags' : 'its squawk fixed (the pilot will get it signed off elsewhere)'}. Hire help in the Crew tab when you can.`, false);
      }
      // update 26: in frost or snow the plane is de-iced first: on the De-icing Pad as it leaves (on time), or it sits out a frost delay
      if (!f.iceDone) { try { frostCheck(S, f, U_H); } catch (e) { f.iceDone = true; } }
      if (f.frostWait > 0) { f.frostWait = Math.max(0, f.frostWait - dt); f.delay += dt; return; }
      f.depT = (f.depT || 0) - dt;
      if (f.depT > 0) return;
      f.depT = 3;
      const d = tryDepart(S, f, g);
      if (!d.path) {
        f.delay += 3; f.waitT += 3;
        if (!f.msgs.dep && onceEvery(S, 'dep:' + d.kind, 60)) { f.msgs.dep = true; feed(S, 'hold', `${f.call} can't depart: ${d.why}.`, d.kind === 'route'); }
        return;
      }
      // update 29: a departure the De-icing Pad keeps on time rolls onto the pad on its way out (when the pad is close to its route)
      let pad = null; if (f.deiced === 'pad' && !f.padDone) { try { pad = padPlan(S, f, g, d); } catch (e) { pad = null; } }
      // A2: don't leave the stand into oncoming single-lane traffic; wait parked (out of everyone's way) instead
      if (corConflict(S, f, pathCors(g, d.path, 1))) { f.depT = 4; return; }
      // update 28: a plane on a GA ramp spot waits on its tie-down while the departure queue for its runway is long, so the
      // queue never backs up into the taxilanes and boxes in the spots behind it
      { const st0 = objById(S, f.plan.stand); if (st0 && st0.ramp && S.flights.filter(o => o !== f && o.dep && o.dep.rwy === d.rwy && (o.phase === 'taxiOut' || o.phase === 'holdShort' || o.phase === 'pushback')).length >= 3) { f.depT = 4; return; } }
      // keep at least one runway exit free for landing traffic: departures may only fill (exits - 1) hold points
      { const lastCor = (p) => { const c = pathCors(g, p, 1); return c.length ? c[c.length - 1].cid : -1; };
        const mine = lastCor(d.path), used = new Set();
        for (const o of S.flights) if (o !== f && o.dep && o.dep.rwy === d.rwy && (o.phase === 'taxiOut' || o.phase === 'holdShort' || o.phase === 'pushback') && o.path) used.add(lastCor(o.path));
        const exits = (g.runwayNodes[d.rwy] || []).filter(n => g.nodes[n.node].edges.some(id => g.edges[id].kind !== 'runway')).length;
        if (!used.has(mine) && used.size + 1 >= Math.max(2, exits)) { f.depT = 4; return; } }
      // a path that leaves straight ahead (drive-through stand) needs no pushback
      const p1 = d.path[1];
      const forward = p1 && (Math.sin(f.yaw) * (p1.x - f.x) + Math.cos(f.yaw) * (p1.z - f.z)) > 0.3 * Math.hypot(p1.x - f.x, p1.z - f.z);
      if (!forward && f.needsPush && !f.pushReady) {
        f.wantsTug = true;
        f.waitT += 3; f.delay += 3;
        if (f.waitT > P && !f.msgs.impatient) { f.msgs.impatient = true; if (onceEvery(S, 'imp', 45)) feed(S, 'hold', `😠 ${f.call} is ready and waiting for a pushback tug.`, true); }
        const noTugCrew = !(S.crews.tug && S.vehicles.some(v => v.type === 'tug'));
        const lent = f.arcFirst || (f.airline && S.crewArc && noTugCrew && (['bag', 'fuel', 'tug', 'watch'].includes(S.crewArc.step) || (S.tugLends || 0) < 3));   // update 14: during the crew beat and for the first few visits after it, the airline lends a tug in ~20 s
        if (f.waitT < (lent ? ARC.tugWait : P * 2.2)) return;   // update 12: the coached first turnaround borrows a tug after ~20 s
        f.pushReady = true; f.selfPush = true; if (lent && !f.arcFirst) S.tugLends = (S.tugLends || 0) + 1;
        feed(S, 'hold', lent && !f.arcFirst ? `🚜 ${AIRLINES[f.airline] ? AIRLINES[f.airline].name : 'The airline'}'s ramp crew lent ${f.call} their tug until you have your own.` : `${f.call} got tired of waiting and borrowed a tug from the FBO.`, false);
      }
      f.forwardOut = forward;
      f.mood = flightMood(f);
      f.dep = d; f.path = d.path; f.pi = 1;
      if (pad) { f.padK = pad.k; f.padN = pad.n; f.padId = pad.pid; } else if (f.deiced === 'pad') f.padK = -1;   // update 29
      f.phase = f.forwardOut ? 'taxiOut' : 'pushback';
      if (f.forwardOut && S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
      if (f.airline) airlinePayday(S, f);
      return;
    }
    case 'pushback': {
      const done = followPath(S, f, dt, 2.2, true);
      if (done || f.pi >= 2) {
        if (S.standOcc[f.plan.stand] === f.id) delete S.standOcc[f.plan.stand];
        f.phase = 'taxiOut'; f.wait = 0;
        if (f.tugBy) { const v = S.vehicles.find(v => v.id === f.tugBy); if (v && !v.driver && !v.parked) v.task = { kind: 'home', pts: route(S, g, v, v.home), i: 0 }; f.tugBy = null; }
      }
      return;
    }
    case 'taxiOut': {
      // update 29: reached the node in front of the De-icing Pad: roll onto the pad
      if (f.padK > 0 && !f.padDone && f.path && f.pi === f.padK + 1 && f.path[f.padK] && f.path[f.padK].n === f.padN && Math.hypot(f.x - f.path[f.padK].x, f.z - f.path[f.padK].z) < 0.8) {
        const pad = objById(S, f.padId);
        if (pad && pad.kind === 'deicepad' && !S.flights.some(o => o !== f && o.phase === 'deice' && o.dz && o.dz.pid === pad.id)) {
          releaseClaims(S, f); corRelease(S, f);
          f.dz = { pid: pad.id, st: 'in', t0: S.simTime, kx: f.path[f.padK].x, kz: f.path[f.padK].z, wt: 0 };
          f.phase = 'deice'; f.spd = 0;
          if (onceEvery(S, 'u29deice', 240)) feed(S, 'weather', `❄️ ${f.call} rolled onto the De-icing Pad for a glycol spray on its way out.`, false, null, f.id);
          return;
        }
        f.padDone = true;
      }
      const done = followPath(S, f, dt, A.taxi);
      if (done) { f.phase = 'holdShort'; f.wait = 0; f.stuck = false; f.stuckT = 0; }
      if (f.towBy && done) f.towBy = null;
      return;
    }
    case 'deice': { deiceTick(S, f, dt, g); return; }   // update 29
    case 'holdShort': {
      const r = objById(S, f.dep.rwy);
      if (!r) { f.wait += dt; if (f.wait > 20) { f.phase = 'departed'; S.stats.departures++; } return; }
      const st = rwyStatus(S, r, f.dep.end, f.cls, 'dep');
      const arriving = S.flights.some(o => o.phase === 'approach' && o.plan && o.plan.rwy === r.id && o.leg === 2 && Math.hypot(o.x - f.x, o.z - f.z) < 140);
      if (!st.open || (S.rwyLock[r.id] && S.rwyLock[r.id] !== f.id) || arriving) { f.delay += dt; f.wait += dt; f.req = false; return; }
      // radio call: "ready for departure" – a player (or a hired controller) clears it; the tower auto-clears after 25 s
      if (!f.cleared) {
        f.req = true; f.reqT = (f.reqT || 0) + dt; f.delay += dt;
        if (S.crews.atc > 0 && f.reqT > 1.5) f.cleared = true;
        else if (f.reqT > 25) { f.cleared = true; f.autoCleared = true; }
        else return;
      }
      f.req = false;
      S.rwyLock[r.id] = f.id;
      releaseClaims(S, f);
      f.phase = 'lineup'; f.t = 0;
      return;
    }
    case 'lineup': {
      const r = objById(S, f.dep.rwy);
      const E = rwyEnds(r).find(e => e.key === f.dep.end);
      const ty = yawOf(E.dx, E.dz);
      f.yaw = turnTo(f.yaw, ty, dt * 1.8);
      f.x += (E.thr.x - f.x) * Math.min(1, dt * 2); f.z += (E.thr.z - f.z) * Math.min(1, dt * 2);
      if (Math.abs(angDiff(f.yaw, ty)) < 0.03 && f.t > 1) { f.phase = 'takeoff'; f.along = 0; f.spd = 2; }
      return;
    }
    case 'takeoff': {
      const r = objById(S, f.dep.rwy);
      if (!r) { f.phase = 'departed'; return; }
      const E = rwyEnds(r).find(e => e.key === f.dep.end);
      f.spd = Math.min(A.app * 1.15, f.spd + (f.cls === 'ga' ? 5 : 6) * dt);
      f.along += f.spd * dt;
      f.x = E.thr.x + E.dx * f.along; f.z = E.thr.z + E.dz * f.along;
      if (f.along > LIFT[f.cls]) { f.y += f.spd * dt * 0.16; f.pitch = Math.min(0.2, f.pitch + dt * 0.25); }
      if ((f.along > E.L + 8 || f.y > 10) && S.rwyLock[r.id] === f.id) delete S.rwyLock[r.id];
      if (f.tngClimb && f.y > 14) {   // update 25: the student turns crosswind and comes round for another one
        if (S.rwyLock[r.id] === f.id) delete S.rwyLock[r.id];
        f.tngClimb = false; f.phase = 'inbound'; f.dep = null; f.plan = null; f.holdT = 0; f.tryT = 1.5; f.leg = 0; f.locked = false; f.pitch = 0; f.msgs.hold = false;
        return;
      }
      if (Math.hypot(f.x - fieldCentre(S).x, f.z - fieldCentre(S).z) > 440 || f.y > 70) {
        f.phase = 'departed';
        S.stats.departures++;
        recordOutcome(S, f, f.delay < 75);
        recordMood(S, f, f.mood !== undefined ? f.mood : flightMood(f));
      }
      return;
    }
    case 'divert': {
      const C = fieldCentre(S), ang = Math.atan2(f.z - C.z, f.x - C.x);
      moveAir(f, C.x + Math.cos(ang) * 600, 60, C.z + Math.sin(ang) * 600, A.app, dt);
      if (Math.hypot(f.x - C.x, f.z - C.z) > 450) f.phase = 'departed';
      return;
    }
  }
}

function altExit(S, f, rwy, E, g) {
  const sn = g.standNodes[f.plan.stand];
  if (!sn) return null;
  const M = claims(S);
  const avoid = new Set([...M.entries()].filter(([n, id]) => id !== f.id).map(([n]) => n));
  const res = dijkstra(g, sn.park, new Set([f.plan.stand]), REQ_WIDTH[f.cls].twy, avoid);
  const list = (g.runwayNodes[rwy.id] || []).map(n => ({ node: n.node, along: (E.key === 'a' ? n.t : 1 - n.t) * E.L })).filter(n => n.along > f.along + 1).sort((a, b) => a.along - b.along);
  for (const n of list) { const ids = chain(res, n.node); if (ids && ids.length > 1) return { node: n.node, along: n.along, path: nodesToPts(g, ids) }; }
  return null;
}

function moveAir(f, tx, ty, tz, sp, dt, onFinal = false) {
  const dx = tx - f.x, dz = tz - f.z, d = Math.hypot(dx, dz);
  f.spd += (sp - f.spd) * Math.min(1, dt * 0.6);
  const step = f.spd * dt;
  const prevYaw = f.yaw;
  const want = yawOf(dx, dz);
  if (onFinal) {
    // straight descent to touchdown
    const k = d > 0.01 ? Math.min(1, step / d) : 1;
    f.x += dx * k; f.z += dz * k; f.y += (ty - f.y) * k;
    f.yaw = turnTo(f.yaw, want, dt * 1.5);
    f.pitch = -0.05;
  } else {
    // fly toward the target; heading follows smoothly (arcade, never orbits forever)
    f.yaw = turnTo(f.yaw, want, dt * 1.3);
    const off = Math.abs(angDiff(f.yaw, want));
    const mx = off < 1.2 ? Math.sin(f.yaw) : dx / (d || 1), mz = off < 1.2 ? Math.cos(f.yaw) : dz / (d || 1);
    const k = Math.min(step, d);
    f.x += mx * k; f.z += mz * k;
    f.y += clamp(ty - f.y, -dt * 7, dt * 7);
    f.pitch = clamp((ty - f.y) * 0.02, -0.12, 0.12);
  }
  const yr = angDiff(prevYaw, f.yaw) / Math.max(dt, 1e-3);
  f.roll += (clamp(-yr * 0.6, -0.45, 0.45) - f.roll) * Math.min(1, dt * 3);
}

// ---------------------------------------------------------------- vehicles & avatars
// B3: the walkable / drivable world is the whole (bigger) parcel map plus a margin
function collideBuildings(S, p, pad) {
  let q = p;
  for (const b of S.objects) if (b.type === 'building') q = pushOut(q, obbOf(b), pad);
  q.x = clamp(q.x, MAP.x0 - 15, MAP.x1 + 15); q.z = clamp(q.z, -228, MAP.z1 + 15);
  return q;
}

function route(S, g, from, to) {
  const ns = nearestNode(g, from, 45), nt = nearestNode(g, to, 45);
  if (ns < 0 || nt < 0) return [{ x: to.x, z: to.z }];
  const res = dijkstra(g, ns, g.allStands);
  const ids = chain(res, nt);
  if (!ids) return [{ x: to.x, z: to.z }];
  const pts = nodesToPts(g, ids.reverse());
  pts.push({ x: to.x, z: to.z });
  return pts;
}

function driveAuto(S, v, dt, speed) {
  const T = v.task;
  if (!T.pts || T.i >= T.pts.length) return true;
  const p = T.pts[T.i];
  const dx = p.x - v.x, dz = p.z - v.z, d = Math.hypot(dx, dz);
  if (d < 1.2) { T.i++; return T.i >= T.pts.length; }
  const want = yawOf(dx, dz);
  v.yaw = turnTo(v.yaw, want, dt * 2.4);
  const align = Math.max(0.25, Math.cos(angDiff(v.yaw, want)));
  v.spd += (speed * align - v.spd) * Math.min(1, dt * 2);
  const st = Math.min(d, v.spd * dt);
  v.x += Math.sin(v.yaw) * st; v.z += Math.cos(v.yaw) * st;
  return false;
}

// update 24: a vehicle a player steps out of stays parked right there. Left at (or very near) its home spot it goes back to the
// crew pool instead, so hired crew can still use it.
export function parkVehicle(S, v) {
  if (v.home && Math.hypot(v.x - v.home.x, v.z - v.home.z) < 8) { delete v.parked; delete v.parkedAt; return false; }
  v.parked = true; v.parkedAt = S.simTime; v.task = null; v.spd = 0;
  return true;
}
// update 24: drivable ground that is not part of the taxi graph: concrete, roads, parking lots and Hwy 9
let _paveOcc = null, _paveKey = '';
export function onBlockPave(S, p) {
  const key = S.code + ':' + (S.ver && S.ver.layout) + ':' + (S.blocks || []).length;
  if (key !== _paveKey || !_paveOcc) { _paveKey = key; _paveOcc = occMap(S); }
  const b = _paveOcc.get(ckey(Math.round(p.x / CELL), Math.floor(p.z / CELL)));
  if (b) return true;
  const hz = hwyZ(S);
  return hz !== null && Math.abs(p.z - hz) < 7;
}
// update 24: a vehicle a player parked stays put. It never drives itself home, and crew only borrow it for a real job when no
// other vehicle of its kind is free, it has sat untouched for PARK_BORROW_S and nobody is standing near it.
export const PARK_BORROW_S = 120;
function parkedHold(S, v) {
  if (!v.parked) return false;
  if (v.parkedAt === undefined) v.parkedAt = S.simTime;
  if ((S.simTime - v.parkedAt) / 1000 < PARK_BORROW_S) return true;
  for (const k of ['A', 'B']) { const p = S.players[k]; if (p && p.online && Math.hypot(p.x - v.x, p.z - v.z) < 30) return true; }
  return S.vehicles.some(o => o !== v && o.type === v.type && !o.driver && !o.parked && !o.task);
}
// update 28: the hired worker walks out and climbs in before a crew vehicle moves; gets out to work; walks home after parking
function crewWorker(S, v) {
  const c = v.crew;
  if (c && c.st === 'out' && S.simTime - c.t0 >= c.dur * 1000) { delete v.crew; return false; }
  if (!v.task || v.task.kind === 'home') return true;   // nothing to board for (a home trip carries whoever is aboard)
  if (!CREW_OF[v.type]) return true;
  if (!c || c.st === 'out') { v.crew = walkLeg(S, 'in', c && c.st === 'out' ? crewPoseNow(S, v) : crewPost(S, v), doorOf(v)); v.spd = 0; return false; }
  if (c.st === 'in') { v.spd = 0; if (S.simTime - c.t0 < c.dur * 1000) return false; v.crew = { st: 'drive' }; }
  return true;
}
function crewPoseNow(S, v) { const c = v.crew, u = Math.max(0, Math.min(1, (S.simTime - c.t0) / 1000 / (c.dur || 1))); return { x: c.a.x + (c.b.x - c.a.x) * u, z: c.a.z + (c.b.z - c.a.z) * u }; }
function crewAI(S, v, dt, g) {
  if (!crewWorker(S, v)) return;
  const T = v.task;
  if (!T && v.parked) {
    v.spd = 0;
    if (parkedHold(S, v)) return;
    if (!crewJobFor(S, v)) return;   // nothing to do: it stays where it was left (never drives itself home)
    delete v.parked; delete v.parkedAt;   // borrowed for a job; afterwards it returns to its home spot like any crew truck
  }
  if (T && T.kind === 'refill' && T.at) {   // update 25: parked at the pump / fuel farm while the tank fills
    v.spd = 0; T.at += dt;
    if (truckGal(v) >= U25.fuel.cap - 1 || T.at > 90 || !fuelSources(S).length) v.task = { kind: 'home', pts: route(S, g, v, v.home), i: 0 };
    return;
  }
  if (T) {
    if (T.wait > 0) { T.wait -= dt; v.spd = 0; if (T.wait <= 0) { if (v.crew && v.crew.st === 'work') v.crew = { st: 'drive' }; finishTask(S, v, g); } return; }
    const done = driveAuto(S, v, dt, (VEHICLES[v.type].speed || 10) * 0.75);
    if (done) {
      v.spd = 0;
      if (T.kind === 'home') { v.task = null; v.yaw = turnTo(v.yaw, v.home.yaw, 3); if (v.crew && !crewJobFor(S, v)) crewHopOut(S, v); }   // update 28: parked: the worker walks back to the post
      else if (T.kind === 'plow') { v.task = null; if (v.crew && !crewJobFor(S, v)) v.task = { kind: 'home', pts: route(S, g, v, v.home), i: 0 }; }
      else if (T.kind === 'refill') { T.at = 0.001; return; }
      else { T.wait = T.kind === 'fuel' ? 7 : T.kind === 'bags' ? 8 : T.kind === 'push' ? 2 : 5; if (v.crew && T.kind !== 'push' && T.kind !== 'plow') { const f = T.fid && S.flights.find(f => f.id === T.fid), tx = f ? f.x : (T.pts && T.pts.length ? T.pts[T.pts.length - 1].x : v.x), tz = f ? f.z : (T.pts && T.pts.length ? T.pts[T.pts.length - 1].z : v.z); v.crew = { st: 'work', t0: S.simTime, s: ((tx - v.x) * Math.cos(v.yaw) - (tz - v.z) * Math.sin(v.yaw)) >= 0 ? 1 : -1 }; } }   // update 28: out of the cab, working beside it
    }
    // abort if target vanished
    if (T.fid && !S.flights.find(f => f.id === T.fid && f.phase === 'parked')) { v.task = { kind: 'home', pts: route(S, g, v, v.home), i: 0 }; }
    return;
  }
  // pick a job
  const near = (f) => toWorld({ x: f.x, z: f.z, yaw: f.yaw }, AC[f.cls].rad * 0.75 + 2.5, -AC[f.cls].rad * 0.7);
  if (lightningHold(S) && ['fuel', 'bag', 'tug'].includes(v.type)) {
    if (onceEvery(S, 'lhold', 45)) feed(S, 'weather', '⚡ Lightning hold: ramp crews are taking cover until the storm cell passes.', true);
    return;
  }
  if (v.type === 'fuel' && S.crews.fuel > 0) {
    const f = S.flights.find(f => f.phase === 'parked' && f.needsFuel && !f.fueled && !f.fuelBy);
    if (f && !truckCan(S, v, f)) { const R = refillSpot(S, v); if (R) { v.task = { kind: 'refill', pts: route(S, g, v, R.p), i: 0 }; return; } }   // update 25: top up first
    if (f) { f.fuelBy = v.id; v.task = { kind: 'fuel', fid: f.id, pts: route(S, g, v, near(f)), i: 0 }; return; }
    if (fuelSources(S).length && truckGal(v) < U25.fuel.cap * U25.fuel.low) { const R = refillSpot(S, v); if (R) { v.task = { kind: 'refill', pts: route(S, g, v, R.p), i: 0 }; return; } }   // update 25: quiet moment: go fill up
  }
  if (v.type === 'bag' && S.crews.ground > 0) {
    const f = S.flights.find(f => f.phase === 'parked' && !f.bags && !f.bagBy);
    if (f) { f.bagBy = v.id; v.task = { kind: 'bags', fid: f.id, pts: route(S, g, v, toWorld({ x: f.x, z: f.z, yaw: f.yaw }, -AC[f.cls].rad * 0.8, -AC[f.cls].rad * 0.3)), i: 0 }; return; }
  }
  if (v.type === 'tug' && S.crews.tug > 0) {
    const f = S.flights.find(f => f.wantsTug && f.phase === 'parked' && !f.pushReady && !f.tugTask);
    if (f) { f.tugTask = v.id; v.task = { kind: 'push', fid: f.id, pts: route(S, g, v, toWorld({ x: f.x, z: f.z, yaw: f.yaw }, 0, AC[f.cls].rad + 3)), i: 0 }; return; }
  }
  if (v.type === 'fire' && S.crews.fire > 0) {
    const f = S.flights.find(f => f.emergency && !f.emergency.responded && f.phase === 'parked' && !f.fireBy);
    if (f) { f.fireBy = v.id; v.task = { kind: 'rescue', fid: f.id, pts: route(S, g, v, toWorld({ x: f.x, z: f.z, yaw: f.yaw }, AC[f.cls].rad + 4, 0)), i: 0 }; return; }
  }
  if (v.type === 'plow' && S.crews.snow > 0) {
    const r = runways(S).find(r => snowAvg(r) > 0.12 && !S.rwyLock[r.id]);
    if (r) { const pts = route(S, g, v, r.a); pts.push({ x: r.b.x, z: r.b.z }); v.task = { kind: 'plow', pts, i: 0 }; return; }
    // update 29: between runway runs the snow crew sweeps the taxiways too (least recently swept first)
    let sw = null; try { sw = sweepPick(S, v); } catch (e) { sw = null; }
    if (sw) { const pts = route(S, g, v, sw.a); pts.push({ x: sw.b.x, z: sw.b.z }); v.task = { kind: 'plow', pts, i: 0, sweep: sw.o.id }; return; }
  }
  if (v.type === 'ops' && S.crews.ops > 0) {
    const r = runways(S).find(r => r.broken && !r.broken.by);
    if (r) { r.broken.by = v.id; v.task = { kind: 'repair', rid: r.id, pts: route(S, g, v, r.broken), i: 0 }; return; }
    const h = runways(S).find(r => r.hazard && !r.hazard.by);
    if (h) { h.hazard.by = v.id; v.task = { kind: 'hazard', rid: h.id, pts: route(S, g, v, h.hazard), i: 0 }; return; }
  }
  // drift home if away
  if (Math.hypot(v.x - v.home.x, v.z - v.home.z) > 3) v.task = { kind: 'home', pts: route(S, g, v, v.home), i: 0 };
}
// update 24: is there a job right now that this crew vehicle would take?
function crewJobFor(S, v) {
  if (v.type === 'fuel') return S.crews.fuel > 0 && S.flights.some(f => f.phase === 'parked' && f.needsFuel && !f.fueled && !f.fuelBy);
  if (v.type === 'bag') return S.crews.ground > 0 && S.flights.some(f => f.phase === 'parked' && !f.bags && !f.bagBy);
  if (v.type === 'tug') return S.crews.tug > 0 && S.flights.some(f => f.wantsTug && f.phase === 'parked' && !f.pushReady && !f.tugTask);
  if (v.type === 'fire') return S.crews.fire > 0 && S.flights.some(f => f.emergency && !f.emergency.responded && f.phase === 'parked' && !f.fireBy);
  if (v.type === 'plow') return S.crews.snow > 0 && runways(S).some(r => snowAvg(r) > 0.12 && !S.rwyLock[r.id]);
  if (v.type === 'ops') return S.crews.ops > 0 && runways(S).some(r => (r.broken && !r.broken.by) || (r.hazard && !r.hazard.by));
  return false;
}

function finishTask(S, v, g) {
  const T = v.task;
  if (T.kind === 'fuel') { const f = S.flights.find(f => f.id === T.fid); if (f) doRefuel(S, f, null, v); }
  if (T.kind === 'bags') { const f = S.flights.find(f => f.id === T.fid); if (f) doBags(S, f, null); }
  if (T.kind === 'push') { const f = S.flights.find(f => f.id === T.fid); if (f) { doPush(S, f, v, null); f.tugTask = null; v.task = null; return; } }
  if (T.kind === 'rescue') { const f = S.flights.find(f => f.id === T.fid); if (f) doRespond(S, f, null); }
  if (T.kind === 'hazard') { const r = objById(S, T.rid); if (r && r.hazard) clearHazard(S, r, null); }
  if (T.kind === 'repair') { const r = objById(S, T.rid); if (r && r.broken) doRepair(S, r, null); }
  v.task = { kind: 'home', pts: route(S, g, v, v.home), i: 0 };
}

export function doRefuel(S, f, by, v = null) {
  if (f.fueled) return false;
  f.fueled = true;
  const sale = acFor(f).fuel, cost = Math.round(fuelCostOf(S, f) * (hasB33(S, 'solarfarm') ? (1 - U33.solarfarm.costCut) : 1));   // update 10: avgas has a wholesale price; update 25: a Fuel Farm buys it 20% cheaper, bizjets take Jet-A
  earn(S, sale, 'fuel'); spend(S, cost, 'fuel');
  useFuel(S, v, f);   // update 25: the truck's tank goes down
  if (!by && f.airline && S.crewArc && S.crewArc.step === 'watch') S.crewArc.seen = (S.crewArc.seen || 0) + 1;   // update 12: the hired fueler did one
  feed(S, 'fuel', `${by ? S.players[by].name : 'Fuel crew'} fueled ${f.call}: sold ${fmtMoney(inc(sale))}, ${f.biz || f.cls === 'jet' || f.cls === 'heavy' ? 'Jet-A' : 'avgas'} ${fmtMoney(cost)}, margin +${fmtMoney(inc(sale) - cost)}.`, false, by);
  if (by) { addXP(S, f.biz ? BIZ.xpFuel : (XP.refuel[f.cls] || 5), 'refuel'); emit(S, { type: 'refuel', by }); goalTick(S, 'fuel', by); }
  return true;
}
export function doRepair(S, r, by) {
  const critical = WX.nightFactor(S) > 0.5;
  r.broken = null;
  addXP(S, critical ? XP.repairCritical : XP.repair, 'repair');
  feed(S, 'repair', `${by ? S.players[by].name : 'Maintenance crew'} fixed the edge lights on RWY ${rwyName(r)} (+${critical ? XP.repairCritical : XP.repair} XP).`, false, by);
}

function updateVehicle(S, v, dt, g, t) {
  const pushing = S.flights.find(f => (f.tugBy === v.id && f.phase === 'pushback') || (f.towBy === v.id && ['taxiIn', 'taxiOut'].includes(f.phase)));
  if (pushing) {
    const n = toWorld({ x: pushing.x, z: pushing.z, yaw: pushing.yaw }, 0, AC[pushing.cls].rad + 2.2);
    v.x = n.x; v.z = n.z; v.yaw = pushing.yaw + Math.PI; v.spd = 0; v.task = null;
    if (v.driver) { const p = S.players[v.driver]; p.x = v.x; p.z = v.z; p.yaw = v.yaw; }
    return;
  }
  if (v.driver && v.type === 'ops') inspectTick(S, v);
  if (v.driver) {
    const p = S.players[v.driver];
    if (p && p.fuelJob) { v.spd = 0; return; }   // update 20: parked while the hose is on
    const inp = p && p.input || { x: 0, z: 0 };
    const m = Math.min(1, Math.hypot(inp.x, inp.z));
    const pave = onPavement(g, v) || onBlockPave(S, v);   // update 24: concrete, roads, lots and Hwy 9 are full speed too
    const vmax = (VEHICLES[v.type].speed || 12) * (pave ? 1 : 0.55);
    let target = 0;
    if (m > 0.15) {
      const want = yawOf(inp.x, inp.z);
      const fd = Math.cos(angDiff(v.yaw, want));
      if (fd < -0.4 && v.spd < 1.5) {
        target = -5 * m;
        v.yaw = turnTo(v.yaw, want + Math.PI, dt * 1.6 * clamp(Math.abs(v.spd) / 3, 0.2, 1));
      } else {
        target = vmax * m * (0.3 + 0.7 * Math.max(0, fd));
        v.yaw = turnTo(v.yaw, want, dt * 2.4 * clamp(Math.abs(v.spd) / 3, 0.25, 1));
      }
    }
    const acc = target === 0 || Math.sign(target) !== Math.sign(v.spd) ? 16 : 8;
    v.spd += clamp(target - v.spd, -acc * dt, acc * dt);
    if (!pave && Math.abs(v.spd) > 2) v.yaw += Math.sin(t * 7 + v.x) * 0.006;
    const nx = v.x + Math.sin(v.yaw) * v.spd * dt, nz = v.z + Math.cos(v.yaw) * v.spd * dt;
    const q = collideBuildings(S, { x: nx, z: nz }, 2.2);
    p.drove = (p.drove || 0) + Math.hypot(q.x - v.x, q.z - v.z);
    v.x = q.x; v.z = q.z;
    p.x = v.x; p.z = v.z; p.yaw = v.yaw;
  } else {
    crewAI(S, v, dt, g);
  }
  // plows clear snow wherever they go
  if (v.type === 'plow' && Math.abs(v.spd) > 1) {
    for (const r of runways(S)) {
      if (distToSeg(v, r.a, r.b) < r.w / 2 + 1.5) {
        const tt = clamp(projT(v, r.a, r.b), 0, 0.999);
        const i = Math.floor(tt * r.snow.length);
        if (r.snow[i] > 0) r.snow[i] = Math.max(0, r.snow[i] - dt * 2.5);
      }
    }
  }
}

// update 20: the player's fueling job: the truck stays put, the avatar does the hose (drawn by the renderer), then the fuel posts
export function fuelJobTick(S, slot, dt, host) {
  const p = S.players[slot], j = p && p.fuelJob; if (!j) return;
  const f = S.flights.find(f => f.id === j.fid);
  j.t = (j.t || 0) + dt;
  if (!host) return;
  if (!f || f.phase !== 'parked' || !p.vehicle) { p.fuelJob = null; if (f && f.fuelBy === j.vid) f.fuelBy = null; return; }
  if (j.t >= (j.dur || 3)) { p.fuelJob = null; f.fuelBy = null; doRefuel(S, f, slot, S.vehicles.find(v => v.id === j.vid)); }
}
function updatePlayer(S, slot, dt) {
  const p = S.players[slot];
  if (!p.online || p.vehicle) return;
  const inp = p.input || { x: 0, z: 0 };
  let dx = inp.x, dz = inp.z, m = Math.min(1, Math.hypot(dx, dz));
  if (m > 0.1) p.target = null;
  else if (p.target) {
    const tx = p.target.x - p.x, tz = p.target.z - p.z, d = Math.hypot(tx, tz);
    // update 28: ease in and never step past the marker (a long frame used to overshoot and turn back)
    if (d < 0.35) { p.target = null; m = 0; } else { dx = tx / d; dz = tz / d; m = Math.min(1, d / Math.max(1e-3, 13.5 * dt), d < 2.4 ? Math.max(0.3, d / 2.4) : 1); }
  }
  p.moving = m > 0.1 || (!!p.target && m > 0);
  if (!p.moving) return;
  const sp = 13.5 * m;   // 1.8x the prototype-1 walking speed (v2 x1.5, v3 x1.2)
  const want = yawOf(dx, dz);
  p.yaw = turnTo(p.yaw, want, dt * 10);
  const l = Math.hypot(dx, dz) || 1;
  if (p.inside) {   // update 19: inside a terminal: a slower indoor walk, kept inside the room and out of the furniture
    const b = buildingOf(S, p), base = b && roomBase(S, b);
    if (base) {
      const isp = sp * 0.62, nx = p.x + dx / l * isp * dt - base.x, nz = p.z + dz / l * isp * dt - base.z;
      const c = collideRoom(S, b, nx, nz, 0.7);
      p.walked = (p.walked || 0) + Math.hypot(base.x + c.x - p.x, base.z + c.z - p.z);
      p.x = base.x + c.x; p.z = base.z + c.z;
      return;
    }
  }
  const q = collideBuildings(S, { x: p.x + dx / l * sp * dt, z: p.z + dz / l * sp * dt }, 0.7);
  p.walked = (p.walked || 0) + Math.hypot(q.x - p.x, q.z - p.z);
  p.x = q.x; p.z = q.z;
}

// ---------------------------------------------------------------- calendar (shared live + offline)
function calendar(S, clockDt, live) {
  const W = S.weather;
  const prevSeason = WX.seasonIndex(S);
  const g0 = WX.gameNow(S);
  const intro = !!(S.clk && introOn(S));
  if (intro) WX.slideClock(S, clockDt * 1000);   // the tutorial keeps real-time daylight (game time moves 1:1)
  S.simTime += clockDt * 1000;
  // update 32: DST changes re-anchor the uneven clock so 9 pm on the clock is still dusk (checked every ~5 real s)
  S._dstT = (S._dstT || 0) - clockDt; if (S._dstT <= 0) { S._dstT = 5; WX.reanchorDst(S); }
  const gNow = WX.gameNow(S);
  while (gNow >= W.periods[0].end) onWeatherChange(S, WX.advance(S, W.periods[0].end), live);
  const si = WX.seasonIndex(S);
  if (si !== prevSeason && live) feed(S, 'season', `${SEASONS[si]} has arrived in Bellwater. ${['Snow and holiday travel ahead.', 'Storm season and flight-school rush.', 'Peak vacation traffic, afternoon storms.', 'Calmer weather, business travel.'][si]}`, true);
  const w = WX.current(S);
  // update 31: snow, melt and wet pavement build at a quarter of a game hour's old rate (~36x the old real-time pace), so a
  // snow spell closes an unplowed runway in ~80 s of play and a plow still has time to keep it open
  // update 32: game seconds now run at 36 / 108 per real second (day / night), so pace snow and wet on real time at
  // update 31's 144x rate: a snow spell still closes an unplowed runway in ~80 s of play, day or night
  const hrs = (intro ? clockDt : clockDt * CLOCK_RATE) / 3600 * 0.25;
  // snow + rain
  if (w.kind === 'snow' || w.kind === 'heavysnow') {
    const sm = w.kind === 'heavysnow' ? 2.2 : 1;
    W.snowCover = Math.min(1, W.snowCover + hrs * 0.6 * sm);
    for (const r of runways(S)) for (let i = 0; i < r.snow.length; i++) r.snow[i] = Math.min(1.5, r.snow[i] + hrs * (0.55 + 0.1 * Math.sin(i)) * sm);
  } else {
    const melt = w.tempF > 34 ? 0.6 : 0.12;
    W.snowCover = Math.max(0, W.snowCover - hrs * melt);
    for (const r of runways(S)) for (let i = 0; i < r.snow.length; i++) r.snow[i] = Math.max(0, r.snow[i] - hrs * melt * 1.3);
  }
  W.wet = (w.kind === 'rain' || w.kind === 'storm' || w.kind === 'tstorm' || w.kind === 'icestorm') ? Math.min(1, W.wet + hrs * 4) : Math.max(0, W.wet - hrs * 1.5);
  // wages + rent (career only affects wallet; stats tracked always)
  let wage = 0;
  for (const k in S.crews) wage += (CREWS[k] ? CREWS[k].wage : 0) * S.crews[k];
  const pay = wage * (hasB33(S, 'solarfarm') ? (1 - U33.solarfarm.costCut) : 1) * clockDt / 86400;   // update 31: crew pay keeps its real-time pace (per 24 h of play), so running costs are unchanged
  if (!S.testMode && S.wallet < -5000) {
    if (onceEvery(S, 'broke', 3600 * 6)) feed(S, 'money', 'Crew pay is on hold: the wallet is low. Crews keep working, kindly.', true);
  } else { S.stats.wages += pay; if (!S.testMode) S.wallet = cents(S.wallet - pay); }
  rentTick(S, live);

  // contract weeks
  for (const k in S.contracts) {
    const c = S.contracts[k];
    if (c.state !== 'active') continue;
    if (gNow - c.weekStart > 7 * 86400000) {   // update 31: a contract week is 7 game days (70 real minutes)
      c.weekStart = gNow;
      if (c.sat >= 60 && (live || !c.awayXP)) { if (!live) c.awayXP = true; addXP(S, XP.contractWeek, 'contract'); feed(S, 'airline', `${AIRLINES[k].name}: contract week kept in good standing (+${XP.contractWeek} XP).`, true); }
    }
  }
}

// update 9: overnight rent. Every GA tie-down and hangar on the field pays at midnight game time.
export function nightlyRent(S) {
  const tie = stands(S).filter(s => s.size === 1 && !s.parent && !s.gate).length;
  const rows = [], add = (name, n, each) => { if (n) rows.push({ name, n, each, total: n * each }); };
  add('tie-down', tie, RENT.tiedown);
  for (const sz of [2, 3, 4]) add(['', '', 'ramp stand', 'jet stand', 'widebody stand'][sz], stands(S).filter(s => s.size === sz && !s.parent && !s.gate).length, RENT.stand[sz]);
  for (const k of Object.keys(BUILD)) if (BUILD[k].rent) add(BUILD[k].name, buildings(S).filter(b => b.kind === k).length, BUILD[k].rent);
  return { rows, total: rows.reduce((a, r) => a + r.total, 0) };
}
function rentTick(S, live) {
  const g = WX.gameNow(S);   // midnight on the game clock (update 32: every 30 real minutes, 3 real minutes into the night)
  if (S.rentNext === undefined) { S.rentNext = g + (24 - WX.localHour(S)) * 3600000; return; }   // first night: from now on
  if (g < S.rentNext) return;
  const nights = 1 + Math.floor((g - S.rentNext) / 86400000);
  S.rentNext += nights * 86400000;
  if (S.intro && S.intro.step !== 'done') return;   // nobody is based here until the tutorial is finished
  const R = nightlyRent(S); if (!R.total) return;
  const base = R.total * nights * WX.paceK;   // away: the old once-per-real-day pace
  if (base < 0.01) return;
  const amt = earn(S, base, 'rent');
  S.stats.rentTotal = (S.stats.rentTotal || 0) + amt;
  if (live) feed(S, 'money', `🌙 Overnight rent: +${fmtMoney(amt)} (${R.rows.map(r => `${r.n} ${r.name}${r.n > 1 ? 's' : ''} ${fmtMoney(inc(r.total))}`).join(', ')}).`, true);
}

function onWeatherChange(S, { prev, next }, live = true) {
  const wx = S.stats.wx;
  const tough = ['fog', 'lowcloud', 'storm', 'snow', 'windy'];
  if (!live) { S.stats.wx = { landed: 0, diverted: 0, kind: next.kind }; return; }   // update 31: away, ~6 weather changes an hour pass quietly
  if (tough.includes(prev.kind)) {
    let xp = 0, msg;
    if (wx.landed > 0 && wx.diverted === 0) { xp = XP.wxPrepared; msg = 'prepared and open'; }
    else if (wx.landed > 0) { xp = XP.wxStruggled; msg = 'struggled but stayed open'; }
    if (xp && !onceEvery(S, 'wxXP', 540)) xp = 0;   // update 31: weather XP at most about once a game day (weather turns every 2.5 min now)
    else if (wx.diverted > 0) { msg = 'operations shut down'; }
    if (msg) { addXP(S, xp, 'weather'); feed(S, 'weather', `${WEATHER_KINDS[prev.kind].name} is over: ${msg}${xp ? ` (+${xp} XP)` : ''}. ${wx.landed} landed, ${wx.diverted} diverted.`); }
  }
  S.stats.wx = { landed: 0, diverted: 0, kind: next.kind };
  const effect = weatherEffect(S, next);
  feed(S, 'weather', `Weather: ${WEATHER_KINDS[next.kind].name}, wind ${String(next.windDir).padStart(3, '0')}° at ${next.windKt} kt, ${next.tempF}°F.${effect ? ' ' + effect : ''}`, tough.includes(next.kind));
  emit(S, { type: 'weather', kind: next.kind });
  weatherBeat(S, next);   // update 13: first frost / first storm
}

export function weatherEffect(S, w) {
  const rws = runways(S);
  if (w.kind === 'fog' || w.kind === 'lowcloud') {
    // update 11: say what each runway end really has. PAPI + approach lights handle low clouds; fog needs an ILS.
    const ends = []; for (const r of rws) for (const E of rwyEnds(r)) ends.push({ n: E.num, ils: !!(r.ils && r.ils[E.key]), apl: !!(r.apl && r.apl[E.key]) });
    if (!ends.length) return '';
    const fog = w.kind === 'fog', can = (e) => e.ils || (!fog && e.apl), list = (a) => a.map(e => e.n).join(', ');
    const open = ends.filter(can), shut = ends.filter(e => !can(e));
    const how = (e) => e.ils ? 'ILS' : 'PAPI';
    if (fog) {
      if (!open.length) return 'Fog closes every runway end: arrivals hold or divert. Only an ILS (Lv8) can land planes in fog; PAPI and approach lights are not enough.';
      return shut.length ? `Fog: only ILS ends are open (RWY ${list(open)}). RWY ${list(shut)} ${shut.length > 1 ? 'have' : 'has'} no ILS, so planes use the open end or hold.` : `Fog: every runway end has an ILS (RWY ${list(open)}), so arrivals continue.`;
    }
    if (!open.length) return 'Low clouds close every runway end: arrivals hold or divert. PAPI + approach lights (Lv3) let planes land in low clouds; an ILS is only needed for fog.';
    return shut.length ? `Low clouds: RWY ${open.map(e => e.n + ' (' + how(e) + ')').join(', ')} open. RWY ${list(shut)} ${shut.length > 1 ? 'have' : 'has'} no approach lights, so planes use the open end or hold.` : `Low clouds: every runway end has PAPI or an ILS (RWY ${open.map(e => e.n + ' ' + how(e)).join(', ')}), so arrivals continue.`;
  }
  if (w.kind === 'tstorm') return 'Severe thunderstorm: lightning holds pause ramp work while cells pass, plus wind shear go-arounds.';
  if (w.kind === 'heavysnow') return S.crews.snow > 0 ? 'Heavy snow piles up 2x faster: snow crew & plows earn bonus pay.' : 'Heavy snow piles up fast! Plows, snow crew & De-icing Pad keep runways open.';
  if (w.kind === 'icestorm') return hasB33(S, 'deicepad') ? 'Ice storm: freezing rain & heavy icing. Your De-icing Pad keeps departures on time for +50% bonus.' : 'Ice storm: freezing rain causes heavy frost delays. A De-icing Pad (Lv7) keeps flights on time.';
  if (w.kind === 'storm') return 'Ground stops while storm cells pass overhead.';
  if (w.kind === 'snow') return S.crews.snow > 0 ? 'Snow crew will plow the runways.' : 'Runways will need plowing: hire a snow crew or drive the plow.';
  if (w.kind === 'windy') {
    const ok = rws.some(r => rwyEnds(r).some(E => WX.windComponents({ ...S, weather: { periods: [w] } }, E.hdg).cross <= WX.crosswindLimit('ga')));
    return ok ? 'Planes will favor the runway most into the wind.' : 'Strong crosswind on every runway: small planes will hold.';
  }
  if (w.kind === 'rain') return 'Wet pavement: slower taxiing.';
  return '';
}

// ---------------------------------------------------------------- contracts / stars / breakdowns
function gatesFor(S, cls) { return stands(S).filter(s => s.gate && s.size >= AC[cls].size).length + stands(S).filter(s => !s.gate && s.size >= AC[cls].size && cls !== 'ga').length * 0; }
function updateContracts(S) {
  for (const k in AIRLINES) {
    if (S.contracts[k]) continue;
    const A = AIRLINES[k];
    if (gatesFor(S, A.cls) < 1) continue;
    if (!S.testMode) {
      if (S.level < A.level) continue;
      if (A.cls === 'jet' && A.level >= 15 && S.stars < 3) continue;
      if (A.cls === 'heavy' && S.stars < 4) continue;
    }
    // update 11: the first contract is coached. Prairie Hop calls once the terminal's gates can be reached; nobody else until then.
    if (!S.testMode && S.arc && S.arc.step !== 'done') {
      if (k !== 'prairie' || S.arc.step !== 'offer') continue;
      if (!S.arc.offerAt) { S.arc.offerAt = S.simTime + 6000; feed(S, 'radio', `📻 ${A.name} operations: “We're looking at your new terminal. Stand by for an offer.”`, true); continue; }
      if (S.simTime < S.arc.offerAt) continue;
    }
    // update 14: later airlines come only after Prairie Hop has run smoothly (3+ on-time visits), and never while another offer is waiting
    if (!S.testMode && k !== 'prairie') {
      const P = S.contracts.prairie;
      if (!P || P.state !== 'active' || (P.ontime || 0) < SECOND_AIRLINE_VISITS) continue;
      if (Object.values(S.contracts).some(c => c.state === 'offered')) continue;
      if (k === 'lakeshore') {
        if (!S.arc) S.arc = { step: 'done' };
        if (!S.arc.secondAt) { S.arc.secondAt = S.simTime + 20000; feed(S, 'radio', `📻 ${A.name} operations: “We've heard Prairie Hop's visits run smoothly here (${P.ontime} on time). Stand by for an offer.”`, true); continue; }
        if (S.simTime < S.arc.secondAt) continue;
      }
    }
    // update 11: offers always wait for the player to accept (the old Test-mode auto-accept is gone)
    S.contracts[k] = { state: 'offered', sat: 75, flights: 0, ontime: 0, since: WX.gameNow(S), weekStart: WX.gameNow(S) };
    feed(S, 'airline', `New contract offer from ${A.name}: ${A.pitch}. Open the build tray → Airlines to read the terms and sign.`, true);
    emit(S, { type: 'contractOffer', key: k });
  }
}

// ---- update 11: coached first airline contract. The step is derived from the state each tick, so it always matches what's on the field.
export function gatesConnected(S, cls, parent = null) {   // update 28: optionally just one terminal's gates
  const g = getGraph(S);
  for (const s of stands(S)) {
    if (!s.gate || s.size < AC[cls].size || (parent && s.parent !== parent)) continue;
    const sn = g.standNodes[s.id]; if (!sn) continue;
    const res = dijkstra(g, sn.park, new Set([s.id]));
    if (runways(S).some(r => (g.runwayNodes[r.id] || []).some(n => isFinite(res.dist[n.node])))) return true;
  }
  return false;
}
// update 12: right after the first payday, coach the player to hire a baggage cart + handler, then a fueler, and watch them drive
export function crewTick(S) {
  const c = S.crewArc; if (!c || c.step === 'done' || S.testMode) return;
  let step;
  const hasBag = S.vehicles.some(v => v.type === 'bag');
  if (c.skip) step = 'done';
  else if (!S.firstPay || !S.arc || S.arc.step !== 'done') step = 'wait';
  else if (!hasBag || !S.crews.ground) step = 'bag';
  else if (!S.crews.fuel) step = 'fuel';
  else if ((!S.vehicles.some(v => v.type === 'tug') || !S.crews.tug) && !c.tugSkip && (c.step === 'tug' || S.wallet >= vehicleCost(S, 'tug') + CREWS.tug.wage)) step = 'tug';   // update 14: a payable tug is part of the beat
  else step = (c.seen || 0) >= 2 ? 'done' : 'watch';
  if (step === 'watch' && c.step === 'fuel' && (!S.vehicles.some(v => v.type === 'tug') || !S.crews.tug) && !c.tugSkip) { c.tugSkip = true; feed(S, 'crew', `🚜 You can't afford the ${fmtMoney(vehicleCost(S, 'tug'))} used tug yet, so Prairie Hop's ramp crew will lend you theirs until you can.`, true); }
  if (step === c.step) return;
  c.step = step;
  if (step === 'bag') feed(S, 'crew', `🧰 Your first flight needed bags and fuel done for you. Next: hire help so visit 2 runs itself. Buy a baggage cart ($${VEHICLES.bag.cost.toLocaleString()}) and hire a handler.`, true);
  if (step === 'fuel') feed(S, 'crew', `⛽ Baggage crew ready. Now hire a Fueler so your fuel truck fills every plane for you${c.missed ? ` (you missed ${fmtMoney(c.missed)} of fuel sales on flight 1)` : ''}.`, true);
  if (step === 'tug') feed(S, 'crew', `🚜 One more job: pushback. Visit 2 needs a tug or the plane waits. Buy a used Pushback tug (${fmtMoney(vehicleCost(S, 'tug'))}) and hire a Tug driver (${fmtMoney(CREWS.tug.wage)} per 24 h). Until then Prairie Hop lends you theirs.`, true);
  if (step === 'watch') { feed(S, 'crew', `👀 Crew hired! Watch them drive to the next Prairie Hop plane on their own.`, true); if (S.spawn && S.spawn.airline) S.spawn.airline.prairie = Math.min(S.spawn.airline.prairie === undefined ? 60 : S.spawn.airline.prairie, 60); }   // visit 2 is about a minute away
  if (step === 'done' && !c.skip) feed(S, 'crew', `✅ Your crew handled a whole Prairie Hop turnaround without you. ${S.crews.tug ? 'Your tug driver pushed it back too.' : 'Add a tug driver next to finish the job.'}`, true);
  emit(S, { type: 'crewStep', step });
}
export function arcTick(S) {
  const a = S.arc; if (!a || a.step === 'done' || S.testMode) return;
  let step;
  if (introOn(S) || S.level < ARC.level) step = 'wait';
  else {
    const term = buildings(S).some(b => BUILD[b.kind] && BUILD[b.kind].tier >= 2), c = S.contracts.prairie;
    if (S.firstPay && c && c.state === 'active') step = 'done';
    else if (!c) step = !term ? (S.wallet >= BUILD.regional.cost ? 'place' : 'save') : gatesConnected(S, 'regional') ? 'offer' : 'connect';
    else if (c.state !== 'active') step = 'accept';
    else { const f = S.flights.find(f => f.airline === 'prairie' && f.phase !== 'departed' && f.phase !== 'divert'); step = f && ['parked', 'pushback', 'taxiOut', 'deice', 'holdShort'].includes(f.phase) ? 'serve' : 'arrive'; }
  }
  if (step === a.step) return;
  const prev = a.step; a.step = step;
  if (step === 'wait') return;
  if (prev === 'wait') feed(S, 'airline', `✈️ Level ${ARC.level}: airlines are open! Your coach will walk you through your first contract.`, true);
  if (step === 'connect') feed(S, 'airline', 'Terminal placed. Now connect its apron lane to your taxiways so planes can reach the gates.', true);
  if (step === 'done') { a.doneAt = S.simTime; feed(S, 'airline', '🎉 Your first airline contract is up and running!', true); }
  emit(S, { type: 'arcStep', step });
}
function airlinePayday(S, f) {
  if (S.firstPay) return;
  S.firstPay = true;
  const n = f.paxN || 24, cash = ARC.payday + n * ARC.fare;
  earn(S, cash, 'payday'); addXP(S, ARC.paydayXP, 'payday');
  feed(S, 'money', `💰 First passenger payday! ${n} passengers boarded ${f.call} to ${f.from || 'Meridian City'}: +${fmtMoney(inc(cash))} (${fmtMoney(inc(ARC.payday))} launch bonus + ${n} × ${fmtMoney(inc(ARC.fare))}) and +${ARC.paydayXP} XP.${f.crewFuel ? ' (The airline fuelled it itself, so no fuel margin this time.)' : ''}`, true);
  emit(S, { type: 'payday', n, cash, fid: f.id });
}

export function computeStars(S) {
  const rec = S.stats.recent.slice(-40);
  const ontime = rec.length >= 4 ? rec.reduce((a, r) => a + r.ok, 0) / rec.length : 0.8;
  const holding = S.flights.filter(f => f.phase === 'holding' && f.holdT > 60).length;
  const moods = S.stats.moods || [];
  const avgMood = moods.length ? moods.reduce((a, m) => a + m, 0) / moods.length : 0.75;
  const happy = clamp(0.3 + 0.05 * highestTier(S) + 0.6 * avgMood + (S.goalBoost || 0) + (hasB33(S, 'obsdeck') ? U33.obsdeck.happyBonus : 0) + (hasB33(S, 'catering') ? U33.catering.happyBonus : 0) - 0.08 * holding, 0.1, 1);
  const airlinesActive = Object.values(S.contracts).some(c => c.state === 'active');
  const fireCover = buildings(S).some(b => b.kind === 'firestation') || S.vehicles.some(v => v.type === 'fire') || S.crews.fire > 0;
  const broken = runways(S).filter(r => r.broken).length;
  const hz = runways(S).filter(r => r.hazard).length;
  const safety = clamp(0.72 + (fireCover || !airlinesActive ? 0.22 : 0) + (hasB33(S, 'security') ? U33.security.safetyBonus : 0) - broken * 0.25 - hz * 0.15 - (S.safetyHits || 0) * 0.1, 0.1, 1);
  const cs = Object.values(S.contracts).filter(c => c.state === 'active');
  const contract = cs.length ? cs.reduce((a, c) => a + c.sat, 0) / cs.length / 100 : 0.62;
  const parts = { ontime, happy, safety, contract };
  let target = clamp(1 + 4 * (ontime + happy + safety + contract) / 4, 1, 5);
  // update 8: no history yet means no earned rating. Hold near 3.0 until about 4 flights have been handled, then blend in.
  if (S.intro) { const n = rec.length, w = n < 4 ? 0 : Math.min(1, (n - 3) / 8); target = 3 + (target - 3) * w; }
  return { parts, target };
}

function breakdowns(S, dt) {
  S.nextBreakdown -= dt;
  if (S.nextBreakdown > 0) return;
  S.nextBreakdown = LIVE.breakdownEvery * rr(S, 0.7, 1.4);
  const rws = runways(S).filter(r => !r.broken);
  if (!rws.length) return;
  const r = pick(S, rws);
  const t = rr(S, 0.15, 0.85);
  const L = rwyLen(r), nx = -(r.b.z - r.a.z) / L, nz = (r.b.x - r.a.x) / L;
  const side = rnd(S) < 0.5 ? -1 : 1;
  r.broken = { x: r.a.x + (r.b.x - r.a.x) * t + nx * (r.w / 2 + 1.2) * side, z: r.a.z + (r.b.z - r.a.z) * t + nz * (r.w / 2 + 1.2) * side, t: S.simTime };
  feed(S, 'broken', `Edge lights failed on RWY ${rwyName(r)}. ${S.crews.ops > 0 ? 'Maintenance is heading out' : 'Drive the ops truck to the orange cone to fix it'} (night landings blocked until fixed).`, true);
}

// ---------------------------------------------------------------- spawning
function airborneCount(S) { return S.flights.filter(f => ['inbound', 'holding', 'approach'].includes(f.phase)).length; }
export function trafficFactor(S) {
  const crew = Object.values(S.crews).reduce((a, n) => a + n, 0);
  const setting = S.testMode ? ({ quiet: 0.6, normal: 1, busy: 1.7 }[S.traffic || 'normal'] || 1) : 1;
  return { rate: Math.min(2.2, 1 + crew * 0.12) * setting, maxAir: Math.min(5, LIVE.maxAirborne + Math.floor(crew / 3) + (setting > 1 ? 1 : 0)) };
}
function spawning(S, dt) {
  const night = WX.nightFactor(S) > 0.6;
  const TF = trafficFactor(S);
  const hasRunway = runways(S).length > 0;
  if (!hasRunway) return;
  U_H.freeGA = () => freeStands(S, 'ga').length;
  try { spawnU25(S, dt, U_H, { air: () => airborneCount(S), max: TF.maxAir }); } catch (e) { if (!S._u25Err) { console.warn('u25 spawn', e); Object.defineProperty(S, '_u25Err', { value: true, enumerable: false }); } }   // update 25
  U_H.freeStands = (cls) => freeStands(S, cls).length;
  U_H.inbound = (cls) => S.flights.filter(f => f.cls === cls && ['inbound', 'holding', 'approach', 'rollout', 'taxiIn'].includes(f.phase)).length;
  U_H.rwyOk = (cls) => runways(S).some(r => rwyLen(r) >= AC[cls].need && (r.wr || 2) >= REQ_WIDTH[cls].rwy);
  try { spawnU26(S, dt, U_H, { air: () => airborneCount(S), max: TF.maxAir }); } catch (e) { if (!S._u26Err) { console.warn('u26 spawn', e); Object.defineProperty(S, '_u26Err', { value: true, enumerable: false }); } }   // update 26: overnight freighters
  S.spawn.ga -= dt;
  if (S.spawn.ga <= 0) {
    S.spawn.ga = rr(S, ...LIVE.gaEvery) * (night ? 2 : 1) / TF.rate;
    if (airborneCount(S) < TF.maxAir && freeStands(S, 'ga').length > S.flights.filter(f => ['inbound', 'holding', 'approach', 'rollout', 'taxiIn'].includes(f.phase) && f.cls === 'ga').length) spawnFlight(S, 'ga');
  }
  for (const k in S.contracts) {
    const c = S.contracts[k];
    if (c.state !== 'active') continue;
    if (S.spawn.airline[k] === undefined) S.spawn.airline[k] = rr(S, 10, 40);
    S.spawn.airline[k] -= dt;
    if (S.spawn.airline[k] <= 0) {
      S.spawn.airline[k] = rr(S, ...LIVE.airlineEvery) * (night ? 2.2 : 1) / TF.rate;
      const cls = AIRLINES[k].cls;
      const inbound = S.flights.filter(f => f.cls === cls && !['parked', 'pushback', 'taxiOut', 'deice', 'holdShort', 'lineup', 'takeoff', 'departed', 'divert'].includes(f.phase)).length;
      if (airborneCount(S) < TF.maxAir + 1 && freeStands(S, cls).length > inbound) { let cx = false; try { cx = snowCancel(S, k, U_H); } catch (e) { } if (!cx) spawnFlight(S, cls, k); }   // update 26: snow can cancel it (not with a De-icing Pad)
    }
  }
}

// ---------------------------------------------------------------- main live tick
let simClock = 0;
export function tick(S, dt) {
  dt = Math.min(dt, 0.25);
  simClock += dt;
  const speed = S.testMode ? (S.speed || 1) : 1;
  calendar(S, dt * speed, true);
  const g = getGraph(S);
  for (const k of ['A', 'B']) updatePlayer(S, k, dt);
  for (const k of ['A', 'B']) fuelJobTick(S, k, dt, true);   // update 20: hands-on fueling finishes here (host only)
  for (const k of ['A', 'B']) mxJobTick(S, k, dt, true, U_H);   // update 25: hands-on inspections
  for (const v of S.vehicles) updateVehicle(S, v, dt, g, simClock);
  fuelSupplyTick(S, dt);   // update 25: trucks fill up at the pump / fuel farm
  U_H.route = (a, b) => route(S, g, a, b);
  mechTick(S, dt, U_H);   // update 25: the hired mechanic
  if (S.intro && S.intro.step !== 'done') introTick(S, dt, INTRO_H);
  landTick(S, dt, LS_H);   // update 17: cars and travelers
  const quiet = introBlocks(S);
  try { interiorTick(S, dt, IN_H, quiet || introOn(S)); } catch (e) { if (!S._inErr) { console.warn('interior', e); Object.defineProperty(S, '_inErr', { value: true, enumerable: false }); } }   // update 19
  if (!quiet) spawning(S, isHolidayRush(S) ? dt * U33.holiday.spawnMult : dt);
  try { u33Tick(S, dt, true, U_H); } catch (e) { if (!S._u33Err) { console.warn('u33 tick', e); Object.defineProperty(S, '_u33Err', { value: true, enumerable: false }); } }
  for (const f of S.flights) updateFlight(S, f, dt, g);
  for (const f of S.flights) if (f.phase === 'departed') releaseFlight(S, f);
  S.flights = S.flights.filter(f => f.phase !== 'departed');
  if (!quiet && !cozyHold(S)) { breakdowns(S, dt); hazards(S, dt); }   // update 15: cozy events come before anything punishing
  for (const k of ['A', 'B']) { const p = S.players[k]; if (p.wave > 0) p.wave -= dt; }
  S._starT = (S._starT || 0) - dt;
  if (S._starT <= 0) {
    S._starT = 3;
    if (!introOn(S)) ensureGoals(S);   // update 8: no daily goals until the tutorial is done
    if ((S.safetyHits || 0) > 0 && rnd(S) < 0.01) S.safetyHits--;
    if (!S.testMode) S.wallet = cents(S.wallet);
    arcTick(S); crewTick(S); prepTick(S); cozyTick(S);
    if (!introOn(S)) { try { buildGoalTick(S); } catch (e) { if (!S._u31Err) { console.warn('u31 goals', e); Object.defineProperty(S, '_u31Err', { value: true, enumerable: false }); } } }   // update 31
    updateContracts(S);
    const st = computeStars(S);
    S.stars += (st.target - S.stars) * starLerp(S);
    S.starParts = st.parts;
  }
}
// update 8: new airports ease their rating in slowly while the first flights are handled
function starLerp(S) {
  if (!S.intro) return 0.08;
  const n = (S.stats.recent || []).length;
  return n < 4 ? 0.02 : n < 10 ? 0.04 : 0.08;
}

// ---------------------------------------------------------------- offline catch-up
// A11: short absences (a reload, switching apps) are simulated live so planes keep their places
export function catchUpShort(S, seconds) {
  if (introOn(S)) return { seconds, landings: 0, diverts: 0, income: 0, wages: 0, xp: 0, levels: 0, reasons: {}, short: true, skipped: true };   // update 8: the tutorial never fast-forwards
  const b = { landings: S.stats.landings, diverts: S.stats.diverts, income: S.stats.income, wages: S.stats.wages, xp: S.xp, level: S.level, by: { ...(S.stats.by || {}) }, cost: { ...(S.stats.cost || {}) } };
  const reasons = {};
  for (let t = 0; t < seconds; t += 0.1) tick(S, Math.min(0.1, seconds - t));
  return { landings: S.stats.landings - b.landings, diverts: S.stats.diverts - b.diverts, income: S.stats.income - b.income, wages: S.stats.wages - b.wages, xp: S.xp - b.xp, levels: S.level - b.level, reasons, short: true, ...awayExtras(S, b, { unfueled: 0, xpWanted: 0 }, seconds) };
}
export function catchUp(S, seconds) {
  if (introOn(S)) return { seconds, landings: 0, diverts: 0, income: 0, wages: 0, xp: 0, levels: 0, reasons: {}, skipped: true };   // update 8: no night catch-up while the tutorial is running
  seconds = Math.min(seconds, 30 * 86400);
  const b = { landings: S.stats.landings, diverts: S.stats.diverts, income: S.stats.income, wages: S.stats.wages, xp: S.xp, level: S.level, feedLen: S.feed.length, by: { ...(S.stats.by || {}) }, cost: { ...(S.stats.cost || {}) } };
  const away = { unfueled: 0, fixed: 0, hazards: 0, xpWanted: 0 };
  const xpBudget = XP.away.perDay * seconds / 86400;   // update 10: at most ~80 XP per day away
  let xpGiven = 0;
  // resolve live traffic honestly: parked/taxiing planes depart, airborne ones land elsewhere quietly
  for (const f of S.flights) {
    if (['parked', 'pushback', 'taxiOut', 'deice', 'holdShort', 'lineup', 'takeoff', 'taxiIn', 'rollout'].includes(f.phase)) { S.stats.departures++; recordOutcome(S, f, true); }
  }
  S.flights = []; S.standOcc = {}; S.rwyLock = {};
  for (const v of S.vehicles) { if (v.parked) { v.task = null; v.spd = 0; continue; } if (v.task || !v.driver) { v.task = null; v.x = v.home.x; v.z = v.home.z; v.yaw = v.home.yaw; v.spd = 0; } }   // update 24: parked vehicles stay where they were left
  const g = getGraph(S);
  // reachability cache: rwy|cls -> bool
  const reach = {};
  const canReach = (r, cls) => {
    const k = r.id + '|' + cls;
    if (reach[k] !== undefined) return reach[k];
    let ok = false;
    const rn = g.runwayNodes[r.id] || [];
    for (const s of stands(S)) {
      if (s.size < AC[cls].size || !g.standNodes[s.id]) continue;
      const res = dijkstra(g, g.standNodes[s.id].park, new Set([s.id]));
      if (rn.some(n => isFinite(res.dist[n.node]))) { ok = true; break; }
    }
    return (reach[k] = ok);
  };
  const reasons = {};
  let shopRate = 0; try { shopRate = offlineShopRate(S); } catch (e) { }   // update 19
  const resolve = (cls, airline, kind = null) => {   // update 25: kind = 'school' | 'diner' | 'biz' for the new buildings' traffic
    let why = 'No runway';
    for (const r of runways(S)) {
      if (!canReach(r, cls)) { why = 'No taxi route to a stand'; continue; }
      for (const E of rwyEnds(r)) {
        const st = rwyStatus(S, r, E, cls, 'arr');
        if (st.open) {
          const A = kind === 'biz' ? acFor({ cls, biz: true }) : AC[cls];
          earn(S, Math.round(A.fees.landing * (r.gravel ? 1 : 1 + PAVED_FEE_BONUS)), 'landing');
          if (kind === 'school') { const L = U25.school, n = (L.tng[0] + L.tng[1]) / 2; earn(S, Math.round(L.tngFee * n + L.lessonFee), 'lessons'); S.stats.tng = (S.stats.tng || 0) + Math.round(n); }
          if (kind === 'diner') earn(S, U25.diner.gaFood, 'diner');
          else if (!kind && cls === 'ga' && hasB(S, 'diner')) earn(S, Math.round(U25.diner.anyGaFood * U25.diner.anyGaFoodAmt), 'diner');
          if (kind === 'biz') earn(S, Math.round((BIZ.pax[0] + BIZ.pax[1]) / 2) * BIZ.vipFee, 'vip');
          if (S.crews.mech > 0 && hasB(S, 'mxhangar')) { const M = U25.mx, sz = A.size, ch = kind === 'biz' ? M.bizChance : (M.chance[cls] || 0), avg = ((M.inspectPay[sz] || 0) + (M.squawkPay[sz] || 0)) / 2 * (kind === 'biz' ? M.bizMult : 1); const amt = Math.round(ch * avg); if (amt > 0) earn(S, amt, 'maintenance'); }
          earn(S, A.fees.park + Math.round(A.fees.pax * (kind === 'cargo' ? 0 : airline ? expectedShare(S) : 1)), 'parking');   // update 17: away, travelers keep coming at the recent rate (update 26: freighters carry no passengers)
          try { offlineExtras(S, cls, airline, kind, { earn: (...a) => earn(...a) }); } catch (e) { }   // update 26: freight, winter bonus, renters, transit fares
          if (airline && shopRate > 0) { const pax = [0, 0, 23, 115, 275][A.size] * 2 * expectedShare(S); const amt = Math.round(shopRate * pax); if (amt > 0) earn(S, amt, 'shops'); }   // update 19
          const fuelOk = S.crews.fuel > 0 && S.vehicles.some(v => v.type === 'fuel');
          if (fuelOk) { earn(S, A.fuel, 'fuel'); spend(S, kind === 'biz' ? fuelCostOf(S, { cls, biz: true }) : fuelCostOf(S, { cls }), 'fuel'); }   // update 25: a Fuel Farm buys fuel cheaper
          else if (A.fuel) away.unfueled++;
          // update 10: landings while away give 40% XP, capped per day away
          const want = (kind === 'biz' ? BIZ.xpLand : XP.landing[cls]) * XP.away.frac + (kind === 'school' ? U25.school.lessonXP * XP.away.frac : 0); away.xpWanted += want;
          const give = Math.max(0, Math.min(want, xpBudget - xpGiven)); xpGiven += give;
          away.frac = (away.frac || 0) + give; const whole = Math.floor(away.frac); if (whole > 0) { away.frac -= whole; addXP(S, whole, 'landing'); }
          S.stats.landings++; S.stats.departures++; S.stats.wx.landed++;
          recordOutcome(S, { airline, cls }, true);
          // while away, unstaffed jobs mean slower turns and grumpier customers (never worse than that)
          let m = 0.85;
          if (cls === 'ga') { if (rnd(S) < 0.8 && !fuelOk) m -= 0.3; }
          else { if (!fuelOk) m -= 0.2; if (!S.crews.ground) m -= 0.15; if (!S.crews.tug) m -= 0.15; }
          recordMood(S, { cls, airline }, clamp(m, 0.2, 1));
          return;
        }
        why = st.why.replace(/RWY \S+ /, 'RWY ');
      }
    }
    S.stats.diverts++; S.stats.wx.diverted++;
    recordOutcome(S, { airline, cls }, false);
    reasons[why] = (reasons[why] || 0) + 1;
  };
  const acc = { ga: 0 };
  let t = 0;
  WX.setPace(DAY_REAL_S / 86400);   // nightly rent keeps the old once-per-real-day pace while away (update 32: a game day = 30 real min)
  for (const k in S.contracts) if (S.contracts[k]) delete S.contracts[k].awayXP;
  try {
  while (t < seconds) {
    const dt = Math.min(50, seconds - t); t += dt;   // update 31: 50 real s = 2 game hours, so day / night traffic is sampled finely
    calendar(S, dt, false);
    // crews keep the field going while everyone is away
    if (S.crews.snow > 0 && S.vehicles.some(v => v.type === 'plow')) for (const r of runways(S)) r.snow.fill(0);
    for (const r of runways(S)) {
      if (r.broken && S.simTime - r.broken.t > (S.crews.ops > 0 ? 1800000 : 7200000)) { doRepair(S, r, null); away.fixed++; }
      if (r.hazard) { r.hazard = null; away.hazards++; }   // hazards never outlast an absence
    }
    const h = WX.localHour(S);
    const day = h >= 7 && h < 21;
    if (stands(S).length && !introBlocks(S)) acc.ga += dt / 3600 * (day ? OFFLINE.gaDay : OFFLINE.gaNight);
    while (acc.ga >= 1) { acc.ga -= 1; resolve('ga', null); }
    // update 25: Flight School trainers, diner fly-ins and cars, business jets
    if (stands(S).length && !introBlocks(S)) {
      const R = offlineRates(S, day);
      for (const k of ['school', 'diner', 'biz']) { acc[k + '25'] = (acc[k + '25'] || 0) + dt / 3600 * R[k]; while (acc[k + '25'] >= 1) { acc[k + '25'] -= 1; resolve('ga', null, k); } }
      acc.cars25 = (acc.cars25 || 0) + dt / 3600 * R.cars; while (acc.cars25 >= 1) { acc.cars25 -= 1; earn(S, U25.diner.carFood, 'diner'); }
      // update 26: overnight freighters (a ramp stand that the runway can reach)
      acc.cargo26 = (acc.cargo26 || 0) + dt / 3600 * (stands(S).some(s => s.size >= 2) ? offlineCargoRate(S, h) : 0);
      while (acc.cargo26 >= 1) { acc.cargo26 -= 1; resolve('regional', null, 'cargo'); }
    }
    for (const k in S.contracts) {
      if (S.contracts[k].state !== 'active') continue;
      const cls = AIRLINES[k].cls;
      if (gatesFor(S, cls) < 1) continue;
      acc[k] = (acc[k] || 0) + dt / 3600 * (day ? OFFLINE.airlineDay : OFFLINE.airlineNight);
      while (acc[k] >= 1) { acc[k] -= 1; resolve(cls, k); }
    }
    if (S.stats.recent.length > 60) S.stats.recent.splice(0, S.stats.recent.length - 60);
  }
  } finally { WX.setPace(1); for (const k in S.contracts) if (S.contracts[k]) delete S.contracts[k].awayXP; }
  const st = computeStars(S);
  S.stars += (st.target - S.stars) * Math.min(1, seconds / 86400);
  S.starParts = st.parts;
  updateContracts(S);
  const sum = {
    seconds, landings: S.stats.landings - b.landings, diverts: S.stats.diverts - b.diverts,
    income: S.stats.income - b.income, wages: S.stats.wages - b.wages, xp: S.xp - b.xp, levels: S.level - b.level, reasons,
    ...awayExtras(S, b, away, seconds),
  };
  if (seconds > 120) {
    const rs = Object.entries(reasons).map(([k, v]) => `${k} ×${v}`).join('; ');
    feed(S, 'away', `While you were away (${fmtDur(seconds)}): ${sum.landings} landings, ${sum.diverts} diverted${rs ? ` (${rs})` : ''}, earned ${fmtMoney(sum.income)}, crew pay ${fmtMoney(sum.wages)}.`, false);
  }
  // seed a couple of parked planes so the field looks lived-in
  if (!introBlocks(S)) seedParked(S, g);
  refillAll(S);   // update 25: the crews topped the fuel trucks up while you were away
  if (S.mx) { for (const k of ['A', 'B']) if (S.players[k]) S.players[k].mxJob = null; S.mx.jobs = []; S.mx.n++; }
  return sum;
}

// update 10: the numbers behind the "While you were gone" card
function awayExtras(S, b, away, seconds) {
  const by = S.stats.by || {}, cost = S.stats.cost || {}, d = (k) => (by[k] || 0) - (b.by[k] || 0);
  return {
    rent: d('rent'), fuelSales: d('fuel'), fuelCost: (cost.fuel || 0) - (b.cost.fuel || 0), fees: d('landing') + d('parking'),
    nights: Math.floor(seconds / 86400), unfueled: away.unfueled, fixed: away.fixed || 0, hazards: away.hazards || 0, xpCapNote: away.xpWanted > (XP.away.perDay * seconds / 86400) + 0.5,
    level0: b.level, level1: S.level,
  };
}
export function seedParked(S, g) {
  g = g || getGraph(S);
  let n = 0;
  for (const s of stands(S)) {
    if (n >= 2 || s.size !== 1 || S.standOcc[s.id] || !g.standNodes[s.id]) continue;
    if (rnd(S) < 0.4) continue;
    const f = spawnFlight(S, 'ga');
    f.phase = 'parked'; f.x = s.b.x; f.z = s.b.z; f.y = 0; f.yaw = Number.isFinite(s.pyaw) ? s.pyaw : yawOf(s.b.x - s.a.x, s.b.z - s.a.z); f.spd = 0;
    f.plan = { stand: s.id, rwy: null }; f.stay = rr(S, 30, 120); f.needsFuel = rnd(S) < 0.6;
    S.standOcc[s.id] = f.id; n++;
  }
}

export function setOnline(S, slot, on, now = Date.now()) {
  const p = S.players[slot];
  if (!p) return;
  if (!on) {
    if (p.vehicle) { const v = vehById(S, p.vehicle); if (v) { v.driver = null; v.spd = 0; v.task = null; parkVehicle(S, v); } p.vehicle = null; }   // update 24: left where it was
    if (p.mxJob) { const f = S.flights.find(f => f.id === p.mxJob.fid); if (f && f.mxBy === slot) f.mxBy = null; p.mxJob = null; }   // update 25
    p.online = false; p.input = null; p.target = null; p.lastSeen = now;
  } else p.online = true;
}

// ---------------------------------------------------------------- co-op guest replica (update 5)
// The guest's copy of the airport does not run the airport itself (the host does). It only moves the
// guest's own avatar and the vehicle they drive, and lets the clock tick between host snapshots.
export function replicaTick(S, me, dt) {
  dt = Math.min(dt, 0.25);
  simClock += dt;
  const speed = S.testMode ? (S.speed || 1) : 1;
  if (S.clk && introOn(S)) WX.slideClock(S, dt * speed * 1000);   // same as the host's calendar
  S.simTime += dt * speed * 1000;
  updatePlayer(S, me, dt);
  fuelJobTick(S, me, dt, false);   // update 20: the guest only runs its own clock; the host posts the fuel
  mxJobTick(S, me, dt, false, U_H);   // update 25
  const p = S.players[me];
  if (p && p.vehicle) {
    const v = S.vehicles.find(v => v.id === p.vehicle);
    if (v && v.driver === me) updateVehicle(S, v, dt, getGraph(S), simClock);
  }
  for (const k of ['A', 'B']) { const q = S.players[k]; if (q.wave > 0) q.wave -= dt; }
}
// is this vehicle being dragged by a plane it is pushing/towing (host-authoritative pose)?
export function vehicleAttached(S, v) {
  return !!S.flights.find(f => (f.tugBy === v.id && f.phase === 'pushback') || (f.towBy === v.id && ['taxiIn', 'taxiOut'].includes(f.phase)));
}
