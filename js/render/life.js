// update 29: the living world. Night and storm lights that cut through the murk (building windows and lamps get soft glow
// sprites), the Control Tower's rotating green / white beacon, the winter look (taxiway snow the plow visibly clears, the glycol
// spray on the De-icing Pad, snow thrown off the plow blade), the subway train's doors and the wave of riders down the station
// stairs, life on the Airport Diner's patio, ramp crews (a tug on every pushback, airline baggage carts meeting arrivals, freight
// crews with pallet jacks and a K-loader) and their glowing marshalling wands.
// Everything is derived from synced sim state + the shared sim clock (no extra network traffic, so the co-op guest sees the same
// thing). Phone budget: one cached mesh per kind, hard per-frame caps on people and vehicles (Low graphics: fewer), particles are
// a handful of point draws, and the taxiway snow is one merged mesh rebuilt at most a few times a second when it changes.
import { MB, UNIT, hex } from '../engine/mesh.js';
import { trs, mul } from '../engine/math.js';
import { toWorld } from '../sim/util.js';
import { AC, BUILD, PLANE_SCALE, PAX_SCALE, AIRLINES, U25 } from '../sim/data.js';
import * as WX from '../sim/weather.js';
import { roadNet, landDoor, carSpot } from '../sim/landside.js';
import { trainState, trainTiming, TRAIN, cargoHours } from '../sim/u26.js';
import { padSpot } from '../sim/u29.js';
import { worn } from '../sim/intro.js';
import { PAL, paxMesh, vehicleMesh } from './models.js';
import { workerMesh } from './people.js';

const BUDGET = { hi: { walk: 30, veh: 8 }, low: { walk: 9, veh: 3 } };
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const fr = (x) => x - Math.floor(x);
const h01 = (i) => fr(Math.sin(i * 127.1 + 311.7) * 43758.5453);
const lowGfx = (ui) => !!(ui && ui.g && ui.g.settings && ui.g.settings.gfx === 'low');
let _hr = { t: -1e12, h: 12 };
const hourNow = (S) => { if (Math.abs(S.simTime - _hr.t) > 1500) _hr = { t: S.simTime, h: WX.localHour(S) }; return _hr.h; };   // Intl is slow on phones
const planePt = (f, lx, lz) => { const c = Math.cos(f.yaw), s = Math.sin(f.yaw); return { x: f.x + c * lx + s * lz, z: f.z - s * lx + c * lz }; };
const angLerp = (a, b, t) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) });
// bad-weather murk (0..1) used for lights and glows
export const MURK = { fog: 0.9, lowcloud: 0.7, rain: 0.55, storm: 0.85, snow: 0.7, cloudy: 0.2 };
export function lightLevel(S) {
  const w = WX.current(S), night = WX.nightFactor(S), dusk = WX.twilight(S);
  return { night, dusk, murk: MURK[w.kind] || 0, kind: w.kind };
}

// ---------------------------------------------------------------- building lights (captured while the building mesh is built)
// Every emissive lamp (emi >= 1) and lit window (glass / warm panes, 0.3 <= emi < 1) is recorded in the building's local space,
// so the scene can hang a soft glow sprite on it at night and in the murk (sprites are not fogged).
const LIGHTS = new Map();
export function buildingMeshLit(key, build) {
  const proto = MB.prototype, add0 = proto.add, lights = [], wins = [];
  proto.add = function (unit, m, col, emi = 0) {
    try {
      if (emi >= 0.3) {
        const M = this.base ? mul(this.base, m) : m, c = hex(col);
        const P = (x, y, z) => [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]];
        const sph = unit === UNIT.sph || unit === UNIT.sphLo || unit === UNIT.sphTiny;
        if (emi >= 1.0) { const p = P(0, sph ? 0.5 : 1, 0); lights.push(p[0], p[1] + 0.15, p[2], c[0], c[1], c[2]); }
        else if (c[2] > c[0] + 0.06 || (c[0] > 0.9 && c[1] > 0.8)) {
          if (unit === UNIT.box) {   // a pane: push the glow just off its face, away from the building's middle
            const ax = [[M[0], M[1], M[2]], [M[4], M[5], M[6]], [M[8], M[9], M[10]]].map(v => Math.hypot(...v));
            const k = ax[0] < ax[2] ? 0 : 2, n = k === 0 ? [M[0], M[2]] : [M[8], M[10]], nl = Math.hypot(n[0], n[1]) || 1;
            const ctr = P(0, 0.5, 0), sg = (ctr[0] * n[0] + ctr[2] * n[1]) >= 0 ? 1 : -1;
            if (ax[k] < 1.0) wins.push(ctr[0] + n[0] / nl * sg * 0.3, ctr[1], ctr[2] + n[1] / nl * sg * 0.3);
          } else if (!sph) {   // a glass drum (the tower cab): a ring of glows round it
            for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2, p = P(Math.cos(a) * 0.56, 0.5, Math.sin(a) * 0.56); wins.push(p[0], p[1], p[2]); }
          }
        }
      }
    } catch (e) { /* lights are decoration only */ }
    return add0.call(this, unit, m, col, emi);
  };
  let mesh;
  try { mesh = build(); } finally { proto.add = add0; }
  const thin = (arr, stride, max) => { const n = arr.length / stride; if (n <= max) return arr; const out = [], step = n / max; for (let i = 0; i < max; i++) { const j = Math.floor(i * step) * stride; for (let k = 0; k < stride; k++) out.push(arr[j + k]); } return out; };
  LIGHTS.set(key, { lights: thin(lights, 6, 48), wins: thin(wins, 3, 150) });
  return mesh;
}
// world-space glow arrays for every building on the field (rebuilt only when the layout changes)
function buildingGlows(W, S) {
  const keys = [], mk = new Map();
  for (const b of S.objects) if (b.type === 'building') { const k = 'b:' + b.kind + (worn(S, b) ? ':worn' : ''); mk.set(b.id, k); keys.push(b.id + '=' + k); }
  const key = S.code + ':' + (S.ver && S.ver.layout) + ':' + keys.join(',');
  if (W._bgKey === key && W._bg) return W._bg;
  const byCol = new Map(), wins = [];
  for (const b of S.objects) {
    if (b.type !== 'building') continue;
    const L = LIGHTS.get(mk.get(b.id)); if (!L) continue;
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
    for (let i = 0; i < L.lights.length; i += 6) {
      const lx = L.lights[i], ly = L.lights[i + 1], lz = L.lights[i + 2];
      const ck = L.lights.slice(i + 3, i + 6).map(v => Math.round(v * 8) / 8).join(',');
      if (!byCol.has(ck)) byCol.set(ck, []);
      byCol.get(ck).push(b.x + lx * c + lz * s, ly, b.z - lx * s + lz * c);
    }
    for (let i = 0; i < L.wins.length; i += 3) { const lx = L.wins[i], lz = L.wins[i + 2]; wins.push(b.x + lx * c + lz * s, L.wins[i + 1], b.z - lx * s + lz * c); }
  }
  W._bgKey = key;
  W._bg = { lights: [...byCol.entries()].map(([k, a]) => ({ col: k.split(',').map(Number), data: new Float32Array(a) })), wins: new Float32Array(wins) };
  return W._bg;
}

