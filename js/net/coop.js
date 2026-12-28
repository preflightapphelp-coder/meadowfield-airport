// Update 5 + 23b: live two-phone co-op over Supabase Realtime Broadcast, with cloud saves and automatic host handoff.
//
// Seats: every player has a permanent slot ('A' = creator, 'B' = joiner) in a room. Either seat can be the HOST
// (runs the real airport, applies both players' commands, saves it to the cloud) or the GUEST (live copy, sends commands).
// The Rooms manager below decides who is host when a room is opened, hands the airport over when the host leaves
// and makes the host step down when its partner is already hosting.
//
// Messages on channel meadowfield:<ROOM>   (hs = host's slot, r = revision)
//   anyone -> all : probe {slot}                         "is a host around?"
//   guest  -> host: hello {gid,slot,name,gz,av} · cmd {gid,slot,seq,cmd,pose} · pose {gid,t,p} · bye {gid}
//   host   -> all : host_here {hs,r,n} · snap {gid,hs,r,k,first,z|j} · m {hs,r,t,s,k,f,v,a,e,lock}
//                   handoff {hs,r,k,z|j}  (host is leaving: the guest becomes host at once) · res {gid,seq,why} · full {gid}
import { LocalTransport, readMeta, writeMeta } from './local.js';
import { apply } from '../sim/commands.js';
import { setOnline, replicaTick, vehicleAttached } from '../sim/sim.js';
import { Channel, pack, unpack, canZip, makeRoom, cleanRoom } from './realtime.js';
import { getRoom, saveRoom } from './cloud.js';
import { cleanAv, avKey } from '../sim/avatar.js';

const MOTION_HZ = 5, INTERP_MS = 300, GUEST_TIMEOUT = 9000;
const HOST_LOST_MS = 3500, HOST_SILENCE_MS = 5500, HOST_SILENCE_OFFLINE_MS = 15000, PROBE_MS = 1400;
const CLOUD_DEBOUNCE = 2.5, CLOUD_MAXWAIT = 8, CLOUD_EVERY = 20;
const r2 = (x) => Math.round((x || 0) * 100) / 100, r3 = (x) => Math.round((x || 0) * 1000) / 1000;
const now = () => performance.now();
const LOCAL_ONLY = new Set(['input', 'walkTo']);
const NOT_MEANINGFUL = new Set(['input', 'walkTo', 'speed']);
export const otherSlot = (s) => (s === 'A' ? 'B' : 'A');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HOST_EVENTS = new Set(['host_here', 'm', 'snap']);   // proof that someone is hosting (a handoff is a leave notice, not a claim)

function angLerp(a, b, t) { let d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return a + d * t; }
function events(S) { if (!S._events) Object.defineProperty(S, '_events', { value: [], writable: true, enumerable: false }); return S._events; }

// keeps a few timestamped samples per entity and returns the pose at a past moment
class Interp {
  constructor() { this.m = new Map(); this.off = null; }
  clock(remoteT) { const o = now() - remoteT; this.off = this.off === null ? o : Math.min(o, this.off + 4); }
  push(id, t, d) { let a = this.m.get(id); if (!a) this.m.set(id, a = []); if (a.length && t <= a[a.length - 1].t) return; a.push({ t, d }); if (a.length > 6) a.shift(); }
  at(id) {
    const a = this.m.get(id); if (!a || !a.length) return null;
    const t = now() - this.off - INTERP_MS;
    if (t <= a[0].t) return a[0].d;
    for (let i = a.length - 1; i > 0; i--) {
      const p = a[i - 1], q = a[i];
      if (t >= p.t && t <= q.t) { const k = (t - p.t) / Math.max(1, q.t - p.t); return { p: p.d, q: q.d, k }; }
    }
    return a[a.length - 1].d;
  }
  drop(id) { this.m.delete(id); }
  clear() { this.m.clear(); }
}
// sample -> numbers; angles at given indices lerp the short way round
function mix(s, angles) {
  if (!s || !s.p) return s;
  const out = s.q.slice();
  for (let i = 0; i < out.length; i++) if (typeof s.p[i] === 'number' && typeof s.q[i] === 'number') out[i] = angles.includes(i) ? angLerp(s.p[i], s.q[i], s.k) : s.p[i] + (s.q[i] - s.p[i]) * s.k;
  return out;
}

function guestId() {
  try { let g = localStorage.getItem('mf:gid'); if (!g) { g = makeRoom() + makeRoom(); localStorage.setItem('mf:gid', g); } return g; }
  catch (e) { return makeRoom() + makeRoom(); }
}

// ================================================================== host
const CREW_SIG = (S) => Object.keys(S.crews).map(k => S.crews[k] || 0).join('.');   // update 28: hired workers show up on the guest's field at once
export class HostTransport extends LocalTransport {
  constructor() {
    super(); this.net = null; this.guest = null; this.onNet = () => { }; this.netState = 'off'; this.poses = new Interp();
    this.rev = 0; this.away = false; this.mgr = null; this.touched = false;
    this.cloudDue = null; this.cloudFirst = 0; this.cloudT = 0; this.saving = false; this.again = false; this.csig = ''; this.csigT = 0;
    this.probeCb = null; this.rivalAt = 0;
  }
  get oth() { return otherSlot(this.me); }
  get hosting() { return !!this.net; }
  get partnerHere() { return !!(this.guest && !this.guest.gone); }
  hostInfo() { const S = this.S; return { hs: this.me, r: this.rev, n: S && S.players[this.me] ? S.players[this.me].name : '' }; }

