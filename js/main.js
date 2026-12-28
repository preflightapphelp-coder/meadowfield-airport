// Meadowfield client: rendering loop, touch input, build mode, HUD. Talks to the sim only via a transport.
import { Renderer } from './engine/renderer.js';
import { MB } from './engine/mesh.js';
import { trs, ident } from './engine/math.js';
import { World3D } from './render/scene.js';
import { IsoCam } from './render/camera.js';
import { buildingMesh, PAL } from './render/models.js';
import { LocalTransport, readMeta, writeMeta } from './net/local.js';
import * as Auth from './net/auth.js';   // update 30: optional sign-in + cloud saves
import * as Sync from './net/sync.js';
import { HostTransport, GuestTransport, Rooms, otherSlot } from './net/coop.js';
import { introOn, buildLocked, nearestTarget, fixProgress, targets, REPAIRS, stripRough } from './sim/intro.js';
import { DEV } from './dev.js';
import { BUILD, AC, AIRLINES, ARC, VEHICLES, LEVEL_XP, MAX_LEVEL, WEATHER_KINDS, SEASONS, FT_PER_UNIT, ft } from './sim/data.js';
import { suggestTerminal, connectorPath } from './sim/siting.js';
import { apply as applyCmd } from './sim/commands.js';
import { previewBuild, snapPoint, snapAngle, nearbyVehicle, nearbyParkedNeedingFuel, nearbyBroken, buildingBusy } from './sim/commands.js';
import { getGraph, rwyEnds, rwyName, rwyStatus, tick as simTick } from './sim/sim.js';
import { dijkstra } from './sim/graph.js';
import { createAirport, parcelAt, parcelRect, terminalLayout, objById, obbOf, PLAYER_LOOKS } from './sim/world.js';
import * as WX from './sim/weather.js';
import { fmtMoney, toWorld, distToSeg, inOBB, compassOf, rwyNum, clamp } from './sim/util.js';
import { UI } from './game/ui.js';
import { avKey } from './sim/avatar.js';
import { activityOf } from './sim/presence.js';
import { Sound } from './game/audio.js';
import { moodFace, flightMood, patienceFor } from './sim/jobs.js';
import { connectionCells, cellBlockedByObjects, rectAnchors } from './sim/blocks.js';
import { landDoor, roadDoor, SVC_KINDS, spurEnd, roadNet } from './sim/landside.js';
import { TERMINAL_KINDS, acFor, U25 } from './sim/data.js';
import { nearbyMx, fuelCostOf, truckGal, galNeed, fuelSources } from './sim/u25.js';   // update 25
import { buildGoalView } from './sim/u31.js';   // update 31
import { portrait, emptyPortrait } from './game/portraits.js';
import { standWidth } from './sim/graph.js';
import { buildingOf, roomBase, fromRoom, toRoom, layoutOf, entryDoors, doorAt, nearDoor, insideBuildings, tierOf, INSIDE, itemAt, openTasks, TASK_TXT, IN_CFG, checkPlace, itemLocked } from './sim/interior.js';
import { interiorItems, interiorLighting } from './render/interior.js';
import { fuelClock, fuelPose, FP } from './render/fueling.js';
import { blockTool, CELL, cellAt, ckey, occMap, toolBlock, rowAnchors, previewBlocks, blockCells, snapBuilding, hwyRow, onHighway, cellCenter } from './sim/blocks.js';
// update 20: roads, taxiways and runways are laid point to point (tap start, tap end, Confirm), never by dragging
// update 24: where a road may end: airline terminal curbs, the Pilot Shack's back door, and the fire station, fuel pump, fuel farm and tower
function roadDoors(S) { return S.objects.filter(o => o.type === 'building' && (TERMINAL_KINDS.includes(o.kind) || SVC_KINDS.includes(o.kind))).map(o => TERMINAL_KINDS.includes(o.kind) ? landDoor(o) : roadDoor(o)).filter(Boolean); }
export const LINE_TOOLS = ['road', 'taxiway', 'runway', 'pad'];   // update 24: concrete fills the rectangle between two taps
// update 20 scale pass: the default field view is closer (was 40 world units half-height) so people and planes read on a phone
export const FIELD_ZOOM = 24;

const $ = (id) => document.getElementById(id);

// update 6: one coherent tutorial driven by the shared run-down start (S.intro), so co-op partners share it
export const TUT = [
  { id: 'strip', title: 'Clear the strip' },
  { id: 'fbo', title: 'Fix up the FBO' },
  { id: 'pump', title: 'Fix the fuel pump' },
  { id: 'land', title: 'Your first plane!' },
  { id: 'marshal', title: 'Marshal it in' },
  { id: 'fuel', title: 'Fuel it up' },
  { id: 'build', title: 'Open for business' },
];

