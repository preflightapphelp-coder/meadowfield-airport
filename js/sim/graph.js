// Pavement graph built from runways, taxiways and stands. Aircraft + crew vehicles path on it.
import { segIntersect, distToSeg, projT, clamp } from './util.js';

const JOIN_TOL = 2.0;   // endpoint within this distance of another segment = junction
const MERGE = 1.4;      // nodes closer than this are merged

export function pavementSegs(S) {
  const segs = [];
  for (const o of S.objects) {
    if (o.type === 'runway') segs.push({ a: o.a, b: o.b, w: o.w, kind: 'runway', obj: o.id, wr: o.wr || 2 });
    else if (o.type === 'taxiway') segs.push({ a: o.a, b: o.b, w: o.w, kind: 'taxiway', obj: o.id, wr: o.parent ? 3 : (o.wr || 2) });
    else if (o.type === 'stand') {
      if (o.entries && o.entries.length) for (const e of o.entries) segs.push({ a: e, b: o.b, w: standWidth(o.size), kind: 'stand', obj: o.id, stand: o.id });
      else segs.push({ a: o.a, b: o.b, w: standWidth(o.size), kind: 'stand', obj: o.id, stand: o.id });
    }
  }
  // update 27: the lane network inside a connected ramp / apron cluster (derived in blocks.js)
  for (const l of S.aprLanes || []) segs.push({ a: l.a, b: l.b, w: 7, kind: 'apron', obj: 'AL', wr: 3 });
  // update 28: GA ramp taxilanes. Single-lane taxiway stretches (corridor locks keep two planes from meeting nose to nose);
  // narrow, so only light aircraft use them.
  for (const l of S.gaLanes || []) segs.push({ a: l.a, b: l.b, w: 6, kind: 'taxiway', obj: 'GL', wr: 1 });
  return segs;
}
export function standWidth(size) { return [0, 10, 16, 22, 30][size] || 12; }

export function buildGraph(S) {
  const segs = pavementSegs(S);
  const splits = segs.map(() => [0, 1]);
  const links = [];
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const A = segs[i], B = segs[j];
      // stands only join at their entry end (a) – never mid-length or at the parking end
      const hit = segIntersect(A.a, A.b, B.a, B.b);
      if (hit && A.kind !== 'stand' && B.kind !== 'stand') { splits[i].push(hit.t); splits[j].push(hit.u); }
      const tryEnd = (S1, i1, S2, i2, endKey, tEnd) => {
        if (S1.kind === 'stand' && endKey === 'b') return;
        const p = S1[endKey];
        if (distToSeg(p, S2.a, S2.b) <= Math.max(JOIN_TOL, Math.min(S2.w / 2, 5))) {
          if (S2.kind === 'stand') {
            // only connect to a stand's entry point
            if (Math.hypot(p.x - S2.a.x, p.z - S2.a.z) > JOIN_TOL + 1) return;
            splits[i2].push(0);
          } else {
            const t = clamp(projT(p, S2.a, S2.b), 0, 1);
            splits[i2].push(t);
            links.push({ p: { x: p.x, z: p.z }, q: { x: S2.a.x + (S2.b.x - S2.a.x) * t, z: S2.a.z + (S2.b.z - S2.a.z) * t }, kind: S1.kind === 'runway' ? 'taxiway' : S1.kind, obj: S1.obj, stand: S1.stand || null, wr: Math.min(S1.wr || 3, S2.wr || 3) });
          }
          splits[i1].push(tEnd);
        }
      };
      tryEnd(A, i, B, j, 'a', 0); tryEnd(A, i, B, j, 'b', 1);
      tryEnd(B, j, A, i, 'a', 0); tryEnd(B, j, A, i, 'b', 1);
    }
  }
  const nodes = [];
  const grid = new Map();
  const key = (x, z) => Math.floor(x / 3) + ',' + Math.floor(z / 3);
  function nodeAt(x, z) {
    const gx = Math.floor(x / 3), gz = Math.floor(z / 3);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const list = grid.get((gx + dx) + ',' + (gz + dz));
      if (list) for (const id of list) { const n = nodes[id]; if (Math.hypot(n.x - x, n.z - z) < MERGE) return id; }
    }
    const id = nodes.length;
    nodes.push({ id, x, z, edges: [] });
    const k = key(x, z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(id);
    return id;
  }
  const edges = [];
  const runwayNodes = {};
  const standNodes = {};
  segs.forEach((s, i) => {
    const ts = [...new Set(splits[i].map(t => Math.round(t * 1e4) / 1e4))].sort((a, b) => a - b);
    const ids = ts.map(t => nodeAt(s.a.x + (s.b.x - s.a.x) * t, s.a.z + (s.b.z - s.a.z) * t));
    if (s.kind === 'runway') runwayNodes[s.obj] = ts.map((t, k) => ({ t, node: ids[k] }));
    if (s.kind === 'stand') standNodes[s.stand] = { entry: ids[0], park: ids[ids.length - 1] };
    for (let k = 0; k < ids.length - 1; k++) {
      const a = ids[k], b = ids[k + 1];
      if (a === b) continue;
      const len = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
      const e = { id: edges.length, a, b, len, kind: s.kind, obj: s.obj, stand: s.stand || null, wr: s.wr || 3 };
      edges.push(e); nodes[a].edges.push(e.id); nodes[b].edges.push(e.id);
      if (s.kind === 'runway') { nodes[a].rwy = s.obj; nodes[b].rwy = s.obj; }
    }
  });
  for (const L of links) {
    const a = nodeAt(L.p.x, L.p.z), b = nodeAt(L.q.x, L.q.z);
    if (a === b) continue;
    const len = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
    const e = { id: edges.length, a, b, len, kind: L.kind, obj: L.obj, stand: L.stand, wr: L.wr || 3 };
    edges.push(e); nodes[a].edges.push(e.id); nodes[b].edges.push(e.id);
  }
  const cors = buildCorridors(nodes, edges);
  return { nodes, edges, runwayNodes, standNodes, segs, cors };
}