  create(...a) { this.disconnect(); this.rev = 0; this.touched = false; return super.create(...a); }
  open(code, slot, name) { this.disconnect(); const r = super.open(code, slot, name); if (r && this.S) { this.rev = this.S.rev || 0; this.touched = false; } return r; }
  switchSlot(slot, name) { if (this.partnerHere || this.net) return { lastSeen: Date.now(), firstJoin: false }; return super.switchSlot(slot, name); }

  // ---- room life cycle
  startHosting() {   // share this airport: gives it a room code, saves it to the cloud and waits for a partner
    if (!this.S) return null;
    if (this.me !== 'A' && !this.net) super.switchSlot('A');
    if (!this.S.room) { this.S.room = makeRoom(); this.persist(true); }
    if (!this.net) this.connect();
    this.touched = true; this.cloudSave();
    return this.S.room;
  }
  stopHosting() {   // stop playing together on this phone; the room and its cloud save stay (the code still works)
    this.leaveRoom();
    this.onNet('status', 'off');
  }
  connect() {
    this.disconnect();
    this.attachNet(new Channel(this.S.room, () => { }, () => { }), this.rev);
  }
  // take over an open Realtime channel (a fresh one from the room manager, or the guest's when it is promoted)
  attachNet(ch, rev) {
    this.net = ch; this.rev = Math.max(this.rev || 0, rev || 0); this.away = false; this.guest = null; this.poses.clear();
    this.netState = ch.joined ? 'joined' : (ch.state || 'connecting');
    ch.onMsg = (ev, m) => this.onMsg(ev, m);
    ch.onStatus = (s) => { this.netState = s; this.onNet('status', s); if (s === 'joined' && !this.away) this.net.send('host_here', this.hostInfo()); };
    if (ch.joined && this.S) ch.send('host_here', this.hostInfo());
  }
  // live replica from a guest becoming host: no offline catch-up, it is already current
  takeOver(S, slot) {
    this.S = S; this.me = slot;
    setOnline(S, otherSlot(slot), false); setOnline(S, slot, true);
    S.lastTick = Date.now(); this.touched = true; this.persist(true);
  }
  detachNet() { const n = this.net; this.net = null; this.guest = null; this.netState = 'off'; this.poses.clear(); return n; }
  disconnect() {
    if (this.net) { const n = this.net; if (this.away) setTimeout(() => { try { n.close(); } catch (e) { } }, 700); else n.close(); this.net = null; }   // an away host is still sending its handoff
    if (this.guest && !this.guest.gone && this.S) setOnline(this.S, this.oth, false);
    this.guest = null; this.netState = 'off'; this.poses.clear(); this.cloudDue = null;
  }
  leaveRoom() {   // hand the airport over to a connected partner, save to the cloud, then drop the channel
    if (this.net && !this.away) this.goAway();
    const n = this.net;
    setTimeout(() => { try { n && n.close(); } catch (e) { } }, 700);
    this.net = null; this.guest = null; this.netState = 'off'; this.poses.clear();
  }

