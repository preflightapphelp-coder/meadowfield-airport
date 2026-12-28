// Builds GPU meshes from sim state and produces the per-frame draw list.
import { MB, hex, shade, mix } from '../engine/mesh.js';
import { trs, mul, lookAt, ortho } from '../engine/math.js';
import { mulberry, toWorld, inOBB } from '../sim/util.js';
import { PARCEL, MAP, PLANE_SCALE, AIRLINES, AC, BUILD, parcelPrice, skylineTier, PERSON_SCALE, PAX_SCALE, VEH_SCALE, planeScale } from '../sim/data.js';
import { fuelClock, fuelPose } from './fueling.js';
import { parcelRect, ownsPoint, terminalLayout } from '../sim/world.js';
import { stripRough, worn } from '../sim/intro.js';
import { rwyEnds, rwyLen, snowAvg } from '../sim/sim.js';
import { standWidth } from '../sim/graph.js';
import { TWY_W, RWY_W, hwyRow, occMap, laneCellMap, APRON_KINDS, hangarFront } from '../sim/blocks.js';
import { fillet, quarter, rect, halfCell, cellRect, cellMid, driveway, drawDriveway, gridDir, terminalApron, hangarApron, N4, RD, KERB, PAD_COL, PAD_JOINT, DASH } from './joins.js';
import { hwyZ, hwyEastX, roadNet, landDoor, spurEnd, terminalCarRoute, terminalCarPose } from '../sim/landside.js';
import { isHolidayRush } from '../sim/u33.js';
import { landsideItems } from './people.js';
import * as WX from '../sim/weather.js';
import { avKey } from '../sim/avatar.js';
import { PAL, buildingMesh, vehicleMesh, planeMesh, bannerMesh, personParts, paxMesh, tree, house, cityTower, paintNumber, trainCarMesh } from './models.js';
import { subwayTrack, trainState, trackAt, TRAIN } from '../sim/u26.js';   // update 26: the people mover
import { lifeItems, lifeParticles, taxiSnowItems, buildingMeshLit, beaconMesh, lightLevel } from './life.js';   // update 29: the living world

const GA_ACCENTS = ['#3D8CD9', '#D2493F', '#3DA35A', '#E0812F', '#7C55C9'];
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// ---------------------------------------------------------------- static terrain
const shoreZ = (x) => -238 + 7 * Math.sin(x / 55) + 4 * Math.sin(x / 23);
const farShoreZ = (x) => -340 + 10 * Math.sin(x / 70);
export const ROAD = (() => {
  const pts = [];
  for (let z = 900; z >= -150; z -= 30) pts.push({ x: 372 + 10 * Math.sin(z / 120), z });
  // curve west along the shore
  const cx = 300, cz = -150, r = 72;
  for (let a = 0; a <= Math.PI / 2 + 0.001; a += Math.PI / 16) pts.push({ x: cx + Math.cos(a) * r, z: cz - Math.sin(a) * r });
  for (let x = 270; x >= -1500; x -= 40) pts.push({ x, z: -222 + 3 * Math.sin(x / 50) });
  return pts;
})();
function noise(x, z) { return Math.sin(x * 0.045 + Math.sin(z * 0.03) * 2) * 0.5 + Math.sin(z * 0.052 + x * 0.013) * 0.35 + Math.sin((x + z) * 0.11) * 0.15; }

function buildTerrain() {
  const m = new MB();
  const S0 = -1500, S1 = 1500, C = 24;   // B3: bigger map, wider horizon
  const H = (x, z) => {
    const s = shoreZ(x), f = farShoreZ(x);
    if (z < s && z > f) { const k = Math.min(s - z, z - f); return -Math.min(3, k / 4); }
    return 0;
  };
  const col = (x, z, h) => {
    if (h < -0.4) return hex('#C9B98F');
    const s = shoreZ(x), f = farShoreZ(x);
    if ((z < s + 6 && z >= s) || (z <= f && z > f - 5)) return hex('#DCCB9E');
    if (z < f - 5) return mix('#8FA672', '#9DA696', Math.min(1, (f - 5 - z) / 60));
    const n = noise(x, z);
    return mix(n > 0 ? PAL.grass : PAL.grass3, PAL.grass2, Math.abs(n) * 0.6);
  };
  for (let x = S0; x < S1; x += C) for (let z = S0; z < S1; z += C) {
    const p = [[x, z], [x + C, z], [x + C, z + C], [x, z + C]].map(([a, b]) => { const h = H(a, b); return { v: [a, h, b], c: col(a, b, h) }; });
    m.tri(p[0].v, p[2].v, p[1].v, p[0].c, p[2].c, p[1].c);
    m.tri(p[0].v, p[3].v, p[2].v, p[0].c, p[3].c, p[2].c);
  }
  // water
  const w = new MB();
  for (let x = S0; x < S1; x += 60) {
    const a = [x, -0.7, shoreZ(x) + 2], b = [x + 60, -0.7, shoreZ(x + 60) + 2], c = [x + 60, -0.7, farShoreZ(x + 60) - 2], d = [x, -0.7, farShoreZ(x) - 2];
    const c1 = hex('#5BA8DE'), c2 = hex('#4F97CF');
    w.tri(a, b, c, c1, c1, c2); w.tri(a, c, d, c1, c2, c2);
  }
  m.merge(w);
  // road
  for (let i = 0; i < ROAD.length - 1; i++) {
    const a = ROAD[i], b = ROAD[i + 1];
    m.strip(a.x, a.z, b.x, b.z, 15, 0.05, '#C8C2B8', -1);
    m.strip(a.x, a.z, b.x, b.z, 12, 0.07, '#5E6368', -1);
    if (i % 1 === 0) { const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2; const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz); m.strip(mx - dx / L * 5, mz - dz / L * 5, mx + dx / L * 5, mz + dz / L * 5, 0.5, 0.09, PAL.white, -1); }
    m.disc(b.x, b.z, 6, 0.071, '#5E6368', 10, -1);
  }
  return m;
}

// update 15: extra Bellwater, built the first time it is needed. tier 1 (Lv10): a waterfront row of mid-rises and town lots;
// tier 2 (Lv15): a taller downtown layer and more neighbourhoods; tier 3 (Lv20): skyscrapers and the last infill.
// Each tier uses its own random stream, so the original skyline never moves.
function buildCityExtra(tier) {
  const m = new MB();
  const r = mulberry(99 + tier * 31);
  const centre = (x) => 1 - Math.min(1, Math.abs(x + 120) / 520);
  const n = [0, 40, 52, 36][tier];
  for (let i = 0; i < n; i++) {
    const x = -900 + r() * 1260, c = centre(x);
    let z, h, w = 11 + r() * 8, d = 11 + r() * 8;
    if (tier === 1) { z = farShoreZ(x) - 12 - r() * 45; h = 10 + r() * 24 + c * 14 * r(); }
    else if (tier === 2) { z = farShoreZ(x) - 40 - r() * 170; h = 30 + r() * 40 + c * c * 70 * r(); }
    else { z = farShoreZ(x) - 60 - r() * 120; h = 85 + r() * 55 + c * c * 75 * r(); w = 16 + r() * 8; d = 16 + r() * 8; if (c < 0.2) h *= 0.55; }
    cityTower(m, x, z, w, d, h, r);
  }
  const hn = [0, 30, 36, 28][tier];
  for (let i = 0; i < hn; i++) {
    const row = i % 3;
    let x, z;
    if (tier === 1 && row === 0) { x = -1080 + r() * 300; z = -170 + r() * 20; }                 // second row on the north-west waterfront
    else if (tier === 2 && row === 0) { x = -1080 + r() * 300; z = -145 + r() * 22; }
    else if (tier === 3 && row === 0) { x = -1090 + r() * 330; z = -120 + r() * 30; }
    else { x = 410 + r() * 380; z = -190 + r() * 700; }                                              // east of the highway, infill and a bit further out
    if (x > 400 && x < 660 && tier === 1) x += 40;   // keep the new lots off the original ones
    house(m, x, z, Math.PI / 2 * Math.floor(r() * 4) + (r() - 0.5) * 0.2, r);
    if (r() < 0.6) tree(m, x + 8 + r() * 4, z + r() * 6, 0.8 + r() * 0.4, Math.floor(r() * 2), i);
  }
  return m;
}

function buildCity() {
  const m = new MB();
  const r = mulberry(99);
  // downtown on the far shore
  for (let i = 0; i < 150; i++) {
    const x = -900 + r() * 1260, z = farShoreZ(x) - 30 - r() * 150;
    const center = 1 - Math.min(1, Math.abs(x + 120) / 520);
    const h = 18 + r() * 40 + center * center * 95 * r();
    cityTower(m, x, z, 14 + r() * 14, 14 + r() * 14, h, r);
  }
  // waterfront houses (north-west, near shore like the concept)
  for (let i = 0; i < 22; i++) {
    const x = -1080 + r() * 300, z = -205 + r() * 24;   // B3: moved west, off the (bigger) parcel map
    house(m, x, z + 4, Math.PI + (r() - 0.5) * 0.3, r);
  }
  // east suburbs beyond the highway
  for (let i = 0; i < 70; i++) {
    const x = 410 + r() * 260, z = -190 + r() * 640;
    house(m, x, z, Math.PI / 2 * Math.floor(r() * 4) + (r() - 0.5) * 0.2, r);
    if (r() < 0.6) tree(m, x + 8 + r() * 4, z + r() * 6, 0.8 + r() * 0.4, Math.floor(r() * 2), i);
  }
  return m;
}

