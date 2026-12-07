// Update 6: the run-down start. New airports begin as a beat-up dirt strip with an old FBO shack and a
// broken fuel pump. Players repair them (shared in co-op), then the first Cessna lands and they marshal
// and fuel it. State lives in S.intro so both co-op players see and advance the same tutorial.
import * as WX from './weather.js';

export const REPAIRS = {
  spot: { cost: 250, secs: 2.5, range: 8, xp: 10 },
  fbo: { cost: 1500, secs: 4.5, range: 13, xp: 25 },
  pump: { cost: 1000, secs: 3.5, range: 9, xp: 20 },
};
export const INTRO_STEPS = ['strip', 'fbo', 'pump', 'land', 'marshal', 'fuel', 'build'];
// update 9: the fuel truck waits in the open between the pump and the ramp (it used to hide behind the tower)
export const TRUCK_HOME = { x: -6, z: -2, yaw: Math.PI };
const SPOT_X = [-50, -20, 10, 40], STRIP_Z = -45;

export function initIntro(S, fbo, pump) {
  S.intro = {
    step: 'strip', strip: false, fbo: false, pump: false,
    spots: SPOT_X.map((x, i) => ({ key: 'spot' + i, x, z: STRIP_Z + (i % 2 ? 2.5 : -2.5), done: false })),
    fboId: fbo.id, pumpId: pump.id, fbx: fbo.x, fbz: fbo.z, pux: pump.x, puz: pump.z,
    fix: {}, fid: null, paid: 0,
  };
}
export const introOn = (S) => !!(S.intro && S.intro.step !== 'done');
// traffic, breakdowns and hazards wait until the first customer has been looked after
export const introBlocks = (S) => !!(S.intro && ['strip', 'fbo', 'pump', 'land', 'marshal', 'fuel'].includes(S.intro.step));
export const buildLocked = (S) => introBlocks(S);
export const stripRough = (S) => !!(S.intro && !S.intro.strip);
export function worn(S, b) { const I = S.intro; return !!I && ((b.id === I.fboId && !I.fbo) || (b.id === I.pumpId && !I.pump)); }

export function targets(S) {
  const I = S.intro; if (!I) return [];
  const out = I.spots.map(s => ({ key: s.key, kind: 'spot', x: s.x, z: s.z, done: s.done, label: 'Debris & potholes' }));
  out.push({ key: 'fbo', kind: 'fbo', x: I.fbx, z: I.fbz, done: I.fbo, label: 'Old FBO shack' });
  out.push({ key: 'pump', kind: 'pump', x: I.pux, z: I.puz, done: I.pump, label: 'Rusty fuel pump' });
  return out;
}
// update 28: how far a point is from a repair target. The FBO counts from its walls (any side, the back included), so the Repair
// button stays in reach all the way round the Pilot Shack
export function targetDist(S, t, x, z) {
  const d = Math.hypot(t.x - x, t.z - z);
  if (t.kind !== 'fbo') return d;
  const o = S.intro && (S.objects || []).find(o => o.id === S.intro.fboId);
  if (!o) return d;
  const c = Math.cos(o.yaw), s = Math.sin(o.yaw), dx = x - o.x, dz = z - o.z, lx = dx * c - dz * s, lz = dx * s + dz * c;
  const ex = Math.max(0, Math.abs(lx) - o.w / 2), ez = Math.max(0, Math.abs(lz) - o.d / 2);
  return Math.min(d, Math.hypot(ex, ez) + REPAIRS.fbo.range - 6.5);
}
export function nearestTarget(S, x, z) {
  let best = null, bd = 1e9;
  for (const t of targets(S)) {
    if (t.done) continue;
    const d = targetDist(S, t, x, z);
    if (d <= REPAIRS[t.kind].range && d < bd) { bd = d; best = t; }
  }
  return best;
}
export function fixProgress(S, slot) {
  const F = S.intro && S.intro.fix && S.intro.fix[slot]; if (!F) return null;
  return { ...F, prog: Math.max(0, Math.min(1, (S.simTime - F.t0) / (F.secs * 1000))) };
}

