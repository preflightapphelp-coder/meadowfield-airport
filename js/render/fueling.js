// update 20: the hands-on fueling animation (~3 s, not skippable). Pure geometry + a local clock so the host, the guest and
// the partner's screen all show the same steps: out of the truck, hose on the wing, pump (progress ring), hose off, back in.
import { AC, planeScale, VEH_SCALE } from '../sim/data.js';
import { toWorld } from '../sim/util.js';

export const FP = { out: 0.5, reach: 0.85, pump: 2.35, unhook: 2.7 };   // phase ends in seconds (the job is FUEL_SECS long)
const WING_Y = { ga: 2.2, regional: 3.6, jet: 1.7, heavy: 2.4 };          // wing height in model units (times the plane scale)

// a smooth local clock per player: starts at the job's own time, re-syncs if a snapshot says we drifted
export function fuelClock(cache, k, j, time) {
  if (!j) { delete cache[k]; return null; }
  let c = cache[k];
  if (!c || c.fid !== j.fid) c = cache[k] = { fid: j.fid, start: time - (j.t || 0) };
  if (Math.abs(time - c.start - (j.t || 0)) > 0.6) c.start = time - (j.t || 0);
  return Math.max(0, time - c.start);
}
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
// where everything is at time t of the job
export function fuelPose(S, j, t) {
  const v = S.vehicles.find(v => v.id === j.vid), f = S.flights.find(f => f.id === j.fid);
  if (!v || !f) return null;
  const rad = AC[f.cls].rad, c = Math.cos(f.yaw), s = Math.sin(f.yaw), dx = v.x - f.x, dz = v.z - f.z;
  const side = (dx * c - dz * s) >= 0 ? 1 : -1;
  const wing = toWorld(f, side * rad * (f.cls === 'ga' && !f.biz ? 0.34 : 0.4), f.cls === 'ga' && !f.biz ? rad * 0.05 : -rad * 0.04);
  const wingY = f.biz ? 1.0 * planeScale('biz') : (WING_Y[f.cls] || 2) * planeScale(f.cls);   // update 25: the bizjet's low wing
  const VS = VEH_SCALE, door = toWorld(v, -1.9 * VS, 0.6 * VS), reel = toWorld(v, 0, -2.2 * VS);
  const tw = { x: v.x - wing.x, z: v.z - wing.z }, tl = Math.hypot(tw.x, tw.z) || 1;
  const stand = { x: wing.x + tw.x / tl * 1.0, z: wing.z + tw.z / tl * 1.0 };
  const dur = j.dur || 3, P = { wing, wingY, reel, reelY: 1.0 * VS, door, stand, pct: Math.min(1, t / dur) };
  const face = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
  if (t < FP.out) { const k = t / FP.out; Object.assign(P, lerp(door, stand, k), { yaw: face(door, stand), moving: true, arm: 0, hose: 0 }); }
  else if (t < FP.reach) { const k = (t - FP.out) / (FP.reach - FP.out); Object.assign(P, stand, { yaw: face(stand, wing), moving: false, arm: k, hose: 1, phase: 'connect' }); }
  else if (t < FP.pump) Object.assign(P, stand, { yaw: face(stand, wing), moving: false, arm: 1, hose: 2, phase: 'pump' });
  else if (t < FP.unhook) { const k = (t - FP.pump) / (FP.unhook - FP.pump); Object.assign(P, stand, { yaw: face(stand, wing), moving: false, arm: 1 - k, hose: 1, phase: 'disconnect' }); }
  else { const k = Math.min(1, (t - FP.unhook) / Math.max(0.1, dur - FP.unhook)); Object.assign(P, lerp(stand, door, k), { yaw: face(stand, door), moving: k < 1, arm: 0, hose: 0 }); }
  return P;
}