// owned-land dashes, for-sale signs, farms and trees (rebuilt when land changes)
function buildLand(S) {
  const m = new MB();
  const owned = (c, r) => c >= 0 && r >= 0 && c < PARCEL.cols && r < PARCEL.rows && S.parcels[r * PARCEL.cols + c];
  const dash = (ax, az, bx, bz) => {
    const L = Math.hypot(bx - ax, bz - az), n = Math.floor(L / 4);
    for (let i = 0; i < n; i += 1) {
      if (i % 2) continue;
      const t0 = i / n, t1 = (i + 1) / n;
      m.strip(ax + (bx - ax) * t0, az + (bz - az) * t0, ax + (bx - ax) * t1, az + (bz - az) * t1, 0.7, 0.12, '#FFFFFF', -1);
    }
  };
  const rnd = mulberry(1234);
  // update 17: Hwy 9, joining the big highway in the east (update 24: along the far north edge of the map)
  const hz = hwyZ(S), nearHwy = (z, pad = 11) => hz !== null && Math.abs(z - hz) < pad;
  // update 24: roads on land you don't own yet (the access road): no trees or crops on them
  const offRoad = new Set();
  for (const b of S.blocks || []) if (b.k === 'road') { const c = { x: b.gx * 10, z: b.gz * 10 + 5 }, pi = c.z >= MAP.z0 && c.z < MAP.z1 && c.x >= MAP.x0 && c.x < MAP.x1 ? Math.floor((c.z - PARCEL.z0) / PARCEL.size) * PARCEL.cols + Math.floor((c.x - PARCEL.x0) / PARCEL.size) : -1; if (pi < 0 || !S.parcels[pi]) offRoad.add(b.gx + ',' + b.gz); }
  const nearRoad = (x, z, pad = 7) => { if (!offRoad.size) return false; const gx = Math.round(x / 10), gz = Math.floor(z / 10); for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (offRoad.has((gx + dx) + ',' + (gz + dz)) && Math.abs(x - (gx + dx) * 10) < pad && Math.abs(z - ((gz + dz) * 10 + 5)) < pad + 2) return true; return false; };
  if (hz !== null) {
    const xe = hwyEastX(hz), xw = -1500;
    m.strip(xw, hz, xe, hz, 15, 0.05, '#C8C2B8', -1);
    m.strip(xw, hz, xe, hz, 12, 0.07, '#5E6368', -1);
    for (let x = xw; x < xe - 8; x += 14) m.strip(x, hz, x + 7, hz, 0.5, 0.09, '#E8E2D2', -1);
    m.disc(xe, hz, 7.5, 0.072, '#5E6368', 12, -1);
    // green "9" route shields beside the highway either side of the airport access road
    const se = spurEnd(S), spx = se ? se.x : 0;
    for (const sx of [spx - 14, spx + 14]) {
      const sz = hz - 9.5;
      m.box(sx, 0, sz, 0.35, 3.6, 0.35, '#8A8F96');
      m.box(sx, 3.2, sz, 3.4, 2.2, 0.25, '#2E7D4F');
      m.box(sx, 3.2, sz - 0.14, 2.9, 1.7, 0.05, '#F3F3F3');
      m.box(sx - 0.25, 3.25, sz - 0.18, 0.35, 1.1, 0.04, '#2E7D4F'); m.box(sx + 0.15, 3.6, sz - 0.18, 0.75, 0.3, 0.04, '#2E7D4F'); m.box(sx + 0.4, 3.2, sz - 0.18, 0.3, 1.1, 0.04, '#2E7D4F');
    }
  }
  for (let r = 0; r < PARCEL.rows; r++) for (let c = 0; c < PARCEL.cols; c++) {
    const i = r * PARCEL.cols + c, R = parcelRect(i);
    if (owned(c, r)) {
      if (!owned(c, r - 1)) dash(R.x0, R.z0, R.x1, R.z0);
      if (!owned(c, r + 1)) dash(R.x0, R.z1, R.x1, R.z1);
      if (!owned(c - 1, r)) dash(R.x0, R.z0, R.x0, R.z1);
      if (!owned(c + 1, r)) dash(R.x1, R.z0, R.x1, R.z1);
      continue;
    }
    const pr = parcelPrice(c, r, 1);
    const lr = mulberry(i * 7919 + 13);
    const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
    const adj = owned(c - 1, r) || owned(c + 1, r) || owned(c, r - 1) || owned(c, r + 1);
    let crossed = false;   // update 24: the access road runs through this parcel
    for (const k of offRoad) { const [gx, gz] = k.split(',').map(Number); if (gx * 10 >= R.x0 - 5 && gx * 10 <= R.x1 + 5 && gz * 10 + 5 >= R.z0 && gz * 10 + 5 <= R.z1) { crossed = true; break; } }
    const isFarm = pr.zone === 'farm' && (c + r) % 2 === 0 && !crossed;
    if (isFarm) {
      // crop rows + fence
      const x0 = R.x0 + 8, x1 = R.x1 - 8; let z0 = R.z0 + 8, z1 = R.z1 - 8;
      if (hz !== null && z0 < hz + 11 && z1 > hz - 11) { if (hz < cz) z0 = hz + 11; else z1 = hz - 11; }   // update 17: crops stop at Hwy 9
      m.flat([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 0.03, '#7A5A3A', -1);
      const crop = ['#5E9E33', '#8DB84A', '#C9B24A'][i % 3];
      for (let z = z0 + 1.5; z < z1 - 1; z += 3) m.box(cx, 0, z, x1 - x0 - 2, 0.7, 1.6, crop);
      for (const [ax, az, bx, bz] of [[x0 - 1, z0 - 1, x1 + 1, z0 - 1], [x0 - 1, z1 + 1, x1 + 1, z1 + 1], [x0 - 1, z0 - 1, x0 - 1, z1 + 1], [x1 + 1, z0 - 1, x1 + 1, z1 + 1]]) {
        const L = Math.hypot(bx - ax, bz - az), yaw = Math.atan2(bx - ax, bz - az);
        for (let t = 0; t <= L; t += 4) m.box(ax + (bx - ax) * t / L, 0, az + (bz - az) * t / L, 0.35, 1.4, 0.35, PAL.wood);
        m.box((ax + bx) / 2, 0.9, (az + bz) / 2, 0.15, 0.2, L, '#B0804C', { ry: yaw });
        m.box((ax + bx) / 2, 0.45, (az + bz) / 2, 0.15, 0.2, L, '#B0804C', { ry: yaw });
      }
    } else {
      const n = pr.zone === 'city' ? 7 : 11;
      for (let k = 0; k < n; k++) {
        const x = R.x0 + 6 + lr() * (PARCEL.size - 12), z = R.z0 + 6 + lr() * (PARCEL.size - 12);
        if (nearHwy(z) || nearRoad(x, z)) continue;
        tree(m, x, z, 0.8 + lr() * 0.5, lr() < 0.2 ? 2 : Math.floor(lr() * 2), k);
      }
    }
    if (adj && !nearRoad(cx, cz, 9)) {
      // for-sale sign with green pin (like the concept art)
      const sx = cx, sz = cz;
      m.box(sx - 2, 0, sz, 0.4, 4.2, 0.4, PAL.wood); m.box(sx + 2, 0, sz, 0.4, 4.2, 0.4, PAL.wood);
      m.box(sx, 2.2, sz, 5.4, 3.4, 0.4, '#8A6038');
      m.box(sx, 2.45, sz + 0.22, 4.6, 2.9, 0.1, '#F3ECDD');
      m.cyl(sx, 3.6, sz + 0.3, 1.6, 0.1, '#2E9A5A', { axis: 'z', seg: 14, emi: 0.2 });
      m.cone(sx, 2.75, sz + 0.3, 1.2, 0.9, '#2E9A5A', { seg: 10, rx: Math.PI });
      m.cyl(sx, 3.6, sz + 0.36, 0.6, 0.06, '#FFFFFF', { axis: 'z', seg: 10 });
    }
  }
  // trees outside the parcel grid (not on road / water / beyond-highway suburbs)
  const R2 = mulberry(77);
  for (let i = 0; i < 620; i++) {
    const x = -1300 + R2() * 2150, z = -215 + R2() * 1300;
    if (x > MAP.x0 - 6 && x < MAP.x1 + 6 && z > MAP.z0 - 6 && z < MAP.z1 + 6) continue;
    if (Math.abs(x - 372) < 22 || x > 400) continue;
    if (z < -200) continue;
    if (nearHwy(z)) continue;
    tree(m, x, z, 0.8 + R2() * 0.6, R2() < 0.25 ? 2 : Math.floor(R2() * 2), i);
  }
  return m;
}

// ---------------------------------------------------------------- pavement
function buildPavement(S) {
  const m = new MB();
  // A4: every bright light fixture also gets a soft additive glow sprite at night
  const glows = new Map(), box0 = m.box.bind(m);
  m.box = (x, y, z, sx, sy, sz, col, o = {}) => {
    if ((o.emi || 0) >= 1.5) { if (!glows.has(col)) glows.set(col, []); glows.get(col).push(x, y + sy + 0.2, z); }
    return box0(x, y, z, sx, sy, sz, col, o);
  };
  m.glows = glows;
  const Y = { stand: 0.05, twy: 0.07, rwy: 0.09 };
  // update 6: before the strip is repaired the whole field is worn gravel and dirt
  const rough = stripRough(S);
  const C = rough ? { twy: '#A6946F', shoulder: '#8C7C5E', apron: '#B3A080' } : { twy: PAL.twy, shoulder: PAL.shoulder, apron: PAL.apron };
  const seg = (a, b, w, y, col) => m.strip(a.x, a.z, b.x, b.z, w, y, col, -1);
  const RAMP = rough ? C.apron : '#A39C92';   // update 28: GA ramp asphalt, a shade darker than the apron so white planes and yellow lines pop
  // update 24: everything that joins flush. occ = every block by square; lanes = terminal apron-lane squares (virtual taxiway)
  const occ = occMap(S), lanes = laneCellMap(S);
  const kindAt = (gx, gz) => { const b = occ.get(gx + ',' + gz); return b ? b.k : lanes.has(gx + ',' + gz) ? 'lane' : null; };
  const YP = 0.044, YF = 0.047;   // concrete, half-cell fills (both under stands 0.05, roads 0.056+ and taxiways 0.065+)
  // concrete pads: full squares, joint lines only between two pads, a faint edge where they meet grass
  for (const b of S.blocks || []) if (b.k === 'pad') {
    const R = cellRect(b.gx, b.gz);
    rect(m, R.x0, R.z0, R.x1, R.z1, YP, rough ? '#B8AD97' : PAD_COL);
    if (kindAt(b.gx + 1, b.gz) === 'pad') m.strip(R.x1, R.z0 + 0.1, R.x1, R.z1 - 0.1, 0.12, YP + 0.0015, PAD_JOINT, -1);
    if (kindAt(b.gx, b.gz + 1) === 'pad') m.strip(R.x0 + 0.1, R.z1, R.x1 - 0.1, R.z1, 0.12, YP + 0.0015, PAD_JOINT, -1);
    m.strip(R.x0 + 2.5, (R.z0 + R.z1) / 2, R.x1 - 2.5, (R.z0 + R.z1) / 2, 0.06, YP + 0.0012, PAD_JOINT, -1);   // saw-cut joint
  }
  // terminal: one continuous apron under every gate and the lane, wall to lane shoulder (no grass between gates)
  for (const o of S.objects) if (o.type === 'building' && BUILD[o.kind] && BUILD[o.kind].tier >= 2) terminalApron(m, o, Y.stand - 0.004, C.apron);
  // update 29: apron flood-light masts at both ends of every terminal's gate row (their heads glow at night and through the murk)
  if (!rough) for (const o of S.objects) if (o.type === 'building' && BUILD[o.kind] && BUILD[o.kind].tier >= 2) {
    const TL = terminalLayout(o.kind); if (!TL.gates.length) continue;
    const g0 = TL.gates[0], span = Math.abs(TL.gates[TL.gates.length - 1].lx - g0.lx), rad = [0, 5.5, 9, 12, 17][g0.size] || 9;
    for (const sx of [-1, 1]) {
      const p = toWorld(o, sx * (span / 2 + rad + 3.5), o.d / 2 + 2.2);
      m.box(p.x, 0, p.z, 1.1, 0.4, 1.1, '#9AA0A6');
      m.box(p.x, 0.4, p.z, 0.45, 11.6, 0.45, '#8A9098');
      m.box(p.x, 11.7, p.z, 2.9, 0.3, 1.0, '#5E646B', { ry: o.yaw });
      m.box(p.x, 12.0, p.z, 2.5, 0.32, 0.75, '#FFF4D6', { ry: o.yaw, emi: 1.9 });
    }
  }
  // hangars / T-hangars / GA buildings: an apron the width of the door wall out to the nearest taxiway, lane, ramp, stand or concrete (update 27)
  for (const o of S.objects) if (o.type === 'building' && APRON_KINDS.includes(o.kind)) hangarApron(m, o, hangarFront(S, o), Y.stand - 0.003, C.apron);
  // stands / aprons
  for (const o of S.objects) if (o.type === 'stand' && o.foot) {
    const F = o.foot;
    rect(m, F.x0, F.z0, F.x1, F.z1, Y.stand, o.size === 1 ? RAMP : C.apron);   // update 24: full squares (no inset), so neighbours meet without a grass line (update 28: GA ramps a shade darker)
    const dx = o.b.x - o.a.x, dz = o.b.z - o.a.z, L = Math.hypot(dx, dz) || 1, ux = dx / L, uz = dz / L, px = -uz, pz = ux;
    if (o.size === 1) tieDownT(m, o, Y.stand + 0.02, RAMP);   // update 28: crisp yellow T + tiny tie-down rings (no more black dots)
    else {
      // update 28: a lead-in that starts on a taxiway junction (T / cross) begins at the taxiway edge, so it never adds a fourth
      // arm (the yellow "+" in the middle of a T)
      const ca = { gx: Math.round(o.a.x / 10), gz: Math.floor(o.a.z / 10) }, onCtr = kindAt(ca.gx, ca.gz) === 'taxiway' && Math.abs(o.a.x - ca.gx * 10) < 0.6 && Math.abs(o.a.z - (ca.gz * 10 + 5)) < 0.6;
      const arms = onCtr ? N4.filter(([ax, az]) => ['taxiway', 'lane', 'runway'].includes(kindAt(ca.gx + ax, ca.gz + az))) : [];
      const junc = arms.length >= 3 || (arms.length === 2 && arms[0][0] * arms[1][0] + arms[0][1] * arms[1][1] === 0);
      const st0 = junc ? { x: o.a.x + ux * (TWY_W[(occ.get(ca.gx + ',' + ca.gz) || {}).wd || 2] / 2 + 0.3), z: o.a.z + uz * (TWY_W[(occ.get(ca.gx + ',' + ca.gz) || {}).wd || 2] / 2 + 0.3) } : o.a;
      seg(st0, o.b, 0.32, Y.stand + 0.02, PAL.yellow);
      const rad = [0, 5.5, 9, 12][o.size] * 0.8;
      m.strip(o.b.x + ux * rad - px * 2.5, o.b.z + uz * rad - pz * 2.5, o.b.x + ux * rad + px * 2.5, o.b.z + uz * rad + pz * 2.5, 0.4, Y.stand + 0.02, PAL.yellow, -1);
    }
    // each edge square: pave flush into a taxiway / lane beside it (and fillet the corner where the taxiway runs on);
    // white edge line only on open (grass) sides and between two stands
    const g0 = Math.round((F.x0 + 5) / 10), z0g = Math.round(F.z0 / 10), n = o.size;
    for (let i = 0; i < n; i++) for (const [ex, ez, sx, sz] of [[g0 + i, z0g - 1, 0, -1], [g0 + i, z0g + n, 0, 1], [g0 - 1, z0g + i, -1, 0], [g0 + n, z0g + i, 1, 0]]) {
      const k = kindAt(ex, ez), R = cellRect(ex, ez);
      const sa = sx === 0 ? { x: R.x0, z: sz < 0 ? R.z1 : R.z0 } : { x: sx < 0 ? R.x1 : R.x0, z: R.z0 }, sb = sx === 0 ? { x: R.x1, z: sa.z } : { x: sa.x, z: R.z1 };
      if (k === 'taxiway' || k === 'lane') {
        halfCell(m, ex, ez, -sx, -sz, YF, C.apron);
        // where the taxiway carries on past the stand's corner, round off the bite between the apron and its edge
        const along = sx === 0 ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]];
        for (const [ax, az] of along) {
          const nx = ex + ax, nz = ez + az, k2 = kindAt(nx, nz), inStand = nx >= g0 && nx < g0 + n && nz >= z0g && nz < z0g + n;
          if (inStand || (k2 !== 'taxiway' && k2 !== 'lane')) continue;
          const diag = kindAt(nx - sx, nz - sz); if (diag) continue;   // already paved beyond the corner
          const tw = (occ.get(nx + ',' + nz) || {}).wd || 2, hw = TWY_W[tw] / 2 + 0.6, c2 = cellMid(nx, nz);
          const O = { x: sx === 0 ? (ax > 0 ? R.x1 : R.x0) : c2.x - sx * hw, z: sx === 0 ? c2.z - sz * hw : (az > 0 ? R.z1 : R.z0) };
          fillet(m, O, { x: ax, z: az }, { x: -sx, z: -sz }, 2.5, YF, C.apron);
        }
        continue;
      }
      if (k === 'pad' || k === 'stand') continue;   // update 27: touching ramps / stands / concrete are one apron: no white line across the shared edge
      m.strip(sa.x + (sb.x - sa.x) * 0.03, sa.z + (sb.z - sa.z) * 0.03, sb.x - (sb.x - sa.x) * 0.03, sb.z - (sb.z - sa.z) * 0.03, 0.22, Y.stand + 0.015, PAL.white, 0.35);
    }
  }
  for (const o of S.objects) if (o.type === 'stand' && !o.foot) {
    const w = standWidth(o.size), dx = o.b.x - o.a.x, dz = o.b.z - o.a.z, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
    const rad = [0, 5.5, 9, 12, 17][o.size];
    const ext = { x: o.b.x + ux * (rad + 2), z: o.b.z + uz * (rad + 2) };
    seg(o.a, ext, w, Y.stand, C.apron);
    seg(o.a, o.b, 0.32, Y.stand + 0.02, PAL.yellow);
    const px = -uz, pz = ux;
    m.strip(o.b.x + ux * (rad * 0.85) - px * w * 0.25, o.b.z + uz * (rad * 0.85) - pz * w * 0.25, o.b.x + ux * (rad * 0.85) + px * w * 0.25, o.b.z + uz * (rad * 0.85) + pz * w * 0.25, 0.4, Y.stand + 0.02, PAL.yellow, -1);
    if (o.size === 1) for (const s of [-1, 1]) tieRing(m, o.b.x + px * s * 3.8, o.b.z + pz * s * 3.8, Y.stand + 0.02, C.apron);
    if (o.gate || o.size >= 2) {
      m.strip(o.a.x - px * w / 2, o.a.z - pz * w / 2, ext.x - px * w / 2, ext.z - pz * w / 2, 0.25, Y.stand + 0.02, PAL.white, -1);
      m.strip(o.a.x + px * w / 2, o.a.z + pz * w / 2, ext.x + px * w / 2, ext.z + pz * w / 2, 0.25, Y.stand + 0.02, PAL.white, -1);
    }
  }
  // update 28: GA ramp taxilanes: the half-lane outside a lone row is paved, then one clean yellow centreline per lane
  for (const st of S.gaStrips || []) seg(st.a, st.b, 6, Y.stand - 0.002, RAMP);
  for (const l of S.gaLanes || []) seg(l.a, l.b, 0.3, Y.stand + 0.022, PAL.yellow);
  for (const l of S.gaLanes || []) m.disc(l.b.x, l.b.z, 0.15, Y.stand + 0.023, PAL.yellow, 8, -1);
  // taxiway squares beside concrete or a terminal lane: pave the half-square between them; round the inside of every turn
  for (const b of S.blocks || []) if (b.k === 'taxiway') {
    const c = cellMid(b.gx, b.gz), hw = TWY_W[b.wd || 2] / 2;
    for (const [dx, dz] of N4) {
      const k = kindAt(b.gx + dx, b.gz + dz);
      if (k === 'pad') halfCell(m, b.gx, b.gz, dx, dz, YF, rough ? '#B8AD97' : PAD_COL);
      else if (k === 'lane') for (const sg of [-1, 1]) {   // the terminal apron slab ends on this square's edge: round the corners into it
        const px = dz * sg, pz = dx * sg, e = { x: c.x + dx * 5 + px * (hw + 0.6), z: c.z + dz * 5 + pz * (hw + 0.6) };
        fillet(m, e, { x: px, z: pz }, { x: -dx, z: -dz }, 3, YF, C.apron);
      }
    }
    const arm = (dx, dz) => { const k = kindAt(b.gx + dx, b.gz + dz); return k === 'taxiway' || k === 'lane'; };
    for (const [d1, d2] of [[[1, 0], [0, 1]], [[1, 0], [0, -1]], [[-1, 0], [0, 1]], [[-1, 0], [0, -1]]]) {
      if (!arm(...d1) || !arm(...d2)) continue;
      const a = { x: d1[0], z: d1[1] }, bb = { x: d2[0], z: d2[1] };
      fillet(m, { x: c.x + (a.x + bb.x) * hw, z: c.z + (a.z + bb.z) * hw }, a, bb, 3, Y.twy + 0.0005, C.twy);
      fillet(m, { x: c.x + (a.x + bb.x) * (hw + 0.6), z: c.z + (a.z + bb.z) * (hw + 0.6) }, a, bb, 2.4, Y.twy - 0.005, C.shoulder);
    }
  }
  // taxiways
  // update 15: pale edge lines that glow a little at night so the pavement edges stay readable
  const EDGE = '#E6E0D0';
  const edgeLine = (a, b, off) => { const L = Math.hypot(b.x - a.x, b.z - a.z) || 1, px = -(b.z - a.z) / L * off, pz = (b.x - a.x) / L * off; m.strip(a.x + px, a.z + pz, b.x + px, b.z + pz, 0.3, Y.twy + 0.012, EDGE, 0.42); };
  // update 27: white edge lines and blue lights only on TRUE outer edges. Nothing crosses an open T / cross / 90-degree turn or a join
  // with a ramp, stand, concrete pad or runway: the lines stop where the corner fillet starts and follow it round (see twyInfo).
  const TI = twyInfo(S, occ, lanes, kindAt, rough);
  if (!rough) {
    for (const o of S.objects) if (o.type === 'taxiway') {
      if (o.parent) { edgeLine(o.a, o.b, o.w / 2 - 0.2); edgeLine(o.a, o.b, -(o.w / 2 - 0.2)); continue; }
      for (const side of [1, -1]) { const iv = TI.edge(o, side); if (!iv) continue; const L = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z) || 1, ux = (o.b.x - o.a.x) / L, uz = (o.b.z - o.a.z) / L, off = side * (o.w / 2 - 0.2), px = -uz * off, pz = ux * off;
        m.strip(o.a.x + ux * iv.t0 + px, o.a.z + uz * iv.t0 + pz, o.a.x + ux * iv.t1 + px, o.a.z + uz * iv.t1 + pz, 0.3, Y.twy + 0.012, EDGE, 0.42); }
    }
    for (const A of TI.arcs) arcLine(m, A.c, A.r, A.a0, A.da, 0.3, Y.twy + 0.012, EDGE, 0.42);
  }
  for (const o of S.objects) if (o.type === 'taxiway') {
    seg(o.a, o.b, o.w + 1.2, Y.twy - 0.005, C.shoulder);
    seg(o.a, o.b, o.w, Y.twy, C.twy);
    for (const p of [o.a, o.b]) { m.disc(p.x, p.z, o.w / 2 + 0.6, Y.twy - 0.005, C.shoulder, 14, -1); m.disc(p.x, p.z, o.w / 2, Y.twy + 0.001, C.twy, 14, -1); }
  }
  // every taxiway block gets a round pad so single blocks and corners look finished
  for (const b of S.blocks || []) if (b.k === 'taxiway') {
    const x = b.gx * 10, z = b.gz * 10 + 5, hw = TWY_W[b.wd || 2] / 2;
    m.disc(x, z, hw + 0.6, Y.twy - 0.005, C.shoulder, 14, -1); m.disc(x, z, hw, Y.twy + 0.001, C.twy, 14, -1);
    if (TI.arms(b.gx, b.gz) <= 1) m.disc(x, z, 0.3, Y.twy + 0.016, PAL.yellow, 8, -1);   // update 27: only a lone block or a dead end gets the centre dot
  }
  // update 17 / 24: landside roads, driveways and parking lots
  {
    const hz = hwyZ(S), h = hwyRow(S), YR = 0.06;
    let net = null; try { net = roadNet(S); } catch (e) { }
    // driveways first: they decide which way each serving road square opens
    const drives = [], extra = new Map();
    if (net) for (const t of [...net.terms.filter(t => t.drawCell || t.cell), ...(net.svc || [])]) {
      const tc = t.drawCell || t.cell;
      const dw = driveway(t.o, tc); if (!dw || !dw.ok || !dw.legs.length) continue;
      drives.push([t.o, dw]);
      const g = dw.legs[0], d = gridDir({ x: g.b.x - g.a.x, z: g.b.z - g.a.z });
      if (!extra.has(tc)) extra.set(tc, []);
      extra.get(tc).push(d[0] + ',' + d[1]);
    }
    for (const [o, dw] of drives) drawDriveway(m, o, dw, YR);
    for (const b of S.blocks || []) if (b.k === 'road') {
      const c = cellMid(b.gx, b.gz), x = c.x, z = c.z, key = b.gx + ',' + b.gz, ex = extra.get(key) || [];
      const arms = {};
      for (const [dx, dz] of N4) {
        const k = kindAt(b.gx + dx, b.gz + dz), toHwy = h !== null && dx === 0 && b.gz + dz === h;
        if (k === 'pad') halfCell(m, b.gx, b.gz, dx, dz, YR - 0.008, rough ? '#B8AD97' : PAD_COL);   // concrete beside the road: no grass strip
        if (toHwy) arms[dx + ',' + dz] = 'hwy';
        else if (k === 'road' || k === 'lot') arms[dx + ',' + dz] = k;
        else if (ex.includes(dx + ',' + dz)) arms[dx + ',' + dz] = 'drive';
      }
      const has = (dx, dz) => !!arms[dx + ',' + dz];
      // arms out to each neighbour (to the highway's edge for a junction with Hwy 9)
      for (const [dx, dz] of N4) {
        const a = arms[dx + ',' + dz]; if (!a) continue;
        const ex2 = x + dx * 5, ez2 = a === 'hwy' ? hz : z + dz * 5;
        m.strip(x, z, ex2, ez2, 8.4, YR - 0.004, KERB, -1);
        m.strip(x, z, ex2, ez2, 7, a === 'hwy' ? 0.072 : YR, RD, -1);
      }
      // the centre, one quarter at a time: square where an arm carries on, rounded where the road ends or turns away
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const ha = has(sx, 0), hb = has(0, sz), A = { x: sx, z: 0 }, Bv = { x: 0, z: sz };
        if (!ha && !hb) { quarter(m, c, A, Bv, 4.2, YR - 0.004, KERB); quarter(m, c, A, Bv, 3.5, YR, RD); }
        else { rect(m, Math.min(x, x + sx * 4.2), Math.min(z, z + sz * 4.2), Math.max(x, x + sx * 4.2), Math.max(z, z + sz * 4.2), YR - 0.004, KERB); rect(m, Math.min(x, x + sx * 3.5), Math.min(z, z + sz * 3.5), Math.max(x, x + sx * 3.5), Math.max(z, z + sz * 3.5), YR, RD); }
        if (ha && hb) {   // inside of a corner / T: a rounded kerb instead of a square notch
          fillet(m, { x: x + sx * 3.5, z: z + sz * 3.5 }, A, Bv, 3, YR + 0.001, RD);
          fillet(m, { x: x + sx * 4.2, z: z + sz * 4.2 }, A, Bv, 2.3, YR - 0.004, KERB);
        }
      }
      // Hwy 9 junction: the road flares into the highway with rounded corners, a stop line, and no centreline over the T
      for (const [dx, dz] of N4) {
        if (arms[dx + ',' + dz] !== 'hwy') continue;
        const edge = hz - dz * 6, away = { x: 0, z: -dz };
        for (const s of [-1, 1]) {
          fillet(m, { x: x + s * 3.5, z: edge }, { x: s, z: 0 }, away, 5, 0.073, RD);
          fillet(m, { x: x + s * 4.2, z: edge - dz * 0.7 }, { x: s, z: 0 }, away, 4.3, 0.069, KERB);
        }
        m.strip(x - 3.3, edge - dz * 1.2, x + 3.3, edge - dz * 1.2, 0.45, 0.075, PAL.white, -1);
      }
      // centreline dashes only through straight squares and dead ends: they stop clean before corners, T's and the highway
      const nArms = Object.keys(arms).length, straight = (has(1, 0) && has(-1, 0) && nArms === 2) || (has(0, 1) && has(0, -1) && nArms === 2);
      if (straight || nArms === 1) for (const [dx, dz] of N4) if (arms[dx + ',' + dz] === 'road') m.strip(x + dx * 1.2, z + dz * 1.2, x + dx * 3.8, z + dz * 3.8, 0.35, YR + 0.01, DASH, -1);
    }
    for (const b of S.blocks || []) if (b.k === 'lot') {
      const x0 = b.gx * 10 - 5, z0 = b.gz * 10, x1 = x0 + 20, z1 = z0 + 20;
      // which sides have a road square beside them, and where (the driveway opening is cut there)
      const open = { W: [], E: [], S: [], N: [] };
      for (let i = 0; i < 2; i++) {
        const kw = kindAt(b.gx - 1, b.gz + i), ke = kindAt(b.gx + 2, b.gz + i), ks = kindAt(b.gx + i, b.gz - 1), kn = kindAt(b.gx + i, b.gz + 2);
        if (kw === 'road' || kw === 'lot') open.W.push(z0 + 5 + i * 10);
        if (ke === 'road' || ke === 'lot') open.E.push(z0 + 5 + i * 10);
        if (ks === 'road' || ks === 'lot') open.S.push(x0 + 5 + i * 10);
        if (kn === 'road' || kn === 'lot') open.N.push(x0 + 5 + i * 10);
      }
      rect(m, x0 + 0.2, z0 + 0.2, x1 - 0.2, z1 - 0.2, YR - 0.004, KERB);
      rect(m, x0 + 0.9, z0 + 0.9, x1 - 0.9, z1 - 0.9, YR, '#666B71');
      // openings: asphalt through the kerb, road-wide, so the road T's into the aisle
      for (const zc of open.W) rect(m, x0 - 0.05, zc - 3.5, x0 + 4, zc + 3.5, YR + 0.001, '#666B71');
      for (const zc of open.E) rect(m, x1 - 4, zc - 3.5, x1 + 0.05, zc + 3.5, YR + 0.001, '#666B71');
      for (const xc of open.S) rect(m, xc - 3.5, z0 - 0.05, xc + 3.5, z0 + 6.5, YR + 0.001, '#666B71');
      for (const xc of open.N) rect(m, xc - 3.5, z1 - 6.5, xc + 3.5, z1 + 0.05, YR + 0.001, '#666B71');
      const inOpen = (lx, row) => {   // row 0 = south row of stalls, 1 = north row
        const zz = row ? z1 - 3.8 : z0 + 3.8;
        if (open.W.some(zc => lx < x0 + 1.5 && Math.abs(zz - zc) < 3.6)) return true;
        if (open.E.some(zc => lx > x1 - 1.5 && Math.abs(zz - zc) < 3.6)) return true;
        if (row === 0 && open.S.some(xc => Math.abs(lx - xc) < 3.65)) return true;
        if (row === 1 && open.N.some(xc => Math.abs(lx - xc) < 3.65)) return true;
        return false;
      };
      for (let i = 0; i <= 6; i++) {
        const lx = x0 + 0.65 + i * 3.1;
        if (!inOpen(lx, 0)) m.strip(lx, z0 + 1.2, lx, z0 + 6.4, 0.22, YR + 0.01, '#F2F2F2', -1);
        if (!inOpen(lx, 1)) m.strip(lx, z1 - 6.4, lx, z1 - 1.2, 0.22, YR + 0.01, '#F2F2F2', -1);
      }
      // P sign at the middle of a side with no opening
      const sx = !open.W.length ? x0 + 1.4 : !open.E.length ? x1 - 1.4 : null;
      if (sx !== null) {
        const fl = sx > x0 + 10 ? -1 : 1;
        m.box(sx, 0, z0 + 10, 0.25, 3.2, 0.25, '#8A8F96');
        m.box(sx, 3.0, z0 + 10, 0.2, 1.7, 1.7, '#2F6FD0');
        const fx = sx - fl * 0.11;
        m.box(fx, 3.0, z0 + 9.85, 0.05, 1.1, 0.25, '#FFFFFF'); m.box(fx, 3.4, z0 + 10.1, 0.05, 0.3, 0.55, '#FFFFFF'); m.box(fx, 3.05, z0 + 10.1, 0.05, 0.3, 0.55, '#FFFFFF'); m.box(fx, 3.22, z0 + 10.35, 0.05, 0.6, 0.2, '#FFFFFF');
      }
      // low hedges along the sides with no road
      for (const [dx, dz, side] of [[0, -1, 'S'], [0, 1, 'N'], [-1, 0, 'W'], [1, 0, 'E']]) {
        let paved = false;
        for (let i = 0; i < 2; i++) { const kx = dx === 0 ? b.gx + i : (dx < 0 ? b.gx - 1 : b.gx + 2), kz = dz === 0 ? b.gz + i : (dz < 0 ? b.gz - 1 : b.gz + 2); if (kindAt(kx, kz)) paved = true; }
        if (paved || open[side].length) continue;
        const hx = dx === 0 ? (x0 + x1) / 2 : (dx < 0 ? x0 + 0.5 : x1 - 0.5), hzz = dz === 0 ? (z0 + z1) / 2 : (dz < 0 ? z0 + 0.5 : z1 - 0.5);
        m.box(hx, 0, hzz, dx === 0 ? 17 : 0.8, 0.9, dz === 0 ? 17 : 0.8, '#5E9445');
      }
    }
  }
  // runway blocks that are not (yet) part of a usable runway
  const inRwy = new Set(S.objects.filter(o => o.type === 'runway' && o.cellKeys).flatMap(o => o.cellKeys));
  const rwSet = new Set((S.blocks || []).filter(b => b.k === 'runway').map(b => b.gx + ',' + b.gz));
  for (const b of S.blocks || []) if (b.k === 'runway' && !inRwy.has(b.gx + ',' + b.gz)) {
    const x = b.gx * 10, z = b.gz * 10 + 5;
    const horiz = rwSet.has((b.gx - 1) + ',' + b.gz) || rwSet.has((b.gx + 1) + ',' + b.gz) || !(rwSet.has(b.gx + ',' + (b.gz - 1)) || rwSet.has(b.gx + ',' + (b.gz + 1)));
    const rw = RWY_W[b.wd || 2] / 2;
    const hw = horiz ? 5 : rw, hd = horiz ? rw : 5;
    m.flat([[x - hw, z - hd], [x + hw, z - hd], [x + hw, z + hd], [x - hw, z + hd]], Y.rwy, PAL.rwy, -1);
    if (horiz) seg({ x: x - 2.5, z }, { x: x + 2.5, z }, 0.35, Y.rwy + 0.01, PAL.white); else seg({ x, z: z - 2.5 }, { x, z: z + 2.5 }, 0.35, Y.rwy + 0.01, PAL.white);
  }
  for (const o of S.objects) if (o.type === 'taxiway') {
    const tk = Math.max(1, o.w / 5);   // update 20: centreline scales with the taxiway width
    const L = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z), ux = (o.b.x - o.a.x) / L, uz = (o.b.z - o.a.z) / L, px = -uz, pz = ux;
    if (o.parent) {
      seg(o.a, o.b, 0.35 * tk, Y.twy + 0.015, PAL.yellow);
      for (const p of [o.a, o.b]) m.disc(p.x, p.z, 0.18 * tk, Y.twy + 0.016, PAL.yellow, 8, -1);
      if (!rough) for (let t = 4; t < L - 2; t += 10) for (const s of [-1, 1]) m.box(o.a.x + ux * t + px * s * (o.w / 2 + 0.5), 0, o.a.z + uz * t + pz * s * (o.w / 2 + 0.5), 0.25, 0.45, 0.25, '#3A7BFF', { emi: 1.6 });
      continue;
    }
    // update 27: centreline stops short of a turn / T and curves in (arcs below); lights only on closed outer edges
    const cl = TI.centre(o);
    if (cl.t1 - cl.t0 > 0.05) seg({ x: o.a.x + ux * cl.t0, z: o.a.z + uz * cl.t0 }, { x: o.a.x + ux * cl.t1, z: o.a.z + uz * cl.t1 }, 0.35 * tk, Y.twy + 0.015, PAL.yellow);
    for (const [p, on] of [[o.a, cl.capA], [o.b, cl.capB]]) if (on) m.disc(p.x, p.z, 0.18 * tk, Y.twy + 0.016, PAL.yellow, 8, -1);
    if (!rough) for (const side of [-1, 1]) { const iv = TI.edge(o, side); if (!iv) continue; for (let t = 5; t < L; t += 10) if (t - 0.5 >= iv.t0 && t + 0.5 <= iv.t1) m.box(o.a.x + ux * t + px * side * (o.w / 2 + 0.5), 0, o.a.z + uz * t + pz * side * (o.w / 2 + 0.5), 0.25, 0.45, 0.25, '#3A7BFF', { emi: 1.6 }); }
  }
  for (const A of TI.leads) arcLine(m, A.c, A.r, A.a0, A.da, 0.35 * A.tk, Y.twy + 0.015, PAL.yellow, -1);
  // hold-short lines: 2 dashed (runway side) + 2 solid (taxiway side)
  for (const h of S.holds || []) {
    const px = -h.uz, pz = h.ux, half = h.w / 2 + 0.4, hk = Math.max(1, h.w / 5);
    const line = (off, dashed) => {
      const cx = h.x + h.ux * off, cz = h.z + h.uz * off;
      if (!dashed) { m.strip(cx - px * half, cz - pz * half, cx + px * half, cz + pz * half, 0.25 * hk, Y.twy + 0.02, PAL.yellow, -1); return; }
      for (let t = -half; t < half; t += 1.3 * hk) { const t2 = Math.min(half, t + 0.75 * hk); m.strip(cx + px * t, cz + pz * t, cx + px * t2, cz + pz * t2, 0.25 * hk, Y.twy + 0.02, PAL.yellow, -1); }
    };
    line(0, true); line(0.55 * hk, true); line(1.15 * hk, false); line(1.7 * hk, false);
  }
  for (const sg of S.signs || []) {
    const w = signWidth(sg), c = Math.cos(sg.yaw), sn = Math.sin(sg.yaw);
    // update 27: low, compact airfield signs (about half the old size): short legs, slim panel
    for (const o of [-w / 2 + 0.14, w / 2 - 0.14]) m.box(sg.x + c * o, 0, sg.z - sn * o, 0.1, 0.4, 0.1, '#444');
    m.box(sg.x, 0.3, sg.z, w + 0.08, 0.68, 0.16, '#2B2B2B', { ry: sg.yaw });
  }
  // runways
  for (const r of S.objects) if (r.type === 'runway') {
    const L = rwyLen(r), ux = (r.b.x - r.a.x) / L, uz = (r.b.z - r.a.z) / L, px = -uz, pz = ux;
    if (rough) { roughStrip(m, S, r, L, ux, uz, px, pz, Y.rwy); continue; }
    if (r.gravel) { gravelStrip(m, r, L, ux, uz, px, pz, Y.rwy); continue; }   // update 10: the starter strip is gravel until it is paved
    seg(r.a, r.b, r.w + 2, Y.rwy - 0.005, C.shoulder);
    seg(r.a, r.b, r.w, Y.rwy, PAL.rwy);
    const at = (t, off) => ({ x: r.a.x + ux * t + px * off, z: r.a.z + uz * t + pz * off });
    const K = r.w / 9, KL = Math.sqrt(K);   // update 20: markings and lights scale with the runway width (sized for 9 before)
    // edge lines
    for (const s of [-1, 1]) { const a = at(1, s * (r.w / 2 - 0.5 * K)), b = at(L - 1, s * (r.w / 2 - 0.5 * K)); m.strip(a.x, a.z, b.x, b.z, 0.3 * K, Y.rwy + 0.01, PAL.white, 0.4); }
    // centerline dashes
    for (let t = 20; t < L - 20; t += 9 * K) seg(at(t, 0), at(t + 4.5 * K, 0), 0.35 * K, Y.rwy + 0.01, PAL.white);
    // threshold piano keys, numbers, aiming points
    for (const E of rwyEnds(r)) {
      const fromA = E.key === 'a';
      const T = (t, off) => fromA ? at(t, off) : at(L - t, -off);
      const nk = Math.max(3, Math.floor(r.w / (1.6 * K)));
      for (let k = 0; k < nk; k++) { const off = -r.w / 2 + 0.9 * K + k * (r.w - 1.8 * K) / (nk - 1); seg(T(1.2, off), T(1.2 + 5.3 * K, off), 0.55 * K, Y.rwy + 0.01, PAL.white); }
      paintNumber(m, E.num, (lx, lz) => { const p = T((1.8 + 6.2 * K) + lz * 0.8 * K, lx * 0.55 * K); return [p.x, p.z]; }, Y.rwy + 0.01, PAL.white);
      for (const s of [-1, 1]) seg(T(20 * K, s * 1.8 * K), T(26 * K, s * 1.8 * K), 0.9 * K, Y.rwy + 0.01, PAL.white);
      // approach lights + ILS antenna if equipped
      // approach light system: centreline bars + a crossbar (longer with an ILS)
      const hasAL = (r.ils && r.ils[E.key]) || (r.apl && r.apl[E.key]);   // update 10: approach lights + PAPI are bought, ILS includes them
      const nAL = r.ils && r.ils[E.key] ? 9 : 4;
      if (hasAL) for (let k = 1; k <= nAL; k++) for (const o of [-0.9, 0, 0.9]) { const p = T(-k * 4 * K, o * K); m.box(p.x, 0, p.z, 0.35 * KL, 0.5 * KL, 0.35 * KL, '#FFF3C4', { emi: 1.8 }); }
      if (hasAL) for (let o = -5; o <= 5; o += 1.25) { const p = T(-12 * K, o * K); m.box(p.x, 0, p.z, 0.35 * KL, 0.5 * KL, 0.35 * KL, '#FFF3C4', { emi: 1.8 }); }
      // runway end lights (red, seen from the far end)
      for (let k = 0; k < 5; k++) { const p = T(0.9, -r.w / 2 + 0.5 + k * (r.w - 1) / 4); m.box(p.x, 0, p.z, 0.3 * KL, 0.35 * KL, 0.3 * KL, '#FF3B30', { emi: 1.8 }); }
      // PAPI on the left of every runway end (2 red / 2 white when on glide path), set back and spaced to the runway's width
      if (hasAL) for (let k = 0; k < 4; k++) { const q = T(22 * K, -(r.w / 2 + 2 * K + k * 0.9 * K)); m.box(q.x, 0, q.z, 0.6 * KL, 0.5 * KL, 0.4 * KL, k < 2 ? '#FF5040' : '#FFFFFF', { emi: 1.6 }); }
      if (r.ils && r.ils[E.key]) {
        const g = T(14 * K, r.w / 2 + 6);
        m.box(g.x, 0, g.z, 1.4, 1.2, 1.4, '#E2E2DE'); m.box(g.x, 1.2, g.z, 0.25, 3.2, 0.25, PAL.white); m.box(g.x, 3.6, g.z, 0.5, 1.2, 0.5, PAL.red);
        const loc = T(-8, 0);
        for (let k = -3; k <= 3; k++) { const q = { x: loc.x + px * k * 0.9, z: loc.z + pz * k * 0.9 }; m.box(q.x, 0, q.z, 0.2, 1.6, 0.2, '#D5D5D0'); }

      }
      // threshold lights (green/red)
      for (let k = 0; k < 7; k++) { const p = T(0.2, -r.w / 2 + k * r.w / 6); m.box(p.x, 0, p.z, 0.3 * KL, 0.35 * KL, 0.3 * KL, '#3CFF7A', { emi: 1.8 }); }
    }
    // white edge lights
    for (let t = 3; t < L - 2; t += 10) for (const s of [-1, 1]) { const p = at(t, s * (r.w / 2 + 0.8 * KL)); m.box(p.x, 0, p.z, 0.28 * KL, 0.5 * KL, 0.28 * KL, '#FFF7DA', { emi: 1.6 }); }
  }
  return m;
}

