// Player intents -> validated state changes. On a future server this is the message handler.
import { FUEL_SECS, CLOCK_RATE , U33 } from './data.js';
import { BUILD, VEHICLES, CREWS, AIRLINES, XP, runwayCost, taxiwayCost, runwayCapFt, ft, FT_PER_UNIT, PARCEL, parcelPrice, BIG_SPEND, TERMINAL_LEVEL, START_WALLET, AC, OUTFITS, PAVE_COST_PER_BLOCK } from './data.js';
import { distToSeg, projT, clamp, inOBB, toWorld, fmtMoney, segIntersect, obbCorners, angDiff, pushOut } from './util.js';
import { nid, objById, vehById, placeBuilding, parcelAt, parcelRect, ownsPoint, obbOf, runways, buildings, highestTier, terminalLayout } from './world.js';
import { parkVehicle } from './sim.js';
import { crewHopOut } from './crew.js';   // update 28
import { feed, emit, addXP, spend, earn, getGraph, rwyEnds, rwyName, rwyLen, doRefuel, doRepair, levelFor, seedParked, spawnFlight, reroute, autoTow, gatesConnected } from './sim.js';
import { doBags, doPush, doMarshal, doRespond, clearHazard, clearTakeoff, goalTick, isReady } from './jobs.js';
import { autoConnect } from './landside.js';
import { HIRE_FEE_DAYS, vehicleCost } from './data.js';
import * as WX from './weather.js';
import { startFix, skipIntro, buildLocked } from './intro.js';
import { HINT_KEYS, upgrade30 } from './u30.js';   // update 30
import { DEV } from '../dev.js';
import { cleanAv } from './avatar.js';
import { introHelpers } from './sim.js';
import { standWidth } from './graph.js';
import { connectorPath } from './siting.js';
import { cmdGoIn, cmdGoOut, cmdPlace, cmdRemove, doTask } from './interior.js';
import { introOn, worn as introWorn } from './intro.js';
import { curbRect, cellHitsLocalRect } from './blocks.js';
import { resolveEmergency } from './u33.js';   // update 35: was missing, so tapping an emergency option threw and did nothing
import { u25Helpers } from './sim.js';
import { blockTool, hwyRow, previewBlocks, addBlock, rebuildPavement, occMap, ckey, cellCenter, blockCells, toolBlock, runwayRuns, runCells, CELL } from './blocks.js';
import { truckCan, truckGal, galNeed, mxStart } from './u25.js';   // update 25

export const SNAP_D = 7;
const IN_H = { feed: (...a) => feed(...a), emit: (...a) => emit(...a), addXP: (...a) => addXP(...a), spend: (...a) => spend(...a), earn: (...a) => earn(...a), introOn: (S) => introOn(S), worn: (S, b) => introWorn(S, b), refund: (S, amt) => { if (!S.testMode) S.wallet = Math.round((S.wallet + amt) * 100) / 100; } };

// --------------------------------------------------------------- pricing & gates
export function toolCost(S, tool, params = {}) {
  const B = BUILD[tool];
  if (tool === 'runway') return runwayCost(params.len || 140);
  if (tool === 'taxiway') return taxiwayCost(params.len || 16);
  return B.cost || 0;
}
export function toolLocked(S, tool) {
  if (S.testMode) return null;
  const B = BUILD[tool];
  if (S.level < B.level) return `Unlocks at level ${B.level}`;
  // update 8: the Runway tool stays usable (lengthen / paint onto the existing runway). A second, separate runway is refused in blocks.js until level 12.
  return null;
}
function canAfford(S, cost) { return S.testMode || S.wallet >= cost; }

// --------------------------------------------------------------- snapping
export function snapPoint(S, p, opts = {}) {
  let best = null, bd = opts.dist || SNAP_D;
  for (const o of S.objects) {
    if (o.type !== 'runway' && o.type !== 'taxiway') continue;
    for (const e of [o.a, o.b]) { const d = Math.hypot(e.x - p.x, e.z - p.z); if (d < bd * 0.8) { bd = d; best = { x: e.x, z: e.z, on: o.id }; } }
  }
  if (best) return best;
  bd = opts.dist || SNAP_D;
  for (const o of S.objects) {
    if (o.type !== 'runway' && o.type !== 'taxiway') continue;
    const d = distToSeg(p, o.a, o.b);
    if (d < bd) {
      const t = clamp(projT(p, o.a, o.b), 0, 1);
      bd = d; best = { x: o.a.x + (o.b.x - o.a.x) * t, z: o.a.z + (o.b.z - o.a.z) * t, on: o.id };
    }
  }
  return best;
}
export function snapAngle(a, b, stepDeg) {
  const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
  const ang = Math.atan2(dz, dx), st = stepDeg * Math.PI / 180;
  const sa = Math.round(ang / st) * st;
  return { x: a.x + Math.cos(sa) * L, z: a.z + Math.sin(sa) * L };
}

// --------------------------------------------------------------- validation
function pointsAlong(a, b, step = 3) {
  const L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / step)), out = [];
  for (let i = 0; i <= n; i++) out.push({ x: a.x + (b.x - a.x) * i / n, z: a.z + (b.z - a.z) * i / n });
  return out;
}
function landCheck(S, pts) {
  const missing = new Set();
  for (const p of pts) { const i = parcelAt(p.x, p.z); if (i < 0) return { ok: false, why: 'Outside the map' }; if (!S.parcels[i]) missing.add(i); }
  return missing.size ? { ok: false, why: 'Needs land you don’t own', parcels: [...missing] } : { ok: true };
}
function hitsBuilding(S, pts, pad, ignore) {
  for (const b of buildings(S)) {
    if (ignore && ignore.has(b.id)) continue;
    for (const p of pts) if (inOBB(p, obbOf(b), pad)) return b;
  }
  return null;
}

