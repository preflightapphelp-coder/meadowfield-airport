// Update 19: drawing a terminal interior. Low-poly like the rest: one cached mesh per room kind / wall / fixture / item kind,
// placed with a transform. People inside are derived from synced sim state + the clock (no extra network traffic, so a co-op
// guest sees the same travelers), and share the same per-look person meshes and a hard per-frame walker cap (Low: fewer).
import { MB } from '../engine/mesh.js';
import { trs } from '../engine/math.js';
import { PAL, paxMesh } from './models.js';
import { AC, BUILD } from '../sim/data.js';
import { layoutOf, roomState, roomBase, INSIDE, staffing, flightTerminal, tierOf, checkPlace, IN_CFG } from '../sim/interior.js';

const BUDGET = { hi: { walk: 26, sit: 6 }, low: { walk: 8, sit: 2 } };
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const WOOD = '#B78A5A', DARK = '#3A3F4A', SCREEN = '#24324A';

// ---------------------------------------------------------------- meshes
function seatRow(m, x, z, n, facing, col = '#4A78B8') {   // facing +1: people face +z
  for (let i = 0; i < n; i++) {
    const sx = x + (i - (n - 1) / 2) * 1.25;
    m.box(sx, 0.45, z, 1.05, 0.25, 1.0, col);
    m.box(sx, 0.7, z - facing * 0.45, 1.05, 0.9, 0.18, col);
  }
  m.box(x, 0, z, n * 1.25, 0.45, 0.25, '#7D8794');
}
function person(m, x, z, yaw, shirt, extra) {
  const c = Math.cos(yaw), s = Math.sin(yaw), at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  m.box(x, 0, z, 0.45, 1.1, 0.5, '#2E3442', { ry: yaw });
  m.box(x, 1.1, z, 0.85, 1.0, 0.55, shirt, { ry: yaw });
  m.sph(x, 2.45, z, 0.8, 0.85, 0.8, PAL.skin, { lo: true });
  if (extra === 'cap') { const [hx, hz] = at(0, 0.15); m.cyl(hx, 2.75, hz, 0.9, 0.25, shirt, { seg: 8 }); }
  if (extra === 'vest') { m.box(x, 1.15, z, 0.9, 0.85, 0.6, '#F2C230', { ry: yaw }); m.box(x, 1.4, z, 0.92, 0.12, 0.62, '#E8E8EA', { ry: yaw, emi: 0.3 }); }
  if (extra === 'tie') { const [tx, tz] = at(0, 0.29); m.box(tx, 1.35, tz, 0.14, 0.7, 0.04, '#C9473B', { ry: yaw }); }
  if (extra === 'apron') { const [ax, az] = at(0, 0.29); m.box(ax, 0.7, az, 0.75, 1.25, 0.06, '#2F6A44', { ry: yaw }); m.cyl(x, 2.78, z, 0.86, 0.22, '#2F6A44', { seg: 8 }); }   // update 29: barista
  if (extra === 'janitor') { m.cyl(x, 2.75, z, 0.9, 0.28, '#3E6FB8', { seg: 8 }); m.box(x, 1.4, z, 0.92, 0.14, 0.6, '#9AA3AD', { ry: yaw }); }
}
export function crewMesh(kind) {
  const m = new MB();
  if (kind === 'screener') person(m, 0, 0, 0, '#3B3F4A', 'vest');
  else if (kind === 'barista') person(m, 0, 0, 0, '#F1EFE9', 'apron');   // update 29
  else if (kind === 'janitor') person(m, 0, 0, 0, '#5A6B7C', 'janitor');
  else person(m, 0, 0, 0, '#2E5E9E', 'tie');
  return m;
}
// update 29: props for the inside quick jobs, a bag on the claim belt, the janitor's cart, a security tray
const PROPS = {
  cone(m) { m.box(0, 0, 0, 0.8, 0.08, 0.8, '#F08A2C'); m.cone(0, 0.08, 0, 0.6, 1.0, '#F08A2C', { seg: 8 }); m.cyl(0, 0.45, 0, 0.42, 0.16, PAL.white, { seg: 8, top: 0.8 }); },
  ooo(m) { m.cyl(0, 0, 0, 0.12, 1.5, '#7D8794', { seg: 6 }); m.box(0, 1.3, 0, 1.3, 0.75, 0.08, '#C9473B', { emi: 0.4 }); m.box(0, 1.5, 0.05, 1.0, 0.14, 0.02, PAL.white, { emi: 0.5 }); m.box(0, 1.3, 0.05, 1.0, 0.1, 0.02, PAL.white, { emi: 0.5 }); },
  wet(m) { for (const s of [-1, 1]) m.box(0, 0, s * 0.22, 0.7, 1.3, 0.05, '#F2C230', { rx: s * 0.32 }); m.box(0, 0.8, 0.0, 0.3, 0.3, 0.02, '#2A2D33'); },
  boxes(m) { m.box(0, 0, 0, 1.0, 0.7, 0.8, '#C49A62'); m.box(0.15, 0.7, 0.05, 0.85, 0.6, 0.7, '#B88A55'); m.box(-0.9, 0, 0.2, 0.8, 0.55, 0.7, '#C49A62'); m.box(0, 0.36, 0.41, 0.6, 0.06, 0.02, '#E8E2D2'); },
  mopcart(m) { m.box(0, 0.15, 0, 0.9, 0.55, 1.3, '#F2C230'); m.cyl(0, 0.7, 0.25, 0.7, 0.4, '#3E6FB8', { seg: 8 }); m.box(0.3, 0.2, -0.55, 0.06, 1.7, 0.06, '#9AA3AD', { rx: 0.2 }); for (const x of [-0.38, 0.38]) for (const z of [-0.5, 0.5]) m.cyl(x, 0.08, z, 0.18, 0.1, PAL.tire, { axis: 'x', seg: 6 }); },
  tray(m) { m.box(0, 0, 0, 0.75, 0.12, 0.55, '#59606B'); m.box(0.1, 0.12, 0, 0.4, 0.18, 0.3, '#2A2D33'); },
};
const BAGS = ['#C9473B', '#3E6FB8', '#E0B23A', '#4C8A5A', '#59606B', '#9E6BD0', '#2A2D33'];
function bagMesh(i) { const m = new MB(), c = BAGS[i % BAGS.length]; m.box(0, 0, 0, 0.75, 0.42, 0.52, c); m.box(0, 0.42, 0, 0.3, 0.08, 0.1, '#2A2D33'); return m; }
function propMesh(k) { const m = new MB(); (PROPS[k] || PROPS.cone)(m); return m; }
const FIXM = {
  desk(m) { m.box(0, 0, 0, 5.2, 1.15, 1.5, WOOD); m.box(0, 1.15, 0, 5.4, 0.12, 1.7, PAL.white); m.box(-1.2, 1.27, -0.2, 0.9, 0.7, 0.1, SCREEN, { emi: 0.3 }); m.box(1.6, 1.27, 0.3, 0.6, 0.3, 0.4, '#C9473B'); },
  checkin(m) { m.box(0, 0, 0, 4.0, 1.1, 1.3, PAL.white); m.box(0, 0.15, 0.66, 3.9, 0.8, 0.04, '#3E6FB8'); m.box(1.5, 0, 0.9, 1.0, 0.45, 0.9, '#6B7280'); m.box(-0.8, 1.1, -0.2, 0.8, 0.6, 0.1, SCREEN, { emi: 0.3 }); m.cyl(-1.8, 0, 0.6, 0.12, 3.4, '#7D8794', { seg: 6 }); m.box(-1.8, 3.0, 0.6, 1.4, 0.6, 0.12, '#3E6FB8', { emi: 0.3 }); },
  kiosk(m) { m.box(0, 0, 0, 0.8, 1.3, 0.6, PAL.white); m.box(0, 1.3, 0.05, 0.75, 0.6, 0.12, SCREEN, { emi: 0.5, rx: -0.4 }); m.box(0, 1.9, 0, 0.8, 0.15, 0.6, '#3E6FB8'); },
  carousel(m) { m.box(0, 0, 0, 8.4, 0.55, 4.0, '#6B7280'); m.box(0, 0.55, 0, 8.0, 0.08, 3.6, '#2A2D33'); m.box(0, 0.55, 0, 6.2, 0.35, 1.8, '#9AA3AD'); for (let i = 0; i < 5; i++) m.box(-3 + i * 1.5, 0.63, 1.35 * (i % 2 ? 1 : -1), 0.7, 0.45, 0.5, ['#C9473B', '#3E6FB8', '#E0B23A', '#4C8A5A', '#59606B'][i]); m.cyl(3.6, 0, -2.3, 0.12, 3.0, '#7D8794', { seg: 6 }); m.box(3.6, 2.6, -2.3, 1.8, 0.7, 0.12, '#E0B23A', { emi: 0.25 }); },
  security(m) { m.box(-1.6, 0, 0, 1.2, 0.85, 6.0, '#6B7280'); m.box(-1.6, 0.85, 0, 1.0, 0.05, 6.0, '#2A2D33'); m.box(-1.6, 0.85, 0.4, 1.4, 1.2, 1.8, '#B6C2CE'); m.box(-1.6, 1.3, 1.31, 1.0, 0.6, 0.02, '#1A1E26'); m.box(-0.6, 0, 0, 0.25, 2.4, 0.4, '#D0D6DD'); m.box(1.8, 0, 0, 0.25, 2.4, 0.4, '#D0D6DD'); m.box(0.6, 2.4, 0, 2.65, 0.35, 0.45, '#D0D6DD'); m.box(0.6, 2.5, 0.23, 0.6, 0.15, 0.02, '#3CFF7A', { emi: 1.2 }); },
  restroom(m) { m.box(0, 0, 0, 6.0, 3.2, 4.4, '#E7E2D6'); m.box(0, 3.2, 0, 6.2, 0.2, 4.6, PAL.beige); m.box(-1.4, 0, 2.21, 1.2, 2.4, 0.06, '#4C8BD6'); m.box(1.4, 0, 2.21, 1.2, 2.4, 0.06, '#E58FB5'); m.box(0, 2.6, 2.22, 1.3, 0.5, 0.05, '#3E6FB8', { emi: 0.3 }); },
  cafe(m) { m.box(0, 0, 0, 4.4, 1.15, 2.6, '#8A5A3A'); m.box(0, 1.15, 0, 4.6, 0.12, 2.8, PAL.cream); m.box(-1.2, 1.27, -0.6, 0.9, 0.9, 0.7, '#59606B'); m.box(0.9, 1.27, 0.2, 1.4, 0.5, 0.8, '#E9DCC0'); for (let i = 0; i < 4; i++) m.box(-1.65 + i * 1.1, 2.9, 0, 1.1, 0.25, 3.0, i % 2 ? PAL.white : '#C9473B'); m.cyl(-2.1, 0, -1.2, 0.12, 2.9, '#7D8794', { seg: 6 }); m.cyl(2.1, 0, -1.2, 0.12, 2.9, '#7D8794', { seg: 6 }); },
  shop(m) { m.box(0, 0, -0.6, 5.6, 2.6, 2.4, '#F1E8D8'); for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) m.box(-2.2 + i * 0.88, 0.5 + r * 0.7, 0.61, 0.6, 0.45, 0.15, ['#E26D5A', '#4C8BD6', '#F0B84A', '#6BB36B', '#9E6BD0', '#3BA7A0'][(i + r) % 6]); m.box(0, 2.6, 0.4, 5.8, 0.25, 3.0, '#3BA7A0'); m.box(0, 0, 1.2, 3.2, 1.0, 1.0, WOOD); },
  food(m) { m.box(0, 0, 0, 5.4, 1.15, 2.4, '#D9534F'); m.box(0, 1.15, 0, 5.6, 0.12, 2.6, '#E8E8EA'); m.box(-1.5, 1.27, -0.5, 1.6, 0.4, 1.0, '#3A3F4A'); m.box(1.2, 2.2, -1.2, 3.0, 1.2, 0.15, '#F0B84A', { emi: 0.3 }); m.box(0, 3.0, -1.2, 5.6, 0.25, 0.3, '#D9534F'); },
  dutyfree(m) { m.box(0, 0, 0, 6.2, 0.2, 4.0, '#E9E1F2'); for (const x of [-2.6, 2.6]) m.box(x, 0, -0.6, 0.8, 2.6, 2.6, '#7C55C9'); m.box(0, 0, -1.6, 4.4, 2.6, 0.6, '#9E6BD0'); for (let i = 0; i < 5; i++) m.box(-1.8 + i * 0.9, 1.0, -1.25, 0.5, 0.7, 0.12, ['#F5D06B', '#E58FB5', '#7FB6DE', '#F5F2EA', '#6BB36B'][i], { emi: 0.25 }); m.box(0, 0.2, 0.9, 2.6, 1.0, 1.2, PAL.glass, { emi: 0.25 }); },
  vending(m) { m.box(0, 0, 0, 1.6, 2.3, 1.1, '#C9473B'); m.box(-0.2, 0.6, 0.56, 1.0, 1.5, 0.04, '#9CC8E8', { emi: 0.4 }); m.box(0.6, 1.2, 0.56, 0.25, 0.5, 0.04, '#2A2D33'); },
  seat(m) { seatRow(m, 0, 0, 3, 1); },
  gateseats(m) { seatRow(m, 0, 0.7, 4, -1, '#3E6FB8'); seatRow(m, 0, -0.7, 4, 1, '#3E6FB8'); },
  plant(m) { m.cyl(0, 0, 0, 1.0, 0.8, '#C68A5B', { seg: 8, top: 0.8 }); m.sph(0, 1.5, 0, 1.4, 1.6, 1.4, '#4E8A34', { lo: true }); m.sph(0.3, 2.1, 0.2, 0.9, 1.0, 0.9, '#5F9C3E', { lo: true }); },
  board(m) { m.cyl(0, 0, 0, 0.18, 2.4, '#7D8794', { seg: 6 }); m.box(0, 2.4, 0, 3.6, 1.6, 0.25, '#1A1E26'); for (let i = 0; i < 4; i++) m.box(0, 2.65 + i * 0.32, 0.14, 3.0, 0.12, 0.02, i % 2 ? '#F2C230' : '#E8E8EA', { emi: 0.9 }); },
  gatedoor(m) { m.box(0, 0, 0, 3.6, 3.4, 0.5, '#D0D6DD'); m.box(0, 0, 0.05, 2.8, 2.9, 0.5, '#4E7EA6', { emi: 0.25 }); m.box(0, 3.5, 0.3, 2.2, 0.8, 0.12, '#3E6FB8', { emi: 0.4 }); },
  oneway(m) { m.box(-1.5, 0, 0, 0.2, 1.3, 0.4, '#D0D6DD'); m.box(1.5, 0, 0, 0.2, 1.3, 0.4, '#D0D6DD'); m.box(0, 2.2, 0, 3.2, 0.5, 0.1, '#E0B23A', { emi: 0.3 }); m.cyl(-1.5, 1.3, 0, 0.12, 0.9, '#7D8794', { seg: 6 }); m.cyl(1.5, 1.3, 0, 0.12, 0.9, '#7D8794', { seg: 6 }); },
  // player items that aren't fixtures above
  art(m) { m.box(-0.8, 0, 0, 0.12, 1.6, 0.12, WOOD); m.box(0.8, 0, 0, 0.12, 1.6, 0.12, WOOD); m.box(0, 1.2, 0, 2.2, 1.5, 0.15, '#F5F2EA'); m.box(0, 1.35, 0.09, 1.8, 1.2, 0.02, '#7FB6DE', { emi: 0.15 }); m.box(-0.3, 1.4, 0.1, 0.9, 0.5, 0.02, '#6BB36B'); m.sph(0.5, 2.1, 0.1, 0.35, 0.35, 0.05, '#F0B84A', { emi: 0.4 }); },
  infodesk(m) { m.box(0, 0, 0, 3.2, 1.15, 1.6, PAL.white); m.box(0, 0.2, 0.81, 3.0, 0.8, 0.03, '#E0B23A'); m.cyl(0, 0, 0, 0.14, 3.2, '#7D8794', { seg: 6 }); m.sph(0, 3.4, 0, 0.8, 0.8, 0.8, '#3E6FB8', { emi: 0.4, lo: true }); },
  news(m) { m.box(0, 0, -0.4, 3.6, 2.2, 1.4, '#E8E2D2'); for (let i = 0; i < 6; i++) m.box(-1.4 + i * 0.56, 0.6 + (i % 2) * 0.6, 0.31, 0.45, 0.55, 0.06, ['#F5F2EA', '#E26D5A', '#4C8BD6', '#F0B84A', '#F5F2EA', '#6BB36B'][i]); m.box(0, 2.2, 0, 3.8, 0.25, 2.2, '#4C8A5A'); m.box(0, 0, 0.8, 2.0, 1.0, 0.8, WOOD); },
};
FIXM.kioskItem = FIXM.kiosk;
function fixtureMesh(k, f) {
  const m = new MB();
  if (k === 'divider') { const w = f.hw * 2; m.box(0, 0, 0, w, 1.25, 0.18, '#B9D4E8', { emi: 0.1 }); m.box(0, 1.25, 0, w, 0.1, 0.25, '#9AA3AD'); return m; }
  (FIXM[k] || ((mm) => mm.box(0, 0, 0, 1, 1, 1, '#999')))(m);
  return m;
}

