// Update 12: where to put an airline terminal, and the connector that links its apron to your taxiways.
// Pure helpers: they never change the real state (hypothetical objects go on a prototype-shadowed copy).
import { BUILD } from './data.js';
import { toWorld } from './util.js';
import { terminalLayout } from './world.js';
import { previewBuild } from './commands.js';
import { previewBlocks, snapBuilding, cellAt, cellCenter, ckey, occMap } from './blocks.js';
import { gatesConnected } from './sim.js';

const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const REF = { x: 0, z: -10 };    // the heart of the starter field

// shadow copy of S with a terminal (and its apron lane + gates) added; real S is untouched. testMode skips money/land checks.
function withTerminal(S, kind, pl) {
  const S2 = Object.create(S);
  S2.testMode = true;
  const L = terminalLayout(kind), B = BUILD[kind];
  const b = { id: 'h0', type: 'building', kind, x: pl.x, z: pl.z, yaw: pl.yaw, w: B.w, d: B.d };
  const out = [b];
  if (L.lane) {
    out.push({ id: 'h1', type: 'taxiway', a: toWorld(b, L.lane.x0, L.lane.z), b: toWorld(b, L.lane.x1, L.lane.z), w: 6, parent: 'h0' });
    L.gates.forEach((g, i) => out.push({ id: 'h' + (i + 2), type: 'stand', a: toWorld(b, g.lx, g.entryZ), b: toWorld(b, g.lx, g.parkZ), size: g.size, parent: 'h0', gate: true }));
  }
  S2.objects = S.objects.concat(out);
  return { S2, lane: out[1] };
}

const distToLane = (lane, c) => {
  const a = lane.a, b = lane.b, dx = b.x - a.x, dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(a.x + dx * t - c.x, a.z + dz * t - c.z);
};

// Shortest run of taxiway blocks from the apron lane to an existing taxiway. Returns [{gx,gz}] (empty when none is needed) or null.
export function connectorPath(S, kind, pl, maxLen = 7) {
  const { S2, lane } = withTerminal(S, kind, pl);
  const occ = occMap(S);
  const okCache = new Map();
  const free = (gx, gz) => { const k = ckey(gx, gz); if (!okCache.has(k)) okCache.set(k, !occ.has(k) && previewBlocks(S2, 'taxiway', [{ gx, gz }], { wd: 2 }).ok); return okCache.get(k); };
  const touches = (gx, gz) => N4.some(([a, b]) => { const o = occ.get(ckey(gx + a, gz + b)); return o && o.k === 'taxiway'; });
  const mid = cellAt((lane.a.x + lane.b.x) / 2, (lane.a.z + lane.b.z) / 2);
  const q = [], prev = new Map(), depth = new Map();
  for (let gx = mid.gx - 9; gx <= mid.gx + 9; gx++) for (let gz = mid.gz - 9; gz <= mid.gz + 9; gz++) {
    const c = cellCenter(gx, gz);
    if (distToLane(lane, c) < 11.5 && free(gx, gz)) { const k = ckey(gx, gz); q.push([gx, gz]); prev.set(k, null); depth.set(k, 1); }
  }
  for (let h = 0; h < q.length; h++) {
    const [gx, gz] = q[h], k = ckey(gx, gz);
    if (touches(gx, gz)) { const path = []; for (let kk = k; kk; kk = prev.get(kk)) { const [a, b] = kk.split(',').map(Number); path.push({ gx: a, gz: b }); } return path; }
    if (depth.get(k) >= maxLen) continue;
    for (const [a, b] of N4) { const nk = ckey(gx + a, gz + b); if (prev.has(nk) || !free(gx + a, gz + b)) continue; prev.set(nk, k); depth.set(nk, depth.get(k) + 1); q.push([gx + a, gz + b]); }
  }
  return null;
}

// Does this connector really link the gates to a runway? (clone check, only used for the final few candidates)
function verify(S, kind, pl, path, apply) {
  const T = structuredClone(S); T.code = 'siting-' + Math.random().toString(36).slice(2);
  T.testMode = true; T.wallet = 1e9;
  const a = apply(T, 'A', { type: 'build', tool: kind, x: pl.x, z: pl.z, yaw: pl.yaw }); if (!a.ok) return false;
  if (path.length) { const b = apply(T, 'A', { type: 'blocks', tool: 'taxiway', cells: path, wd: 2 }); if (!b.ok) return false; }
  return gatesConnected(T, 'regional');
}

// Best terminal spot: on owned land, gates facing the camera, apron lane a few blocks from the taxiways.
// view.camYaw: camera yaw (default iso). Returns {x,z,yaw,path,owned,facing} or null.
export function suggestTerminal(S, kind, view = {}, apply) {
  const L = terminalLayout(kind).lane; if (!L) return null;
  const cam = view.camYaw == null ? Math.PI / 4 : view.camYaw;
  const ex = Math.sin(cam), ez = Math.cos(cam);
  const seen = new Set(), cands = [];
  for (let x = -100; x <= 100; x += 5) for (let z = -65; z <= 65; z += 5) for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const sn = snapBuilding(kind, x, z, yaw, L.z), key = sn.x + ',' + sn.z + ',' + sn.yaw;
    if (seen.has(key)) continue; seen.add(key);
    const pv = previewBuild(S, kind, sn);
    const owned = pv.ok; if (!pv.ok && !(pv.parcels && pv.parcels.length && /land/i.test(pv.why || ''))) continue;
    const f = Math.sin(sn.yaw) * ex + Math.cos(sn.yaw) * ez;   // airside facing the camera?
    const d = Math.hypot(sn.x - REF.x, sn.z - REF.z);
    cands.push({ ...sn, owned, facing: f > 0.2, pre: (owned ? 0 : 200) + (f > 0.2 ? 0 : 60) + d * 0.5 });
  }
  cands.sort((a, b) => a.pre - b.pre);
  const scored = [];
  for (const c of cands.slice(0, 40)) {
    const path = connectorPath(S, kind, c); if (!path) continue;
    scored.push({ ...c, path, score: (c.owned ? 0 : 200) + (c.facing ? 0 : 60) + path.length * 12 + Math.hypot(c.x - REF.x, c.z - REF.z) * 0.2 });
  }
  scored.sort((a, b) => a.score - b.score);
  for (const c of scored.slice(0, 5)) if (!apply || verify(S, kind, c, c.path, apply)) return c;
  return scored[0] || null;
}