// Validate a draw (runway/taxiway/stand) or place (building) preview. Returns {ok, why, cost, parcels, ...}
export function previewBuild(S, tool, P, opts = {}) {
  const B = BUILD[tool];
  const ign = opts.ignore || null;   // update 32: moving an existing building ignores itself and its own gates / apron lane
  const locked = ign ? null : toolLocked(S, tool);
  if (locked) return { ok: false, why: locked };
  if (B.kind === 'draw') {
    const a = P.a, b = P.b, len = Math.hypot(b.x - a.x, b.z - a.z);
    const res = { len, lenFt: ft(len), cost: 0 };
    if (tool === 'runway') {
      res.cost = runwayCost(len);
      if (len < 48) return { ...res, ok: false, why: 'Too short (min 1,200 ft)' };
      const cap = S.testMode ? 99999 : runwayCapFt(S.level);
      if (len * FT_PER_UNIT > cap + 1) return { ...res, ok: false, why: `Max ${cap.toLocaleString()} ft at level ${S.level}` };
      if (len > 560) return { ...res, ok: false, why: 'Too long for the map' };
    } else if (tool === 'taxiway') {
      res.cost = taxiwayCost(len);
      if (len < 6) return { ...res, ok: false, why: 'Drag a little further' };
    } else {
      res.cost = B.cost;
      if (len < 8) return { ...res, ok: false, why: 'Drag from a taxiway to the parking spot' };
      if (len > 40) return { ...res, ok: false, why: 'Keep stands shorter than 1,000 ft' };
      if (!snapPoint(S, a, { dist: 3 })) return { ...res, ok: false, why: 'Start the stand on a taxiway' };
    }
    const w = tool === 'runway' ? B.w : tool === 'taxiway' ? B.w : standWidth(B.standSize);
    const pts = pointsAlong(a, b);
    const lc = landCheck(S, pts);
    const hit = hitsBuilding(S, pts, w / 2 - 0.5);
    if (hit) return { ...res, ok: false, why: `Blocked by ${BUILD[hit.kind].name}` };
    if (!canAfford(S, res.cost)) return { ...res, ok: false, why: `Needs ${fmtMoney(res.cost)}` };
    if (!lc.ok) return { ...res, ok: S.testMode, why: S.testMode ? 'Land bought automatically (Test mode)' : lc.why, parcels: lc.parcels, landNeeded: true };
    return { ...res, ok: true };
  }
  if (B.kind === 'place') {
    const b = { x: P.x, z: P.z, yaw: P.yaw || 0, w: B.w, d: B.d };
    const res = { cost: B.cost };
    const corners = obbCorners(obbOf(b));
    const pts = [...corners, { x: b.x, z: b.z }];
    const L = terminalLayout(tool);
    if (L.lane) {
      pts.push(toWorld(b, L.lane.x0, L.lane.z), toWorld(b, L.lane.x1, L.lane.z));
      L.gates.forEach(g => pts.push(toWorld(b, g.lx, g.parkZ)));
    }
    const lc = landCheck(S, pts);
    if (L.lane) {
      const extra = [...pointsAlong(toWorld(b, L.lane.x0, L.lane.z), toWorld(b, L.lane.x1, L.lane.z), 2)];
      L.gates.forEach(g => extra.push(...pointsAlong(toWorld(b, g.lx, g.entryZ), toWorld(b, g.lx, g.parkZ + [0, 5.5, 9, 12, 17][g.size]), 2)));
      const hit = hitsBuilding(S, extra, 3.5, ign ? new Set([ign]) : null);
      if (hit) return { ...res, ok: false, why: `Gates would hit the ${BUILD[hit.kind].name}` };
      for (const r of runways(S)) if (extra.some(p => distToSeg(p, r.a, r.b) < r.w / 2 + 4)) return { ...res, ok: false, why: 'Gates would sit on the runway' };
    }
    for (const o of buildings(S)) {
      if (ign && o.id === ign) continue;
      const ob = obbOf(o, 1);
      if (corners.some(c => inOBB(c, ob)) || obbCorners(ob).some(c => inOBB(c, obbOf(b))) || inOBB(b, ob)) return { ...res, ok: false, why: `Overlaps ${BUILD[o.kind].name}` };
    }
    // update 28: the De-icing Pad is itself a slab of pavement: it may sit on concrete and on empty ramp / tie-down squares (they are
    // repaved as concrete under it)
    const pavePad = tool === 'deicepad', overStands = new Set();
    for (const o of S.objects) {
      if (o.type !== 'runway' && o.type !== 'taxiway' && o.type !== 'stand') continue;
      if (ign && o.parent === ign) continue;
      const w = o.type === 'stand' ? standWidth(o.size) : o.w;
      if (pavePad && o.type === 'stand' && o.block && !o.parent) {
        const blk = (S.blocks || []).find(x => x.id === o.block);
        if (blk && blockCells(blk).some(c => inOBB(cellCenter(c.gx, c.gz), obbOf(b), 4.5)) || (o.foot && inOBB({ x: (o.foot.x0 + o.foot.x1) / 2, z: (o.foot.z0 + o.foot.z1) / 2 }, obbOf(b), 0))) {
          if (S.standOcc[o.id]) return { ...res, ok: false, why: `A plane is parked on ${o.label || 'that stand'}` };
          overStands.add(o.block); continue;
        }
        continue;
      }
      const lim = w / 2 - 0.5;
      if (pointsAlong(o.a, o.b, 2).some(p => inOBB(p, obbOf(b), lim))) return { ...res, ok: false, why: 'Sits on pavement' };
    }
    if (overStands.size) res.repave = [...overStands];
    { const h = hwyRow(S); if (h !== null) { const hz = h * CELL + CELL / 2; if ([...corners, b].some(c => Math.abs(c.z - hz) < 9) || (Math.min(...corners.map(c => c.z)) < hz && Math.max(...corners.map(c => c.z)) > hz)) return { ...res, ok: false, why: 'Sits on Hwy 9' }; } }   // update 17
    { const CR = curbRect({ kind: tool }); if (CR) for (const bl of S.blocks || []) if (bl.k !== 'pad') for (const c of blockCells(bl)) if (cellHitsLocalRect(b, c.gx, c.gz, CR)) return { ...res, ok: false, why: 'The front curb would sit on a road: leave a square in front of it' }; }   // update 24
    for (const bl of S.blocks || []) for (const c of blockCells(bl)) {
      if (bl.k === 'pad' || (pavePad && overStands.has(bl.id))) continue;   // update 24: buildings may sit on concrete (update 28: + De-icing Pad over ramp squares)
      const cc = cellCenter(c.gx, c.gz);
      if (inOBB(cc, obbOf(b), 4.5)) return { ...res, ok: false, why: 'Sits on pavement blocks' };
      if (bl.k === 'runway') {
        if (inOBB(cc, obbOf(b), 9)) return { ...res, ok: false, why: 'Too close to a runway' };
        if (L.lane && L.gates.some(g => { const pk = toWorld(b, g.lx, g.parkZ); return Math.hypot(pk.x - cc.x, pk.z - cc.z) < [0, 5.5, 9, 12, 17][g.size] + 9; })) return { ...res, ok: false, why: 'Gates too close to a runway' };
        if (L.lane && distToSeg(cc, toWorld(b, L.lane.x0, L.lane.z), toWorld(b, L.lane.x1, L.lane.z)) < 12) return { ...res, ok: false, why: 'Apron lane too close to a runway' };
      }
      if (L.lane) {
        const lanePts = pointsAlong(toWorld(b, L.lane.x0, L.lane.z), toWorld(b, L.lane.x1, L.lane.z), 2);
        L.gates.forEach(g => lanePts.push(...pointsAlong(toWorld(b, g.lx, g.entryZ), toWorld(b, g.lx, g.parkZ), 2)));
        if (lanePts.some(p => Math.abs(p.x - cc.x) < 6.5 && Math.abs(p.z - cc.z) < 6.5)) return { ...res, ok: false, why: 'Apron lane would cover blocks: leave one row free next to it' };
      }
    }
    if (ign) {   // update 32: a move is free, but nothing may stand where the building lands
      res.cost = 0;
      const ob = obbOf(b, 1.5);
      for (const f of S.flights) if (GROUND_PH.has(f.phase) && inOBB({ x: f.x, z: f.z }, ob, AC[f.cls].rad)) return { ...res, ok: false, why: `${f.call} is in the way` };
    }
    if (!canAfford(S, res.cost)) return { ...res, ok: false, why: `Needs ${fmtMoney(res.cost)}` };
    if (!lc.ok) return { ...res, ok: S.testMode, why: S.testMode ? 'Land bought automatically (Test mode)' : lc.why, parcels: lc.parcels, landNeeded: true };
    return { ...res, ok: true };
  }
  return { ok: true, cost: B.cost || 0 };
}

function bigSpendCheck(S, slot, cost, what) {
  if (S.testMode || cost < BIG_SPEND(S.wallet)) return;
  const other = slot === 'A' ? 'B' : 'A';
  const on = S.players[other].name || 'your partner';
  feed(S, 'money', `Heads-up for ${on}: ${S.players[slot].name} spent ${fmtMoney(cost)} on ${what}.`, true, slot);
}

function buildXP(S, B) { addXP(S, XP.build[B.size] || 15, 'build'); }
function bump(S) { S.ver.layout++; }
const GROUND_PH = new Set(['rollout', 'taxiIn', 'parked', 'pushback', 'taxiOut', 'deice', 'holdShort', 'lineup']);