  // ---- messages
  onMsg(ev, m) {
    const S = this.S; if (!S) return;
    m = m || {};
    if (this.probeCb && m.hs && m.hs !== this.me && HOST_EVENTS.has(ev)) { this.probeCb(m, ev); return; }
    if (this.away) return;   // a backgrounded host stays quiet: its partner has taken over
    if (m.hs && m.hs !== this.me && HOST_EVENTS.has(ev)) { this.rival(m); return; }
    if (ev === 'probe') { if (this.net) this.net.send('host_here', this.hostInfo()); return; }
    const G = this.guest;
    if (ev === 'hello') {
      if (m.slot !== this.oth) { this.net.send('full', { gid: m.gid }); return; }   // that seat is already mine
      if (G && G.gid !== m.gid && !G.gone && now() - G.last < GUEST_TIMEOUT) { this.net.send('full', { gid: m.gid }); return; }
      const back = G && G.gid === m.gid;
      const was = back && !G.gone;
      const o = this.oth;
      this.guest = { gid: m.gid, name: String(m.name || 'Partner').slice(0, 16), gz: !!m.gz && canZip, last: now(), ack: back ? G.ack : 0, gone: false };
      const p = S.players[o];
      if (!p.name || m.name) p.name = this.guest.name;
      if (m.av) p.av = cleanAv(m.av, o);   // update 13: the guest's look rides along with hello
      const first = !p.joined; p.joined = true;
      setOnline(S, o, true);
      p.input = null; p.target = null;
      this.poses.drop(o);
      this.persist(true);
      this.sendSnap(first);
      this.cloudMark();
      if (!was) this.onNet('joined', this.guest.name);
      return;
    }
    if (!G || m.gid !== G.gid) return;
    if (ev === 'bye') { if (!G.gone) this.guestLeft(); return; }
    if (G.gone) { if (ev === 'pose' || ev === 'cmd') this.net.send('host_here', this.hostInfo()); return; }   // it will say hello again
    G.last = now();
    if (ev === 'pose') { this.takePose(m.t, m.p); return; }
    if (ev === 'cmd') {
      if (!(m.seq > G.ack)) return;
      G.ack = m.seq;
      if (m.pose) this.takePose(m.t, m.pose, true);
      const r = apply(S, this.oth, m.cmd || {});
      if (!r.ok) this.net.send('res', { gid: G.gid, seq: m.seq, why: r.why || 'That didn’t work on the host' });
      this.dirty = true; this.snapDue = Math.min(this.snapDue ?? 1, 0.05);
      if (!NOT_MEANINGFUL.has((m.cmd || {}).type)) this.cloudMark();
    }
  }
  // two phones both think they host: the higher revision wins, seat A wins a tie. The loser steps down and syncs from the winner.
  rival(m) {
    const theirs = m.r || 0;
    const theyWin = theirs > this.rev || (theirs === this.rev && m.hs === 'A');
    if (theyWin) { this.mgr && this.mgr.stepDown(this, m); return; }
    if (now() - this.rivalAt > 1000 && this.net) { this.rivalAt = now(); this.net.send('host_here', this.hostInfo()); }
  }
  takePose(t, p, snap) {
    if (!Array.isArray(p)) return;
    const o = this.oth;
    this.poses.clock(t);
    if (snap) { this.poses.drop(o); this.applyOther(p); }
    this.poses.push(o, t, p);
  }
  applyOther(d) {
    const S = this.S, p = S.players[this.oth];
    if (!d || !p.online) return;
    p.x = d[0]; p.z = d[1]; p.yaw = d[2]; p.moving = !!d[3];
    p.walked = Math.max(p.walked || 0, d[9] || 0); p.drove = Math.max(p.drove || 0, d[10] || 0);
    if (p.vehicle && d[4] === p.vehicle) {
      const v = S.vehicles.find(v => v.id === p.vehicle);
      if (v && !vehicleAttached(S, v)) { v.x = d[5]; v.z = d[6]; v.yaw = d[7]; v.spd = d[8]; }
    }
  }
  guestLeft(quiet) {
    const G = this.guest; if (!G || G.gone) return;
    G.gone = true;
    if (this.S) { setOnline(this.S, this.oth, false); this.persist(true); }
    this.poses.drop(this.oth);
    this.cloudMark();
    if (!quiet) this.onNet('left', G.name);
  }

  // ---- cloud saves (update 23b)
  send(cmd) {
    const r = super.send(cmd);
    if (r && r.ok && !NOT_MEANINGFUL.has(cmd.type)) this.cloudMark();
    return r;
  }
  cloudMark() {   // a meaningful change: save to the cloud shortly (debounced, but never later than CLOUD_MAXWAIT)
    this.touched = true;
    if (!this.net || !this.S || !this.S.room || this.away) return;
    if (this.cloudDue === null) { this.cloudDue = CLOUD_DEBOUNCE; this.cloudFirst = now(); }
    else if (now() - this.cloudFirst < CLOUD_MAXWAIT * 1000) this.cloudDue = CLOUD_DEBOUNCE;
  }
  async cloudSave(keepalive) {
    const S = this.S; if (!S || !S.room) return null;
    if (this.saving) { this.again = true; return null; }
    this.saving = true; this.cloudDue = null; this.cloudT = 0;
    this.rev++; S.rev = this.rev;
    const sent = this.rev;
    let r = null;
    try { r = await saveRoom(S.room, S, sent, this.me, { keepalive: !!keepalive }); } catch (e) { r = null; }
    this.saving = false;
    this.lastCloud = r;
    if (r && r.saved === false) {   // somebody saved a newer revision: jump past it (or, if we have not played yet, take theirs)
      this.rev = Math.max(this.rev, r.rev || 0) + 1;
      if (!this.touched && this.mgr) this.mgr.adoptCloud(this); else this.cloudDue = 0.5;
    } else if (!r) { this.cloudDue = 8; }   // offline: try again soon
    if (this.again) { this.again = false; if (this.cloudDue === null || this.cloudDue > 0.3) this.cloudDue = 0.3; }
    this.onNet('cloud', r);
    return r;
  }
  cloudTick(dt) {
    const S = this.S;
    if (!this.net || !S || !S.room || this.away) return;
    this.csigT -= dt;
    if (this.csigT <= 0) {   // changes that do not come from a command: level-ups, a new day, crews, looks
      this.csigT = 1;
      const sig = [S.level, S.goals && S.goals.day, S.crews ? Object.values(S.crews).join(',') : '', avKey(S.players.A.av), avKey(S.players.B.av), S.objects.length, S.name].join('|');
      if (this.csig && sig !== this.csig) this.cloudMark();
      this.csig = sig;
    }
    this.cloudT += dt;
    if (this.cloudDue !== null) { this.cloudDue -= dt; if (this.cloudDue <= 0) this.cloudSave(); }
    else if (this.cloudT >= CLOUD_EVERY) this.cloudSave();
  }

