// LocalTransport: runs the authoritative sim inside the page and persists to localStorage.
// The UI only talks to a transport through send(cmd) / state / update(dt), so a future
// RemoteTransport (WebSocket to a Node server running js/sim/*) can drop in without UI changes.
import { migrateLandside, lsInit, migrateHighway } from '../sim/landside.js';
import { migrateInside } from '../sim/interior.js';
import { createAirport, makeCode } from '../sim/world.js';
import { tick, catchUp, catchUpShort, setOnline, getGraph, seedParked } from '../sim/sim.js';
import { apply } from '../sim/commands.js';
import { migrateToBlocks, rebuildPavement } from '../sim/blocks.js';
import { upgradeSave } from '../sim/world.js';
import { cleanAv } from '../sim/avatar.js';
import { setTestMode } from '../sim/commands.js';
import { DEV } from '../dev.js';
import { introBlocks, introOn } from '../sim/intro.js';
import * as Sync from './sync.js';   // update 30: signed-in players also keep a cloud copy (no-op when signed out)

const META = 'mf:meta';
const SAVE = (c) => 'mf:save:' + c;

export function readMeta() {
  try { return JSON.parse(localStorage.getItem(META)) || { saves: {}, last: null, settings: {} }; }
  catch (e) { return { saves: {}, last: null, settings: {} }; }
}
export function writeMeta(m) { try { localStorage.setItem(META, JSON.stringify(m)); } catch (e) { } }

export class LocalTransport {
  constructor() { this.S = null; this.me = 'A'; this.saveT = 0; this.kind = 'local'; }
  get state() { return this.S; }

  static saves() { const m = readMeta(); return Object.entries(m.saves).sort((a, b) => b[1].updated - a[1].updated).map(([code, v]) => ({ code, ...v })); }
  static exists(code) { try { return !!localStorage.getItem(SAVE(code)); } catch (e) { return false; } }

  create(name, testMode = false, airportName = '', av = null) {
    let code;
    do { code = makeCode(); } while (LocalTransport.exists(code));
    this.S = createAirport({ code, playerName: name, testMode, airportName });
    this.S.lastTick = Date.now();   // real time; catch-up must never read the wall clock as game time
    if (av) this.S.players.A.av = cleanAv(av, 'A');
    upgradeSave(this.S);
    this.me = 'A';
    setOnline(this.S, 'A', true);
    if (!introBlocks(this.S)) seedParked(this.S);
    this.persist(true);
    return { code, recap: null };
  }

  // open an existing save as a given slot; returns recap info (offline catch-up)
  open(code, slot, name) {
    let raw;
    try { raw = localStorage.getItem(SAVE(code)); } catch (e) { raw = null; }
    if (!raw) return null;
    return this.load(JSON.parse(raw), slot, name);
  }
  static readLocal(code) { try { const r = localStorage.getItem(SAVE(code)); return r ? JSON.parse(r) : null; } catch (e) { return null; } }

  // update 23b: take any airport state (local file, cloud copy, partner's snapshot) as `slot`; returns recap info (offline catch-up)
  load(S, slot, name) {
    this.S = S;
    upgradeSave(S);
    const migrated = migrateToBlocks(S);
    if (!migrated && S.v < 4) rebuildPavement(S);   // adds hold lines, signs, widths, multi-edge links
    S.v = 4;
    try { if (migrateLandside(S) && S.ls.migrated && S.ls.migrated.linked) S.feed.push({ t: S.simTime, rt: Date.now(), kind: 'build', text: `🛣️ Hwy 9 now runs past the airport. Your terminal got a short free road from the highway and a small parking lot, so travelers can keep driving in.`, imp: true }); } catch (e) { console.warn('landside migration', e); if (!S.ls) S.ls = lsInit(S); S.ls.legacy = true; }   // update 17
    try { if (migrateHighway(S)) { const sp = S.ls.spur || {}; S.feed.push({ t: S.simTime, rt: Date.now(), kind: 'build', text: sp.none ? '🛣️ Hwy 9 moved to the far north edge of the map so it never cuts through your airport.' : sp.linked ? '🛣️ Hwy 9 moved to the far north edge of the map so it never cuts through your airport. A free access road now links it to your roads, so everything stays connected.' : '🛣️ Hwy 9 moved to the far north edge of the map so it never cuts through your airport. A free access road comes down to the edge of your land: start your roads from its end.', imp: true }); } } catch (e) { console.warn('highway move', e); }   // update 24
    try { if (migrateInside(S) && S.objects.some(o => o.type === 'building' && ['shack', 'regional', 'commuter', 'mainline', 'hub'].includes(o.kind))) S.feed.push({ t: S.simTime, rt: Date.now(), kind: 'inside', text: '🚪 You can walk inside your terminals now: walk into the doors (or tap the building → Go inside). Each one has a lobby that grows with the terminal, and the hammer gets an Inside tab for seats, shops and more.', imp: true }); } catch (e) { console.warn('inside migrate', e); }   // update 19
    if (migrated) S.feed.push({ t: S.simTime, rt: Date.now(), kind: 'build', text: 'Meadowfield 2: runways, taxiways and stands were converted to grid blocks.', imp: true });
    const now = Date.now();
    // anyone marked online in the save was disconnected: release vehicles
    for (const k of ['A', 'B']) setOnline(S, k, false, S.players[k].lastSeen || S.lastTick);
    const elapsed = Math.max(0, (now - (S.lastTick || now)) / 1000);
    let sum = null;
    if (elapsed > 5 && !introOn(S)) sum = elapsed <= 150 ? catchUpShort(S, elapsed) : catchUp(S, elapsed);   // A11: any real absence gets a recap (update 8: not while the tutorial is running)
    S.lastTick = now;
    // update 6: Test mode is gone for players. Old test airports switch to normal rules (nothing is wiped).
    if (S.testMode && !DEV) setTestMode(S, slot === 'B' ? 'B' : 'A', false);
    if (name && slot === 'B' && !S.players.B.name) S.players.B.name = name;
    if (name && slot === 'A' && !S.players.A.name) S.players.A.name = name;
    this.me = slot;
    const p = S.players[slot];
    const lastSeen = p.lastSeen || S.created;
    setOnline(S, slot, true, now);
    const firstJoin = slot === 'B' && !p.joined && (p.joined = true);
    this.persist(true);
    return { sum, lastSeen, elapsed, firstJoin };
  }