// --------------------------------------------------------------- command dispatch
export function apply(S, slot, cmd) {
  const p = S.players[slot];
  const name = p && p.name || 'Someone';
  switch (cmd.type) {
    case 'input': { p.input = { x: cmd.x, z: cmd.z }; return { ok: true }; }
    case 'walkTo': { if (!p.vehicle) p.target = { x: cmd.x, z: cmd.z }; return { ok: true }; }
    case 'enter': {
      const v = vehById(S, cmd.id);
      if (!v) return { ok: false, why: 'No vehicle' };
      if (v.driver && v.driver !== slot) return { ok: false, why: `${S.players[v.driver].name} is driving that one` };
      if (Math.hypot(v.x - p.x, v.z - p.z) > 9) return { ok: false, why: 'Walk closer first' };
      if (p.vehicle) return { ok: false, why: 'Already driving' };
      if (v.task && v.task.fid) { const f = S.flights.find(f => f.id === v.task.fid); if (f) { if (f.fuelBy === v.id) f.fuelBy = null; if (f.bagBy === v.id) f.bagBy = null; if (f.tugTask === v.id) f.tugTask = null; } }
      if (v.task && v.task.rid) { const r = objById(S, v.task.rid); if (r && r.broken) r.broken.by = null; }
      if (v.crew) crewHopOut(S, v);   // update 28: the crew worker hands it over and walks back to the post
      v.task = null; v.driver = slot; p.vehicle = v.id; p.target = null; delete v.parked; delete v.parkedAt;   // update 24: driving it again hands it back to the crew when you leave it at home
      return { ok: true };
    }
    case 'exit': {
      if (p.fuelJob) return { ok: false, why: 'Finish fueling first' };   // update 20
      const v = vehById(S, p.vehicle);
      let parked = false;
      if (v) {
        v.driver = null; v.spd = 0; v.task = null;
        parked = parkVehicle(S, v);   // update 24: it stays exactly where you left it (crew only take it back from its home spot)
        const side = toWorld({ x: v.x, z: v.z, yaw: v.yaw }, -3.2, 0);
        p.x = side.x; p.z = side.z;
      }
      p.vehicle = null;
      return { ok: true, parked };
    }
    // update 19: walk into a terminal and back out; place / remove interior items; quick tasks inside
    case 'goIn': return cmdGoIn(S, slot, cmd, IN_H);
    case 'goOut': return cmdGoOut(S, slot, cmd, IN_H);
    case 'iPlace': return cmdPlace(S, slot, cmd, IN_H);
    case 'iRemove': return cmdRemove(S, slot, cmd, IN_H);
    case 'iTask': return doTask(S, slot, cmd.id, IN_H);
    case 'refuel': {   // update 20: a short, unskippable fueling job (out of the truck, hose on, pump, hose off); the fuel posts when it ends
      const v = vehById(S, p.vehicle), f = S.flights.find(f => f.id === cmd.fid);
      if (!v || v.type !== 'fuel' || !f || f.phase !== 'parked') return { ok: false, why: 'Drive the fuel truck next to a parked plane' };
      if (p.fuelJob) return { ok: false, why: 'Already fueling' };
      if (f.fueled) return { ok: false, why: `${f.call} is already fueled` };
      if (!truckCan(S, v, f)) return { ok: false, why: `The truck has ${Math.round(truckGal(v)).toLocaleString()} gal left and ${f.call} needs ${galNeed(f).toLocaleString()}: park it by the ⛽ Fuel Pump or 🛢️ Fuel Farm to refill` };   // update 25
      const o = S.players[slot === 'A' ? 'B' : 'A'];
      if (o && o.fuelJob && o.fuelJob.fid === f.id) return { ok: false, why: `${o.name || 'Your partner'} is fueling ${f.call}` };
      p.fuelJob = { fid: f.id, vid: v.id, t: 0, dur: FUEL_SECS };
      f.fuelBy = v.id; v.spd = 0; p.input = { x: 0, z: 0 };
      return { ok: true, dur: FUEL_SECS };
    }
    case 'mxFix': return mxStart(S, slot, cmd.fid);
    case 'emergChoice': return resolveEmergency(S, slot, cmd.choice, u25Helpers());
    case 'upgradeBuilding': {
      const o = objById(S, cmd.id);
      if (!o || o.type !== 'building' || o.kind !== 'weatherstation') return { ok: false, why: 'Cannot upgrade this building' };
      const cur = Math.max(1, Math.min(3, Math.round(o.tier || 1)));
      if (cur >= 3) return { ok: false, why: 'Already at max tier (Doppler Radar Tower)' };
      const next = cur + 1, spec = U33.wxTiers[next];
      if (!S.testMode && S.level < spec.level) return { ok: false, why: `Unlocks at Level ${spec.level}` };
      if (!canAfford(S, spec.cost)) return { ok: false, why: `Need ${fmtMoney(spec.cost)}` };
      spend(S, spec.cost);
      o.tier = next;
      bump(S);
      addXP(S, next === 2 ? 40 : 80, 'build');
      feed(S, 'build', `📡 ${p.name} upgraded Weather Station to Tier ${next}: ${spec.name} (${spec.days}-day forecast)!`, true, slot);
      return { ok: true, tier: next };
    }   // update 25: inspect / fix a visiting plane by hand (Maintenance Hangar)
    case 'repair': {
      const v = vehById(S, p.vehicle), r = objById(S, cmd.rid);
      if (!v || v.type !== 'ops' || !r || !r.broken) return { ok: false };
      doRepair(S, r, slot);
      return { ok: true };
    }
    case 'build': if (buildLocked(S)) return { ok: false, why: 'Fix up the field and look after your first plane first' }; return build(S, slot, cmd);
    case 'remove': return remove(S, slot, cmd.id);
    case 'blocks': if (buildLocked(S)) return { ok: false, why: 'Fix up the field and look after your first plane first' }; return placeBlocks(S, slot, cmd.tool, cmd.cells, cmd.wd);
    // update 12: one tap lays the shortest taxiway connector from a terminal's apron lane to your taxiways
    case 'connectApron': {
      const t = objById(S, cmd.id); if (!t || t.type !== 'building' || !terminalLayout(t.kind).lane) return { ok: false, why: 'Pick a terminal' };
      // update 14: idempotent. Already linked (or just laid a moment ago) means a no-op that costs nothing
      if (gatesConnected(S, 'ga', t.id) || (t.connAt && S.simTime - t.connAt < 30000)) return { ok: true, placed: 0, already: true };
      const path = connectorPath(S, t.kind, t, 8);
      if (!path) return { ok: false, why: 'No short route found: lay taxiway blocks by hand from the apron lane' };
      if (!path.length) return { ok: true, placed: 0 };
      const res = placeBlocks(S, slot, 'taxiway', path, 2);
      if (res && res.ok) t.connAt = S.simTime;
      return res.ok ? { ...res, placed: res.placed === undefined ? path.length : res.placed } : res;
    }
    case 'crewBeat': { if (S.crewArc && cmd.skip) S.crewArc.skip = true; return { ok: true }; }
    case 'fix': return startFix(S, slot, cmd.key);
    case 'introSkip':
      if (slot !== 'A') return { ok: false, why: 'Only the host can skip the tutorial' };
      if (!DEV) return { ok: false, why: 'The tutorial can’t be skipped' };
      return skipIntro(S, introHelpers());
    case 'bags': {
      const v = vehById(S, p.vehicle), f = S.flights.find(f => f.id === cmd.fid);
      if (!v || v.type !== 'bag' || !f || f.phase !== 'parked' || f.bags) return { ok: false, why: 'Drive the baggage cart next to a parked airliner' };
      doBags(S, f, slot); return { ok: true };
    }
    case 'push': {
      const v = vehById(S, p.vehicle), f = S.flights.find(f => f.id === cmd.fid);
      if (!v || v.type !== 'tug' || !f || f.phase !== 'parked') return { ok: false, why: 'Drive the tug to the nose of a parked plane' };
      if (!f.wantsTug) return { ok: false, why: f.stay > 0 ? 'Still boarding: wait until it\u2019s ready' : (f.needsFuel && !f.fueled) ? 'It still needs fuel' : !f.bags ? 'Bags aren\u2019t loaded yet' : 'Not ready to push yet' };
      doPush(S, f, v, slot); feed(S, 'push', `${p.name} pushed back ${f.call} with the tug.`, false, slot); return { ok: true };
    }
    case 'marshal': {
      const f = S.flights.find(f => f.id === cmd.fid);
      if (!f || f.phase !== 'taxiIn' || p.vehicle) return { ok: false, why: 'Stand on foot near the stand while a plane taxis in' };
      { const st = objById(S, f.plan && f.plan.stand); if (!st || Math.hypot(st.b.x - p.x, st.b.z - p.z) > 30) return { ok: false, why: `Stand at ${f.call}'s stand to marshal it` }; }
      doMarshal(S, f, slot); return { ok: true };
    }
    case 'respond': {
      const v = vehById(S, p.vehicle), f = S.flights.find(f => f.id === cmd.fid);
      if (!v || v.type !== 'fire' || !f) return { ok: false, why: 'Drive the fire truck to the plane' };
      doRespond(S, f, slot); return { ok: true };
    }
    case 'clearHazard': {
      const v = vehById(S, p.vehicle), r = objById(S, cmd.rid);
      if (!v || v.type !== 'ops' || !r || !r.hazard) return { ok: false };
      clearHazard(S, r, slot); return { ok: true };
    }
    case 'clear': {
      const f = S.flights.find(f => f.id === cmd.fid);
      if (!f || !clearTakeoff(S, f, slot)) return { ok: false, why: 'Nothing to clear' };
      return { ok: true };
    }
    case 'reroute': case 'sendStand': {
      const f = S.flights.find(f => f.id === cmd.fid);
      if (!f) return { ok: false, why: 'Plane gone' };
      if (f.phase === 'rollout') { const r = reroute(S, f, true); if (r.ok) { f.phase = 'taxiIn'; const rw = objById(S, f.plan.rwy); if (rw && S.rwyLock[rw.id] === f.id) delete S.rwyLock[rw.id]; } return r; }
      if (!['taxiIn', 'taxiOut'].includes(f.phase)) return { ok: false, why: 'Only taxiing planes can be rerouted' };
      const r = reroute(S, f, cmd.type === 'sendStand');
      if (r.ok) feed(S, 'jam', `${p.name} sent ${f.call} ${r.stand ? 'to ' + r.stand : 'on a new route'}.`, false, slot);
      return r;
    }
    case 'tow': {
      const v = vehById(S, p.vehicle), f = S.flights.find(f => f.id === cmd.fid);
      if (!v || v.type !== 'tug' || !f) return { ok: false, why: 'Drive the tug next to the plane' };
      if (!['taxiIn', 'taxiOut'].includes(f.phase)) return { ok: false, why: 'Only stuck taxiing planes can be towed' };
      const r = reroute(S, f, true);
      if (!r.ok) return r;
      f.towBy = v.id;
      feed(S, 'jam', `${p.name} is towing ${f.call} to ${r.stand}.`, false, slot);
      return r;
    }
    case 'fboTow': {   // A3: the FBO tug pulls a stuck plane clear to a free stand
      const f = S.flights.find(f => f.id === cmd.fid);
      if (!f || !['taxiIn', 'taxiOut', 'rollout', 'holdShort', 'pushback'].includes(f.phase)) return { ok: false, why: 'Only taxiing planes can be towed' };
      if (!autoTow(S, f)) return { ok: false, why: 'No free stand to tow it to' };
      return { ok: true, stand: objById(S, f.plan.stand)?.label || 'a stand' };
    }
    case 'traffic': { if (S.testMode) S.traffic = cmd.level; return { ok: true }; }
    case 'moveBlock': if (buildLocked(S)) return { ok: false, why: 'Fix up the field and look after your first plane first' }; return moveBlock(S, slot, cmd.id, cmd.gx, cmd.gz);
    case 'moveBuilding': if (buildLocked(S)) return { ok: false, why: 'Fix up the field and look after your first plane first' }; return moveBuilding(S, slot, cmd.id, +cmd.x, +cmd.z, +cmd.yaw);
    case 'removeBlocks': return removeBlocks(S, slot, cmd.cells);
    case 'undo': {
      const st = S.undo[slot];
      while (st.length) {
        const u = st.pop();
        if (u.kind === 'blocks') {
          const ids = new Set(u.ids.filter(id => S.blocks.some(b => b.id === id)));
          if (!ids.size) continue;
          const why = ids.size && [...ids].map(id => blockInUse(S, S.blocks.find(b => b.id === id))).find(Boolean);
          if (why) { st.push(u); return { ok: false, why: why + ' (Undo kept: try again when it is clear)' }; }   // A10: never lose the entry
          S.blocks = S.blocks.filter(b => !ids.has(b.id));
          if (u.restore && u.restore.length) { const occ = occMap(S); S.blocks.push(...u.restore.filter(b => blockCells(b).every(c => !occ.has(ckey(c.gx, c.gz))))); }   // update 24: concrete that was paved over
          if (!S.testMode && u.cost) { S.wallet += u.cost; S.stats.spent -= u.cost; }
          pavementChanged(S);
          return { ok: true, undone: u.label };
        }
        if (u.kind === 'move') {
          const b = S.blocks.find(b => b.id === u.id); if (!b) continue;
          const why = blockInUse(S, b) || blockOccupied(S, b); if (why) { st.push(u); return { ok: false, why }; }
          const pv = previewBlocks(S, blockTool(b), [u.from], { ignore: b.id, wd: b.wd || 2 });   // update 32: the old spot must still be free
          if (!pv.ok) { st.push(u); return { ok: false, why: `Can't move it back: ${pv.why}` }; }
          b.gx = u.from.gx; b.gz = u.from.gz; pavementChanged(S);
          return { ok: true, undone: 'the move' };
        }
        if (u.kind === 'bmove') {   // update 32: a building moved in Build mode goes back where it was
          const o = objById(S, u.id); if (!o) continue;
          const why = buildingBusy(S, o); if (why) { st.push(u); return { ok: false, why }; }
          const pv = previewBuild(S, o.kind, u.from, { ignore: o.id });
          if (!pv.ok) { st.push(u); return { ok: false, why: `Can't move it back: ${pv.why}` }; }
          relocateBuilding(S, o, u.from.x, u.from.z, u.from.yaw);
          return { ok: true, undone: 'the move' };
        }
        if (u.kind === 'removed') {
          const occ = occMap(S);
          const back = u.blocks.filter(b => blockCells(b).every(c => !occ.has(ckey(c.gx, c.gz))));
          if (!back.length) continue;
          S.blocks.push(...back); pavementChanged(S);
          return { ok: true, undone: 'the removal' };
        }
        if (objById(S, u.id)) { const r = remove(S, slot, u.id, true); if (r.ok && !S.testMode && u.cost) { S.wallet += u.cost; S.stats.spent -= u.cost; } return { ok: true, undone: u.label }; }
      }
      return { ok: false, why: 'Nothing to undo' };
    }
    case 'ils': {
      const r = objById(S, cmd.rid);
      if (!r || r.type !== 'runway') return { ok: false, why: 'Tap near a runway end' };
      const lock = toolLocked(S, 'ils'); if (lock) return { ok: false, why: lock };
      if (r.ils[cmd.end]) return { ok: false, why: 'That end already has an ILS' };
      if (!canAfford(S, BUILD.ils.cost)) return { ok: false, why: `Needs ${fmtMoney(BUILD.ils.cost)}` };
      bigSpendCheck(S, slot, BUILD.ils.cost, 'an ILS');
      spend(S, BUILD.ils.cost);
      const eb = r.endBlocks && S.blocks.find(b => b.id === r.endBlocks[cmd.end]);
      if (eb) { eb.ils = true; pavementChanged(S); } else { r.ils[cmd.end] = true; bump(S); }
      const E = rwyEnds(r).find(e => e.key === cmd.end);
      feed(S, 'build', `${name} installed an ILS on RWY ${E.num}. Fog landings OK there now.`, false, slot);
      buildXP(S, BUILD.ils);
      emit(S, { type: 'built', tool: 'ils', slot });
      return { ok: true };
    }
    case 'papi': {   // update 10: PAPI + approach lights on one runway end
      const r = objById(S, cmd.rid);
      if (!r || r.type !== 'runway') return { ok: false, why: 'Tap near a runway end' };
      const lock = toolLocked(S, 'papi'); if (lock) return { ok: false, why: lock };
      if (r.apl && r.apl[cmd.end]) return { ok: false, why: 'That end already has PAPI and approach lights' };
      const cost = BUILD.papi.cost;
      if (!canAfford(S, cost)) return { ok: false, why: `Needs ${fmtMoney(cost)}` };
      bigSpendCheck(S, slot, cost, 'approach lights');
      spend(S, cost);
      const eb = r.endBlocks && S.blocks.find(b => b.id === r.endBlocks[cmd.end]);
      if (eb) { eb.apl = true; pavementChanged(S); } else { (r.apl = r.apl || { a: false, b: false })[cmd.end] = true; bump(S); }
      const E = rwyEnds(r).find(e => e.key === cmd.end);
      feed(S, 'build', `${name} lit up RWY ${E.num} with PAPI and approach lights. Low clouds are no problem there now (fog still needs an ILS).`, false, slot);
      buildXP(S, BUILD.papi);
      emit(S, { type: 'built', tool: 'papi', slot });
      return { ok: true };
    }
    case 'pave': {   // update 10: gravel strip -> asphalt
      const r = objById(S, cmd.rid);
      if (!r || r.type !== 'runway') return { ok: false, why: 'Tap the runway' };
      const lock = toolLocked(S, 'pave'); if (lock) return { ok: false, why: lock };
      if (!r.gravel) return { ok: false, why: 'That runway is already asphalt' };
      const blocks = S.blocks.filter(b => b.k === 'runway' && r.cellKeys.includes(ckey(b.gx, b.gz)));
      const cost = blocks.length * PAVE_COST_PER_BLOCK;
      if (!canAfford(S, cost)) return { ok: false, why: `Needs ${fmtMoney(cost)}` };
      bigSpendCheck(S, slot, cost, 'paving');
      spend(S, cost);
      for (const b of blocks) delete b.gravel;
      pavementChanged(S);
      feed(S, 'build', `${name} paved RWY ${rwyName(r)}${S.testMode ? '' : ' for ' + fmtMoney(cost)}. Smooth asphalt, markings and lights: landing fees go up 25%.`, true, slot);
      buildXP(S, BUILD.pave);
      emit(S, { type: 'built', tool: 'pave', slot });
      return { ok: true, cost };
    }
    case 'buyParcel': {
      const i = cmd.i;
      if (S.parcels[i]) return { ok: false, why: 'Already yours' };
      const rc = parcelRect(i);
      const pr = parcelPrice(rc.c, rc.r, S.level);
      if (!S.testMode) {
        if (S.level < pr.needLevel) return { ok: false, why: `Owner won't sell until level ${pr.needLevel}` };
        if (S.stars < pr.needStars) return { ok: false, why: `Owner wants a ${pr.needStars}-star airport` };
        if (S.wallet < pr.price) return { ok: false, why: `Needs ${fmtMoney(pr.price)}` };
      }
      bigSpendCheck(S, slot, pr.price, 'land');
      spend(S, pr.price);
      S.parcels[i] = true; S.ver.land++;
      feed(S, 'land', `${name} bought a ${pr.zone} parcel${S.testMode ? '' : ` for ${fmtMoney(pr.price)}`}.`, false, slot);
      return { ok: true };
    }
    case 'buyVehicle': {
      const V = VEHICLES[cmd.vtype];
      if (!S.testMode && S.level < V.level) return { ok: false, why: `Unlocks at level ${V.level}` };
      const vcost = vehicleCost(S, cmd.vtype);   // update 14: the first tug is a $5,000 used one
      if (!canAfford(S, vcost)) return { ok: false, why: `Needs ${fmtMoney(vcost)}` };
      bigSpendCheck(S, slot, vcost, 'a ' + V.name);
      spend(S, vcost);
      const base = freeVehicleSpot(S, { x: p.x + 4, z: p.z + 4 });   // update 28: fanned out into neat side-by-side spots
      const v = { id: nid(S, 'v'), type: cmd.vtype, x: base.x, z: base.z, yaw: 0, spd: 0, driver: null, home: { x: base.x, z: base.z, yaw: 0 }, task: null };
      S.vehicles.push(v);
      feed(S, 'build', `${name} added a ${V.name}.`, false, slot);
      return { ok: true, id: v.id };
    }
    case 'hire': {
      const C = CREWS[cmd.crew];
      if (!C || !(cmd.delta === 1 || cmd.delta === -1)) return { ok: false };
      if (cmd.delta > 0) {
        const fee = C.wage * HIRE_FEE_DAYS;
        if (!S.testMode && S.wallet < fee) return { ok: false, why: `Hiring costs ${fmtMoney(fee)} up front` };
        if (cmd.crew === 'screener' && !S.objects.some(o => o.type === 'building' && BUILD[o.kind] && BUILD[o.kind].tier >= 2)) return { ok: false, why: 'Build a Regional Terminal first (it has the security lane)' };   // update 19
        if (cmd.crew === 'atc' && !S.objects.some(o => o.type === 'building' && o.kind === 'tower')) return { ok: false, why: 'Build a control tower first (hammer → Control Tower)' };   // update 16
        if (cmd.crew === 'mech' && !S.objects.some(o => o.type === 'building' && o.kind === 'mxhangar')) return { ok: false, why: 'Build a Maintenance Hangar first (hammer → Buildings, Lv4)' };   // update 25
        if (C.vehicle && !S.vehicles.some(v => v.type === C.vehicle)) return { ok: false, why: `Needs a ${VEHICLES[C.vehicle].name.toLowerCase()} first (Vehicles tab)` };
        spend(S, fee);
      }
      S.crews[cmd.crew] = clamp((S.crews[cmd.crew] || 0) + cmd.delta, 0, 6);
      feed(S, 'crew', `${name} ${cmd.delta > 0 ? 'hired' : 'let go of'} a ${C.name.toLowerCase()} member (${S.crews[cmd.crew]} now, ${fmtMoney(C.wage)} per 24 h each).`, false, slot);
      return { ok: true };
    }
    case 'contract': {
      const c = S.contracts[cmd.key];
      if (!c) return { ok: false };
      if (cmd.accept) { c.state = 'active'; c.since = WX.gameNow(S); c.weekStart = WX.gameNow(S); feed(S, 'airline', `${name} signed ${AIRLINES[cmd.key].name}! First flight is on its way.`, true, slot); }
      else { c.state = 'declined'; feed(S, 'airline', `${name} declined ${AIRLINES[cmd.key].name} for now.`, false, slot); }
      return { ok: true };
    }
    case 'note': {
      const text = String(cmd.text || '').trim().slice(0, 400);
      if (!text) return { ok: false, why: 'Write something first' };
      const n = { id: nid(S, 'n'), by: slot, text, t: S.simTime, rt: S.lastTick, pin: cmd.pin || null, done: false };
      S.notes.push(n);
      feed(S, 'note', `${name} left a note${n.pin ? ` on ${n.pin.label}` : ''}: “${text.slice(0, 60)}${text.length > 60 ? '…' : ''}”`, true, slot);
      emit(S, { type: 'note', slot });
      return { ok: true };
    }
    case 'noteDone': { const n = S.notes.find(n => n.id === cmd.id); if (n) { n.done = !n.done; if (n.done) feed(S, 'note', `${name} checked off a note: “${n.text.slice(0, 40)}”`, false, slot); } return { ok: true }; }
    case 'noteDelete': { S.notes = S.notes.filter(n => n.id !== cmd.id); return { ok: true }; }
    case 'speed': { if (S.testMode) S.speed = cmd.speed; return { ok: true }; }
    case 'setWeather': {
      if (!S.testMode) return { ok: false, why: 'Test mode only' };
      const { next } = WX.advance(S, WX.gameNow(S), cmd.kind);
      S.stats.wx = { landed: 0, diverted: 0, kind: next.kind };
      feed(S, 'weather', `Test mode: weather set to ${next.kind === 'lowcloud' ? 'low clouds' : next.kind}.`, false, slot);
      emit(S, { type: 'weather', kind: next.kind });
      return { ok: true };
    }
    // update 13 (developer, ?dev=1): jump the calendar to a season (0 Winter, 1 Spring, 2 Summer, 3 Fall) and how far through it (0..1)
    case 'devSeason': {
      if (!DEV || slot !== 'A') return { ok: false, why: 'Developer only' };
      const P = 5 * 86400 * 1000, gn = WX.gameNow(S), k = Math.floor((gn - S.epoch) / P), frac = clamp(+cmd.frac || 0.1, 0, 0.99);
      S.epoch = gn - (k + frac) * P; S.seasonOffset = (((cmd.si - k) % 4) + 4) % 4;
      emit(S, { type: 'season' });
      return { ok: true, season: WX.seasonIndex(S) };
    }
    case 'skipTime': {
      if (!S.testMode) return { ok: false };
      S.simTime = S.clk ? WX.simAt(S, WX.gameNow(S) + cmd.hours * 3600000) : S.simTime + cmd.hours * 3600000;   // game hours (update 32: uneven day / night)
      while (WX.gameNow(S) >= S.weather.periods[0].end) WX.advance(S, S.weather.periods[0].end);
      return { ok: true };
    }
    case 'testMode': return setTestMode(S, slot, cmd.on);
    case 'outfit': { if (cmd.look) p.look = cmd.look; if (cmd.outfit) { const o = OUTFITS.find(o => o.id === cmd.outfit); if (!S.testMode && o && S.level < o.level) return { ok: false, why: `Unlocks at level ${o.level}` }; p.outfit = cmd.outfit; } return { ok: true }; }
    case 'avatar': { p.av = cleanAv(cmd.av, slot); emit(S, { type: 'avatar', slot }); return { ok: true }; }
    case 'dismiss': {   // update 30: hide (or bring back) a gentle coach card, for both players
      if (!HINT_KEYS.includes(cmd.key)) return { ok: false };
      upgrade30(S); if (cmd.show) delete S.u30.hide[cmd.key]; else S.u30.hide[cmd.key] = S.simTime || 1;
      return { ok: true };
    }
    case 'rename': { p.name = String(cmd.name || '').slice(0, 16) || p.name; return { ok: true }; }
    case 'tut': { p.tut = cmd.tut; return { ok: true }; }
    case 'spawnGA': { spawnFlight(S, 'ga'); return { ok: true }; }
  }
  return { ok: false, why: 'Unknown command ' + cmd.type };
}