// update 10: a mown, gravelled strip: pale gravel, worn wheel tracks, a few cones and faded dashes (no lights, no keys)
function gravelStrip(m, r, L, ux, uz, px, pz, y) {
  const at = (t, off) => ({ x: r.a.x + ux * t + px * off, z: r.a.z + uz * t + pz * off });
  const h = (i) => { const v = Math.sin(i * 91.7 + r.a.x * 2.3) * 43758.5453; return v - Math.floor(v); };
  m.strip(r.a.x, r.a.z, r.b.x, r.b.z, r.w + 2.2, y - 0.006, '#86A04A', -1);
  m.strip(r.a.x, r.a.z, r.b.x, r.b.z, r.w, y, '#BDAA83', -1);
  for (const s of [-1, 1]) { const a = at(2, s * r.w * 0.22), b = at(L - 2, s * r.w * 0.22); m.strip(a.x, a.z, b.x, b.z, 0.9, y + 0.004, '#A99668', -1); }
  for (let i = 0; i < L / 6; i++) { const p = at(h(i) * L, (h(i + 40) - 0.5) * r.w * 0.8); m.disc(p.x, p.z, 0.8 + h(i + 80) * 1.2, y + 0.006, '#C9B88F', 7, -1); }
  for (let t = 24; t < L - 24; t += 14) { const a = at(t, 0), b = at(t + 4, 0); m.strip(a.x, a.z, b.x, b.z, 0.4, y + 0.008, '#EDE6D2', -1); }
  for (const t of [3, L - 3]) for (const s of [-1, 1]) { const p = at(t, s * (r.w / 2 - 0.6)); m.box(p.x, 0, p.z, 0.5, 0.9, 0.5, '#F08A2C'); }
  for (let t = 10; t < L - 6; t += 22) for (const s of [-1, 1]) { const p = at(t, s * (r.w / 2 + 0.5)); m.box(p.x, 0, p.z, 0.22, 0.4, 0.22, '#F5F0DC'); }
}

