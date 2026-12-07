// update 17: the people side of the airport, drawn from synced sim state + the clock (no extra network traffic, so the co-op
// guest sees the same thing): cars on Hwy 9 and the player's roads, parked cars, travelers walking between the car park and
// the terminal, GA passengers thanking their pilot with a handshake, and airline passengers deplaning / boarding at remote stands.
// Phone budget: every person and moving car shares one cached mesh per look; at most WALK people and DRIVE moving cars a frame
// (Low graphics: fewer, no handshake arms, no return walks); all parked cars are one merged mesh rebuilt only when it changes.
import { MB } from '../engine/mesh.js';
import { trs } from '../engine/math.js';
import { toWorld } from '../sim/util.js';
import { AC, BUILD, PLANE_SCALE, LANDSIDE, PAX_SCALE } from '../sim/data.js';
import { roadNet, carPose, landDoor, carSpot } from '../sim/landside.js';
import { mechPose } from '../sim/u25.js';   // update 25
import { trainState } from '../sim/u26.js';   // update 26
import { PAL, paxMesh } from './models.js';
import { CREW_OF, WORKER_LOOK, crewPost, crewPose } from '../sim/crew.js';   // update 28

export const CAR_COLS = ['#C9473B', '#3E6FB8', '#E8E2D2', '#4C8A5A', '#E0B23A', '#59606B'];
const BUDGET = { hi: { walk: 32, drive: 14 }, low: { walk: 10, drive: 5 } };
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function carInto(m, x, z, yaw, col) {
  const c = Math.cos(yaw), s = Math.sin(yaw), at = (lz) => [x + s * lz, z + c * lz];
  const [bx, bz] = at(0), [cx, cz] = at(-0.2);
  m.box(bx, 0.1, bz, 2.0, 0.3, 4.1, '#2A2D33', { ry: yaw });
  m.box(bx, 0.35, bz, 1.9, 0.8, 4.0, col, { ry: yaw });
  m.box(cx, 1.1, cz, 1.6, 0.7, 2.2, '#9CC8E8', { ry: yaw });
}
export function carMesh(ci) { const m = new MB(); carInto(m, 0, 0, 0, CAR_COLS[ci % CAR_COLS.length]); return m; }
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) });
const planePt = (f, lx, lz) => { const c = Math.cos(f.yaw), s = Math.sin(f.yaw); return { x: f.x + c * lx + s * lz, z: f.z - s * lx + c * lz }; };
// walk a polyline at speed v (units/s); t in seconds since start; null before start / after the end
function walkPath(pts, v, t) {
  if (t < 0) return null;
  let d = t * v;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z);
    if (d <= L) return lerp(a, b, L ? d / L : 1);
    d -= L;
  }
  return null;
}
const pathLen = (pts) => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); return L; };