// update 28: the nearest free spot in a tidy row (5.5 apart, rows 8 apart) next to `at`: clear of every vehicle and its home,
// buildings and runways, so newly bought vehicles never stack on one point
export function freeVehicleSpot(S, at) {
  const cands = [];
  for (let r = 0; r < 5; r++) for (let c = -4; c <= 4; c++) cands.push({ x: Math.round((at.x + c * 5.5) * 10) / 10, z: Math.round((at.z + r * 8) * 10) / 10, d: Math.abs(c) * 5.5 + r * 8 + (c < 0 ? 0.1 : 0) });
  cands.sort((a, b) => a.d - b.d);
  for (const q of cands) {
    if (S.vehicles.some(v => Math.hypot(v.x - q.x, v.z - q.z) < 4.6 || (v.home && Math.hypot(v.home.x - q.x, v.home.z - q.z) < 4.6))) continue;
    if (buildings(S).some(b => inOBB(q, obbOf(b), 2.5))) continue;
    if (runways(S).some(r => distToSeg(q, r.a, r.b) < r.w / 2 + 3)) continue;
    return { x: q.x, z: q.z };
  }
  return { x: at.x, z: at.z };
}
function autoBuyLand(S, parcels) {
  if (!parcels) return;
  for (const i of parcels) S.parcels[i] = true;
  S.ver.land++;
}