class Game {
  constructor() {
    this.canvas = $('gl');
    try { this.R = new Renderer(this.canvas); }
    catch (e) { this.fatal('Your browser could not start 3D graphics (WebGL2). Try the latest Safari or Chrome.<br><br><small>' + e.message + '</small>'); throw e; }
    this.world = new World3D(this.R);
    this.cam = new IsoCam();
    this.T = new HostTransport();
    this.T.onNet = (t, d) => this.onNet(t, d);
    this.rooms = new Rooms(this);   // update 23b: cloud-saved co-op, automatic host handoff
    this.T.mgr = this.rooms;
    const meta = readMeta();
    this.settings = Object.assign({ alerts: 'important', mute: false, sfx: 0.7, fx: 0.7 }, meta.settings || {});
    if (!['low', 'normal', 'sharp'].includes(this.settings.gfx)) this.settings.gfx = 'normal';   // A16: default Normal (phones and desktop)
    delete this.settings.hq; delete this.settings.shadows;
    this.sound = new Sound(this.settings);
    this.blockWidth = 2;
    const unlock = () => this.sound.unlock();
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
    this.mode = 'play'; this.tool = null; this.snap = true;
    this.draw = null; this.place = null; this.preview = null;
    this.stick = { x: 0, y: 0 }; this.keys = new Set(); this.keyT = {}; this.keyLast = 0;
    this.sel = null; this.pinPick = null; this.tapFx = null;
    this.ptrs = new Map(); this.gesture = null;
    this.hudT = 0; this.actT = 0; this.time = 0;
    this.ghostMesh = this.R.mesh(new MB());
    this.labels = new Map();
    this.seenFeed = 0;
    this.demo = createAirport({ code: 'DEMO', playerName: 'Demo', testMode: true, seed: 3, rundown: false });
    for (let i = 0; i < 400; i++) simTick(this.demo, 0.1);
    this.ui = new UI(this);
    this.bindInput();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => this.resize());
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.canvas);
    const watchDpr = () => { const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`); mq.addEventListener('change', () => { this.resize(); watchDpr(); }, { once: true }); };
    try { watchDpr(); } catch (e) {}
    document.addEventListener('visibilitychange', () => this.onVisibility());
    const markInput = () => { this._lastInput = performance.now(); };
    for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, markInput, { passive: true, capture: true });
    this._lastInput = performance.now();
    window.addEventListener('pagehide', () => { if (this.T.closing) this.T.closing(); this.T.goAway(); });
    Auth.init(); Sync.init();   // update 30: a saved sign-in refreshes itself and merges saves in the background; signed out does nothing
    this.ui.showJoin();
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }
  get S() { return this.T.state; }
  get me() { return this.T.me; }
  fatal(html) { const f = $('fatal'); f.innerHTML = html; f.classList.remove('hidden'); }
  saveSettings() { const m = readMeta(); m.settings = this.settings; writeMeta(m); this.sound.applyVolumes(); this.resize(); }

  // A1: size everything from the canvas's real on-screen box (CSS px). The backbuffer resolution is a separate,
  // purely visual choice (Graphics setting) and never touches input coordinates.
  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, r.width || window.innerWidth), h = Math.max(1, r.height || window.innerHeight);
    const g = this.settings.gfx, dev = window.devicePixelRatio || 1;
    const phone = Math.min(window.screen.width || 9999, window.screen.height || 9999) <= 500 || (navigator.maxTouchPoints > 1 && Math.min(w, h) <= 500);
    const saver = !!this.settings.battery;
    const GFX = { low: { dpr: 0.75, cap: 0.9e6, shadow: 0 }, normal: phone ? { dpr: 1.15, cap: 1.3e6, shadow: 768 } : { dpr: 1.5, cap: 2.4e6, shadow: 1024 }, sharp: { dpr: 3, cap: 8.3e6, shadow: 2048 } }[g];
    if (saver) { GFX.dpr = Math.min(GFX.dpr, 1); GFX.cap = Math.min(GFX.cap, 0.9e6); GFX.shadow = GFX.shadow ? 512 : 0; }
    let dpr = Math.min(dev, GFX.dpr);
    if (w * h * dpr * dpr > GFX.cap) dpr = Math.sqrt(GFX.cap / (w * h));
    this.R.resize(w, h, dpr);
    this.R.shadowsEnabled = GFX.shadow > 0;
    if (GFX.shadow && this.R.shadowSize !== GFX.shadow) this.R.setShadowSize(GFX.shadow);
    this.cam.setSize(w, h);
    this.rect = r;
  }
  // map a pointer event (client px) into camera space via the canvas's bounding box
  toLocal(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * this.cam.w / (r.width || 1), y: (e.clientY - r.top) * this.cam.h / (r.height || 1) };
  }

  // ------------------------------------------------------------ session start
  started(info) {
    $('join').classList.add('hidden');
    $('hud').classList.remove('hidden');
    const p = this.S.players[this.me];
    this.cam.target = { x: p.x, z: p.z }; this.cam.follow = true; this.cam.zoom = FIELD_ZOOM;
    this.seenFeed = this.S.feed.length;
    if (this.T.kind !== 'guest') { const m = readMeta(); m.last = this.S.code; writeMeta(m); }
    if (info && (info.firstJoin || this.recapDue(info))) this.ui.showRecap(info);
    this.updateHUD(true);
  }

  // ------------------------------------------------------------ update 5: live co-op
  // Host: start/stop sharing this airport. Guest: join a partner's airport by room code.
  startHosting() {
    // a brand-new room, or (update 23b) re-entering the room this airport already has: probe first so we never fork the airport
    if (this.S.room) { const room = this.S.room, nm = this.S.players[this.me].name; this.joinOnline(room, nm, { slot: this.me }).catch(e => this.ui.toast(e.message || 'Couldn’t connect', 'bad')); return room; }
    const room = this.T.startHosting(); this.updateHUD(true); return room;
  }
  // swap the transport (join, promote to host, step down to guest). The sim state S and the channel carry over.
  setTransport(t) {
    t.onNet = (ty, d) => this.onNet(ty, d); t.mgr = this.rooms;
    this.T = t;
    if (this.S) { this._mk = null; this._ok = null; this.updateHUD(true); this.updateNetChip(); }
  }
  refreshAfterLoad() { this._mk = null; this._ok = null; if (this.S) { this.updateHUD(true); this.updateNetChip(); } }
  // join or reopen a room: probes for a live host first; no host means this phone hosts from the newest local or cloud copy
  async joinOnline(room, name, o = {}) {
    const old = this.T;
    const seat = (readMeta().rooms || {})[String(room).toUpperCase()];
    const slot = o.slot || (seat && seat.slot) || 'B';
    const info = await this.rooms.enter(room, slot, { name, local: o.local });
    if (old !== this.T && old.S && old.goAway) { try { old.goAway(); } catch (e) { } }
    this.started(info);
    const S = this.S, pn = S.players[otherSlot(this.me)].name || 'your partner';
    this.ui.toast(info.role === 'host' ? `You're at ${S.name || 'the airport'} · room ${S.room}. ${pn} can join any time.` : `You're at ${S.name || 'the airport'} with ${pn}! 👋`, 'imp');
    return info;
  }
  // open one of the saves on this phone (shared airports go through the room flow)
  async openSave(code, slot, name) {
    const raw = LocalTransport.readLocal(code);
    if (!raw) return null;
    if (raw.room) return this.joinOnline(raw.room, name, { slot, local: raw });
    const old = this.T;
    if (old.S && old.goAway) old.goAway();
    const info = this.T.open(code, slot, name);
    if (info) this.started(info);
    return info;
  }
  leaveOnline() { if (this.T.leave) this.T.leave(); }
  onNet(type, d) {
    const ui = this.ui; if (!ui) return;
    const S = this.S, pn = S && S.players[otherSlot(this.me)] && S.players[otherSlot(this.me)].name || 'Your partner';
    if (type === 'joined') { ui.toast(`👋 ${d} joined your airport`, 'imp'); }
    if (type === 'left') ui.toast(`${d} left. Their progress is saved in this airport.`, '');
    if (type === 'rejected') ui.toast(d || 'The host’s airport said no to that', 'bad');
    if (type === 'hostLost') ui.toast(`Lost touch with ${pn}. Reconnecting…`, 'bad');
    if (type === 'hostBack') ui.toast(`Back with ${pn} ✈︎`, 'imp');
    if (type === 'promoted') ui.toast(`You're hosting now — keep playing!`, 'imp');   // update 23b: the partner left, the airport carries on here
    if (type === 'steppedDown') ui.toast(`${d || pn} is hosting. You're back together ✈︎`, 'imp');
    if (type === 'resumedFromCloud') ui.toast('Loaded the latest saved airport', '');
    if (type === 'full') ui.toast('That airport already has two players.', 'bad');
    if (this.S) this.updateNetChip();
    if (ui.open && ui.live && /status|joined|left|host|promoted|steppedDown/.test(type)) { try { ui.live(); } catch (e) { } }
  }
  updateNetChip() {
    const el = $('netChip'); if (!el) return;
    const T = this.T, S = this.S;
    let txt = '', cls = '';
    const other = otherSlot(this.me), on = S.players[other].name || 'Partner';
    if (T.kind === 'guest') {
      if (T.hostLost || T.netState !== 'joined') { txt = '🟡 …'; cls = 'warn'; }
      else txt = `🟢 ${on}`;
    } else if (T.hosting) {
      if (T.netState !== 'joined') { txt = '🟡 ' + S.room; cls = 'warn'; }
      else if (T.partnerHere) txt = `🟢 ${on} here`;
      else txt = '📡 ' + S.room;
    }
    $('pauseVeil').classList.add('hidden');   // update 23b: there is no "Field paused" wall any more; the partner takes over
    let act = activityOf(S, other);
    const tnow = performance.now();
    if (act) { this._act = { text: act, t: tnow }; } else if (this._act && tnow - this._act.t < 2500) act = this._act.text;
    $('presence').textContent = act; $('presence').classList.toggle('hidden', !act);
    el.textContent = txt;
    el.classList.toggle('hidden', !txt);
    el.classList.toggle('warn', cls === 'warn');
  }

  // A11: Test mode shows the recap after any absence (5 s+); normal play after a minute away
  recapDue(info) { return !!info.sum && info.elapsed >= (this.S.testMode ? 5 : 60); }
  onVisibility() {
    if (!this.S) return;
    if (document.hidden) { this.T.goAway(); this.sound.suspend(); }
    else {
      this.sound.resume();
      const r = this.T.comeBack();
      this.last = performance.now();
      if (r && this.recapDue(r)) this.ui.showRecap(r);
    }
  }

  // ------------------------------------------------------------ main loop
  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    // update 34: cap the frame rate (about 30 fps, 20 fps in Battery saver) so phones stay cooler.
    // Hidden tabs draw nothing; an idle airport (no touch for 20 s) drops to about 15 fps.
    if (document.hidden) { this.last = now; return; }
    const saver = !!(this.settings && this.settings.battery);
    const idle = this._lastInput && now - this._lastInput > 20000 && !(this.stick && (this.stick.x || this.stick.y));
    const minGap = idle ? 66 : saver ? 49 : 32.5;
    if (this._lastFrame && now - this._lastFrame < minGap) return;
    this._lastFrame = this._lastFrame && now - this._lastFrame < 200 ? this._lastFrame + minGap : now;
    const dt = Math.min(0.5, (now - this.last) / 1000);
    this.last = now; this.time += dt;
    const S = this.S || this.demo;
    if (this.S) {
      // stick + keyboard -> world direction
      let sx = this.stick.x, sy = this.stick.y;
      // A7: keys count while held, and a quick tap still gives a short, visible step (latched ~0.25 s)
      const k = this.keys, tnow = performance.now(), on = (a, b) => k.has(a) || k.has(b) || tnow - (this.keyT[a] || 0) < 250 || tnow - (this.keyT[b] || 0) < 250;
      if (k.size || tnow - this.keyLast < 250) { sx += (on('d', 'arrowright') ? 1 : 0) - (on('a', 'arrowleft') ? 1 : 0); sy += (on('s', 'arrowdown') ? 1 : 0) - (on('w', 'arrowup') ? 1 : 0); }
      const mag = Math.min(1, Math.hypot(sx, sy));
      const wv = this.cam.stickToWorld(sx, sy);
      const l = Math.hypot(wv.x, wv.z) || 1;
      this.T.send({ type: 'input', x: wv.x / l * mag, z: wv.z / l * mag });
      if (mag > 0.1) { this.cam.follow = true; if (this.camGuide) this.camGuide.user = true; }
      this.T.update(dt);
      this.drainEvents();
      const p = S.players[this.me];
      try { this.insideTick(dt); } catch (e) { if (!this._inTickErr) { this._inTickErr = true; console.warn('inside', e); } }   // update 19
      if (!p.inside) { this.introCam(dt, p); this.watchCam(dt); }   // update 19: no field camera tours while inside
      if (this._zoomTo != null) { const dz = this._zoomTo - this.cam.zoom; this.cam.zoom += dz * Math.min(1, dt * 5); if (Math.abs(dz) < 0.25) { this.cam.zoom = this._zoomTo; this._zoomTo = null; } }   // update 28: eased zoom changes (no jumps)
      this.cam.update(dt, p);
      this.sound.update(p, S.flights);
      {   // update 16: vehicle sounds (door, engine start, idle hum) and work sounds
        const dv = p.vehicle && S.vehicles.find(v => v.id === p.vehicle);
        this.sound.vehicle(dv ? dv.type : null, dv ? dv.spd : 0);
        const fixing = !!fixProgress(S, this.me); if (fixing) this._fixSeen = performance.now();   // the tutorial repair has a real duration, so the sounds follow it exactly
        this.sound.work(fixing || !!(this._workUntil && performance.now() < this._workUntil));
        // update 20: fueling pump + flow while the nozzle is on the wing
        const ft = p.fuelJob ? fuelClock(this._fuelClk || (this._fuelClk = {}), 'me', p.fuelJob, this.time) : null;
        if (!p.fuelJob && this._fuelClk) delete this._fuelClk.me;
        this.sound.fuel(ft !== null && ft >= FP.reach - 0.05 && ft < FP.pump + 0.1);
        // update 20: very faint footsteps on each foot fall (none while driving or fueling)
        const stepI = Math.floor((this.time * 10 - Math.PI / 2) / Math.PI);
        if (p.moving && !p.vehicle && stepI !== this._stepI) this.sound.step(this.surfaceAt(p));
        this._stepI = stepI;
      }
    } else {
      simTick(S, dt);
      this.cam.follow = false;
      this.cam.target.x = Math.sin(this.time * 0.05) * 30 - 10; this.cam.target.z = -10 + Math.cos(this.time * 0.05) * 20;
      this.cam.zoom = 62;
      this.cam.update(dt, null);
    }
    // draw
    const ui = { highlight: this.sel, ghost: this.ghostItems(), g: this };   // update 15: the renderer's Low-graphics checks read ui.g (it was never passed before)
    const inB = this.S ? buildingOf(S, S.players[this.me]) : null;   // update 19: inside a terminal: draw only the room (the field sim keeps running)
    let items, L, parts;
    if (inB && roomBase(S, inB)) {
      items = interiorItems(this.world, S, inB, this.cam, this.time, ui).items;
      L = interiorLighting(this.world.lighting(S, this.cam, this.time), S, this.cam);
      parts = [];
    } else {
      items = this.world.frame(S, this.cam, this.time, ui);
      L = this.world.lighting(S, this.cam, this.time);
      parts = this.world.particles(S, this.cam, this.time);
      const grid = this.gridLines();
      if (grid) parts.push(grid);
    }
    this.R.render({ ...L, vp: this.cam.vp, items, particles: parts });
    if (this.S) {
      this.hudT -= dt; this.actT -= dt;
      if (this.hudT <= 0) { this.hudT = 0.25; this.updateHUD(); }
      if (this.actT <= 0) { this.actT = 0.15; this.updateActions(); }
      this.updateLabels();
    }
    if (this.tapFx) { this.tapFx.t -= dt; if (this.tapFx.t <= 0) this.tapFx = null; }
  }

  // visible build grid (cell edges at x = 10i+5, z = 10j), drawn as faint lines around the view
  gridLines() {
    if (this.mode !== 'build' || !this.tool || this.tool === 'land') return null;
    const B = BUILD[this.tool];
    if (!B || !(B.kind === 'block' || B.kind === 'place' || this.tool === 'bulldoze')) return null;
    const E = Math.min(260, Math.max(70, this.cam.zoom * 2.3));
    const cx = Math.round(this.cam.target.x / CELL) * CELL, cz = Math.round(this.cam.target.z / CELL) * CELL;
    const key = cx + ',' + cz + ',' + E;
    if (this._gridKey !== key) {
      const v = [];
      for (let x = cx - E - 5; x <= cx + E + 5; x += CELL) v.push(x, 0.2, cz - E, x, 0.2, cz + E);
      for (let z = cz - E; z <= cz + E; z += CELL) v.push(cx - E - 5, 0.2, z, cx + E + 5, 0.2, z);
      this._grid = new Float32Array(v); this._gridKey = key;
    }
    return { mode: 'lines', data: this._grid, color: [1, 1, 1, 0.38] };
  }

  drainEvents() {
    const S = this.S;
    if (!S._events || !S._events.length) return;
    const evs = S._events; S._events = [];
    for (const ev of evs) {
      // update 16: construction, storm/weather prep and repairs play hammer + saw for a short while (the sound stops by itself)
      if (ev.type === 'built' && ev.slot === this.me) { const prep = ['ils', 'papi', 'pave', 'firestation'].includes(ev.tool), big = BUILD[ev.tool] && BUILD[ev.tool].size && BUILD[ev.tool].size !== 'small'; this._workUntil = performance.now() + (prep ? 4500 : big ? 4000 : 2200); }
      if (ev.type === 'feed' && ev.e.kind === 'repair' && ev.e.by === this.me && !(this._fixSeen && performance.now() - this._fixSeen < 800)) this._workUntil = performance.now() + 2800;
      if (ev.type === 'feed') {
        const e = ev.e;
        const a = this.settings.alerts;
        if (e.by === this.me || e.kind === 'level') continue;
        if (a === 'all' || (a === 'important' && e.imp)) this.ui.toast(e.text, e.imp ? (e.kind === 'divert' || e.kind === 'broken' ? 'bad' : 'imp') : '', e.fid ? () => this.openFlight(e.fid) : (e.kind === 'weather' && /Heads-up/.test(e.text)) ? () => this.ui.openWeather() : null);
      }
      if (ev.type === 'levelup') this.ui.toast(`⭐ Airport level ${ev.level}!${ev.bonus ? ` +${fmtMoney(ev.bonus)} level-up bonus` : ''}`, 'lvl');   // update 31
      if (ev.type === 'bonus' && ev.text) this.ui.toast(ev.text, 'lvl');   // update 31: retroactive level bonus / build goals caught up (once)
      this.tutEvent(ev);
    }
  }

  // ------------------------------------------------------------ tutorial (update 6: run-down start)
  tutText() {
    const S = this.S, I = S.intro; if (!I) return '';
    const f = I.fid && S.flights.find(f => f.id === I.fid), call = f ? f.call : 'The Cessna';
    const done = I.spots.filter(s => s.done).length;
    return {
      strip: `This strip hasn't seen a plane in years. Walk to each 🔧 marker on the strip (drag the stick or tap the grass), then tap <b>Repair</b> to clear the debris and patch the potholes. <b>${done}/${I.spots.length}</b> fixed.`,
      fbo: `Pilots need somewhere to sit. Walk to the old FBO shack and tap <b>Repair</b> for new windows, fresh paint and the sign back up (${'$' + REPAIRS.fbo.cost.toLocaleString()}).`,
      pump: `No fuel, no customers. Walk to the rusty fuel pump and tap <b>Repair</b> (${'$' + REPAIRS.pump.cost.toLocaleString()}).`,
      land: `📻 ${call} is calling in. Watch it land!`,
      marshal: `${call} is taxiing in. Stand by the 🦺 tie-down and tap <b>Marshal</b> to wave it in (+$20 tip).`,
      fuel: `${call} is parked and needs fuel. Walk to the yellow ⛽ fuel truck (tap <b>Walk there</b>), tap <b>Drive</b>, steer next to the plane and tap <b>⛽ Refuel</b>: it sells for ${fmtMoney(AC.ga.fuel)}, the avgas costs ${fmtMoney(AC.ga.fuelCost)}.`,
      build: `💰 You got paid! The airport is open for business. Tap the blue <b>hammer</b> and add a GA tie-down next to the taxiway so more planes can park.`,
    }[I.step] || '';
  }
  // update 28: one-line versions of the tutorial steps for the compact phone card (the full text is one tap away: "More")
  tutShort() {
    const S = this.S, I = S.intro; if (!I) return '';
    const f = I.fid && S.flights.find(f => f.id === I.fid), call = f ? f.call : 'the Cessna';
    const done = I.spots.filter(s => s.done).length;
    return {
      strip: `🔧 Walk to each marker on the strip, tap <b>Repair</b> · <b>${done}/${I.spots.length}</b>`,
      fbo: `🔧 Walk to the old FBO shack, tap <b>Repair</b> (${'$' + REPAIRS.fbo.cost.toLocaleString()})`,
      pump: `⛽ Walk to the rusty fuel pump, tap <b>Repair</b> (${'$' + REPAIRS.pump.cost.toLocaleString()})`,
      land: `📻 ${call} is calling in. Watch it land!`,
      marshal: `🦺 Stand by the tie-down, tap <b>Marshal</b> (+$20 tip)`,
      fuel: `⛽ <b>Drive</b> the fuel truck to ${call}, tap <b>Refuel</b>`,
      build: `💰 Paid! Tap the <b>hammer</b>, add a GA tie-down`,
    }[I.step] || '';
  }
  drainTut(ev) {
    const S = this.S;
    if (ev.type === 'fixed') {
      this.actT = 0;
      const I = S.intro, left = I ? I.spots.filter(s => !s.done).length : 0;
      if (ev.kind === 'spot') this.ui.toast(left ? `✨ Pothole patched (${I.spots.length - left}/${I.spots.length})` : '✨ The strip is smooth again!', 'imp');
      else if (ev.slot === this.me) this.ui.toast(ev.kind === 'fbo' ? '✨ The FBO looks great again!' : '✨ The fuel pump works!', 'imp');
    }
    if (ev.type === 'fixStop' && ev.slot === this.me) this.ui.toast('Repair paused: stay close until the bar fills', 'bad');
    // update 11: no separate 'first plane' toast: the coach already says it, and it covered the Cessna in the first frames
    if (ev.type === 'firstPaid') { const I = S.intro, F = AC.ga.fees, paid = I && I.paid || 0, parts = F.landing + F.park + AC.ga.fuel, fc = AC.ga.fuelCost; this.ui.toast(`💰 Paid ${fmtMoney(paid)} by your first customer!${paid >= parts ? ` Landing ${fmtMoney(F.landing)} + parking ${fmtMoney(F.park)} + fuel ${fmtMoney(AC.ga.fuel)}${paid > parts ? ' + tip ' + fmtMoney(paid - parts) : ''}, minus ${fmtMoney(fc)} for the avgas = ${fmtMoney(paid - fc)} net (fuel margin ${fmtMoney(AC.ga.fuel - fc)}).` : ''}`, 'lvl'); this.updateHUD(true); }
    // update 11: the coached first airline contract
    if (ev.type === 'arcStep') { if (this.ui) this.ui._coachKey = null; if (this.ui && !this.ui.open) this.ui.renderCoach(); }
    if (ev.type === 'contractOffer') {
      if (S.arc && S.arc.step === 'accept' && !this.ui.open) this.ui.openOffer(ev.key);
      else this.ui.toast(`✉️ ${AIRLINES[ev.key].name} sent a contract offer. Tap to read the terms.`, 'lvl', () => this.ui.openOffer(ev.key));
    }
    if (ev.type === 'crewStep') { if (this.ui) this.ui._coachKey = null; if (ev.step === 'done' && S.crewArc && !S.crewArc.skip) this.ui.toast('✅ Crew handled a whole Prairie Hop turnaround!', 'lvl'); this.updateHUD(true); }
    if (ev.type === 'payday') this.updateHUD(true);   // the feed toast already tells the story
    if (ev.type === 'introDone') { this.ui.toast('🎉 Tutorial done! Build, fuel and grow your airport.', 'lvl'); this.updateHUD(true); }
  }
  tutEvent(ev) { this.drainTut(ev); }
  tutCheck() { }
  // update 8: the camera pans to the inbound Cessna ('land') and then to the glowing stand ('marshal'), unless the player takes over
  introStand() {
    const S = this.S, I = S.intro, f = I && I.fid && S.flights.find(f => f.id === I.fid);
    return { f, st: f && f.plan && objById(S, f.plan.stand) };
  }
  // update 12: "Watch crew" glides the camera after a hired crew's truck / cart until the player moves the map or ~25 s pass
  watchCrew() {
    const S = this.S, v = S.vehicles.find(v => v.task && v.task.fid && ['fuel', 'bags', 'push'].includes(v.task.kind));
    const f = S.flights.find(f => f.airline && f.phase === 'parked');
    this.watch = { until: this.time + 25, id: v ? v.id : null };
    this.ui._coachKey = null;
    const t = v || f; if (t) { this.cam.follow = false; this.cam.zoom = Math.min(this.cam.zoom, 60); this.cam.target = { x: t.x, z: t.z }; }
    else this.ui.toast('No crew job yet: the next Prairie Hop flight will start one', '');
  }
  watchCam(dt) {
    const W = this.watch; if (!W) return;
    if (this.time > W.until || this.mode === 'build' || this.mode === 'move' || (this.camGuide && this.camGuide.user)) { this.watch = null; return; }
    const S = this.S;
    const v = S.vehicles.find(v => v.task && v.task.fid && ['fuel', 'bags', 'push'].includes(v.task.kind)) || (W.id && S.vehicles.find(v => v.id === W.id));
    if (!v) return;
    this.cam.follow = false;
    const k = Math.min(1, dt * 3); this.cam.target.x += (v.x - this.cam.target.x) * k; this.cam.target.z += (v.z - this.cam.target.z) * k;
  }
  introCam(dt, p) {
    const S = this.S, I = S.intro, step = I && I.step, cam = this.cam;
    if (step !== this._camStep) {
      this._camStep = step;
      this.camGuide = (step === 'land' || step === 'marshal' || step === 'fuel') ? { mode: step, t: 0, user: false } : null;
      if (this.camGuide && step === 'land') { this._zoomKeep = Math.min(cam.zoom, 56); if (this.ui) this.ui.clearToasts(); }   // update 12: no stale toasts over the first landing
      this.actT = 0; if (this.ui) this.ui._coachKey = null;   // update 9: refresh the chip + coach the moment the step changes
    }
    const G = this.camGuide; if (!G || G.user) return;
    G.t += dt;
    const { f, st } = this.introStand();
    const k = Math.min(1, dt * 2.5), clampN = (v, a, b) => Math.max(a, Math.min(b, v));
    const easeZoom = (z) => { cam.zoom += (z - cam.zoom) * Math.min(1, dt * 1.6); };
    const slideTo = (x, z) => { cam.target.x += (x - cam.target.x) * k; cam.target.z += (z - cam.target.z) * k; };
    // update 9: keep a point (ground x,z at height y) at a spot on screen, so a plane in the air is framed by where it is drawn
    const first = G.mode === 'land' && f && !f.snapNear && !G.placed; if (first) G.placed = true;
    const kp = first ? 1 : k;   // update 10: snap to the plane on the first frame it exists
    const place = (sx, sy, a) => { cam.pan((sx - a.x) * kp, (sy - a.y) * kp); };
    cam.follow = false;
    if (G.mode === 'land') {
      if (!f) return;
      const rw = S.objects.find(o => o.type === 'runway');
      // the strip end nearest the plane, pulled halfway to the middle: the part of the strip it is about to use
      let mid = { x: f.x, z: f.z };
      if (rw) { const da = Math.hypot(rw.a.x - f.x, rw.a.z - f.z), db = Math.hypot(rw.b.x - f.x, rw.b.z - f.z), e = da < db ? rw.a : rw.b; mid = { x: e.x * 0.9 + (rw.a.x + rw.b.x) / 20, z: e.z * 0.9 + (rw.a.z + rw.b.z) / 20 }; }   // update 10: the first quarter of the strip, so the plane and the strip fit together from far out
      const a = cam.screen(f.x, f.y || 0, f.z), b = cam.screen(mid.x, 0, mid.z);
      // the strip and the plane share the frame (below the tip and above the stick) whenever they fit; otherwise follow the plane
      const need = Math.max(Math.abs(a.x - b.x) / (cam.w * 0.8), Math.abs(a.y - b.y) / (cam.h * 0.4));
      const fitZoom = cam.zoom * need;
      if (fitZoom <= 240) {
        let c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (first) {
          cam.zoom = clampN(fitZoom * 1.08, 58, 240);
          const a2 = cam.screen(f.x, f.y || 0, f.z), b2 = cam.screen(mid.x, 0, mid.z); c = { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 };
        } else easeZoom(clampN(fitZoom * 1.08, 58, 240));
        place(cam.w / 2, cam.h * 0.41, c);
      } else {
        easeZoom(84);
        place(cam.w / 2, cam.h * 0.56, a);
      }
      return;
    }
    if (G.mode === 'marshal') {
      const tgt = st ? { x: st.b.x, z: st.b.z } : f ? { x: f.x, z: f.z } : null;
      if (!tgt) return;
      if (st && (Math.hypot(st.b.x - p.x, st.b.z - p.z) < 12 || G.t > 9)) { this.camGuide = null; cam.follow = true; return; }
      easeZoom(this._zoomKeep || 52); slideTo(tgt.x, tgt.z); return;
    }
    if (G.mode === 'fuel') {
      const fv = S.vehicles.find(v => v.type === 'fuel');
      if (p.vehicle) {   // in the truck: show where the plane is for a few seconds, then hand the camera back
        if (!G.veh) { G.veh = true; G.t = 0; }
        if (f && G.t < 4 && Math.hypot(f.x - p.x, f.z - p.z) > 14) { easeZoom(this._zoomKeep || 52); slideTo(f.x, f.z); return; }
        this.camGuide = null; cam.follow = true; return;
      }
      if (!fv || (Math.hypot(fv.x - p.x, fv.z - p.z) < 9 && G.t > 2) || G.t > 12) { this.camGuide = null; cam.follow = true; return; }
      easeZoom(this._zoomKeep || 52); slideTo(fv.x, fv.z);
    }
  }
  // update 9: "Walk there" goes to whatever the current tutorial step needs: the stand, then the fuel truck
  walkToStand() {
    const S = this.S, I = S.intro, p = S.players[this.me];
    if (p.vehicle) { this.ui.toast('Hop out of the vehicle first', 'bad'); return; }
    let x, z;
    if (I && I.step === 'fuel') { const fv = S.vehicles.find(v => v.type === 'fuel'); if (!fv) return; x = fv.x + 3; z = fv.z + 3; }
    else { const { st } = this.introStand(); if (!st) return; x = st.b.x + 4; z = st.b.z + 4; }
    this.T.send({ type: 'walkTo', x, z });
    this.camGuide = null; this.cam.follow = true;
  }
  skipTutorial() {
    // update 7: skipping is a hidden dev tool only, and never available to a co-op guest
    if (!DEV || this.T.kind === 'guest') return;
    const go = () => { const r = this.T.send({ type: 'introSkip' }); if (r.ok) { this.ui._coachKey = null; this.ui.renderCoach(); this.updateHUD(true); } };
    if (this.S.intro && this.S.intro.step === 'build') return go();
    this.ui.confirm('Skip the tutorial?', 'The strip, FBO and fuel pump get fixed for free, and planes start calling in right away.', 'Skip tutorial', go);
  }

  // ------------------------------------------------------------ HUD
  updateHUD(force) {
    const S = this.S, p = S.players[this.me], o = S.players[otherSlot(this.me)];
    // wallet
    if (S.testMode) { $('coinTxt').textContent = '∞  Dev test mode'; $('coinFill').style.width = '100%'; }
    else { $('coinTxt').textContent = fmtMoney(S.wallet); $('coinFill').style.width = clamp(S.wallet / 150000, 0.04, 1) * 100 + '%'; }
    const lv = S.level, x0 = LEVEL_XP[lv], x1 = LEVEL_XP[Math.min(MAX_LEVEL, lv + 1)];
    $('starFill').style.width = (lv >= MAX_LEVEL ? 100 : clamp((S.xp - x0) / (x1 - x0), 0.03, 1) * 100) + '%';
    $('starTxt').textContent = `Lv ${lv}  ·  ${S.stars.toFixed(1)}★`;
    // weather + clock
    const w = WX.current(S);
    $('wxIco').textContent = w.kind === 'clear' && WX.nightFactor(S) > 0.5 ? '🌙' : WEATHER_KINDS[w.kind].icon;
    let wtxt = { windy: 'Windy', lowcloud: 'Low cloud', storm: 'Storms' }[w.kind] || WEATHER_KINDS[w.kind].name, warn = false;
    const blocked = this.arrivalsBlocked();
    if (blocked) { wtxt += ' · ' + blocked; warn = true; }
    $('wxTxt').textContent = wtxt;
    $('wxChip').classList.toggle('warn', warn);
    // update 15: toasts and the coach card get a stronger edge over a dark, foggy or dusky scene
    const atmo = (w.kind === 'fog' || w.kind === 'lowcloud') ? 'fog' : WX.nightFactor(S) > 0.6 ? 'night' : WX.twilight(S) > 0.25 ? 'dusk' : WX.nightFactor(S) > 0.35 ? 'night' : (w.kind === 'storm' || w.kind === 'rain') ? 'fog' : '';
    if (document.body.dataset.atmo !== atmo) document.body.dataset.atmo = atmo;
    $('clockTxt').textContent = `${WX.localTimeStr(S)} · ${SEASONS[WX.seasonIndex(S)]}`;
    { const nt = WX.nightFactor(S) >= 1; if (this._ntCls !== nt) { this._ntCls = nt; $('clockChip').classList.toggle('night', nt); $('clockChip').title = nt ? 'Night: 5 real minutes, the clock runs ~3x faster' : 'Daytime: 25 real minutes (6 am to 9 pm)'; } }
    $('speedChip').classList.toggle('hidden', !S.testMode);
    $('speedChip').textContent = '⏩ Time ' + (S.speed || 1) + '×';   // A15
    $('speedChip').title = 'Time speed (tap to cycle 1× / 10× / 60× / 360×)';
    $('tmodeTag').classList.toggle('hidden', !S.testMode);
    this.updateNetChip();
    // portraits
    const mk = p.look + p.outfit + avKey(p.av);
    if (force || this._mk !== mk) { this._mk = mk; $('mePortrait').innerHTML = portrait(p.look, p.outfit, p.av); $('mePortrait').style.borderColor = p.color; $('partnerPortrait').style.borderColor = o.color; }
    $('meTag').textContent = p.name || 'You';
    const ok = (o.name || '') + o.look + o.outfit + o.online + avKey(o.av);
    if (force || this._ok !== ok) { this._ok = ok; $('partnerPortrait').innerHTML = o.name ? portrait(o.look, o.outfit, o.av) : emptyPortrait(); }
    const gOff = this.T.kind === 'guest' && this.T.hostLost;   // update 14: the host is the partner you are waiting for
    $('partnerPortrait').classList.toggle('offline', !o.online || gOff);
    $('partnerTag').textContent = o.name ? (gOff ? o.name + ' · offline' : o.online ? o.name + ' · here' : o.name + ' · away') : 'Invite';
    // badges
    const unseenNotes = S.notes.filter(n => !n.done && n.by !== this.me && n.t > (p.notesSeen || 0)).length;
    const intro = !!(S.intro && S.intro.step !== 'done');   // update 8: a quiet side rail until the tutorial is done
    $('goalsBtn').classList.toggle('hidden', intro);
    $('notesBtn').classList.toggle('hidden', intro);
    $('notesBadge').textContent = intro ? '' : unseenNotes || '';
    const unseenFeed = S.feed.slice(this.seenFeed).filter(e => e.imp && e.by !== this.me).length;
    $('feedBadge').textContent = unseenFeed && !intro ? Math.min(unseenFeed, 99) : '';
    const reqs = S.flights.filter(f => f.req && !f.cleared).length;
    $('radioBadge').textContent = reqs && !intro ? reqs : '';
    const G = S.goals;
    $('goalsBadge').textContent = G ? `${G.list.filter(g => g.done).length}/${G.list.length}` : '';
    try { const bv = buildGoalView(S); $('goalsBtn').classList.toggle('bgOpen', !intro && bv.open.length > 0); } catch (e) { }   // update 31: a dot when a build goal is waiting
    $('hammer').classList.toggle('on', this.mode === 'build');
    $('hammer').classList.toggle('locked', buildLocked(S));
    $('stick').classList.toggle('hidden', this.mode === 'build' || this.mode === 'move');
    $('moveBtn').classList.toggle('on', this.mode === 'move'); $('moveBtn').classList.toggle('locked', !!(this.S && buildLocked(this.S)));
    this.tutCheck();
    this.ui.renderCoach();
    this.ui.refreshOpen();
  }
  arrivalsBlocked() {
    const S = this.S;
    const rws = S.objects.filter(o => o.type === 'runway');
    if (!rws.length) return 'no runway';
    let why = null;
    for (const r of rws) for (const E of rwyEnds(r)) { const st = rwyStatus(S, r, E, 'ga', 'arr'); if (st.open) return null; why = st.kind === 'wx' ? (WX.stormActive(S) ? 'ground stop' : WX.lowVis(S) ? 'no ILS: holding' : 'crosswind') : st.kind === 'snow' ? 'plow runway' : st.kind === 'broken' ? 'lights out' : 'closed'; }
    return why;
  }

  updateActions() {
    const S = this.S, p = S.players[this.me];
    const a1 = $('action1'), a2 = $('action2');
    let A1 = null, A2 = null;
    const err = (r) => { if (!r.ok && r.why) this.ui.toast(r.why, 'bad'); };
    const near = (x, z, f, extra) => Math.hypot(f.x - x, f.z - z) < AC[f.cls].rad + extra;
    const inB = buildingOf(S, p);
    if (inB) {   // update 19: inside a terminal: the door you're near, and any quick task within reach
      const base = roomBase(S, inB), l = base ? fromRoom(base, p.x, p.z) : { x: 0, z: 0 };
      const dr = nearDoor(inB, l.x, l.z, 4.2);
      if (dr !== null) A1 = { label: dr === 'front' ? '🚪 Outside' : `🚪 Gate ${dr + 1}`, cls: 'exit', fn: () => this.goOut(dr) };
      const T = openTasks(S, inB.id).filter(t => t.k !== 'lost' || !t.done).map(t => ({ t, d: Math.hypot(t.x - l.x, t.z - l.z) })).filter(o => o.d < IN_CFG.reach + 1.2).sort((a, b) => a.d - b.d)[0];
      if (T) { const tk = T.t; A2 = { label: TASK_TXT[tk.k].act, html: `<span>${TASK_TXT[tk.k].act}</span> <b>+${({ kiosk: 15, restroom: 15, restock: 10, lost: 12 })[tk.k]} XP</b>`, cls: 'two', fn: () => { const r = this.T.send({ type: 'iTask', id: tk.id }); if (!r.ok) err(r); else { this._workUntil = performance.now() + 1500; this.ui.toast(`${TASK_TXT[tk.k].icon} Done! +${r.xp} XP`, 'imp'); } } }; }
      if (!A1) A1 = { label: '🚪 Exit', cls: 'exit', fn: () => this.walkOut() };
      const set0 = (el, A) => { if (!A || this.mode === 'build' || this.mode === 'move' || this.mode === 'ibuild') { el.classList.add('hidden'); el._fn = null; return; } el.classList.remove('hidden'); if (A.html) { if (el._h !== A.html) { el.innerHTML = A.html; el._h = A.html; } } else { el.textContent = A.label; el._h = null; } el.className = 'act ' + (el === a2 ? 'alt ' : '') + (A.cls || ''); el._fn = A.fn; };
      set0(a1, A1); set0(a2, A2);
      return;
    }
    if (p.vehicle && p.fuelJob) {   // update 20: hands-on fueling can't be skipped or interrupted
      A2 = { label: '⛽ Fueling…', html: '<span>⛽ Fueling…</span>', cls: 'two busy', fn: () => { } };
    } else if (p.vehicle) {
      const v = S.vehicles.find(v => v.id === p.vehicle);
      A1 = { label: 'Exit', cls: 'exit', fn: () => { const r = this.T.send({ type: 'exit' }); if (r && r.ok) this.clearActions(); } };   // update 24 (update 28: parked silently, and no stale Repair / Exit button is left behind)
      if (v && v.type === 'fuel') {
        const f = nearbyParkedNeedingFuel(S, v.x, v.z), src = fuelSources(S).length > 0, gal = truckGal(v), pct = Math.round(gal / U25.fuel.cap * 100);
        if (f) { const sale = acFor(f).fuel, net = sale - fuelCostOf(S, f), low = src && gal < galNeed(f); A2 = low ? { label: `⛽ Tank ${pct}% · refill first`, html: `<span>⛽ Tank ${pct}%</span> <b>refill at the pump</b>`, cls: 'two', fn: () => err(this.T.send({ type: 'refuel', fid: f.id })) } : { label: `⛽ Refuel +${fmtMoney(net)} net`, html: `<span>⛽ Refuel ${fmtMoney(sale)}</span> <b>+${fmtMoney(net)} net</b>`, cls: 'two', fn: () => err(this.T.send({ type: 'refuel', fid: f.id })) }; }
        else if (src && v.refill && v.refill !== 'wait') A2 = { label: `⛽ Filling ${pct}%`, html: `<span>${v.refill === 'farm' ? '🛢️' : '⛽'} Filling up</span> <b>${pct}%</b>`, cls: 'two busy', fn: () => { } };   // update 25: parked by the pump / fuel farm
        else if (src && v.refill === 'wait') A2 = { label: '⛽ Pump busy', html: '<span>⛽ Pump busy</span> <b>one truck at a time</b>', cls: 'two busy', fn: () => { } };
        else if (src && gal < U25.fuel.cap * U25.fuel.low) A2 = { label: `⛽ Tank ${pct}%`, html: `<span>⛽ Tank ${pct}%</span> <b>stop by the pump</b>`, cls: 'two busy', fn: () => { } };
      }
      if (v && v.type === 'bag') { const f = S.flights.find(f => f.phase === 'parked' && !f.bags && near(v.x, v.z, f, 8)); if (f) A2 = { label: f.cargo ? '📦 Load freight' : '🧳 Load bags', fn: () => err(this.T.send({ type: 'bags', fid: f.id })) }; }   // update 26
      if (v && v.type === 'tug') {
        const f = S.flights.find(f => f.phase === 'parked' && f.needsPush && !f.pushReady && near(v.x, v.z, f, 9));
        if (f) A2 = { label: f.wantsTug ? '🚜 Push back' : '🚜 Not ready', fn: () => err(this.T.send({ type: 'push', fid: f.id })) };
        const st = S.flights.find(f => f.stuck && ['taxiIn', 'taxiOut'].includes(f.phase) && near(v.x, v.z, f, 10));
        if (st) A2 = { label: '🚜 Tow to stand', fn: () => { const r = this.T.send({ type: 'tow', fid: st.id }); err(r); if (r.ok) this.ui.toast(`Towing ${st.call} to ${r.stand}`); } };
      }
      if (v && v.type === 'fire') { const f = S.flights.find(f => f.emergency && !f.emergency.responded && near(v.x, v.z, f, 12)); if (f) A2 = { label: '🚒 Respond', fn: () => err(this.T.send({ type: 'respond', fid: f.id })) }; }
      if (v && v.type === 'ops') {
        const r = nearbyBroken(S, v.x, v.z, 11); if (r) A2 = { label: '🔧 Fix lights', fn: () => this.T.send({ type: 'repair', rid: r.id }) };
        const h = S.objects.find(o => o.type === 'runway' && o.hazard && Math.hypot(o.hazard.x - v.x, o.hazard.z - v.z) < 12);
        if (h) A2 = { label: h.hazard.kind === 'fod' ? '🧹 Pick up debris' : '🐦 Shoo birds', fn: () => this.T.send({ type: 'clearHazard', rid: h.id }) };
      }
    } else {
      const v = nearbyVehicle(S, this.me, 7.5);
      // update 6: repairs on the run-down field
      // update 8: repair chips only while repairs remain; a stale fix never hides Marshal; cost stays visible on two lines
      const I = S.intro;
      if (I && ['strip', 'fbo', 'pump'].includes(I.step) && !(I.strip && I.fbo && I.pump)) {
        const fx = fixProgress(S, this.me);
        if (fx && fx.prog < 1) A2 = { rep: true, label: `🔧 Repairing… ${Math.min(99, Math.floor(fx.prog * 100))}%`, html: `<span>🔧 Repairing</span> <b>${Math.min(99, Math.floor(fx.prog * 100))}%</b>`, cls: 'busy two', fn: () => { } };
        else { const t = nearestTarget(S, p.x, p.z); if (t) { const c = '$' + REPAIRS[t.kind].cost.toLocaleString(); A2 = { rep: true, label: `🔧 Repair · ${c}`, html: `<span>🔧 Repair</span> <b>${S.testMode ? 'free' : c}</b>`, cls: 'two', fn: () => { const fx0 = fixProgress(this.S, this.me); if (fx0 && fx0.key === t.key) return; const r = this.T.send({ type: 'fix', key: t.key }); err(r); if (r.ok) this.actT = 0; } }; } }
      }
      // update 9: no truck rides until the plane is down and waiting for fuel
      const noDrive = I && ['strip', 'fbo', 'pump', 'land', 'marshal'].includes(I.step);
      if (v && !noDrive) A1 = { label: '🚙 Drive', fn: () => { const r = this.T.send({ type: 'enter', id: v.id }); if (!r.ok) this.ui.toast(r.why, 'bad'); else this.cam.follow = true; } };
      // marshal a plane taxiing into a stand near you
      // A6: the plane whose stand you are standing at (closest first), named on the button
      const cands = S.flights.filter(f => f.phase === 'taxiIn' && !f.marshalled && !f.stuck && f.plan && (() => { const st = objById(S, f.plan.stand); return st && Math.hypot(st.b.x - p.x, st.b.z - p.z) < 22 && Math.hypot(f.x - p.x, f.z - p.z) < 60; })());
      const dst = (f) => { const st = objById(S, f.plan.stand); return Math.hypot(st.b.x - p.x, st.b.z - p.z) + Math.hypot(f.x - p.x, f.z - p.z) * 0.3; };
      const f = cands.sort((a, b) => dst(a) - dst(b))[0];
      if (f && !(A2 && A2.rep)) { const fid = f.id; A2 = { label: `🦺 Marshal ${f.call}`, html: `<span>🦺 Marshal</span> <b>${f.call}</b>`, cls: 'two', fn: () => err(this.T.send({ type: 'marshal', fid })) }; }
      // update 25: Maintenance Hangar jobs by hand: an inspection or a squawk on a parked plane you're standing next to
      if (p.mxJob) { const pc = Math.min(99, Math.floor((p.mxJob.t || 0) / (p.mxJob.dur || 4) * 100)); A2 = { label: `🔧 Working… ${pc}%`, html: `<span>🔧 Working</span> <b>${pc}%</b>`, cls: 'busy two', fn: () => { } }; }
      else if (!A2) { const mf = nearbyMx(S, p.x, p.z); if (mf) { const fid = mf.id; A2 = { label: `🔧 ${mf.mx.k === 'squawk' ? 'Fix' : 'Inspect'} ${mf.call}`, html: `<span>🔧 ${mf.mx.k === 'squawk' ? 'Fix squawk' : 'Inspect'}</span> <b>+${fmtMoney(mf.mx.pay)}</b>`, cls: 'two', fn: () => err(this.T.send({ type: 'mxFix', fid })) }; } }
      // update 19: standing at a terminal door
      if (!introOn(S)) {
        let best = null, bd = 5;
        for (const b of insideBuildings(S)) for (const D of entryDoors(b)) { const d = Math.hypot(D.x - p.x, D.z - p.z); if (d < bd) { bd = d; best = { b, D }; } }
        if (best) { const go = { label: '🚪 Go inside', fn: () => this.goIn(best.b, best.D.door) }; if (!A1) A1 = go; else if (!A2) A2 = go; }
      }
    }
    const set = (el, A) => {
      if (!A || this.mode === 'build' || this.mode === 'move' || this.mode === 'ibuild') { el.classList.add('hidden'); el._fn = null; return; }
      el.classList.remove('hidden'); if (A.html) { if (el._h !== A.html) { el.innerHTML = A.html; el._h = A.html; } } else { el.textContent = A.label; el._h = null; } el.className = 'act ' + (el === a2 ? 'alt ' : '') + (A.cls || ''); el._fn = A.fn;
    };
    set(a1, A1); set(a2, A2);
  }

  // update 28: drop both action buttons at once (after Exit), so nothing from the vehicle lingers until the next refresh
  clearActions() {
    for (const id of ['action1', 'action2']) { const el = $(id); if (!el) continue; el.classList.add('hidden'); el._fn = null; el._h = null; el.textContent = ''; }
    this.actT = 0.05;
  }
  openFlight(fid) {
    const f = this.S && this.S.flights.find(x => x.id === fid);
    if (!f) { this.ui.toast('That plane has already gone'); return; }
    this.sel = f.id; this.cam.follow = false; this.cam.target = { x: f.x, z: f.z };
    this.ui.showInfo({ kind: 'flight', obj: f });
  }
  updateLabels() {
    const S = this.S, cam = this.cam, used = new Set();
    let dodge = null;
    if (S.players[this.me].inside) {   // the right-hand column of round buttons, in canvas px (refreshed twice a second)
      if (!this._rcR || this.time - this._rcT > 0.5) {
        this._rcT = this.time; const r = document.querySelector('.rightcol'), c = this.canvas.getBoundingClientRect();
        if (r) { const b = r.getBoundingClientRect(); this._rcR = { x0: (b.left - c.left) * cam.w / (c.width || 1) - 70, y0: (b.top - c.top) * cam.h / (c.height || 1) - 8, y1: (b.bottom - c.top) * cam.h / (c.height || 1) }; }
      }
      dodge = this._rcR || null;
    } else this._rcR = null;
    const put = (key, x, y, z, html, cls, onclick) => {
      const s = cam.screen(x, y, z);
      if (s.x < -60 || s.y < -30 || s.x > cam.w + 60 || s.y > cam.h + 30) return;
      let el = this.labels.get(key);
      if (!el) { el = document.createElement('div'); this.labels.set(key, el); $('labels').appendChild(el); }
      if (el._h !== html) { el.innerHTML = html; el._h = html; }
      el.className = 'lab ' + (cls || '');
      // update 28: inside a terminal, room labels (Gate 1, Security, Check-in...) slide out from under the right-hand buttons
      let lx = s.x, nudged = false;
      if (dodge) { const R = dodge; if (s.x > R.x0 && s.y > R.y0 && s.y < R.y1 + 18) { lx = R.x0 - 4; nudged = true; } }
      el.classList.toggle('nudge', nudged);
      el.style.left = lx + 'px'; el.style.top = s.y + 'px';
      // A3: labels act on pointerdown (a click can be eaten by the canvas gesture code on touch screens)
      el._fn = onclick || null;
      if (!el._bound) { el._bound = true; el.addEventListener('pointerdown', (e) => { if (!el._fn) return; e.stopPropagation(); e.preventDefault(); el._fn(); }); }
      used.add(key);
    };
    // update 20: label level of detail: small tags, and minor ones (name tags, need badges, crew chips) only when zoomed in
    // (or for the thing you tapped). Alerts (stuck, emergency, hazards) and tap-to-act chips always show.
    const zNear = cam.zoom < 34, zMid = cam.zoom < 60;
    for (const k of ['A', 'B']) {
      const p = S.players[k];
      if (!p.online) continue;
      if (!zNear && !(k !== this.me && zMid)) continue;
      put('p' + k, p.x, p.vehicle ? 4.2 : 2.1, p.z, p.name || 'Player', k === this.me ? 'me' : 'partner');
    }
    for (const k of ['A', 'B']) {   // update 20: the small fueling progress ring over the wing
      const p = S.players[k]; if (!p.fuelJob || !p.vehicle) continue;
      const t = fuelClock(this._fuelLab || (this._fuelLab = {}), k, p.fuelJob, this.time), P = fuelPose(S, p.fuelJob, t); if (!P) continue;
      put('fr' + k, P.wing.x, P.wingY + 1.4, P.wing.z, `<i class="pring" style="--p:${Math.round(P.pct * 100)}%"></i>`, 'pring');
    }
    {   // update 19: inside a terminal, only the room's signs; on the field, a tag over terminals with jobs waiting inside
      const inB = buildingOf(S, S.players[this.me]), base = inB && roomBase(S, inB);
      if (base) {
        const L = layoutOf(inB.kind), W = (x, z) => toRoom(base, x, z);
        let w = W(0, L.d / 2 + 0.6); put('idF', w.x, 3.4, w.z, '🚪 Exit', 'itag door', () => this.goOut('front'));
        L.doors.gates.forEach((g, i) => { const v = W(g.x, -L.d / 2 - 0.4); put('idG' + i, v.x, L.h + 0.6, v.z, `✈️ Gate ${i + 1}`, 'itag door', () => this.goOut(i)); });
        const SIGN = { restroom: '🚻 Restrooms', security: '🛂 Security', carousel: '🧳 Baggage claim', checkin: '🛎️ Check-in', desk: '🛎️ Desk', cafe: '☕ Cafe', shop: '🛍️ Shop', food: '🍔 Food court', dutyfree: '💎 Duty free' };
        const seen = new Set();
        for (const f of L.fix) { if (!SIGN[f.k] || seen.has(f.k)) continue; seen.add(f.k); const v = W(f.x, f.z); put('is' + f.k, v.x, f.k === 'carousel' ? 2.2 : 3.6, v.z, SIGN[f.k], 'itag'); }
        for (const t of openTasks(S, inB.id)) {
          const v = W(t.x, t.z), TT = TASK_TXT[t.k];
          put('it' + t.id, v.x, 3.4, v.z, `${TT.icon} ${TT.label}`, 'repair', () => { const d = Math.hypot(v.x - base.x, v.z - base.z) || 1; this.T.send({ type: 'walkTo', x: v.x - (v.x - base.x) / d * 1.6, z: v.z - (v.z - base.z) / d * 1.6 }); this.cam.follow = true; });
        }
        for (const [k, el] of this.labels) if (!used.has(k)) { el.remove(); this.labels.delete(k); }
        return;
      }
      if (!introOn(S)) for (const b of insideBuildings(S)) {
        const n = openTasks(S, b.id).length; if (!n) continue;
        if (cam.zoom > 90) continue;
        put('ij' + b.id, b.x, tierOf(b) >= 2 ? 15 : 9, b.z, `🔧 ${n} job${n > 1 ? 's' : ''} inside`, 'repair', () => this.walkIn(b));
      }
    }
    // update 6: repair markers (with live progress bars) and first-plane hints, shared by both co-op players
    if (S.intro && S.intro.step !== 'done') {
      const I = S.intro, fixing = {};
      for (const k of ['A', 'B']) { const fx = fixProgress(S, k); if (fx) fixing[fx.key] = fx; }
      for (const t of targets(S)) {
        if (t.done) continue;
        const fx = fixing[t.key], h = t.kind === 'fbo' ? 12 : t.kind === 'pump' ? 7 : 3;
        const html = fx ? `🔧 <span class="rbar"><i style="width:${Math.round(fx.prog * 100)}%"></i></span>` : `🔧 ${t.label}`;
        put('fx' + t.key, t.x, h, t.z, html, 'repair' + (fx ? ' going' : ''), () => { this.T.send({ type: 'walkTo', x: t.x + (t.kind === 'fbo' ? 0 : 2), z: t.z + (t.kind === 'fbo' ? 8.5 : 2.5) }); this.cam.follow = true; });
      }
      const f = I.fid && S.flights.find(f => f.id === I.fid);
      const st = f && f.plan && objById(S, f.plan.stand);
      if (st && (I.step === 'land' || I.step === 'marshal')) put('fxstand', st.b.x, 2.5, st.b.z, '🦺 Stand here · tap to walk', 'repair going', () => this.walkToStand());
      if (f && I.step === 'fuel' && !f.fueled) {
        const me = S.players[this.me], fv = S.vehicles.find(v => v.type === 'fuel');
        if (fv && me.vehicle !== fv.id) put('fxtruck', fv.x, 4.5, fv.z, '⛽ Drive me', 'repair going', () => { this.T.send({ type: 'walkTo', x: fv.x + 3, z: fv.z + 3 }); this.cam.follow = true; });
        else put('fxplane', f.x, 6, f.z, '⛽ Refuel here', 'repair going');
      }
    }
    if (this.sel) {
      const f = S.flights.find(f => f.id === this.sel);
      if (f) put('sel', f.x, (f.y || 0) + 5, f.z, `${f.call} · ${phaseName(f)}`, 'plane');
    }
    for (const n of S.notes) {
      if (n.done || !n.pin) continue;
      const t = pinPos(S, n.pin);
      if (t) put('n' + n.id, t.x, t.y, t.z, '💬', 'pin', () => this.ui.openNotes(n.id));
    }
    const rwLabel = (r) => `RWY ${rwyName(r)} · ${Math.round(Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) * FT_PER_UNIT).toLocaleString()} ft${r.gravel ? ' · gravel' : ''}${r.ils.a || r.ils.b ? ' · ILS ' + rwyEnds(r).filter(E => r.ils[E.key]).map(E => E.num).join('/') : ''}${r.apl && (r.apl.a || r.apl.b) ? ' · PAPI ' + rwyEnds(r).filter(E => r.apl[E.key]).map(E => E.num).join('/') : ''}`;
    const showRw = this.mode === 'build' && this.tool && (BUILD[this.tool]?.kind === 'block' || ['ils', 'papi', 'pave'].includes(this.tool) || this.tool === 'bulldoze');
    for (const r of S.objects) if (r.type === 'runway' && (showRw || (this.selRwy && this.selRwy.id === r.id && this.time < this.selRwy.until))) put('rw' + r.id, (r.a.x + r.b.x) / 2, 3, (r.a.z + r.b.z) / 2, rwLabel(r), 'plane');
    if (showRw) (S.shortRuns || []).forEach((r, i) => put('sr' + i, (r.a.x + r.b.x) / 2, 2, (r.a.z + r.b.z) / 2, `Too short: ${(r.n * CELL * FT_PER_UNIT).toLocaleString()} ft (needs 1,250)`, 'warn'));
    // A13: say why a red ghost square can't be built, right next to it
    if (this.mode === 'build' && this.preview && this.preview.cells && (this.paint || this.hoverCell || this.moving)) {
      const bad = this.preview.cells.find(c => !c.ok && c.why);
      if (bad) { const cc = { x: bad.gx * CELL, z: bad.gz * CELL + CELL / 2 }; put('ghostWhy', cc.x, 1, cc.z, '⛔ ' + bad.why, 'warn ghostwhy'); }
      else if (!this.preview.ok && this.preview.why && this.preview.cells.length) { const c0 = this.preview.cells[this.preview.cells.length - 1]; put('ghostWhy', c0.gx * CELL, 1, c0.gz * CELL + CELL / 2, '⚠️ ' + this.preview.why, 'warn ghostwhy'); }
      else if (this.preview.ok && this.preview.cells.length) { const c0 = this.preview.cells[this.preview.cells.length - 1]; put('ghostWhy', c0.gx * CELL, 1, c0.gz * CELL + CELL / 2, '✓ ' + (this.preview.runway ? `${this.preview.runway.ft.toLocaleString()} ft` : `${this.preview.place.length} block${this.preview.place.length > 1 ? 's' : ''}`), 'ghostok'); }
    }
    // update 12: crew-driven trucks and carts wear a chip while they work, so a hired crew is visibly on the job
    for (const v of S.vehicles) {
      if (v.driver || !v.task || !v.task.fid || !['fuel', 'bags', 'push'].includes(v.task.kind)) continue;
      if (!zNear && this.sel !== v.id) continue;
      const f = S.flights.find(f => f.id === v.task.fid);
      put('cv' + v.id, v.x, 4.4, v.z, `${{ fuel: '⛽', bags: '🧳', push: '🚜' }[v.task.kind]} crew → ${f ? f.call : ''}`, 'crewchip');
    }
    const closeEnough = this.cam.zoom < 140;
    for (const f of S.flights) {
      if (f.stuck) { const id = f.id; put('st' + id, f.x, (f.y || 0) + 6, f.z, `🚧 ${f.call} stuck · tap`, 'stuck', () => this.openFlight(id)); continue; }
      if (f.emergency && !f.emergency.responded && ['rollout', 'taxiIn', 'parked', 'approach'].includes(f.phase)) { put('em' + f.id, f.x, (f.y || 0) + 6, f.z, `🚨 ${f.call}: send the fire truck`, 'emerg'); continue; }
      if (f.phase !== 'parked' || !(zMid || this.sel === f.id || (closeEnough && f.special))) continue;
      const needs = [];
      if (f.needsFuel && !f.fueled && !f.gaveUp) needs.push('⛽');
      if (!f.bags && !f.gaveUp) needs.push(f.cargo ? '📦' : '🧳');   // update 26: freighters need their freight loaded
      if (f.wantsTug && !f.pushReady) needs.push('🚜');
      if (f.mx && !f.mx.done && !f.gaveUp) needs.push('🔧');   // update 25
      if (f.frostWait > 0) needs.push('🥶');   // update 26: sitting out a frost delay
      if (!needs.length && !f.special && !f.biz && !f.cargo) continue;
      const imp = (f.waitT || 0) > patienceFor(f) ? '😠' : (f.waitT || 0) > patienceFor(f) * 0.5 ? '😐' : '';
      put('nd' + f.id, f.x, 6 + AC[f.cls].rad * 0.3, f.z, `${f.special === 'vip' ? '⭐' : f.special === 'medevac' ? '🚑' : f.biz ? '💼' : f.trainer ? '🎓' : f.cargo ? '🚚' : ''}${needs.join('')}${imp}`, 'need');
    }
    for (const r of S.objects) if (r.type === 'runway' && r.hazard) put('hz' + r.id, r.hazard.x, 4, r.hazard.z, r.hazard.kind === 'fod' ? '🔩 Debris: bring the ops truck' : '🐦 Birds: bring the ops truck', 'warn');
    for (const r of S.objects) if (r.type === 'runway' && r.broken) put('br' + r.id, r.broken.x, 4, r.broken.z, '⚠️ Lights out', 'warn');
    {   // update 28: a terminal with no taxi route gets one tappable "Connect to taxiway" chip (lays the short connector); a ramp
      // or stand gets a chip that opens the taxiway tool
      const termDone = new Set();
      for (const sid of this.disconnected()) {
        const s = objById(S, sid); if (!s) continue;
        if (s.parent) {
          if (termDone.has(s.parent)) continue; termDone.add(s.parent);
          const t = objById(S, s.parent); if (!t) continue;
          const lane = S.objects.find(o => o.type === 'taxiway' && o.parent === t.id), at = lane ? { x: (lane.a.x + lane.b.x) / 2, z: (lane.a.z + lane.b.z) / 2 } : s.b;
          put('dc' + t.id, at.x, 1.5, at.z, '⚠ No taxi route · <b>🛣️ Connect to taxiway</b>', 'warn tapact', () => this.connectTerminal(t));
        } else put('dc' + sid, s.b.x, 1, s.b.z, '⚠ No taxi route · <b>tap to add a taxiway</b>', 'warn tapact', () => { if (this.mode !== 'build') this.enterBuild('taxiway'); });
      }
    }
    if (!introOn(S) && cam.zoom < 120) for (const o of this.dinersOffRoad()) put('dn' + o.id, o.x, 8, o.z, '🛣️ No road to Hwy 9 yet', 'gentle');   // update 28
    for (const f of S.flights) if (f.phase === 'holding' && f.why && /route|stand/.test(f.why) && f.holdT > 8) put('h' + f.id, f.x, f.y + 4, f.z, `${f.call}: ${f.why}`, 'warn');
    if (this.mode === 'build' && this.tool === 'land') {
      for (let i = 0; i < S.parcels.length; i++) if (!S.parcels[i]) { const R = parcelRect(i); put('pc' + i, (R.x0 + R.x1) / 2, 2, (R.z0 + R.z1) / 2, this.ui.parcelLabel(i), 'parcel'); }
    }
    for (const [k, el] of this.labels) if (!used.has(k)) { el.remove(); this.labels.delete(k); }
  }
  // update 28: one tap lays the shortest taxiway connector from a terminal's apron lane to the taxiways (idempotent, never charges twice)
  connectTerminal(t) {
    const r = this.T.send({ type: 'connectApron', id: t.id });
    if (r.ok && this.ui) { this.ui._connDone = t.id; this.ui._coachKey = null; }
    this.ui.toast(r.ok ? (r.placed ? `🛣️ Connected: laid ${r.placed} taxiway block${r.placed > 1 ? 's' : ''} to the apron` : 'Already connected, nothing charged') : (r.why || 'Can’t connect from here: lay taxiway blocks from the apron lane'), r.ok ? 'imp' : 'bad');
    this._dcKey = null; this.updateHUD(true);
    return r;
  }
  // update 28: Airport Diners with no road to Hwy 9 yet (locals can't drive in): a gentle note over the building
  dinersOffRoad() {
    const S = this.S, key = S.code + S.ver.layout + ':' + (S.blocks || []).length;
    if (this._dnKey === key) return this._dn;
    let net = null; try { net = roadNet(S); } catch (e) { net = null; }
    const ok = new Set(((net && net.svc) || []).filter(t => t.o.kind === 'diner' && t.conn).map(t => t.o.id));
    this._dnKey = key; this._dn = S.objects.filter(o => o.type === 'building' && o.kind === 'diner' && !ok.has(o.id));
    return this._dn;
  }
  dinerRoadNote(t) {
    this._dnKey = null;
    if (this.dinersOffRoad().some(o => o.id === t.id)) this.ui.toast('🍔 The Diner already feeds fly-in pilots. Run a 🛣️ road from Hwy 9 to its back door and locals from Bellwater will drive in too.', '');
  }
  disconnected() {
    const S = this.S, key = S.code + S.ver.layout;
    if (this._dcKey === key) return this._dc;
    const g = getGraph(S);
    const out = [];
    for (const s of S.objects) if (s.type === 'stand') {
      const sn = g.standNodes[s.id];
      if (!sn) { out.push(s.id); continue; }
      const res = dijkstra(g, sn.park, new Set([s.id]));
      const ok = Object.values(g.runwayNodes).some(list => list.some(n => isFinite(res.dist[n.node])));
      if (!ok) out.push(s.id);
    }
    this._dcKey = key; this._dc = out;
    return out;
  }

  // ------------------------------------------------------------ input
  bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.pDown(e));
    c.addEventListener('pointermove', (e) => this.pMove(e));
    c.addEventListener('pointerup', (e) => this.pUp(e));
    c.addEventListener('pointercancel', (e) => this.pUp(e, true));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('auxclick', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => { e.preventDefault(); this._zoomTo = null; this.cam.zoomBy(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    // stick
    const st = $('stick'), knob = $('knob');
    let sid = null;
    const upd = (e) => {
      const r = st.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let dx = e.clientX - cx, dy = e.clientY - cy; const R = r.width * 0.42, d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // A7: full speed from ~55% deflection, tiny dead zone, so short thumb pushes still walk
      const m = Math.hypot(dx, dy) / R, k = m < 0.08 ? 0 : Math.min(1, 0.35 + m * 1.2) / (m || 1);
      this.stick = { x: dx / R * k, y: dy / R * k };
    };
    st.addEventListener('pointerdown', (e) => { sid = e.pointerId; st.setPointerCapture(sid); upd(e); e.preventDefault(); });
    st.addEventListener('pointermove', (e) => { if (e.pointerId === sid) upd(e); });
    const end = (e) => { if (e.pointerId !== sid) return; sid = null; knob.style.transform = ''; this.stick = { x: 0, y: 0 }; };
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    // keyboard
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { this.keys.add(k); this.keyT[k] = this.keyLast = performance.now(); e.preventDefault(); if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); return; }
      if ((k === 'f' || k === ' ') && this.S) { e.preventDefault(); const a = $('action1'); if (a._fn) a._fn(); }
      if (k === 'q') this.cam.rotate(-1);
      if (k === 'e') this.cam.rotate(1);
      if (k === 'r' && this.mode === 'build') this.rotateGhost();
      if (k === 'r' && this.mode === 'move') this.moveRotate();
      if (k === 'enter' && this.mode === 'move' && this.mv) this.moveConfirm();
      if (k === 'm' && this.S && !e.repeat && document.activeElement === document.body) $('moveBtn').click();
      if (k === 'r' && this.mode === 'ibuild' && this.iplace) { this.iplace.yaw = this.iplace.yaw ? 0 : Math.PI / 2; this.refreshIPreview(); }
      if (k === 'b' && this.S && !buildLocked(this.S)) this.ui.openBuild();
      if (k === 'escape') { this.ui.closeSheet(); if (this.mode === 'move' && this.mv) { this.moveCancel(); return; } if (this.mode === 'build') this.exitBuild(); else if (this.mode === 'move') this.exitMove(); if (this.mode === 'ibuild') this.exitIBuild(); }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    // buttons
    $('hammer').onclick = () => { if (this.S && buildLocked(this.S)) { this.ui.toast('Fix up the field and look after your first plane first.', 'bad'); return; } if (this.mode === 'move') this.exitMove(); this.ui.openBuild(); };
    // update 32: Build mode (move things). Enter / exit with the ✋ Move button
    $('moveBtn').onclick = () => {
      if (this.mode === 'move') return this.doneMove();
      if (this.S && buildLocked(this.S)) { this.ui.toast('Fix up the field and look after your first plane first.', 'bad'); return; }
      if (this.mode === 'build') this.exitBuild(); else if (this.mode === 'ibuild') this.exitIBuild();
      if (this.S && this.S.players[this.me] && (this.S.players[this.me].inside || this.S.players[this.me].vehicle)) { this.ui.toast(this.S.players[this.me].inside ? 'Step outside first' : 'Park and get out first', 'bad'); return; }
      this.enterMove();
    };
    $('action1').onclick = () => $('action1')._fn && $('action1')._fn();
    $('action2').onclick = () => $('action2')._fn && $('action2')._fn();
    $('recenter').onclick = () => { this.cam.follow = true; };
    $('rotL').onclick = () => this.cam.rotate(-1);
    $('rotR').onclick = () => this.cam.rotate(1);
    $('bbSnap').onclick = () => { this.snap = !this.snap; $('bbSnap').classList.toggle('on', this.snap); };
    $('bbRot').onclick = () => { if (this.mode === 'move') return this.moveRotate(); if (this.mode === 'ibuild') { if (this.iplace) { this.iplace.yaw = this.iplace.yaw ? 0 : Math.PI / 2; this.refreshIPreview(); } return; } this.rotateGhost(); };
    $('bbBest').onclick = () => this.bestSpot(true);
    $('bbUndo').onclick = () => { if (this.mode === 'move') { this.mv = null; } const r = this.T.send({ type: 'undo' }); this.ui.toast(r.ok ? `Undid ${r.undone}` : r.why, r.ok ? '' : 'bad'); };
    $('bbOk').onclick = () => { if (this.mode === 'move') return this.moveConfirm(); if (this.mode === 'ibuild') return this.commitIPlace(); if (this.line) return this.lineConfirm(); this.commitPlace(); };
    $('bbCancel').onclick = () => { if (this.mode === 'move') return this.moveCancel(); this.lineCancel(); };
    $('bbDone').onclick = () => { if (this.mode === 'move') return this.doneMove(); if (this.mode === 'ibuild') return this.exitIBuild(); this.doneBuild(); };
    $('radioBtn').onclick = () => this.ui.openRadio();
    $('goalsBtn').onclick = () => this.ui.openGoals();
    document.querySelectorAll('#bbWidth button').forEach(b => b.onclick = () => { this.blockWidth = +b.dataset.wd; document.querySelectorAll('#bbWidth button').forEach(x => x.classList.toggle('on', x === b)); this.refreshPreview(); });
  }
  ground(e) { const l = this.toLocal(e); return this.cam.ground(l.x, l.y); }
  cellOf(e) { const g = this.ground(e); return cellAt(g.x, g.z); }
  blockAnchor(c, tool = this.tool) { const tb = toolBlock(tool); const m = tb ? Math.floor((tb.size - 1) / 2) : 0; return { gx: c.gx - m, gz: c.gz - m }; }
  snapPlace(x, z, yaw) { const L = terminalLayout(this.tool).lane; return snapBuilding(this.tool, x, z, yaw, L ? L.z : null); }
  pDown(e) {
    if (!this.S) return;
    // update 28: a touch that lands right after a panel closed (or while one is being tapped) belongs to the panel, not the map
    const ui = this.ui, tn = performance.now();
    if (ui && (tn - (ui.closedAt || 0) < 380 || (ui.open && tn - (ui.lastTouch || 0) < 120))) { e.preventDefault(); return; }
    this.hoverCell = null;
    this.canvas.setPointerCapture(e.pointerId);
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // desktop: right- or middle-drag pans the map in any mode
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) { e.preventDefault(); this.gesture = { type: 'pan', lx: e.clientX, ly: e.clientY }; return; }
    if (this.ptrs.size === 1) {
      this.gesture = { type: 'maybe', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now() };
      if (this.mode === 'move') { this.moveDown(e); return; }
      const B = this.tool && BUILD[this.tool];
      if (this.mode === 'build' && B && (B.kind === 'block' || this.tool === 'bulldoze')) {
        const c = this.cellOf(e);
        Object.assign(this.gesture, { type: 'block', c0: c, c1: c, moved: false });
        const blk = occMap(this.S).get(ckey(c.gx, c.gz));
        if (B.kind === 'block' && blk) this.gesture.lp = setTimeout(() => this.pickUp(blk, c), 450);
        if (B.kind === 'block' && !LINE_TOOLS.includes(this.tool)) { this.paint = [this.blockAnchor(c)]; this.refreshPreview(); }
      } else if (this.mode === 'build' && B && B.kind === 'place') {
        const g = this.ground(e);
        if (!this.place || Math.hypot(g.x - this.place.x, g.z - this.place.z) < Math.max(14, B.w * 0.6)) {
          this.gesture.type = 'place';
          this.gesture.off = this.place ? { x: this.place.x - g.x, z: this.place.z - g.z } : { x: 0, z: 0 };
        }
      }
    } else if (this.ptrs.size === 2) {
      if (this.gesture && this.gesture.lp) clearTimeout(this.gesture.lp);
      const [a, b] = [...this.ptrs.values()];
      this._zoomTo = null;
      this.dragLine = null;
      this.gesture = { type: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), z0: this.cam.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      if (this.paint || this.moving) { this.paint = null; this.moving = null; this.refreshPreview(); }
    }
  }
  pickUp(blk, c) {
    const G = this.gesture;
    if (!G || G.type !== 'block' || G.moved) return;
    G.type = 'move';
    this.paint = null;
    this.moving = { id: blk.id, blk, off: { gx: c.gx - blk.gx, gz: c.gz - blk.gz }, at: { gx: blk.gx, gz: blk.gz } };
    if (navigator.vibrate) try { navigator.vibrate(25); } catch (e) { }
    this.refreshPreview();
  }
  pMove(e) {
    // A13: desktop hover shows the ghost block (green = OK, red = not, with the reason) before you click
    if (!this.ptrs.has(e.pointerId)) {
      if (e.pointerType === 'mouse' && this.mode === 'build' && toolBlock(this.tool) && !this.paint && !this.moving) {
        const c = this.blockAnchor(this.cellOf(e));
        if (!this.hoverCell || this.hoverCell.gx !== c.gx || this.hoverCell.gz !== c.gz) { this.hoverCell = c; this.refreshPreview(); }
      }
      return;
    }
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const G = this.gesture; if (!G) return;
    if (G.type === 'pinch' && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      this.cam.zoom = clamp(G.z0 * G.d0 / Math.max(10, d), 12, 420);
      this.cam.follow = false; if (this.camGuide) this.camGuide.user = true;
      this.cam.pan(mx - G.mx, my - G.my); G.mx = mx; G.my = my;
      this.lineLive();
      return;
    }
    if (G.type === 'draw') { this.drawMove(e); return; }
    if (G.type === 'block') {
      // update 34: with a road or taxiway tool, a one-finger drag draws the line (two fingers still move the map).
      // Runways and concrete keep the update 20 rule: dragging moves the map.
      if ((this.tool === 'road' || this.tool === 'taxiway') && this.line && Math.hypot(e.clientX - G.sx, e.clientY - G.sy) > 9) {
        clearTimeout(G.lp); G.type = 'draw'; this.drawStart(G); this.drawMove(e); return;
      }
      // update 20: a one-finger drag in build mode only ever moves the map. Nothing is painted or placed by dragging.
      if (Math.hypot(e.clientX - G.sx, e.clientY - G.sy) <= 9) return;
      clearTimeout(G.lp); G.type = 'pan';
      if (this.paint) { this.paint = null; this.refreshPreview(); }
    }
    if (G.type === 'move') {
      const c = this.cellOf(e), M = this.moving;
      const at = { gx: c.gx - M.off.gx, gz: c.gz - M.off.gz };
      if (at.gx !== M.at.gx || at.gz !== M.at.gz) { M.at = at; this.refreshPreview(); }
      return;
    }
    if (G.type === 'mvdrag') { if (Math.hypot(e.clientX - G.sx, e.clientY - G.sy) > 4) G.moved = true; this.moveDrag(e, G); return; }
    if (G.type === 'place') {
      const g = this.ground(e);
      this.place = this.snapPlace(g.x + G.off.x, g.z + G.off.z, this.place ? this.place.yaw : Math.PI);
      this.refreshPreview();
      return;
    }
    if (G.type === 'maybe' && Math.hypot(e.clientX - G.sx, e.clientY - G.sy) > 9) G.type = 'pan';
    if (G.type === 'pan') { this.cam.follow = false; if (this.camGuide) this.camGuide.user = true; this.cam.pan(e.clientX - G.lx, e.clientY - G.ly); G.lx = e.clientX; G.ly = e.clientY; this.lineLive(); }
  }
  pUp(e, cancel) {
    if (!this.ptrs.has(e.pointerId)) return;
    this.ptrs.delete(e.pointerId);
    const G = this.gesture;
    if (G && G.type === 'pinch') { if (this.ptrs.size === 1) { const [p] = [...this.ptrs.values()]; this.gesture = { type: 'pan', lx: p.x, ly: p.y }; } else this.gesture = null; return; }
    if (!G) return;
    if (G.lp) clearTimeout(G.lp);
    if (G.type === 'draw') { if (!cancel) this.drawEnd(); else { this.dragLine = null; this.refreshPreview(); } }
    else if (G.type === 'block' && !cancel) { if (LINE_TOOLS.includes(this.tool)) this.lineTap(e); else this.commitBlocks(G, e); }
    else if (G.type === 'move' && !cancel) this.commitMove();
    else if (G.type === 'place' && !cancel && Math.hypot(e.clientX - G.sx, e.clientY - G.sy) < 9 && !this.place) { const g = this.ground(e); this.place = this.snapPlace(g.x, g.z, Math.PI); this.refreshPreview(); }
    else if (G.type === 'maybe' && !cancel && performance.now() - G.t < 600) { const l = this.toLocal(e); this.onTap(l.x, l.y); }
    if (cancel) { this.paint = null; this.moving = null; this.refreshPreview(); }
    this.gesture = null;
  }
  // ------------------------------------------------------------ update 20: point-to-point roads, taxiways and runways
  // Tap sets the start, tap again sets the end (snapped to a road/taxiway/runway/terminal front nearby), the line and its cost
  // show live, Confirm builds it and the end becomes the next start, Cancel steps back, Done leaves. Dragging only pans.
  // ---- update 34: drag-to-draw for roads and taxiways
  drawStart(G) {
    const L = this.line; if (!L) return;
    const c = G.c0;
    const q = this.lineSnap(cellCenter(c.gx, c.gz), L.a && !L.b ? L.a : null);
    // start from the chained start if there is one, otherwise from where the finger went down (snapped to a nearby road / taxiway)
    this.dragLine = { a: L.a && !L.b ? { gx: L.a.gx, gz: L.a.gz } : { gx: q.gx, gz: q.gz }, b: null, cells: null };
    this.dragLine.b = { ...this.dragLine.a };
  }
  drawMove(e) {
    const D = this.dragLine; if (!D) return;
    const g = this.ground(e), c = cellAt(g.x, g.z);
    let end = { gx: c.gx, gz: c.gz };
    // snap the end onto a nearby road / taxiway / runway / terminal front so segments join up
    const sn = this.lineSnap(g, null);
    if (sn && sn.snap && Math.abs(sn.gx - c.gx) <= 1 && Math.abs(sn.gz - c.gz) <= 1) end = { gx: sn.gx, gz: sn.gz };
    if (D.b && end.gx === D.b.gx && end.gz === D.b.gz) return;
    D.b = end; D.snap = !!(sn && sn.snap);
    D.cells = this.elbowAnchors(D.a, end);
    this.refreshPreview();
  }
  // L-shaped path from a to b: straight if aligned, otherwise one clean corner. Picks the elbow that crosses fewer blocked squares.
  elbowAnchors(a, b) {
    if (a.gx === b.gx || a.gz === b.gz) return rowAnchors(a, b, 1);
    const mk = (corner) => {
      const out = [];
      const sx = Math.sign(corner.gx - a.gx), sz = Math.sign(corner.gz - a.gz);
      if (sx) for (let x = a.gx; x !== corner.gx + sx; x += sx) out.push({ gx: x, gz: a.gz });
      else if (sz) for (let z = a.gz; z !== corner.gz + sz; z += sz) out.push({ gx: a.gx, gz: z });
      else out.push({ gx: a.gx, gz: a.gz });
      const sx2 = Math.sign(b.gx - corner.gx), sz2 = Math.sign(b.gz - corner.gz);
      if (sx2) for (let x = corner.gx + sx2; sx2 > 0 ? x <= b.gx : x >= b.gx; x += sx2) out.push({ gx: x, gz: corner.gz });
      else if (sz2) for (let z = corner.gz + sz2; sz2 > 0 ? z <= b.gz : z >= b.gz; z += sz2) out.push({ gx: corner.gx, gz: z });
      return out;
    };
    const c1 = { gx: b.gx, gz: a.gz }, c2 = { gx: a.gx, gz: b.gz };
    const p1 = mk(c1), p2 = mk(c2);
    const occ = occMap(this.S), tool = this.tool;
    const bad = (cells) => cells.filter(c => { const o = occ.get(ckey(c.gx, c.gz)); if (!o) return !!cellBlockedByObjects(this.S, c.gx, c.gz, tool); return !(tool === 'road' ? o.k === 'road' : ['taxiway', 'runway', 'stand'].includes(o.k)); }).length;
    return bad(p2) < bad(p1) ? p2 : p1;
  }
  drawEnd() {
    const D = this.dragLine; this.dragLine = null;
    if (!D || !D.b || (D.a.gx === D.b.gx && D.a.gz === D.b.gz)) { this.refreshPreview(); return; }
    const cells = D.cells || this.elbowAnchors(D.a, D.b);
    const r = this.T.send({ type: 'blocks', tool: this.tool, cells, wd: this.blockWidth });
    if (!r.ok) this.ui.toast(r.why || 'Can’t build there', 'bad');
    else if (r.skipped) this.ui.toast(`Placed ${r.placed}, skipped ${r.skipped} taken square${r.skipped > 1 ? 's' : ''} · Undo removes it`);
    const L = this.line;
    if (L) { L.a = r.ok ? { gx: cells[cells.length - 1].gx, gz: cells[cells.length - 1].gz } : null; L.b = null; if (r.ok) L.n++; }
    this._live = null; this._liveKey = '';
    this.refreshPreview();
  }
  lineTargetOk(gx, gz, occ, extra) {
    const tool = this.tool, S = this.S, k = ckey(gx, gz);
    if (occ.has(k) || onHighway(S, gx, gz)) return false;
    const N = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ gx: gx + dx, gz: gz + dz, b: occ.get(ckey(gx + dx, gz + dz)) }));
    if (tool === 'road') {
      const h = hwyRow(S);
      if (h !== null && (gz === h - 1 || gz === h + 1)) return true;
      if (N.some(n => n.b && (n.b.k === 'road' || n.b.k === 'lot'))) return true;
      // update 24: a road may end up to ~1.5 squares from a building's curb / door (the driveway is paved for you), on any square
      // that is actually buildable
      const c = cellCenter(gx, gz);
      return extra.doors.some(d => Math.hypot(d.x - c.x, d.z - c.z) < CELL * 1.5) && !cellBlockedByObjects(S, gx, gz, 'road');
    }
    if (tool === 'taxiway') return extra.conn.has(k) || N.some(n => n.b && (n.b.k === 'taxiway' || n.b.k === 'runway' || n.b.k === 'stand'));
    if (tool === 'runway') return N.some(n => n.b && (n.b.k === 'runway' || n.b.k === 'taxiway'));
    return false;
  }
  lineSnap(g, a) {
    const S = this.S, tool = this.tool, occ = occMap(S), c = cellAt(g.x, g.z);
    if (tool === 'pad') return { ...c, snap: null };   // update 24: concrete is a free rectangle
    const own = (b) => b && (tool === 'road' ? b.k === 'road' : tool === 'taxiway' ? ['taxiway', 'runway', 'stand'].includes(b.k) : b.k === 'runway');
    if (own(occ.get(ckey(c.gx, c.gz)))) return { ...c, snap: 'onto' };
    const extra = { doors: tool === 'road' ? roadDoors(S) : [], conn: tool === 'taxiway' ? new Set(connectionCells(S).map(q => ckey(q.gx, q.gz))) : new Set() };
    let best = null, bd = CELL * 1.6;
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      const q = { gx: c.gx + dx, gz: c.gz + dz };
      if (a && q.gx !== a.gx && q.gz !== a.gz) continue;   // keep the line straight
      if (a && q.gx === a.gx && q.gz === a.gz) continue;
      const cc = cellCenter(q.gx, q.gz), d = Math.hypot(cc.x - g.x, cc.z - g.z);
      if (d < bd && this.lineTargetOk(q.gx, q.gz, occ, extra)) { bd = d; best = q; }
    }
    if (best) return { ...best, snap: 'near' };
    if (a) { const r = rowAnchors(a, c, 1); return { ...r[r.length - 1], snap: null }; }   // straight from the start
    return { ...c, snap: null };
  }
  lineTap(e) {
    const L = this.line; if (!L) return;
    const g = this.ground(e), q = this.lineSnap(g, L.a);
    if (!L.a) { L.a = q; L.b = null; }
    else if (q.gx === L.a.gx && q.gz === L.a.gz) { this.ui.toast('Tap where it should connect or end', 'bad'); return; }
    else L.b = q;
    this._liveKey = ''; this.refreshPreview();
  }
  lineLive() {
    const L = this.line; if (!L || !L.a || L.b) return;
    const g = this.cam.ground(this.cam.w / 2, this.cam.h * 0.42), q = this.lineSnap(g, L.a), k = q.gx + ',' + q.gz;
    if (k !== this._liveKey) { this._liveKey = k; this._live = q; this.refreshPreview(); }
  }
  lineEnd() {
    const L = this.line; if (!L || !L.a) return null;
    if (L.b) return L.b;
    if (this.hoverCell) return this.lineSnap(cellCenter(this.hoverCell.gx, this.hoverCell.gz), L.a);
    if (!this._live) { const g = this.cam.ground(this.cam.w / 2, this.cam.h * 0.42); this._live = this.lineSnap(g, L.a); this._liveKey = this._live.gx + ',' + this._live.gz; }
    return this._live;
  }
  lineRender(m, drawRes, sq) {
    const S = this.S, tool = this.tool, L = this.line, B = BUILD[tool];
    const nm = { road: 'road', taxiway: 'taxiway', runway: 'runway', pad: 'concrete' }[tool];
    const ring = (q, col, r = 3.2) => { const c = cellCenter(q.gx, q.gz); m.disc(c.x, c.z, r, 0.4, col, 18, 0.95); m.disc(c.x, c.z, r * 0.55, 0.41, '#FFFFFF', 14, 0.95); };
    // where this would hook up (small green dots), shown until both ends are set
    if (!L.b) {
      const occ = occMap(S), extra = { doors: tool === 'road' ? roadDoors(S) : [], conn: tool === 'taxiway' ? new Set(connectionCells(S).map(q => ckey(q.gx, q.gz))) : new Set() };
      const g0 = this.cam.target || { x: 0, z: 0 }, c0 = cellAt(g0.x, g0.z), R = 14;
      let n = 0;
      for (let dx = -R; dx <= R && n < 160; dx++) for (let dz = -R; dz <= R && n < 160; dz++) { const gx = c0.gx + dx, gz = c0.gz + dz; if (this.lineTargetOk(gx, gz, occ, extra)) { const c = cellCenter(gx, gz); m.disc(c.x, c.z, 1.5, 0.32, '#4FD36B', 10, 0.85); n++; } }
    }
    const wn = tool !== 'road' && tool !== 'pad' ? ` · ${['', 'Narrow', 'Standard', 'Wide'][this.blockWidth]}` : '';
    document.body.classList.toggle('line-live', !!(L.a && !L.b && !this.hoverCell));
    $('bbCancel').classList.toggle('hidden', !L.a);
    $('bbCancel').textContent = L.b ? 'Cancel' : 'Clear start';
    $('bbOk').textContent = 'Confirm';
    $('bbDone').textContent = L.n ? 'Done' : 'Done';
    if (!L.a) {
      $('bbOk').classList.add('hidden');
      this.setHint(L.n ? `Built! Tap a square to start the next ${nm}, or tap Done` : tool === 'pad' ? 'Tap one corner of the concrete, then the opposite corner · it can go right up under buildings' : tool === 'road' ? 'Tap where the road starts · start at the end of the Hwy 9 access road (green dots) · drag to draw it (two fingers move the map)' : `Tap where the ${nm} starts · green dots are where it connects · ${tool === 'taxiway' ? 'drag to draw it (two fingers move the map)' : 'drag to move the map'}${wn}`, L.n ? 'good' : '');
      $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(Math.round(B.cost * (tool === 'road' || tool === 'pad' ? 1 : [0, 0.75, 1, 1.5][this.blockWidth]))) + ' / block';
      return;
    }
    const end = this.lineEnd();
    const anchors = tool === 'pad' ? rectAnchors(L.a, end) : rowAnchors(L.a, end, 1);
    const pv = previewBlocks(S, tool, anchors, { wd: this.blockWidth });
    this.preview = pv; this.paint = null; this._lineAnchors = anchors;
    drawRes(pv);
    const ca = cellCenter(L.a.gx, L.a.gz), ce = cellCenter(end.gx, end.gz);
    if (tool !== 'pad') m.strip(ca.x, ca.z, ce.x, ce.z, 1.1, 0.42, pv.ok ? '#FFFFFF' : '#FFE0D8', 0.9);
    ring(L.a, '#2F6FD0');
    ring(end, end.snap ? '#4FD36B' : (pv.ok ? '#F7C948' : '#F06A55'));
    let label = `${pv.place.length} block${pv.place.length === 1 ? '' : 's'}`;
    if (pv.runway) label = `RWY ${pv.runway.axis === 'x' ? '09/27' : '18/36'} · ${pv.runway.ft.toLocaleString()} ft${pv.runway.valid ? '' : ' (needs 1,250 ft)'} · ` + label;
    if (end.snap) label += ' · connects ✓';
    $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(pv.cost || 0);
    $('bbOk').classList.toggle('hidden', !L.b);
    $('bbOk').disabled = !pv.ok;
    if (!L.b) this.setHint(pv.ok ? `${label} · ${tool === 'pad' ? 'tap the opposite corner' : 'tap where it should connect or end'}` : `${pv.why} · tap another end`, pv.ok ? '' : 'bad');
    else this.setHint(pv.ok ? `${label} · Confirm to build, or tap a new end` : pv.why, pv.ok ? 'good' : 'bad');
  }
  lineConfirm() {
    const L = this.line; if (!L || !L.a || !L.b) return;
    const cells = this.tool === 'pad' ? rectAnchors(L.a, L.b) : rowAnchors(L.a, L.b, 1);
    const r = this.T.send({ type: 'blocks', tool: this.tool, cells, wd: this.blockWidth });
    if (!r.ok) { this.ui.toast(r.why || 'Can’t build there', 'bad'); this.refreshPreview(); return; }
    if (r.runway) this.ui.toast(r.runway.name ? `Runway ${r.runway.name} · ${r.runway.ft.toLocaleString()} ft` : `${r.runway.ft.toLocaleString()} ft of runway · add blocks to reach 1,250 ft`, r.runway.name ? '' : 'imp');
    else if (r.skipped) this.ui.toast(`Placed ${r.placed}, skipped ${r.skipped} taken square${r.skipped > 1 ? 's' : ''}`);
    // chain: the end becomes the next start, until Done
    L.a = this.tool === 'pad' ? null : { gx: cells[cells.length - 1].gx, gz: cells[cells.length - 1].gz }; L.b = null; L.n++; this._live = null; this._liveKey = '';
    this.refreshPreview();
  }
  lineCancel() {
    const L = this.line; if (!L) return;
    if (L.b) L.b = null; else L.a = null;
    this._live = null; this._liveKey = '';
    this.refreshPreview();
  }
  commitBlocks(G, e) {
    const S = this.S;
    if (this.tool === 'bulldoze') {
      const cells = G.moved ? (this.paint || [G.c0]) : [G.c0];
      this.paint = null;
      const occ = occMap(S);
      const g = this.ground(e), onBldg = !G.moved && S.objects.some(o => o.type === 'building' && inOBB(g, { x: o.x, z: o.z, yaw: o.yaw, hw: o.w / 2, hd: o.d / 2 }, 0));
      const onlyPad = cells.every(c => { const b = occ.get(ckey(c.gx, c.gz)); return !b || b.k === 'pad'; });
      if (onBldg && onlyPad) { const l = this.toLocal(e); this.bulldozeObject(g, l.x, l.y); this.refreshPreview(); return; }   // update 24: a building on concrete is removed before the concrete
      if (cells.some(c => occ.has(ckey(c.gx, c.gz)))) {
        const r = this.T.send({ type: 'removeBlocks', cells });
        this.ui.toast(r.ok ? `Removed ${r.removed} block${r.removed > 1 ? 's' : ''} (Undo brings ${r.removed > 1 ? 'them' : 'it'} back)` : r.why, r.ok ? '' : 'bad');
      } else if (!G.moved) { const l = this.toLocal(e); this.bulldozeObject(this.ground(e), l.x, l.y); }
      this.refreshPreview();
      return;
    }
    const cells = this.paint || [this.blockAnchor(G.c0)];
    this.paint = null;
    const r = this.T.send({ type: 'blocks', tool: this.tool, cells, wd: this.blockWidth });
    if (!r.ok) this.ui.toast(r.why || 'Can’t place there', 'bad');
    else if (r.runway) this.ui.toast(r.runway.name ? `Runway ${r.runway.name} · ${r.runway.ft.toLocaleString()} ft` : `${r.runway.ft.toLocaleString()} ft of runway · add blocks to reach 1,250 ft`, r.runway.name ? '' : 'imp');
    else if (r.skipped) this.ui.toast(`Placed ${r.placed}, skipped ${r.skipped} taken square${r.skipped > 1 ? 's' : ''}`);
    this.refreshPreview();
  }
  commitMove() {
    const M = this.moving; this.moving = null;
    if (M) {
      const r = this.T.send({ type: 'moveBlock', id: M.id, gx: M.at.gx, gz: M.at.gz });
      if (!r.ok) this.ui.toast(r.why || 'Can’t move there', 'bad');
    }
    this.refreshPreview();
  }

  pickEntity(sx, sy) {
    const S = this.S, cam = this.cam, ppu = cam.h / (2 * cam.zoom);
    let best = null, bd = Infinity;
    const test = (obj, kind, x, y, z, r) => { const s = cam.screen(x, y, z); const d = Math.hypot(s.x - sx, s.y - sy); if (d < r && d < bd) { bd = d; best = { kind, obj }; } };
    for (const v of S.vehicles) test(v, 'vehicle', v.x, 1.4, v.z, Math.max(26, 3.5 * ppu));
    for (const f of S.flights) test(f, 'flight', f.x, (f.y || 0) + 2, f.z, Math.max(28, AC[f.cls].rad * ppu * 0.8));
    if (best) return best;
    const g = cam.ground(sx, sy);
    for (const b of S.objects) if (b.type === 'building' && inOBB(g, obbOf(b), 1)) return { kind: 'building', obj: b };
    return null;
  }

  onTap(sx, sy) {
    const S = this.S, g = this.cam.ground(sx, sy);
    if (this.pinPick) {
      const ent = this.pickEntity(sx, sy);
      let pin = null;
      if (ent && ent.kind === 'building') pin = { type: 'object', id: ent.obj.id, label: BUILD[ent.obj.kind].name };
      else if (ent && ent.kind === 'vehicle') pin = { type: 'vehicle', id: ent.obj.id, label: 'the ' + VEHICLES[ent.obj.type].name.toLowerCase() };
      else {
        const rw = S.objects.find(o => o.type === 'runway' && distToSeg(g, o.a, o.b) < o.w);
        if (rw) pin = { type: 'object', id: rw.id, label: 'RWY ' + rwyName(rw) };
        else { const i = parcelAt(g.x, g.z); if (i >= 0) pin = { type: 'parcel', id: i, label: S.parcels[i] ? 'our land' : 'a parcel for sale' }; }
      }
      if (pin) { const cb = this.pinPick; this.pinPick = null; cb(pin); }
      return;
    }
    if (this.mode === 'build') return this.buildTap(g, sx, sy);
    if (this.mode === 'move') return this.moveTap(g, sx, sy);
    if (this.mode === 'ibuild') return this.iTap(g);
    const p = S.players[this.me];
    if (p.inside) {   // update 19: inside a terminal, a tap walks there (a tap on a door walks out through it)
      const b = buildingOf(S, p), base = b && roomBase(S, b);
      if (this.ui.open) this.ui.closeSheet();
      if (base) {
        const L = layoutOf(b.kind), l = fromRoom(base, g.x, g.z);
        let t = { x: g.x, z: g.z };
        if (Math.abs(l.x) < 2.6 && l.z > L.d / 2 - 3) t = { x: base.x, z: base.z + L.d / 2 + 2 };
        L.doors.gates.forEach((dg) => { if (Math.abs(l.x - dg.x) < 2.4 && l.z < -L.d / 2 + 3) t = { x: base.x + dg.x, z: base.z - L.d / 2 - 2 }; });
        this.T.send({ type: 'walkTo', x: t.x, z: t.z }); this.cam.follow = true; this.tapFx = { x: g.x, z: g.z, t: 0.6 };
      }
      return;
    }
    const ent = this.pickEntity(sx, sy);
    if (ent && ent.kind === 'vehicle') {
      const v = ent.obj;
      if (!p.vehicle && !v.driver && Math.hypot(v.x - p.x, v.z - p.z) < 9) { const r = this.T.send({ type: 'enter', id: v.id }); if (!r.ok) this.ui.toast(r.why, 'bad'); this.cam.follow = true; return; }
      this.sel = v.id; this.ui.showInfo(ent); return;
    }
    if (ent) { this.sel = ent.obj.id; this.ui.showInfo(ent); return; }
    this.sel = null;
    if (this.ui.open) this.ui.closeSheet();   // A9: a tap elsewhere closes any open info panel
    const rw = S.objects.find(o => o.type === 'runway' && distToSeg(g, o.a, o.b) < o.w / 2 + 1);
    if (rw) this.selRwy = { id: rw.id, until: this.time + 5 };
    if (!p.vehicle) { this.T.send({ type: 'walkTo', x: g.x, z: g.z }); this.cam.follow = true; if (this.camGuide) this.camGuide.user = true; this.tapFx = { x: g.x, z: g.z, t: 0.6 }; }
  }


  // update 20: what's underfoot (for the footstep texture): terminal floors, pavement and roads are hard; grass and gravel are soft
  surfaceAt(p) {
    const S = this.S;
    if (p.inside) return 'hard';
    const c = cellAt(p.x, p.z), b = (S.blocks || []).find(b => { if (b.k === 'stand' || b.k === 'lot') { const n = b.size || 2; return c.gx >= b.gx && c.gx < b.gx + n && c.gz >= b.gz && c.gz < b.gz + n; } return b.gx === c.gx && b.gz === c.gz; });
    if (b) { if (b.k === 'runway') { const r = S.objects.find(o => o.type === 'runway' && o.cellKeys && o.cellKeys.includes(b.gx + ',' + b.gz)); return r && (r.gravel || stripRough(S)) ? 'soft' : 'hard'; } return 'hard'; }
    for (const o of S.objects) if (o.type === 'building' && inOBB({ x: p.x, z: p.z }, { x: o.x, z: o.z, yaw: o.yaw, hw: o.w / 2 + 3, hd: o.d / 2 + 3 }, 0)) return 'hard';
    return 'soft';
  }
  // ------------------------------------------------------------ update 19: going inside
  insideTick(dt) {
    const S = this.S, p = S.players[this.me];
    if ((p.inside || null) !== (this._inSeen || null)) { this.onInsideChange(p.inside || null); this._inSeen = p.inside || null; }
    if (this._doorCool > 0) { this._doorCool -= dt; return; }
    if (p.vehicle || this.mode === 'build' || this.mode === 'ibuild') return;
    const inp = p.input || { x: 0, z: 0 };
    let mx = inp.x, mz = inp.z;
    if (Math.hypot(mx, mz) < 0.2 && p.target) { mx = p.target.x - p.x; mz = p.target.z - p.z; const d = Math.hypot(mx, mz) || 1; mx /= d; mz /= d; }
    if (p.inside) {
      const b = buildingOf(S, p), base = b && roomBase(S, b); if (!base) return;
      const l = fromRoom(base, p.x, p.z);
      const door = doorAt(b, l.x, l.z, mx, mz);
      if (door !== null) this.goOut(door);
      return;
    }
    if (introOn(S)) return;
    for (const b of insideBuildings(S)) for (const D of entryDoors(b)) {
      const d = Math.hypot(p.x - D.x, p.z - D.z); if (d > 2.6) continue;
      if (this._enterWant === b.id || mx * D.ix + mz * D.iz > 0.45) { this._enterWant = null; this.goIn(b, D.door); return; }
    }
  }
  goIn(b, door) {
    if (this.mode === 'build') this.exitBuild(); else if (this.mode === 'move') this.exitMove();
    const r = this.T.send({ type: 'goIn', id: b.id, door });
    this._doorCool = 0.9;
    if (!r.ok) { if (r.why) this.ui.toast(r.why, 'bad'); this.T.send({ type: 'walkTo', x: this.S.players[this.me].x, z: this.S.players[this.me].z }); return r; }
    return r;
  }
  goOut(door) {
    if (this.mode === 'ibuild') this.exitIBuild();
    const r = this.T.send({ type: 'goOut', door });
    this._doorCool = 0.9;
    return r;
  }
  // tap a terminal (or its Go inside button): walk to the nearest door and in
  walkIn(b) {
    const S = this.S, p = S.players[this.me];
    if (p.vehicle) { this.ui.toast('Hop out of the vehicle first', 'bad'); return; }
    if (introOn(S)) { this.ui.toast('Look after your first plane first, then you can go inside.', 'bad'); return; }
    if (p.inside) { if (p.inside === b.id) return; this.goOut('front'); }
    const ds = entryDoors(b).map(D => ({ D, d: Math.hypot(D.x - p.x, D.z - p.z) })).sort((a, c) => a.d - c.d);
    if (!ds.length) return;
    const D = ds[0].D;
    if (ds[0].d < 3) { this.goIn(b, D.door); return; }
    this._enterWant = b.id;
    this.T.send({ type: 'walkTo', x: D.x - D.ix * 0.4, z: D.z - D.iz * 0.4 });   // the doorstep (just outside the walls, so the walk slides round the building)
    this.cam.follow = true;
    this.ui.closeSheet();
  }
  walkOut() {
    const S = this.S, p = S.players[this.me], b = buildingOf(S, p), base = b && roomBase(S, b); if (!base) return;
    const L = layoutOf(b.kind), l = fromRoom(base, p.x, p.z);
    const doors = [{ door: 'front', x: 0, z: L.d / 2 + 2 }, ...L.doors.gates.map((g, i) => ({ door: i, x: g.x, z: -L.d / 2 - 2 }))];
    const D = doors.sort((a, c) => Math.hypot(a.x - l.x, a.z - l.z) - Math.hypot(c.x - l.x, c.z - l.z))[0];
    this.T.send({ type: 'walkTo', x: base.x + D.x, z: base.z + D.z });
  }
  onInsideChange(id) {
    const S = this.S, p = S.players[this.me];
    let fade = document.getElementById('fadeVeil');
    if (!fade) { fade = document.createElement('div'); fade.id = 'fadeVeil'; fade.className = 'fadeveil'; document.body.appendChild(fade); }
    fade.classList.remove('go'); void fade.offsetWidth; fade.classList.add('go');
    document.body.classList.toggle('inside', !!id);   // field coach cards wait until you're back outside
    this.sel = null; this.ui.closeSheet && this.ui.closeSheet();
    if (id) {
      const b = buildingOf(S, p), base = b && roomBase(S, b);
      if (this.mode === 'build') this.exitBuild(); else if (this.mode === 'move') this.exitMove();
      if (this._fieldZoom === undefined || this._fieldZoom === null) this._fieldZoom = this.cam.zoom;
      const L = b ? layoutOf(b.kind) : null;
      this.cam.zoom = L ? [0, 34, 34, 36, 38, 42][L.tier] : 34;
      if (base && L.tier === 1) { this.cam.target = { x: base.x + 1.5, z: base.z + 1 }; this.cam.follow = false; } else { this.cam.target = { x: p.x, z: p.z }; this.cam.follow = true; }   // frame the room, not just the doorway
      if (base) this.cam.bounds = { x0: base.x - L.w / 2 - 8, x1: base.x + L.w / 2 + 8, z0: base.z - L.d / 2 - 8, z1: base.z + L.d / 2 + 8 };
      if (!this._insideTip) { this._insideTip = true; this.ui.toast(`🚪 Inside the ${b ? BUILD[b.kind].name : 'terminal'}. Hammer → Inside to add seats and shops; walk out any door to go back.`, 'imp'); }
    } else {
      if (this.mode === 'ibuild') this.exitIBuild();
      this.cam.bounds = null;
      this.cam.zoom = this._fieldZoom || FIELD_ZOOM; this._fieldZoom = null;
      this.cam.target = { x: p.x, z: p.z }; this.cam.follow = true;
    }
    this.updateHUD(true);
  }
  // inside build mode: a ghost you tap around the floor, Rotate, Place
  enterIBuild(k) {
    const S = this.S, p = S.players[this.me], b = buildingOf(S, p); if (!b) return;
    const lock = itemLocked(S, b, k); if (lock) { this.ui.toast(lock, 'bad'); return; }
    this.ui.closeSheet();
    const base = roomBase(S, b), l = fromRoom(base, p.x, p.z);
    this.mode = 'ibuild'; this.tool = null;
    this.iplace = { k, x: Math.round(l.x * 2) / 2, z: Math.round((l.z - 3) * 2) / 2, yaw: 0 };
    document.body.classList.add('building');
    const D = INSIDE[k];
    $('buildBar').classList.remove('hidden');
    $('bbName').textContent = D.icon + ' ' + D.name;
    $('bbRot').classList.toggle('hidden', k === 'remove');
    $('bbOk').classList.toggle('hidden', k === 'remove');
    for (const id of ['bbSnap', 'bbUndo', 'bbWidth', 'bbBest']) $(id).classList.add('hidden');
    $('bbCost').textContent = '';
    this.setHint(k === 'remove' ? 'Tap one of your items to remove it (half the price back)' : 'Tap the floor to move it · Rotate · Place');
    this.refreshIPreview();
    $('hammer').classList.add('on');
  }
  exitIBuild() {
    this.mode = 'play'; this.iplace = null; $('bbOk').disabled = false; $('bbCost').textContent = '';
    document.body.classList.remove('building');
    $('buildBar').classList.add('hidden');
    $('hammer').classList.remove('on');
  }
  refreshIPreview() {
    const S = this.S, b = buildingOf(S, S.players[this.me]), G = this.iplace; if (!b || !G || G.k === 'remove') return;
    const c = checkPlace(S, b, G.k, G.x, G.z, G.yaw);
    const D = INSIDE[G.k];
    this.setHint(c.ok ? `${D.name} · ${S.testMode ? 'free' : fmtMoney(D.cost)} · tap Place` : '⛔ ' + c.why, c.ok ? 'good' : 'bad');
    $('bbOk').disabled = !c.ok;
    $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(D.cost);
  }
  commitIPlace() {
    const G = this.iplace; if (!G) return;
    const r = this.T.send({ type: 'iPlace', k: G.k, x: G.x, z: G.z, yaw: G.yaw });
    if (!r.ok) { this.ui.toast(r.why || 'Can’t place that there', 'bad'); return; }
    this.ui.toast(`${INSIDE[G.k].icon} Placed. Tap the floor to add another, or Done.`);
    this.refreshIPreview();
  }
  iTap(g) {
    const S = this.S, p = S.players[this.me], b = buildingOf(S, p), base = b && roomBase(S, b); if (!base) return;
    const l = fromRoom(base, g.x, g.z), G = this.iplace;
    if (G.k === 'remove') {
      const it = itemAt(S, b, l.x, l.z);
      if (!it) { this.ui.toast('Tap one of your own items (built-in ones stay)', 'bad'); return; }
      const r = this.T.send({ type: 'iRemove', id: it.id });
      this.ui.toast(r.ok ? `Removed the ${r.name.toLowerCase()} (+${fmtMoney(r.back)} back)` : r.why, r.ok ? '' : 'bad');
      return;
    }
    G.x = Math.round(l.x * 2) / 2; G.z = Math.round(l.z * 2) / 2;
    this.refreshIPreview();
  }

  // ------------------------------------------------------------ build mode
  enterBuild(tool) {
    this.ui.closeSheet();
    this.mode = 'build'; this.tool = tool; this.draw = null; this.place = null; this.sel = null; this.paint = null; this.moving = null; this.hoverCell = null;
    this.line = LINE_TOOLS.includes(tool) ? { a: null, b: null, n: 0 } : null; this._liveKey = '';
    document.body.classList.add('building');
    const B = BUILD[tool];
    $('buildBar').classList.remove('hidden');
    $('bbName').textContent = tool === 'land' ? 'Buy land' : B.icon + ' ' + B.name;
    $('bbRot').classList.toggle('hidden', !(B && B.kind === 'place'));
    $('bbOk').classList.add('hidden'); $('bbOk').textContent = 'Place'; $('bbCancel').classList.add('hidden'); document.body.classList.remove('line-live');
    $('bbSnap').classList.add('hidden');
    $('bbUndo').classList.toggle('hidden', tool === 'land');
    $('bbWidth').classList.toggle('hidden', !(tool === 'runway' || tool === 'taxiway'));
    if (B && B.kind === 'place') {
      // drop the ghost in front of the camera center
      const c = this.cam.ground(this.cam.w / 2, this.cam.h * 0.45);
      this.place = this.snapPlace(c.x, c.z, Math.PI);
      this.cam.follow = false;
      // update 12: an airline terminal starts at the best spot: gates facing the camera, apron a couple of blocks from your taxiways
      const lane = terminalLayout(tool).lane;
      $('bbBest').classList.toggle('hidden', !lane);
      if (lane) this.bestSpot(true);
    } else $('bbBest').classList.add('hidden');
    this.cam.follow = false;
    if (this._preBuildZoom == null) this._preBuildZoom = this.cam.zoom;   // update 20: back to the close view after building
    if (this.cam.zoom < 60 && tool !== 'land' && !(B && B.kind === 'place' && terminalLayout(tool).lane)) this._zoomTo = 70;   // update 28: eased, not a jump
    if (tool === 'land') this._zoomTo = Math.max(this.cam.zoom, 150);
    this.refreshPreview();
    $('hammer').classList.add('on');
  }
  exitBuild() {
    this.mode = 'play'; this.tool = null; this.draw = null; this.place = null; this.preview = null; this.paint = null; this.moving = null; this.hoverCell = null; this.line = null;
    if (this._preBuildZoom != null && !this.S?.players?.[this.me]?.inside) { this._zoomTo = this._preBuildZoom; } this._preBuildZoom = null;   // update 28: eased back
    document.body.classList.remove('building'); document.body.classList.remove('line-live'); $('bbCancel').classList.add('hidden');
    $('buildBar').classList.add('hidden');
    this.R.updateMesh(this.ghostMesh, new MB());
    $('hammer').classList.remove('on');
  }
  // update 28: Done with a building ghost that was never placed asks first instead of silently throwing it away
  doneBuild() {
    const B = this.tool && BUILD[this.tool];
    if (B && B.kind === 'place' && this.place && this.preview && this.preview.ok) {
      const nm = B.name;
      this.ui.confirm(`Place the ${nm} here?`, 'You haven’t placed it yet. Place it where the green ghost is, or leave without building.', 'Place it', () => this.commitPlace(), () => { this.exitBuild(); this.ui.toast(`${nm} not built`, ''); });
      return;
    }
    this.exitBuild();
  }
  bestSpot(pan) {
    const sg = suggestTerminal(this.S, this.tool, { camYaw: this.cam.yawTarget }, applyCmd);
    if (!sg) { this.ui.toast('No good spot found: drag the ghost to open ground', 'bad'); return; }
    this.place = { x: sg.x, z: sg.z, yaw: sg.yaw };
    if (pan) {
      // frame the terminal, its apron lane and the blue connector together
      const b = { x: sg.x, z: sg.z, yaw: sg.yaw }, L = terminalLayout(this.tool).lane;
      const pts = [b, toWorld(b, L.x0, L.z), toWorld(b, L.x1, L.z), ...sg.path.map(c => ({ x: c.gx * CELL, z: c.gz * CELL + CELL / 2 }))];
      const x0 = Math.min(...pts.map(q => q.x)), x1 = Math.max(...pts.map(q => q.x)), z0 = Math.min(...pts.map(q => q.z)), z1 = Math.max(...pts.map(q => q.z));
      this.cam.target = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 };
      this.cam.zoom = clamp(0.62 * Math.max((x1 - x0) / (this.cam.w / this.cam.h), z1 - z0) + 30, 78, 150);
    }
    this.refreshPreview();
  }
  rotateGhost() {
    if (!this.place) return;
    const yaw = this.place.yaw + Math.PI / 2, lane = terminalLayout(this.tool).lane;
    let pl = this.snapPlace(this.place.x, this.place.z, yaw);
    // update 12: if the rotated ghost no longer fits, slide it to the nearest spot where it does
    if (lane && !previewBuild(this.S, this.tool, pl).ok) {
      let best = null, bd = 1e9;
      for (let dx = -40; dx <= 40; dx += 5) for (let dz = -40; dz <= 40; dz += 5) {
        const c = this.snapPlace(this.place.x + dx, this.place.z + dz, yaw), d = Math.hypot(c.x - this.place.x, c.z - this.place.z);
        if (d < bd && previewBuild(this.S, this.tool, c).ok) { bd = d; best = c; }
      }
      if (best) pl = best;
    }
    this.place = pl; this.refreshPreview();
  }
  setHint(text, cls) { const h = $('bbHint'); h.textContent = text; h.className = 'bb-hint ' + (cls || ''); }
  refreshPreview() {
    const S = this.S, tool = this.tool, B = BUILD[tool];
    const m = new MB();
    this.preview = null;
    if (tool === 'land') { this.setHint('Tap a parcel on the map to see its price and buy it.'); $('bbCost').textContent = ''; }
    else if (B.kind === 'block') {
      const sq = (gx, gz, col) => { const x0 = gx * CELL - CELL / 2 + 0.7, z0 = gz * CELL + 0.7, x1 = x0 + CELL - 1.4, z1 = z0 + CELL - 1.4; m.flat([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 0.35, col, 0.7); };
      const drawRes = (pv) => { for (const c of pv.cells) for (const cc of blockCells(c)) sq(cc.gx, cc.gz, c.ok && pv.ok ? '#5BD15B' : c.ok ? '#F0B44A' : '#F06A55'); };
      if (this.moving) {
        const bk = this.moving.blk, mt = blockTool(bk);
        const pv = previewBlocks(S, mt, [this.moving.at], { ignore: bk.id });
        this.preview = pv; drawRes(pv);
        this.setHint(pv.ok ? 'Release to drop it here' : pv.why, pv.ok ? 'good' : 'bad');
      } else if (this.line && this.dragLine && this.dragLine.b) {
        const D = this.dragLine, cells = D.cells || [D.a];
        const pv = previewBlocks(S, tool, cells, { wd: this.blockWidth });
        this.preview = pv; drawRes(pv);
        const ring = (q, col) => { const c = cellCenter(q.gx, q.gz); m.disc(c.x, c.z, 3.2, 0.4, col, 18, 0.95); m.disc(c.x, c.z, 1.8, 0.41, '#FFFFFF', 14, 0.95); };
        ring(D.a, '#2F6FD0'); ring(D.b, D.snap ? '#4FD36B' : (pv.ok ? '#F7C948' : '#F06A55'));
        const label = `${pv.place.length} block${pv.place.length === 1 ? '' : 's'}`;
        $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(pv.cost || 0);
        this.setHint(pv.ok ? `${label} · release to build${D.snap ? ' · connects ✓' : ''} · Undo removes it` : `${pv.why || 'Can’t build there'} · release to cancel`, pv.ok ? 'good' : 'bad');
      } else if (this.line) {
        this.lineRender(m, drawRes, sq);
      } else if (this.paint) {
        const pv = previewBlocks(S, tool, this.paint, { wd: this.blockWidth });
        this.preview = pv; drawRes(pv);
        let label = `${pv.place.length} block${pv.place.length === 1 ? '' : 's'}`;
        if (pv.runway) label = `RWY ${pv.runway.axis === 'x' ? '09/27' : '18/36'} · ${pv.runway.ft.toLocaleString()} ft${pv.runway.valid ? '' : ' (needs 1,250 ft)'} · ` + label;
        this.setHint(pv.ok ? label + ' · release to place' : pv.why, pv.ok ? (pv.runway && !pv.runway.valid ? '' : 'good') : 'bad');
        $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(pv.cost || 0);
      } else {
        if (this.hoverCell) { const pv = previewBlocks(S, tool, [this.hoverCell], { wd: this.blockWidth }); this.preview = pv; drawRes(pv); }
        const wn = tool === 'runway' || tool === 'taxiway' ? ` · ${['', 'Narrow: small planes only', 'Standard: up to turboprops', 'Wide: jets and widebodies'][this.blockWidth]}` : '';
        this.setHint(tool === 'road' ? 'Start at the end of the Hwy 9 access road (north edge of your land) and run it toward the terminal’s front curb' : tool === 'lot' ? 'Put the lot beside a road that reaches Hwy 9 · 12 spaces' : 'Tap a square to place · drag to move the map · long-press a block to move it' + wn);   // update 17
        $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(Math.round(B.cost * (tool === 'runway' || tool === 'taxiway' ? [0, 0.75, 1, 1.5][this.blockWidth] : 1))) + ' / block';
        // where a taxiway would hook up to a terminal apron or a stand
        if (tool === 'taxiway') for (const c of connectionCells(S)) { const x = c.gx * CELL, z = c.gz * CELL + 5; m.disc(x, z, 2.2, 0.32, '#4FD36B', 12, 0.9); m.disc(x, z, 1.2, 0.33, '#FFFFFF', 10, 0.9); }
      }
    } else if (tool === 'bulldoze') {
      this.setHint('Tap a block or building to remove it · drag to move the map · Undo brings blocks back.');
      $('bbCost').textContent = '';
      if (this.paint) for (const c of this.paint) { const x0 = c.gx * CELL - CELL / 2 + 0.7, z0 = c.gz * CELL + 0.7; m.flat([[x0, z0], [x0 + 8.6, z0], [x0 + 8.6, z0 + 8.6], [x0, z0 + 8.6]], 0.35, '#F06A55', 0.7); }
    } else if (B.kind === 'tap') {
      this.setHint(tool === 'ils' ? 'Tap near a runway end to install an ILS there.' : tool === 'papi' ? 'Tap near a runway end to light its approach (PAPI + approach lights).' : tool === 'pave' ? 'Tap the gravel runway to pave it.' : 'Tap something to remove it.');
      const gravelBlocks = (r) => (r.cellKeys || []).length;
      $('bbCost').textContent = tool === 'ils' || tool === 'papi' ? (S.testMode ? 'Free' : fmtMoney(B.cost)) : tool === 'pave' ? (S.testMode ? 'Free' : fmtMoney(S.objects.filter(o => o.type === 'runway' && o.gravel).reduce((a, r) => a + gravelBlocks(r) * B.cost, 0))) : '';
      if (tool === 'ils') for (const r of S.objects) if (r.type === 'runway') for (const E of rwyEnds(r)) if (!r.ils[E.key]) m.disc(E.thr.x, E.thr.z, 6, 0.2, '#B07EE8', 18, 0.5);
      if (tool === 'papi') for (const r of S.objects) if (r.type === 'runway') for (const E of rwyEnds(r)) if (!(r.apl && r.apl[E.key])) m.disc(E.thr.x, E.thr.z, 6, 0.2, '#F0C53A', 18, 0.55);
      if (tool === 'pave') for (const r of S.objects) if (r.type === 'runway' && r.gravel) for (const E of rwyEnds(r)) m.disc(E.thr.x, E.thr.z, 6, 0.2, '#7A8794', 18, 0.6);
    } else if (B.kind === 'draw') {
      if (!this.draw) { this.setHint(B.desc + ' Two fingers move the map.'); $('bbCost').textContent = S.testMode ? 'Free' : (tool === 'runway' ? '~$12,000 / 3,500 ft' : tool === 'taxiway' ? '$1,500 / 400 ft' : fmtMoney(B.cost)); }
      else {
        const pv = previewBuild(S, tool, this.draw);
        this.preview = pv;
        const col = pv.ok ? '#5BD15B' : '#F06A55';
        const w = tool === 'runway' ? B.w : tool === 'taxiway' ? B.w : standWidth(B.standSize);
        const a = this.draw.a, b = this.draw.b;
        m.strip(a.x, a.z, b.x, b.z, w, 0.25, col, 0.6);
        m.disc(a.x, a.z, w / 2, 0.26, col, 14, 0.6); m.disc(b.x, b.z, w / 2, 0.26, col, 14, 0.6);
        if (this.draw.snapA) m.disc(a.x, a.z, 1.2, 0.3, '#FFFFFF', 10, 1);
        let label = `${(pv.lenFt || 0).toLocaleString()} ft`;
        if (tool === 'runway' && pv.len > 1) { const h = compassOf(b.x - a.x, b.z - a.z); const n1 = rwyNum(h), n2 = rwyNum((h + 180) % 360); label = `RWY ${[n1, n2].sort().join('/')} · ` + label; }
        this.setHint(pv.ok ? (pv.why ? pv.why + ' · ' + label : label + ' · release to build') : `${pv.why}`, pv.ok ? 'good' : 'bad');
        $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(pv.cost || 0);
      }
    } else if (B.kind === 'place' && this.place) {
      const pv = previewBuild(S, tool, this.place);
      this.preview = pv;
      const b = { ...this.place, w: B.w, d: B.d };
      const col = pv.ok ? '#5BD15B' : '#F06A55';
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const p = toWorld(b, i * (B.w / 2 + 0.5), j * (B.d / 2 + 0.5)); return [p.x, p.z]; });
      m.flat(c, 0.3, col, 0.5);
      const L = terminalLayout(tool);
      if (L.lane) {
        const a = toWorld(b, L.lane.x0, L.lane.z), e = toWorld(b, L.lane.x1, L.lane.z);
        m.strip(a.x, a.z, e.x, e.z, 6, 0.25, '#ADA59C', 0.2);
        for (const g of L.gates) { const p1 = toWorld(b, g.lx, g.entryZ), p2 = toWorld(b, g.lx, g.parkZ); m.strip(p1.x, p1.z, p2.x, p2.z, standWidth(g.size), 0.22, '#C9C0B4', 0.2); }
      }
      let hint = pv.ok ? (pv.why || 'Drag to move · Rotate · Place') : pv.why;
      if (L.lane) {
        // update 12: rotate preview: say which way the gates face, and show the connector blocks the coach will lay
        const cy = this.cam.yawTarget, face = Math.sin(this.place.yaw) * Math.sin(cy) + Math.cos(this.place.yaw) * Math.cos(cy) > 0.2;
        const cp = pv.ok ? connectorPath(S, tool, this.place, 8) : null;
        if (cp) for (const c of cp) { const x = c.gx * CELL, z = c.gz * CELL + CELL / 2; m.flat([[x - 4.6, z - 4.6], [x + 4.6, z - 4.6], [x + 4.6, z + 4.6], [x - 4.6, z + 4.6]], 0.27, '#4FA8FF', 0.55); }
        if (pv.ok) hint = `${face ? '✈️ Gates face you' : '⚠ Gates face away: tap Rotate to see them'} · ${cp ? (cp.length ? `${cp.length} connector block${cp.length > 1 ? 's' : ''} (blue) join it to your taxiways` : 'already joined to your taxiways') : 'no short connector: you will lay taxiways'}`;
      }
      this.setHint(hint, pv.ok ? 'good' : 'bad');
      $('bbCost').textContent = S.testMode ? 'Free' : fmtMoney(B.cost);
      $('bbOk').classList.remove('hidden');
      $('bbOk').disabled = !pv.ok;
    }
    this.R.updateMesh(this.ghostMesh, m);
  }
  ghostItems() {
    if (this.mode === 'move' && this.S) {
      const out = [{ mesh: this.ghostMesh, m: ident(), shadow: false }], M = this.mv;
      if (M && M.type === 'b') {
        const ok = this.preview && this.preview.ok;
        if (!this._bm) this._bm = {};
        const mesh = this._bm[M.kind] || (this._bm[M.kind] = this.R.mesh(buildingMesh(M.kind)));
        out.push({ mesh, m: trs(M.x, 0.05, M.z, M.yaw), over: ok ? [0.45, 0.95, 0.45, 0.28] : [1, 0.35, 0.3, 0.45], shadow: false });
      }
      return out;
    }
    if (this.mode !== 'build' || !this.S) {
      if (this.tapFx && this.S) { const k = this.tapFx.t / 0.6; const m = this.tapMesh || (this.tapMesh = this.R.mesh((() => { const b = new MB(); for (let i = 0; i < 16; i++) { const a0 = i / 16 * Math.PI * 2, a1 = (i + 1) / 16 * Math.PI * 2; b.flat([[Math.cos(a0) * 1.4, Math.sin(a0) * 1.4], [Math.cos(a0) * 1.9, Math.sin(a0) * 1.9], [Math.cos(a1) * 1.9, Math.sin(a1) * 1.9], [Math.cos(a1) * 1.4, Math.sin(a1) * 1.4]], 0.2, '#FFFFFF', 1); } return b; })())); return [{ mesh: m, m: trs(this.tapFx.x, 0, this.tapFx.z, 0, 0, 0, 1.6 - k, 1, 1.6 - k), shadow: false }]; }
      return null;
    }
    const out = [{ mesh: this.ghostMesh, m: ident(), shadow: false }];
    const B = BUILD[this.tool];
    if (B && B.kind === 'place' && this.place) {
      const ok = this.preview && this.preview.ok;
      if (!this._bm) this._bm = {};
      const mesh = this._bm[this.tool] || (this._bm[this.tool] = this.R.mesh(buildingMesh(this.tool)));
      out.push({ mesh, m: trs(this.place.x, 0.05, this.place.z, this.place.yaw), over: ok ? [0.45, 0.95, 0.45, 0.28] : [1, 0.35, 0.3, 0.45], shadow: false });
    }
    return out;
  }
  commitDraw() {
    const d = this.draw; this.draw = null;
    if (!d) return;
    const len = Math.hypot(d.b.x - d.a.x, d.b.z - d.a.z);
    if (len < 3) { this.refreshPreview(); return; }
    const r = this.T.send({ type: 'build', tool: this.tool, a: d.a, b: d.b });
    if (!r.ok) this.ui.toast(r.why || 'Can’t build there', 'bad');
    this.refreshPreview();
  }
  commitPlace() {
    if (!this.place) return;
    const r = this.T.send({ type: 'build', tool: this.tool, x: this.place.x, z: this.place.z, yaw: this.place.yaw });
    if (!r.ok) { this.ui.toast(r.why || 'Can’t build there', 'bad'); return; }
    const tool = this.tool;
    this.ui.toast(`Built ${BUILD[tool].name}!`);
    const pl = this.place; this.place = { x: pl.x + 10, z: pl.z + 10, yaw: pl.yaw };
    this.exitBuild();
    this.cam.follow = false; this.cam.target = { x: pl.x, z: pl.z };   // update 28: keep the new building in view while the zoom eases back
    // update 28: a terminal that can't reach the taxiways yet says so at once, with a one-tap fix
    const t = r.id && objById(this.S, r.id);
    if (t && terminalLayout(tool).lane) { this._dcKey = null; const g = this.disconnected(); if (this.S.objects.some(o => o.parent === t.id && o.type === 'stand' && g.includes(o.id))) this.ui.toast('⚠ No taxi route to the new gates yet. Tap here to 🛣️ Connect to taxiway', 'imp', () => this.connectTerminal(t)); }
    else if (t && BUILD[tool] && tool === 'diner') this.dinerRoadNote(t);
  }
  buildTap(g, sx, sy) {
    const S = this.S, tool = this.tool;
    if (tool === 'land') { const i = parcelAt(g.x, g.z); if (i >= 0) this.ui.showParcel(i); return; }
    const B = BUILD[tool];
    if (B.kind === 'place') { this.place = this.snapPlace(g.x, g.z, this.place ? this.place.yaw : Math.PI); this.refreshPreview(); return; }
    if (tool === 'pave') {
      let best = null, bd = 30;
      for (const r of S.objects) if (r.type === 'runway') { const d = distToSeg(g, r.a, r.b); if (d < bd) { bd = d; best = r; } }
      if (!best) return this.ui.toast('Tap the runway', 'bad');
      const res = this.T.send({ type: 'pave', rid: best.id });
      this.ui.toast(res.ok ? `RWY ${rwyName(best)} paved: landing fees +25%` : res.why, res.ok ? 'lvl' : 'bad');
      this.refreshPreview();
      return;
    }
    if (tool === 'ils' || tool === 'papi') {
      let best = null, bd = 28;
      for (const r of S.objects) if (r.type === 'runway') for (const E of rwyEnds(r)) { const d = Math.hypot(E.thr.x - g.x, E.thr.z - g.z); if (d < bd) { bd = d; best = { r, E }; } }
      if (!best) return this.ui.toast('Tap closer to a runway end', 'bad');
      const res = this.T.send({ type: tool, rid: best.r.id, end: best.E.key });
      this.ui.toast(res.ok ? (tool === 'ils' ? `ILS installed on RWY ${best.E.num}` : `PAPI + approach lights on RWY ${best.E.num}`) : res.why, res.ok ? '' : 'bad');
      this.refreshPreview();
      return;
    }
  }
  bulldozeObject(g, sx, sy) {
    const S = this.S;
    {
      const ent = this.pickEntity(sx, sy);
      let target = ent && ent.kind === 'building' ? ent.obj : null;
      if (!target) {
        let bd = 6;
        for (const o of S.objects) if (o.type !== 'building' && o.parent) { const d = distToSeg(g, o.a, o.b); const w = o.type === 'stand' ? standWidth(o.size) / 2 : o.w / 2; if (d < Math.max(bd, w) && d < w + 1.5) { bd = d; target = o; } }
      }
      if (!target) return this.ui.toast('Nothing to remove there', 'bad');
      const real = target.parent ? objById(S, target.parent) : target;
      const nm = real.type === 'building' ? BUILD[real.kind].name : real.type === 'runway' ? 'runway ' + rwyName(real) : real.type === 'stand' ? (real.label || 'stand') : 'taxiway';
      this.sel = real.id;
      this.ui.confirm(`Remove ${nm}?`, real.starter ? 'This is part of the starter field.' : (real.type === 'building' && BUILD[real.kind].gates ? 'Its gates and apron lane go too.' : ''), 'Remove', () => {
        const r = this.T.send({ type: 'remove', id: real.id });
        this.sel = null;
        this.ui.toast(r.ok ? `Removed ${nm}` : r.why, r.ok ? '' : 'bad');
      }, () => { this.sel = null; });
    }
  }
  focusOn(x, z) { this.cam.follow = false; this.cam.target = { x, z }; }

  // ------------------------------------------------------------ update 32: Build mode (move existing things, free)
  // Tap (or press and drag) a building, a runway / taxiway / stand / concrete / road square or a parking lot to pick it up.
  // Drag it (it snaps to the grid like new construction), Rotate buildings, then Move here (or Cancel). The host's sim checks
  // the same placement rules as building it new (moveBuilding / moveBlock), so co-op, saves and Undo all go through commands.
  enterMove() {
    this.ui.closeSheet();
    this.mode = 'move'; this.mv = null; this.sel = null; this.preview = null; this.tool = null;
    document.body.classList.add('building', 'moving');
    $('buildBar').classList.remove('hidden');
    $('bbName').textContent = '✋ Build mode · Move';
    for (const id of ['bbSnap', 'bbBest', 'bbWidth']) $(id).classList.add('hidden');
    $('bbUndo').classList.remove('hidden');
    this.cam.follow = false;
    if (this._preBuildZoom == null) this._preBuildZoom = this.cam.zoom;
    if (this.cam.zoom < 60) this._zoomTo = 80;
    this.refreshMove();
  }
  exitMove() {
    this.mode = 'play'; this.mv = null; this.preview = null; this.sel = null;
    if (this._preBuildZoom != null) this._zoomTo = this._preBuildZoom; this._preBuildZoom = null;
    document.body.classList.remove('building', 'moving');
    $('buildBar').classList.add('hidden'); $('bbCancel').classList.add('hidden'); $('bbOk').classList.add('hidden'); $('bbOk').disabled = false;
    this.R.updateMesh(this.ghostMesh, new MB());
  }
  doneMove() {
    const M = this.mv;
    if (M && this.moveChanged() && this.preview && this.preview.ok) {
      this.ui.confirm('Move it here?', 'You picked something up but haven’t confirmed the move.', 'Move here', () => { this.moveConfirm(); this.exitMove(); }, () => this.exitMove());
      return;
    }
    this.exitMove();
  }
  // what's under a ground point: a building first, then a pavement / road / lot block
  movePick(g, sx, sy) {
    const S = this.S;
    let b = null;
    if (sx !== undefined) { const ent = this.pickEntity(sx, sy); if (ent && ent.kind === 'building') b = ent.obj; }
    if (!b) b = S.objects.find(o => o.type === 'building' && inOBB(g, obbOf(o), 0.5));
    if (b) { const o = b.parent ? objById(S, b.parent) : b; return { type: 'b', id: o.id, kind: o.kind, x: o.x, z: o.z, yaw: o.yaw, from: { x: o.x, z: o.z, yaw: o.yaw } }; }
    const c = cellAt(g.x, g.z), blk = occMap(S).get(ckey(c.gx, c.gz));
    if (blk) return { type: 'k', id: blk.id, blk, off: { gx: c.gx - blk.gx, gz: c.gz - blk.gz }, at: { gx: blk.gx, gz: blk.gz }, from: { gx: blk.gx, gz: blk.gz } };
    return null;
  }
  moveSelect(M) {
    const S = this.S;
    if (M && M.type === 'b') { const why = buildingBusy(S, objById(S, M.id)); if (why) { this.ui.toast(`Can’t move the ${BUILD[M.kind].name} right now: ${why}`, 'bad'); return false; } }
    this.mv = M; this.sel = M ? M.id : null;
    if (M && navigator.vibrate) try { navigator.vibrate(20); } catch (e) { }
    this.refreshMove();
    return true;
  }
  moveChanged() { const M = this.mv; if (!M) return false; return M.type === 'b' ? (Math.abs(M.x - M.from.x) > 0.01 || Math.abs(M.z - M.from.z) > 0.01 || Math.abs(M.yaw - M.from.yaw) > 0.01) : (M.at.gx !== M.from.gx || M.at.gz !== M.from.gz); }
  moveDown(e) {
    const G = this.gesture, g = this.ground(e), M = this.mv;
    // press on the picked-up thing (or anything, when nothing is picked up) and drag it; elsewhere the finger pans the map
    let hit = false;
    if (M && M.type === 'b') { const B = BUILD[M.kind]; hit = inOBB(g, { x: M.x, z: M.z, yaw: M.yaw, hw: B.w / 2, hd: B.d / 2 }, 6); }
    else if (M && M.type === 'k') { const c = cellAt(g.x, g.z); hit = blockCells({ ...M.blk, gx: M.at.gx, gz: M.at.gz }).some(q => Math.abs(q.gx - c.gx) <= 1 && Math.abs(q.gz - c.gz) <= 1); }
    else { const P = this.movePick(g); if (P) { if (!this.moveSelect(P)) return; hit = true; G.fresh = true; } }
    if (!hit) return;
    G.type = 'mvdrag'; G.moved = false;
    const N = this.mv;
    if (N.type === 'b') G.off = { x: N.x - g.x, z: N.z - g.z };
    else { const c = cellAt(g.x, g.z); G.off = { gx: c.gx - N.at.gx, gz: c.gz - N.at.gz }; }
  }
  moveDrag(e, G) {
    const M = this.mv; if (!M) return;
    const g = this.ground(e);
    if (M.type === 'b') {
      const L = terminalLayout(M.kind).lane, p = snapBuilding(M.kind, g.x + G.off.x, g.z + G.off.z, M.yaw, L ? L.z : null);
      if (Math.abs(p.x - M.x) > 0.01 || Math.abs(p.z - M.z) > 0.01) { M.x = p.x; M.z = p.z; this.refreshMove(); }
    } else {
      const c = cellAt(g.x, g.z), at = { gx: c.gx - G.off.gx, gz: c.gz - G.off.gz };
      if (at.gx !== M.at.gx || at.gz !== M.at.gz) { M.at = at; this.refreshMove(); }
    }
  }
  moveTap(g, sx, sy) {
    const M = this.mv;
    if (!M || !this.moveChanged()) {   // nothing picked up yet (or not moved yet): a tap picks up what's there
      const P = this.movePick(g, sx, sy);
      if (P && (!M || P.id !== M.id)) { this.moveSelect(P); return; }
      if (!M) { this.ui.toast('Tap a building, runway, taxiway, ramp, concrete, lot or road to pick it up'); return; }
    }
    // already holding something: a tap puts the ghost there
    if (M.type === 'b') { const L = terminalLayout(M.kind).lane, p = snapBuilding(M.kind, g.x, g.z, M.yaw, L ? L.z : null); M.x = p.x; M.z = p.z; }
    else { const c = cellAt(g.x, g.z); M.at = { gx: c.gx - (M.off ? M.off.gx : 0), gz: c.gz - (M.off ? M.off.gz : 0) }; }
    this.refreshMove();
  }
  moveRotate() {
    const M = this.mv; if (!M || M.type !== 'b') return;
    const L = terminalLayout(M.kind).lane, p = snapBuilding(M.kind, M.x, M.z, M.yaw + Math.PI / 2, L ? L.z : null);
    M.x = p.x; M.z = p.z; M.yaw = ((p.yaw ?? (M.yaw + Math.PI / 2)) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    this.refreshMove();
  }
  moveCancel() { this.mv = null; this.sel = null; this.refreshMove(); }
  moveConfirm() {
    const M = this.mv; if (!M) return;
    if (!this.moveChanged()) { this.ui.toast('Drag it somewhere new first (or Cancel)'); return; }
    this._dcKey = null; const before = new Set(this.disconnected());
    const r = M.type === 'b' ? this.T.send({ type: 'moveBuilding', id: M.id, x: M.x, z: M.z, yaw: M.yaw }) : this.T.send({ type: 'moveBlock', id: M.id, gx: M.at.gx, gz: M.at.gz });
    if (!r.ok) { this.ui.toast(r.why || 'Can’t move it there', 'bad'); this.refreshMove(); return; }
    const nm = M.type === 'b' ? BUILD[M.kind].name : (BUILD[blockTool(M.blk)] || { name: 'Block' }).name;
    this._dcKey = null; const lost = this.disconnected().filter(id => !before.has(id));
    this.ui.toast(lost.length ? `Moved the ${nm}. ⚠ ${lost.length} stand${lost.length > 1 ? 's' : ''} now ${lost.length > 1 ? 'have' : 'has'} no taxi route (Undo puts it back)` : `Moved the ${nm} ✓`, lost.length ? 'imp' : '');
    this.mv = null; this.sel = null;
    this.refreshMove();
  }
  refreshMove() {
    const S = this.S, M = this.mv, m = new MB();
    this.preview = null;
    const sq = (gx, gz, col, a = 0.7, y = 0.35) => { const x0 = gx * CELL - CELL / 2 + 0.7, z0 = gz * CELL + 0.7, x1 = x0 + CELL - 1.4, z1 = z0 + CELL - 1.4; m.flat([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y, col, a); };
    $('bbRot').classList.toggle('hidden', !(M && M.type === 'b'));
    $('bbCancel').classList.toggle('hidden', !M); $('bbCancel').textContent = 'Cancel';
    $('bbOk').classList.toggle('hidden', !M); $('bbOk').textContent = 'Move here';
    $('bbDone').textContent = 'Exit';
    $('bbCost').textContent = M ? 'Free' : '';
    if (!M) {
      this.setHint('Tap a building, runway or taxiway square, ramp, concrete, lot or road to pick it up · drag to move the map', '');
      $('bbOk').disabled = true;
    } else if (M.type === 'b') {
      const B = BUILD[M.kind], o = objById(S, M.id);
      if (!o) { this.mv = null; return this.refreshMove(); }
      const changed = this.moveChanged();
      const pv = changed ? previewBuild(S, M.kind, { x: M.x, z: M.z, yaw: M.yaw }, { ignore: M.id }) : { ok: false, why: '' };
      this.preview = pv;
      // the old spot (blue outline) and the new one (green / red)
      const fp = (b, w, d, col, a, y) => { const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const p = toWorld(b, i * (w / 2 + 0.5), j * (d / 2 + 0.5)); return [p.x, p.z]; }); m.flat(c, y, col, a); };
      fp(M.from, B.w, B.d, '#3D8CD9', 0.35, 0.28);
      if (changed) {
        fp(M, B.w, B.d, pv.ok ? '#5BD15B' : '#F06A55', 0.5, 0.3);
        const L = terminalLayout(M.kind);
        if (L.lane) {
          const a = toWorld(M, L.lane.x0, L.lane.z), e = toWorld(M, L.lane.x1, L.lane.z);
          m.strip(a.x, a.z, e.x, e.z, 6, 0.25, '#ADA59C', 0.25);
          for (const gt of L.gates) { const p1 = toWorld(M, gt.lx, gt.entryZ), p2 = toWorld(M, gt.lx, gt.parkZ); m.strip(p1.x, p1.z, p2.x, p2.z, standWidth(gt.size), 0.22, '#C9C0B4', 0.25); }
        }
      }
      this.setHint(!changed ? `${B.icon} ${B.name} picked up · drag it (or tap where it should go)${' · Rotate turns it'}` : pv.ok ? `${B.name}: Move here to confirm · free` : pv.why, !changed ? '' : pv.ok ? 'good' : 'bad');
      $('bbOk').disabled = !(changed && pv.ok);
    } else {
      const blk = S.blocks.find(b => b.id === M.id);
      if (!blk) { this.mv = null; return this.refreshMove(); }
      M.blk = blk;
      const tool = blockTool(blk), B = BUILD[tool] || { name: 'Block', icon: '⬜' }, changed = this.moveChanged();
      for (const c of blockCells(blk)) sq(c.gx, c.gz, '#3D8CD9', 0.45, 0.33);
      if (changed) {
        const pv = previewBlocks(S, tool, [M.at], { ignore: blk.id, wd: blk.wd || 2 });
        this.preview = pv;
        for (const c of pv.cells) for (const cc of blockCells(c)) sq(cc.gx, cc.gz, c.ok && pv.ok ? '#5BD15B' : c.ok ? '#F0B44A' : '#F06A55');
        if (!pv.cells.length) for (const c of blockCells({ ...blk, gx: M.at.gx, gz: M.at.gz })) sq(c.gx, c.gz, '#F06A55');
        this.setHint(pv.ok ? `${B.name}: Move here to confirm · free` : pv.why || 'Can’t go there', pv.ok ? 'good' : 'bad');
        $('bbOk').disabled = !pv.ok;
      } else {
        this.setHint(`${B.icon} ${B.name} square picked up · drag it (or tap where it should go)`, '');
        $('bbOk').disabled = true;
      }
    }
    this.R.updateMesh(this.ghostMesh, m);
  }
}

export function pinPos(S, pin) {
  if (pin.type === 'vehicle') { const v = S.vehicles.find(v => v.id === pin.id); return v ? { x: v.x, y: 4.5, z: v.z } : null; }
  if (pin.type === 'parcel') { const R = parcelRect(pin.id); return { x: (R.x0 + R.x1) / 2, y: 3, z: (R.z0 + R.z1) / 2 }; }
  const o = objById(S, pin.id);
  if (!o) return null;
  if (o.type === 'building') return { x: o.x, y: 12, z: o.z };
  if (o.a) return { x: (o.a.x + o.b.x) / 2, y: 2, z: (o.a.z + o.b.z) / 2 };
  return null;
}
export function phaseName(f) {
  return ({ inbound: 'inbound', holding: 'holding', approach: 'on approach', rollout: 'landing', taxiIn: 'taxiing in', parked: 'parked', pushback: 'pushing back', taxiOut: 'taxiing out', deice: 'being de-iced', holdShort: 'waiting for the runway', lineup: 'lining up', takeoff: 'taking off', divert: 'diverting' })[f.phase] || f.phase;
}

try { window.game = new Game(); } catch (e) { console.error(e); }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