export function landsideItems(W, S, time, ui, items) {
  const low = !!(ui && ui.g && ui.g.settings && ui.g.settings.gfx === 'low');
  const B = low ? BUDGET.low : BUDGET.hi;
  let walk = B.walk, drive = B.drive;
  const stats = { walkers: 0, cars: 0, parked: 0 };
  W._wands = [];   // update 29: wand tips for the glow sprites
  const person = (seed, p, k, walking) => {
    if (walk <= 0 || !p) return false;
    walk--; stats.walkers++;
    const bob = walking ? Math.abs(Math.sin(time * 9 + k * 1.7)) * 0.14 : Math.sin(time * 1.5 + k) * 0.03;
    items.push({ mesh: W.get('pax' + (seed % 8), () => paxMesh(seed % 8)), m: trs(p.x, bob * PAX_SCALE / 0.85, p.z, p.yaw, 0, 0, PAX_SCALE, PAX_SCALE, PAX_SCALE) });
    return true;
  };
  const now = S.simTime;
  let net = null; try { net = roadNet(S); } catch (e) { net = null; }
  const shack = S.objects.find(o => o.type === 'building' && o.kind === 'shack');
  // ---- airline passengers at remote stands (gates are handled by the terminal life in scene.js)
  for (const f of S.flights) {
    if (f.phase !== 'parked' || f.cls === 'ga' || !f.plan) continue;
    const st = S.objects.find(o => o.id === f.plan.stand);
    if (!st || st.parent) continue;
    const el = f.parkT ? (now - f.parkT) / 1000 : (f.stay0 || 0) - (f.stay || 0);
    const stay0 = f.stay0 || 120;
    // nearest terminal (or the shack) on the airside
    let term = null, td = 1e9;
    for (const o of S.objects) if (o.type === 'building' && BUILD[o.kind] && BUILD[o.kind].tier >= 1) { const d = Math.hypot(o.x - f.x, o.z - f.z); if (d < td) { td = d; term = o; } }
    if (!term) continue;
    const rad = AC[f.cls].rad * PLANE_SCALE, door = planePt(f, -0.57 * rad, 0.15 * rad), foot = planePt(f, -0.57 * rad - 2.2, 0.15 * rad);
    const tgt = toWorld(term, ((hashStr(f.id) % 5) - 2) * 1.6, term.d / 2 + 2.2);
    const pts = [door, foot, tgt], v = 2.6, dur = pathLen(pts) / v, seed0 = hashStr(f.call || f.id);
    const nd = Math.min(low ? 2 : 6, Math.max(2, Math.round((f.paxN || 20) / 6)));
    for (let k = 0; k < nd; k++) person(seed0 + k, walkPath(pts, v, el - 2 - k * 1.1), k, true);   // deplaning, a few at a time
    const boardN = f.boardN === undefined ? (f.paxN || 20) : f.boardN;
    const nb = boardN > 0 ? Math.min(low ? 2 : 6, Math.max(1, Math.round(boardN / 6))) : 0;
    const t0 = stay0 * 0.55, back = [tgt, foot, door];
    for (let k = 0; k < nb; k++) {
      const t = el - t0 - k * 1.1;
      if (t < 0 && t > -6) person(seed0 + 11 + k, { x: tgt.x + (k % 3 - 1) * 0.9, z: tgt.z - Math.floor(k / 3) * 0.9 - 0.6, yaw: Math.atan2(door.x - tgt.x, door.z - tgt.z) }, k, false);   // gathering at the door
      else person(seed0 + 11 + k, walkPath(back, v, t), k, true);
    }
    void dur;
  }
  // ---- GA: the pilot climbs out, the passengers walk over and shake hands, then head off
  for (const f of S.flights) {
    if (f.phase !== 'parked' || f.cls !== 'ga' || !f.parkT) continue;
    const el = (now - f.parkT) / 1000;
    if (el > 26 || el < 0) continue;
    const h = hashStr(f.call || f.id), np = f.story === 'solo' ? 0 : 1 + (h % 2);
    const pilotSeed = 3 + (h % 5);
    const exitL = planePt(f, -1.3, 0.4), exitR = planePt(f, 1.3, 0.4), meet = planePt(f, -3.3, 2.6), nose = planePt(f, 0, 4.6);
    // pilot: out at 1.2 s, to the meeting spot, waits, then strolls to the plane's nose for a walk-around
    const pIn = walkPath([exitL, meet], 2.2, el - 1.2);
    let pilot = pIn || (el >= 1.2 ? { ...meet, yaw: 0 } : null);
    if (el > 9 + np * 1.4) pilot = walkPath([meet, nose], 1.6, el - (9 + np * 1.4)) || (el < 22 ? { ...nose, yaw: Math.atan2(f.x - nose.x, f.z - nose.z) } : null);
    if (pilot && !pIn && el < 9 + np * 1.4) pilot.yaw = Math.atan2(exitR.x - meet.x, exitR.z - meet.z) + Math.PI * 0.35;
    person(pilotSeed, pilot, 0, !!pIn);
    const dest = shack ? toWorld(shack, 0, shack.d / 2 + 2.5) : planePt(f, -12, -10);
    for (let k = 0; k < np; k++) {
      const s0 = 1.8 + k * 0.6, spot = planePt(f, -2.3 + k * 0.2, 3.9 + k * 0.8);
      const toPilot = [exitR, planePt(f, 1.8, 3.6), spot];
      const arrive = s0 + pathLen(toPilot) / 2.0;
      const shake0 = Math.max(arrive, 5.4) + k * 1.4, shake1 = shake0 + 1.4;
      let p = walkPath(toPilot, 2.0, el - s0), walking = !!p;
      if (!p && el >= s0 && el < shake1 + 0.3) { p = { ...spot, yaw: Math.atan2(meet.x - spot.x, meet.z - spot.z) }; }
      if (el >= shake1 + 0.3) { p = walkPath([spot, dest], 2.4, el - shake1 - 0.3); walking = true; }
      if (!person(10 + ((h >> (k * 3)) % 8), p, k + 1, walking)) continue;
      // the handshake: a little arm between them, pumping
      if (!low && el >= shake0 && el < shake1) {
        const mx = (spot.x + meet.x) / 2, mz = (spot.z + meet.z) / 2, yaw = Math.atan2(meet.x - spot.x, meet.z - spot.z);
        items.push({ mesh: W.get('shake', () => { const m = new MB(); m.box(0, -0.12, 0, 0.32, 0.24, 1.3, PAL.skin); m.sph(0, -0.02, 0, 0.3, 0.3, 0.3, PAL.skin, { lo: true }); return m; }), m: trs(mx, (1.45 + Math.sin(time * 16) * 0.12) * PAX_SCALE / 0.85, mz, yaw, 0, 0, PAX_SCALE / 0.85, PAX_SCALE / 0.85, PAX_SCALE / 0.85) });
        stats.shake = (stats.shake || 0) + 1;
      }
    }
  }
  // ---- cars: parked (one merged mesh) and moving (capped); travelers walk between their car and the terminal
  if (net && S.ls && S.ls.cars.length) {
    const parked = [], moving = [];
    for (const c of S.ls.cars) {
      if (now >= c.t0 && now <= c.t1) parked.push(c);
      else if (now < c.t0 ? now > c.t0 - LANDSIDE.driveS * 1000 : now < c.t1 + LANDSIDE.driveS * 1000) moving.push(c);
    }
    const key = parked.map(c => c.i).join(',') + '|' + (S.ver && S.ver.layout);
    if (key !== W._parkedKey && (time - (W._parkedAt || -9) > 0.5 || !W.parkedMesh)) {
      W._parkedKey = key; W._parkedAt = time;
      const m = new MB();
      for (const c of parked) { const cs = carSpot(net, c), sp = cs && cs.sp; if (sp && !cs.hidden) carInto(m, sp.x, sp.z, sp.yaw, CAR_COLS[c.c % CAR_COLS.length]); }   // update 25: lots and the diner's forecourt (update 26: garage cars are parked out of sight)
      if (W.parkedMesh) W.R.updateMesh(W.parkedMesh, m); else W.parkedMesh = W.R.mesh(m);
      W._parkedN = parked.length;
    }
    if (W.parkedMesh && W._parkedN) { items.push({ mesh: W.parkedMesh, m: trs(), shadow: !low }); stats.parked = W._parkedN; }
    moving.sort((a, b) => Math.abs(now - a.t0) - Math.abs(now - b.t0));
    for (const c of moving) {
      if (drive <= 0) break;
      const p = carPose(S, net, c, now); if (!p) continue;
      drive--; stats.cars++;
      items.push({ mesh: W.get('lscar' + (c.c % CAR_COLS.length), () => carMesh(c.c)), m: trs(p.x, 0, p.z, p.yaw) });
    }
    // walkers: out of the car to the terminal door after parking; back to the car before it leaves (not on Low)
    for (const c of parked) {
      if (walk <= 0) break;
      const cs = carSpot(net, c); if (!cs || !cs.door) continue;   // update 25: diner customers walk in too
      const sp = cs.sp, door = cs.door, aisle = cs.aisle, pts = [sp, aisle, door], v = 2.4, dur = pathLen(pts) / v;
      const tOut = (now - c.t0) / 1000 - 0.8, tBack = (now - (c.t1 - (dur + 1) * 1000)) / 1000;
      const n = 1 + (c.i % 2);
      for (let k = 0; k < n; k++) {
        if (tOut < dur + 1.5) person(20 + c.i * 3 + k, walkPath(pts, v, tOut - k * 0.7), k, true);
        else if (!low && tBack > 0) person(20 + c.i * 3 + k, walkPath([door, aisle, sp], v, tBack - k * 0.7), k, true);
      }
    }
  }
  // ---- update 26: the wave of travelers off each people-mover train is drawn by life.js since update 29 (doors, platform, stairs)
  // ---- update 25: the Mechanic walking (or taking the shop cart) out to a plane, working beside it, and heading back
  if (S.mx && S.mx.jobs && S.mx.jobs.length) for (const j of S.mx.jobs) {
    const p = mechPose(j, now); if (!p) continue;
    if (p.cart && !p.working) {
      if (drive <= 0) continue; drive--; stats.cars++;
      items.push({ mesh: W.get('mxcart', () => mxCartMesh()), m: trs(p.x, 0, p.z, p.yaw) });
      continue;
    }
    if (walk <= 0) continue; walk--; stats.walkers++;
    const bob = p.walking ? Math.abs(Math.sin(time * 9)) * 0.14 : p.working ? Math.abs(Math.sin(time * 5)) * 0.08 : 0;
    items.push({ mesh: W.get('mech29', () => mechMesh()), m: trs(p.x, bob * PAX_SCALE / 0.85, p.z, p.yaw, p.working ? 0.25 : 0, 0, PAX_SCALE, PAX_SCALE, PAX_SCALE) });
    {   // update 29: the rolling toolbox: pulled along beside the mechanic, parked by the plane with a drawer out while working
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw), fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      if (p.working) items.push({ mesh: W.get('mxbox1', () => toolboxMesh(true)), m: trs(p.x - rx * 1.1 - fx * 0.5, 0, p.z - rz * 1.1 - fz * 0.5, p.yaw + 0.5) });
      else if (!p.cart) items.push({ mesh: W.get('mxbox0', () => toolboxMesh(false)), m: trs(p.x + rx * 0.75 - fx * 0.35, Math.abs(Math.sin(time * 9)) * 0.03, p.z + rz * 0.75 - fz * 0.35, p.yaw) });
    }
    if (p.working && p.cart) { const c = Math.cos(p.yaw), sn = Math.sin(p.yaw); items.push({ mesh: W.get('mxcart', () => mxCartMesh()), m: trs(p.x - sn * 7 - c * 2.5, 0, p.z - c * 7 + sn * 2.5, p.yaw) }); }   // the cart waits a little way back
    stats.mech = (stats.mech || 0) + 1;
  }
  // ---- update 28: hired crew, each role in its own vest and hat: walking out to the vehicle, working beside it, walking back,
  // or waiting at the post; plus a marshaller with wands waving each plane onto its stand (once ground crew is hired)
  {
    let wk = low ? 6 : 16;
    const posts = W._posts && W._postKey === S.ver.layout ? W._posts : (W._posts = new Map(), W._postKey = S.ver.layout, W._posts);
    const postOf = (v) => { let p = posts.get(v.id); if (!p) { p = crewPost(S, v); posts.set(v.id, p); } return p; };
    const draw = (role, p, walking, working, k) => {
      if (wk <= 0 || !p) return; wk--; stats.workers = (stats.workers || 0) + 1;
      const bob = walking ? Math.abs(Math.sin(time * 9 + k)) * 0.14 : working ? Math.abs(Math.sin(time * 5 + k)) * 0.08 : Math.sin(time * 1.3 + k) * 0.02;
      items.push({ mesh: W.get('wk:' + role, () => workerMesh(role)), m: trs(p.x, bob * PAX_SCALE / 0.85, p.z, p.yaw || 0, working ? 0.22 : 0, 0, PAX_SCALE, PAX_SCALE, PAX_SCALE) });
    };
    const busy = {};
    S.vehicles.forEach((v, i) => {
      const role = CREW_OF[v.type]; if (!role || !v.crew) return;
      busy[role] = (busy[role] || 0) + 1;
      const p = crewPose(v, now); if (p) draw(role, p, !!p.walking, !!p.working, i);
    });
    for (const vt in CREW_OF) {   // idle workers at their post (at most 2 per role on the field)
      const role = CREW_OF[vt], n = (S.crews && S.crews[role]) || 0, idle = Math.min(2, n - (busy[role] || 0));
      if (idle <= 0) continue;
      const v = S.vehicles.find(v => v.type === vt); if (!v) continue;
      const P = postOf(v);
      for (let k = 0; k < idle; k++) draw(role, { x: P.x + k * 1.3, z: P.z + k * 0.6, yaw: Math.atan2(v.x - P.x, v.z - P.z) + k * 0.6 }, false, false, k + 3);
    }
    const gc = S.crews && (S.crews.ground || 0) > 0;
    for (const f of S.flights) {   // update 29: airliners, freighters and bizjets always get the airline's / FBO's marshaller; GA with your ground crew
      if (f.phase !== 'taxiIn' || !f.plan || wk <= 0 || (!gc && f.cls === 'ga' && !f.biz)) continue;
      const st = S.objects.find(o => o.id === f.plan.stand); if (!st || !st.b) continue;
      if (Math.hypot(f.x - st.b.x, f.z - st.b.z) > 55) continue;
      const nx = Number.isFinite(st.pyaw) ? Math.sin(st.pyaw) : st.b.x - st.a.x, nz = Number.isFinite(st.pyaw) ? Math.cos(st.pyaw) : st.b.z - st.a.z, L = Math.hypot(nx, nz) || 1;
      // a ramp spot is entered tail-first-to-the-row, so the marshaller stands at the far end of the spot, facing the lane
      const back = Number.isFinite(st.pyaw) ? -1 : 1, d = AC[f.cls].rad + 3, p = { x: st.b.x + nx / L * d * back, z: st.b.z + nz / L * d * back };
      draw('marshal', { ...p, yaw: Math.atan2(f.x - p.x, f.z - p.z) }, false, false, 1);
      const wy = Math.atan2(f.x - p.x, f.z - p.z), wr = Math.sin(time * 6) * 0.35;
      if (!low) items.push({ mesh: W.get('wands29', () => wandsMesh()), m: trs(p.x, 0, p.z, wy, 0, wr, PAX_SCALE, PAX_SCALE, PAX_SCALE) });
      for (const sx of [-0.75, 0.75]) {   // the lit tips, for the glow sprites (update 29)
        const lx = (sx * Math.cos(wr) - 3.3 * Math.sin(wr)) * PAX_SCALE, ly = (sx * Math.sin(wr) + 3.3 * Math.cos(wr)) * PAX_SCALE;
        W._wands.push(p.x + Math.cos(wy) * lx + Math.sin(wy) * 0.15 * PAX_SCALE, ly, p.z - Math.sin(wy) * lx + Math.cos(wy) * 0.15 * PAX_SCALE);
      }
    }
  }
  W.peopleStats = stats;
}
// update 28: a ground-crew worker: dark trousers, work shirt, a hi-vis vest in the role's colour with reflective bands, a cap
export function workerMesh(role) {   // (exported in update 29 for the ramp and freight crews in life.js)
  return workerMesh0(role);
}
function workerMesh0(role) {
  const L = WORKER_LOOK[role] || WORKER_LOOK.ops, m = new MB();
  m.box(0, 0, 0, 0.5, 1.1, 0.5, '#2C333D');
  m.box(0, 1.1, 0, 0.8, 1.0, 0.5, '#5B6B7C');
  m.box(0, 1.12, 0, 0.88, 0.92, 0.58, L.vest);
  for (const y of [1.35, 1.72]) m.box(0, y, 0, 0.9, 0.09, 0.6, '#E8ECEF', { emi: 0.4 });
  for (const x of [-0.55, 0.55]) m.box(x, 1.25, 0, 0.22, 0.85, 0.26, L.vest);
  m.sph(0, 2.45, 0, 0.8, 0.85, 0.8, PAL.skin, { lo: true });
  m.sph(0, 2.75, -0.05, 0.86, 0.45, 0.84, L.hat, { lo: true });
  m.box(0, 2.62, 0.35, 0.7, 0.08, 0.45, L.hat);
  return m;
}
// the marshaller's two lit wands, held up and waving
function wandsMesh() {
  const m = new MB();
  for (const x of [-0.75, 0.75]) m.box(x, 2.3, 0.15, 0.17, 1.15, 0.17, '#FF7A1A', { emi: 2.2 });   // update 29: brighter, they glow at night
  return m;
}
// update 25: the mechanic: navy coveralls, red cap, a toolbox
function mechMesh() {
  const m = new MB();
  m.box(0, 0, 0, 0.5, 1.1, 0.5, '#24344F');
  m.box(0, 1.1, 0, 0.85, 1.0, 0.55, '#2E4A78');
  m.box(0, 1.65, 0.28, 0.5, 0.25, 0.04, '#F2C230');
  m.sph(0, 2.45, 0, 0.8, 0.85, 0.8, PAL.skin, { lo: true });
  m.sph(0, 2.75, -0.05, 0.86, 0.45, 0.84, '#C8323C', { lo: true });
  m.box(0, 2.62, 0.35, 0.7, 0.08, 0.45, '#C8323C');
  return m;   // (update 29: the toolbox now rolls along beside him: toolboxMesh)
}
// update 29: the mechanic's red rolling tool chest on casters (a drawer pulled out while he works)
function toolboxMesh(open) {
  const m = new MB();
  m.box(0, 0.18, 0, 0.7, 0.85, 0.45, '#C8323C');
  for (let i = 0; i < 4; i++) m.box(0, 0.32 + i * 0.18, 0.226, 0.6, 0.03, 0.02, '#8E1F26');
  m.box(0, 1.03, 0, 0.74, 0.06, 0.49, '#2B2F36');
  m.box(0, 0.75, -0.3, 0.6, 0.05, 0.05, '#C9CDD2'); for (const x of [-0.28, 0.28]) m.box(x, 0.75, -0.27, 0.04, 0.05, 0.08, '#C9CDD2');
  for (const x of [-0.27, 0.27]) for (const z of [-0.16, 0.16]) m.cyl(x, 0.08, z, 0.16, 0.08, PAL.tire, { axis: 'x', seg: 6 });
  if (open) { m.box(0, 0.83, 0.42, 0.6, 0.12, 0.42, '#A8272E'); m.box(0, 0.95, 0.42, 0.5, 0.04, 0.36, '#9AA3AD'); }
  return m;
}
// update 25: the maintenance shop's little utility cart (white, orange beacon, tool bed)
function mxCartMesh() {
  const m = new MB();
  m.box(0, 0.35, 0, 1.7, 0.6, 3.2, '#E07A1F');
  m.box(0, 0.95, 0.5, 1.6, 0.08, 1.3, '#3A3D42');
  for (const x of [-0.72, 0.72]) for (const z of [-0.1, 1.1]) m.box(x, 0.95, z, 0.08, 1.1, 0.08, '#8A8F96');
  m.box(0, 2.05, 0.5, 1.8, 0.12, 1.6, '#F1EFE9');
  m.box(0, 2.15, 0.5, 0.4, 0.2, 0.3, PAL.orange, { emi: 1 });
  m.box(0, 0.95, -0.9, 1.6, 0.5, 1.2, '#C8323C');
  for (const x of [-0.8, 0.8]) for (const z of [-1.05, 1.05]) m.cyl(x, 0.3, z, 0.6, 0.3, PAL.tire, { axis: 'x', seg: 8 });
  return m;
}