// ---------------------------------------------------------------- meshes
export function beaconMesh() {   // the rotating airport beacon: a pedestal and a drum with a green lens and a clear lens back to back
  const m = new MB();
  m.cyl(0, 0, 0, 0.9, 0.35, '#4A4E55', { seg: 10 });
  m.cyl(0, 0.35, 0, 0.35, 0.5, '#6B7078', { seg: 8 });
  m.cyl(0, 0.85, 0, 1.15, 0.75, '#2F3338', { seg: 12 });
  m.cyl(0, 1.6, 0, 0.9, 0.18, '#2F3338', { seg: 12, top: 0.4 });
  m.cyl(0.62, 1.22, 0, 0.62, 0.14, '#3CFF7A', { axis: 'x', seg: 12, emi: 2.6 });
  m.cyl(-0.62, 1.22, 0, 0.62, 0.14, '#FFFFFF', { axis: 'x', seg: 12, emi: 2.6 });
  return m;
}
function seatedMesh(seed) {   // a diner on a stool: hips at the origin, facing +z
  const cols = ['#E26D5A', '#4C8BD6', '#F0B84A', '#6BB36B', '#9E6BD0', '#E58FB5', '#3BA7A0', '#D9D9D9'];
  const m = new MB(), c = cols[seed % cols.length], l = ['#3A3F55', '#5A4A3A', '#2E3E5C'][seed % 3];
  m.box(0, 0, 0.3, 0.6, 0.38, 0.95, l);
  m.box(0, -1.0, 0.72, 0.55, 1.0, 0.32, l);
  m.box(0, 0.2, -0.05, 0.85, 1.05, 0.55, c);
  for (const x of [-0.5, 0.5]) m.box(x, 0.55, 0.25, 0.26, 0.26, 0.75, c);
  m.sph(0, 1.62, -0.05, 0.8, 0.85, 0.8, PAL.skin, { lo: true });
  m.sph(0, 1.87, -0.13, 0.84, 0.55, 0.82, ['#3A2A1E', '#8A5A2A', '#1E1E1E', '#C89A5A'][seed % 4], { lo: true });
  return m;
}
function palletJackMesh(loaded) {   // forks + handle (+ a freight container riding on it); local +z = the way the worker pushes it
  const m = new MB();
  for (const x of [-0.32, 0.32]) m.box(x, 0.05, 0.6, 0.22, 0.14, 1.7, '#E0B23A');
  m.box(0, 0.05, -0.35, 0.95, 0.55, 0.3, '#E0B23A');
  m.box(0, 0.6, -0.42, 0.12, 1.1, 0.12, '#3A3D42', { rx: -0.25 });
  m.box(0, 1.62, -0.7, 0.6, 0.1, 0.1, '#3A3D42');
  if (loaded) { m.box(0, 0.2, 0.65, 1.5, 1.4, 1.6, '#C8CDD2'); m.box(0, 0.2, 1.46, 1.5, 1.3, 0.04, '#8E98A2'); m.box(0, 1.6, 0.65, 1.52, 0.08, 1.62, '#E8731C'); }
  return m;
}
function kLoaderMesh(h) {   // a scissor-lift freight loader, platform at height h
  const m = new MB();
  m.box(0, 0.35, 0, 2.6, 0.55, 6.0, '#4A5058');
  for (const x of [-1.15, 1.15]) for (const z of [-2.2, 2.2]) m.cyl(x, 0.35, z, 0.7, 0.35, PAL.tire, { axis: 'x', seg: 8 });
  m.box(0, 0.9, -2.4, 2.2, 1.4, 1.2, '#F0C53A'); m.box(0, 1.6, -1.8, 1.9, 0.6, 0.05, PAL.glassDark);
  const top = 0.9 + h;
  for (const s of [-1, 1]) m.box(0, 0.9 + h / 2 - 0.1, 0.6, 2.0, 0.18, Math.hypot(3.6, h) , '#8A8F96', { rx: s * Math.atan2(h, 3.6) });
  m.box(0, top, 0.6, 2.6, 0.25, 4.4, '#D9DDE2');
  for (const x of [-1.25, 1.25]) m.box(x, top + 0.25, 0.6, 0.08, 0.7, 4.4, PAL.yellow);
  m.box(0, top + 0.25, 0.6, 1.5, 1.2, 1.5, '#C8CDD2');
  m.box(0, 2.4, -2.4, 0.4, 0.25, 0.4, PAL.orange, { emi: 1.2 });
  return m;
}
function airlineCartMesh(accent) {   // the airline's own baggage tractor (in its colours) and two loaded dollies
  const m = new MB();
  m.box(0, 0.4, 2.2, 1.8, 0.9, 1.8, accent);
  m.box(0, 1.3, 1.95, 1.6, 0.9, 0.9, '#E6EEF5');
  m.box(0, 2.25, 1.95, 1.7, 0.1, 1.2, accent);
  m.box(0, 2.35, 2.1, 0.35, 0.18, 0.3, PAL.orange, { emi: 1.1 });
  for (const z of [-0.3, -3.2]) {
    m.box(0, 0.5, z, 1.8, 0.25, 2.4, '#7E8790');
    m.box(-0.3, 0.75, z - 0.4, 0.9, 0.7, 0.8, '#3E6FB8'); m.box(0.4, 0.75, z + 0.4, 0.8, 0.6, 0.9, '#C9473B'); m.box(0, 1.45, z, 0.8, 0.5, 0.7, '#59606B');
    for (const x of [-0.85, 0.85]) for (const dz of [-0.8, 0.8]) m.cyl(x, 0.3, z + dz, 0.6, 0.3, PAL.tire, { axis: 'x', seg: 8 });
  }
  for (const x of [-0.85, 0.85]) for (const z of [1.6, 2.8]) m.cyl(x, 0.38, z, 0.75, 0.3, PAL.tire, { axis: 'x', seg: 8 });
  return m;
}
function towbarMesh() { const m = new MB(); m.box(0, 0.42, 0.5, 0.22, 0.2, 1.0, '#2F3338'); return m; }   // scaled along z to length
function trainDoorsMesh(q) {   // both sides of one people-mover car: two doorways, leaves slid apart by q (0 shut .. 1 open)
  const m = new MB();
  for (const sx of [-1, 1]) for (const dz of [-1.7, 1.7]) {
    const x = sx * 1.385;
    if (q > 0.02) m.box(x, 0.75, dz, 0.05, 1.85, 1.15 * q + 0.05, '#FFE9B8', { emi: 0.9 });   // lit doorway
    for (const s of [-1, 1]) m.box(x + sx * 0.012, 0.75, dz + s * (0.3 + 0.55 * q), 0.06, 1.85, 0.58, '#DDE3E9');
    m.box(x + sx * 0.03, 2.62, dz, 0.04, 0.14, 1.4, '#2F6FD0');
  }
  return m;
}