function build(S, slot, cmd) {
  const tool = cmd.tool, B = BUILD[tool], name = S.players[slot].name;
  const pv = previewBuild(S, tool, cmd);
  if (!pv.ok) return { ok: false, why: pv.why };
  if (pv.landNeeded && S.testMode) autoBuyLand(S, pv.parcels);
  bigSpendCheck(S, slot, pv.cost, B.name);
  spend(S, pv.cost);
  let created;
  if (B.kind === 'draw') {
    const o = { id: nid(S), a: { x: cmd.a.x, z: cmd.a.z }, b: { x: cmd.b.x, z: cmd.b.z }, by: slot };
    if (tool === 'runway') Object.assign(o, { type: 'runway', w: B.w, ils: { a: false, b: false }, snow: new Array(12).fill(0), broken: null });
    else if (tool === 'taxiway') Object.assign(o, { type: 'taxiway', w: B.w });
    else Object.assign(o, { type: 'stand', size: B.standSize, label: `${B.name} ${S.objects.filter(x => x.type === 'stand' && !x.gate).length + 1}` });
    S.objects.push(o);
    created = [o];
  } else {
    if (pv.repave && pv.repave.length) {   // update 28: ramp squares under a De-icing Pad become concrete
      const ids = new Set(pv.repave), old = S.blocks.filter(x => ids.has(x.id));
      S.blocks = S.blocks.filter(x => !ids.has(x.id));
      for (const ob of old) for (const c of blockCells(ob)) addBlock(S, { k: 'pad', gx: c.gx, gz: c.gz }, slot);
    }
    created = placeBuilding(S, tool, cmd.x, cmd.z, cmd.yaw || 0, slot);
    if (B.tier >= 2) { try { if (autoConnect(S, created[0], 60, { noLot: true })) pavementChanged(S); } catch (e) { } }
    if (pv.repave && pv.repave.length) pavementChanged(S);
  }
  bump(S);
  S.undo[slot].push({ id: created[0].id, cost: pv.cost, label: B.name });
  if (S.undo[slot].length > 20) S.undo[slot].shift();
  buildXP(S, B);
  let what = B.name;
  if (tool === 'runway') what = `runway ${rwyName(created[0])} (${ft(pv.len).toLocaleString()} ft)`;
  if (tool === 'taxiway') what = `a taxiway (${ft(pv.len).toLocaleString()} ft)`;
  feed(S, 'build', `${name} built ${what}${S.testMode ? '' : ` for ${fmtMoney(pv.cost)}`}.`, false, slot);
  emit(S, { type: 'built', tool, slot });
  if (B.tier >= 2) feed(S, 'tip', `Tip: connect the new apron lane to a taxiway so planes can reach the gates.`);
  return { ok: true, id: created[0].id };
}