// floor + walls. Walls facing the camera are drawn low so you can see in (cutaway).
function floorMesh(L) {
  const m = new MB(), w = L.w, d = L.d;
  m.box(0, -0.6, 0, w + 300, 0.3, d + 300, '#252B36');   // the void around the cutaway
  m.box(0, -0.3, 0, w + 1.2, 0.3, d + 1.2, '#C9C1B1');
  if (L.tier >= 2) {
    m.box(0, 0, d / 4, w, 0.02, d / 2, '#E9E2D3');   // landside hall: light tiles
    m.box(0, 0, -d / 4, w, 0.02, d / 2, '#B9C4D0');  // airside: blue-grey carpet
  } else m.box(0, 0, 0, w, 0.02, d, '#D8C7A5');       // FBO lounge: warm wood
  for (let x = -w / 2 + 4; x < w / 2; x += 4) m.box(x, 0.02, 0, 0.08, 0.01, d, L.tier >= 2 ? '#D9D1BF' : '#C6B38E');
  // doormats
  m.box(0, 0.025, d / 2 - 1.2, 4.4, 0.01, 2.0, '#59606B');
  for (const g of L.doors.gates) m.box(g.x, 0.025, g.z + 1.4, 3.2, 0.01, 2.0, '#4A5568');
  return m;
}
function wallMesh(L, side, tall) {
  const m = new MB(), w = L.w, d = L.d, H = tall ? L.h : 0.9, T = 0.5, col = '#EDE6D6', trim = '#C9C1B1';
  if (side === 'N') {   // airside: windows onto the apron + gate doors
    m.box(0, 0, -d / 2 - T / 2, w + T * 2, H, T, col);
    if (tall) { m.box(0, 1.2, -d / 2 + 0.02, w - 1, Math.max(0.5, H - 2.4), 0.1, PAL.glass, { emi: 0.45 }); for (let x = -w / 2 + 2; x < w / 2 - 1; x += 3.5) m.box(x, 1.2, -d / 2 + 0.1, 0.2, H - 2.4, 0.12, PAL.white); }
  } else if (side === 'S') {   // landside: the entrance
    const gap = 4.4;
    m.box(-(w / 4 + gap / 4), 0, d / 2 + T / 2, w / 2 - gap / 2 + T, H, T, col);
    m.box(w / 4 + gap / 4, 0, d / 2 + T / 2, w / 2 - gap / 2 + T, H, T, col);
    m.box(-gap / 2 - 0.15, 0, d / 2 + T / 2, 0.3, tall ? 3.2 : 1.2, T + 0.1, '#9AA3AD'); m.box(gap / 2 + 0.15, 0, d / 2 + T / 2, 0.3, tall ? 3.2 : 1.2, T + 0.1, '#9AA3AD');
    if (tall) { m.box(0, 3.2, d / 2 + T / 2, gap + 0.6, H - 3.2, T, col); m.box(0, 1.2, d / 2 - 0.05, w - gap - 2, H - 2.4, 0.1, PAL.glass, { emi: 0.4 }); }
  } else {
    const sx = side === 'E' ? 1 : -1;
    m.box(sx * (w / 2 + T / 2), 0, 0, T, H, d + T * 2, col);
    if (tall) m.box(sx * (w / 2 - 0.02), 1.0, 0, 0.06, 0.25, d, trim);
  }
  m.box(side === 'E' ? w / 2 + T / 2 : side === 'W' ? -w / 2 - T / 2 : 0, H, side === 'N' ? -d / 2 - T / 2 : side === 'S' ? d / 2 + T / 2 : 0, side === 'E' || side === 'W' ? T + 0.1 : w + T * 2 + 0.1, 0.12, side === 'E' || side === 'W' ? d + T * 2 + 0.1 : T + 0.1, trim);
  return m;
}