// ---------------------------------------------------------------- per-frame items
export function lifeItems(W, S, time, ui, items) {
  const low = lowGfx(ui), B = low ? BUDGET.low : BUDGET.hi;
  let walk = B.walk, veh = B.veh;
  const now = S.simTime, stats = { people: 0, veh: 0 };
  const person = (mesh, p, k, walking, y = 0, pitch = 0) => {
    if (walk <= 0 || !p) return false;
    walk--; stats.people++;
    const bob = walking ? Math.abs(Math.sin(time * 9 + k * 1.7)) * 0.14 : Math.sin(time * 1.5 + k) * 0.03;
    items.push({ mesh, m: trs(p.x, y + bob * PAX_SCALE / 0.85, p.z, p.yaw || 0, pitch, 0, PAX_SCALE, PAX_SCALE, PAX_SCALE) });
    return true;
  };
  const pax = (seed) => W.get('pax' + (seed % 8), () => paxMesh(seed % 8));
  const crew = (role) => W.get('wk:' + role, () => workerMesh(role));
  const vehicle = (mesh, x, z, yaw, y = 0) => { if (veh <= 0) return false; veh--; stats.veh++; items.push({ mesh, m: trs(x, y, z, yaw) }); return true; };

  // ---- pushback: a tug on the nose of every plane being pushed (the airline's / FBO's own when yours isn't on it), with a towbar;
  // a wing walker beside the bigger jets
  for (const f of S.flights) {
    if (f.phase !== 'pushback') continue;
    const rad = AC[f.cls].rad, nose = toWorld({ x: f.x, z: f.z, yaw: f.yaw }, 0, rad + 2.2);
    if (!f.tugBy) vehicle(W.get('v:tug', () => vehicleMesh('tug')), nose.x, nose.z, f.yaw + Math.PI);
    const bar0 = toWorld({ x: f.x, z: f.z, yaw: f.yaw }, 0, rad * 0.62), L = Math.hypot(nose.x - bar0.x, nose.z - bar0.z) - 1.9;
    if (L > 0.3) items.push({ mesh: W.get('towbar', towbarMesh), m: trs(bar0.x, 0, bar0.z, f.yaw, 0, 0, 1, 1, L), shadow: false });
    if (!low && AC[f.cls].size >= 3) { const wt = planePt(f, -rad * 0.92, -0.5); person(crew('tug'), { x: wt.x, z: wt.z, yaw: f.yaw + Math.PI }, 3, true); }
  }
  // ---- airline baggage carts drive up to meet arriving airliners (unloading the inbound bags), and come back for the last bags
  // just before departure once the flight's bags are loaded. Never where your own cart is already working the plane.
  for (const f of S.flights) {
    if (f.phase !== 'parked' || f.cls === 'ga' || f.cargo || !f.parkT || veh <= 0) continue;
    const el = (now - f.parkT) / 1000, stay0 = f.stay0 || 120, rad = AC[f.cls].rad;
    let u = -1;   // 0..1 approach, 1 parked, 1..2 leaving
    const unloadEnd = Math.min(44, stay0 * 0.42);
    if (el > 3 && el < unloadEnd + 7) u = el < 10 ? (el - 3) / 7 : el < unloadEnd ? 1 : 1 + (el - unloadEnd) / 7;
    else if (f.bags && f.stay > 0 && f.stay < 30) u = f.stay > 23 ? (30 - f.stay) / 7 : f.stay > 6 ? 1 : 1 + (6 - f.stay) / 6;
    if (u < 0 || u > 2) continue;
    const hold = toWorld({ x: f.x, z: f.z, yaw: f.yaw }, -rad * 0.8 - 1.6, -rad * 0.3);
    if (S.vehicles.some(v => (v.task && v.task.fid === f.id) || (v.type === 'bag' && Math.hypot(v.x - hold.x, v.z - hold.z) < 9))) continue;
    const away = toWorld({ x: f.x, z: f.z, yaw: f.yaw }, -rad * 0.8 - 24, -rad * 0.3 - 14);
    const ease = (k) => k * k * (3 - 2 * k);
    const p = u <= 1 ? lerp(away, hold, ease(Math.min(1, u))) : lerp(hold, away, ease(u - 1));
    const yaw = u <= 1 ? angLerp(p.yaw, f.yaw, ease(Math.max(0, Math.min(1, (u - 0.75) / 0.25)))) : angLerp(f.yaw, p.yaw, ease(Math.min(1, (u - 1) / 0.25)));
    const acc = f.airline && AIRLINES[f.airline] ? AIRLINES[f.airline].color : '#3D8CD9';
    vehicle(W.get('acart:' + acc, () => airlineCartMesh(acc)), p.x, p.z, yaw);
    if (u >= 0.98 && u <= 1 && !low) { const hp = toWorld({ x: hold.x, z: hold.z, yaw: f.yaw }, 1.6, Math.sin(time * 0.8 + f.x) * 1.4); person(crew('ground'), { x: hp.x, z: hp.z, yaw: f.yaw + Math.PI / 2 }, 5, false, 0, Math.abs(Math.sin(time * 3)) * 0.3); }
  }
  // ---- freight: a K-loader at each parked freighter's cargo door and two handlers shuttling containers with pallet jacks while
  // it unloads; at every Cargo Hangar at night the dock crew moves containers between the open door and the ramp
  const jack = (loaded) => W.get('pjack' + (loaded ? 1 : 0), () => palletJackMesh(loaded));
  const shuttle = (A, Bp, k, phase) => {   // walk loaded A -> B, drop, walk back empty, pick up
    const T = 16, u = fr((time + phase) / T) * T;
    let p, loaded, walking = true;
    if (u < 6) { p = lerp(A, Bp, u / 6); loaded = true; }
    else if (u < 8) { p = { ...Bp, yaw: Math.atan2(Bp.x - A.x, Bp.z - A.z) }; loaded = false; walking = false; }
    else if (u < 14) { p = lerp(Bp, A, (u - 8) / 6); loaded = false; }
    else { p = { ...A, yaw: Math.atan2(A.x - Bp.x, A.z - Bp.z) }; loaded = true; walking = false; }
    const fwd = { x: Math.sin(p.yaw), z: Math.cos(p.yaw) }, jp = { x: p.x + fwd.x * 1.1, z: p.z + fwd.z * 1.1 };
    if (!person(crew('ground'), p, k, walking)) return;
    items.push({ mesh: jack(loaded), m: trs(jp.x, 0, jp.z, p.yaw) });
  };
  for (const f of S.flights) {
    if (!f.cargo || f.phase !== 'parked' || !f.parkT) continue;
    const el = (now - f.parkT) / 1000; if (el < 4) continue;
    const rad = AC[f.cls].rad * PLANE_SCALE, door = planePt(f, -0.57 * rad, 0.15 * rad), out = planePt(f, -0.57 * rad - 3.2, 0.15 * rad);
    const kl = f.cls === 'jet' ? 3.0 : 1.2;
    vehicle(W.get('kloader' + kl, () => kLoaderMesh(kl)), out.x, out.z, f.yaw + Math.PI / 2);
    if (el < 60 || !f.bags) {
      const st = planePt(f, -0.57 * rad - 13, 0.15 * rad - 3), st2 = planePt(f, -0.57 * rad - 12, 0.15 * rad + 4), foot = planePt(f, -0.57 * rad - 6.5, 0.15 * rad);
      shuttle(foot, st, 7, hashStr(f.id) % 5);
      if (!low) shuttle(foot, st2, 8, (hashStr(f.id) % 5) + 8);
    }
  }
  const night = cargoHours(S) || S.flights.some(f => f.cargo);
  if (night) for (const o of S.objects) {
    if (o.type !== 'building' || o.kind !== 'cargo') continue;
    const inDoor = toWorld(o, -3.5, 3.2), r1 = toWorld(o, -8.5, 8.6), r2 = toWorld(o, 1.5, 8.6);
    shuttle(inDoor, r1, 9, hashStr(o.id) % 7);
    if (!low) shuttle(inDoor, r2, 10, (hashStr(o.id) % 7) + 8);
  }
  // ---- Airport Diner: guests at the patio tables under the umbrellas and a couple of regulars' cars out front, while it is open and
  // a road links it to Hwy 9 (the grill steam is in the particles)
  {
    let net = null; try { net = roadNet(S); } catch (e) { net = null; }
    const hr = hourNow(S), open = hr >= U25.diner.day[0] && hr < U25.diner.day[1];
    if (net && open) for (const t of net.svc || []) {
      if (t.o.kind !== 'diner' || !t.conn) continue;
      const o = t.o, hb = hashStr(o.id), slot = Math.floor(now / 240000);
      const tables = [-5.6, -1.6, 2.4, 6.2];
      let n = 0;
      for (let ti = 0; ti < tables.length; ti++) for (const s of [-1, 1]) {
        const busy = h01(hb + ti * 7 + (s > 0 ? 3 : 0) + slot * 13) < 0.62; if (!busy) continue;
        if (low && n >= 3) continue;
        const sx = tables[ti] + s * 0.9, p = toWorld(o, sx, 6.0), seed = hb + ti * 3 + (s > 0 ? 1 : 0) + slot;
        if (walk <= 0) break; walk--; stats.people++; n++;
        const nod = Math.sin(time * 0.9 + seed) * 0.06;
        items.push({ mesh: W.get('sit' + (seed % 8), () => seatedMesh(seed % 8)), m: trs(p.x, 1.35, p.z, o.yaw + (s > 0 ? -Math.PI / 2 : Math.PI / 2), nod, 0, PAX_SCALE, PAX_SCALE, PAX_SCALE) });
      }
      // regulars' cars on the two end spaces, unless a visiting car already parked there
      const taken = [];
      for (const c of (S.ls && S.ls.cars) || []) if (c.d === o.id && now >= c.t0 && now <= c.t1) { const cs = carSpot(net, c); if (cs && cs.sp) taken.push(cs.sp); }
      for (const [i, lx] of [[0, -7.5], [5, 7.5]]) {
        if (h01(hb + i * 11 + slot * 5) < 0.25) continue;
        const sp = toWorld(o, lx, -o.d / 2 + 3.9);
        if (taken.some(q => Math.hypot(q.x - sp.x, q.z - sp.z) < 2)) continue;
        const col = ['#C9473B', '#3E6FB8', '#E8E2D2', '#4C8A5A', '#E0B23A', '#59606B'][(hb + i) % 6];
        items.push({ mesh: W.get('lscar' + ((hb + i) % 6), () => regularCar(col)), m: trs(sp.x, 0, sp.z, o.yaw) });
      }
    }
  }
  // ---- Airport Subway: the doors slide open while the train dwells, and a wave of riders steps off, walks the platform, comes down the
  // station stairs and heads for the terminal
  for (const o of S.objects) {
    if (o.type !== 'building' || o.kind !== 'subway') continue;
    let st = null; try { st = trainState(S, o); } catch (e) { st = null; }
    if (!st || st.head === null) continue;
    const T = st.T, M = trainTiming(T), sd = T.sd;
    if (st.state === 'dwell') {
      const dt0 = st.since, q = Math.max(0, Math.min(1, Math.min((dt0 - 0.8) / 1.2, (M.dwell - dt0 - 0.6) / 1.4)));
      const qq = Math.round(q * 5) / 5, nCars = low ? 2 : TRAIN.cars;
      if (qq > 0) for (let k = 0; k < nCars; k++) {
        const lx = -sd * (o.w / 2 - 2.5) + sd * (TRAIN.carLen / 2 + k * (TRAIN.carLen + TRAIN.gap)), p = toWorld(o, lx, -0.6);
        items.push({ mesh: W.get('tdoor' + qq, () => trainDoorsMesh(qq)), m: trs(p.x, 6.2, p.z, o.yaw + (sd > 0 ? -Math.PI / 2 : Math.PI / 2)), shadow: false });
      }
    }
    if (st.since < 1.5 || st.since > 70) continue;
    let term = null, td = 1e9;
    for (const b of S.objects) if (b.type === 'building' && BUILD[b.kind] && BUILD[b.kind].tier >= 1) { const d = Math.hypot(b.x - o.x, b.z - o.z); if (d < td) { td = d; term = b; } }
    if (!term || td > 320) continue;
    const door = landDoor(term), hb = hashStr(o.id), n = low ? 2 : 7;
    for (let k = 0; k < n; k++) {
      const car = k % TRAIN.cars, side = k % 2 ? 1 : -1, zp = side > 0 ? 2.1 : -3.3;
      const lx = -sd * (o.w / 2 - 2.5) + sd * (TRAIN.carLen / 2 + car * (TRAIN.carLen + TRAIN.gap)) + (k % 3 - 1) * 1.7;
      const sx = lx >= 0 ? 1 : -1;
      const pts = [
        { ...toWorld(o, lx, zp * 0.55 - 0.25), y: 6.4 }, { ...toWorld(o, lx, zp), y: 6.4 },
        { ...toWorld(o, sx * 12.2, zp), y: 6.4 }, { ...toWorld(o, sx * 13, -2.6), y: 5.8 },
        { ...toWorld(o, sx * 13, 5.8), y: 0.3 }, { ...toWorld(o, sx * 8, o.d / 2 + 4), y: 0 }, { ...door, y: 0 },
      ];
      const p = walk3(pts, 2.7, st.since - 1.5 - k * 1.1);
      if (p) person(pax(40 + hb + k * 7), p, k, true, p.y);
    }
  }
  W.lifeStats = stats;
}
function regularCar(col) { const m = new MB(); m.box(0, 0.1, 0, 2.0, 0.3, 4.1, '#2A2D33'); m.box(0, 0.35, 0, 1.9, 0.8, 4.0, col); m.box(0, 1.1, -0.2, 1.6, 0.7, 2.2, '#9CC8E8'); return m; }
// walk a 3D polyline at v units/s; t seconds since start; null before the start / after the end
function walk3(pts, v, t) {
  if (t < 0) return null;
  let d = t * v;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z, b.y - a.y);
    if (d <= L) { const k = L ? d / L : 1; return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, y: a.y + (b.y - a.y) * k, yaw: Math.atan2(b.x - a.x, b.z - a.z) }; }
    d -= L;
  }
  return null;
}