function remove(S, slot, id, quiet) {
  const o = objById(S, id);
  if (!o) return { ok: false, why: 'Nothing there' };
  if (o.parent) return remove(S, slot, o.parent, quiet);
  if (o.derived) {
    const cells = o.type === 'runway' ? o.cellKeys.map(k => { const [gx, gz] = k.split(',').map(Number); return { gx, gz }; }) : o.block ? blockCells(S.blocks.find(b => b.id === o.block)) : [];
    return removeBlocks(S, slot, cells);
  }
  // don't yank pavement from under a moving plane
  if (o.type === 'runway' && (S.rwyLock[o.id] || S.flights.some(f => (f.plan && f.plan.rwy === o.id && ['approach', 'rollout'].includes(f.phase)) || (f.dep && f.dep.rwy === o.id && ['holdShort', 'lineup', 'takeoff'].includes(f.phase))))) return { ok: false, why: 'A plane is using that runway' };
  const kids = S.objects.filter(x => x.parent === o.id).map(x => x.id);
  const ids = new Set([o.id, ...kids]);
  for (const sid of ids) {
    const occ = S.standOcc[sid];
    if (occ) {
      const f = S.flights.find(f => f.id === occ);
      if (f && f.phase === 'parked') return { ok: false, why: 'A plane is parked there' };
    }
  }
  S.objects = S.objects.filter(x => !ids.has(x.id));
  // planes that were planning to use removed stands go back to holding
  for (const f of S.flights) if (f.plan && ids.has(f.plan.stand) && ['approach'].includes(f.phase)) { delete S.standOcc[f.plan.stand]; f.plan = null; f.phase = 'inbound'; }
  for (const f of S.flights) if (['taxiIn', 'taxiOut'].includes(f.phase) && f.path) f.needReroute = true;
  bump(S);
  if (!quiet) feed(S, 'build', `${S.players[slot].name} removed ${o.type === 'building' ? BUILD[o.kind].name : o.type === 'runway' ? 'runway ' + rwyName(o) : o.type}.`, false, slot);
  return { ok: true };
}