// update 6: the beat-up dirt strip (potholes, weeds, debris piles at the repair spots)
function roughStrip(m, S, r, L, ux, uz, px, pz, y) {
  const at = (t, off) => ({ x: r.a.x + ux * t + px * off, z: r.a.z + uz * t + pz * off });
  const h = (i) => { const v = Math.sin(i * 127.1 + r.a.x * 3.7) * 43758.5453; return v - Math.floor(v); };
  m.strip(r.a.x, r.a.z, r.b.x, r.b.z, r.w + 2.5, y - 0.006, '#7C8F45', -1);
  m.strip(r.a.x, r.a.z, r.b.x, r.b.z, r.w, y, '#9C7B55', -1);
  // tyre ruts
  for (const s of [-1.6, 1.6]) m.strip(at(2, s).x, at(2, s).z, at(L - 2, s).x, at(L - 2, s).z, 0.7, y + 0.004, '#86683F', -1);
  // grass patches and potholes on the surface
  for (let i = 0; i < Math.floor(L / 3); i++) {
    const t = h(i) * L, off = (h(i + 50) - 0.5) * (r.w - 1);
    const p = at(t, off);
    if (h(i + 99) < 0.55) m.disc(p.x, p.z, 0.7 + h(i + 7) * 1.4, y + 0.008, h(i + 3) < 0.5 ? '#7FA04A' : '#6E9440', 8, -1);
    else m.disc(p.x, p.z, 0.45 + h(i + 9) * 0.6, y + 0.01, '#4E3B26', 8, -1);
  }
  // weeds along the edges
  for (let t = 2; t < L; t += 3.2) for (const s of [-1, 1]) {
    const k = Math.floor(t * 7 + s * 3); if (h(k) < 0.35) continue;
    const p = at(t + h(k + 1) * 2, s * (r.w / 2 + 0.4 + h(k + 2)));
    m.cone(p.x, 0, p.z, 0.6 + h(k + 3) * 0.6, 0.6 + h(k + 4) * 0.9, h(k + 5) < 0.5 ? '#5E8F34' : '#7DA846', { seg: 5 });
  }
  // repair spots: debris + a big pothole before, a fresh patch after
  for (const sp of (S.intro && S.intro.spots) || []) {
    if (sp.done) { m.disc(sp.x, sp.z, 2.6, y + 0.012, '#6F6A63', 12, -1); m.disc(sp.x, sp.z, 2.0, y + 0.014, '#7A756D', 12, -1); continue; }
    m.disc(sp.x, sp.z, 2.2, y + 0.012, '#3E2E1C', 12, -1);
    m.disc(sp.x + 0.5, sp.z - 0.3, 1.3, y + 0.016, '#2E2216', 10, -1);
    m.box(sp.x - 1.8, 0, sp.z + 1.2, 1.1, 0.7, 0.9, '#8A8780', { ry: 0.4 });
    m.box(sp.x + 1.6, 0, sp.z - 1.4, 0.8, 0.5, 0.7, '#9C978E', { ry: 1.1 });
    m.cyl(sp.x + 2.2, 0.35, sp.z + 1.0, 1.3, 0.45, '#2A2A2E', { axis: 'x', seg: 10 });
    m.box(sp.x - 0.8, 0, sp.z - 1.9, 3.2, 0.25, 0.3, '#7A5232', { ry: 0.7 });
    m.cone(sp.x - 2.4, 0, sp.z - 0.6, 0.9, 1.4, '#6E9A3A', { seg: 5 });
  }
}