// ---------------------------------------------------------------- walking people (pure functions of time)
// pts: [{x, z, w (wait s), until (wait until this many s after the start), yaw}] at speed v. Returns pose or null.
function itin(pts, v, t) {
  if (t < 0 || !pts.length) return null;
  let c = 0, yaw = pts[0].yaw || 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    let w = a.w || 0; if (a.until !== undefined) w = Math.max(w, a.until - c);
    if (w > 0) { if (t <= c + w) return { x: a.x, z: a.z, yaw: a.yaw !== undefined ? a.yaw : yaw, walking: false }; c += w; }
    const b = pts[i + 1]; if (!b) return null;
    const L = Math.hypot(b.x - a.x, b.z - a.z), T = L / v;
    yaw = Math.atan2(b.x - a.x, b.z - a.z);
    if (t <= c + T) { const k = T ? (t - c) / T : 1; return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw, walking: true }; }
    c += T;
  }
  return null;
}
function gateOf(S, f, L) {
  const st = f.plan && S.objects.find(o => o.id === f.plan.stand);
  const m = st && st.label && /Gate (\d+)/.exec(st.label);
  const gi = m ? Math.max(0, Math.min(L.doors.gates.length - 1, +m[1] - 1)) : (hashStr(f.call) % Math.max(1, L.doors.gates.length));
  return L.doors.gates[gi] || { x: 0, z: -L.d / 2 };
}