  update(dt) {
    const S = this.S; if (!S) return;
    const o = this.oth;
    const live = this.partnerHere;
    if (live) { S.players[o].input = null; S.players[o].target = null; }
    super.update(dt);
    if (!this.net) return;
    this.cloudTick(dt);
    const G = this.guest;
    if (live) {
      const s = this.poses.at(o); if (s) this.applyOther(mix(s, [2, 7]));
      if (now() - G.last > GUEST_TIMEOUT) this.guestLeft();
    }
    // copy this frame's events (the HUD drains them right after) so the partner gets the same toasts
    this.outEv = (this.outEv || []).concat((S._events || []).map(e => JSON.parse(JSON.stringify(e))));
    if (this.outEv.length > 30) this.outEv = this.outEv.slice(-30);
    if (!this.partnerHere || this.away) { this.outEv = []; return; }
    this.motionT = (this.motionT || 0) - dt;
    if (this.motionT <= 0) { this.motionT = 1 / MOTION_HZ; this.sendMotion(); }
    // full snapshot when something structural changed, else every 4 s (wallet, XP, weather, clock)
    const sig = this.sig();
    this.snapDue = (this.snapDue ?? 4) - dt;
    if (sig !== this.lastSig) this.snapDue = Math.min(this.snapDue, Math.max(0, 0.8 - (now() - (this.lastSnapAt || 0)) / 1000));   // update 34: at most ~1 structural snapshot per 0.8 s (was 0.4) to save battery and data
    if (this.snapDue <= 0) this.sendSnap(false);
  }
  sig() {
    const S = this.S;
    return [S.ver.layout, S.ver.land, S.feed.length, S.ls ? S.ls.cars.length + ':' + S.ls.nid : '', S.notes.length, S.level, S.speed, S.testMode, S.players.A.vehicle, S.players.B.vehicle, S.players.A.inside, S.players.B.inside, S.players.A.fuelJob ? S.players.A.fuelJob.fid : '', S.players.B.fuelJob ? S.players.B.fuelJob.fid : '', S.inside ? S.inside.nid + ':' + (S.inside.ver || 0) + ':' + S.inside.tasks.length + ':' + S.inside.slots : '', S.crews ? (S.crews.agent || 0) + ':' + (S.crews.screener || 0) + ':' + (S.crews.mech || 0) : '', S.mx ? S.mx.n : '', S.players.A.mxJob ? S.players.A.mxJob.fid : '', S.players.B.mxJob ? S.players.B.mxJob.fid : '',   // update 25: the mechanic's walks and hands-on inspections
      S.players.A.outfit, S.players.B.outfit, avKey(S.players.A.av), avKey(S.players.B.av),   // (update 26: these four were stuck inside the comment above since update 25)
      S.u26 ? S.u26.saved + ':' + S.u26.frost + ':' + S.u26.cancels : '',   // update 26: de-icing saves, frost delays, cancellations
      S.flights.map(f => f.id + f.phase + (f.fueled ? 1 : 0) + (f.bags ? 1 : 0) + (f.req ? 1 : 0) + (f.cleared ? 1 : 0) + (f.mx ? (f.mx.done ? 'M' : 'm') : '') + (f.dz ? f.dz.st : '')).join(','), S.vehicles.map(v => v.id + (v.driver || '') + (v.crew ? v.crew.st : '')).join(','), S.crews ? CREW_SIG(S) : '', S.intro ? JSON.stringify([S.intro.step, S.intro.fix, S.intro.fid]) : ''].join('|');
  }
  sendMotion() {
    if (this.away) return;
    const S = this.S, H = S.players[this.me], O = S.players[this.oth];
    const bv = O.vehicle && S.vehicles.find(v => v.id === O.vehicle);
    const m = {
      hs: this.me, r: this.rev,
      t: now(), s: S.simTime, k: this.guest.ack,
      f: S.flights.map(f => [f.id, r2(f.x), r2(f.y), r2(f.z), r3(f.yaw), r3(f.pitch), r3(f.roll), r2(f.spd)]),
      v: S.vehicles.map(v => [v.id, r2(v.x), r2(v.z), r3(v.yaw), r2(v.spd)]),
      a: [r2(H.x), r2(H.z), r3(H.yaw), H.moving ? 1 : 0],
      e: this.outEv, lock: bv && vehicleAttached(S, bv) ? 1 : 0,
    };
    this.outEv = [];
    this.net.send('m', m);
  }
  async sendSnap(first) {
    const G = this.guest; if (!G || !this.net || this.away) return;
    this.snapDue = 4; this.lastSig = this.sig(); this.lastSnapAt = now();
    if (this.packing) { this.snapAgain = true; return; }
    this.packing = true;
    try {
      this.S.rev = this.rev;
      const body = await pack(this.S, G.gz);
      if (this.net && this.guest === G && !this.away) this.net.send('snap', { gid: G.gid, hs: this.me, r: this.rev, k: G.ack, first: !!first, ...body });
    } catch (e) { console.warn('snapshot failed', e); }
    this.packing = false;
    if (this.snapAgain) { this.snapAgain = false; this.sendSnap(false); }
  }

