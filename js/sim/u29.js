// update 29: living world, winter and night. The sim side is small on purpose: departures that the De-icing Pad keeps on time
// now physically roll onto the pad, get sprayed under the gantry, pivot and roll back out to carry on to the runway (phase
// 'deice', driven from sim.js), and a hired snow crew sweeps the taxiways with the plow between runway runs. Everything else in
// this update is drawn from synced state + the shared sim clock (js/render/life.js), so the co-op guest sees the same thing with
// no extra network traffic. Pure helpers here; no imports from sim.js (no cycle).
import { AC } from './data.js';
import { toWorld } from './util.js';
import * as WX from './weather.js';

export const U29 = {
  // seconds under the spray by aircraft size (GA, regional, jet, widebody)
  spray: [0, 8, 11, 13, 15],
  rollSpd: 3.6,        // units/s on and off the pad
  pivot: 0.9,          // rad/s turning round on the pad
  detour: 320,         // a departure only detours via the pad when it adds at most this much taxi distance
  mouthR: 26,          // how far in front of the pad's door the taxiway node may be
  // plow sweeps of the taxiways (snow crew, between runway runs)
  sweepCover: 0.28,    // snow cover that starts sweeps
  sweepEvery: 95,      // seconds between sweeps for one plow
};
export function u29Init() { return { v: 1, swept: {} }; }

// the pad's spray spot (the middle of the pad under the gantry) and the point in front of its door
export const padSpot = (o) => toWorld(o, 2.5, 4.0);
export const padDoor = (o) => toWorld(o, 2.5, o.d / 2 + 1);

// the taxiway graph node right in front of a pad's door (a taxiway or apron-lane node, never a runway or stand node), or -1
export function padMouth(g, o) {
  const co = Math.cos(o.yaw), si = Math.sin(o.yaw);
  let best = -1, bd = 1e9;
  for (const n of g.nodes) {
    if (n.rwy) continue;
    if (n.edges.some(id => g.edges[id].stand || g.edges[id].kind === 'runway')) continue;
    const dx = n.x - o.x, dz = n.z - o.z, lx = dx * co - dz * si, lz = dx * si + dz * co;
    if (lz < o.d / 2 - 1 || lz > o.d / 2 + U29.mouthR || Math.abs(lx - 2.5) > 9) continue;
    const d = (lz - o.d / 2) + Math.abs(lx - 2.5) * 1.5;
    if (d < bd) { bd = d; best = n.id; }
  }
  return best;
}

// is a pad free for one more plane (nobody on it or committed to it)?
export function padBusy(S, pid, me) {
  return S.flights.some(o => o !== me && ((o.phase === 'deice' && o.dz && o.dz.pid === pid) || (o.padId === pid && !o.padDone && o.padK > 0 && ['pushback', 'taxiOut'].includes(o.phase))));
}

// a hired snow crew sweeps the taxiways between runway runs: which taxiway object should this plow sweep next? (least recently
// swept first, then the nearest). Returns { o, a, b } or null.
export function sweepPick(S, v) {
  const W = S.weather, w = WX.current(S);
  if (!W || W.snowCover < U29.sweepCover || (w.kind !== 'snow' && W.snowCover < 0.5)) return null;
  if (v.sweepT && (S.simTime - v.sweepT) / 1000 < U29.sweepEvery) return null;
  const U = S.u29 || (S.u29 = u29Init());
  if (!U.swept || typeof U.swept !== 'object') U.swept = {};
  let best = null, bs = Infinity;
  for (const o of S.objects) {
    if (o.type !== 'taxiway' || !o.a || !o.b) continue;
    const L = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z); if (L < 8) continue;
    const age = U.swept[o.id] ? (S.simTime - U.swept[o.id]) / 1000 : 1e6;
    const d = Math.min(Math.hypot(o.a.x - v.x, o.a.z - v.z), Math.hypot(o.b.x - v.x, o.b.z - v.z));
    const score = -Math.min(age, 3600) * 2 + d;
    if (score < bs) { bs = score; best = o; }
  }
  if (!best) return null;
  U.swept[best.id] = S.simTime;
  // prune ids that no longer exist (bulldozed taxiways)
  const live = new Set(S.objects.filter(o => o.type === 'taxiway').map(o => o.id));
  for (const k of Object.keys(U.swept)) if (!live.has(k)) delete U.swept[k];
  v.sweepT = S.simTime;
  const near = Math.hypot(best.a.x - v.x, best.a.z - v.z) <= Math.hypot(best.b.x - v.x, best.b.z - v.z);
  return { o: best, a: near ? best.a : best.b, b: near ? best.b : best.a };
}

// seconds under the spray for this plane
export const sprayFor = (f) => U29.spray[(AC[f.cls] || AC.ga).size] || 10;

// update 29 save upgrade: fills in S.u29 and puts any plane that was saved mid de-icing back on the taxiway (it skips the pad)
export function upgrade29(S) {
  if (!S.u29 || typeof S.u29 !== 'object') S.u29 = u29Init();
  if (!S.u29.swept || typeof S.u29.swept !== 'object' || Array.isArray(S.u29.swept)) S.u29.swept = {};
  if (!Number.isFinite(S.u29.v)) S.u29.v = 1;
  for (const f of S.flights || []) {
    if (f.phase === 'deice') {
      const z = f.dz;
      if (z && Number.isFinite(z.kx) && Number.isFinite(z.kz)) { f.x = z.kx; f.z = z.kz; }
      f.phase = 'taxiOut'; f.padDone = true; f.dz = null; f.needReroute = true;
    }
    if (f.padK !== undefined && !Number.isFinite(f.padK)) f.padK = -1;
  }
  for (const v of S.vehicles || []) if (v.sweepT !== undefined && !Number.isFinite(v.sweepT)) delete v.sweepT;
}