// ---------------------------------------------------------------- frame
export function interiorItems(W, S, b, cam, time, ui) {
  const items = [], L = layoutOf(b.kind), base = roomBase(S, b);
  if (!base) return { items, stats: {} };
  const low = !!(ui && ui.g && ui.g.settings && ui.g.settings.gfx === 'low');
  const BUD = low ? BUDGET.low : BUDGET.hi;
  const X = (lx) => base.x + lx, Z = (lz) => base.z + lz;
  const at = (lx, y, lz, yaw = 0, s = 1) => trs(X(lx), y, Z(lz), yaw, 0, 0, s, s, s);
  items.push({ mesh: W.get('ifloor:' + b.kind, () => floorMesh(L)), m: at(0, 0, 0), shadow: false });
  // walls: the two facing the camera are low
  const ex = Math.sin(cam.yaw), ez = Math.cos(cam.yaw);
  for (const [side, nx, nz] of [['N', 0, -1], ['S', 0, 1], ['E', 1, 0], ['W', -1, 0]]) {
    const tall = nx * ex + nz * ez < 0.2;
    items.push({ mesh: W.get('iwall:' + b.kind + side + (tall ? 'T' : 'L'), () => wallMesh(L, side, tall)), m: at(0, 0, 0) });
  }
  // fixtures
  for (const f of L.fix) {
    const key = f.k === 'divider' ? 'ifx:div' + f.hw.toFixed(1) : 'ifx:' + f.k;
    items.push({ mesh: W.get(key, () => fixtureMesh(f.k, f)), m: at(f.x, 0, f.z) });
  }
  // the player's items
  const r = roomState(S, b, false);
  if (r) for (const it of r.items) items.push({ mesh: W.get('ifx:' + it.k, () => fixtureMesh(it.k, it)), m: at(it.x, 0, it.z, it.yaw || 0), over: ui && ui.highlight === it.id ? [1, 0.85, 0.3, 0.3] : null });
  // build ghost (inside build mode)
  const G = ui && ui.g && ui.g.mode === 'ibuild' && ui.g.iplace;
  if (G && G.k && G.k !== 'remove') {
    const ok = checkPlace(S, b, G.k, G.x, G.z, G.yaw).ok;
    items.push({ mesh: W.get('ifx:' + G.k, () => fixtureMesh(G.k, G)), m: at(G.x, 0.05, G.z, G.yaw || 0), over: ok ? [0.35, 1, 0.45, 0.45] : [1, 0.3, 0.25, 0.5], shadow: false });
  }
  // task markers: a bobbing orange beacon over anything broken / empty
  const tasks = S.inside ? S.inside.tasks.filter(t => t.b === b.id) : [];
  const beacon = W.get('ibeacon', () => { const m = new MB(); m.sph(0, 0, 0, 0.7, 0.7, 0.7, '#FF8A2A', { emi: 1.6, lo: true }); m.box(0, -0.9, 0, 0.12, 0.6, 0.12, '#FF8A2A', { emi: 1 }); return m; });
  // people
  let walk = BUD.walk, sit = BUD.sit;
  const stats = { walkers: 0, sitters: 0, crew: 0, players: 0 };
  const pax = (seed, p, k) => {
    if (!p || walk <= 0) return;
    walk--; stats.walkers++;
    const bob = p.walking ? Math.abs(Math.sin(time * 9 + k * 1.7)) * 0.14 : Math.sin(time * 1.5 + k) * 0.03;
    items.push({ mesh: W.get('pax' + (seed % 8), () => paxMesh(seed % 8)), m: trs(X(p.x), bob, Z(p.z), p.yaw, 0, 0, 0.85, 0.85, 0.85) });
  };
  for (const t of tasks) {
    if (t.k === 'lost') {
      if (t.done) { const to = t.to === 'front' || !L.doors.gates.length ? { x: 0, z: L.d / 2 - 0.5 } : { x: L.doors.gates[t.to].x, z: -L.d / 2 + 0.6 }; pax(t.seed || 3, itin([{ x: t.x, z: t.z, w: 0.6 }, to], 3.2, (S.simTime - t.done) / 1000), 0); }
      else { pax(t.seed || 3, { x: t.x, z: t.z, yaw: Math.sin(time * 0.9 + (t.seed || 0)) * 1.6, walking: false }, 0); items.push({ mesh: beacon, m: at(t.x, 3.8 + Math.sin(time * 4) * 0.2, t.z), shadow: false }); }
    } else items.push({ mesh: beacon, m: at(t.x, 3.6 + Math.sin(time * 4) * 0.2, t.z - 1.1), shadow: false });
  }
  // crew at their posts
  const st = staffing(S).get(b.id);
  if (st) {
    for (const f of st.agents) { items.push({ mesh: W.get('icrew:agent', () => crewMesh('agent')), m: trs(X(f.post.x), Math.sin(time * 1.3 + f.x) * 0.03, Z(f.post.z), f.post.yaw, 0, 0, 0.85, 0.85, 0.85) }); stats.crew++; }
    for (const f of st.screeners) { items.push({ mesh: W.get('icrew:screener', () => crewMesh('screener')), m: trs(X(f.post.x), 0, Z(f.post.z), f.post.yaw + Math.sin(time * 0.7 + f.x) * 0.4, 0, 0, 0.85, 0.85, 0.85) }); stats.crew++; }
  }
  // travelers: departures go check-in -> security -> gate seats -> board; arrivals go gate -> baggage claim -> out the front
  const now = S.simTime;
  const counters = L.fix.filter(f => f.k === 'checkin'), lanes = L.fix.filter(f => f.k === 'security'), belts = L.fix.filter(f => f.k === 'carousel');
  const front = { x: 0, z: L.d / 2 - 0.6 };
  for (const f of S.flights) {
    if (f.phase !== 'parked' || walk <= 0) continue;
    let tb = null; try { tb = flightTerminal(S, f); } catch (e) { }
    if (!tb || tb.id !== b.id) continue;
    const el = f.parkT ? (now - f.parkT) / 1000 : (f.stay0 || 0) - (f.stay || 0);
    const stay0 = f.stay0 || 120, seed0 = hashStr(f.call);
    if (f.cls === 'ga') {   // GA party: after the handshake on the ramp they come in, stop at the counter, sit a moment, then go out
      if (L.tier !== 1) continue;
      const np = 1 + (seed0 % 2);
      for (let k = 0; k < np; k++) {
        const desk = L.fix.find(x => x.k === 'desk'), seat = L.fix.filter(x => x.k === 'seat')[k % 3];
        pax(seed0 + k + 1, itin([{ x: 0, z: L.d / 2 - 0.6 }, { x: desk.x + (k - 0.5) * 1.2, z: desk.z + 1.6, w: 6, yaw: Math.PI }, { x: seat.x + (k - 0.5) * 1.3, z: seat.z + 1.1, w: 14, yaw: Math.PI }, front], 3.0, el - 28 - k * 1.5), k);
      }
      continue;
    }
    if (L.tier < 2) continue;
    const g = gateOf(S, f, L);
    const nArr = Math.max(1, Math.min(low ? 3 : 7, Math.round((f.paxN || 20) / 8)));
    const nDep = f.boardN === undefined ? nArr : (f.boardN > 0 ? Math.max(1, Math.min(low ? 3 : 7, Math.round(f.boardN / 8))) : 0);
    // arrivals (start right away)
    for (let k = 0; k < nArr && walk > 0; k++) {
      const belt = belts[k % belts.length];
      const pts = [{ x: g.x + (k % 2 ? 0.7 : -0.7), z: g.z + 0.8 }, { x: L.arrX, z: -3 }, { x: L.arrX, z: 3 }];
      if (belt) pts.push({ x: belt.x - 3 + (k % 4) * 1.8, z: belt.z - 2.8, w: 8 + (seed0 + k) % 9, yaw: 0 });
      pts.push(front);
      pax(seed0 + k, itin(pts, 3.4, el - 2 - k * 2.6), k);
    }
    // departures: arrive from the curb / car park, board when the plane does (same clock as the gate boarding outside)
    const board = stay0 * 0.55;
    for (let k = 0; k < nDep && walk > 0; k++) {
      const c = counters[k % Math.max(1, counters.length)], ln = lanes[k % Math.max(1, lanes.length)];
      const pts = [front];
      if (c) pts.push({ x: c.x + ((k >> 1) % 2 ? 0.8 : -0.8), z: c.z + 1.6, w: 4, yaw: Math.PI });
      if (ln) { pts.push({ x: ln.path, z: ln.z + 4.2 }); pts.push({ x: ln.path, z: ln.z, w: 1.2 }); pts.push({ x: ln.path, z: ln.z - 3.6 }); }
      pts.push({ x: g.x + ((k % 4) - 1.5) * 1.5, z: g.z + 10.2, until: Math.max(0, board + k * 1.8 - 6 - k * 4), yaw: Math.PI });
      pts.push({ x: g.x, z: g.z + 0.8 });
      pax(seed0 + k + 9, itin(pts, 3.4, el - 6 - k * 4), k);
    }
  }
  // update 29: the terminal at work. Queues at check-in and security that shuffle forward, trays sliding through the scanner, bags
  // riding round the claim belt, a barista at every cafe, a janitor doing the rounds, and the quick jobs shown on the spot (a cone
  // and an out-of-order sign at a broken kiosk, a wet-floor sign at the restroom, a stack of deliveries at a cafe that ran out)
  {
    const busyN = S.flights.filter(f => { if (f.cls === 'ga' || !['parked', 'taxiIn'].includes(f.phase)) return false; let tb = null; try { tb = flightTerminal(S, f); } catch (e) { } return tb && tb.id === b.id; }).length;
    const prop = (k, x, z, yaw = 0) => items.push({ mesh: W.get('iprop:' + k, () => propMesh(k)), m: at(x, 0, z, yaw) });
    for (const t of tasks) {
      if (t.k === 'kiosk') { prop('cone', t.x + 1.0, t.z + 1.0); prop('ooo', t.x - 0.9, t.z + 0.9); }
      else if (t.k === 'restroom') { prop('wet', t.x + 1.3, t.z + 3.0, 0.4); prop('cone', t.x - 1.6, t.z + 2.8); }
      else if (t.k === 'restock') prop('boxes', t.x + 2.0, t.z + 1.6, 0.3);
    }
    const ease = (k) => { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); };
    // queues (they're there whenever flights are about; longer when several are)
    if (L.tier >= 2 && (busyN > 0 || hashStr(b.id) % 3 === 0)) {
      const qn = Math.min(low ? 2 : 4, 1 + busyN);
      counters.forEach((c, ci) => {
        const P = 7 + ci * 1.3, u = (time / P + ci * 0.37) % 1, cyc = Math.floor(time / P + ci * 0.37), sh = ease((u * P - (P - 1.3)) / 1.3);
        for (let i = 0; i < qn; i++) {
          const s = i - sh;
          if (s < -0.05) { pax(hashStr(b.id) + ci * 17 + cyc + i, { x: c.x + 0.9 + (-s) * 2.5, z: c.z + 1.6 - (-s) * 0.8, yaw: Math.PI / 2, walking: true }, i); continue; }
          pax(hashStr(b.id) + ci * 17 + cyc + i, { x: c.x + ((cyc + i) % 2 ? 0.25 : -0.25), z: c.z + 1.7 + s * 1.05, yaw: Math.PI, walking: sh > 0 && sh < 1 }, i);
        }
      });
      lanes.forEach((ln, li) => {
        const P = 5 + li * 0.9, u = (time / P + li * 0.21) % 1, cyc = Math.floor(time / P + li * 0.21), sh = ease((u * P - (P - 1.1)) / 1.1);
        for (let i = 0; i < qn + 1; i++) {
          const s = i - sh;
          if (s < 0) { pax(hashStr(b.id) + 300 + li * 13 + cyc + i, { x: ln.path, z: ln.z + 4.2 * (1 + s), yaw: Math.PI, walking: true }, i); continue; }
          pax(hashStr(b.id) + 300 + li * 13 + cyc + i, { x: ln.path + ((cyc + i) % 2 ? 0.15 : -0.15), z: ln.z + 4.2 + s * 1.0, yaw: Math.PI, walking: sh > 0 && sh < 1 }, i);
        }
        if (!low) for (let k = 0; k < 3; k++) { const zz = ln.z + 2.9 - ((time / 4.5 + k / 3) % 1) * 5.8; items.push({ mesh: W.get('iprop:tray', () => propMesh('tray')), m: at(ln.x - 1.6, 0.9, zz) }); }
      });
    }
    // bags riding round each claim belt (more while a flight's bags are coming off)
    for (const [bi, c] of belts.entries()) {
      const nb = low ? 3 : busyN > 0 ? 8 : 4, hx = 3.45, hz = 1.35, per = 2 * (2 * hx + 2 * hz);
      for (let k = 0; k < nb; k++) {
        let d = ((time * 0.75 + k * per / nb + bi * 1.3) % per + per) % per, x, z, yaw;
        if (d < 2 * hx) { x = -hx + d; z = -hz; yaw = Math.PI / 2; }
        else if ((d -= 2 * hx) < 2 * hz) { x = hx; z = -hz + d; yaw = 0; }
        else if ((d -= 2 * hz) < 2 * hx) { x = hx - d; z = hz; yaw = -Math.PI / 2; }
        else { d -= 2 * hx; x = -hx; z = hz - d; yaw = Math.PI; }
        items.push({ mesh: W.get('ibag' + ((k + bi) % BAGS.length), () => bagMesh(k + bi)), m: at(c.x + x, 0.63, c.z + z, yaw + 0.3 * (k % 2)) });
      }
    }
    // baristas: at the built-in cafe and every coffee cart / food stall the players put in
    const cafes = [...L.fix.filter(f => f.k === 'cafe').map(f => ({ x: f.x, z: f.z, yaw: 0 })), ...(r ? r.items.filter(i => i.k === 'cafe' || i.k === 'food').map(i => ({ x: i.x, z: i.z, yaw: i.yaw || 0 })) : [])];
    for (const [ci, c] of cafes.entries()) {
      const sw = Math.sin(time * 0.55 + ci * 1.7), lx = sw * 1.3, lz = -1.75, cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
      const turn = Math.abs(Math.cos(time * 0.55 + ci * 1.7)) > 0.35 ? (Math.cos(time * 0.55 + ci * 1.7) > 0 ? Math.PI / 2 : -Math.PI / 2) : 0;
      items.push({ mesh: W.get('icrew:barista', () => crewMesh('barista')), m: trs(X(c.x + lx * cy + lz * sy), Math.abs(Math.sin(time * 4 + ci)) * 0.03, Z(c.z - lx * sy + lz * cy), c.yaw + turn, 0, 0, 0.85, 0.85, 0.85) }); stats.crew++;
    }
    // a janitor pushing the mop cart round the hall
    if (!low || L.tier >= 2) {
      const w = L.w, d = L.d, z0 = L.tier >= 2 ? d / 2 - 4.2 : d / 2 - 3, z1 = L.tier >= 2 ? 3.2 : -1;
      const loop = [{ x: -w / 2 + 4, z: z0 }, { x: w / 2 - 4, z: z0 }, { x: w / 2 - 4, z: z1 }, { x: -w / 2 + 4, z: z1 }, { x: -w / 2 + 4, z: z0 }];
      let per = 0; for (let i = 1; i < loop.length; i++) per += Math.hypot(loop[i].x - loop[i - 1].x, loop[i].z - loop[i - 1].z);
      let dd = (time * 1.1 + hashStr(b.id) % 50) % per, p = null;
      for (let i = 1; i < loop.length && !p; i++) { const a = loop[i - 1], c = loop[i], Lg = Math.hypot(c.x - a.x, c.z - a.z); if (dd <= Lg) { const k = dd / Lg; p = { x: a.x + (c.x - a.x) * k, z: a.z + (c.z - a.z) * k, yaw: Math.atan2(c.x - a.x, c.z - a.z) }; } else dd -= Lg; }
      if (p) {
        const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
        items.push({ mesh: W.get('icrew:janitor', () => crewMesh('janitor')), m: trs(X(p.x), Math.abs(Math.sin(time * 7)) * 0.1, Z(p.z), p.yaw, 0, 0, 0.85, 0.85, 0.85) }); stats.crew++;
        items.push({ mesh: W.get('iprop:mopcart', () => propMesh('mopcart')), m: at(p.x + fx * 1.4, 0, p.z + fz * 1.4, p.yaw) });
      }
    }
  }
  // a few people resting on the seats (deterministic per seat)
  const seats = [...L.fix.filter(f => f.k === 'seat' || f.k === 'gateseats'), ...(r ? r.items.filter(i => i.k === 'seat') : [])];
  for (let i = 0; i < seats.length && sit > 0; i++) {
    const s = seats[i], h = hashStr(b.id + ':' + (s.id || i));
    if (h % 3) continue;
    sit--; stats.sitters++;
    const facing = s.k === 'gateseats' ? -1 : 1, rot = Math.abs(Math.sin(s.yaw || 0)) > 0.5;
    const dx = ((h >> 3) % 3 - 1) * 1.25, sx = s.x + (rot ? 0 : dx), sz = s.z + (s.k === 'gateseats' ? 0.7 : 0) + (rot ? dx : 0);
    items.push({ mesh: W.get('pax' + (h % 8), () => paxMesh(h % 8)), m: trs(X(sx), -0.45, Z(sz), facing > 0 ? (s.yaw || 0) : Math.PI, 0, 0, 0.85, 0.85, 0.85) });
  }
  // players in this room
  stats.players = W.avatarItems ? W.avatarItems(S, items, time, (p) => p.inside === b.id && Math.abs(p.x - base.x) < L.w && Math.abs(p.z - base.z) < L.d, 0.9) : 0;   // interiors keep their closer-up people scale
  W.insideStats = stats;
  return { items, stats };
}
// soft, even indoor light (keeps the renderer's shadows), regardless of the weather or time of day outside
export function interiorLighting(L0, S, cam) {
  const night = Math.min(0.5, L0.night || 0);
  return {
    ...L0,
    sunDir: [0.32, 0.86, 0.4], sunCol: [0.78, 0.76, 0.7], skyAmb: [0.6, 0.6, 0.63], gndAmb: [0.42, 0.4, 0.36],
    skyTop: night > 0.3 ? [0.1, 0.13, 0.22] : [0.2, 0.24, 0.3], skyBot: night > 0.3 ? [0.1, 0.13, 0.22] : [0.2, 0.24, 0.3], fogCol: [0.15, 0.17, 0.21], fogNear: 4000, fogFar: 6000,
    night: 0, lights: 0, blanket: 0, snow: 0, wet: 0, dusk: 0, season: [0, 0, 0, 0], fall: 0, frost: 0, lamps: new Float32Array(8), lampK: [0, 0],
  };
}