// command: start repairing a target (cost is charged when the repair finishes)
export function startFix(S, slot, key, h) {
  const I = S.intro; if (!I) return { ok: false, why: 'Nothing to repair' };
  const p = S.players[slot];
  const t = targets(S).find(t => t.key === key);
  if (!t) return { ok: false, why: 'Nothing to repair' };
  if (t.done) return { ok: false, why: 'Already fixed' };
  if (p.vehicle) return { ok: false, why: 'Hop out of the vehicle first' };
  if (targetDist(S, t, p.x, p.z) > REPAIRS[t.kind].range + 1) return { ok: false, why: 'Walk closer first' };
  if (I.fix[slot] && I.fix[slot].key === key) return { ok: true, already: true, secs: I.fix[slot].secs };   // update 28: a second tap never restarts the bar
  for (const k in I.fix) if (I.fix[k] && I.fix[k].key === key && k !== slot) return { ok: false, why: `${S.players[k].name} is already fixing that` };
  const R = REPAIRS[t.kind];
  if (!S.testMode && S.wallet < R.cost) return { ok: false, why: `Needs ${'$' + R.cost.toLocaleString()}` };
  I.fix[slot] = { key, t0: S.simTime, secs: R.secs, kind: t.kind };
  return { ok: true, secs: R.secs, cost: R.cost };
}