// ---------------------------------------------------------------- winter: taxiway snow the plow clears
// Each taxiway is cut into ~10-unit pieces. While snow lies on the field they are drawn white; a plow driving over a piece clears it
// to dark pavement (with low snow banks either side) and it slowly fills back in while it keeps snowing. One merged mesh, rebuilt
// at most ~3 times a second and only when a piece changes look.
const SNOW_C = ['#ADA59C', '#C3BEB8', '#D9D8D6', '#EEF1F4'];
export function taxiSnowItems(W, S, time, items) {
  const cover = S.weather ? S.weather.snowCover : 0;
  if (cover < 0.08) { W._ts = null; return; }
  const lk = S.code + ':' + (S.ver && S.ver.layout) + ':' + S.objects.length;
  let TS = W._ts;
  if (!TS || TS.key !== lk) {
    const chunks = [], grid = new Map();
    for (const o of S.objects) {
      if (o.type !== 'taxiway' || !o.a || !o.b) continue;
      const L = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z); if (L < 0.5) continue;
      const n = Math.max(1, Math.round(L / 10));
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        const c = { ax: o.a.x + (o.b.x - o.a.x) * t0, az: o.a.z + (o.b.z - o.a.z) * t0, bx: o.a.x + (o.b.x - o.a.x) * t1, bz: o.a.z + (o.b.z - o.a.z) * t1, w: o.w || 7, r: 1 };
        c.cx = (c.ax + c.bx) / 2; c.cz = (c.az + c.bz) / 2;
        const k = Math.floor(c.cx / 10) + ',' + Math.floor(c.cz / 10);
        if (!grid.has(k)) grid.set(k, []); grid.get(k).push(chunks.length);
        chunks.push(c);
      }
    }
    // a fresh field after a layout change keeps what the old pieces knew
    if (W._ts && W._ts.chunks) for (const c of chunks) { const k = Math.floor(c.cx / 10) + ',' + Math.floor(c.cz / 10), old = W._ts.grid.get(k); if (old) for (const j of old) { const q = W._ts.chunks[j]; if (Math.hypot(q.cx - c.cx, q.cz - c.cz) < 3) { c.r = q.r; break; } } }
    TS = W._ts = { key: lk, chunks, grid, t: time, sig: '', mesh: W._ts && W._ts.mesh, last: -1 };
  }
  const dt = Math.max(0, Math.min(0.5, time - TS.t)); TS.t = time;
  const snowing = WX.current(S).kind === 'snow';
  if (snowing) for (const c of TS.chunks) if (c.r < 1) c.r = Math.min(1, c.r + dt / 260);
  // plows clear what they drive over (the runway's own snow is cleared in the sim)
  for (const v of S.vehicles) {
    if (v.type !== 'plow' || Math.abs(v.spd || 0) < 0.8) continue;
    const gx = Math.floor(v.x / 10), gz = Math.floor(v.z / 10);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const list = TS.grid.get((gx + dx) + ',' + (gz + dz)); if (!list) continue;
      for (const j of list) {
        const c = TS.chunks[j], ux = c.bx - c.ax, uz = c.bz - c.az, L2 = ux * ux + uz * uz || 1;
        const t = Math.max(0, Math.min(1, ((v.x - c.ax) * ux + (v.z - c.az) * uz) / L2));
        if (Math.hypot(v.x - c.ax - ux * t, v.z - c.az - uz * t) < c.w / 2 + 1.2) c.r = 0;
      }
    }
  }
  const lv = (c) => { const d = cover * c.r; return d < 0.1 ? 0 : d < 0.38 ? 1 : d < 0.68 ? 2 : 3; };
  let sig = cover > 0.3 ? 'B' : 'b';
  for (const c of TS.chunks) sig += lv(c);
  if (sig !== TS.sig && (time - TS.last > 0.33 || !TS.mesh)) {
    TS.sig = sig; TS.last = time;
    const m = new MB();
    for (const c of TS.chunks) {
      const l = lv(c), dx = c.bx - c.ax, dz = c.bz - c.az, L = Math.hypot(dx, dz) || 1, px = -dz / L, pz = dx / L, ex = dx / L * 0.6, ez = dz / L * 0.6;
      if (l > 0) m.strip(c.ax - ex, c.az - ez, c.bx + ex, c.bz + ez, c.w + 0.8, 0.098, SNOW_C[l], -1);
      else if (cover > 0.3) for (const s of [-1, 1]) m.strip(c.ax + px * s * (c.w / 2 + 0.2), c.az + pz * s * (c.w / 2 + 0.2), c.bx + px * s * (c.w / 2 + 0.2), c.bz + pz * s * (c.w / 2 + 0.2), 0.9, 0.099, '#EEF1F4', -1);   // banks either side
    }
    if (TS.mesh) W.R.updateMesh(TS.mesh, m); else TS.mesh = W.R.mesh(m);
  }
  if (TS.mesh && TS.mesh.count) items.push({ mesh: TS.mesh, m: trs(), shadow: false });
}