export function setTestMode(S, slot, on) {
  if (on === S.testMode) return { ok: true };
  const name = S.players[slot].name;
  if (on) { S.testMode = true; feed(S, 'mode', `${name} turned Test mode back on: everything free and unlocked.`, true, slot); return { ok: true }; }
  S.testMode = false; S.speed = 1;
  // level matches highest-tier building already placed
  const tier = highestTier(S);
  const tierLevel = [1, 1, 5, 10, 15, 20][tier] || 1;
  const rwMaxFt = Math.max(0, ...runways(S).map(r => rwyLen(r) * FT_PER_UNIT));
  let rwLevel = 20;
  for (const [l, f] of [[1, 4500], [4, 5000], [9, 6500], [15, 8500], [20, 12000]]) if (rwMaxFt <= f + 1) { rwLevel = l; break; }
  const anyIls = runways(S).some(r => r.ils.a || r.ils.b) ? 8 : 1;
  const lvl = Math.max(S.level, tierLevel, rwLevel, anyIls);
  S.level = lvl; S.levelBonusPaidTo = Math.max(S.levelBonusPaidTo || 1, lvl);   /* update 31: no level-up bonus for test-mode levels */ S.xp = Math.max(S.xp, (levelXPFloor(lvl)));
  // comfortable operating budget: ~5 days of wages + upkeep, never below the starting wallet
  let wage = 0; for (const k in S.crews) wage += (CREWS[k] ? CREWS[k].wage : 0) * S.crews[k];
  const size = S.objects.length;
  S.wallet = Math.max(START_WALLET, Math.round((wage * 5 + 25000 + size * 1500 + lvl * 8000) / 1000) * 1000);
  for (const k in S.contracts) if (S.contracts[k].state === 'active' && AIRLINES[k].level > lvl) S.contracts[k].state = 'offered';
  feed(S, 'mode', `${name} switched to career rules. Everything built stays; airport level is now ${lvl} and the wallet starts at ${fmtMoney(S.wallet)}.`, true, slot);
  return { ok: true };
}
function levelXPFloor(l) { return [0, 0, 100, 250, 450, 750, 1150, 1650, 2250, 3000, 3900, 5000, 6300, 7800, 9550, 11550, 13850, 16450, 19450, 22850, 26650, 30950, 35750, 41150, 47150][l] || 0; }

// helpers for the client: what's near the player
export function nearbyVehicle(S, slot, maxD = 7) {
  const p = S.players[slot];
  let best = null, bd = maxD;
  for (const v of S.vehicles) { if (v.driver) continue; const d = Math.hypot(v.x - p.x, v.z - p.z); if (d < bd) { bd = d; best = v; } }
  return best;
}
export function nearbyParkedNeedingFuel(S, x, z, maxExtra = 7) {
  return S.flights.find(f => f.phase === 'parked' && f.needsFuel && !f.fueled && Math.hypot(f.x - x, f.z - z) < AC[f.cls].rad + maxExtra);
}
export function nearbyBroken(S, x, z, d = 10) { return runways(S).find(r => r.broken && Math.hypot(r.broken.x - x, r.broken.z - z) < d); }