  // ---- leaving, backgrounding, returning
  goAway() {
    const S = this.S; if (!S) return;
    if (this.away) return;
    super.goAway();
    if (this.net) {
      this.away = true;
      if (S.room) this.cloudSave(true);   // revision bumps now, so the handoff below carries the new one
      this.sendHandoff();
    }
  }
  async sendHandoff() {   // "I am leaving, you are the host now": carries the freshest state if it packs in time
    const net = this.net, k = this.guest ? this.guest.ack : 0, r = this.rev, hs = this.me;
    if (!net) return;
    let body = null;
    if (this.partnerHere) { try { this.S.rev = r; body = await Promise.race([pack(this.S, canZip), wait(250).then(() => null)]); } catch (e) { body = null; } }
    net.send('handoff', { hs, r, k, ...(body || {}) });
  }
  comeBack() {
    const r = super.comeBack();
    if (this.net && this.S && this.S.room && this.mgr) { this.away = true; this.mgr.reenter(this); }   // stays quiet until we know who hosts now
    else this.away = false;
    return r;
  }
  closing() { this.goAway(); }
  leave() { this.leaveRoom(); }
}

// ================================================================== guest
export class GuestTransport {
  constructor(room, name, slot = 'B') {
    this.kind = 'guest'; this.me = slot; this.room = room; this.name = name;
    this.S = null; this.gid = guestId(); this.seq = 0; this.pending = [];
    this.ip = new Interp(); this.onNet = () => { }; this.netState = 'connecting';
    this.lastHost = 0; this.hostLost = false; this.poseT = 0; this.helloT = 0;
    this.revSeen = 0; this.promoting = false; this.mgr = null; this.probeCb = null; this.saveT = 0;
  }
  get hostSlot() { return otherSlot(this.me); }
  get state() { return this.S; }
  get hosting() { return false; }
  get partnerHere() { return !!this.S && !this.hostLost; }