function buildSnow(S) {
  const m = new MB();
  for (const r of S.objects) if (r.type === 'runway' && r.snow) {
    const n = r.snow.length;
    for (let i = 0; i < n; i++) {
      const d = r.snow[i]; if (d < 0.05) continue;
      const a = { x: r.a.x + (r.b.x - r.a.x) * i / n, z: r.a.z + (r.b.z - r.a.z) * i / n }, b = { x: r.a.x + (r.b.x - r.a.x) * (i + 1) / n, z: r.a.z + (r.b.z - r.a.z) * (i + 1) / n };
      m.strip(a.x, a.z, b.x, b.z, r.w * Math.min(1, 0.4 + d), 0.115, mix(PAL.rwy, '#F4F7FB', Math.min(1, d * 1.6)), -1);
    }
  }
  return m;
}

const hexRGB = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
export function signWidth(sg) { return 0.4 + 0.42 * sg.text.replace('|', '').length; }   // update 27: about half the old width
function buildSigns(S) {
  const signs = S.signs || [];
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 1024;
  const g = cv.getContext('2d');
  g.fillStyle = '#3A3A3A'; g.fillRect(0, 0, 256, 64);           // slot 0: plain sign back
  const slots = new Map(); let next = 1;
  const font = (px) => `900 ${px}px "Arial Rounded MT Bold", Arial, sans-serif`;
  const slotFor = (sg) => {
    const key = sg.style + ':' + sg.text;
    if (slots.has(key)) return slots.get(key);
    if (next >= 64) return 0;
    const i = next++, x0 = (i % 4) * 256, y0 = Math.floor(i / 4) * 64;
    const W = 256, H = 64; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (sg.style === 'rwy') { g.fillStyle = '#C8202A'; g.fillRect(x0, y0, W, H); g.fillStyle = '#FFFFFF'; g.font = font(40); g.fillText(sg.text, x0 + W / 2, y0 + H / 2 + 2); }
    else if (sg.style === 'loc') { g.fillStyle = '#111'; g.fillRect(x0, y0, W, H); g.strokeStyle = '#F2C230'; g.lineWidth = 6; g.strokeRect(x0 + 6, y0 + 6, W - 12, H - 12); g.fillStyle = '#F2C230'; g.font = font(42); g.fillText(sg.text, x0 + W / 2, y0 + H / 2 + 2); }
    else {
      const [loc, dir] = sg.text.split('|'); const n = loc.length + dir.length, split = Math.round(W * loc.length / n);
      g.fillStyle = '#111'; g.fillRect(x0, y0, split, H); g.strokeStyle = '#F2C230'; g.lineWidth = 5; g.strokeRect(x0 + 5, y0 + 5, split - 10, H - 10);
      g.fillStyle = '#F2C230'; g.font = font(40); g.fillText(loc, x0 + split / 2, y0 + H / 2 + 2);
      g.fillStyle = '#F2C230'; g.fillRect(x0 + split, y0, W - split, H); g.fillStyle = '#111'; g.fillText(dir, x0 + split + (W - split) / 2, y0 + H / 2 + 2);
    }
    slots.set(key, i); return i;
  };
  const pos = [], uv = [], nrm = [];
  const quad = (pts, slot, n, flip) => {
    const x0 = (slot % 4) / 4, y0 = Math.floor(slot / 4) / 16, x1 = x0 + 0.25 - 0.002, y1 = y0 + 1 / 16 - 0.002;
    const U = flip ? [[x1, y1], [x0, y1], [x0, y0], [x1, y0]] : [[x0, y1], [x1, y1], [x1, y0], [x0, y0]];
    for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...pts[i]); uv.push(...U[i]); nrm.push(...n); }
  };
  for (const sg of signs) {
    const slot = slotFor(sg), w = signWidth(sg), c = Math.cos(sg.yaw), sn = Math.sin(sg.yaw);
    const ax = c, az = -sn, nx = sn, nz = c, y0 = 0.34, y1 = 0.94, d = 0.09;   // update 27: half-height panel close to the ground
    const P = (o, y, side) => [sg.x + ax * o + nx * d * side, y, sg.z + az * o + nz * d * side];
    quad([P(-w / 2, y0, 1), P(w / 2, y0, 1), P(w / 2, y1, 1), P(-w / 2, y1, 1)], slot, [nx, 0, nz], false);
    quad([P(w / 2, y0, -1), P(-w / 2, y0, -1), P(-w / 2, y1, -1), P(w / 2, y1, -1)], 0, [-nx, 0, -nz], false);
  }
  return { pos, uv, nrm, canvas: cv };
}

// update 26: the people mover's guideway from the edge portal to the station (the part inside the station is in its model):
// a beam on T-pylons every ~14 units, and a portal with a blue line sign where it leaves the map
function guidewayMesh(T) {
  const m = new MB(), y = 5.6, pts = T.pts, end = T.L[pts.length - 2];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.z - a.z); if (L < 0.01) continue;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    m.box(mx, y, mz, 2.9, 0.6, L + 0.4, '#B7BEC6', { ry: yaw });
    m.box(mx, y + 0.6, mz, 2.2, 0.06, L + 0.4, '#8C949C', { ry: yaw });
    for (const sd of [-1.5, 1.5]) m.box(mx + Math.cos(yaw) * sd, y + 0.6, mz - Math.sin(yaw) * sd, 0.12, 0.5, L + 0.4, '#D9DDE2', { ry: yaw });
  }
  for (let d = 8; d < end - 3; d += 14) {
    const p = trackAt(T, d);
    m.box(p.x, 0, p.z, 1.1, y - 0.6, 1.1, '#C9CDD2', { ry: p.yaw });
    m.box(p.x, y - 0.7, p.z, 3.4, 0.7, 1.4, '#B7BEC6', { ry: p.yaw });
    m.box(p.x, 0, p.z, 1.8, 0.3, 1.8, '#9AA0A6', { ry: p.yaw });
  }
  const p0 = trackAt(T, 0);
  m.setBase(trs(p0.x, 0, p0.z, p0.yaw));
  for (const x of [-2.6, 2.6]) m.box(x, 0, 0, 1.2, 9.2, 2.4, '#A9B0B8');
  m.box(0, 8.4, 0, 6.4, 1.6, 2.6, '#A9B0B8');
  m.box(0, 8.6, 1.32, 5.4, 0.9, 0.06, '#2F6FD0', { emi: 0.6 }); m.box(0, 8.85, 1.36, 4.4, 0.35, 0.03, PAL.white, { emi: 0.6 });
  m.box(0, 0, -0.3, 4.0, 8.4, 1.4, '#1E2126');
  m.box(0, y, 0.6, 2.9, 0.6, 2.6, '#B7BEC6');
  m.setBase(null);
  return m;
}

function ringMesh(col, r0 = 1.5, r1 = 2.0) {
  const m = new MB();
  const n = 20;
  for (let i = 0; i < n; i++) {
    const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
    m.flat([[Math.cos(a0) * r0, Math.sin(a0) * r0], [Math.cos(a0) * r1, Math.sin(a0) * r1], [Math.cos(a1) * r1, Math.sin(a1) * r1], [Math.cos(a1) * r0, Math.sin(a1) * r0]], 0.16, col, 0.6);
  }
  return m;
}

// ---------------------------------------------------------------- world view
export class World3D {
  constructor(R) {
    this.R = R;
    this.cache = new Map();
    this.terrain = R.mesh(buildTerrain());
    this.city = R.mesh(buildCity());
    this.layoutKey = null; this.landKey = null; this.snowKey = null;
    this.flash = 0;
  }
  get(key, fn) { let m = this.cache.get(key); if (!m) { m = this.R.mesh(fn()); this.cache.set(key, m); } return m; }
  sync(S) {
    const lk = S.code + ':' + S.ver.layout;
    if (lk !== this.layoutKey) {
      this.layoutKey = lk;
      const pm = buildPavement(S);
      this.glows = [...pm.glows.entries()].map(([col, arr]) => ({ col: hexRGB(col), data: new Float32Array(arr) }));
      if (this.pave) this.R.updateMesh(this.pave, pm); else this.pave = this.R.mesh(pm);
      const sg = buildSigns(S); this.R.setSigns(sg.pos, sg.uv, sg.nrm, sg.canvas);
    }
    const ld = S.code + ':' + S.ver.land + ':' + hwyRow(S) + ':' + (S.ls && S.ls.spur ? S.ls.spur.gx : '') + ':' + (S.blocks || []).reduce((a, b) => a + (b.spur ? 1 : 0), 0);
    if (ld !== this.landKey) { this.landKey = ld; if (this.land) this.R.updateMesh(this.land, buildLand(S)); else this.land = this.R.mesh(buildLand(S)); }
    const sk = S.objects.filter(o => o.type === 'runway').map(r => r.snow.map(v => Math.round(v * 8)).join('')).join('|');
    if (sk !== this.snowKey) { this.snowKey = sk; if (this.snow) this.R.updateMesh(this.snow, buildSnow(S)); else this.snow = this.R.mesh(buildSnow(S)); }
  }

