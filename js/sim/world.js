// Airport state creation + layout helpers (pure, serializable).
import { lsInit, migrateHighway } from './landside.js';
import { PARCEL, OLD_PARCEL, START_WALLET, BUILD, AC, SEASONS, PILOT_NAMES, STUDENTS, CREW_KEYS, U25 } from './data.js';
import { toWorld } from './util.js';
import { initWeather } from './weather.js';
import { addBlock, rebuildPavement } from './blocks.js';
import { initIntro, TRUCK_HOME } from './intro.js';
import { defaultAv, cleanAv } from './avatar.js';
import { upgrade29 } from './u29.js';   // update 29
import { upgrade30 } from './u30.js';   // update 30
import { upgrade31 } from './u31.js';   // update 31

export const PLAYER_LOOKS = {
  A: { look: 'ops', color: '#3D8CD9' },
  B: { look: 'traveler', color: '#5BAA4A' },
};

export function makeCode(rand = Math.random) {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += L[Math.floor(rand() * L.length)];
  return s;
}

export function nid(S, p = 'o') { S.nextId = (S.nextId || 1) + 1; return p + S.nextId; }

export function parcelIndex(c, r) { return r * PARCEL.cols + c; }
export function parcelAt(x, z) {
  const c = Math.floor((x - PARCEL.x0) / PARCEL.size), r = Math.floor((z - PARCEL.z0) / PARCEL.size);
  if (c < 0 || r < 0 || c >= PARCEL.cols || r >= PARCEL.rows) return -1;
  return parcelIndex(c, r);
}
export function parcelRect(i) {
  const c = i % PARCEL.cols, r = Math.floor(i / PARCEL.cols);
  return { c, r, x0: PARCEL.x0 + c * PARCEL.size, z0: PARCEL.z0 + r * PARCEL.size, x1: PARCEL.x0 + (c + 1) * PARCEL.size, z1: PARCEL.z0 + (r + 1) * PARCEL.size };
}
export function ownsPoint(S, p) { const i = parcelAt(p.x, p.z); return i >= 0 && S.parcels[i]; }

export function terminalLayout(kind) {
  const B = BUILD[kind];
  const n = B.gates || 0;
  if (!n) return { gates: [], lane: null };
  const size = B.gateSize;
  const rad = [0, 5.5, 9, 12, 17][size];
  const spacing = [0, 14, 20, 28, 38][size];
  const gates = [];
  for (let i = 0; i < n; i++) {
    const lx = (i - (n - 1) / 2) * spacing;
    const parkZ = B.d / 2 + rad + 2.5;
    const entryZ = parkZ + rad + 6;
    gates.push({ lx, parkZ, entryZ, size });
  }
  const span = (n - 1) * spacing;
  const laneZ = gates[0].entryZ;
  return { gates, lane: { x0: -span / 2 - 14, x1: span / 2 + 14, z: laneZ } };
}

// Create building + children (gates, apron lane). Returns list of created objects.
export function placeBuilding(S, kind, x, z, yaw, by) {
  const B = BUILD[kind];
  const b = { id: nid(S), type: 'building', kind, x, z, yaw, w: B.w, d: B.d, by: by || null, t: S.simTime };
  const out = [b];
  const L = terminalLayout(kind);
  if (L.lane) {
    const a = toWorld(b, L.lane.x0, L.lane.z), c = toWorld(b, L.lane.x1, L.lane.z);
    out.push({ id: nid(S), type: 'taxiway', a, b: c, w: 7, parent: b.id });   // update 24: standard taxiway width (was 6)
    L.gates.forEach((g, i) => {
      out.push({ id: nid(S), type: 'stand', a: toWorld(b, g.lx, g.entryZ), b: toWorld(b, g.lx, g.parkZ), size: g.size, parent: b.id, gate: true, label: 'Gate ' + (i + 1) });
    });
  }
  S.objects.push(...out);
  if (L.lane && S.blocks) rebuildPavement(S);
  return out;
}

// update 8: a new run-down airport starts its game clock at 8:00 AM local time (not wall-clock time), so the tutorial is in daylight
export function morningOf(realNow, tz = 'America/Chicago', hour = 8) {
  const local = (t) => {
    try {
      const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false }).formatToParts(new Date(t));
      const g = (k) => +f.find(p => p.type === k).value;
      return (g('hour') % 24) * 3600 + g('minute') * 60 + g('second');
    } catch (e) { const d = new Date(t); return ((d.getUTCHours() + 18) % 24) * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(); }
  };
  let t = realNow - local(realNow) * 1000 + hour * 3600 * 1000;
  for (let i = 0; i < 3; i++) { const d = local(t) - hour * 3600; if (Math.abs(d) < 1) break; t -= d * 1000; }
  return t;
}