  // join a room whose host answered the probe; resolves with the first snapshot
  joinVia(ch, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      this.resolve = resolve; this.reject = reject;
      this.net = ch;
      ch.onMsg = (ev, p) => this.onMsg(ev, p);
      ch.onStatus = (s) => { this.netState = s; this.onNet('status', s); if (s === 'joined') this.hello(); };
      this.netState = ch.joined ? 'joined' : 'connecting';
      this.hello();
      this.helloTimer = setInterval(() => { if (!this.S) this.hello(); }, 2500);
      this.failT = setTimeout(() => this.fail('Couldn’t reach that airport. Check the code and your connection, then try again.'), timeoutMs);
    });
  }
  // a host that stepped down becomes a guest of the winner on the same channel; its airport stays as the placeholder replica
  adoptNet(ch, S, rev) {
    this.net = ch; this.S = S; this.revSeen = rev || 0; this.lastHost = now(); this.hostLost = false; this.promoting = false;
    this.netState = ch.joined ? 'joined' : (ch.state || 'connecting');
    ch.onMsg = (ev, p) => this.onMsg(ev, p);
    ch.onStatus = (s) => { this.netState = s; this.onNet('status', s); if (s === 'joined') this.hello(); };
  }
  fail(why) {
    clearInterval(this.helloTimer); clearTimeout(this.failT);
    if (this.reject) { const r = this.reject; this.reject = this.resolve = null; this.leave(true); r(new Error(why)); }
  }
  hello() { let av; try { av = readMeta().av; } catch (e) { } this.net && this.net.send('hello', { gid: this.gid, slot: this.me, name: this.name, gz: canZip, av }); }

  async onMsg(ev, m) {
    m = m || {};
    if (this.probeCb && m.hs && m.hs !== this.me && HOST_EVENTS.has(ev)) this.probeCb(m, ev);
    if (ev === 'host_here') {
      if (m.hs === this.hostSlot && this.S) { this.lastHost = now(); this.revSeen = Math.max(this.revSeen, m.r || 0); if (this.hostLost) { this.hostLost = false; this.onNet('hostBack'); this.hello(); } }
      return;
    }
    if (ev === 'full' && m.gid === this.gid) { this.fail('That airport already has two players.'); if (this.S) this.onNet('full'); return; }
    if (ev === 'handoff') {
      if (m.hs !== this.hostSlot || !this.S || this.promoting || !this.mgr || this.resolve) return;
      this.mgr.promote(this, 'handoff', m);
      return;
    }
    if (ev === 'snap') {
      if (m.gid !== this.gid || this.promoting) return;
      let N; try { N = await unpack(m); } catch (e) { console.warn('bad snapshot', e); return; }
      if (this.promoting) return;
      this.lastHost = now(); this.revSeen = Math.max(this.revSeen, m.r || 0);
      this.applySnap(N, m.k || 0);
      if (this.hostLost) { this.hostLost = false; this.onNet('hostBack'); }
      if (this.resolve) {
        clearInterval(this.helloTimer); clearTimeout(this.failT);
        const r = this.resolve; this.resolve = this.reject = null;
        r({ firstJoin: !!m.first, coop: true });
      }
      return;
    }
    if (!this.S) return;
    if (ev === 'm') {
      if (m.hs && m.hs !== this.hostSlot) return;
      this.lastHost = now(); this.revSeen = Math.max(this.revSeen, m.r || 0);
      if (this.hostLost) { this.hostLost = false; this.onNet('hostBack'); this.hello(); }
      this.ip.clock(m.t);
      for (const f of m.f || []) this.ip.push('f' + f[0], m.t, f);
      for (const v of m.v || []) this.ip.push('v' + v[0], m.t, v);
      if (m.a) this.ip.push('H', m.t, m.a);
      this.lock = !!m.lock;
      this.dropAcked(m.k || 0);
      // update 31: keep the guest's clock close to the host's (dusk, rent)
      { const d = (m.s || 0) - this.S.simTime; if (Math.abs(d) > 1500) this.S.simTime = m.s; else if (Math.abs(d) > 150) this.S.simTime += d * 0.1; }
      const E = events(this.S);
      for (const e of m.e || []) E.push(e);
      return;
    }
    if (ev === 'res' && m.gid === this.gid) { this.onNet('rejected', m.why); return; }
  }
  dropAcked(k) { this.pending = this.pending.filter(c => c.seq > k); }
  applySnap(N, k) {
    if (N && Array.isArray(N.objects)) N.objects = N.objects.filter(o => !(o.type === 'building' && o.kind === 'hotel'));
    const O = this.S, me = this.me;
    this.dropAcked(k);
    if (O) {
      const mine = O.players[me], nb = N.players[me];
      for (const f of ['x', 'z', 'yaw', 'moving', 'input', 'target']) nb[f] = mine[f];
      nb.walked = Math.max(nb.walked || 0, mine.walked || 0); nb.drove = Math.max(nb.drove || 0, mine.drove || 0);
      if (nb.vehicle && nb.vehicle === mine.vehicle && !this.lock) {
        const ov = O.vehicles.find(v => v.id === mine.vehicle), nv = N.vehicles.find(v => v.id === mine.vehicle);
        if (ov && nv) { nv.x = ov.x; nv.z = ov.z; nv.yaw = ov.yaw; nv.spd = ov.spd; }
      }
    }
    Object.defineProperty(N, '_events', { value: O && O._events ? O._events : [], writable: true, enumerable: false });
    this.S = N;
    // replay my commands the host hasn't confirmed yet, without their local side-effect events
    const n = N._events.length;
    for (const c of this.pending) { try { apply(N, me, c.cmd); } catch (e) { } }
    N._events.length = n;
    this.interp();
  }
  pose() {
    const S = this.S, p = S.players[this.me];
    const v = p.vehicle && S.vehicles.find(v => v.id === p.vehicle);
    return [r2(p.x), r2(p.z), r3(p.yaw), p.moving ? 1 : 0, p.vehicle || null, v ? r2(v.x) : 0, v ? r2(v.z) : 0, v ? r3(v.yaw) : 0, v ? r2(v.spd) : 0, Math.round(p.walked || 0), Math.round(p.drove || 0)];
  }
  send(cmd) {
    const S = this.S;
    if (!S) return { ok: false };
    const E = events(S), n = E.length;
    let r;
    try { r = apply(S, this.me, cmd); } catch (e) { r = { ok: false, why: 'Not available while visiting' }; }
    E.length = n;   // the host's copy of this action sends the real events back
    if (LOCAL_ONLY.has(cmd.type) || !r.ok) return r;
    const seq = ++this.seq;
    this.pending.push({ seq, cmd });
    if (this.pending.length > 60) this.pending.shift();
    this.net && this.net.send('cmd', { gid: this.gid, slot: this.me, seq, cmd, t: now(), pose: this.pose() });
    this.poseT = 0.2;
    return r;
  }
  interp() {
    const S = this.S, me = S.players[this.me], hp = S.players[this.hostSlot];
    for (const f of S.flights) {
      const d = mix(this.ip.at('f' + f.id), [4, 5, 6]);
      if (d) { f.x = d[1]; f.y = d[2]; f.z = d[3]; f.yaw = d[4]; f.pitch = d[5]; f.roll = d[6]; f.spd = d[7]; }
    }
    for (const v of S.vehicles) {
      if (v.id === me.vehicle && v.driver === this.me && !this.lock) continue;
      const d = mix(this.ip.at('v' + v.id), [3]);
      if (d) { v.x = d[1]; v.z = d[2]; v.yaw = d[3]; v.spd = d[4]; }
      if (v.id === me.vehicle && this.lock && d) { me.x = v.x; me.z = v.z; me.yaw = v.yaw; }
    }
    if (!hp.vehicle) {
      const d = mix(this.ip.at('H'), [2]);
      if (d) { hp.x = d[0]; hp.z = d[1]; hp.yaw = d[2]; hp.moving = !!d[3]; }
    } else { const v = S.vehicles.find(v => v.id === hp.vehicle); if (v) { hp.x = v.x; hp.z = v.z; hp.yaw = v.yaw; } }
  }
  update(dt) {
    const S = this.S; if (!S) return;
    const E = events(S), n = E.length;
    replicaTick(S, this.me, dt);
    E.length = n;
    this.interp();
    const p = S.players[this.me];
    this.poseT -= dt;
    const busy = p.moving || (p.vehicle && Math.abs((S.vehicles.find(v => v.id === p.vehicle) || {}).spd || 0) > 0.05);
    if (this.poseT <= 0) { this.poseT = busy ? 1 / MOTION_HZ : 1.5; this.net && this.net.send('pose', { gid: this.gid, t: now(), p: this.pose() }); }
    const silent = now() - this.lastHost;
    if (!this.hostLost && silent > HOST_LOST_MS) { this.hostLost = true; this.onNet('hostLost'); }
    // update 23b: no heartbeat for ~5.5 s means the host phone is gone: become the host (after a look at the cloud copy)
    const limit = this.net && this.net.joined ? HOST_SILENCE_MS : HOST_SILENCE_OFFLINE_MS;
    if (silent > limit && !this.promoting && this.mgr && !this.resolve) { this.mgr.promote(this, 'silent'); return; }
    if (this.hostLost) { this.helloT -= dt; if (this.helloT <= 0) { this.helloT = 3; this.net && this.net.kick(); this.hello(); } }
    this.saveT += dt; if (this.saveT > 10) this.persist();
  }
  persist() { if (this.S) { this.saveT = 0; this.S.rev = Math.max(this.S.rev || 0, this.revSeen); LocalTransport.prototype.persist.call(this); } }
  goAway() { if (!this.S) return; this.net && this.net.send('bye', { gid: this.gid }); this.persist(); }
  comeBack() { this.lastHost = now(); if (this.net && this.mgr && this.S) this.mgr.reenter(this); return null; }
  closing() { this.goAway(); }
  leave(quiet) { if (!quiet) this.goAway(); clearInterval(this.helloTimer); clearTimeout(this.failT); if (this.net) this.net.close(); this.net = null; }
  detach() { clearInterval(this.helloTimer); clearTimeout(this.failT); this.net = null; }
  exportSave() { return ''; }
  switchSlot() { return { lastSeen: Date.now(), firstJoin: false }; }
}