  frame(S, cam, time, ui) {
    this._cam = cam;   // update 28: avatars behind buildings get an x-ray silhouette
    this.sync(S);
    const items = [];
    const I = trs();
    this._low = !!(ui.g && ui.g.settings && ui.g.settings.gfx === 'low');
    items.push({ mesh: this.terrain, m: I, shadow: false, blanket: true });   // update 29: blanket = takes the light winter snow
    items.push({ mesh: this.city, m: I, shadow: false, blanket: true });
    {   // update 15: the skyline grows with the airport (Low graphics stops at the first step to stay cheap)
      const low = !!(ui.g && ui.g.settings && ui.g.settings.gfx === 'low');
      const tier = Math.min(skylineTier(S.level), low ? 1 : 3);
      for (let t = 1; t <= tier; t++) items.push({ mesh: this.get('cityx' + t, () => buildCityExtra(t)), m: I, shadow: false, blanket: true });
    }
    items.push({ mesh: this.land, m: I, blanket: true });
    items.push({ mesh: this.pave, m: I, shadow: false });
    items.push({ mesh: this.snow, m: I, shadow: false });
    // buildings
    for (const b of S.objects) if (b.type === 'building') {
      const sel = ui.highlight === b.id;
      const wn = worn(S, b);
      const tr = b.kind === 'weatherstation' ? Math.max(1, Math.min(3, Math.round(b.tier || 1))) : 0;
      const bk = 'b:' + b.kind + (wn ? ':worn' : '') + (tr ? ':t' + tr : '');
      items.push({ mesh: this.get(bk, () => buildingMeshLit(bk, () => buildingMesh(b.kind, wn, tr || 1))), m: trs(b.x, 0, b.z, b.yaw), over: sel ? [1, 0.85, 0.3, 0.25] : null, blanket: true });
    }
    // update 26: the people mover's elevated spur to the map edge (one cached mesh per station) and its train, off the shared clock
    {
      const low = !!(ui.g && ui.g.settings && ui.g.settings.gfx === 'low');
      for (const b of S.objects) if (b.type === 'building' && b.kind === 'subway') {
        let T = null; try { T = subwayTrack(b, S); } catch (e) { T = null; }
        if (!T) continue;
        const gk = 'guide:' + b.id + ':' + T.pts.map(p => p.x.toFixed(1) + ',' + p.z.toFixed(1)).join(';');
        items.push({ mesh: this.get(gk, () => guidewayMesh(T)), m: I });
        const st = trainState(S, b); if (st.head === null) continue;
        const n = low ? 2 : TRAIN.cars;
        for (let k = 0; k < n; k++) {
          const d = st.head - TRAIN.carLen / 2 - k * (TRAIN.carLen + TRAIN.gap);
          if (d < TRAIN.carLen / 2) continue;   // still inside the portal
          const p = trackAt(T, d);
          items.push({ mesh: this.get('traincar', () => trainCarMesh()), m: trs(p.x, 6.2, p.z, p.yaw) });
        }
      }
    }

    // update 33: helicopters (Helipad), catering trucks (Catering Kitchen), shuttle buses (Long-Term Parking), & light Holiday Rush decor
    if (S.u33) {
      const now = S.simTime || 0;
      // 1) Helicopters visiting Helipad
      for (const h of S.u33.helis || []) {
        const dur = Math.max(1, h.tEnd - h.t0), u = (now - h.t0) / dur;
        if (u < 0 || u > 1) continue;
        let dist = 0, alt = 0.35, yaw = h.ang + Math.PI;
        if (u < 0.35) { const t = u / 0.35, s = 1 - t; dist = s * s * 95; alt = 0.35 + s * 24; }
        else if (u > 0.7) { const t = (u - 0.7) / 0.3; dist = t * t * 95; alt = 0.35 + t * 26; yaw = h.ang; }
        const hx = h.x + Math.cos(h.ang) * dist, hz = h.z + Math.sin(h.ang) * dist;
        const hk = 'u33heli:' + h.kind;
        items.push({
          mesh: this.get(hk, () => {
            const mb = new MB();
            const col = h.kind === 'medevac' ? '#D63E38' : h.kind === 'news' ? '#2F78C8' : '#E5A823';
            mb.box(0, 0.9, 0, 1.8, 1.4, 3.6, col);
            mb.box(0, 1.2, 1.3, 1.5, 0.8, 1.1, '#9CC8E8', { emi: 0.4 });
            mb.box(0, 1.1, -3.2, 0.45, 0.45, 3.2, col);
            mb.box(0, 1.5, -4.6, 0.14, 1.0, 0.6, '#FFFFFF');
            for (const sx of [-0.9, 0.9]) mb.box(sx, 0.12, 0, 0.14, 0.14, 3.2, '#3A3D42');
            mb.cyl(0, 1.7, 0, 0.12, 0.45, '#3A3D42', { seg: 6 });
            mb.box(0, 2.15, 0, 6.2, 0.06, 0.25, '#2A2D32');
            mb.box(0, 2.15, 0, 0.25, 0.06, 6.2, '#2A2D32');
            return mb;
          }),
          m: trs(hx, alt, hz, yaw),
        });
      }
      // 2) Catering trucks driving to parked jets
      for (const ct of S.u33.caters || []) {
        const dur = Math.max(1, ct.tEnd - ct.t0), u = (now - ct.t0) / dur;
        if (u < 0 || u > 1) continue;
        const p = u < 0.35 ? u / 0.35 : u > 0.65 ? 1 - (u - 0.65) / 0.35 : 1;
        const cx = ct.sx + (ct.tx - ct.sx) * p, cz = ct.sz + (ct.tz - ct.sz) * p;
        const yaw = Math.atan2(ct.tx - ct.sx, ct.tz - ct.sz) + (u > 0.65 ? Math.PI : 0);
        items.push({
          mesh: this.get('u33cater', () => {
            const mb = new MB();
            mb.box(0, 0.6, -0.4, 2.1, 2.0, 4.2, '#F4F6F8');
            mb.box(0, 1.4, -0.4, 2.14, 0.45, 4.24, '#F08A2C');
            mb.box(0, 0.5, 2.1, 1.9, 1.5, 1.4, '#FFFFFF');
            mb.box(0, 1.1, 2.82, 1.6, 0.6, 0.08, '#9CC8E8', { emi: 0.3 });
            return mb;
          }),
          m: trs(cx, 0.1, cz, yaw),
        });
      }
      // 3) Shuttle buses driving along fixed roads between Long-Term Parking and terminals
      for (const sh of S.u33.shuttles || []) {
        const pts = sh.pts; if (!pts || pts.length < 2) continue;
        const dur = Math.max(1, sh.tEnd - sh.t0), u = (now - sh.t0) / dur;
        if (u < 0 || u > 1) continue;
        const trip = u < 0.5 ? u * 2 : (1 - u) * 2;
        let tot = 0; for (let i = 1; i < pts.length; i++) tot += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        let d = trip * tot, seg = 1;
        while (seg < pts.length - 1 && d > Math.hypot(pts[seg].x - pts[seg - 1].x, pts[seg].z - pts[seg - 1].z)) {
          d -= Math.hypot(pts[seg].x - pts[seg - 1].x, pts[seg].z - pts[seg - 1].z); seg++;
        }
        const a = pts[seg - 1], b = pts[seg], len = Math.hypot(b.x - a.x, b.z - a.z) || 1, f = Math.min(1, d / len);
        const sx = a.x + (b.x - a.x) * f, sz = a.z + (b.z - a.z) * f;
        const yaw = Math.atan2(b.x - a.x, b.z - a.z) + (u >= 0.5 ? Math.PI : 0);
        items.push({
          mesh: this.get('u33shuttle', () => {
            const mb = new MB();
            mb.box(0, 0.55, 0, 2.3, 2.1, 6.2, '#FFFFFF');
            mb.box(0, 0.85, 0, 2.34, 0.55, 6.24, '#2F6FD0');
            mb.box(0, 1.55, 0, 2.36, 0.65, 5.2, '#9CC8E8', { emi: 0.45 });
            return mb;
          }),
          m: trs(sx, 0.1, sz, yaw),
        });
      }
      // 4) Late-December Holiday Rush light decorations (small festive evergreens near terminals & Pilot Shack — no music)
      if (isHolidayRush(S)) {
        for (const b of S.objects) {
          if (b.type !== 'building' || !['shack', 'regional', 'commuter', 'mainline', 'hub'].includes(b.kind)) continue;
          const co = Math.cos(b.yaw), si = Math.sin(b.yaw);
          for (const side of [-1, 1]) {
            const lx = side * (b.w / 2 + 2.2), lz = -b.d / 2 - 2.0;
            const wx = b.x + lx * co + lz * si, wz = b.z - lx * si + lz * co;
            items.push({
              mesh: this.get('u33holtree', () => {
                const mb = new MB();
                mb.cyl(0, 0, 0, 0.3, 1.0, '#6E4A2A', { seg: 6 });
                mb.cone(0, 0.9, 0, 1.7, 2.4, '#2D6B3B', { seg: 7 });
                mb.cone(0, 2.4, 0, 1.2, 2.0, '#347A44', { seg: 7 });
                mb.sph(0, 4.5, 0, 0.32, 0.32, 0.32, '#FFD95A', { emi: 1.4 });
                mb.sph(0.9, 1.6, 0.5, 0.2, 0.2, 0.2, '#FF4A4A', { emi: 1.2 });
                mb.sph(-0.8, 2.2, -0.4, 0.2, 0.2, 0.2, '#4AA8FF', { emi: 1.2 });
                return mb;
              }),
              m: trs(wx, 0, wz, 0),
            });
          }
        }
      }
    }

    // rotating airport beacon on every tower (update 29: the classic drum, green lens and clear lens back to back, ~12 rpm; its
    // flashes and beams are glow sprites in particles(), so it reads at dusk, at night and in the murk)
    const beacon = this.get('beacon29', () => beaconMesh());
    for (const b of S.objects) if (b.type === 'building' && b.kind === 'tower') items.push({ mesh: beacon, m: mul(trs(b.x, 0, b.z, b.yaw), trs(1.4, 24.05, -0.5, time * 1.3)), shadow: false });
    // runway hazards
    for (const r of S.objects) if (r.type === 'runway' && r.hazard) {
      if (r.hazard.kind === 'fod') items.push({ mesh: this.get('fod', () => { const m = new MB(); m.box(0, 0, 0, 1.2, 0.3, 0.6, '#6B6F75', { ry: 0.4 }); m.box(1.4, 0, 0.8, 0.5, 0.25, 0.9, '#8A5A3A', { ry: 1.1 }); m.box(-1, 0, 1, 0.7, 0.2, 0.4, '#9AA0A6'); return m; }), m: trs(r.hazard.x, 0.1, r.hazard.z) });
      else for (let i = 0; i < 9; i++) { const a = i * 2.1, hop = Math.max(0, Math.sin(time * 5 + i)) * 0.5; items.push({ mesh: this.get('bird', () => { const m = new MB(); m.sph(0, 0.35, 0, 0.6, 0.5, 0.9, '#E8E8E8', { lo: true }); m.sph(0, 0.7, 0.4, 0.4, 0.4, 0.4, '#555', { lo: true }); m.box(0, 0.4, 0, 1.6, 0.06, 0.4, '#CFCFCF'); return m; }), m: trs(r.hazard.x + Math.cos(a) * (2 + i % 3), hop, r.hazard.z + Math.sin(a) * (2 + i % 2), a), shadow: false }); }
    }
    // windsock
    const w = WX.current(S);
    const ws = this.get('sockpole', () => { const m = new MB(); m.cyl(0, 0, 0, 0.3, 6, PAL.white, { seg: 6 }); m.box(0, 0, 0, 1.2, 0.3, 1.2, '#888'); return m; });
    const sock = this.get('sock', () => { const m = new MB(); for (let i = 0; i < 4; i++) m.cyl(0, 0, i * 1.1, 1.4 - i * 0.22, 1.1, i % 2 ? PAL.white : PAL.orange, { axis: 'z', seg: 10, top: (1.4 - (i + 1) * 0.22) / (1.4 - i * 0.22) }); return m; });
    const sp = { x: -84, z: -56 };
    items.push({ mesh: ws, m: trs(sp.x, 0, sp.z) });
    const blowTo = (w.windDir + 180) * Math.PI / 180;
    const droop = Math.max(0, 1 - w.windKt / 18) * 0.9;
    const flap = Math.sin(time * 6) * 0.05 * Math.min(1, w.windKt / 10);
    items.push({ mesh: sock, m: trs(sp.x, 5.6, sp.z, Math.atan2(Math.sin(blowTo), -Math.cos(blowTo)) + flap, droop, 0) });
    // vehicles
    for (const v of S.vehicles) {
      const sel = ui.highlight === v.id;
      items.push({ mesh: this.get('v:' + v.type, () => vehicleMesh(v.type)), m: trs(v.x, 0, v.z, v.yaw, 0, 0, VEH_SCALE, VEH_SCALE, VEH_SCALE), over: sel ? [1, 1, 0.6, 0.3] : null });
    }
    // aircraft
    for (const f of S.flights) {
      const acc = f.airline ? AIRLINES[f.airline].color : f.cargo ? '#E8731C' : GA_ACCENTS[hashStr(f.call) % GA_ACCENTS.length];   // update 26: FreightLine orange
      const mk = f.biz ? 'biz' : f.cargo ? (f.cls === 'jet' ? 'cargoJ' : 'cargoR') : f.cls;   // update 25: business jets have their own model; update 26: freighters
      const key = 'p:' + mk + ':' + acc;
      const sel = ui.highlight === f.id;
      const PS = planeScale(mk);   // update 20: per-class scale
      items.push({ mesh: this.get(key, () => planeMesh(mk, acc)), m: trs(f.x, f.y || 0, f.z, f.yaw, -(f.pitch || 0), f.roll || 0, PS, PS, PS), over: sel ? [1, 1, 0.6, 0.25] : null });
      if (f.cozy === 'banner' && f.y > 1) items.push({ mesh: this.get('banner', () => bannerMesh()), m: trs(f.x, f.y || 0, f.z, f.yaw + Math.sin(time * 2 + f.x) * 0.04, 0, 0, PS, PS, PS) });   // update 15
      // (update 17: people at remote stands, GA handshakes and the car park are drawn by people.js)
    }
    // update 11: terminal life. Passengers arrive at the curb (by car), walk in, wait at the gate door and board the plane that is parked
    // at the gate; arriving passengers walk the other way. Everything is derived from the clock and the parked flight, so it is cheap
    // (no sim state). Low graphics: fewer people, no cars.
    {
      const low = !!(ui.g && ui.g.settings && ui.g.settings.gfx === 'low');
      const paxItem = (seed, x, z, yaw, k, walking) => {
        const bob = walking ? Math.abs(Math.sin(time * 9 + k * 1.7)) * 0.14 : Math.sin(time * 1.5 + k) * 0.03;
        items.push({ mesh: this.get('pax' + (seed % 8), () => paxMesh(seed % 8)), m: trs(x, bob * PAX_SCALE / 0.85, z, yaw, 0, 0, PAX_SCALE, PAX_SCALE, PAX_SCALE) });
      };
      const lerpPos = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: Math.atan2(b.x - a.x, b.z - a.z) });
      let netT = null; try { netT = roadNet(S); } catch (e) { }
      for (const b of S.objects) {
        if (b.type !== 'building' || !BUILD[b.kind] || BUILD[b.kind].tier < 2) continue;
        const L = terminalLayout(b.kind), hb = hashStr(b.id), w = b.w, d = b.d;
        const W = (lx, lz) => toWorld(b, lx, lz);
        // curb: drop-off lane beyond the entrance canopy (update 17: only once a road reaches this terminal)
        const tc = netT ? netT.terms.find(t => t.id === b.id) : null, roadOk = !S.ls || S.ls.legacy || (tc && tc.conn);
        const M = roadOk ? (low ? 2 : 4) : 0, T = 15;
        for (let j = 0; j < M; j++) {
          const u = (time + j * T / M + (hb % 7)) % T, id = (hb + j * 31) % 97;
          const x0 = (-0.3 + (j + 0.5) / M * 0.6) * w * 0.5 + ((hb >> 3) % 3 - 1);
          const curb = W(x0, -d / 2 - 9.5), door = W(x0 * 0.35, -d / 2 - 1.3);
          if (!low && u < 4.6) {
            const lane = (x) => W(x, -d / 2 - 11.4);
            const cx = u < 1.6 ? -w / 2 - 6 + (x0 + w / 2 + 6) * (u / 1.6) : u < 3 ? x0 : x0 + (u - 3) / 1.6 * (w / 2 + 6 - x0);
            let cp = lane(cx), cyaw = b.yaw + Math.PI / 2;
            // update 34: drive in along the road network to the curb, wait, then drive back out along the roads
            const rt = tc && tc.conn ? terminalCarRoute(S, netT, tc, j, M) : null;
            if (rt && rt.total > 1) {
              const sm = (t) => t * t * (3 - 2 * t);
              let dist, dir = 1;
              if (u < 1.6) dist = rt.inLen * sm(u / 1.6);
              else if (u < 3) dist = rt.inLen;
              else { dist = rt.inLen + (rt.total - rt.inLen) * sm((u - 3) / 1.6); dir = -1; }
              const q = terminalCarPose(rt, dist);
              cp = q; cyaw = dir > 0 ? q.yaw : q.yaw + Math.PI;
              if (u >= 1.6 && u < 3) cyaw = b.yaw + Math.PI / 2;
            }
            items.push({ mesh: this.get('curbcar' + (id % 4), () => { const m = new MB(); const col = ['#C9473B', '#3E6FB8', '#E8E2D2', '#4C8A5A'][id % 4]; m.box(0, 0.35, 0, 1.9, 0.8, 4.0, col); m.box(0, 1.1, -0.2, 1.6, 0.7, 2.2, '#9CC8E8'); m.box(0, 0.1, 0, 2.0, 0.3, 4.1, '#2A2D33'); return m; }), m: trs(cp.x, 0, cp.z, cyaw, 0, 0, 1, 1, 1) });
          }
          if (u >= 2.2 && u < 7.2) { const t = (u - 2.2) / 5, q = lerpPos(curb, door, t); paxItem(id, q.x, q.z, q.yaw, j, true); }
        }
        // gates: whoever is parked there deplanes, waits in the gate hall (door porch) and boards
        L.gates.forEach((g, gi) => {
          const porch = W(g.lx, d / 2 + 4.7), porch2 = W(g.lx + 1.6, d / 2 + 5.6);
          const st = S.objects.find(o => o.type === 'stand' && o.parent === b.id && o.label === 'Gate ' + (gi + 1));
          const f = st && S.flights.find(f => f.phase === 'parked' && f.plan && f.plan.stand === st.id && f.cls !== 'ga');
          if (!f) { if (!low) paxItem(hb + gi * 5 + 3, porch.x, porch.z, b.yaw, gi, false); return; }   // an idle traveller at an empty gate
          const p = f.stay0 > 0 ? Math.max(0, Math.min(1, 1 - f.stay / f.stay0)) : 0.5, n = Math.min(low ? 2 : 4, Math.max(2, Math.round((f.paxN || 20) / 7)));
          const PS = planeScale(f.cls), door = (() => { const c = Math.cos(f.yaw), s2 = Math.sin(f.yaw), lx = -3.4 * PS, lz = 0.6 * PS; return { x: f.x + c * lx + s2 * lz, z: f.z - s2 * lx + c * lz }; })();
          const seed0 = hashStr(f.call);
          const nb = f.boardN === undefined ? n : Math.min(n, f.boardN > 0 ? Math.max(1, Math.round(f.boardN / 7)) : 0);   // update 17: fewer travelers made it, fewer board
          for (let k = 0; k < n; k++) {
            if (p >= 0.34 && k >= nb) continue;
            if (p < 0.34) { const t = (p - k * 0.05) / 0.07; if (t > 0 && t < 1) { const q = lerpPos(door, porch, t); paxItem(seed0 + k, q.x, q.z, q.yaw, k, true); } }   // deplaning
            else if (p < 0.55) { if (k < 3) paxItem(seed0 + k + 9, porch.x + (k - 1) * 0.6, porch.z + (k % 2) * 0.6, b.yaw, k, false); }   // waiting in the hall
            else { const t = (p - 0.55 - k * 0.05) / 0.07; if (t < 1) { if (t > 0) { const q = lerpPos(porch2, door, t); paxItem(seed0 + k + 9, q.x, q.z, q.yaw, k, true); } else paxItem(seed0 + k + 9, porch.x + (k - 1) * 0.9, porch.z + (k % 2) * 0.9, b.yaw, k, false); } }   // boarding
          }
        });
      }
    }
    try { landsideItems(this, S, time, ui, items); } catch (e) { if (!this._lsErr) { this._lsErr = true; console.warn('landside draw', e); } }   // update 17
    try { lifeItems(this, S, time, ui, items); } catch (e) { if (!this._lifeErr) { this._lifeErr = true; console.warn('life draw', e); } }   // update 29
    try { taxiSnowItems(this, S, time, items); } catch (e) { if (!this._snowErr) { this._snowErr = true; console.warn('taxiway snow', e); } }   // update 29
    // broken lights markers
    for (const r of S.objects) if (r.type === 'runway' && r.broken) {
      const cone = this.get('cone', () => { const m = new MB(); m.box(0, 0, 0, 1.6, 0.2, 1.6, PAL.orange); m.cone(0, 0.2, 0, 1.3, 2.4, PAL.orange, { seg: 10 }); m.cyl(0, 1.0, 0, 0.95, 0.4, PAL.white, { seg: 10, top: 0.8 }); return m; });
      items.push({ mesh: cone, m: trs(r.broken.x, 0, r.broken.z, 0, 0, 0, 1 + Math.sin(time * 5) * 0.08, 1, 1 + Math.sin(time * 5) * 0.08) });
    }
    // avatars (update 19: not the ones inside a terminal)
    this.avatarItems(S, items, time, (p) => !p.inside);
    // highway cars
    const roadLen = this.roadLen || (this.roadLen = ROAD.reduce((a, p, i) => i ? a + Math.hypot(p.x - ROAD[i - 1].x, p.z - ROAD[i - 1].z) : 0, 0));
    for (let i = 0; i < 14; i++) {
      const dir = i % 2 ? 1 : -1;
      let d = ((i * 173 + time * (14 + (i % 3) * 3) * dir) % roadLen + roadLen) % roadLen;
      let k = 1; while (k < ROAD.length - 1) { const sl = Math.hypot(ROAD[k].x - ROAD[k - 1].x, ROAD[k].z - ROAD[k - 1].z); if (d <= sl) break; d -= sl; k++; }
      const a = ROAD[k - 1], b = ROAD[k], L = Math.hypot(b.x - a.x, b.z - a.z), t = Math.min(1, d / L);
      const ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
      const x = a.x + (b.x - a.x) * t - uz * 2.8 * dir, z = a.z + (b.z - a.z) * t + ux * 2.8 * dir;
      const col = ['#D2493F', '#3D8CD9', '#F5F2EA', '#F0C53A', '#4BA36A', '#8A8F96'][i % 6];
      items.push({ mesh: this.get('car' + col, () => { const m = new MB(); m.box(0, 0.4, 0, 2.2, 1.1, 4.4, col); m.box(0, 1.5, -0.3, 1.9, 0.9, 2.4, col); m.box(0, 1.55, 0.92, 1.8, 0.7, 0.06, PAL.glassDark); for (const xx of [-1, 1]) for (const zz of [-1.4, 1.4]) m.cyl(xx, 0.45, zz, 0.9, 0.4, PAL.tire, { axis: 'x', seg: 8 }); return m; }), m: trs(x, 0, z, Math.atan2(ux * dir, uz * dir)) });
    }
    // build ghost(s) from UI
    if (ui.ghost) for (const g of ui.ghost) items.push(g);
    return items;
  }

  // update 19: avatars as a method so the interior view can draw the players who are inside
  avatarItems(S, items, time, want, scale = PERSON_SCALE) {
    let n = 0;
    this.fuelCache = this.fuelCache || {};
    for (const k of ['A', 'B']) {
      const p = S.players[k];
      const fj = p.vehicle && p.fuelJob ? fuelPose(S, p.fuelJob, fuelClock(this.fuelCache, k, p.fuelJob, time)) : null;   // update 20: out of the truck with the hose
      if (!p.fuelJob) delete this.fuelCache[k];
      if (!p.online || (p.vehicle && !fj) || (want && !want(p))) continue;
      n++;
      if (fj) { this.fuelItems(items, p, k, fj, time, scale); continue; }
      const ak = p.look + ':' + p.outfit + ':' + avKey(p.av);   // update 13: custom looks are cached per combination
      const parts = this.get('person:' + ak, () => { const P = personParts(p.look, p.outfit, p.av); const m = new MB(); m.merge(P.body); return m; });
      const leg = this.get('leg:' + ak, () => personParts(p.look, p.outfit, p.av).leg);
      const arm = this.get('arm:' + ak, () => personParts(p.look, p.outfit, p.av).arm);
      const s = scale;
      const base = trs(p.x, 0, p.z, p.yaw, 0, 0, s, s, s);
      const ph = p.moving ? Math.sin(time * 10) * 0.7 : 0;
      const bob = p.moving ? Math.abs(Math.sin(time * 10)) * 0.12 : Math.sin(time * 2) * 0.02;
      const b2 = mul(base, trs(0, bob, 0));
      items.push({ mesh: parts, m: b2 });
      items.push({ mesh: leg, m: mul(b2, trs(-0.33, 1.25, 0, 0, ph, 0)) });
      items.push({ mesh: leg, m: mul(b2, trs(0.33, 1.25, 0, 0, -ph, 0)) });
      if (p.wave > 0) {
        // marshalling: both arms up waving orange wands
        const wv = Math.sin(time * 7) * 0.35;
        const wand = this.get('wand', () => { const m = new MB(); m.box(0, -2.1, 0, 0.22, 1.0, 0.22, '#FF7A1A', { emi: 1.2 }); return m; });
        for (const sd of [-1, 1]) { const am = mul(b2, trs(sd * 0.85, 2.5, 0, 0, 0, sd * (-2.6 + wv))); items.push({ mesh: arm, m: am }); items.push({ mesh: wand, m: am }); }
      } else {
        items.push({ mesh: arm, m: mul(b2, trs(-0.85, 2.5, 0, 0, -ph * 0.8, 0.08)) });
        items.push({ mesh: arm, m: mul(b2, trs(0.85, 2.5, 0, 0, ph * 0.8, -0.08)) });
      }
      items.push({ mesh: this.get('ring:' + p.color, () => ringMesh(p.color)), m: trs(p.x, 0, p.z, 0, 0, 0, Math.max(0.6, s / 0.9), 1, Math.max(0.6, s / 0.9)), shadow: false });
      // update 28: walking behind a building (the Pilot Shack, a hangar...): a soft see-through silhouette + ring in the player's colour
      if (this._cam && !p.inside && !(scale !== PERSON_SCALE) && this.occluded(S, p, this._cam)) {
        const c = hexRgb(p.color);
        items.push({ mesh: parts, m: b2, xray: c, shadow: false });
        items.push({ mesh: this.get('ring:' + p.color, () => ringMesh(p.color)), m: trs(p.x, 0.05, p.z, 0, 0, 0, Math.max(0.6, s / 0.9) * 1.3, 1, Math.max(0.6, s / 0.9) * 1.3), xray: c, shadow: false });
      }
    }
    return n;
  }
  // is point p hidden behind a building from this camera? (screen-space test against each nearby building's projected box)
  occluded(S, p, cam) {
    const head = cam.screen(p.x, 2.6, p.z), foot = cam.screen(p.x, 0.3, p.z);
    for (const o of S.objects) {
      if (o.type !== 'building' || Math.hypot(o.x - p.x, o.z - p.z) > Math.max(o.w, o.d) + 30) continue;
      const h = o.kind === 'tower' ? 34 : Math.min(22, Math.max(6, Math.max(o.w, o.d) * 0.55));
      const c = cam.screen(o.x, 0, o.z); if (c.y <= foot.y) continue;   // the building stands behind the player
      const pts = [];
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const w = toWorld(o, i * o.w / 2 * 0.92, j * o.d / 2 * 0.92); for (const y of [0, h]) pts.push(cam.screen(w.x, y, w.z)); }
      const H = hull(pts), inside = (q) => H.length > 2 && H.every((a, i) => { const b = H[(i + 1) % H.length]; return (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) >= 0; });
      if (inside(head) && inside(foot) && !inOBB(p, { x: o.x, z: o.z, yaw: o.yaw, hw: o.w / 2, hd: o.d / 2 }, 0)) return true;
    }
    return false;
  }

  // update 20: the fueling avatar: walks out, raises the nozzle to the wing, holds it while the pump runs, unhooks, walks back
  fuelItems(items, p, k, P, time, s) {
    const ak = p.look + ':' + p.outfit + ':' + avKey(p.av);
    const parts = this.get('person:' + ak, () => { const Q = personParts(p.look, p.outfit, p.av); const m = new MB(); m.merge(Q.body); return m; });
    const leg = this.get('leg:' + ak, () => personParts(p.look, p.outfit, p.av).leg);
    const arm = this.get('arm:' + ak, () => personParts(p.look, p.outfit, p.av).arm);
    const ph = P.moving ? Math.sin(time * 10) * 0.7 : 0, bob = P.moving ? Math.abs(Math.sin(time * 10)) * 0.12 : 0;
    const b2 = mul(trs(P.x, 0, P.z, P.yaw, 0, 0, s, s, s), trs(0, bob, 0));
    items.push({ mesh: parts, m: b2 });
    items.push({ mesh: leg, m: mul(b2, trs(-0.33, 1.25, 0, 0, ph, 0)) });
    items.push({ mesh: leg, m: mul(b2, trs(0.33, 1.25, 0, 0, -ph, 0)) });
    const up = -2.5 * P.arm;
    items.push({ mesh: arm, m: mul(b2, trs(-0.85, 2.5, 0, 0, P.arm > 0 ? up : -ph * 0.8, 0.08)) });
    items.push({ mesh: arm, m: mul(b2, trs(0.85, 2.5, 0, 0, P.arm > 0 ? up * 0.85 : ph * 0.8, -0.08)) });
    items.push({ mesh: this.get('ring:' + p.color, () => ringMesh(p.color)), m: trs(P.x, 0, P.z, 0, 0, 0, Math.max(0.6, s / 0.9), 1, Math.max(0.6, s / 0.9)), shadow: false });
    if (!P.hose) return;
    // hand position (in front of the shoulder, raised by the arm angle)
    const reach = 2.2 * s, sh = 2.5 * s, a = -up, hx = P.x + Math.sin(P.yaw) * Math.sin(a) * reach, hz = P.z + Math.cos(P.yaw) * Math.sin(a) * reach, hy = sh - Math.cos(a) * reach;
    const bit = this.get('hosebit', () => { const m = new MB(); m.box(0, -0.5, 0.5, 1, 1, 1, '#1E1F22'); return m; });
    const seg = (ax, ay, az, bx, by, bz, w) => { const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dy, dz) || 0.01; items.push({ mesh: bit, m: trs(ax, ay, az, Math.atan2(dx, dz), -Math.atan2(dy, Math.hypot(dx, dz)), 0, w, w, L), shadow: false }); };
    // reel -> hand with a little sag
    const n = 5; let px = P.reel.x, py = P.reelY, pz = P.reel.z;
    for (let i = 1; i <= n; i++) { const t = i / n, x = P.reel.x + (hx - P.reel.x) * t, z = P.reel.z + (hz - P.reel.z) * t, y = P.reelY + (hy - P.reelY) * t - Math.sin(t * Math.PI) * 0.45; seg(px, py, pz, x, y, z, 0.13); px = x; py = y; pz = z; }
    if (P.hose === 2) {   // nozzle on the wing
      seg(hx, hy, hz, P.wing.x, P.wingY, P.wing.z, 0.1);
      items.push({ mesh: this.get('nozzle', () => { const m = new MB(); m.box(0, -0.12, 0, 0.32, 0.24, 0.32, '#C9A227', { emi: 0.2 }); return m; }), m: trs(P.wing.x, P.wingY, P.wing.z), shadow: false });
    }
  }
  lighting(S, cam, time) {
    const w = WX.current(S);
    const night = WX.nightFactor(S);
    const sun = WX.sunInfo(S);
    const oc = { clear: 0, cloudy: 0.45, windy: 0.15, fog: 0.65, lowcloud: 0.6, rain: 0.7, storm: 0.85, snow: 0.6 }[w.kind] || 0;
    const elev = Math.max(24, sun.elev) * Math.PI / 180;
    const bearing = (180 + Math.max(-60, Math.min(60, sun.az))) * Math.PI / 180;
    let sunDir = [Math.sin(bearing) * Math.cos(elev), Math.sin(elev), -Math.cos(bearing) * Math.cos(elev)];
    const day = 1 - night;
    const dusk = WX.twilight(S);   // update 15: dusk and dawn are warm and golden, with a longer glow either side of the horizon
    let sunCol = mix([1.0, 0.95, 0.86], [1.0, 0.62, 0.34], dusk * 0.95).map(c => c * 0.95 * (1 - oc * 0.6 * (1 - dusk * 0.4)) * Math.max(day, dusk * 0.8));
    let skyAmb = mix([0.60, 0.68, 0.80], [0.72, 0.74, 0.78], oc).map(c => c * (0.78 + oc * 0.25) * day);
    if (dusk > 0) skyAmb = skyAmb.map((c, i) => c + [0.2, 0.09, 0.0][i] * dusk * (1 - oc * 0.5));
    let gndAmb = [0.44 * day, 0.43 * day, 0.34 * day];
    gndAmb = gndAmb.map((c, i) => c + [0.15, 0.07, 0.0][i] * dusk * (1 - oc * 0.5));
    const nb = night * (1 - dusk * 0.6);   // update 15: the blue moon tint waits until the warm glow has gone
    if (night > 0) {
      // A4: real night. Faint blue moonlight only; the lights and lit windows do the rest
      skyAmb = skyAmb.map((c, i) => c + [0.075, 0.095, 0.17][i] * nb);
      gndAmb = gndAmb.map((c, i) => c + [0.025, 0.03, 0.055][i] * nb);
      if (night > 0.5) sunDir = [0.35, 0.75, 0.45];
      sunCol = sunCol.map((c, i) => c + [0.07, 0.09, 0.16][i] * nb);
    }
    // lightning
    if (WX.stormActive(S)) {
      if (this.flash <= 0 && Math.random() < 0.004) this.flash = 0.18;
    }
    if (this.flash > 0) { this.flash -= 1 / 60; skyAmb = skyAmb.map(c => c + 0.6); }
    let skyTop = mix(mix('#6FB6EC', '#A9B4BF', oc), '#070D1E', night);
    let skyBot = mix(mix('#D6EBF8', '#CDD3D9', oc), '#142240', night);
    if (dusk > 0) { skyBot = mix(skyBot, '#F9B77E', dusk * 0.8 * (1 - oc * 0.4)); skyTop = mix(skyTop, '#8F8FC4', dusk * 0.4 * (1 - oc * 0.4)); }   // update 15
    let fogNear = Math.max(330, cam.zoom * 2.4), fogFar = Math.max(980, cam.zoom * 6);   // B3: zoom out over a big hub without haze
    if (w.kind === 'fog') { fogNear = 25; fogFar = 230; }
    else if (w.kind === 'lowcloud') { fogNear = 120; fogFar = 520; }
    else if (w.kind === 'rain' || w.kind === 'storm') { fogNear = 160; fogFar = 620; }
    else if (w.kind === 'snow') { fogNear = 110; fogFar = 520; }
    const fogCol = w.kind === 'fog' || w.kind === 'lowcloud' ? mix('#D9DEE2', '#1A2238', night) : skyBot;
    if (w.kind === 'fog') skyBot = skyTop = fogCol;
    // light camera follows view target
    const t = [cam.target.x, 0, cam.target.z];
    const ext = Math.max(70, Math.min(360, cam.zoom * 1.9));
    const L = lookAt([t[0] + sunDir[0] * 500, sunDir[1] * 500, t[2] + sunDir[2] * 500], t, Math.abs(sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]);
    const lightVP = mul(ortho(-ext, ext, -ext, ext, 100, 1100), L);
    const sl = WX.seasonLook(S);
    // update 29: lights stay bright in bad weather (windows and lamps glow and cut through the fog), and a light snow blanket lies on
    // the grass, trees and roofs all Winter (deeper while it actually snows: snowCover)
    const LL = lightLevel(S), lights = Math.min(1, Math.max(night, dusk * 0.7, LL.murk * 0.6 + (WX.stormActive(S) ? 0.15 : 0)));
    const blanket = Math.max(0, Math.min(1, (sl.frost || 0) / 0.42)) * 0.5;
    return {
      lights, blanket,
      sunDir, sunCol, skyAmb, gndAmb, skyTop, skyBot, fogCol, fogNear, fogFar, night, lightVP,
      focus: [cam.target.x, 0, cam.target.z], snow: S.weather.snowCover * 0.9, wet: S.weather.wet, shadowOn: true,
      dusk: dusk * (1 - oc * 0.5), season: [...sl.col, sl.a], fall: sl.fall, frost: sl.frost,
      ...this.flashlights(S, night),
    };
  }
  // update 6: each online player carries a flashlight at night (headlights when driving)
  flashlights(S, night) {
    const lamps = new Float32Array(8), lampK = [0, 0];
    const k = Math.max(0, Math.min(1, (night - 0.25) / 0.45));
    if (k <= 0 || !S.players) return { lamps, lampK };
    ['A', 'B'].forEach((key, i) => {
      const p = S.players[key]; if (!p || !p.online) return;
      const v = p.vehicle && S.vehicles.find(v => v.id === p.vehicle);
      const yaw = v ? v.yaw : p.yaw || 0, ahead = v ? 9 : 4.5;   // update 15: a slightly bigger beam
      lamps.set([v ? v.x : p.x, v ? v.z : p.z, Math.sin(yaw) * ahead, Math.cos(yaw) * ahead], i * 4);
      lampK[i] = 1.05 * k;
    });
    return { lamps, lampK };
  }

  particles(S, cam, time) {
    const w = WX.current(S);
    const out = [];
    const span = Math.max(60, cam.zoom * 2.6);
    const wd = (w.windDir + 180) * Math.PI / 180, wx = Math.sin(wd) * w.windKt * 0.08, wz = -Math.cos(wd) * w.windKt * 0.08;
    if (w.kind === 'rain' || w.kind === 'storm') {
      const N = w.kind === 'storm' ? 900 : 600, arr = new Float32Array(N * 6), H = 60;
      for (let i = 0; i < N; i++) {
        const hx = ((i * 92821) % 1000) / 1000, hz = ((i * 68917) % 1000) / 1000, hy = ((i * 39119) % 1000) / 1000;
        const y = H - ((time * 55 + hy * H) % H);
        const x = cam.target.x + (hx - 0.5) * span * 2 + wx * (H - y), z = cam.target.z + (hz - 0.5) * span * 2 + wz * (H - y);
        arr.set([x, y, z, x - wx * 2.2, y - 2.6, z - wz * 2.2], i * 6);
      }
      out.push({ mode: 'lines', data: arr, color: [0.8, 0.86, 0.95, 0.55] });
    }
    if (w.kind === 'snow') {
      const N = 900, arr = new Float32Array(N * 3), H = 60;
      for (let i = 0; i < N; i++) {
        const hx = ((i * 92821) % 1000) / 1000, hz = ((i * 68917) % 1000) / 1000, hy = ((i * 39119) % 1000) / 1000;
        const y = H - ((time * 6 + hy * H) % H);
        arr.set([cam.target.x + (hx - 0.5) * span * 2 + Math.sin(time + i) * 1.5 + wx * (H - y) * 0.5, y, cam.target.z + (hz - 0.5) * span * 2 + Math.cos(time * 0.7 + i) * 1.5 + wz * (H - y) * 0.5], i * 3);
      }
      out.push({ mode: 'points', data: arr, color: [1, 1, 1, 0.9], size: 3 });
    }
    // A4: light glows (taxiway blue, runway white, threshold green, end red, PAPI, approach) fade in after dusk
    const night = WX.nightFactor(S), murk = ['fog', 'lowcloud', 'snow', 'rain', 'storm'].includes(w.kind) ? 0.5 : 0;
    const k = Math.max(night, murk * 0.7);
    if (k > 0.05 && this.glows) {
      const ppu = cam.h / (2 * cam.zoom);
      for (const gl of this.glows) {
        out.push({ mode: 'glow', data: gl.data, color: [gl.col[0], gl.col[1], gl.col[2], 0.9 * k], size: Math.max(4.5, Math.min(40, 2.5 * ppu)) });   // update 6: slightly smaller glows
        out.push({ mode: 'glow', data: gl.data, color: [1, 1, 1, 0.55 * k], size: Math.max(2, Math.min(10, 0.6 * ppu)) });
      }
      // beacon sweep and building windows read from the dark too
    }
    try { lifeParticles(this, S, cam, time, out, { g: { settings: { gfx: this._low ? 'low' : 'high' } } }); } catch (e) { if (!this._lpErr) { this._lpErr = true; console.warn('life particles', e); } }   // update 29
    return out;
  }
}