export function createAirport({ code, playerName, testMode = false, realNow = Date.now(), seed, airportName = '', rundown = true }) {
  seed = seed ?? Math.floor(Math.random() * 1e9);
  const gameStart = rundown ? morningOf(realNow) : realNow;
  const month = new Date(realNow).getMonth();
  const seasonOffset = month <= 1 || month === 11 ? 0 : month <= 4 ? 1 : month <= 7 ? 2 : 3;
  const S = {
    v: 1, code, name: (airportName || '').trim() || 'Meadowfield', city: 'Bellwater', tz: 'America/Chicago',
    created: realNow, epoch: gameStart, simTime: gameStart, lastTick: realNow,   // lastTick is real time; simTime is the game clock
    testMode, speed: 1, rng: seed >>> 0, seed, seasonOffset,
    wallet: START_WALLET, xp: 0, level: 1, stars: 3,
    players: {
      A: { name: playerName || 'Player 1', ...PLAYER_LOOKS.A, av: defaultAv('A'), outfit: 'casual', online: false, x: -14, z: 6, yaw: Math.PI, vehicle: null, inside: null, lastSeen: realNow, tut: { step: 0, done: false } },
      B: { name: '', ...PLAYER_LOOKS.B, av: defaultAv('B'), outfit: 'casual', online: false, x: -8, z: 6, yaw: Math.PI, vehicle: null, inside: null, lastSeen: realNow, tut: { step: 0, done: false } },
    },
    objects: [], parcels: new Array(PARCEL.cols * PARCEL.rows).fill(false),
    vehicles: [], flights: [], standOcc: {}, rwyLock: {},
    crews: { fuel: 0, ground: 0, tug: 0, ops: 0, atc: 0, snow: 0, fire: 0, agent: 0, screener: 0, mech: 0 },
    contracts: {}, arc: { step: 'wait' }, firstPay: false, crewArc: { step: 'wait' },
    stats: { landings: 0, departures: 0, diverts: 0, income: 0, spent: 0, wages: 0, recent: [], wx: { landed: 0, diverted: 0, kind: 'clear' }, flightsSeen: 0 },
    feed: [], notes: [],
    spawn: { ga: 8, airline: {}, school: 30, diner: 40, dinerCar: 25, biz: 60 },   // update 25: + school / diner / bizjet timers
    mx: { jobs: [], n: 0 },   // update 25: the mechanic's walks (Maintenance Hangar)
    nextBreakdown: 900,
    ver: { layout: 1, land: 1 },
    undo: { A: [], B: [] },
    nextId: 1,
  };
  // starter land: 3x2 parcels in the middle
  for (let c = 9; c <= 11; c++) for (let r = 2; r <= 3; r++) S.parcels[parcelIndex(c, r)] = true;
  // starter field
  const add = (o) => { o.id = nid(S); S.objects.push(o); return o; };
  // starter field in grid blocks (cell centre = (gx*10, gz*10+5))
  S.blocks = [];
  const blk = (k, gx, gz, size) => addBlock(S, { k, gx, gz, size }, null, k === 'runway' && rundown ? { starter: true, gravel: true } : { starter: true });   // update 10: a run-down field starts with a gravel strip
  for (let gx = -7; gx <= 6; gx++) blk('runway', gx, -5);
  for (let gx = -7; gx <= 6; gx++) blk('taxiway', gx, -3);
  for (const gx of [-7, 0, 6]) blk('taxiway', gx, -4);
  for (const gx of [-5, -3, -1]) blk('stand', gx, -2, 1);
  blk('stand', 3, -2, 2);
  placeBuilding(S, 'shack', -30, 8, Math.PI);
  // update 16: no control tower on a new field; it appears when the player builds it (Lv2). Saved fields keep theirs.
  if (!rundown) placeBuilding(S, 'hangar', -64, 4, Math.PI);   // update 6: a run-down field has no hangar yet
  placeBuilding(S, 'fuelpump', 8, -6, Math.PI);
  S.objects.forEach(o => { o.starter = true; });
  rebuildPavement(S);
  S.ls = lsInit(S);
  migrateHighway(S);   // update 24: Hwy 9 along the far edge of the map + the free access road down to the starting land
  S.inside = { v: 1, slots: 0, t: {}, tasks: [], nid: 1, next: 150 };   // update 19: interiors (rooms are made on first visit)   // update 17: Hwy 9 along the north edge of the starter land; no roads yet
  const veh = (type, x, z, yaw) => S.vehicles.push({ id: nid(S, 'v'), type, x, z, yaw, spd: 0, driver: null, home: { x, z, yaw }, task: null });
  veh('fuel', TRUCK_HOME.x, TRUCK_HOME.z, TRUCK_HOME.yaw);   // update 7: new airports start with only the fuel truck; others are bought later
  for (const v of S.vehicles) if (v.type === 'fuel') v.gal = U25.fuel.cap;   // update 25: trucks start full
  if (rundown) { S.aplMig = true; const bs = S.objects.filter(o => o.type === 'building'); initIntro(S, bs.find(b => b.kind === 'shack'), bs.find(b => b.kind === 'fuelpump')); }
  S.pilots = makePilots();
  S.weather = initWeather(S);
  S.stats.wx.kind = S.weather.periods[0].kind;
  S.feed.push({ t: S.simTime, rt: realNow, kind: 'info', text: rundown ? `You've taken over the old ${S.name} strip on the grass edge of Bellwater. It needs some love before planes will come back.` : `Welcome to Meadowfield! ${SEASONS[S.seasonOffset]} on the grass edge of Bellwater.`, imp: false });
  return S;
}

