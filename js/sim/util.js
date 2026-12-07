// Pure helpers shared by sim + client.

export function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// stateful rng stored in sim state (serializable)
export function rnd(S) {
  S.rng = (S.rng + 0x6D2B79F5) >>> 0;
  let t = S.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const rr = (S, a, b) => a + rnd(S) * (b - a);
export const pick = (S, arr) => arr[Math.floor(rnd(S) * arr.length) % arr.length];
export function weighted(S, weights) {
  let tot = 0; for (const k in weights) tot += weights[k];
  let r = rnd(S) * tot;
  for (const k in weights) { r -= weights[k]; if (r <= 0) return k; }
  return Object.keys(weights)[0];
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const yawOf = (dx, dz) => Math.atan2(dx, dz);           // forward = (sin y, cos y)
export function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
export function turnTo(cur, target, maxStep) { const d = angDiff(cur, target); return cur + clamp(d, -maxStep, maxStep); }

// compass heading (0 = north = -z, 90 = east = +x) from a direction vector
export function compassOf(dx, dz) { let h = Math.atan2(dx, -dz) * 180 / Math.PI; if (h < 0) h += 360; return h; }
export function rwyNum(h) { let n = Math.round(h / 10) % 36; if (n === 0) n = 36; return String(n).padStart(2, '0'); }

export function projT(p, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
  return ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2;
}
export function distToSeg(p, a, b) {
  const t = clamp(projT(p, a, b), 0, 1);
  return Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.z - (a.z + (b.z - a.z) * t));
}
export function segIntersect(a, b, c, d) {
  const r = { x: b.x - a.x, z: b.z - a.z }, s = { x: d.x - c.x, z: d.z - c.z };
  const den = r.x * s.z - r.z * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * s.z - (c.z - a.z) * s.x) / den;
  const u = ((c.x - a.x) * r.z - (c.z - a.z) * r.x) / den;
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
  return { t, u };
}
// oriented box: center x,z, yaw, half extents hw (local x), hd (local z)
export function inOBB(p, o, pad = 0) {
  const dx = p.x - o.x, dz = p.z - o.z, c = Math.cos(o.yaw), s = Math.sin(o.yaw);
  // local x axis = (cos, -sin), local z axis = (sin, cos)
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  return Math.abs(lx) <= o.hw + pad && Math.abs(lz) <= o.hd + pad;
}
export function obbCorners(o) {
  const c = Math.cos(o.yaw), s = Math.sin(o.yaw);
  const ax = { x: c, z: -s }, az = { x: s, z: c };
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: o.x + ax.x * o.hw * i + az.x * o.hd * j, z: o.z + ax.z * o.hw * i + az.z * o.hd * j }));
}
// push point out of OBB, returns adjusted point
export function pushOut(p, o, pad) {
  const dx = p.x - o.x, dz = p.z - o.z, c = Math.cos(o.yaw), s = Math.sin(o.yaw);
  let lx = dx * c - dz * s, lz = dx * s + dz * c;
  const ex = o.hw + pad - Math.abs(lx), ez = o.hd + pad - Math.abs(lz);
  if (ex <= 0 || ez <= 0) return p;
  if (ex < ez) lx += Math.sign(lx || 1) * ex; else lz += Math.sign(lz || 1) * ez;
  // back to world: world = lx*(c,-s) + lz*(s,c)
  return { x: o.x + lx * c + lz * s, z: o.z - lx * s + lz * c };
}
// local->world for an object at (x,z,yaw): local x right, local z forward
export function toWorld(o, lx, lz) {
  const c = Math.cos(o.yaw), s = Math.sin(o.yaw);
  return { x: o.x + lx * c + lz * s, z: o.z - lx * s + lz * c };
}
export function fmtMoney(n) {
  const neg = n < 0; n = Math.abs(Math.round(n));
  return (neg ? '-$' : '$') + n.toLocaleString('en-US');
}
export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${sec}s`;
}