// ---------------------------------------------------------------------------------------------------------------- update 27
// a circular arc as a chain of short strips
function arcLine(m, c, r, a0, da, w, y, col, glow) {
  const n = Math.max(3, Math.ceil(Math.abs(da) * r / 1.1));
  let px = c.x + Math.cos(a0) * r, pz = c.z + Math.sin(a0) * r;
  for (let i = 1; i <= n; i++) { const t = a0 + da * i / n, x = c.x + Math.cos(t) * r, z = c.z + Math.sin(t) * r; m.strip(px, pz, x, z, w, y, col, glow); px = x; pz = z; }
}
const N4D = [[0, -1], [0, 1], [-1, 0], [1, 0]];
const shortDa = (a0, a1) => { let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; return da; };
// Which parts of every taxiway segment are true outer edge, and where the centrelines turn. Pure geometry from the blocks.
export function twyInfo(S, occ, lanes, kindAt) {
  const cellOf = (p) => ({ gx: Math.round(p.x / 10), gz: Math.floor(p.z / 10) });
  const isCtr = (p, gx, gz) => Math.abs(p.x - gx * 10) < 0.6 && Math.abs(p.z - (gz * 10 + 5)) < 0.6;
  const armK = (k) => k === 'taxiway' || k === 'lane' || k === 'runway';
  const armsOf = (gx, gz) => N4D.filter(([dx, dz]) => armK(kindAt(gx + dx, gz + dz)));
  const arms = (gx, gz) => armsOf(gx, gz).length;
  const wOf = (gx, gz) => { const b = occ.get(gx + ',' + gz); return TWY_W[(b && b.wd) || 2]; };
  // trim of one end of segment o for the side with perpendicular grid direction (px,pz)
  const endTrim = (o, end, px, pz) => {
    const P = end === 'a' ? o.a : o.b, c = cellOf(P);
    if (!(kindAt(c.gx, c.gz) === 'taxiway' && isCtr(P, c.gx, c.gz))) return 5;   // runway / lane end: the slab takes over at the cell edge
    const k = kindAt(c.gx + px, c.gz + pz);
    if (k === 'taxiway' || k === 'lane') return wOf(c.gx, c.gz) / 2 + 3;   // open intersection: the fillet starts here
    if (k === 'runway' || k === 'stand' || k === 'pad') return 5;           // open join with a runway, ramp, stand or concrete
    return 0;
  };
  const gdir = (o) => { const dx = o.b.x - o.a.x, dz = o.b.z - o.a.z; return Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz)]; };
  const edge = (o, side) => {
    const L = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z); if (L < 0.5) return null;
    const [dx, dz] = gdir(o), px = -dz * side, pz = dx * side;
    const t0 = endTrim(o, 'a', px, pz), t1 = L - endTrim(o, 'b', px, pz);
    return t1 - t0 > 0.4 ? { t0, t1 } : null;
  };
  const arcs = [], leads = [];
  const R = 4;
  for (const b of S.blocks || []) if (b.k === 'taxiway') {
    const gx = b.gx, gz = b.gz, c = { x: gx * 10, z: gz * 10 + 5 }, hw = wOf(gx, gz) / 2, tk = Math.max(1, wOf(gx, gz) / 5);
    const A = armsOf(gx, gz), has = (dx, dz) => A.some(([x, z]) => x === dx && z === dz);
    const tax = (dx, dz) => { const k = kindAt(gx + dx, gz + dz); return k === 'taxiway' || k === 'lane'; };
    const openK = (dx, dz) => { const k = kindAt(gx + dx, gz + dz); return k === 'taxiway' || k === 'lane' || k === 'runway' || k === 'stand' || k === 'pad'; };
    // inside corners (a fillet is drawn here): the edge follows the fillet arc
    for (const [d1, d2] of [[[1, 0], [0, 1]], [[1, 0], [0, -1]], [[-1, 0], [0, 1]], [[-1, 0], [0, -1]]]) {
      if (!tax(...d1) || !tax(...d2)) continue;
      const a = { x: d1[0], z: d1[1] }, bb = { x: d2[0], z: d2[1] }, C = { x: c.x + (a.x + bb.x) * (hw + 3), z: c.z + (a.z + bb.z) * (hw + 3) };
      const a0 = Math.atan2(-bb.z, -bb.x), a1 = Math.atan2(-a.z, -a.x);
      arcs.push({ c: C, r: 3.2, a0, da: shortDa(a0, a1) });
    }
    // outside corners (the round pad): both neighbours closed
    for (const [d1, d2] of [[[1, 0], [0, 1]], [[1, 0], [0, -1]], [[-1, 0], [0, 1]], [[-1, 0], [0, -1]]]) {
      if (openK(...d1) || openK(...d2)) continue;
      const a0 = Math.atan2(d1[1], d1[0]), a1 = Math.atan2(d2[1], d2[0]);
      arcs.push({ c, r: hw - 0.2, a0, da: shortDa(a0, a1) });
    }
    // yellow lead-ins: a plain 90-degree turn, or the branch of a T, curves into the line it joins
    const nA = A.length;
    const joinArc = (dA, dT) => {   // dA: arm the line comes from, dT: arm it turns into
      const C = { x: c.x + (dA[0] + dT[0]) * R, z: c.z + (dA[1] + dT[1]) * R };
      const a0 = Math.atan2(-dT[1], -dT[0]), a1 = Math.atan2(-dA[1], -dA[0]);
      leads.push({ c: C, r: R, a0, da: shortDa(a0, a1), tk });
    };
    if (nA === 2 && A[0][0] * A[1][0] + A[0][1] * A[1][1] === 0) joinArc(A[0], A[1]);
    else if (nA === 3) { const br = A.find(([x, z]) => !has(-x, -z)); if (br) for (const t of A) if (t !== br) joinArc(br, t); }
  }
  // how much of segment o's centreline to draw, and whether its ends get a round cap
  const centre = (o) => {
    const L = Math.hypot(o.b.x - o.a.x, o.b.z - o.a.z);
    let t0 = 0, t1 = L, capA = true, capB = true;
    for (const end of ['a', 'b']) {
      const P = end === 'a' ? o.a : o.b, c = cellOf(P);
      if (!(kindAt(c.gx, c.gz) === 'taxiway' && isCtr(P, c.gx, c.gz))) continue;
      const A = armsOf(c.gx, c.gz), nA = A.length, has = (dx, dz) => A.some(([x, z]) => x === dx && z === dz);
      const [dx, dz] = gdir(o), out = end === 'a' ? [dx, dz] : [-dx, -dz];   // grid direction of this segment as seen from the end's cell
      let trim = false;
      if (nA === 2 && A[0][0] * A[1][0] + A[0][1] * A[1][1] === 0) trim = true;
      else if (nA === 3 && !has(-out[0], -out[1])) trim = true;   // the branch of a T
      if (trim) { if (end === 'a') t0 = R; else t1 = L - R; }
      if (nA >= 2) { if (end === 'a') capA = false; else capB = false; }
    }
    return { t0, t1, capA, capB };
  };
  return { edge, arcs, leads, centre, arms };
}