export function objById(S, id) { return S.objects.find(o => o.id === id); }
export function vehById(S, id) { return S.vehicles.find(v => v.id === id); }
export function flightById(S, id) { return S.flights.find(f => f.id === id); }
export function buildings(S) { return S.objects.filter(o => o.type === 'building'); }
export function runways(S) { return S.objects.filter(o => o.type === 'runway'); }
export function stands(S) { return S.objects.filter(o => o.type === 'stand'); }
export function obbOf(b, pad = 0) { return { x: b.x, z: b.z, yaw: b.yaw, hw: b.w / 2 + pad, hd: b.d / 2 + pad }; }
export function highestTier(S) {
  let t = 0;
  for (const b of buildings(S)) if (BUILD[b.kind].tier) t = Math.max(t, BUILD[b.kind].tier);
  return t;
}
export function acFits(size, cls) { return size >= AC[cls].size; }

export function makePilots() {
  return PILOT_NAMES.map(([name, tail]) => ({ name, tail, mood: 0.7, visits: 0, student: STUDENTS.includes(name), soloDone: false }));
}
// bring older saves up to date
export function upgradeSave(S) {
  // update 23a: strip everything the v22 flyable Cessna could have saved (players.X.fly, S.trainer, S.logbook, 'fly' feed lines and
  // income keys). NOTE: S.flights is the live airline/GA traffic list and stays. Players come back on foot, in bounds, on the ramp.
  {
    const tr = S.trainer, shack = (S.objects || []).find(o => o.type === 'building' && o.kind === 'shack');
    const ramp = tr && Number.isFinite(tr.x) && Number.isFinite(tr.z) ? { x: tr.x + 4, z: tr.z + 4 } : shack ? { x: shack.x, z: shack.z + 14 } : { x: -14, z: 6 };
    const inMap = (v) => v && Number.isFinite(v.x) && Number.isFinite(v.z) && v.x > -820 && v.x < 420 && v.z > -228 && v.z < 580;
    for (const k of ['A', 'B']) {
      const p = S.players && S.players[k]; if (!p) continue;
      const wasFly = !!p.fly;
      delete p.fly;
      if (wasFly || !inMap(p)) { p.x = ramp.x; p.z = ramp.z; p.moving = false; p.target = null; p.input = null; }
    }
    delete S.trainer; delete S.logbook; delete S.flightLog;
    if (Array.isArray(S.feed)) for (const e of S.feed) if (e && e.kind === 'fly') e.kind = 'info';
    if (S.stats && S.stats.by) { delete S.stats.by.fly; delete S.stats.by['flight school']; }
  }
  // update 13: every player has an avatar (old saves keep a look close to the one they had until the player edits it)
  for (const k of ['A', 'B']) { const p = S.players[k]; if (p) p.av = p.av ? cleanAv(p.av, k) : defaultAv(p.look === 'traveler' ? 'B' : 'A'); }
  if (!S.prep) S.prep = { seen: {} };
  if (!S.ilsArc) S.ilsArc = { step: hasIlsSave(S) ? 'done' : 'wait' };   // update 14: a field that already has an ILS skips the beat
  for (const k of CREW_KEYS) if (S.crews[k] === undefined) S.crews[k] = 0;
  if (!S.pilots) S.pilots = makePilots();
  if (!S.stats.moods) S.stats.moods = [];
  // update 7: do not inject starter vehicles into existing or new saves
  S.v = Math.max(S.v || 1, 3);
  // v4 (B3): move ownership onto the bigger 15 x 10 parcel grid (old map = columns 6-14, rows 0-5)
  if (S.parcels.length === OLD_PARCEL.cols * OLD_PARCEL.rows) {
    const np = new Array(PARCEL.cols * PARCEL.rows).fill(false);
    S.parcels.forEach((own, i) => { if (own) np[parcelIndex(i % OLD_PARCEL.cols + OLD_PARCEL.colShift, Math.floor(i / OLD_PARCEL.cols))] = true; });
    S.parcels = np;
    for (const n of S.notes || []) if (n.pin && n.pin.type === 'parcel') n.pin.id = parcelIndex(n.pin.id % OLD_PARCEL.cols + OLD_PARCEL.colShift, Math.floor(n.pin.id / OLD_PARCEL.cols));
    for (const f of S.flights || []) { f.cors = []; f.held = []; }
    S.ver.land = (S.ver.land || 0) + 1; S.ver.layout = (S.ver.layout || 0) + 1;
    S.mapMigrated = true;
  }
  // update 9: a tutorial still under way gets its fuel truck out from behind the tower (never touches finished saves)
  if (S.intro && S.intro.step !== 'done') for (const v of S.vehicles) if (v.type === 'fuel' && !v.driver && !v.task && v.x === 14 && v.z === 2) { Object.assign(v, { x: TRUCK_HOME.x, z: TRUCK_HOME.z, yaw: TRUCK_HOME.yaw }); v.home = { ...TRUCK_HOME }; }
  // update 11: the coached first contract. A save that already has airlines (or an airline terminal) keeps them and skips the coaching.
  if (!S.arc) {
    const has = Object.keys(S.contracts || {}).length > 0 || S.objects.some(o => o.type === 'building' && BUILD[o.kind] && BUILD[o.kind].tier >= 2);
    S.arc = { step: has || S.testMode ? 'done' : 'wait' };
    if (S.firstPay === undefined) S.firstPay = has || !!S.testMode;
  }
  // update 12: the crew-hiring beat only coaches fields that go through the first-airline coaching (older saves are never nagged)
  if (!S.crewArc) S.crewArc = { step: (S.arc && S.arc.step === 'done') || S.testMode || S.firstPay || Object.values(S.crews || {}).some(n => n > 0) ? 'done' : 'wait' };
  // update 10: approach lights are now bought; runways that already had them keep them (a tutorial in progress buys its own)
  if (!S.aplMig) {
    S.aplMig = true;
    if (!(S.intro && S.intro.step !== 'done')) for (const r of S.objects) if (r.type === 'runway') {
      r.apl = { a: true, b: true };
      for (const k of ['a', 'b']) { const eb = r.endBlocks && S.blocks && S.blocks.find(b => b.id === r.endBlocks[k]); if (eb) eb.apl = true; }
    }
  }
  // update 24: terminal apron lanes are standard taxiway width
  for (const o of S.objects || []) if (o.type === 'taxiway' && o.parent) o.w = 7;
  // A5: ground already paved never earns build XP again
  if (!S.xpCells) { S.xpCells = {}; for (const b of S.blocks || []) S.xpCells[b.gx + ',' + b.gz] = 1; }
  upgrade25(S);
  upgrade26(S);
  upgrade27(S);
  upgrade28(S);
  upgrade29(S);   // update 29: de-icing visits and taxiway sweeps (fills in S.u29; a plane saved mid de-icing goes back to its taxiway)
  upgrade30(S);   // update 30: dismissed coach hints (S.u30.hide)
  upgrade31(S);   // update 31: game clock anchor (10-minute days), level-up bonus (+ retroactive), build goals
}
// update 25: new fields for the Flight School, Diner, Maintenance Hangar (+ Mechanic), Fuel Farm and FBO. Safe to run on every load:
// it only fills in what is missing, so an update 24 save loads exactly as it was.
export function upgrade25(S) {
  if (!S.mx || !Array.isArray(S.mx.jobs)) S.mx = { jobs: [], n: 0 };
  if (!S.spawn || typeof S.spawn !== 'object') S.spawn = { ga: 8, airline: {} };
  if (!S.spawn.airline) S.spawn.airline = {};
  for (const [k, v] of [['school', 30], ['diner', 40], ['dinerCar', 25], ['biz', 60]]) if (!Number.isFinite(S.spawn[k])) S.spawn[k] = v;
  if (!S.crews) S.crews = {};
  if (!Number.isFinite(S.crews.mech)) S.crews.mech = 0;
  for (const v of S.vehicles || []) if (v.type === 'fuel' && !Number.isFinite(v.gal)) v.gal = U25.fuel.cap;
  if (S.stats) { if (!Number.isFinite(S.stats.tng)) S.stats.tng = 0; if (!Number.isFinite(S.stats.mx)) S.stats.mx = 0; }
  for (const k of ['A', 'B']) { const p = S.players && S.players[k]; if (p && p.mxJob === undefined) p.mxJob = null; }
  // planes saved mid touch-and-go or mid inspection come back in a plain state
  for (const f of S.flights || []) { if (f.mxBy && f.mxBy !== 'mech' && f.mxBy !== 'A' && f.mxBy !== 'B') f.mxBy = null; }
}