// ================================================================== room manager (update 23b)
// Decides who hosts: opening a room probes for a live host first; no answer means this phone hosts from the newest
// copy (local backup or cloud). Also runs the handoffs: guest -> host when the host leaves or goes silent,
// host -> guest when a returning player finds the partner already hosting.
export class Rooms {
  constructor(game) { this.g = game; this.busy = false; this.re = false; }

  async connectChannel(room, ms = 5000) {
    const ch = new Channel(room, () => { }, () => { });
    await new Promise((res) => { const t = setTimeout(res, ms); ch.onStatus = (s) => { if (s === 'joined') { clearTimeout(t); res(); } }; });
    return ch;
  }
  // ask the room if a host is there; resolves with its message (host_here / m / snap / handoff) or null
  probe(ch, slot, ms, setCb) {
    return new Promise((res) => {
      if (!ch.joined) { res(null); return; }
      let done = false;
      const fin = (m, ev) => { if (done) return; done = true; clearTimeout(t); clearTimeout(t2); setCb(null); res(m ? { ...m, ev } : null); };
      const t = setTimeout(() => fin(null), ms);
      const t2 = setTimeout(() => ch.send('probe', { slot }), Math.min(600, ms / 2));
      setCb(fin);
      ch.send('probe', { slot });
    });
  }

  // Open (or join) a room as `slot`. opts: { name, local: preparsed local save, av }
  async enter(room, slot, opts = {}) {
    if (this.busy) throw new Error('Still connecting…');
    this.busy = true;
    const g = this.g;
    let ch = null;
    try {
      room = cleanRoom(room);
      if (room.length < 4) throw new Error('Enter the room code from your partner’s Meadowfield.');
      ch = await this.connectChannel(room);
      const cloudP = getRoom(room).then(r => r, () => undefined);   // undefined = cloud not reachable, null = no such room
      let cb = null;
      const found = await this.probe(ch, slot, PROBE_MS, (f) => { cb = f; ch.onMsg = (ev, m) => { if (cb && m && m.hs && HOST_EVENTS.has(ev)) cb(m, ev); }; });
      if (found && found.hs === slot) throw new Error('That seat is already being played on another phone. Close it there first.');
      if (found) return await this.joinGuest(room, slot, ch, opts, found);
      // nobody is hosting: this phone hosts, from the newest copy
      const cloud = await cloudP;
      const meta = readMeta(), seat = (meta.rooms || {})[room];
      let local = opts.local || (seat && seat.code ? LocalTransport.readLocal(seat.code) : null);
      if (local && local.room && local.room !== room) local = null;
      const lrev = local ? (local.rev || 0) : -1, crev = cloud ? cloud.rev : -1;
      let S, rev;
      if (cloud && crev > lrev) { S = cloud.state; rev = crev; }
      else if (local) { S = local; rev = lrev; }
      else if (cloud === undefined) throw new Error('Couldn’t reach the cloud to open this airport. Check your connection and try again.');
      else throw new Error('No airport found with that code. Check it with your partner.');
      S.room = room;
      const H = new HostTransport(); H.mgr = this;
      const info = H.load(S, slot, opts.name);
      if (info.firstJoin) { const av = opts.av || meta.av; if (av) S.players[slot].av = cleanAv(av, slot); }
      H.attachNet(ch, rev); ch = null;
      H.onNet = g.T.onNet;
      g.setTransport(H);
      H.cloudSave();   // claim the room: a new revision under our seat
      return { ...info, role: 'host', room };
    } catch (e) { if (ch) { try { ch.close(); } catch (x) { } } throw e; }
    finally { this.busy = false; }
  }