// update 28: GA tie-down marking: a yellow T (fuselage line + wing bar, nose toward the taxilane) and three small tie-down rings
function tieRing(m, x, z, y, bg) { m.disc(x, z, 0.34, y, '#4A463F', 10, -1); m.disc(x, z, 0.2, y + 0.0008, bg, 8, -1); }
function tieDownT(m, o, y, bg) {
  const yaw = Number.isFinite(o.pyaw) ? o.pyaw : Math.atan2(o.a.x - o.b.x, o.a.z - o.b.z);
  const fx = Math.sin(yaw), fz = Math.cos(yaw), px = -fz, pz = fx, c = o.b;   // f: nose direction, p: right wing
  const P = (al, lat) => ({ x: c.x + fx * al + px * lat, z: c.z + fz * al + pz * lat });
  const st = (a, b, w) => m.strip(a.x, a.z, b.x, b.z, w, y, PAL.yellow, -1);
  st(P(3.1, 0), P(-3.6, 0), 0.26);           // fuselage line, nose to tail
  st(P(0.9, -3.9), P(0.9, 3.9), 0.3);        // wing bar
  for (const s of [-1, 1]) tieRing(m, P(0.9, s * 3.55).x, P(0.9, s * 3.55).z, y + 0.001, bg);
  tieRing(m, P(-3.25, 0).x, P(-3.25, 0).z, y + 0.001, bg);
}
function hexRgb(h) { const n = parseInt(String(h || '#3D8CD9').slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }
function hull(P) {   // convex hull (monotone chain), counter-clockwise in screen space
  const p = P.slice().sort((a, b) => a.x - b.x || a.y - b.y), cr = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x), lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
