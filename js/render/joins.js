// update 24: flush joins between pavement and buildings.
// The 10-unit grid (CELL) carries roads, taxiways, stands and concrete; buildings snap to 5 units with their own boxes. Everything
// here is drawn (no saved data): driveways from a road square to a building's curb, the terminal's continuous airside apron,
// hangar door aprons, half-cell fills where a taxiway or road meets a stand / concrete / apron, rounded fillets, lot openings.
import { toWorld } from '../sim/util.js';
import { BUILD } from '../sim/data.js';
import { terminalLayout } from '../sim/world.js';
import { frontSpec } from '../sim/landside.js';

export const RD = '#5B6066', KERB = '#CFC6B8', PAD_COL = '#C3BBAF', PAD_JOINT = '#ACA498', DASH = '#E8E2D2';
export const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const cellRect = (gx, gz) => ({ x0: gx * 10 - 5, z0: gz * 10, x1: gx * 10 + 5, z1: gz * 10 + 10 });
export const cellMid = (gx, gz) => ({ x: gx * 10, z: gz * 10 + 5 });

// A concave fillet in an inside corner. O is the corner point; a and b are unit vectors along the two edges that meet there
// (pointing away from O). Fills the square O + [0,r]a + [0,r]b minus the disc of radius `rin` centred at O + r(a+b).
export function fillet(m, O, a, b, r, y, col, rin = r, seg = 6) {
  if (r <= 0.05) return;
  const C = { x: O.x + (a.x + b.x) * r, z: O.z + (a.z + b.z) * r };
  const pts = [[O.x, O.z], [O.x + a.x * r, O.z + a.z * r]];
  // arc from direction -b to -a around C
  const a0 = Math.atan2(-b.z, -b.x), a1 = Math.atan2(-a.z, -a.x);
  let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
  for (let i = 0; i <= seg; i++) { const t = a0 + da * i / seg; pts.push([C.x + Math.cos(t) * rin, C.z + Math.sin(t) * rin]); }
  pts.push([O.x + b.x * r, O.z + b.z * r]);
  m.flat(pts, y, col, -1);
}
// a quarter disc at corner centre c, between unit directions a and b
export function quarter(m, c, a, b, r, y, col, seg = 5) {
  const pts = [[c.x, c.z]];
  const a0 = Math.atan2(a.z, a.x), a1 = Math.atan2(b.z, b.x);
  let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
  for (let i = 0; i <= seg; i++) { const t = a0 + da * i / seg; pts.push([c.x + Math.cos(t) * r, c.z + Math.sin(t) * r]); }
  m.flat(pts, y, col, -1);
}
export function rect(m, x0, z0, x1, z1, y, col) {
  if (x1 - x0 < 0.01 || z1 - z0 < 0.01) return;
  m.flat([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y, col, -1);
}
// the half of cell (gx,gz) that faces direction (dx,dz), full cell width: used to pave the gap between a taxiway/road square and
// the stand / concrete / apron next to it
export function halfCell(m, gx, gz, dx, dz, y, col) {
  const R = cellRect(gx, gz), c = cellMid(gx, gz);
  if (dx > 0) rect(m, c.x, R.z0, R.x1, R.z1, y, col);
  else if (dx < 0) rect(m, R.x0, R.z0, c.x, R.z1, y, col);
  else if (dz > 0) rect(m, R.x0, c.z, R.x1, R.z1, y, col);
  else rect(m, R.x0, R.z0, R.x1, c.z, y, col);
}
// a rectangle given in a building's local frame (x across, z out of the front), drawn in world space
export function localRect(m, o, x0, z0, x1, z1, y, col) {
  const P = [toWorld(o, x0, z0), toWorld(o, x1, z0), toWorld(o, x1, z1), toWorld(o, x0, z1)];
  m.flat(P.map(p => [p.x, p.z]), y, col, -1);
}
const dirOf = (o, du, dv) => { const c = Math.cos(o.yaw), s = Math.sin(o.yaw); return { x: du * c + dv * s, z: -du * s + dv * c }; };
const toLocal = (o, p) => { const dx = p.x - o.x, dz = p.z - o.z, c = Math.cos(o.yaw), s = Math.sin(o.yaw); return { x: dx * c - dz * s, z: dx * s + dz * c }; };
export const gridDir = (v) => Math.abs(v.x) > Math.abs(v.z) ? [Math.sign(v.x), 0] : [0, Math.sign(v.z)];

// ------------------------------------------------------------------ driveways
// Legs (axis-aligned in the building's frame) from the centre of the serving road square to the building's curb / slab edge.
// Returns { legs:[{a,b}], first:[dx,dz] (grid direction leaving the road square), fil:[{O,a,b,r}], stopAt, ok }
export function driveway(o, cell) {
  const F = frontSpec(o); if (!F) return null;
  const sd = F.side;
  const W = (u, v) => toWorld(o, u, sd * v), D = (du, dv) => dirOf(o, du, sd * dv);
  const [gx, gz] = cell.split(',').map(Number), rc = cellMid(gx, gz), l = toLocal(o, rc);
  const u = l.x, v = sd * l.z;
  const legs = [], fil = [];
  const inner = F.term ? F.lane + F.laneW / 2 : F.stop;   // where the driveway meets the front (outer edge of the drop-off lane)
  if (v >= F.stop - 0.5) {
    // the road square is out in front: (jog across) then straight in, T-ing into the curb
    const hf = Math.max(0, F.half - 3.5 - (F.fil || 0));
    const xk = Math.max(-hf, Math.min(hf, u));
    if (Math.abs(u - xk) > 0.05) legs.push({ a: W(u, v), b: W(xk, v), du: Math.sign(xk - u), dv: 0 });
    if (v - F.stop > 0.05) legs.push({ a: W(xk, v), b: W(xk, F.stop), du: 0, dv: -1, last: true });
    if (F.fil > 0 && v > inner + 0.5) for (const s of [-1, 1]) {
      if (Math.abs(xk + s * 3.5) + F.fil > F.half + 0.01) continue;
      fil.push({ O: W(xk + s * 3.5, inner), a: D(s, 0), b: D(0, 1), r: Math.min(F.fil, v - inner) });
    }
    return { legs, fil, F, stopV: inner, ok: true };
  }
  // the road square is beside the building: run out to the front line, then along it to the end of the curb / lane
  if (Math.abs(u) <= F.half) return { legs: [], fil: [], F, ok: false };   // an old road that already sits on the front
  const vs = F.term ? F.lane : F.stop + 3.5, s = Math.sign(u);
  if (Math.abs(v - vs) > 0.05) legs.push({ a: W(u, v), b: W(u, vs), du: 0, dv: Math.sign(vs - v) });
  legs.push({ a: W(u, vs), b: W(s * (F.half - (F.term ? 1 : 3.5)), vs), du: -s, dv: 0, last: true, side: true });
  return { legs, fil, F, ok: true };
}
// draw a driveway: kerb under asphalt, rounded joints, inside fillets at jogs, fillets into the curb, centreline that stops short
export function drawDriveway(m, o, dw, YR) {
  if (!dw || !dw.legs.length) return;
  const L = dw.legs;
  for (const g of L) { m.strip(g.a.x, g.a.z, g.b.x, g.b.z, 8.4, YR - 0.004, KERB, -1); m.strip(g.a.x, g.a.z, g.b.x, g.b.z, 7, YR, RD, -1); }
  for (let i = 1; i < L.length; i++) {
    const K = L[i].a, d1 = { x: L[i - 1].b.x - L[i - 1].a.x, z: L[i - 1].b.z - L[i - 1].a.z }, d2 = { x: L[i].b.x - L[i].a.x, z: L[i].b.z - L[i].a.z };
    const n1 = Math.hypot(d1.x, d1.z) || 1, n2 = Math.hypot(d2.x, d2.z) || 1, a1 = { x: d1.x / n1, z: d1.z / n1 }, a2 = { x: d2.x / n2, z: d2.z / n2 };
    m.disc(K.x, K.z, 4.2, YR - 0.004, KERB, 12, -1); m.disc(K.x, K.z, 3.5, YR, RD, 12, -1);
    // inside of the turn: fillet between the end of leg 1 and the start of leg 2
    const O = { x: K.x - a1.x * 3.5 + a2.x * 3.5, z: K.z - a1.z * 3.5 + a2.z * 3.5 };
    fillet(m, O, { x: -a1.x, z: -a1.z }, a2, 2.5, YR + 0.001, RD);
    const Ok = { x: K.x - a1.x * 4.2 + a2.x * 4.2, z: K.z - a1.z * 4.2 + a2.z * 4.2 };
    fillet(m, Ok, { x: -a1.x, z: -a1.z }, a2, 1.8, YR - 0.004, KERB);
  }
  for (const f of dw.fil) {
    fillet(m, f.O, f.a, f.b, f.r, YR + 0.001, RD);
    fillet(m, { x: f.O.x + f.a.x * 0.7, z: f.O.z + f.a.z * 0.7 }, f.a, f.b, Math.max(0.1, f.r - 0.7), YR - 0.004, KERB);
  }
  // centreline: dashes that keep clear of the jogs and stop 1.5 short of the curb
  for (let i = 0; i < L.length; i++) {
    const g = L[i], len = Math.hypot(g.b.x - g.a.x, g.b.z - g.a.z); if (len < 6) continue;
    const ux = (g.b.x - g.a.x) / len, uz = (g.b.z - g.a.z) / len;
    const t0 = i === 0 ? 5 : 4.5, t1 = len - (g.last ? 1.5 + (dw.stopV !== undefined && dw.F.term ? dw.F.laneW + 0.3 : 0) : 4.5);
    for (let t = t0; t + 2.4 <= t1; t += 5) m.strip(g.a.x + ux * t, g.a.z + uz * t, g.a.x + ux * (t + 2.4), g.a.z + uz * (t + 2.4), 0.35, YR + 0.01, DASH, -1);
  }
}

// ------------------------------------------------------------------ terminal airside apron
// One slab from the airside wall out through the apron lane (and a cell-row beyond), across every gate and the lane shoulders.
export function terminalApron(m, o, y, col) {
  const L = terminalLayout(o.kind); if (!L.lane) return;
  localRect(m, o, L.lane.x0, o.d / 2 - 0.2, L.lane.x1, L.lane.z + 5, y, col);
  return L;
}
// ------------------------------------------------------------------ hangar door aprons
// update 27: a rectangle the width of the door wall, from the slab edge out to whatever airside pavement is nearest in front of the
// door (taxiway square, apron lane, ramp / stand square or concrete pad), flush with no grass between. `front` comes from
// hangarFront() in blocks.js. Returns true when the door faces pavement (touching it needs no apron at all).
export function hangarApron(m, o, front, y, col) {
  if (!front) return false;
  if (front.z > o.d / 2 + 0.05) localRect(m, o, -o.w / 2, o.d / 2 - 0.2, o.w / 2, front.z + 0.05, y, col);
  return true;
}
