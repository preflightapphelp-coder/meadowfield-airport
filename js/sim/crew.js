// update 28: hired crew you can see. Each crew vehicle's worker waits at a post (the nearest building that suits the role, or a
// spot beside the vehicle's home), walks out to wherever the vehicle is parked, climbs in, drives the job, gets out to work beside
// the plane, drives back, parks and walks back to the post. The worker's state lives on the vehicle (v.crew) as plain data with
// sim-time stamps, so the co-op guest draws exactly the same walk from the synced snapshot (no extra network traffic).
// v.crew: { st: 'in' | 'drive' | 'work' | 'out', a, b, t0, dur }   (a -> b walks for 'in' and 'out')
import { toWorld } from './util.js';
import { BUILD } from './data.js';

export const CREW_OF = { fuel: 'fuel', bag: 'ground', tug: 'tug', ops: 'ops', plow: 'snow', fire: 'fire' };
// vest / hat colours, one per role, so you can tell them apart at a glance
export const WORKER_LOOK = {
  fuel: { vest: '#E2382F', hat: '#9E1B16', name: 'Fueler' },
  ground: { vest: '#FF8A1F', hat: '#2E62B8', name: 'Baggage handler' },
  tug: { vest: '#C6EA2A', hat: '#FF7A1A', name: 'Tug driver' },
  ops: { vest: '#F4EC3A', hat: '#FFFFFF', name: 'Ops / maintenance' },
  snow: { vest: '#2F8FE0', hat: '#F2F2F2', name: 'Snow crew' },
  fire: { vest: '#C9A25A', hat: '#D8202A', name: 'Fire & rescue' },
  marshal: { vest: '#FF6A00', hat: '#F7D21E', name: 'Marshaller' },
};
const POST_KINDS = {
  fuel: ['fuelfarm', 'fuelpump', 'fbo', 'shack'],
  ground: ['regional', 'commuter', 'mainline', 'hub', 'fbo', 'shack'],
  tug: ['regional', 'commuter', 'mainline', 'hub', 'fbo', 'shack'],
  ops: ['tower', 'mxhangar', 'shack'],
  snow: ['deicepad', 'hangar', 'shack'],
  fire: ['firestation', 'tower', 'shack'],
};
export const WALK_SPEED = 6.5;
const hash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

// where this vehicle's worker waits: the edge of the nearest suitable building (within ~90 units of the vehicle's home), facing it
export function crewPost(S, v) {
  const role = CREW_OF[v.type], home = v.home || v;
  let best = null, bd = 90;
  for (const o of S.objects) {
    if (o.type !== 'building' || !(POST_KINDS[role] || ['shack']).includes(o.kind)) continue;
    const d = Math.hypot(o.x - home.x, o.z - home.z) - Math.max(o.w, o.d) / 2;
    if (d < bd) { bd = d; best = o; }
  }
  const k = (hash(v.id) % 5 - 2) * 1.2;
  if (best) {
    // the nearest side of the building to the vehicle's home, 2 units out
    const c = Math.cos(best.yaw), s = Math.sin(best.yaw), dx = home.x - best.x, dz = home.z - best.z;
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    const side = Math.abs(lx) / best.w > Math.abs(lz) / best.d ? { x: Math.sign(lx) * (best.w / 2 + 2), z: Math.max(-best.d / 2 + 1, Math.min(best.d / 2 - 1, lz)) + k } : { x: Math.max(-best.w / 2 + 1, Math.min(best.w / 2 - 1, lx)) + k, z: Math.sign(lz) * (best.d / 2 + 2) };
    const p = toWorld(best, side.x, side.z);
    return { x: p.x, z: p.z, bid: best.id };
  }
  const p = toWorld({ x: home.x, z: home.z, yaw: home.yaw || 0 }, -6, k);
  return { x: p.x, z: p.z, bid: null };
}
// the driver's door (left side of the cab)
export const doorOf = (v) => toWorld({ x: v.x, z: v.z, yaw: v.yaw }, -2.6, 0.6);
const r1 = (p) => ({ x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10 });
export function walkLeg(S, st, a, b) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return { st, a: r1(a), b: r1(b), t0: S.simTime, dur: Math.round(Math.max(2, Math.min(9, len / WALK_SPEED)) * 100) / 100 };
}
// is the worker sitting in the cab (so the vehicle may move)?
export const crewAboard = (v) => !!(v.crew && (v.crew.st === 'drive'));
// worker steps out and heads back to the post (end of shift, or a player took the vehicle)
export function crewHopOut(S, v) {
  if (!v.crew || v.crew.st === 'out') return;
  let from = doorOf(v);
  if (v.crew.st === 'in') { const p = crewPose(v, S.simTime); if (p) from = p; }
  v.crew = walkLeg(S, 'out', from, crewPost(S, v));
}
// renderer: where is the worker of vehicle v at sim time t? { x, z, yaw, walking, working } or null when in the cab / at the post
export function crewPose(v, t) {
  const c = v.crew; if (!c) return null;
  if (c.st === 'in' || c.st === 'out') {
    const u = Math.max(0, Math.min(1, (t - c.t0) / 1000 / (c.dur || 1)));
    if (c.st === 'out' && u >= 1) return null;
    return { x: c.a.x + (c.b.x - c.a.x) * u, z: c.a.z + (c.b.z - c.a.z) * u, yaw: Math.atan2(c.b.x - c.a.x, c.b.z - c.a.z), walking: u < 1 };
  }
  if (c.st === 'work') { const p = toWorld({ x: v.x, z: v.z, yaw: v.yaw }, 2.6 * (c.s || -1), 1.2); return { x: p.x, z: p.z, yaw: Math.atan2(p.x - v.x, p.z - v.z), working: true }; }
  return null;
}
export function roleBuildingName(S, post) { const o = post && post.bid && S.objects.find(o => o.id === post.bid); return o ? BUILD[o.kind].name : null; }