// ---------------------------------------------------------------- particles
export function lifeParticles(W, S, cam, time, out, ui) {
  const LL = lightLevel(S), low = lowGfx(ui);
  const ppu = cam.h / (2 * cam.zoom);
  const ex = Math.sin(cam.yaw), ez = Math.cos(cam.yaw);
  // building lamps and lit windows: soft halos at night and in the murk (sprites aren't fogged, so storms and snow can't swallow them)
  const kL = Math.max(LL.night, LL.murk * 0.7), kW = Math.max(LL.night, LL.murk * 0.45) * (1 - LL.dusk * 0.3);
  if (kL > 0.05) {
    const G = buildingGlows(W, S);
    for (const gl of G.lights) {
      out.push({ mode: 'glow', data: gl.data, color: [Math.min(1, gl.col[0] * 1.1), Math.min(1, gl.col[1] * 1.1), Math.min(1, gl.col[2] * 1.1), 0.85 * kL], size: Math.max(5, Math.min(34, 2.4 * ppu)) });
      out.push({ mode: 'glow', data: gl.data, color: [1, 1, 1, 0.5 * kL], size: Math.max(2, Math.min(9, 0.6 * ppu)) });
    }
    if (!low && kW > 0.05 && G.wins.length) out.push({ mode: 'glow', data: G.wins, color: [1.0, 0.8, 0.48, 0.34 * kW], size: Math.max(3, Math.min(18, 1.5 * ppu)) });
  }
  // the Control Tower's beacon: a slow sweep, green then white; a flash when a lens faces you, beams that show in the murk
  const kB = Math.max(LL.night, LL.dusk * 0.9, LL.murk * 0.9);
  if (kB > 0.04) for (const b of S.objects) {
    if (b.type !== 'building' || b.kind !== 'tower') continue;
    const c = toWorld(b, 1.4, -0.5), y = 25.3, A = b.yaw + time * 1.3, gx = Math.cos(A), gz = -Math.sin(A);
    const fg = Math.pow(Math.max(0, gx * ex + gz * ez), 6), fw = Math.pow(Math.max(0, -(gx * ex + gz * ez)), 6);
    const pt = new Float32Array([c.x, y, c.z]);
    out.push({ mode: 'glow', data: pt, color: [0.3, 1, 0.5, (0.22 + 0.78 * fg) * kB], size: Math.max(6, Math.min(70, (1.6 + 5.5 * fg) * ppu)) });
    out.push({ mode: 'glow', data: pt, color: [1, 1, 0.95, (0.22 + 0.78 * fw) * kB], size: Math.max(6, Math.min(70, (1.6 + 5.5 * fw) * ppu)) });
    if (!low) for (const [sx, col] of [[1, [0.3, 1, 0.5]], [-1, [1, 1, 0.92]]]) {
      const n = 9, arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { const d = 2.5 + i * 3.2; arr.set([c.x + gx * sx * d, y - i * 0.12, c.z + gz * sx * d], i * 3); }
      out.push({ mode: 'glow', data: arr, color: [...col, 0.2 * kB * (0.6 + 0.4 * LL.murk)], size: Math.max(5, Math.min(40, 2.6 * ppu)) });
    }
  }
  // marshalling wands (collected by people.js this frame)
  if (W._wands && W._wands.length) {
    const k = Math.max(0.35, LL.night, LL.dusk, LL.murk * 0.8);
    out.push({ mode: 'glow', data: new Float32Array(W._wands), color: [1, 0.5, 0.1, 0.9 * k], size: Math.max(4, Math.min(22, 1.3 * ppu)) });
  }
  // de-icing: glycol spray from the gantry's spray bar onto the plane and a drifting mist around it
  for (const f of S.flights) {
    if (f.phase !== 'deice' || !f.dz) continue;
    const pad = S.objects.find(o => o.id === f.dz.pid); if (!pad) continue;
    const spraying = f.dz.st === 'spray', fading = f.dz.st === 'turn' && (S.simTime - f.dz.t0) < 3000;
    const beacon = toWorld(pad, 2.5, 4.0);
    out.push({ mode: 'glow', data: new Float32Array([beacon.x, 8.9, beacon.z]), color: [1, 0.55, 0.15, 0.55 + 0.45 * Math.max(0, Math.sin(time * 9))], size: Math.max(4, Math.min(26, 1.6 * ppu)) });
    if (!spraying && !fading) continue;
    const N = low ? 60 : 140, arr = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const nx = -2 + (i % 10), u = fr(time * 1.25 + h01(i)), j = (h01(i + 50) - 0.5) * 1.2;
      const p = toWorld(pad, nx + j * u, 4.0 + (h01(i + 90) - 0.5) * u * 3.4);
      arr.set([p.x, 4.85 - u * 4.3, p.z], i * 3);
    }
    if (spraying) out.push({ mode: 'points', data: arr, color: [1.0, 0.68, 0.36, 0.72], size: 2.6 });
    const M = low ? 12 : 26, mist = new Float32Array(M * 3), sp = padSpot(pad);
    for (let i = 0; i < M; i++) { const a = h01(i + 7) * 6.283 + time * 0.25, r = 2 + h01(i + 3) * 6; mist.set([sp.x + Math.cos(a) * r, 0.8 + h01(i + 11) * 4 + Math.sin(time + i) * 0.4, sp.z + Math.sin(a) * r], i * 3); }
    out.push({ mode: 'glow', data: mist, color: [0.9, 0.94, 1.0, (spraying ? 0.16 : 0.07)], size: Math.max(10, Math.min(80, 5 * ppu)) });
  }
  // the plow throws snow off the end of its blade
  const cover = S.weather ? S.weather.snowCover : 0;
  if (cover > 0.08) for (const v of S.vehicles) {
    if (v.type !== 'plow' || Math.abs(v.spd || 0) < 1) continue;
    const N = low ? 24 : 50, arr = new Float32Array(N * 3), side = 1;
    for (let i = 0; i < N; i++) {
      const u = fr(time * 1.7 + i / N);
      const p = toWorld({ x: v.x, z: v.z, yaw: v.yaw }, side * (2.4 + u * 4.5), 3.4 - u * 2.2);
      arr.set([p.x, 0.4 + Math.sin(u * Math.PI) * 2.4 * (0.7 + 0.3 * h01(i)), p.z], i * 3);
    }
    out.push({ mode: 'points', data: arr, color: [0.97, 0.98, 1, 0.9], size: 3 });
  }
  // grill steam rising from the diner's hood vent while it is open and road-linked
  {
    const hr = hourNow(S);
    if (hr >= U25.diner.day[0] && hr < U25.diner.day[1]) {
      let net = null; try { net = roadNet(S); } catch (e) { net = null; }
      if (net) for (const t of net.svc || []) {
        if (t.o.kind !== 'diner' || !t.conn) continue;
        const N = low ? 8 : 16, arr = new Float32Array(N * 3), v0 = toWorld(t.o, 3.6, 1.4), w = WX.current(S), wd = (w.windDir + 180) * Math.PI / 180;
        for (let i = 0; i < N; i++) { const u = fr(time * 0.32 + i / N), drift = u * u * 2.6; arr.set([v0.x + Math.sin(wd) * drift + Math.sin(time + i) * 0.25, 5.3 + u * 4.2, v0.z - Math.cos(wd) * drift + Math.cos(time * 0.8 + i) * 0.25], i * 3); }
        out.push({ mode: 'points', data: arr, color: [0.96, 0.96, 0.96, 0.28], size: Math.max(4, Math.min(20, 1.5 * ppu)) });
      }
    }
  }
}