// update 26: batch 2 (De-icing Pad, Rental Car Center, Cargo Hangar, Parking Garage, Hotel, Subway). Fills in only what is
// missing, so an update 25 save loads exactly as it was.
export function upgrade26(S) {
  const land = S.stats && Number.isFinite(S.stats.landings) ? S.stats.landings : 0;
  if (!S.u26 || typeof S.u26 !== 'object') S.u26 = { v: 1, saved: 0, frost: 0, cancels: 0, cancelSaves: 0, day: { land, late: 0, cargo: 0 }, hotelNext: null, hotelLast: null };
  const u = S.u26;
  for (const k of ['saved', 'frost', 'cancels', 'cancelSaves']) if (!Number.isFinite(u[k])) u[k] = 0;
  if (!u.day || typeof u.day !== 'object') u.day = { land, late: 0, cargo: 0 };
  for (const k of ['land', 'late', 'cargo']) if (!Number.isFinite(u.day[k])) u.day[k] = k === 'land' ? land : 0;
  if (u.hotelNext !== null && !Number.isFinite(u.hotelNext)) u.hotelNext = null;
  if (u.hotelLast === undefined) u.hotelLast = null;
  if (!S.spawn || typeof S.spawn !== 'object') S.spawn = { ga: 8, airline: {} };
  if (!Number.isFinite(S.spawn.cargo)) S.spawn.cargo = 60;
  if (S.stats) for (const k of ['cargo', 'renters']) if (!Number.isFinite(S.stats[k])) S.stats[k] = 0;
  if (S.ls) for (const k of ['rode', 'returned']) if (!Number.isFinite(S.ls[k])) S.ls[k] = 0;
  for (const f of S.flights || []) if (f.frostWait !== undefined && !Number.isFinite(f.frostWait)) f.frostWait = 0;
}