  async joinGuest(room, slot, ch, opts, found) {
    const g = this.g;
    const G = new GuestTransport(room, opts.name || (readMeta().name) || 'Player', slot); G.mgr = this;
    G.onNet = g.T.onNet;
    const info = await G.joinVia(ch, 10000);
    g.setTransport(G);
    return { ...info, role: 'guest', room };
  }

  // guest -> host. reason: 'handoff' (host said it is leaving; m = handoff msg), 'silent' (no heartbeat), 'return' (we came back, nobody hosts)
  async promote(G, reason, m) {
    if (G.promoting) return;
    G.promoting = true;
    const g = this.g, slot = G.me, ch = G.net;
    try {
      let S = G.S, rev = Math.max(G.revSeen || 0, S.rev || 0), adopted = null;
      if (m) {
        rev = Math.max(rev, m.r || 0);
        if (m.z || m.j) { try { const N = await unpack(m); G.applySnap(N, m.k || 0); S = G.S; } catch (e) { console.warn('handoff state', e); } }
      } else {
        let c = null; try { c = await getRoom(G.room); } catch (e) { }
        if (reason === 'silent' && now() - G.lastHost < HOST_SILENCE_MS) { G.promoting = false; return; }   // the host spoke up while we checked
        if (c && c.rev > rev) adopted = c;   // the cloud copy is newer than anything we saw live
      }
      if (G.net !== ch) return;   // something else already took over this channel
      const H = new HostTransport(); H.mgr = this;
      if (adopted) { S = adopted.state; S.room = G.room; H.load(S, slot, G.name); rev = adopted.rev; }
      else H.takeOver(S, slot);
      S.room = G.room;
      G.detach();
      H.attachNet(ch, rev);
      H.onNet = G.onNet;
      g.setTransport(H);
      H.touched = true;
      H.onNet('promoted', reason);
      H.cloudSave();
    } catch (e) { console.warn('promote failed', e); G.promoting = false; }
  }

  // host -> guest: the partner is hosting (winner of a split brain, or we came back after handing off)
  stepDown(H, m) {
    if (H.stepping || !H.net) return;
    H.stepping = true;
    const g = this.g, S = H.S, rev = H.rev;
    const ch = H.detachNet();
    const G = new GuestTransport(S.room, S.players[H.me].name, H.me); G.mgr = this;
    G.adoptNet(ch, S, rev);
    G.onNet = H.onNet;
    g.setTransport(G);
    G.hello();
    G.onNet('steppedDown', m && m.n);
  }

  // when the cloud has a newer copy than the one we just claimed with (only if nothing was played yet)
  async adoptCloud(H) {
    try {
      const c = await getRoom(H.S.room);
      if (!c || H.touched || this.g.T !== H) return;
      const slot = H.me, name = H.S.players[slot].name;
      c.state.room = H.S.room;
      H.load(c.state, slot, name); H.rev = Math.max(H.rev, c.rev) + 1; H.cloudDue = null;
      this.g.refreshAfterLoad && this.g.refreshAfterLoad();
    } catch (e) { }
  }

  // we were away / backgrounded / lost the connection: find out who hosts now
  async reenter(T) {
    if (this.re || !T.net) return;
    this.re = true;
    try {
      const ch = T.net, slot = T.me;
      ch.kick();
      if (!ch.joined) await new Promise((res) => { const t = setTimeout(res, 4000); const prev = ch.onStatus; ch.onStatus = (s) => { prev(s); if (s === 'joined') { clearTimeout(t); res(); } }; });
      const found = await this.probe(ch, slot, PROBE_MS, (f) => { T.probeCb = f; });
      if (this.g.T !== T) return;
      if (found && found.hs !== slot) {
        if (T.kind === 'guest') { T.lastHost = now(); T.hostLost = false; T.hello(); }
        else this.stepDown(T, found);
        return;
      }
      if (T.kind === 'guest') { await this.promote(T, 'return'); return; }
      // nobody else is hosting: resume from the newest copy
      let c = null; try { c = await getRoom(T.S.room); } catch (e) { }
      if (this.g.T !== T) return;
      if (c && c.rev > T.rev) {
        const slot2 = T.me, name = T.S.players[slot2].name;
        c.state.room = T.S.room;
        T.load(c.state, slot2, name); T.rev = c.rev;
        this.g.refreshAfterLoad && this.g.refreshAfterLoad();
        T.onNet('resumedFromCloud');
      }
      T.away = false; T.touched = true;
      if (T.net) { T.net.send('host_here', T.hostInfo()); T.cloudSave(); }
    } finally { this.re = false; if (T.probeCb) T.probeCb = null; }
  }
}