  switchSlot(slot, name) {
    const S = this.S;
    setOnline(S, this.me, false);
    S.players[this.me].lastSeen = Date.now();
    this.me = slot;
    if (name && !S.players[slot].name) S.players[slot].name = name;
    const lastSeen = S.players[slot].lastSeen || S.created;
    const firstJoin = slot === 'B' && !S.players.B.joined;
    S.players[slot].joined = true;
    setOnline(S, slot, true);
    this.persist(true);
    return { lastSeen, firstJoin };
  }

  send(cmd) {
    if (!this.S) return { ok: false };
    const r = apply(this.S, this.me, cmd);
    if (r.ok && cmd.type !== 'input' && cmd.type !== 'walkTo') this.dirty = true;
    return r;
  }

  update(dt) {
    const S = this.S;
    if (!S) return;
    // fixed sub-steps for stable motion
    let left = Math.min(dt, 0.5);
    while (left > 0) { const st = Math.min(0.05, left); tick(S, st); left -= st; }
    S.lastTick = Date.now();
    this.saveT += dt;
    if (this.saveT > 5 || this.dirty) { this.persist(); }
  }

  persist(force) {
    const S = this.S; if (!S) return;
    this.saveT = 0; this.dirty = false;
    S.lastTick = Date.now();
    try {
      localStorage.setItem(SAVE(S.code), JSON.stringify(S));
      const m = readMeta();
      m.saves[S.code] = { name: S.name, slot: this.me, updated: Date.now(), testMode: S.testMode, level: S.level, players: [S.players.A.name, S.players.B.name].filter(Boolean) };
      if (S.room) {   // update 23b: a shared airport remembers its room, my permanent seat and the last cloud revision
        m.saves[S.code].room = S.room; m.saves[S.code].rev = S.rev || 0;
        (m.rooms = m.rooms || {})[S.room] = { slot: this.me, code: S.code, updated: Date.now() };
      }
      m.last = S.code;
      writeMeta(m);
      Sync.setActive(S.code); Sync.mark(S.code);
    } catch (e) { console.warn('save failed', e); }
  }

  goAway() {
    // page hidden / closed: player logs off, vehicle released, state saved with timestamp
    if (!this.S) return;
    setOnline(this.S, this.me, false);
    this.persist(true);
    Sync.flush();
  }
  comeBack() {
    const S = this.S; if (!S) return null;
    const now = Date.now();
    const elapsed = Math.max(0, (now - (S.lastTick || now)) / 1000);
    const lastSeen = S.players[this.me].lastSeen;
    let sum = null;
    if (elapsed > 5 && !introOn(S)) sum = elapsed <= 150 ? catchUpShort(S, elapsed) : catchUp(S, elapsed);
    S.lastTick = now;
    setOnline(S, this.me, true);
    return { sum, elapsed, lastSeen };
  }

  exportSave() { return btoa(unescape(encodeURIComponent(JSON.stringify(this.S)))); }
  static importSave(text) {
    const S = JSON.parse(decodeURIComponent(escape(atob(text.trim()))));
    if (!S || !S.code || !S.objects) throw new Error('Not a Meadowfield save');
    localStorage.setItem(SAVE(S.code), JSON.stringify(S));
    const m = readMeta(); m.saves[S.code] = { name: S.name, slot: 'A', updated: Date.now(), testMode: S.testMode, level: S.level, players: [S.players.A.name, S.players.B.name].filter(Boolean) }; writeMeta(m);
    Sync.mark(S.code);
    return S.code;
  }
  static remove(code) { try { localStorage.removeItem(SAVE(code)); const m = readMeta(); delete m.saves[code]; if (m.last === code) m.last = null; for (const r of Object.keys(m.rooms || {})) if (m.rooms[r].code === code) delete m.rooms[r]; writeMeta(m); Sync.removed(code); } catch (e) { } }
}