// ------------------------------------------------------------------ grid blocks
export function pavementChanged(S) {
  rebuildPavement(S);
  for (const f of S.flights) {
    if (f.plan && f.plan.stand && !objById(S, f.plan.stand) && f.phase === 'approach') { delete S.standOcc[f.plan.stand]; f.plan = null; f.phase = 'inbound'; }
    if (['taxiIn', 'taxiOut'].includes(f.phase) && f.path) f.needReroute = true;
  }
}
// update 32: a plane (or, for landing spots, a parked vehicle) physically on a block's squares
function blockOccupied(S, b, landing) {
  const cells = blockCells(b);
  const on = (p, r) => cells.some(c => { const cc = cellCenter(c.gx, c.gz); return Math.abs(p.x - cc.x) < CELL / 2 + r && Math.abs(p.z - cc.z) < CELL / 2 + r; });
  for (const f of S.flights) if (GROUND_PH.has(f.phase) && on(f, Math.min(4, AC[f.cls].rad * 0.6))) return `${f.call} is ${landing ? 'in the way' : 'on it'}`;
  if (landing && b.k !== 'road' && b.k !== 'pad') for (const v of S.vehicles) if (!v.driver && on(v, 0)) return 'A parked vehicle is in the way';
  return null;
}
function runwayOfCell(S, gx, gz) { const k = ckey(gx, gz); return runways(S).find(r => r.cellKeys && r.cellKeys.includes(k)); }
export function blockInUse(S, b) {
  if (!b) return null;
  if (b.k === 'runway') {
    const r = runwayOfCell(S, b.gx, b.gz);
    if (r && (S.rwyLock[r.id] || S.flights.some(f => (f.plan && f.plan.rwy === r.id && ['approach', 'rollout'].includes(f.phase) && f.leg === 2) || (f.dep && f.dep.rwy === r.id && ['holdShort', 'lineup', 'takeoff'].includes(f.phase))))) return 'A plane is using that runway';
  }
  if (b.k === 'stand') {
    const occ = S.standOcc['S' + b.gx + ',' + b.gz];
    if (occ) return 'A plane is parked or heading there';
  }
  return null;
}
function placeBlocks(S, slot, tool, cells, wd = 2) {
  const tb = toolBlock(tool);
  if (!tb) return { ok: false, why: 'Not a block tool' };
  const lock = toolLocked(S, tool); if (lock) return { ok: false, why: lock };
  const pv = previewBlocks(S, tool, cells || [], { wd });
  if (!pv.ok) return { ok: false, why: pv.why };
  if (pv.parcels.length && S.testMode) autoBuyLand(S, pv.parcels);
  const B = BUILD[tool], name = S.players[slot].name;
  bigSpendCheck(S, slot, pv.cost, `${pv.place.length} ${B.name.toLowerCase()} block${pv.place.length > 1 ? 's' : ''}`);
  spend(S, pv.cost);
  const before = runways(S).length;
  // update 24: blocks laid over concrete replace it (Undo puts the concrete back)
  const replaced = pv.replace && pv.replace.length ? S.blocks.filter(b => pv.replace.includes(b.id)).map(b => ({ ...b })) : [];
  if (replaced.length) S.blocks = S.blocks.filter(b => !pv.replace.includes(b.id));
  const ids = pv.place.map(p => addBlock(S, p, slot).id);
  // A14: painting onto a runway with a new width re-surfaces the whole runway at that width
  if (tb.k === 'runway') {
    const occ = occMap(S), placed = new Set(pv.place.map(p => ckey(p.gx, p.gz)));
    for (const r of runwayRuns(S)) { const cs = runCells(r); if (cs.some(c => placed.has(ckey(c.gx, c.gz)))) for (const c of cs) { const b = occ.get(ckey(c.gx, c.gz)); if (b) b.wd = wd; } }
  }
  pavementChanged(S);
  S.undo[slot].push({ kind: 'blocks', ids, cost: pv.cost, label: `${ids.length} ${B.name.toLowerCase()} block${ids.length > 1 ? 's' : ''}`, ...(replaced.length ? { restore: replaced } : {}) });
  if (S.undo[slot].length > 30) S.undo[slot].shift();
  // A5: XP only for ground never built on before (undo + rebuild earns nothing the second time)
  if (!S.xpCells) S.xpCells = {};
  const fresh = pv.place.filter(p => blockCells(p).some(c => !S.xpCells[ckey(c.gx, c.gz)]));
  for (const p of pv.place) for (const c of blockCells(p)) S.xpCells[ckey(c.gx, c.gz)] = 1;
  const newRunway = tb.k === 'runway' && runways(S).length > before && fresh.length * 2 > pv.place.length;
  if (fresh.length) addXP(S, newRunway ? XP.build.large : XP.build[B.size] || 15, 'build');
  let what = `${ids.length} ${B.name.toLowerCase()} block${ids.length > 1 ? 's' : ''}`;
  if (pv.runway) { const rw = runways(S).find(r => r.cellKeys && r.cellKeys.includes(ckey(pv.place[0].gx, pv.place[0].gz))); what += rw ? ` (runway ${rwyName(rw)} now ${pv.runway.ft.toLocaleString()} ft)` : ` (needs 1,250 ft to open)`; }
  feed(S, 'build', `${name} placed ${what}${S.testMode ? '' : ` for ${fmtMoney(pv.cost)}`}.`, false, slot);
  emit(S, { type: 'built', tool, slot });
  if (pv.runway) { const rw = runways(S).find(r => r.cellKeys && r.cellKeys.includes(ckey(pv.place[0].gx, pv.place[0].gz))); pv.runway.name = rw ? rwyName(rw) : null; }
  return { ok: true, placed: ids.length, skipped: cells.length - pv.place.length, runway: pv.runway };
}
function moveBlock(S, slot, id, gx, gz) {
  const b = S.blocks.find(b => b.id === id);
  if (!b) return { ok: false, why: 'Block gone' };
  if (b.gx === gx && b.gz === gz) return { ok: true, same: true };
  const why = blockInUse(S, b) || blockOccupied(S, b); if (why) return { ok: false, why };
  const tool = blockTool(b);
  const pv = previewBlocks(S, tool, [{ gx, gz }], { ignore: b.id, wd: b.wd || 2 });
  if (!pv.ok) return { ok: false, why: pv.why };
  { const nb = { ...b, gx, gz }, w2 = blockOccupied(S, nb, true); if (w2) return { ok: false, why: w2 }; }   // update 32: nothing standing where it lands
  if (pv.parcels.length && S.testMode) autoBuyLand(S, pv.parcels);
  const from = { gx: b.gx, gz: b.gz };
  b.gx = gx; b.gz = gz; b.ils = false; b.apl = false;
  pavementChanged(S);
  S.undo[slot].push({ kind: 'move', id: b.id, from, label: (BUILD[tool] ? BUILD[tool].name.toLowerCase() : 'block') + ' move' });
  if (S.undo[slot].length > 30) S.undo[slot].shift();
  feed(S, 'build', `${S.players[slot].name} moved a ${BUILD[tool] ? BUILD[tool].name.toLowerCase() : 'pavement'} ${b.k === 'road' || b.k === 'pad' || b.k === 'lot' ? 'square' : 'block'}.`, false, slot);
  emit(S, { type: 'moved', id: b.id, slot });
  return { ok: true };
}
// ---------------------------------------------------------------- update 32: Build mode moves (free, synced, undoable)
// why a building can't be picked up right now (planes at its gates / on its apron lane, someone inside), or null
export function buildingBusy(S, o) {
  const kids = S.objects.filter(x => x.parent === o.id);
  for (const k of kids) {
    if (k.type === 'stand' && S.standOcc[k.id]) return 'Planes are using its gates: wait until they leave';
    if (S.flights.some(f => (f.plan && f.plan.stand === k.id) || (f.dep && f.dep.stand === k.id))) return 'A plane is heading to its gates';
    if (k.type === 'taxiway' && S.flights.some(f => GROUND_PH.has(f.phase) && distToSeg(f, k.a, k.b) < 12)) return 'A plane is on its apron lane';
  }
  for (const k of ['A', 'B']) { const p = S.players[k]; if (p && p.inside === o.id) return `${p.name || 'Someone'} is inside`; }
  return null;
}
// put a building (and its gates / apron lane, same ids) at a new spot
export function relocateBuilding(S, o, x, z, yaw) {
  o.x = x; o.z = z; o.yaw = yaw;
  const L = terminalLayout(o.kind);
  if (L.lane) {
    const kids = S.objects.filter(k => k.parent === o.id);
    const lane = kids.find(k => k.type === 'taxiway');
    if (lane) { lane.a = toWorld(o, L.lane.x0, L.lane.z); lane.b = toWorld(o, L.lane.x1, L.lane.z); }
    const gates = kids.filter(k => k.type === 'stand');
    L.gates.forEach((g, i) => { const st = gates.find(k => k.label === 'Gate ' + (i + 1)) || gates[i]; if (st) { st.a = toWorld(o, g.lx, g.entryZ); st.b = toWorld(o, g.lx, g.parkZ); } });
  }
  // parked vehicles (and their parking spots) never end up inside the building
  for (const v of S.vehicles) {
    const inB = (p) => inOBB(p, obbOf(o), 2.5);
    if (!v.driver && !v.task && inB(v)) { const sp = freeVehicleSpot(S, { x: o.x, z: o.z + o.d / 2 + 10 }); if (sp) { v.x = sp.x; v.z = sp.z; } }
    if (v.home && inB(v.home)) { const sp = freeVehicleSpot(S, { x: o.x, z: o.z + o.d / 2 + 10 }); if (sp) v.home = { x: sp.x, z: sp.z, yaw: v.home.yaw || 0 }; }
  }
  for (const k of ['A', 'B']) { const p = S.players[k]; if (p && !p.vehicle && !p.inside && inOBB(p, obbOf(o), 1.5)) { const q = pushOut({ x: p.x, z: p.z }, obbOf(o), 2); p.x = q.x; p.z = q.z; p.target = null; } }
  pavementChanged(S);
  bump(S);
}
function moveBuilding(S, slot, id, x, z, yaw) {
  let o = objById(S, id); if (o && o.parent) o = objById(S, o.parent);
  if (!o || o.type !== 'building') return { ok: false, why: 'Pick a building to move' };
  if (![x, z, yaw].every(Number.isFinite)) return { ok: false, why: 'Bad spot' };
  if (Math.abs(o.x - x) < 0.01 && Math.abs(o.z - z) < 0.01 && Math.abs(angDiff(o.yaw, yaw)) < 0.01) return { ok: true, same: true };
  const busy = buildingBusy(S, o); if (busy) return { ok: false, why: busy };
  const pv = previewBuild(S, o.kind, { x, z, yaw }, { ignore: o.id });
  if (!pv.ok) return { ok: false, why: pv.why };
  if (pv.landNeeded && S.testMode) autoBuyLand(S, pv.parcels);
  if (pv.repave && pv.repave.length) {   // the De-icing Pad repaves ramp squares under it as concrete, as when it is built
    const ids = new Set(pv.repave), old = S.blocks.filter(q => ids.has(q.id));
    S.blocks = S.blocks.filter(q => !ids.has(q.id));
    for (const ob of old) for (const c of blockCells(ob)) addBlock(S, { k: 'pad', gx: c.gx, gz: c.gz }, slot);
  }
  const from = { x: o.x, z: o.z, yaw: o.yaw };
  relocateBuilding(S, o, x, z, yaw);
  S.undo[slot].push({ kind: 'bmove', id: o.id, from, label: BUILD[o.kind].name + ' move' });
  if (S.undo[slot].length > 30) S.undo[slot].shift();
  feed(S, 'build', `${S.players[slot].name} moved the ${BUILD[o.kind].name}.`, false, slot);
  emit(S, { type: 'moved', id: o.id, slot });
  return { ok: true };
}
function removeBlocks(S, slot, cells) {
  const occ = occMap(S);
  const hit = new Map();
  for (const c of cells || []) { const b = occ.get(ckey(c.gx, c.gz)); if (b) hit.set(b.id, b); }
  if (!hit.size) return { ok: false, why: 'No pavement block there' };
  const busy = [...hit.values()].map(b => blockInUse(S, b)).find(Boolean);
  if (busy) return { ok: false, why: busy };
  const removed = [...hit.values()].map(b => ({ ...b }));
  S.blocks = S.blocks.filter(b => !hit.has(b.id));
  pavementChanged(S);
  S.undo[slot].push({ kind: 'removed', blocks: removed });
  feed(S, 'build', `${S.players[slot].name} removed ${removed.length} pavement block${removed.length > 1 ? 's' : ''}.`, false, slot);
  return { ok: true, removed: removed.length };
}