// update 27: connected ramps / stands share taxi access, flush hangar aprons, clean taxiway edges and compact signs are all derived from
// the blocks, so an update 26 save just needs its derived pavement (stand entries, apron lanes, signs) rebuilt once.
export function upgrade27(S) {
  if (S.u27 && S.u27.v >= 1) return;
  S.u27 = { v: 1 };
  if (S.blocks && S.blocks.length && !(S.intro && S.intro.step !== 'done')) rebuildPavement(S);
  if (!Array.isArray(S.aprLanes)) S.aprLanes = [];
}

// update 28: GA ramp taxilanes are derived from the blocks, so a v26/v27 save rebuilds its pavement once; GA planes already parked on a
// ramp spot are squared up on their new tie-down. Crew workers (v.crew) start back at their posts. Fills in only what is missing,
// so buildings, money, levels, vehicles and hired crew all load exactly as they were.
export { upgrade29, upgrade30, upgrade31 };
export function upgrade28(S) {
  for (const v of S.vehicles || []) if (v.crew && (typeof v.crew !== 'object' || !v.crew.st)) delete v.crew;
  if (S.u28 && S.u28.v >= 1) return;
  S.u28 = { v: 1 };
  const intro = S.intro && S.intro.step !== 'done';
  if (S.blocks && S.blocks.length && !intro) rebuildPavement(S);
  if (!Array.isArray(S.gaLanes)) S.gaLanes = [];
  if (!Array.isArray(S.gaStrips)) S.gaStrips = [];
  for (const f of S.flights || []) {
    if (f.phase !== 'parked' || !f.plan || !f.plan.stand) continue;
    const st = (S.objects || []).find(o => o.id === f.plan.stand);
    if (st && st.ramp) { f.x = st.b.x; f.z = st.b.z; f.yaw = st.pyaw; f.parkYaw = null; f.held = []; f.cors = []; }
  }
}

function hasIlsSave(S) { return (S.objects || []).some(o => o.type === 'runway' && o.ils && Object.values(o.ils).some(Boolean)) || (S.blocks || []).some(b => b.ils); }