// Corridors: chains of plain taxiway edges between junctions (degree != 2, runway or stand nodes).
// A corridor is single-lane, so traffic in it may only flow one way at a time (see sim.js corridor locks).
function buildCorridors(nodes, edges) {
  const plain = (e) => e.kind !== 'runway' && e.kind !== 'apron' && !e.stand;
  const isJ = (n) => { const nd = nodes[n]; return nd.edges.length !== 2 || nd.rwy || nd.edges.some(id => !plain(edges[id])); };
  const cors = [];
  for (const e0 of edges) {
    if (!plain(e0) || e0.cor !== undefined) continue;
    const c = { id: cors.length, nodes: [e0.a, e0.b], edges: [e0.id] };
    e0.cor = c.id;
    const grow = (front) => {
      for (let guard = 0; guard < 4000; guard++) {
        const end = front ? c.nodes[c.nodes.length - 1] : c.nodes[0];
        if (isJ(end)) return;
        const nx = nodes[end].edges.map(id => edges[id]).find(e => e.cor === undefined && plain(e));
        if (!nx) return;
        nx.cor = c.id;
        const other = nx.a === end ? nx.b : nx.a;
        if (front) { c.nodes.push(other); c.edges.push(nx.id); } else { c.nodes.unshift(other); c.edges.unshift(nx.id); }
        if (other === c.nodes[front ? 0 : c.nodes.length - 1]) return;   // loop
      }
    };
    grow(true); grow(false);
    c.idx = new Map(c.nodes.map((n, i) => [n, i]));
    cors.push(c);
  }
  return cors;
}
export function edgeBetween(g, a, b) {
  for (const id of g.nodes[a].edges) { const e = g.edges[id]; if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return e; }
  return null;
}

// Dijkstra from src. allowStands: Set of stand ids that may be traversed (others are blocked).
// minW: minimum taxiway/runway width rank the aircraft needs; avoid: Set of node ids to route around
export function dijkstra(g, src, allowStands, minW = 0, avoid = null, pen = null) {
  const N = g.nodes.length;
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  dist[src] = 0;
  const heap = [[0, src]];
  const push = (it) => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [d, u] = pop();
    if (d > dist[u]) continue;
    for (const eid of g.nodes[u].edges) {
      const e = g.edges[eid];
      if (e.stand && !(allowStands && allowStands.has(e.stand))) continue;
      if (minW && !e.stand && e.wr < minW) continue;
      const v = e.a === u ? e.b : e.a;
      if (avoid && avoid.has(v)) continue;
      const w = e.len * (e.kind === 'runway' ? 2.5 : 1) + (pen ? pen(e) : 0);
      if (d + w < dist[v]) { dist[v] = d + w; prev[v] = u; push([d + w, v]); }
    }
  }
  return { dist, prev };
}
// nodes from `target` walking back to the dijkstra source
export function chain(res, target) {
  if (!isFinite(res.dist[target])) return null;
  const out = [target];
  let c = target;
  while (res.prev[c] !== -1) { c = res.prev[c]; out.push(c); }
  return out;
}
export function nearestNode(g, p, maxD = Infinity, filter) {
  let best = -1, bd = maxD;
  for (const n of g.nodes) {
    if (filter && !filter(n)) continue;
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (d < bd) { bd = d; best = n.id; }
  }
  return best;
}
export function nodesToPts(g, ids) { return ids.map(id => ({ x: g.nodes[id].x, z: g.nodes[id].z, n: id })); }

// Is point on pavement? (used for vehicle grip)
export function onPavement(g, p) {
  for (const s of g.segs) if (distToSeg(p, s.a, s.b) <= s.w / 2 + 0.5) return true;
  return false;
}