// h: helpers from sim.js { feed, emit, spend, addXP, spawnFlight, earn }
export function introTick(S, dt, h) {
  const I = S.intro; if (!I || I.step === 'done') return;
  // repairs in progress
  for (const slot of ['A', 'B']) {
    const F = I.fix[slot]; if (!F) continue;
    const p = S.players[slot], t = targets(S).find(t => t.key === F.key);
    if (!t || t.done) { delete I.fix[slot]; continue; }
    if (!p.online || p.vehicle || targetDist(S, t, p.x, p.z) > REPAIRS[t.kind].range + 4) { delete I.fix[slot]; h.emit(S, { type: 'fixStop', slot }); continue; }
    if (S.simTime - F.t0 < F.secs * 1000) continue;
    delete I.fix[slot];
    const R = REPAIRS[t.kind];
    h.spend(S, R.cost);
    const who = p.name || 'Someone';
    if (t.kind === 'spot') {
      I.spots.find(s => s.key === t.key).done = true;
      const left = I.spots.filter(s => !s.done).length;
      if (!left) { I.strip = true; h.feed(S, 'repair', `${who} patched the last pothole. The strip is smooth again and ready for planes!`, true, slot); }
      else h.feed(S, 'repair', `${who} cleared debris and patched a pothole on the strip (${I.spots.length - left}/${I.spots.length}).`, false, slot);
    } else if (t.kind === 'fbo') { I.fbo = true; h.feed(S, 'repair', `${who} fixed up the FBO: new windows, fresh paint and the sign back up.`, true, slot); }
    else { I.pump = true; h.feed(S, 'repair', `${who} got the fuel pump working again. Avgas is flowing!`, true, slot); }
    h.addXP(S, R.xp, 'repair');
    S.ver.layout++;
    h.emit(S, { type: 'fixed', key: t.key, kind: t.kind, slot });
  }
  // update 8: never leave a stale repair behind: once everything is fixed, or a repair has overrun, drop it
  if (I.strip && I.fbo && I.pump) I.fix = {};
  for (const k of Object.keys(I.fix)) { const F = I.fix[k]; if (!F || S.simTime - F.t0 > (F.secs + 4) * 1000) delete I.fix[k]; }
  // update 9: nothing in the tutorial can soft-lock. Money for what's left, and a fuel truck to do the job with.
  if (!S.testMode) {
    const left = (I.spots.filter(s => !s.done).length * REPAIRS.spot.cost) + (I.fbo ? 0 : REPAIRS.fbo.cost) + (I.pump ? 0 : REPAIRS.pump.cost);
    const need = ['strip', 'fbo', 'pump'].includes(I.step) ? left : 1500;
    if (S.wallet < need) { S.wallet = need + 500; h.feed(S, 'info', '💡 A neighbour chipped in a little cash so you can finish getting the field going.', false); }
  }
  if (I.step === 'fuel' && !S.vehicles.some(v => v.type === 'fuel')) {
    S.vehicles.push({ id: h.nid(S, 'v'), type: 'fuel', ...TRUCK_HOME, spd: 0, driver: null, home: { ...TRUCK_HOME }, task: null });
    h.feed(S, 'info', '⛽ A fuel truck rolled in from the depot.', false);
  }
  // keep the first landing possible: no fog or storms while the field reopens
  if (WX.stormActive(S) || WX.lowVis(S) || ['windy', 'snow'].includes(WX.current(S).kind)) WX.advance(S, WX.gameNow(S), 'clear');
  const repaired = I.strip && I.fbo && I.pump;
  if (!repaired) { I.step = !I.strip ? 'strip' : !I.fbo ? 'fbo' : 'pump'; return; }
  const f = I.fid && S.flights.find(f => f.id === I.fid);
  if (['strip', 'fbo', 'pump'].includes(I.step) || (['land', 'marshal', 'fuel'].includes(I.step) && !f)) {
    const nf = h.spawnFlight(S, 'ga', null, null);
    h.placeNear && h.placeNear(S, nf);
    nf.first = true; nf.needsFuel = true; nf.fueled = false; nf.emergency = null; nf.story = null;
    I.fid = nf.id; I.step = 'land'; I.income0 = S.stats.income || 0;
    h.feed(S, 'radio', `📻 ${nf.call}: “${S.name || 'Meadowfield'} traffic, Cessna ${nf.call} inbound to land. Nice to see the old strip open again!”`, true, null, nf.id);
    h.emit(S, { type: 'firstInbound', fid: nf.id });
    return;
  }
  if (I.step === 'land' && f.phase === 'taxiIn') { I.step = 'marshal'; I.fix = {}; }
  if ((I.step === 'land' || I.step === 'marshal') && f.phase === 'parked') { I.step = 'fuel'; I.fix = {}; }
  if (I.step === 'fuel' && f.fueled) {
    I.step = 'build'; I.blocks0 = (S.blocks || []).length; I.objs0 = S.objects.length;
    I.paid = (S.stats.income || 0) - (I.income0 || 0);
    h.feed(S, 'money', `💰 First customer looked after! ${f.call} paid for landing, parking and fuel. The airport is open for business.`, true);
    h.emit(S, { type: 'firstPaid', fid: f.id });
  }
  if (I.step === 'build' && ((S.blocks || []).length > I.blocks0 || S.objects.length > I.objs0)) finishIntro(S, h);
}
export function finishIntro(S, h) {
  const I = S.intro; if (!I) return;
  I.step = 'done'; I.fix = {};
  // a gentle start: the next Cessna comes soon, and no birds or broken lights for the first half hour
  S.spawn.ga = Math.min(S.spawn.ga || 40, 40); S.nextHazard = Math.max(S.nextHazard || 0, 1800); S.nextBreakdown = Math.max(S.nextBreakdown || 0, 2400);
  if (h) h.emit(S, { type: 'introDone' });
}
// Skip tutorial: everything gets fixed for free and the airport opens right away
export function skipIntro(S, h) {
  const I = S.intro; if (!I || I.step === 'done') return { ok: true };
  if (I.step === 'build') { finishIntro(S, h); return { ok: true }; }
  I.spots.forEach(s => { s.done = true; }); I.strip = I.fbo = I.pump = true;
  const f = I.fid && S.flights.find(f => f.id === I.fid); if (f) f.first = false;
  S.ver.layout++;
  finishIntro(S, h);
  h.feed(S, 'info', 'Tutorial skipped: the strip, FBO and fuel pump are fixed. Planes will start calling in.', true);
  return { ok: true };
}
