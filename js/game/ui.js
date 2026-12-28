// Sheets, cards, toasts, tutorial coach, join screen.
import { airlineAccess, expectedShare, hwyZ, spurEnd } from '../sim/landside.js';
import { BUILD, BUILD_ORDER, VEHICLES, CREWS, AIRLINES, AC, LEVEL_XP, LEVEL_UNLOCKS, MAX_LEVEL, WEATHER_KINDS, SEASONS, OUTFITS, parcelPrice, runwayCapFt, ft, RENT, goalReward, PAVED_FEE_BONUS, XP, ARC, ARC_STEPS, contractTerms, LIVE, CREW_BEAT } from '../sim/data.js';
import { toolLocked } from '../sim/commands.js';
import { rwyEnds, rwyName, rwyStatus, rwyLen, computeStars, weatherEffect, nightlyRent } from '../sim/sim.js';
import { parcelRect, highestTier } from '../sim/world.js';
import * as WX from '../sim/weather.js';
import { fmtMoney, fmtDur } from '../sim/util.js';
import { LocalTransport, readMeta, writeMeta } from '../net/local.js';
import { hintHidden } from '../sim/u30.js';   // update 30
import * as Auth from '../net/auth.js';   // update 30
import * as Sync from '../net/sync.js';
import { otherSlot } from '../net/coop.js';
import { DEV } from '../dev.js';
import { SKIN, HAIRCOL, SHIRT, PANTS, HAIRS, HATS, HATCOL, HARD_HAT, HARD_HAT_COL, cleanAv, defaultAv, randomAv } from '../sim/avatar.js';
import { prepNudges, seasonProgress } from '../sim/prep.js';
import { portrait } from './portraits.js';
import { TUT, pinPos, phaseName } from '../main.js';
import { moodFace, flightMood, patienceFor } from '../sim/jobs.js';
import { trafficFactor } from '../sim/sim.js';
import { HIRE_FEE_DAYS, vehicleCost, LANDSIDE, acFor, U25, BIZ } from '../sim/data.js';
import { truckGal, fuelSources, fuelCostOf } from '../sim/u25.js';   // update 25
import { roadNet as roadNet25 } from '../sim/landside.js';
import { U26 } from '../sim/data.js';   // update 26
import { icing, rentalConnected, cargoHours, trainState } from '../sim/u26.js';
import { U33 } from '../sim/data.js';
import { weatherStationTier, isHolidayRush, lightningHold, emergDef } from '../sim/u33.js';
import { buildGoalView } from '../sim/u31.js';   // update 31
import { inc, LEVEL_UP_BONUS, INCOME_MULT } from '../sim/data.js';   // update 31: amounts shown = doubled income
// update 20: build tray categories (one shown at a time) and the Inside tab's
export const BUILD_CATS = [
  { id: 'paving', icon: '🛣️', name: 'Paving', keys: ['runway', 'taxiway', 'road', 'pad', 'pave'] },
  { id: 'stands', icon: '🅿️', name: 'Stands', keys: ['standS', 'standM', 'standL', 'lot'] },
  { id: 'terminals', icon: '🏢', name: 'Terminals', keys: ['shack', 'regional', 'commuter', 'mainline', 'hub'] },
  { id: 'buildings', icon: '🏗️', name: 'Buildings', keys: ['thangar', 'hangar', 'tower', 'fuelpump', 'fuelfarm', 'flightschool', 'diner', 'mxhangar', 'fbo', 'deicepad', 'rental', 'cargo', 'garage', 'subway', 'firestation', 'weatherstation', 'obsdeck', 'skydive', 'helipad', 'celllot', 'security', 'museum', 'catering', 'longpark', 'solarfarm', 'mover', 'crewbase'] },   // update 25: + Flight School, Diner, Maintenance Hangar, FBO; update 26: + De-icing Pad, Rental Cars, Cargo Hangar, Garage, Subway
  { id: 'navaids', icon: '📡', name: 'Nav aids', keys: ['ils', 'papi'] },
];
export const INSIDE_CATS = [
  { id: 'decor', icon: '🪴', name: 'Decor', keys: ['seat', 'plant', 'art'] },
  { id: 'shops', icon: '🛍️', name: 'Shops', keys: ['vending', 'cafe', 'news', 'shop', 'food', 'dutyfree'] },
  { id: 'service', icon: '🛎️', name: 'Service', keys: ['kiosk', 'infodesk'] },
];
import { INSIDE, INSIDE_ORDER, TIER_NAME, itemLocked, buildingOf, tierOf, openTasks, spendPerPax, roomState } from '../sim/interior.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FEED_ICO = { build: '🔨', arrive: '🛬', divert: '↪️', hold: '⏳', jam: '🚧', weather: '🌦️', fuel: '⛽', note: '💬', level: '⭐', airline: '🤝', money: '💰', land: '🗺️', crew: '👷', repair: '🔧', broken: '⚠️', mode: '🧪', season: '🍂', away: '🌙', info: '👋', tip: '💡', goal: '🎯', pilot: '🧑‍✈️', story: '💌', vip: '⭐', rescue: '🚒', hazard: '⚠️', marshal: '🦺', push: '🚜', bags: '🧳' };
function ago(rt) { const s = (Date.now() - rt) / 1000; if (s < 50) return 'just now'; return fmtDur(s) + ' ago'; }

export class UI {
  constructor(game) {
    this.g = game;
    this.open = null; this.live = null; this.liveT = 0;
    $('scrim').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.closeSheet(); });   // A9: tap anywhere else closes the panel
    // update 28: nothing that starts on the panel ever reaches the map underneath (no tap-through to buildings behind the tray)
    for (const ev of ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchend']) $('sheetWrap').addEventListener(ev, (e) => { e.stopPropagation(); this.lastTouch = performance.now(); }, { passive: true });
    this.lastTouch = 0;
    $('sheet').addEventListener('pointerdown', () => { this.lastTouch = performance.now(); }, true);
    $('sheet').addEventListener('scroll', () => { this.lastTouch = performance.now(); }, { passive: true });
    $('wxChip').onclick = () => this.openWeather();
    $('clockChip').onclick = () => this.openWeather();
    $('speedChip').onclick = () => { const S = this.g.S; const sp = [1, 10, 60, 360]; const i = (sp.indexOf(S.speed || 1) + 1) % sp.length; this.g.T.send({ type: 'speed', speed: sp[i] }); this.toast(`Time ×${sp[i]}${sp[i] > 1 ? ' (weather, day/night and seasons run faster)' : ''}`); this.g.updateHUD(); };
    $('gearBtn').onclick = () => this.openSettings();
    $('coinBar').onclick = () => this.openBuild('stats');
    $('starBar').onclick = () => this.openBuild('stats');
    $('mePortrait').onclick = () => this.openPlayer();
    $('partnerPortrait').onclick = () => this.openPartner();
    $('netChip').onclick = () => this.openPartner();
    $('notesBtn').onclick = () => this.openNotes();
    $('feedBtn').onclick = () => this.openFeed();
  }
  get S() { return this.g.S; }

  toast(text, cls = '', onclick = null) {
    // update 28: level-ups, contract offers and other celebrations are gathered for a moment and shown as ONE review card
    // (it keeps collecting while it is up) instead of a queue of toasts flooding the screen
    if (cls === 'lvl') {
      const q = this._lvlQ || (this._lvlQ = []);
      if (!q.some(x => x.text === text)) q.push({ text, onclick });
      clearTimeout(this._lvlT); this._lvlT = setTimeout(() => this.flushReview(), 450);
      return;
    }
    // the same message twice within a few seconds is shown once
    const now = performance.now();
    if (this._lastToast && this._lastToast.text === text && now - this._lastToast.t < 4000) return;
    this._lastToast = { text, t: now };
    this._toast(text, cls, onclick);
  }
  flushReview() {
    const q = this._lvlQ || []; this._lvlQ = [];
    if (!q.length) return;
    const box = $('toasts'), cur = this._review && this._review.isConnected ? this._review : null;
    const items = (cur ? cur._items : []).concat(q).slice(-5);
    if (items.length === 1 && !cur) { this._toast(items[0].text, 'lvl', items[0].onclick); return; }
    const el = cur || document.createElement('div');
    el.className = 'toast lvl review tap'; el._items = items;
    const shown = items.slice(-3), more = items.length - shown.length;
    el.innerHTML = `<div class="rvh">⭐ ${items.length} updates · tap to review</div>` + shown.map(x => `<div class="rvl">${esc(x.text)}</div>`).join('') + (more > 0 ? `<div class="rvl muted">+${more} more in the activity feed</div>` : '');
    if (!cur) {
      try { this.g.sound.cue('level'); } catch (e) { }
      el.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); const act = el._items.find(x => x.onclick); el.remove(); this._review = null; if (act) act.onclick(); else this.openFeed(); });
      box.appendChild(el); this._review = el;
      while (box.children.length > 2) box.firstChild.remove();
    }
    clearTimeout(el._t); el._t = setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(() => { el.remove(); if (this._review === el) this._review = null; }, 450); }, 7000);
  }
  clearToasts() { const b = $('toasts'); if (b) b.innerHTML = ''; }
  _toast(text, cls = '', onclick = null) {
    const el = document.createElement('div');
    el.className = 'toast ' + cls; el.textContent = text;
    try { this.g.sound.cue(cls === 'lvl' ? 'level' : cls === 'bad' ? 'bad' : cls === 'imp' ? 'ok' : 'toast'); } catch (e) { }   // update 16: a soft low tone, never a ding
    if (onclick) { el.classList.add('tap'); el.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); onclick(); el.remove(); }); }
    const box = $('toasts');
    box.appendChild(el);
    while (box.children.length > 2) { const old = [...box.children].find(c => !c.classList.contains('review') && c !== el) || box.firstChild; old.remove(); }   // update 28: the review card stays up
    setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 450); }, cls === 'bad' ? 3600 : 5000);
  }

  // update 13/14: the character editor (create screen and Settings > My look). Compact: one tab at a time, so it fits a phone screen.
  mountAvatar(host, av, slot, onChange, look = 'ops', outfit = 'casual') {
    let cur = cleanAv(av, slot);
    const sw = (key, list) => `<div class="swrow" data-k="${key}">${list.map((c, i) => `<button class="sw ${cur[key] === i ? 'on' : ''}" data-i="${i}" style="background:${c}" aria-label="${key} ${i + 1}"></button>`).join('')}</div>`;
    const chips = (key, list) => `<div class="chipsrow" data-k="${key}">${list.map((h, i) => `<button class="btn small ${cur[key] === i ? 'on' : ''}" data-i="${i}">${h.name}</button>`).join('')}</div>`;
    const TABS = [['hair', '💇 Hair'], ['skin', '🙂 Skin'], ['clothes', '👕 Clothes'], ['hat', '🧢 Hat']];
    const tab = () => this._avTab || 'hair';
    const panel = () => {
      const t = tab();
      if (t === 'hair') return `<div class="avl">Style</div>${chips('hair', HAIRS)}<div class="avl">Color</div>${sw('hairCol', HAIRCOL)}`;
      if (t === 'skin') return `<div class="avl">Skin tone</div>${sw('skin', SKIN)}`;
      if (t === 'clothes') return `<div class="avl">Shirt</div>${sw('shirt', SHIRT)}<div class="avl">Pants</div>${sw('pants', PANTS)}<div class="chipsrow" style="margin-top:6px"><button class="btn small ${cur.vest ? 'on' : ''}" data-vest="1">🦺 Hi-vis vest</button></div>`;
      return `<div class="avl">Hat</div>${chips('hat', HATS)}${cur.hat ? `<div class="avl">Hat color</div>${sw('hatCol', HATCOL)}` : ''}`;
    };
    const draw = () => {
      host.innerHTML = `<div class="avp"><div class="avprev">${portrait(look, outfit, cur)}<button class="btn small avrand" data-rand="1">🎲</button></div><div class="avctl">
        <div class="avtabs">${TABS.map(([k, n]) => `<button class="avtab ${tab() === k ? 'on' : ''}" data-avtab="${k}">${n}</button>`).join('')}</div>
        <div class="avpanel">${panel()}</div></div></div>`;
      host.querySelectorAll('[data-avtab]').forEach(b => b.onclick = () => { this._avTab = b.dataset.avtab; draw(); });
      host.querySelectorAll('[data-k]').forEach(row => row.querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
        const k = row.dataset.k, i = +b.dataset.i;
        cur = { ...cur, [k]: i };
        if (k === 'hat' && i === HARD_HAT) cur.hatCol = HARD_HAT_COL;   // hard hats start yellow
        draw(); onChange(cur);
      }));
      const v = host.querySelector('[data-vest]'); if (v) v.onclick = () => { cur = { ...cur, vest: cur.vest ? 0 : 1 }; draw(); onChange(cur); };
      host.querySelector('[data-rand]').onclick = () => { cur = randomAv(slot); draw(); onChange(cur); };
    };
    draw();
    return () => cur;
  }

  // ------------------------------------------------------------ join
  showJoin() {
    // update 30: a clean title with three buttons. Play / Load / Customize are their own screens (each has a Back), and the
    // Account pill sits in the corner. The old ids (nameIn, createBtn, codeIn, joinBtn, saves, avHost) live on in those screens.
    const meta = readMeta();
    const SCR = ['scrHome', 'scrPlay', 'scrLoad', 'scrCust'];
    const go = (id) => { SCR.forEach(k => $(k).classList.toggle('hidden', k !== id)); this._scr = id; if (id === 'scrLoad') renderLoad(); if (id === 'scrPlay') renderPlay(); if (id === 'scrCust') renderCust(); $('join').scrollTop = 0; };
    this._goTitle = go;
    // one name for everything, kept in the local meta
    const names = ['nameIn', 'joinName', 'custName'];
    const setName = (v, from) => { names.forEach(k => { if (k !== from && $(k)) $(k).value = v; }); const m = readMeta(); m.name = v.trim(); writeMeta(m); };
    names.forEach(k => { $(k).value = meta.name || ''; $(k).oninput = () => setName($(k).value, k); });
    const myName = (d) => ($('nameIn').value || '').trim() || d;
    // ---- Play: continue the last airport, or start a new one
    const renderPlay = () => {
      const last = LocalTransport.saves()[0];
      $('contBox').innerHTML = last ? `<button class="big blue cont" id="contBtn"><span class="ct1">Continue</span><span class="ct2">${esc(last.name)} · Level ${last.level || 1} · ${ago(last.updated)}</span></button><div class="or">or start a new airport</div>` : '';
      if ($('contBtn')) $('contBtn').onclick = () => openCode(last.code, last.slot || 'A', $('contBtn'));
    };
    const openCode = async (code, slot, btn, note) => {
      if (this._joining) return;
      this._joining = true; if (btn) btn.disabled = true; $('joinNote').innerHTML = 'Opening your airport…';
      try {
        if (!LocalTransport.exists(code)) { const ok = await Sync.download(code); if (!ok) throw new Error('Couldn’t download that airport from the cloud. Check your internet and try again.'); }
        await this.g.openSave(code, slot, myName(''));
      } catch (e) { $('joinNote').innerHTML = esc(e.message || 'Couldn’t open that airport. Try again.'); }
      this._joining = false; if (btn) btn.disabled = false;
    };
    $('createBtn').onclick = () => {
      const name = myName('Adrian');
      const m = readMeta(); m.name = name; writeMeta(m);
      const ap = ($('apIn').value || '').trim().slice(0, 28);
      this.g.T.create(name, false, ap, this._newAv);
      this.g.started({});
      this.toast(`Welcome to your airport! It needs some fixing up first.`, 'imp');
    };
    // ---- Load: saved airports (local + cloud), sync status, join a co-op room
    const syncStrip = () => {
      const u = Auth.getUser(), I = Sync.info;
      if (!u) return `<div class="ss-t">📱 Saved on this phone only.</div><button class="btn small blue" id="ssSign">Sign in to sync</button>`;
      return `<div class="ss-t">☁️ <b>${esc(u.email)}</b><br><span class="ss-s">${I.busy ? 'Syncing…' : I.error ? esc(I.error) : I.last ? 'Synced ' + ago(I.last) : 'Ready to sync'}</span></div><button class="btn small blue" id="ssNow" ${I.busy ? 'disabled' : ''}>Sync now</button>`;
    };
    const renderLoad = () => {
      $('syncStrip').innerHTML = syncStrip();
      const saves = LocalTransport.saves(), cloud = Auth.signedIn() ? Sync.cloudOnly() : [];
      const rows = saves.map(s => { const b = Sync.badge(s.code); return `
        <div class="row"><div class="grow"><div class="t1">${esc(s.name)} <span class="codetag" title="Airport code">${s.code}</span></div>
        <div class="t2">${s.room ? '🤝 room <b>' + esc(s.room) + '</b> · ' : ''}Level ${s.level || 1} · ${ago(s.updated)}</div><span class="sbadge ${b.k}" data-badge="${s.code}">${b.k === 'synced' ? '☁ ' : b.k === 'local' ? '📱 ' : ''}${b.t}</span></div>
        <button class="btn del" data-del="${s.code}" aria-label="Delete ${esc(s.name)}">🗑</button>
        <button class="btn blue" data-code="${s.code}" data-slot="${s.slot}">Open</button></div>`; }).concat(cloud.map(c => `
        <div class="row"><div class="grow"><div class="t1">${esc(c.name)} <span class="codetag">${c.code}</span></div>
        <div class="t2">Level ${c.level} · ${ago(c.updated)}</div><span class="sbadge cloud">☁ Cloud</span></div>
        <button class="btn del" data-del="${c.code}" aria-label="Delete ${esc(c.name)}">🗑</button>
        <button class="btn blue" data-code="${c.code}" data-slot="A">Open</button></div>`));
      $('saves').innerHTML = rows.length ? rows.join('') : `<div class="emptysaves">No saved airports yet. Tap Back, then Play to start one.</div>`;
      $('saves').querySelectorAll('button[data-code]').forEach(b => b.onclick = () => openCode(b.dataset.code, b.dataset.slot || 'A', b));
      $('saves').querySelectorAll('button[data-del]').forEach(b => b.onclick = (e) => { e.stopPropagation(); this.askDelete(b.dataset.del, () => renderLoad()); });
      if ($('ssSign')) $('ssSign').onclick = () => this.showAuth();
      if ($('ssNow')) $('ssNow').onclick = async () => { await Sync.syncNow(); renderLoad(); };
    };
    this._renderLoad = () => { if (this._scr === 'scrLoad') renderLoad(); };
    // ---- Customize
    const renderCust = () => {
      this._newAv = cleanAv(readMeta().av, 'A');
      this.mountAvatar($('avHost'), this._newAv, 'A', (av) => { this._newAv = av; const m = readMeta(); m.av = av; writeMeta(m); }, 'ops');
    };
    this._newAv = cleanAv(meta.av, 'A');
    // ---- navigation
    $('playBtn').onclick = () => go('scrPlay'); $('loadBtn').onclick = () => go('scrLoad'); $('custBtn').onclick = () => go('scrCust');
    ['playBack', 'loadBack', 'custBack'].forEach(k => $(k).onclick = () => go('scrHome'));
    $('acctPill').onclick = () => this.showAuth();
    this.updateAcct = () => { const u = Auth.getUser(); $('acctTxt').textContent = u ? u.email : 'Sign in'; $('acctIco').textContent = u ? (Sync.info.busy ? '🔄' : '☁️') : '👤'; $('acctPill').classList.toggle('on', !!u); this._renderLoad && this._renderLoad(); if (this._authOpen) { if (this._authClose && Auth.getUser()) { this._authClose = false; this._authOpen = false; $('authModal').classList.add('hidden'); } else this.showAuth(true); } };
    if (!this._acctWired) { this._acctWired = true; Auth.onAuth(() => this.updateAcct && this.updateAcct()); Sync.onSync(() => this.updateAcct && this.updateAcct()); }
    this.updateAcct();
    $('createBtn').disabled = false;
    // update 5: ?room=CODE invite links open Load with the code filled in
    const qroom = new URLSearchParams(location.search).get('room');
    if (qroom) {
      $('codeIn').value = qroom.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      $('joinNote').innerHTML = `You've been invited to <b>room ${esc($('codeIn').value)}</b>. Type your name, then tap <b>Join</b>.`;
      go('scrLoad');
    } else go('scrHome');
    $('joinBtn').onclick = async () => {
      const code = $('codeIn').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const name = myName('Partner');
      if (code.length === 5 || code.length === 6) {
        if (this._joining) return;
        const m = readMeta(); m.name = name; writeMeta(m);
        this._joining = true; $('joinBtn').disabled = true;
        $('joinNote').innerHTML = `Connecting to room <b>${esc(code)}</b>…`;
        try { await this.g.joinOnline(code, name); }
        catch (e) { $('joinNote').innerHTML = esc(e.message || 'Couldn’t connect. Check your internet and try again.'); }
        this._joining = false; $('joinBtn').disabled = false;
        return;
      }
      if (code.length !== 4) { $('joinNote').textContent = 'Room codes are 5 letters/numbers, like K7QPM (local airport codes are 4 letters).'; return; }
      const m = readMeta(); m.name = name; writeMeta(m);
      if (!LocalTransport.exists(code)) {
        $('joinNote').innerHTML = `<b>${esc(code)}</b> is an airport code, and it isn't on this phone. To play together from another phone, ask your partner for their <b>5-letter room code</b> (Invite → Play together).`;
        return;
      }
      let raw; try { raw = JSON.parse(localStorage.getItem('mf:save:' + code)); } catch (e) { raw = null; }
      const slot = raw && raw.players.A.name === name ? 'A' : 'B';
      try { await this.g.openSave(code, slot, name); } catch (e) { $('joinNote').innerHTML = esc(e.message || 'Couldn’t open that airport.'); }
    };
  }

  // update 30: Sign in / Create account (optional). Same modal re-renders when the account changes.
  showAuth(again) {
    const m = $('authModal'), c = $('authCard'), u = Auth.getUser();
    this._authOpen = true; m.classList.remove('hidden');
    const close = () => { this._authOpen = false; m.classList.add('hidden'); };
    m.onclick = (e) => { if (e.target === m) close(); };
    if (u) {
      const I = Sync.info;
      c.innerHTML = `<div class="at">☁️ Cloud saves</div><div class="as">Signed in as <b>${esc(u.email)}</b></div>
        <div class="astat" id="aStat">${I.busy ? 'Syncing…' : I.error ? esc(I.error) : I.last ? 'All synced ' + ago(I.last) : 'Ready to sync'}</div>
        <div class="fine" style="margin-top:6px">Your airports are saved on this phone and copied to your account, so you can pick them up on any device. Co-op rooms work the same either way.</div>
        <button class="big blue" id="aNow" ${I.busy ? 'disabled' : ''}>Sync now</button><button class="big" id="aOut">Sign out</button><button class="big ghost" id="aClose">Close</button>`;
      $('aNow').onclick = async () => { await Sync.syncNow(); this.showAuth(true); };
      $('aOut').onclick = async () => { close(); await Auth.signOut(); };
      $('aClose').onclick = close;
      return;
    }
    if (again && this._authMode) { /* keep what they typed */ }
    const mode = this._authMode || 'in';
    const keepE = $('aEmail') ? $('aEmail').value : '';
    c.innerHTML = `<div class="at">${mode === 'in' ? 'Sign in' : 'Create account'}</div>
      <div class="as">Optional: keep your airports on every device. Your airports on this phone stay safe either way.</div>
      <input id="aEmail" type="email" inputmode="email" autocomplete="email" autocapitalize="off" placeholder="Email" value="${esc(keepE)}">
      <input id="aPass" type="password" autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}" placeholder="Password${mode === 'up' ? ' (6+ characters)' : ''}">
      <div class="amsg" id="aMsg"></div>
      <button class="big blue" id="aGo">${mode === 'in' ? 'Sign in' : 'Create account'}</button>
      <button class="big ghost" id="aSwap">${mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in'}</button>
      <button class="big ghost" id="aClose">Not now</button>`;
    const msg = (t, bad) => { const el = $('aMsg'); if (el) { el.textContent = t; el.className = 'amsg' + (bad ? ' bad' : ' ok'); } };
    if (this._authNote) { msg(this._authNote, false); this._authNote = null; }
    $('aClose').onclick = close;
    $('aSwap').onclick = () => { this._authMode = mode === 'in' ? 'up' : 'in'; this.showAuth(true); };
    const submit = async () => {
      const email = $('aEmail').value, pw = $('aPass').value; $('aGo').disabled = true; msg(mode === 'in' ? 'Signing in…' : 'Creating your account…');
      this._authClose = true;   // the modal closes by itself once the account is in (Auth.onAuth fires from inside signIn / signUp)
      const r = mode === 'in' ? await Auth.signIn(email, pw) : await Auth.signUp(email, pw);
      if (!r.ok) this._authClose = false;
      if (!$('aGo')) return;
      $('aGo').disabled = false;
      if (!r.ok) return msg(r.error, true);
      if (r.confirm) { this._authClose = false; this._authMode = 'in'; this._authNote = 'Account created! Check your email to confirm, then sign in here — your local airports are safe on this device.'; this.showAuth(true); return; }
      this._authMode = 'in';
    };
    $('aGo').onclick = submit;
    $('aPass').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  }

  // update 9: what actually pays early on (numbers come straight from the data tables)
  earlyBuys() {
    if (this.S.testMode) return '';
    const F0 = AC.ga.fees, G = AC.ga, F = { landing: inc(F0.landing), park: inc(F0.park) }, Gf = inc(G.fuel), tip = inc(G.tip || 20), gross = F.landing + F.park + Gf + tip, net = gross - G.fuelCost;   // update 31: doubled income
    const T = BUILD.thangar, H = BUILD.hangar, D = BUILD.standS, M = BUILD.standM, P = BUILD.papi;
    return `<div class="tipbox"><b>💡 Best early buys</b>
      <div>🅿️ <b>GA tie-down</b> ${fmtMoney(D.cost)}: each visit pays about ${fmtMoney(gross)} with the tip (landing ${fmtMoney(F.landing)}, parking ${fmtMoney(F.park)}, fuel ${fmtMoney(Gf)}, tip ${fmtMoney(tip)}). Avgas costs ${fmtMoney(G.fuelCost)}, so you keep ~${fmtMoney(net)}. It also earns ${fmtMoney(inc(RENT.tiedown))} every night (once every game day: 30 real minutes). Back in ~${Math.ceil(D.cost / net)} visits.</div>
      <div>🏚️ <b>T-hangar</b> ${fmtMoney(T.cost)}: +${fmtMoney(inc(T.rent))} rent every night. Back in ~${Math.ceil(T.cost / inc(T.rent))} nights.</div>
      <div>🛩️ <b>Hangar</b> ${fmtMoney(H.cost)}: +${fmtMoney(inc(H.rent))} every night. ~${Math.ceil(H.cost / inc(H.rent))} nights.</div>
      <div>🅿️ <b>Ramp stand</b> ${fmtMoney(M.cost)}: parks bigger planes, +${fmtMoney(inc(RENT.stand[2]))} overnight fee when one stays the night.</div>
      <div>💡 <b>PAPI + approach lights</b> (Lv${P.level}) ${fmtMoney(P.cost)} per runway end: planes can land in low clouds. 🛣️ <b>Pave</b> (Lv${BUILD.pave.level}): ${fmtMoney(BUILD.pave.cost)} per block, +${Math.round(PAVED_FEE_BONUS * 100)}% landing fees.</div>
      <div>⛽ A 2nd ${fmtMoney(18000)} fuel truck earns nothing by itself. Skip it for now.</div></div>`;
  }

  // ------------------------------------------------------------ coach marks

  renderU33Hud() {
    const S = this.S; if (!S) return;
    // 1) Lightning hold / Holiday Rush compact status banner
    const ban = $('u33Banner');
    if (ban) {
      if (lightningHold(S)) {
        ban.textContent = '⚡ Lightning hold — ramp crews taking cover';
        ban.className = 'u33-banner bolt';
      } else if (isHolidayRush(S)) {
        ban.textContent = '🎄 Holiday Rush · +30% traffic · +25% pax · +20% fares';
        ban.className = 'u33-banner';
      } else {
        ban.className = 'u33-banner hidden';
      }
    }
    // 2) Active Emergency Quick-Response Card
    const ec = $('emergCard');
    if (!ec) return;
    const em = S.u33 && S.u33.emerg;
    if (!em || this.open) { ec.classList.add('hidden'); this._emKey = ''; return; }
    const def = emergDef(em.kind);
    if (!def) { ec.classList.add('hidden'); return; }
    const sec = Math.max(0, Math.ceil(em.ttl || 0));
    // update 35: build the card once per emergency and only update the countdown text afterwards. Rebuilding the buttons
    // every couple of seconds replaced them mid-tap, so on iPhone the tap landed on a button that no longer existed.
    if (this._emKey !== em.id || !ec.querySelector('[data-em]')) {
      this._emKey = em.id;
      ec.classList.remove('hidden');
      ec.innerHTML = `<div class="emerg-head"><span>${def.icon} ${esc(def.title)}</span><span class="emerg-secs">${sec}s</span></div>
      <div class="emerg-desc">${esc(def.desc(S, em))}</div>
      <div class="emerg-btns">${def.choices.map((ch, idx) => `<button class="emerg-btn ${idx === 0 ? 'primary' : ''}" data-em="${esc(ch.id)}"><span>${esc(ch.label)}</span><small>${esc(ch.hint)}</small></button>`).join('')}</div>`;
    } else {
      ec.classList.remove('hidden');
      const t = ec.querySelector('.emerg-secs'); if (t && t.textContent !== sec + 's') t.textContent = sec + 's';
    }
    if (!ec._emBound) {
      ec._emBound = true;
      // one delegated handler on the card itself, so it keeps working whatever happens to the buttons
      const choose = (btn) => {
        if (!btn || ec._emBusy) return;
        ec._emBusy = true; setTimeout(() => { ec._emBusy = false; }, 400);
        let r = null;
        try { r = this.g.T.send({ type: 'emergChoice', choice: btn.dataset.em }); } catch (e) { console.warn('emergency choice', e); }
        if (r && r.ok) { this.toast(`Emergency handled! +${fmtMoney(r.paid)} · +${r.xp} XP`, 'imp'); ec.classList.add('hidden'); this._emKey = ''; }
        else if (r && r.why) this.toast(r.why, 'bad');
      };
      ec.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-em]'); if (b) choose(b); });
    }
  }

  renderCoach() {
    this.renderU33Hud();
    const S = this.S, el = $('coach'), I = S.intro;
    if (!I || I.step === 'done') { if (!this.renderArcCoach(el) && !this.renderCrewCoach(el) && !this.renderLandCoach(el)) el.classList.add('hidden'); return; }
    if (this.open || (this.g.mode === 'build' && I.step !== 'build')) { el.classList.add('hidden'); return; }
    el.classList.remove('arc');
    const i = TUT.findIndex(t => t.id === I.step);
    if (i < 0) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    // update 28: a compact card by default (one short line, so the airstrip stays in view); "More" shows the full explanation
    const full = !!this._tutFull;
    const html = full ? this.g.tutText() : this.g.tutShort();
    // update 9: "Walk there" only when there is somewhere to walk: the stand once the plane is down, then the fuel truck
    const me = S.players[this.g.me], fv = S.vehicles.find(v => v.type === 'fuel');
    const canWalk = I.step === 'marshal' || (I.step === 'fuel' && !!fv && !me.vehicle);
    const mini = I.step === 'land';
    const key = I.step + '|' + html + '|' + canWalk + '|' + full;
    if (this._coachKey === key) return;
    this._coachKey = key;
    const canSkip = DEV && this.g.T.kind !== 'guest';
    el.classList.toggle('brief', mini);
    el.classList.toggle('compact', !full);
    el.innerHTML = `<div class="step">Step ${i + 1}/${TUT.length} · ${esc(TUT[i].title)}</div><div class="ctx">${html}</div>
      ${mini ? '' : `<div class="row">${full ? `<div class="dots">${TUT.map((t, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div>` : ''}<span style="flex:1"></span><button id="tutMore">${full ? 'Less' : 'More'}</button>${canWalk ? '<button id="tutWalk">🚶 Walk there</button>' : ''}${canSkip ? `<button id="tutSkip">${I.step === 'build' ? 'Done' : 'Skip'}</button>` : ''}</div>`}`;
    if (canSkip && $('tutSkip')) $('tutSkip').onclick = () => this.g.skipTutorial();
    if ($('tutWalk')) $('tutWalk').onclick = () => this.g.walkToStand();
    if ($('tutMore')) $('tutMore').onclick = () => { this._tutFull = !this._tutFull; this._coachKey = null; this.renderCoach(); };
  }

  // ------------------------------------------------------------ update 11: coached first airline contract
  arcText() {
    const S = this.S, a = S.arc, cost = BUILD.regional.cost, T = contractTerms('prairie');
    const pf = S.flights.find(f => f.airline === 'prairie' && f.phase !== 'departed');
    const need = pf ? [pf.needsFuel && !pf.fueled ? 'fuel it (fuel truck → ⛽ Refuel)' : '', !pf.bags ? 'load its bags (baggage cart, or hire a handler)' : ''].filter(Boolean) : [];
    switch (a.step) {
      case 'save': return `✈️ Level ${ARC.level}! Airlines pay far more than Cessnas. Save up <b>${fmtMoney(cost)}</b> for a Regional Terminal (you have ${fmtMoney(S.wallet)}).<div class="meter"><i style="width:${Math.min(100, Math.round(S.wallet / cost * 100))}%"></i></div>`;
      case 'place': return `You can afford it! Tap the blue <b>hammer</b> → <b>🏢 Regional Terminal</b>. The ghost starts at the best spot near your taxiways, with its gates facing you. Check it, <b>Rotate</b> if you like, then <b>Place</b>.`;
      case 'connect': if (this._connDone && S.objects.some(o => o.id === this._connDone)) return `✓ Connected! The apron is linked to your taxiways, so planes can reach the gates. 📻 Prairie Hop is about to review your airport…`;   // update 15: no stale warning once connected
        return `Planes can't reach the gates yet (<b>⚠ No taxi route</b>). Tap <b>Lay connector</b> to link the apron to your taxiways with a couple of blocks, or draw them yourself.`;
      case 'offer': return `The terminal is connected. 📻 Prairie Hop is reviewing your airport…`;
      case 'accept': return `✉️ Prairie Hop sent an offer: about ${fmtMoney(T.visit)} per visit. Read the terms and <b>sign</b> (also under hammer → Airlines).`;
      case 'arrive': return `✍️ Contract signed! A Prairie Hop turboprop is on its way. <b>Prairie Hop's crew will cover this first flight</b>: keep the runway clear and the gate free.`;
      case 'serve': return `🛩️ ${pf ? pf.call : 'The turboprop'} is at the gate. <b>Prairie Hop's crew will cover this first flight</b>: it boards, gets bags and fuel, then pushes back and <b>you get paid</b> in about a minute.${need.length && S.vehicles.some(v => v.type === 'fuel') ? ' (Beat them to the fuel with your truck to keep the margin.)' : ''}`;
    }
    return '';
  }
  renderArcCoach(el) {
    const S = this.S, a = S.arc;
    if (!a || a.step === 'done' || a.step === 'wait' || S.testMode || this.open) return false;
    if (this.g.mode === 'build' && a.step !== 'connect') return false;   // update 12: the build bar explains placing; the coach stays for drawing the connector
    const i = ARC_STEPS.findIndex(s => s.ids.includes(a.step)); if (i < 0) return false;
    // update 30: "save up for the Regional Terminal" is a one-time heads-up, not a banner that sits there while you earn the money:
    // it says "Got it" / ×, goes away by itself after ~9 s, and the dismissal is saved (the same info lives in Airlines and Goals)
    if (a.step === 'save') return this.renderSaveHint(el);
    this._saveHintT && (clearTimeout(this._saveHintT), this._saveHintT = null);
    const term = S.objects.find(o => o.type === 'building' && BUILD[o.kind] && BUILD[o.kind].tier >= 2);
    const pf = S.flights.find(f => f.airline === 'prairie' && f.phase !== 'departed');
    const html = this.arcText();
    const btn = a.step === 'accept' ? '<button id="arcOpen">Open offer</button>' : a.step === 'connect' && term ? `<button id="arcConn" ${this._connDone === term.id ? 'disabled' : ''}>${this._connDone === term.id ? '✓ Connected' : '🛣️ Lay connector'}</button><button id="arcShow">📍 Show me</button>` : (['connect', 'offer', 'serve'].includes(a.step) && (term || pf)) ? '<button id="arcShow">📍 Show me</button>' : '';
    const key = 'arc|' + a.step + '|' + html + '|' + (S.contracts.prairie ? S.contracts.prairie.state : '');
    el.classList.remove('hidden'); if (this._coachKey === key) return true;
    this._coachKey = key;
    el.classList.remove('brief'); el.classList.add('arc');
    el.innerHTML = `<div class="step">Airline contract · Step ${i + 1}/${ARC_STEPS.length} · ${esc(ARC_STEPS[i].title)}</div><div>${html}</div>
      <div class="row"><div class="dots">${ARC_STEPS.map((t, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div><span style="flex:1"></span>${btn}</div>`;
    if ($('arcOpen')) $('arcOpen').onclick = () => this.openOffer('prairie');
    if ($('arcConn')) $('arcConn').onclick = () => { if ($('arcConn').disabled) return; $('arcConn').disabled = true; const r = this.g.T.send({ type: 'connectApron', id: term.id }); if (r.ok) { this._connDone = term.id; $('arcConn').textContent = '✓ Connected'; } else $('arcConn').disabled = false; this.toast(r.ok ? (r.placed ? `🛣️ Laid ${r.placed} taxiway block${r.placed > 1 ? 's' : ''} to the apron` : 'Already connected, nothing charged') : (r.why || 'Can’t connect'), r.ok ? '' : 'bad'); this._coachKey = null; this.g.updateHUD(true); };
    if ($('arcShow')) $('arcShow').onclick = () => { const t = (a.step === 'serve' && pf) ? pf : term; if (t) this.g.focusOn(t.x, t.z); };
    return true;
  }
  // update 30: the Regional Terminal heads-up (arc step 'save'): dismissible, auto-dismissing, remembered in S.u30.hide.arcSave
  renderSaveHint(el) {
    const S = this.S, cost = BUILD.regional.cost;
    if (hintHidden(S, 'arcSave')) { this._saveHintT && (clearTimeout(this._saveHintT), this._saveHintT = null); this._saveHintShown = false; return false; }
    el.classList.remove('hidden'); el.classList.remove('brief'); el.classList.add('arc');
    const pct = Math.min(100, Math.round(S.wallet / cost * 100));
    if (this._coachKey !== 'savehint') {
      this._coachKey = 'savehint';
      el.innerHTML = `<div class="step">Get a terminal<button id="hintX" class="hintx" aria-label="Dismiss">×</button></div><div>✈️ Level ${ARC.level}! Airlines pay far more than Cessnas. Save up <b>${fmtMoney(cost)}</b> for a Regional Terminal (you have <span id="hintWal">${fmtMoney(S.wallet)}</span>).<div class="meter"><i id="hintMeter" style="width:${pct}%"></i></div></div>
        <div class="row"><span class="muted" style="flex:1;font-size:11.5px;font-weight:700">Find this again under Goals 🎯 or Build → Airlines.</span><button id="hintOk">Got it</button></div>`;
      const dis = () => { if (this._saveHintT) { clearTimeout(this._saveHintT); this._saveHintT = null; } this._coachKey = null; el.classList.add('hidden'); this.g.T.send({ type: 'dismiss', key: 'arcSave' }); };
      $('hintOk').onclick = dis; $('hintX').onclick = dis;
      if (this._saveHintT) clearTimeout(this._saveHintT);
      this._saveHintT = setTimeout(() => { this._saveHintT = null; if (this.S && this.S.arc && this.S.arc.step === 'save' && !hintHidden(this.S, 'arcSave')) dis(); }, 9000);
    } else { const w = $('hintWal'), m = $('hintMeter'); if (w) w.textContent = fmtMoney(S.wallet); if (m) m.style.width = pct + '%'; }
    return true;
  }
  // update 30: the Regional Terminal goal as a normal card (Goals + Airlines), so nothing is lost when the heads-up is dismissed
  terminalGoalRow() {
    const S = this.S, a = S.arc; if (!a || !['save', 'place'].includes(a.step) || S.testMode) return '';
    const cost = BUILD.regional.cost, pct = Math.min(100, Math.round(S.wallet / cost * 100)), hid = hintHidden(S, 'arcSave');
    return `<div class="row" id="termGoal"><div style="font-size:26px">🏢</div><div class="grow"><div class="t1">Next: a Regional Terminal (${fmtMoney(cost)})</div><div class="t2">${a.step === 'place' ? 'You can afford it! Build → 🏢 Regional Terminal opens Prairie Hop, your first airline.' : `Airlines (Level ${ARC.level}+) need a terminal with a gate. You have ${fmtMoney(S.wallet)} (${pct}%).`}</div><div class="meter"><i style="width:${pct}%"></i></div></div>${hid && a.step === 'save' ? '<button class="btn small" id="termHint">Show tip</button>' : ''}</div>`;
  }
  // update 17: road access + parking, shown in the Airport tab
  landsideRows() {
    const S = this.S; if (!S.ls) return '';
    const a = airlineAccess(S), by = S.stats.by || {};
    const share = a.terminals ? Math.round(expectedShare(S) * 100) : null;
    return `<h3>Ground access</h3>
      <div class="kv"><span>🛣️ Road to the terminal</span><span>${a.terminals ? (a.connected ? '✓ Connected to Hwy 9' : (S.ls.legacy ? 'Old access (build a road)' : '✕ No road yet')) : (a.shack ? '✓ Pilot Shack connected' : 'No terminal yet')}</span></div>
      <div class="kv"><span>🅿️ Parking</span><span>${a.total ? `${a.taken}/${a.total} spaces used (${[a.lots ? `${a.lots} lot${a.lots > 1 ? 's' : ''}` : '', a.garages ? `${a.garages} garage${a.garages > 1 ? 's' : ''}` : ''].filter(Boolean).join(' + ')})` : (a.lotsAll || a.garagesAll) ? 'Parking not reached by road' : 'No lots yet'}</span></div>
      ${S.objects.some(o => o.type === 'building' && o.kind === 'subway') ? `<div class="kv"><span>🚇 Riding the people mover</span><span>~${Math.round(U26.subway.share * 100)}% of travelers · ${(S.ls.rode || 0).toLocaleString()} parties so far</span></div>` : ''}
      ${rentalConnected(S) ? `<div class="kv"><span>🚙 Returning a rental</span><span>~${Math.round(U26.rental.returnShare * 100)}% need no space · ${(S.ls.returned || 0).toLocaleString()} so far</span></div>` : ''}
      ${share !== null ? `<div class="kv"><span>🧳 Travelers making it</span><span>~${share}%${S.ls.turnedAway ? ` · ${S.ls.turnedAway} car${S.ls.turnedAway > 1 ? 's' : ''} found no space` : ''}</span></div><div class="meter ${share < 45 ? 'bad' : share < 80 ? 'warn' : ''}"><i style="width:${share}%"></i></div>` : ''}
      <div class="kv"><span>🚗 Paid parking so far</span><span>${fmtMoney((by.carpark || 0) + (by.garage || 0))}${by.garage ? ` (garage ${fmtMoney(by.garage)})` : ''}</span></div>
      <div class="kv"><span>🛍️ Shops inside so far</span><span>${fmtMoney(by.shops || 0)}</span></div>`;
  }
  // update 17: gentle, dismissible coaching for the road and the first parking lot (only after the airline and crew beats)
  landCoachStep() {
    const S = this.S; if (!S.ls || S.testMode) return null;
    if (!S.arc || S.arc.step !== 'done') return null;
    if (S.crewArc && !['done', 'wait'].includes(S.crewArc.step)) return null;
    const a = airlineAccess(S);
    if (!a.terminals) return null;
    if (!a.connected) return S.ls.legacy ? null : 'road';
    if (!a.total) return 'lot';
    if (a.free === 0 && (S.ls.turnedAway || 0) > 0) return 'full';
    return null;
  }
  renderLandCoach(el) {
    const S = this.S;
    if (this.open || this.g.mode === 'build') return false;
    const step = this.landCoachStep(); if (!step) return false;
    const later = this._lsLater && this._lsLater.step === step && performance.now() < this._lsLater.until;
    if (later) return false;
    const a = airlineAccess(S);
    const html = step === 'road' ? `🚗 Travelers can't drive to your terminal, so only a few turn up for each flight. Build a <b>🛣️ Road</b> from the <b>Hwy 9 access road</b> (it comes down to the north edge of your land) to the terminal's front curb. The last bit of driveway is paved for you.`
      : step === 'lot' ? `🛣️ The road reaches the terminal! Now add a <b>🚗 Parking lot</b> next to it: travelers need somewhere to park (12 spaces, ${fmtMoney(inc(LANDSIDE.fee))} a car).`
      : `🅿️ Your car park is full (${a.taken}/${a.total}) and travelers are turning around. Another <b>🚗 Parking lot</b> by the road lets more of them fly.`;
    const tool = step === 'road' ? 'road' : 'lot';
    const key = 'land|' + step + '|' + a.taken;
    el.classList.remove('hidden'); if (this._coachKey === key) return true;
    this._coachKey = key;
    el.classList.remove('brief'); el.classList.add('arc');
    el.innerHTML = `<div class="step">Ground access · ${step === 'road' ? 'Build a road' : step === 'lot' ? 'Add parking' : 'More parking'}</div><div>${html}</div>
      <div class="row"><span style="flex:1"></span><button id="lsLater" class="ghost">Later</button><button id="lsShow">📍 Show me</button><button id="lsBuild">${tool === 'road' ? '🛣️ Build road' : '🚗 Build lot'}</button></div>`;
    $('lsLater').onclick = () => { this._lsLater = { step, until: performance.now() + 8 * 60 * 1000 }; this._coachKey = null; el.classList.add('hidden'); };
    $('lsShow').onclick = () => { const t = S.objects.find(o => o.type === 'building' && BUILD[o.kind] && BUILD[o.kind].tier >= 2), se = spurEnd(S); if (t) this.g.focusOn(se && step === 'road' ? (t.x + se.x) / 2 : t.x, se && step === 'road' ? (t.z + se.z) / 2 : t.z); };   // update 24: between the terminal and the access road
    $('lsBuild').onclick = () => { this._buildHint = tool; this.g.enterBuild(tool); };
    return true;
  }
  // update 12: after the first payday, coach the player to hire a baggage cart + handler, then a fueler, and watch them drive
  renderCrewCoach(el) {
    const S = this.S, c = S.crewArc;
    if (!c || ['done', 'wait'].includes(c.step) || S.testMode || this.open || this.g.mode === 'build') return false;
    const i = CREW_BEAT.steps.indexOf(c.step); if (i < 0) return false;
    const hasBag = S.vehicles.some(v => v.type === 'bag'), money = (n) => fmtMoney(n);
    let html = '', btn = '', title = '';
    if (c.step === 'bag') {
      title = 'Hire a handler';
      const need = [!hasBag ? `buy a <b>Baggage cart</b> (${money(VEHICLES.bag.cost)}, Vehicles tab)` : '', !S.crews.ground ? `hire a <b>Baggage handler</b> (${money(CREWS.ground.wage)}/day, Crew tab)` : ''].filter(Boolean).join(', then ');
      const cost = (hasBag ? 0 : VEHICLES.bag.cost) + CREWS.ground.wage, short = S.wallet < cost;
      html = `🧰 Visit 1 needed Prairie Hop's own crew. For visit 2: ${need}.${short ? ` You have ${money(S.wallet)}; you need ${money(cost)}.<div class="meter"><i style="width:${Math.min(100, Math.round(S.wallet / cost * 100))}%"></i></div>` : ''}`;
      btn = `<button id="crOpen" data-t="${hasBag ? 'crew' : 'vehicles'}">${hasBag ? 'Open Crew' : 'Open Vehicles'}</button>`;
    } else if (c.step === 'fuel') {
      title = 'Hire a fueler';
      html = `⛽ Prairie Hop's truck filled flight 1, so you <b>missed ${money(c.missed || AC.regional.fuel - AC.regional.fuelCost)} of fuel sales</b> (the "missed fuel sales" line in the recap). Hire a <b>Fueler</b> (${money(CREWS.fuel.wage)}/day): they drive your fuel truck to every plane.`;
      btn = `<button id="crOpen" data-t="crew">Open Crew</button>`;
    } else if (c.step === 'tug') {
      title = 'Add a tug';
      const hasTug = S.vehicles.some(v => v.type === 'tug'), tc = vehicleCost(S, 'tug');
      const need = [!hasTug ? `Buy a <b>used pushback tug</b> (${money(tc)}, Vehicles tab)` : '', !S.crews.tug ? `hire a <b>Tug driver</b> (${money(CREWS.tug.wage)}/day, Crew tab)` : ''].filter(Boolean).join(', then ').replace(/^./, c => c.toUpperCase());
      const cost = (hasTug ? 0 : tc) + CREWS.tug.wage, short = S.wallet < cost;
      html = `🚜 Planes need a push back from the gate. ${need}. Until then Prairie Hop lends you its tug.${short ? ` You have ${money(S.wallet)}; you need ${money(cost)}.` : ''}`;
      btn = `<button id="crOpen" data-t="${hasTug ? 'crew' : 'vehicles'}">${hasTug ? 'Open Crew' : 'Open Vehicles'}</button>`;
    } else {
      title = 'Watch them work';
      const live = S.flights.find(f => f.airline && f.phase === 'parked');
      html = live ? `👀 <b>${esc(live.call)}</b> is at the gate: watch your fuel truck and baggage cart drive over by themselves.` : `👀 Crew on duty. The next Prairie Hop flight is about a minute away: watch the fuel truck and baggage cart drive to it by themselves.`;
      btn = `<button id="crWatch">📍 Watch crew</button>`;
    }
    const key = 'crew|' + c.step + '|' + html;
    el.classList.remove('hidden'); if (this._coachKey === key) return true;
    this._coachKey = key;
    el.classList.remove('brief'); el.classList.add('arc');
    el.innerHTML = `<div class="step">Crew · Step ${i + 1}/${CREW_BEAT.steps.length} · ${esc(title)}</div><div>${html}</div>
      <div class="row"><div class="dots">${CREW_BEAT.steps.map((t, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div><span style="flex:1"></span><button id="crLater" class="ghost">Later</button>${btn}</div>`;
    if ($('crOpen')) $('crOpen').onclick = () => this.openBuild($('crOpen').dataset.t);
    if ($('crWatch')) $('crWatch').onclick = () => this.g.watchCrew();
    $('crLater').onclick = () => { this.g.T.send({ type: 'crewBeat', skip: true }); this._coachKey = null; this.g.updateHUD(true); };
    return true;
  }
  openOffer(key) {
    const S = this.S, A = AIRLINES[key], c = S.contracts[key]; if (!A || !c) return;
    const T = contractTerms(key), C = AC[A.cls], every = LIVE.airlineEvery.map(s => Math.round(s / 60)).join('–');
    const row = (l, v) => `<div class="kv"><span>${l}</span><span>${v}</span></div>`;
    const live = c.state === 'active';
    this.openSheet(this.head(`<span style="display:inline-block;width:12px;height:12px;border-radius:4px;background:${A.color};margin-right:6px"></span>${esc(A.name)}`) + `
      <p class="muted">“${esc(A.pitch)}.” ${live ? 'This contract is active.' : 'Read the terms, then sign.'}</p>
      <div class="gone">
        ${row('✈️ Aircraft', `${C.name} · needs a ${T.needs}`)}
        ${row('💵 Each visit pays', `~${fmtMoney(T.visit)}`)}
        ${row('&nbsp;&nbsp;landing + parking + passengers', fmtMoney(T.fee))}
        ${row(`&nbsp;&nbsp;fuel margin (sell ${fmtMoney(inc(C.fuel))}, avgas ${fmtMoney(C.fuelCost)})`, fmtMoney(T.fuelMargin))}
        ${row('🕒 Flights', `about one every ${every} min while you play`)}
        ${row('🎯 On-time goal', `${T.ontime}% of flights`)}
        ${row('😠 Unhappy below', `${T.unhappy}% satisfaction`)}
        ${row('⭐ Weekly bonus', `+${T.weekXP} XP while at ${T.weekSat}%+`)}
        ${row('🧰 Your job', 'fuel, bags and pushback each turn, or hire crew')}
      </div>
      <p class="muted small">Planes park at your terminal gates. Late or ignored flights cost satisfaction and stars; a happy airline keeps coming back.</p>
      ${live ? '<button class="big blue" data-close>Close</button>' : `<button class="big green" id="offSign">✍️ Sign contract</button><button class="btn" id="offNo" style="width:100%;margin-top:8px">Not now</button>`}`);
    if ($('offSign')) $('offSign').onclick = () => { this.g.T.send({ type: 'contract', key, accept: true }); this.closeSheet(); this.g.updateHUD(true); this.toast(`✍️ Signed ${A.name}! Its first flight is on the way.`, 'lvl'); };
    if ($('offNo')) $('offNo').onclick = () => { this.g.T.send({ type: 'contract', key, accept: false }); this.closeSheet(); };
  }

  // ------------------------------------------------------------ sheets
  openSheet(html, live) {
    const wasOpen = !$('sheetWrap').classList.contains('hidden');
    $('sheet').style.animation = wasOpen ? 'none' : '';
    $('sheet').innerHTML = '<div class="grab"></div>' + html;
    $('sheetWrap').classList.remove('hidden');
    this.open = true; this.live = live || null; this.liveT = 0;
    $('coach').classList.add('hidden');
    $('sheet').querySelectorAll('[data-close]').forEach(b => b.onclick = () => this.closeSheet());
  }
  closeSheet() { this.closeInfo(); this.closedAt = performance.now();   // update 28: the world ignores the rest of the tap that closed a panel
    $('sheetWrap').classList.add('hidden'); this.open = null; this.live = null; this._coachKey = null;
    if (this.g.sel && this.g.mode !== 'build') this.g.sel = null;
  }
  refreshOpen() {
    if (!this.open || !this.live) return;
    this.liveT += 0.25;
    if (this.liveT >= 2 && performance.now() - this.lastTouch > 2500 && !document.activeElement.matches('textarea,input')) { this.liveT = 0; this.live(); }
  }
  head(title) { return `<h2><span>${title}</span><button class="x" data-close>✕</button></h2>`; }
  // update 25: a few live numbers on the new buildings' info sheets
  u25Info(S, o) {
    if (!['flightschool', 'diner', 'mxhangar', 'fuelfarm', 'fbo'].includes(o.kind)) return '';
    const by = S.stats.by || {}, kv = (a, b) => `<div class="kv"><span>${a}</span><span>${b}</span></div>`;
    let net = null; try { net = roadNet25(S); } catch (e) { }
    const sv = net && (net.svc || []).find(t => t.id === o.id);
    let h = kv('🛣️ Driveway', sv ? (sv.conn ? 'Paved to a road from Hwy 9 ✓' : 'Paved to a road (not linked to Hwy 9 yet)') : 'Run a road to the back (landside) to pave one');
    if (o.kind === 'flightschool') h += kv('🎓 Touch-and-goes so far', (S.stats.tng || 0).toLocaleString()) + kv('Lesson income so far', fmtMoney(by.lessons || 0)) + kv('Trainers flying now', S.flights.filter(f => f.trainer && f.phase !== 'parked').length);
    if (o.kind === 'diner') { const cars = (S.ls && S.ls.cars || []).filter(c => c.d === o.id && S.simTime >= c.t0 && S.simTime <= c.t1).length; h += kv('🍔 Food income so far', fmtMoney(by.diner || 0)) + kv('🚗 Local cars here now', `${cars} of ${U25.diner.spaces}${sv && sv.conn ? '' : ' (needs a road linked to Hwy 9)'}`); }
    if (o.kind === 'mxhangar') { const open = S.flights.filter(f => f.mx && !f.mx.done && f.phase === 'parked').length; h += kv('🔧 Jobs done so far', `${(S.stats.mx || 0).toLocaleString()} · ${fmtMoney(by.maintenance || 0)}`) + kv('Open jobs on the ramp', open) + kv('Mechanics', S.crews.mech ? `${S.crews.mech} hired (${fmtMoney(CREWS.mech.wage)}/day each)` : 'None yet: hire one in the Crew tab'); }
    if (o.kind === 'fuelfarm') { const ga = fuelCostOf(S, { cls: 'ga' }); h += kv('⛽ Fuel cost', `20% off: GA fill ${fmtMoney(AC.ga.fuelCost)} → ${fmtMoney(ga)} (margin ${fmtMoney(inc(AC.ga.fuel) - ga)})`) + kv('Truck refills', 'Up to 3 trucks at once, ~3x faster than the pump') + kv('Trucks filling now', S.vehicles.filter(v => v.type === 'fuel' && (v.refill === 'farm')).length); }
    if (o.kind === 'fbo') h += kv('💼 Business jets on the field', S.flights.filter(f => f.biz).length) + kv('VIP passenger fees so far', fmtMoney(by.vip || 0)) + kv('Each visit', `~${fmtMoney(inc(Math.round(BIZ.fees.landing * 1.25 + BIZ.fees.park)))} ramp fees, ${fmtMoney(inc(BIZ.fuel))} Jet-A sale, ${fmtMoney(inc(BIZ.vipFee))} per VIP`);
    return h;
  }

  // update 26: live numbers on the batch-2 buildings' info sheets
  u26Info(S, o) {
    if (!['deicepad', 'rental', 'cargo', 'garage', 'subway'].includes(o.kind)) return '';
    const by = S.stats.by || {}, kv = (a, b) => `<div class="kv"><span>${a}</span><span>${b}</span></div>`, u = S.u26 || {};
    let net = null; try { net = roadNet25(S); } catch (e) { }
    const sv = net && (net.svc || []).find(t => t.id === o.id);
    let h = kv('🛣️ Driveway', sv ? (sv.conn ? 'Paved to a road from Hwy 9 ✓' : 'Paved to a road (not linked to Hwy 9 yet)') : 'Run a road to the back (landside) to pave one');
    if (o.kind === 'deicepad') {
      const w = WX.current(S);
      h += kv('❄️ Right now', icing(S) ? `Icing (${WX.weatherLabel(w)}, ${w.tempF}°F): departures are de-iced on the pad` : `No icing (${w.tempF}°F): nothing to de-ice`)
        + kv('Flights kept on time', `${(u.saved || 0).toLocaleString()} · ${fmtMoney(by.winter || 0)} winter bonuses`)
        + kv('Without a pad', `Frost delays of ${U26.deice.wait[1]}–${U26.deice.wait[4]} s by size, and snow cancels ~${Math.round(U26.deice.cancel * 100)}% of airline flights`);
    }
    if (o.kind === 'rental') h += kv('🚙 Renters so far', `${(S.stats.renters || 0).toLocaleString()} · ${fmtMoney(by.rental || 0)}`) + kv('Each airline arrival', `~${Math.round(U26.rental.share * 100)}% of passengers rent at ${fmtMoney(inc(U26.rental.fee[0]))}–${fmtMoney(inc(U26.rental.fee[1]))}; half of VIPs at ${fmtMoney(inc(U26.rental.bizFee))}`) + kv('Parking relief', sv && sv.conn ? `~${Math.round(U26.rental.returnShare * 100)}% of departing travelers return a rental (no space needed)` : 'Needs a road linked to Hwy 9');
    if (o.kind === 'cargo') { const live = S.flights.filter(f => f.cargo).length; h += kv('📦 Freighters', `${cargoHours(S) ? 'Flying now (9 pm–6 am)' : 'Overnight only, 9 pm–6 am'} · ${live} on the field`) + kv('Freight income so far', `${(S.stats.cargo || 0).toLocaleString()} flights · ${fmtMoney(by.freight || 0)}`) + kv('Each visit', `${fmtMoney(inc(U26.cargo.fee.regional))} freight handling (jet freighter ${fmtMoney(inc(U26.cargo.fee.jet))}) + landing, parking and fuel. Needs a free 🅿️ ramp stand`); }
    if (o.kind === 'garage') { const g = net && (net.garages || []).find(x => x.id === o.id), n = (S.ls && S.ls.cars || []).filter(c => c.g === o.id && S.simTime >= c.t0 && S.simTime <= c.t1).length; h += kv('🅿️ Cars parked', `${n} of ${U26.garage.spaces}${g && g.conn ? '' : ' (needs a road linked to Hwy 9)'}`) + kv('Garage income so far', `${fmtMoney(by.garage || 0)} at ${fmtMoney(inc(U26.garage.fee))} a car`); }
    if (o.kind === 'subway') { let st = null; try { st = trainState(S, o); } catch (e) { } const nx = st ? (st.state === 'away' ? 'On its way from ' + st.T.edge : st.state === 'dwell' ? 'In the station now' : st.state === 'arriving' ? 'Arriving now' : 'Just left') : ''; h += kv('🚇 Train', nx) + kv('Travelers riding', `${(S.ls && S.ls.rode || 0).toLocaleString()} parties · ${fmtMoney(by.transit || 0)} in fares`) + kv('Effect', `~${Math.round(U26.subway.share * 100)}% of each flight's travelers come by train: no road or parking needed`); }
    return h;
  }


  // update 33: live details + Weather Station 3-tier upgrade UI
  u33Info(S, o) {
    const k = o.kind;
    if (!['weatherstation', 'obsdeck', 'skydive', 'helipad', 'celllot', 'security', 'museum', 'catering', 'longpark', 'solarfarm', 'mover', 'crewbase'].includes(k)) return '';
    const by = S.stats.by || {}, kv = (a, b) => `<div class="kv"><span>${a}</span><span>${b}</span></div>`;
    let h = '';
    if (k === 'weatherstation') {
      const tr = Math.max(1, Math.min(3, Math.round(o.tier || 1)));
      const spec = U33.wxTiers[tr];
      h += kv('📡 Current tier', `Tier ${tr}: ${spec.name}`)
        + kv('🌤️ Forecast range', tr === 1 ? 'Today & Tomorrow (2 days)' : tr === 2 ? '3-Day Forecast' : '7-Day Forecast (max)');
      if (tr < 3) {
        const nxt = U33.wxTiers[tr + 1];
        const locked = !S.testMode && S.level < nxt.level;
        h += `<button class="big blue" id="upgWx" style="margin-top:8px;width:100%" ${locked ? 'disabled' : ''}>⬆️ Upgrade to Tier ${tr + 1}: ${nxt.name} (${locked ? 'Lv' + nxt.level : fmtMoney(nxt.cost)})</button>`;
      } else {
        h += kv('Status', '✅ Max tier — full 7-day Doppler forecast active');
      }
    }
    if (k === 'helipad') h += kv('🚁 Chopper traffic', 'Medevac, news & scenic tour helicopters land here') + kv('Helipad revenue', fmtMoney(by.helipad || 0));
    if (k === 'obsdeck') h += kv('🔭 Happiness boost', '+8% passenger happiness') + kv('Visitor donations', fmtMoney(by.obsdeck || 0));
    if (k === 'museum') h += kv('🏛️ Ticket revenue', fmtMoney(by.museum || 0)) + kv('Daily sales', `+${fmtMoney(inc(U33.museum.nightly))}/day + tour groups`);
    if (k === 'catering') h += kv('🍱 Catering revenue', fmtMoney(by.catering || 0)) + kv('Effect', 'Trucks service parked jets (+5% happiness)');
    if (k === 'security') h += kv('🚔 Safety boost', '+8% safety · -15% gate wait') + kv('Incident bonuses', fmtMoney(by.security || 0));
    if (k === 'mover') h += kv('🚝 Passenger boost', '+15% airline passenger fees + inter-terminal transfers');
    if (k === 'celllot') h += kv('📱 Curb relief', `+${U33.celllot.spaces} landside pickup spaces when road-connected`);
    if (k === 'solarfarm') h += kv('☀️ Cost savings', '-20% crew wages & wholesale fuel costs') + kv('Grid credits', fmtMoney(by.solar || 0));
    if (k === 'skydive') h += kv('🪂 Drop zone', 'Clear-day tandem jump sorties') + kv('Jump fees', fmtMoney(by.skydive || 0));
    if (k === 'crewbase') h += kv('🧑‍✈️ Airline bonus', '+20% airline landing & passenger payouts') + kv('Sim revenue', fmtMoney(by.crewbase || 0));
    if (k === 'longpark') h += kv('🚌 Capacity', `+${U33.longpark.spaces} parking spaces + shuttle buses to terminals`);
    return h;
  }

  // update 16: price text for a build card (just the price; rent and the rest are in the info popup)
  buildPrice(k) {
    const S = this.S, B = BUILD[k];
    if (k === 'bulldoze') return '🗑️';
    if (S.testMode) return 'Free';
    return fmtMoney(B.cost) + (B.kind === 'block' || k === 'pave' ? '/blk' : k === 'papi' ? '/end' : '');
  }
  // update 16: one small popup for descriptions: long-press a card, or tap its i
  infoPop(html, hold) {
    this.closeInfo();
    const d = document.createElement('div'); d.className = 'infopop'; d.id = 'infopop';
    d.innerHTML = `<div class="ipcard" role="dialog">${html}<button class="btn blue ipx" data-ipx>Got it</button></div>`;
    let swallow = !!hold;
    if (swallow) setTimeout(() => { swallow = false; }, 1000);
    d.onclick = (e) => { if (swallow) return; if (e.target === d || e.target.closest('[data-ipx]')) this.closeInfo(); };
    document.body.appendChild(d);
    this._infoKey = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); this.closeInfo(); } };
    document.addEventListener('keydown', this._infoKey, true);
  }
  closeInfo() { const d = document.getElementById('infopop'); if (d) d.remove(); if (this._infoKey) { document.removeEventListener('keydown', this._infoKey, true); this._infoKey = null; } }
  itemInfo(k, hold) {
    const S = this.S, B = BUILD[k]; if (!B) return;
    const lock = toolLocked(S, k);
    const rentTxt = k === 'standS' ? RENT.tiedown : k === 'standM' ? RENT.stand[2] : k === 'standL' ? RENT.stand[3] : (B.rent || 0);
    const price = k === 'bulldoze' ? '' : S.testMode ? 'Free' : fmtMoney(B.cost) + (B.kind === 'block' || k === 'pave' ? ' per block' : k === 'papi' ? ' per runway end' : '');
    const bits = [B.level ? `Level ${B.level}` : '', price, rentTxt ? `+${fmtMoney(inc(rentTxt))}/night` : ''].filter(Boolean).join(' · ');
    this.infoPop(`<div class="ipi">${B.icon}</div><div class="ipn">${esc(B.name)}</div><div class="ipm">${bits}</div>${lock ? `<div class="ipl">🔒 ${esc(lock)}</div>` : ''}<p>${esc(B.desc || '')}</p>`, hold);
  }
  buildCat() { return this._bcat && BUILD_CATS.some(c => c.id === this._bcat) ? this._bcat : BUILD_CATS[0].id; }   // update 20
  insideInfo(k, hold) {   // update 19
    const S = this.S, D = INSIDE[k]; if (!D) return;
    const b = buildingOf(S, S.players[this.g.me]), lock = k === 'remove' || !b ? null : itemLocked(S, b, k);
    const LONG = { seat: 'A row of seats. Travelers rest here before their flight; more seats make the terminal feel roomy.', plant: 'Potted greenery. Pure decoration.', vending: 'Snacks and drinks: a little income from every traveler.', art: 'A framed piece for the walls or floor. Pure decoration.', cafe: 'Coffee and pastries. Earns per traveler and needs restocking now and then.', kiosk: 'Self check-in. Shorter queues mean travelers have more time (and money) for the shops.', infodesk: 'With a check-in agent hired, lost travelers get helped automatically.', news: 'Magazines, snacks and gifts. Earns per traveler.', shop: 'A bigger store. Earns more per traveler.', food: 'Several counters in one. Earns well; needs restocking.', dutyfree: 'The big earner for international travelers.', remove: 'Tap one of your own items to take it out and get half the price back. Built-in fixtures stay.' };
    const bits = [D.level ? `Level ${D.level}` : '', D.tier > 1 ? TIER_NAME[D.tier] + '+' : '', k === 'remove' ? '' : S.testMode ? 'Free' : fmtMoney(D.cost), D.spend ? `~${fmtMoney(inc(D.spend))} per traveler` : ''].filter(Boolean).join(' · ');
    this.infoPop(`<div class="ipi">${D.icon}</div><div class="ipn">${esc(D.name)}</div><div class="ipm">${bits}</div>${lock ? `<div class="ipl">🔒 ${esc(lock)}</div>` : ''}<p>${esc(LONG[k] || D.short)}</p>`, hold);
  }
  trayInfo() {
    this.infoPop(`<div class="ipn">Building</div><p class="muted left">Tap an item to build it. Press and hold (or tap its <b>i</b>) to read what it does. 🔒 means it unlocks at the level shown in the corner; a ✓ means you already own one.</p><p class="muted left">Runways, taxiways and stands are grid blocks: tap a square, slide to paint a row, long-press a block to move it. 5+ runway blocks in a straight row make a runway. Buildings snap to the grid: drag the ghost, rotate, then Place. Planes only use pavement that connects.</p>${this.earlyBuys()}`);
  }

  // ------------------------------------------------------------ build tray
  openBuild(tab = 'build') {
    const S = this.S;
    if (this.g.mode === 'build' && tab === 'build' && !this.open) { /* reopen tray while building */ }
    const tabs = [['build', '🔨', 'Build'], ['land', '🌾', 'Land'], ['vehicles', '🚜', 'Vehicles'], ['crew', '👷', 'Crew'], ['airlines', '🤝', 'Airlines'], ['stats', '📊', 'Airport']];   // update 18: icon + short label on each tab
    const inB = buildingOf(S, S.players[this.g.me]);   // update 19: inside a terminal the tray opens on the Inside tab
    if (inB) { tabs.unshift(['inside', '🛋️', 'Inside']); if (tab === 'build') tab = 'inside'; }
    const render = () => {
      let body = '';
      if (tab === 'inside' && inB) {
        // update 20: same treatment as the Build tab: categories, roomy cards (name, short line, price), Remove as its own row
        const rs = roomState(S, inB, false), n = rs ? rs.items.length : 0, sp = spendPerPax(S, inB);
        const ICATS = INSIDE_CATS, icur = this._icat && ICATS.some(c => c.id === this._icat) ? this._icat : ICATS[0].id;
        const card = (k) => {
          const D = INSIDE[k], lock = itemLocked(S, inB, k);
          const price = S.testMode ? 'Free' : fmtMoney(D.cost);
          const lvl = lock && D.level && !S.testMode && S.level < D.level ? `<span class="pip" aria-hidden="true">${D.level}</span>` : '';
          const mine = (ICATS.find(c => c.keys.includes(k)) || {}).id;
          return `<div class="card ${mine === icur ? '' : 'cat-off'} ${lock ? 'locked' : ''} ${this.g.iplace && this.g.iplace.k === k ? 'sel' : ''}" role="button" tabindex="0" data-itool="${k}" aria-label="${esc(D.name)}"><div class="ci">${D.icon}</div><div class="cn">${esc(D.name)}</div><div class="cd">${esc(D.short)}</div><div class="cp">${price}</div>${lvl}${lock ? '<span class="lk" aria-hidden="true">🔒</span>' : ''}<button class="ib" data-iinfo="${k}" aria-label="About ${esc(D.name)}">i</button></div>`;
        };
        body = `<div class="t2 inhead">${BUILD[inB.kind].icon} ${esc(BUILD[inB.kind].name)} · ${n} item${n === 1 ? '' : 's'} · shops ~$${sp.toFixed(2)} per traveler</div>
          <div class="cats" role="tablist">${ICATS.map(c => `<button class="cat ${c.id === icur ? 'on' : ''}" data-icat="${c.id}" role="tab" aria-selected="${c.id === icur}">${c.icon} ${c.name}</button>`).join('')}</div>
          <div class="grid named roomy">${INSIDE_ORDER.filter(k => k !== 'remove').map(card).join('')}</div>
          <button class="toolrow" data-itool="remove" aria-label="Remove">${INSIDE.remove.icon} <b>${esc(INSIDE.remove.name)}</b><span>${esc(INSIDE.remove.short)}</span></button>`;
      } else if (tab === 'build') {
        // update 20: decluttered: one category at a time (clear tabs), bigger cards with more room, Bulldoze as its own tool row.
        // Each card keeps its name, short line and price (update 18 style). Cards of other categories stay in the page but hidden.
        const cat = this.buildCat(), CATS = BUILD_CATS;
        if (this._buildHint) { const hc = CATS.find(c => c.keys.includes(this._buildHint)); if (hc) this._bcat = hc.id; }
        const cur = this.buildCat();
        const card = (k) => {
          const B = BUILD[k], lock = toolLocked(S, k);
          const price = this.buildPrice(k);
          const owned = !lock && ['tower', 'shack', 'fuelpump'].includes(k) && S.objects.some(o => o.type === 'building' && o.kind === k);   // update 8
          const lvl = lock && B.level ? `<span class="pip" aria-hidden="true">${B.level}</span>` : '';
          const mine = (CATS.find(c => c.keys.includes(k)) || {}).id;
          return `<div class="card ${mine === cur ? '' : 'cat-off'} ${lock ? 'locked' : ''} ${owned ? 'owned' : ''} ${this.g.tool === k ? 'sel' : ''} ${this._buildHint === k ? 'hint' : ''}" role="button" tabindex="0" data-tool="${k}" aria-label="${esc(B.name)}"><div class="ci">${B.icon}</div><div class="cn">${esc(B.name)}</div><div class="cd">${esc(B.short || B.desc || '')}</div><div class="cp">${price}</div>${lvl}${lock ? '<span class="lk" aria-hidden="true">🔒</span>' : owned ? '<span class="ok" aria-hidden="true">✓</span>' : ''}<button class="ib" data-info="${k}" aria-label="About ${esc(B.name)}">i</button></div>`;
        };
        body = `<div class="cats" role="tablist">${CATS.map(c => `<button class="cat ${c.id === cur ? 'on' : ''}" data-cat="${c.id}" role="tab" aria-selected="${c.id === cur}">${c.icon} ${c.name}</button>`).join('')}</div>
          <div class="grid named roomy">${BUILD_ORDER.filter(k => k !== 'bulldoze').map(card).join('')}</div>
          <button class="toolrow" data-tool="bulldoze" aria-label="Bulldoze">${BUILD.bulldoze.icon} <b>${esc(BUILD.bulldoze.name)}</b><span>${esc(BUILD.bulldoze.short || 'Remove blocks and buildings')}</span></button>`;
      } else if (tab === 'land') {
        const owned = S.parcels.filter(Boolean).length;
        body = `<div class="row"><div class="grow"><div class="t1">You own ${owned} of ${S.parcels.length} parcels</div><div class="t2">Farmland is cheap. Highway and city-edge land costs more, and some owners wait for a higher level or star rating. Prices rise as the airport grows: buy early.</div></div></div>
          <button class="big blue" id="landMode">Pick a parcel on the map</button>`;
      } else if (tab === 'vehicles') {
        body = Object.entries(VEHICLES).map(([k, V]) => {
          const n = S.vehicles.filter(v => v.type === k).length, lock = !S.testMode && S.level < V.level;
          const second = k === 'fuel' && n >= 1 ? `<div class="t2 tip">💡 You already have one. A 2nd truck earns nothing by itself: it only matters once a Fueler (${fmtMoney(CREWS.fuel.wage)} per 24 h of play) works shifts with it. Tie-downs and a T-hangar pay back much faster.</div>` : '';
          return `<div class="row"><div class="grow"><div class="t1">${V.name} <span class="muted">× ${n}</span></div><div class="t2">${lock ? '🔒 Level ' + V.level : S.testMode ? 'Free in Test mode' : fmtMoney(vehicleCost(S, k))}${k === 'tug' && !S.vehicles.some(v => v.type === 'tug') ? ' · your first one is a used tug (half price)' : ''}${k === 'plow' ? ' · clears runway snow' : k === 'fuel' ? ` · refuel parked planes (GA fill sells ${fmtMoney(AC.ga.fuel)}, avgas ${fmtMoney(AC.ga.fuelCost)}: +${fmtMoney(AC.ga.fuel - AC.ga.fuelCost)} margin)` : k === 'ops' ? ' · fixes lights' : ''}</div>${second}</div>
          <button class="btn ${lock ? '' : 'green'}" data-veh="${k}" ${lock ? 'disabled' : ''}>Add</button></div>`;
        }).join('') + `<p class="muted">New vehicles appear next to you. Walk up and tap Drive. Crews drive the ones you're not driving.</p>`;
      } else if (tab === 'crew') {
        let wage = 0; for (const k in S.crews) wage += (CREWS[k] ? CREWS[k].wage : 0) * S.crews[k];
        body = `<p class="muted">You start with no crew: you fuel, load bags, push back and clear planes yourselves. Hire help one job at a time${S.testMode ? '' : ` (hiring costs ${HIRE_FEE_DAYS} day's wage up front)`}. Crews keep working while you're both away, and more crew lets the airport handle more traffic.</p>`
          + Object.entries(CREWS).map(([k, C]) => `<div class="row"><div class="grow"><div class="t1">${C.name}</div><div class="t2">${C.job} ${fmtMoney(C.wage)} per 24 h of play, each.</div></div>
          <div class="stepper"><button data-crew="${k}" data-d="-1">−</button><span>${S.crews[k] || 0}</span><button data-crew="${k}" data-d="1">+</button></div></div>`).join('')
          + `<p class="muted">Crew pay: ${fmtMoney(wage)} per 24 h of play (real time, so a 30-minute game day costs 1/48 of that)${S.testMode ? ' (free in Test mode)' : ''}.</p>`;
      } else if (tab === 'airlines') {
        const entries = Object.entries(AIRLINES);
        body = this.terminalGoalRow() + entries.map(([k, A]) => {
          const c = S.contracts[k];
          const gateOk = S.objects.some(o => o.type === 'stand' && o.gate && o.size >= AC[A.cls].size);
          let status = c ? (c.state === 'active' ? 'Active' : c.state === 'offered' ? 'Offer waiting' : 'Declined') : (gateOk ? (S.testMode || S.level >= A.level ? 'Offer coming soon' : `Level ${A.level}`) : `Needs a ${['', '', 'Regional', 'Commuter+', 'International'][AC[A.cls].size]} gate`);
          const sat = c && c.state === 'active' ? `<div class="meter ${c.sat < 35 ? 'bad' : c.sat < 60 ? 'warn' : ''}"><i style="width:${c.sat}%"></i></div><div class="t2">Satisfaction ${Math.round(c.sat)}% · on-time ${c.flights ? Math.round(c.ontime / c.flights * 100) : 100}% of ${c.flights} (wants ${Math.round(A.ontime * 100)}%)</div>` : '';
          const btns = c && c.state === 'offered' ? `<button class="btn green small" data-acc="${k}">Terms</button><button class="btn small" data-dec="${k}">Not now</button>` : c && c.state === 'declined' ? `<button class="btn small" data-acc="${k}">Terms</button>` : '';
          return `<div class="row"><div style="width:10px;height:44px;border-radius:5px;background:${A.color}"></div><div class="grow"><div class="t1">${A.name}</div><div class="t2">${A.pitch} · ${status}</div>${sat}</div><div style="display:flex;flex-direction:column;gap:6px">${btns}</div></div>`;
        }).join('');
      } else if (tab === 'stats') {
        const st = computeStars(S), P = st.parts;
        const lv = S.level, next = Math.min(MAX_LEVEL, lv + 1);
        const rec = S.stats.recent.slice(-40);
        body = `<div class="stats"><div class="stat"><b>${lv}</b><span>Airport level</span></div><div class="stat"><b>${S.stars.toFixed(1)}★</b><span>Star rating</span></div><div class="stat"><b>${S.testMode ? '∞' : fmtMoney(S.wallet)}</b><span>Wallet</span></div>
          <div class="stat"><b>${S.stats.landings}</b><span>Landings</span></div><div class="stat"><b>${S.stats.diverts}</b><span>Diverted</span></div><div class="stat"><b>${rec.length ? Math.round(rec.reduce((a, r) => a + r.ok, 0) / rec.length * 100) + '%' : '—'}</b><span>On-time</span></div></div>
          <h3>Star rating parts</h3>
          ${[['On-time', P.ontime], ['Passenger happiness', P.happy], ['Safety', P.safety], ['Contracts', P.contract]].map(([n, v]) => `<div class="kv"><span>${n}</span><span>${Math.round(v * 100)}%</span></div><div class="meter ${v < .45 ? 'bad' : v < .65 ? 'warn' : ''}"><i style="width:${v * 100}%"></i></div>`).join('')}
          <h3>Next level</h3>
          <div class="row"><div class="grow"><div class="t1">Level ${next}: ${LEVEL_XP[next].toLocaleString()} XP (you have ${S.xp.toLocaleString()})</div><div class="t2">${esc(LEVEL_UNLOCKS[next] || '')}</div></div></div>
          <div class="kv"><span>Max runway (career)</span><span>${runwayCapFt(lv).toLocaleString()} ft</span></div>
          <div class="kv"><span>Income so far</span><span>${fmtMoney(S.stats.income)}</span></div>
          ${(() => { const by = S.stats.by || {}, tot = Math.max(1, S.stats.income), r = nightlyRent(S); const pc = (v) => Math.round((v || 0) / tot * 100) + '%'; return `<div class="kv"><span>⛽ Fuel sold</span><span>${fmtMoney(by.fuel || 0)} · ${pc(by.fuel)}</span></div><div class="kv"><span>⛽ Avgas bought</span><span>−${fmtMoney((S.stats.cost || {}).fuel || 0)}</span></div><div class="kv"><span>⛽ Fuel margin</span><span>${fmtMoney((by.fuel || 0) - ((S.stats.cost || {}).fuel || 0))}${by.fuel ? ' · ' + Math.round((1 - ((S.stats.cost || {}).fuel || 0) / by.fuel) * 100) + '%' : ' (GA fill: ' + fmtMoney(inc(AC.ga.fuel) - AC.ga.fuelCost) + ' each)'}</span></div><div class="kv"><span>🎁 Level-up bonuses</span><span>${fmtMoney(by.levelbonus || 0)}</span></div><div class="kv"><span>🏗️ Build goals</span><span>${fmtMoney(by.buildgoal || 0)}</span></div><div class="kv"><span>🌙 Overnight rent so far</span><span>${fmtMoney(by.rent || 0)}</span></div>${by.lessons ? `<div class="kv"><span>🎓 Flight School lessons</span><span>${fmtMoney(by.lessons)}</span></div>` : ''}${by.diner ? `<div class="kv"><span>🍔 Diner food</span><span>${fmtMoney(by.diner)}</span></div>` : ''}${by.maintenance ? `<div class="kv"><span>🔧 Maintenance jobs</span><span>${fmtMoney(by.maintenance)}</span></div>` : ''}${by.vip ? `<div class="kv"><span>💼 VIP passenger fees</span><span>${fmtMoney(by.vip)}</span></div>` : ''}${by.winter ? `<div class="kv"><span>❄️ Winter on-time bonuses</span><span>${fmtMoney(by.winter)}</span></div>` : ''}${by.rental ? `<div class="kv"><span>🚙 Rental cars</span><span>${fmtMoney(by.rental)}</span></div>` : ''}${by.freight ? `<div class="kv"><span>📦 Overnight freight</span><span>${fmtMoney(by.freight)}</span></div>` : ''}${by.garage ? `<div class="kv"><span>🅿️ Parking garage</span><span>${fmtMoney(by.garage)}</span></div>` : ''}${by.transit ? `<div class="kv"><span>🚇 Subway fares</span><span>${fmtMoney(by.transit)}</span></div>` : ''}<div class="kv"><span>Rent tonight</span><span>${fmtMoney(inc(r.total))}${r.rows.length ? ' (' + r.rows.map(x => x.n + ' ' + x.name).join(', ') + ')' : ''}</span></div>`; })()}
          ${this.landsideRows()}
          <div class="kv"><span>Crew pay so far</span><span>${fmtMoney(S.stats.wages)}</span></div>
          <p class="muted">XP: GA landing 8, regional 15, mainline 25, widebody 40; builds 15/40/100; repairs 20–40; weather survived 10–30; contract week 75.</p>`;
      }
      this.openSheet(this.head(tab === 'stats' ? esc(S.name || 'Meadowfield') : `<button class="ib tray" data-trayinfo aria-label="How building works">i</button>`) + `<div class="tabs">${tabs.map(([k, ic, n]) => `<button class="tab ${k === tab ? 'on' : ''}" data-tab="${k}" aria-label="${n}">${ic} ${n}</button>`).join('')}</div>` + body, tab === 'stats' || tab === 'airlines' ? () => { const y = $('sheet').scrollTop; render(); $('sheet').scrollTop = y; } : null);
      const sh = $('sheet');
      sh.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
      sh.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { this._bcat = b.dataset.cat; this._buildHint = null; const y = sh.scrollTop; render(); $('sheet').scrollTop = y; });   // update 20
      sh.querySelectorAll('[data-icat]').forEach(b => b.onclick = () => { this._icat = b.dataset.icat; const y = sh.scrollTop; render(); $('sheet').scrollTop = y; });
      { const hc = sh.querySelector('.card.hint'); if (hc) { hc.scrollIntoView({ block: 'center' }); clearTimeout(this._hintT); this._hintT = setTimeout(() => { this._buildHint = null; }, 5000); } }   // update 14: the prep checklist points at the cheap option
      sh.querySelectorAll('[data-tool]').forEach(b => {
        const k = b.dataset.tool;
        let t = null, sx = 0, sy = 0;
        const stop = () => { clearTimeout(t); t = null; };
        b.addEventListener('pointerdown', (e) => { if (e.target.closest('[data-info]')) return; sx = e.clientX; sy = e.clientY; stop(); t = setTimeout(() => { t = null; b._lp = performance.now(); this.itemInfo(k, true); try { navigator.vibrate && navigator.vibrate(12); } catch (er) { } }, 450); });
        b.addEventListener('pointermove', (e) => { if (t && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) stop(); });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, stop));
        b.addEventListener('contextmenu', (e) => e.preventDefault());
        b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } };
        b.onclick = (e) => {
          if (e.target.closest('[data-info]')) return;
          if (b._lp && performance.now() - b._lp < 700) { b._lp = 0; return; }   // the press that opened the popup is not a tap
          const lock = toolLocked(S, k);
          if (lock) return this.toast(lock, 'bad');
          this.g.enterBuild(k);
        };
      });
      sh.querySelectorAll('[data-info]').forEach(b => b.onclick = (e) => { e.stopPropagation(); this.itemInfo(b.dataset.info); });
      sh.querySelectorAll('[data-itool]').forEach(b => {   // update 19: inside items, same card behavior as the build tray
        const k = b.dataset.itool;
        let t = null, sx = 0, sy = 0;
        const stop = () => { clearTimeout(t); t = null; };
        b.addEventListener('pointerdown', (e) => { if (e.target.closest('[data-iinfo]')) return; sx = e.clientX; sy = e.clientY; stop(); t = setTimeout(() => { t = null; b._lp = performance.now(); this.insideInfo(k, true); }, 450); });
        b.addEventListener('pointermove', (e) => { if (t && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) stop(); });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, stop));
        b.addEventListener('contextmenu', (e) => e.preventDefault());
        b.onclick = (e) => {
          if (e.target.closest('[data-iinfo]')) return;
          if (b._lp && performance.now() - b._lp < 700) { b._lp = 0; return; }
          const lock = k === 'remove' ? null : itemLocked(S, inB, k);
          if (lock) return this.toast(lock, 'bad');
          this.g.enterIBuild(k);
        };
      });
      sh.querySelectorAll('[data-iinfo]').forEach(b => b.onclick = (e) => { e.stopPropagation(); this.insideInfo(b.dataset.iinfo); });
      if (sh.querySelector('[data-trayinfo]')) sh.querySelector('[data-trayinfo]').onclick = () => this.trayInfo();
      if ($('landMode')) $('landMode').onclick = () => this.g.enterBuild('land');
      sh.querySelectorAll('[data-veh]').forEach(b => b.onclick = () => { const r = this.g.T.send({ type: 'buyVehicle', vtype: b.dataset.veh }); this.toast(r.ok ? `${VEHICLES[b.dataset.veh].name} added next to you` : r.why, r.ok ? '' : 'bad'); render(); });
      sh.querySelectorAll('[data-crew]').forEach(b => b.onclick = () => { const r = this.g.T.send({ type: 'hire', crew: b.dataset.crew, delta: +b.dataset.d }); if (!r.ok && r.why) this.toast(r.why, 'bad'); render(); });
      sh.querySelectorAll('[data-acc]').forEach(b => b.onclick = () => this.openOffer(b.dataset.acc));   // update 11: read the terms first
      if (sh.querySelector('#termHint')) sh.querySelector('#termHint').onclick = () => { this.g.T.send({ type: 'dismiss', key: 'arcSave', show: true }); this._coachKey = null; this.toast('The tip will show again when you are back in the field'); render(); };   // update 30
      sh.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'contract', key: b.dataset.dec, accept: false }); render(); });
    };
    render();
  }

  parcelLabel(i) {
    const S = this.S, R = parcelRect(i), pr = parcelPrice(R.c, R.r, S.level);
    return S.testMode ? 'Free' : fmtMoney(pr.price);
  }
  showParcel(i) {
    const S = this.S, R = parcelRect(i), pr = parcelPrice(R.c, R.r, S.level);
    if (S.parcels[i]) return this.toast('You already own this parcel');
    const gate = !S.testMode && (S.level < pr.needLevel ? `Owner won't sell until level ${pr.needLevel}.` : S.stars < pr.needStars ? `Owner wants a ${pr.needStars}★ airport.` : '');
    this.openSheet(this.head('Land parcel') + `<div class="row"><div class="grow"><div class="t1">${pr.zone[0].toUpperCase() + pr.zone.slice(1)} parcel · ${ft(70)} × ${ft(70)} ft</div><div class="t2">${S.testMode ? 'Free in Test mode' : fmtMoney(pr.price)}${gate ? ' · ' + gate : ''}</div></div></div>
      <button class="big blue" id="buyP" ${gate ? 'disabled' : ''}>Buy parcel</button>`);
    $('buyP').onclick = () => { const r = this.g.T.send({ type: 'buyParcel', i }); this.toast(r.ok ? 'Parcel bought! Trees cleared and ready to build.' : r.why, r.ok ? '' : 'bad'); this.closeSheet(); };
  }

  // update 7: delete a saved airport from the title or Settings list
  askDelete(code, then) {
    if (this.g.T.kind === 'guest' && this.S && this.S.code === code) {
      this.toast("Leave the room first, then delete this copy from the title screen", 'bad');
      return;
    }
    const s = LocalTransport.saves().find(x => x.code === code);
    const name = (s && s.name) || code;
    this.confirm('Delete ' + name + '?', "This can't be undone.", 'Delete', () => {
      const T = this.g.T, open = this.S && this.S.code === code;
      if (open && T.kind === 'guest') { this.toast("Leave the room first", 'bad'); return; }
      if (open && T.hosting) T.stopHosting();
      if (open) T.S = null;   // Game.S is a getter onto T.S; do not assign g.S
      LocalTransport.remove(code);
      if (open) { location.reload(); return; }
      this.toast('Deleted ' + name);
      then && then();
    });
  }

  confirm(title, text, okLabel, onOk, onCancel) {
    this.openSheet(this.head(esc(title)) + (text ? `<p class="muted">${esc(text)}</p>` : '') + `<div style="display:flex;gap:8px"><button class="big" id="cNo">Cancel</button><button class="big blue" id="cYes">${esc(okLabel)}</button></div>`);
    $('cNo').onclick = () => { this.closeSheet(); onCancel && onCancel(); };
    $('cYes').onclick = () => { this.closeSheet(); onOk(); };
  }

  // ------------------------------------------------------------ info cards
  showInfo(ent) {
    const S = this.S, o = ent.obj;
    let html = '';
    const render = () => {
      if (ent.kind === 'flight') {
        const f = S.flights.find(x => x.id === o.id);
        if (!f) { this.closeSheet(); return; }
        const A = f.airline ? AIRLINES[f.airline] : null;
        const pilot = f.pilot !== undefined && S.pilots ? S.pilots[f.pilot] : null;
        const mood = flightMood(f);
        html = this.head(`${f.special === 'vip' ? '⭐ ' : f.special === 'medevac' ? '🚑 ' : f.biz ? '💼 ' : f.trainer ? '🎓 ' : f.cargo ? '📦 ' : A ? '' : '🛩️ '}${esc(f.call)}`) + `<div class="row"><div class="grow"><div class="t1">${A ? A.name + ' · ' : ''}${acFor(f).name}${f.biz && f.op ? ' · ' + esc(f.op) + ' · ' + (f.paxN || 0) + ' VIPs' : ''}${f.trainer ? ' · Flight School trainer' : ''}${f.cargo ? ' · ' + (f.cls === 'jet' ? 'jet freighter' : 'feeder freighter') + ' · FreightLine' : ''}${pilot ? ' · ' + esc(pilot.name) : ''}</div><div class="t2">From ${esc(f.from)} · ${phaseName(f)}${f.why && ['inbound', 'holding'].includes(f.phase) ? ' · ' + esc(f.why) : ''}</div></div><div style="font-size:30px">${moodFace(mood)}</div></div>
          <div class="kv"><span>Fuel</span><span>${f.needsFuel ? (f.fueled ? 'Done ✓' : 'Needs the fuel truck') : 'Not needed'}</span></div>
          <div class="kv"><span>${f.cargo ? 'Freight' : 'Bags'}</span><span>${f.bags ? 'Done ✓' : 'Needs the baggage cart'}</span></div>
          ${f.frostWait > 0 ? `<div class="kv"><span>🥶 Frost delay</span><span>De-icing, ~${Math.ceil(f.frostWait)} s (a ❄️ De-icing Pad avoids this)</span></div>` : f.deiced === 'pad' ? `<div class="kv"><span>❄️ De-icing</span><span>On the pad as it leaves: on time ✓</span></div>` : ''}
          ${f.trainer && f.tng > 0 ? `<div class="kv"><span>Lesson</span><span>${f.tng} more touch-and-go${f.tng > 1 ? 's' : ''} (+${fmtMoney(inc(U25.school.tngFee))} each), then a full stop</span></div>` : ''}
          ${f.mx ? `<div class="kv"><span>🔧 Maintenance</span><span>${f.mx.done ? (f.mx.lost ? 'Left without it' : 'Done ✓') : (f.mx.k === 'squawk' ? 'Squawk: ' : 'Due: ') + esc(f.mx.what) + ' · +' + fmtMoney(inc(f.mx.pay)) + (f.mxBy === 'mech' ? ' · mechanic on it' : f.mx.k === 'squawk' ? ' · grounded until fixed' : '')}</span></div>` : ''}
          <div class="kv"><span>Pushback</span><span>${f.cls === 'ga' ? 'Pilot handles it' : f.pushReady ? 'Done ✓' : f.wantsTug ? 'Waiting for the tug' : 'Later (or none if it can drive straight out)'}</span></div>
          ${pilot ? `<div class="kv"><span>${esc(pilot.name)}'s mood about ${esc(S.name || 'Meadowfield')}</span><span>${moodFace(pilot.mood)} ${pilot.visits} visit${pilot.visits === 1 ? '' : 's'}</span></div>` : ''}
          <div class="kv"><span>Waiting / patience</span><span>${Math.round(f.waitT || 0)} s / ${Math.round(patienceFor(f))} s</span></div>
          ${['taxiIn', 'taxiOut', 'rollout', 'holdShort', 'pushback'].includes(f.phase) ? `<div class="fixrow"><button class="big" id="fxRe">↪️ Reroute</button><button class="big blue" id="fxStand">🅿️ Send to a free stand</button><button class="big" id="fxTow">🚜 Tow clear</button></div><p class="muted">${f.stuck ? '<b>This plane is stuck.</b> ' : ''}Reroute finds another way; Send picks a free stand; Tow has the FBO tug pull it straight to a free stand. You can also drive the tug next to it yourself.</p>` : ''}
          ${f.req && !f.cleared ? `<button class="big blue" id="fxClear">📻 Cleared for takeoff</button>` : ''}`;
      } else if (ent.kind === 'vehicle') {
        const v = S.vehicles.find(x => x.id === o.id);
        const who = v.driver ? S.players[v.driver].name + ' is driving' : v.task ? 'Crew: ' + ({ fuel: 'fueling a plane', bags: 'loading bags', plow: 'plowing', repair: 'fixing lights', home: 'heading back', refill: 'filling up the tank' }[v.task.kind] || 'busy') : 'Parked';
        html = this.head(VEHICLES[v.type].name) + `<div class="row"><div class="grow"><div class="t1">${who}</div><div class="t2">Walk next to it and tap Drive. ${v.type === 'fuel' ? `Park beside a plane that needs fuel to sell fuel.${fuelSources(S).length ? ` Tank: ${Math.round(truckGal(v)).toLocaleString()} of ${U25.fuel.cap.toLocaleString()} gal. Stop by the ⛽ Fuel Pump (one truck at a time) or 🛢️ Fuel Farm (three at once, ~3x faster) to fill up.` : ''}` : v.type === 'plow' ? 'Drive over snowy runways to clear them.' : v.type === 'ops' ? 'Drive to broken lights and tap Fix.' : ''}</div></div></div>
          <div style="display:flex;gap:8px"><button class="big" id="walkThere">Walk there</button><button class="big blue" id="pinHere">💬 Note</button></div>`;
      } else if (ent.kind === 'building') {
        const B = BUILD[o.kind];
        const gates = S.objects.filter(s => s.parent === o.id && s.type === 'stand');
        const dc = this.g.disconnected();
        html = this.head(B.icon + ' ' + B.name) + `<div class="row"><div class="grow"><div class="t1">${esc(B.desc)}</div><div class="t2">${o.starter ? 'Part of the starter field' : o.by ? 'Built by ' + esc(S.players[o.by].name || 'a player') : ''}</div></div></div>
          ${gates.map(gs => `<div class="kv"><span>${gs.label}</span><span>${S.standOcc[gs.id] ? 'occupied' : dc.includes(gs.id) ? '⚠ not connected' : 'free'}</span></div>`).join('')}
          ${this.u25Info(S, o)}${this.u26Info(S, o)}${this.u33Info(S, o)}
          ${tierOf(o) ? (() => { const rs = roomState(S, o, false), jobs = openTasks(S, o.id).length; return `<div class="kv"><span>Inside</span><span>${rs ? rs.items.length : 0} items · ~$${spendPerPax(S, o).toFixed(2)}/traveler${jobs ? ` · 🔧 ${jobs} job${jobs > 1 ? 's' : ''}` : ''}</span></div>`; })() : ''}
          <div style="display:flex;gap:8px;margin-top:8px">${tierOf(o) && S.players[this.g.me].inside !== o.id ? '<button class="big green" id="goInside">🚪 Go inside</button>' : ''}<button class="big blue" id="pinHere">💬 Leave a note here</button></div>`;
      }
      const y = $('sheet').scrollTop;
      this.openSheet(html, ent.kind === 'flight' ? render : null);
      $('sheet').scrollTop = y;
      if ($('fxRe')) $('fxRe').onclick = () => { const r = this.g.T.send({ type: 'reroute', fid: o.id }); this.toast(r.ok ? 'New route sent' : r.why, r.ok ? '' : 'bad'); };
      if ($('fxStand')) $('fxStand').onclick = () => { const r = this.g.T.send({ type: 'sendStand', fid: o.id }); this.toast(r.ok ? `Sent to ${r.stand}` : r.why, r.ok ? '' : 'bad'); };
      if ($('fxTow')) $('fxTow').onclick = () => { const r = this.g.T.send({ type: 'fboTow', fid: o.id }); this.toast(r.ok ? `Towed to ${r.stand}` : r.why, r.ok ? '' : 'bad'); if (r.ok) this.closeSheet(); };
      if ($('fxClear')) $('fxClear').onclick = () => { this.g.T.send({ type: 'clear', fid: o.id }); this.closeSheet(); };
      if ($('walkThere')) $('walkThere').onclick = () => { this.g.T.send({ type: 'walkTo', x: o.x, z: o.z }); this.g.cam.follow = true; this.closeSheet(); };
      if ($('goInside')) $('goInside').onclick = () => { this.closeSheet(); this.g.walkIn(o); };
      if ($('upgWx')) $('upgWx').onclick = () => { const r = this.g.T.send({ type: 'upgradeBuilding', id: o.id }); this.toast(r.ok ? `Upgraded to Tier ${r.tier}!` : r.why, r.ok ? 'imp' : 'bad'); if (r.ok) render(); };
      if ($('pinHere')) $('pinHere').onclick = () => {
        const pin = ent.kind === 'vehicle' ? { type: 'vehicle', id: o.id, label: 'the ' + VEHICLES[o.type].name.toLowerCase() } : { type: 'object', id: o.id, label: BUILD[o.kind].name };
        this.openNotes(null, pin);
      };
    };
    render();
  }

  // ------------------------------------------------------------ radio
  openRadio() {
    const S = this.S;
    const render = () => {
      const reqs = S.flights.filter(f => f.req && !f.cleared);
      const rw = (f) => { const r = S.objects.find(o => o.id === f.dep.rwy); return r ? rwyEnds(r).find(e => e.key === f.dep.end).num : ''; };
      this.openSheet(this.head(S.objects.some(o => o.type === 'building' && o.kind === 'tower') ? '📻 Tower radio' : '📻 Field radio') + (reqs.length ? reqs.map(f => `<div class="row"><div class="grow"><div class="t1">“${esc(f.call)}, holding short runway ${rw(f)}, ready for departure.”</div><div class="t2">Waiting ${Math.round(f.reqT || 0)} s · the field answers for you after 25 s</div></div><button class="btn blue" data-clr="${f.id}">Cleared for takeoff</button></div>`).join('')
        : '<p class="muted">Quiet on frequency. When a plane is holding short and the runway is clear, it calls in here and you clear it for takeoff.</p>')
        + `<p class="muted">${S.crews.atc ? 'Your tower controller clears takeoffs automatically.' : S.objects.some(o => o.type === 'building' && o.kind === 'tower') ? 'Hire a Tower controller (Crew tab) to answer automatically.' : 'Build a Control Tower (Lv2) to hire a controller who answers automatically.'} One aircraft uses a runway at a time: arrivals go around and departures wait at the hold-short line until it is clear.</p>`, render);
      $('sheet').querySelectorAll('[data-clr]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'clear', fid: b.dataset.clr }); this.toast('Cleared for takeoff 🛫'); render(); this.g.updateHUD(); });
    };
    render();
  }
  openGoals() {
    const S = this.S, G = S.goals;
    const render = () => {
      this.openSheet(this.head('🎯 Goals') + (S.arc && ['save', 'place'].includes(S.arc.step) ? '<h3 style="margin:2px 0 6px">Big goal</h3>' + this.terminalGoalRow() + '<h3 style="margin:10px 0 6px">Today</h3>' : '<h3 style="margin:2px 0 6px">Today</h3>') + (G ? G.list.map(g => `<div class="row"><div class="grow"><div class="t1">${g.done ? '✅ ' : ''}${esc(g.text)}</div><div class="meter"><i style="width:${g.c / g.n * 100}%"></i></div><div class="t2">${g.c} / ${g.n}</div></div></div>`).join('') : '')
        + `<p class="muted">Shared with your partner. ${(() => { const g = goalReward(S.level); return `Each goal gives +${g.xp} XP${S.testMode ? '' : ' and ' + fmtMoney(inc(g.cash))} and makes passengers happier (star rating). All three: +${g.bonus} XP bonus. Rewards grow with your airport level.`; })()} New goals every in-game day at midnight Bellwater time (a day is 30 real minutes: 25 of daytime and a 5-minute night).</p>`
        + this.buildGoalsHtml(), render);
      if ($('termHint')) $('termHint').onclick = () => { this.g.T.send({ type: 'dismiss', key: 'arcSave', show: true }); this._coachKey = null; this.toast('The tip will show again when you are back in the field'); render(); };   // update 30
    };
    render();
  }

  // update 31: the build / expansion goals (one-time, unlocked by airport level). The host pays them; both players see the same list.
  buildGoalsHtml() {
    const S = this.S; let V; try { V = buildGoalView(S); } catch (e) { return ''; }
    const row = (g, lock) => `<div class="row${lock ? ' dim' : ''}"><div style="font-size:24px">${g.icon}</div><div class="grow"><div class="t1">${lock ? '🔒 ' : ''}${esc(g.text)}</div><div class="t2">${lock ? `Unlocks at Lv${g.level} · ` : ''}${S.testMode ? '' : '+' + fmtMoney(V.cash(g)) + ' · '}+${g.xp} XP</div></div></div>`;
    return `<h3 style="margin:12px 0 6px">🏗️ Build goals <span class="muted" style="font-weight:normal;font-size:13px">${V.done} / ${V.total} done</span></h3>`
      + (V.open.length ? V.open.map(g => row(g, false)).join('') : '<p class="muted">Every build goal for your level is done. New ones unlock as the airport levels up.</p>')
      + V.next.map(g => row(g, true)).join('')
      + `<p class="muted">Build it and the goal pays out by itself (once, shared with your partner). Every airport level-up also pays ${fmtMoney(LEVEL_UP_BONUS)}.</p>`;
  }

  // ------------------------------------------------------------ feed
  openFeed() {
    const S = this.S;
    let filter = 'all';
    this.g.seenFeed = S.feed.length;
    const render = () => {
      this.g.seenFeed = S.feed.length;
      const items = S.feed.slice().reverse().filter(e => filter === 'all' || e.imp).slice(0, 120);
      const y = $('sheet') ? $('sheet').scrollTop : 0;
      this.openSheet(this.head('Activity') + `<div class="tabs"><button class="tab ${filter === 'all' ? 'on' : ''}" data-f="all">Everything</button><button class="tab ${filter === 'imp' ? 'on' : ''}" data-f="imp">Important</button></div>` +
        items.map(e => `<div class="feedi ${e.imp ? 'imp' : ''}${e.fid && S.flights.some(f => f.id === e.fid) ? ' tap" data-fid="' + e.fid : ''}"><div class="fi">${FEED_ICO[e.kind] || '•'}</div><div><div>${esc(e.text)}</div><div class="ft">${ago(e.rt)}${e.by ? ' · ' + esc(S.players[e.by].name || '') : ''}</div></div></div>`).join('') || '<p class="muted">Nothing yet.</p>', render);
      $('sheet').scrollTop = y;
      $('sheet').querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; render(); });
      $('sheet').querySelectorAll('[data-fid]').forEach(b => b.onclick = () => this.g.openFlight(b.dataset.fid));
    };
    render();
    this.g.updateHUD();
  }

  // ------------------------------------------------------------ notes
  openNotes(focusId, presetPin) {
    const S = this.S, me = this.g.me;
    let pin = presetPin || null;
    const render = (draft = '') => {
      const notes = S.notes.slice().reverse();
      this.openSheet(this.head('Notes & requests') + `
        <textarea id="noteText" placeholder="e.g. Can you add a second taxiway exit? Planes keep jamming." maxlength="400">${esc(draft)}</textarea>
        <div style="display:flex;gap:8px;margin:8px 0 4px;align-items:center;flex-wrap:wrap">
          ${pin ? `<span class="pinchip">📍 ${esc(pin.label)} <button id="unpin" style="font-weight:900">✕</button></span>` : `<button class="btn small" id="pinBtn">📍 Pin to something</button>`}
          <span style="flex:1"></span><button class="btn blue" id="sendNote">Leave note</button></div>
        <h3>Shared notes</h3>` +
        (notes.map(n => `<div class="note ${n.done ? 'done' : ''} ${n.id === focusId ? 'focus' : ''}" id="nn${n.id}"><div class="nh"><span class="dot">${portrait(S.players[n.by].look, S.players[n.by].outfit, S.players[n.by].av)}</span>${esc(S.players[n.by].name || 'Player')} · ${ago(n.rt)}${n.pin ? ` · <button class="pinchip" data-go="${n.id}">📍 ${esc(n.pin.label)}</button>` : ''}</div>
          <div class="nt">${esc(n.text)}</div><div class="na"><button class="btn small" data-done="${n.id}">${n.done ? 'Reopen' : '✓ Done'}</button>${n.by === me ? `<button class="btn small red" data-del="${n.id}">Delete</button>` : ''}</div></div>`).join('') || '<p class="muted">No notes yet. Notes are shared with your partner and can be pinned to a building, vehicle, runway or parcel.</p>'));
      const sh = $('sheet');
      if ($('pinBtn')) $('pinBtn').onclick = () => {
        const d = $('noteText').value;
        this.closeSheet();
        this.toast('Tap a building, vehicle, runway or parcel to pin the note.', 'imp');
        this.g.pinPick = (p) => { pin = p; this.openNotes(null, p); $('noteText').value = d; };
      };
      if ($('unpin')) $('unpin').onclick = () => { pin = null; render($('noteText').value); };
      $('sendNote').onclick = () => {
        const r = this.g.T.send({ type: 'note', text: $('noteText').value, pin });
        if (!r.ok) return this.toast(r.why, 'bad');
        pin = null; this.toast('Note left for your partner 💬'); render('');
      };
      sh.querySelectorAll('[data-done]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'noteDone', id: b.dataset.done }); render($('noteText').value); });
      sh.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'noteDelete', id: b.dataset.del }); render($('noteText').value); });
      sh.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { const n = S.notes.find(n => n.id === b.dataset.go); const p = n && pinPos(S, n.pin); if (p) { this.g.focusOn(p.x, p.z); this.closeSheet(); } });
      if (focusId && $('nn' + focusId)) $('nn' + focusId).scrollIntoView({ block: 'center' });
    };
    render();
    S.players[me].notesSeen = S.simTime;
    this.g.updateHUD();
  }

  // ------------------------------------------------------------ weather
  openWeather() {
    const S = this.S;
    const render = () => {
      const W = S.weather, w = W.periods[0];
      const rws = S.objects.filter(o => o.type === 'runway');
      const status = rws.map(r => rwyEnds(r).map(E => {
        const st = rwyStatus(S, r, E, 'ga', 'arr'), wc = WX.windComponents(S, E.hdg);
        return `<div class="kv"><span>RWY ${E.num}${r.ils[E.key] ? ' · ILS' : r.apl && r.apl[E.key] ? ' · PAPI' : ' · no lights'}</span><span>${st.open ? '✅ open' : '⛔ ' + esc(st.why)} · ${wc.head >= 0 ? 'head' : 'tail'} ${Math.abs(Math.round(wc.head))} / cross ${Math.round(wc.cross)} kt</span></div>`;
      }).join('')).join('');
      WX.ensureForecast(S);
      const wxTier = weatherStationTier(S);
      const tierSpec = wxTier ? U33.wxTiers[wxTier] : null;
      let fcHtml = '';
      if (wxTier === 0) {
        fcHtml = `<h3>Forecast locked</h3><div class="fc-lock"><div class="t1">📡 Build a Weather Station & Radar (Lv3)</div><div class="t2" style="margin:4px 0 8px">Only current weather is visible right now. Build a Weather Station to unlock forecasts and advance storm, ice & fog warnings (Tier 1: Today & Tomorrow · Tier 2: 3 days · Tier 3: 7 days).</div><button class="btn blue small" data-prep="build" data-ptool="weatherstation">Build Weather Station</button></div>`;
      } else {
        const maxDays = tierSpec.days;   // 2, 3, or 7 (never > 7)
        const future = W.periods.slice(1, 1 + tierSpec.periods);
        const byDay = [];
        const seen = new Map();
        const todayStr = WX.localDate(S, W.periods[0].start);
        for (const p of future) {
          const dk = WX.localDate(S, p.start);
          if (!seen.has(dk)) {
            if (byDay.length >= maxDays) break;
            const lbl = dk === todayStr ? 'Today' : (byDay.length === 1 && seen.has(todayStr)) || (!seen.has(todayStr) && byDay.length === 0) ? 'Tomorrow' : WX.localDow(S, p.start) + ' ' + dk.slice(5);
            const row = { dk, lbl, slots: [] };
            seen.set(dk, row);
            byDay.push(row);
          }
          seen.get(dk).slots.push(p);
        }
        const rowsHtml = byDay.map(d => `<div class="fc-day-row"><div class="fc-day-lbl">${esc(d.lbl)}</div><div class="fc-day-slots">${d.slots.slice(0, 4).map(p => `<div class="fc-slot"><span>${WEATHER_KINDS[p.kind].icon}</span><span>${WX.localTimeStr(S, p.start).replace(':00 ', '')}</span><span class="muted">${p.tempF}°</span></div>`).join('')}</div></div>`).join('');
        const title = wxTier === 1 ? 'Today & Tomorrow forecast (Tier 1 Mast)' : wxTier === 2 ? '3-day forecast (Tier 2 Radar Dome)' : '7-day forecast (Tier 3 Doppler Radar)';
        fcHtml = `<h3>${title}</h3><div class="fc-days">${rowsHtml}</div>`;
      }
      // update 13 + 33: prep checklist (gated by Weather Station tier)
      const nudges = prepNudges(S), sp = seasonProgress(S);
      const prepHtml = wxTier === 0 ? '' : (`<h3>Get ready</h3>` + (nudges.length ? nudges.map(n => `<div class="prep ${n.ok ? 'ok' : 'todo'}"><div class="pi">${n.ok ? '✅' : n.icon}</div><div class="grow">${esc(n.text)}</div>${n.ok || !n.tab ? '' : `<button class="btn small" data-prep="${n.tab}" data-ptool="${n.tool || ''}">${{ build: 'Build', vehicles: 'Vehicles', crew: 'Crew' }[n.tab]}</button>`}</div>`).join('')
        : `<p class="muted">Nothing to prepare for in your ${tierSpec.days}-day forecast. ${SEASONS[WX.seasonIndex(S)]} has about ${Math.max(1, Math.round(sp.daysLeft))} ${Math.max(1, Math.round(sp.daysLeft)) === 1 ? 'day' : 'days'} left.</p>`)
        + (DEV ? `<div class="chipsrow" style="margin-top:6px">${['Winter', 'Spring', 'Summer', 'Fall'].map((n, i) => `<button class="btn small ${WX.seasonIndex(S) === i ? 'on' : ''}" data-season="${i}">Jump to ${n}</button>`).join('')}<button class="btn small" data-season="3" data-frac="0.7">Late fall</button></div>` : ''));
      const kinds = ['clear', 'cloudy', 'windy', 'fog', 'lowcloud', 'rain', 'storm', 'tstorm', 'snow', 'heavysnow', 'icestorm'];
      const test = S.testMode ? `<h3>Test mode controls</h3><div class="chipsrow">${kinds.map(k => `<button class="btn small ${w.kind === k ? 'on' : ''}" data-wx="${k}">${WEATHER_KINDS[k].icon} ${WEATHER_KINDS[k].name}</button>`).join('')}</div>
        <div class="chipsrow" style="margin-top:8px">${[1, 10, 60, 360].map(s => `<button class="btn small ${(S.speed || 1) === s ? 'on' : ''}" data-sp="${s}">Time ×${s}</button>`).join('')}<button class="btn small" data-skip="1">+1 h</button><button class="btn small" data-skip="6">+6 h</button></div>` : '';
      this.openSheet(this.head(`${WEATHER_KINDS[w.kind].icon} ${WEATHER_KINDS[w.kind].name}`) + `
        <div class="row"><div class="grow"><div class="t1">Wind ${String(w.windDir).padStart(3, '0')}° at ${w.windKt} kt · ${w.tempF}°F · ceiling ${WEATHER_KINDS[w.kind].ceiling > 20000 ? 'clear' : WEATHER_KINDS[w.kind].ceiling + ' ft'}</div>
        <div class="t2">${esc(weatherEffect(S, w) || 'Good flying weather.')} Changes ${WX.localTimeStr(S, w.end)}. ${SEASONS[WX.seasonIndex(S)]} in Bellwater · ${WX.localTimeStr(S)} (Central).</div></div></div>
        ${(() => { const P = WX.phaseInfo(S), m = Math.floor(P.leftS / 60), sx = Math.floor(P.leftS % 60); return `<div class="kv daynight"><span>${P.night ? '🌙 Night (9 pm – 6 am)' : '☀️ Daytime (6 am – 9 pm)'}</span><span>${P.night ? 'Dawn' : 'Dusk'} in ${m}:${String(sx).padStart(2, '0')} real time</span></div>`; })()}
        <p class="muted small-note">A game day is 30 real minutes: 25 minutes of daytime, then a 5-minute night. Game time runs faster at night, so the clock moves about 3× quicker after 9 pm.</p>
        ${S.weather.snowCover > 0.05 ? `<div class="kv"><span>Snow cover</span><span>${Math.round(S.weather.snowCover * 100)}%</span></div>` : ''}
        ${prepHtml}
        <h3>Runways for arrivals</h3>${status || '<p class="muted">No runway yet.</p>'}
        ${fcHtml}${test}
        <p class="muted">Low clouds: a runway end with PAPI + approach lights (Lv3) stays open. Fog: only an ILS (Lv8) can land planes. Storm cells cause ground stops. Strong wind favors the runway most into the wind. Snow needs plowing.</p>`, render);
      const sh = $('sheet');
      sh.querySelectorAll('[data-prep]').forEach(b => b.onclick = () => { this._buildHint = b.dataset.ptool || null; this.closeSheet && this.closeSheet(); this.openBuild(b.dataset.prep); });
      sh.querySelectorAll('[data-season]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'devSeason', si: +b.dataset.season, frac: +b.dataset.frac || 0.1 }); render(); this.g.updateHUD(); });
      sh.querySelectorAll('[data-wx]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'setWeather', kind: b.dataset.wx }); render(); this.g.updateHUD(); });
      sh.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'speed', speed: +b.dataset.sp }); render(); this.g.updateHUD(); });
      sh.querySelectorAll('[data-skip]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'skipTime', hours: +b.dataset.skip }); render(); this.g.updateHUD(); });
    };
    render();
  }

  // ------------------------------------------------------------ players
  openPlayer() {
    const S = this.S, me = this.g.me, p = S.players[me];
    const render = () => {
      this.openSheet(this.head('You') + `<div class="row"><div class="dot" style="width:56px;height:56px;flex:0 0 56px">${portrait(p.look, p.outfit, p.av)}</div><div class="grow"><input type="text" id="rn" value="${esc(p.name)}" maxlength="16"></div><button class="btn blue" id="rnOk">Save</button></div>
        <h3>My look</h3><div id="avHere"></div>
        <h3>Outfit</h3><div class="chipsrow">${OUTFITS.map(o => { const lock = !S.testMode && S.level < o.level; return `<button class="btn ${p.outfit === o.id ? 'on' : ''}" data-out="${o.id}" ${lock ? 'disabled' : ''}>${lock ? '🔒 ' : ''}${o.name}</button>`; }).join('')}</div>
        <p class="muted">Outfits unlock with airport level (all open in Test mode).</p>`);
      $('rnOk').onclick = () => { this.g.T.send({ type: 'rename', name: $('rn').value }); this.toast('Saved'); this.g.updateHUD(true); };
      this.mountAvatar($('avHere'), p.av, me, (av) => { this.g.T.send({ type: 'avatar', av }); const m = readMeta(); m.av = av; writeMeta(m); this.g.updateHUD(true); }, p.look, p.outfit);
      $('sheet').querySelectorAll('[data-out]').forEach(b => b.onclick = () => { const r = this.g.T.send({ type: 'outfit', outfit: b.dataset.out }); if (!r.ok) this.toast(r.why, 'bad'); render(); this.g.updateHUD(true); });
    };
    render();
  }
  openPartner() {
    const render = () => {
      const S = this.S, T = this.g.T, other = this.g.me === 'A' ? 'B' : 'A', o = S.players[other];
      // update 23b: one room sheet for both seats. Whoever opens first hosts; the other joins live, and either can carry on alone.
      const link = S.room ? `${location.origin}${location.pathname}?room=${S.room}` : '';
      if (T.kind !== 'guest' && !T.hosting) {
        this.openSheet(this.head(o.name ? esc(o.name) : 'Invite your partner') + `
          <p class="muted"><b>Play together, any time.</b> Your partner joins this airport on their own phone with a room code. You'll see each other walking, driving and building live. The airport is saved to the cloud, so either of you can open it later, even when the other one is away.</p>
          <button class="big blue" id="hostGo">🤝 ${S.room ? 'Reconnect room ' + S.room : 'Play together'}</button>
          <p class="muted small">Free, and needs an internet connection. No need to keep the app open for each other. Tapping it makes a <b>5-letter room code</b> for your partner to type under <b>Join</b>; the 4-letter airport code (${S.code}) only reopens this save on this phone.</p>
          ${S.room ? '' : `<h3>Same phone</h3>
          <div class="row"><div class="grow"><div class="t1">📱 Airport code ${S.code} <span class="muted small">(this phone only)</span></div><div class="t2">${o.name ? (o.online ? 'Here right now' : 'Last here ' + ago(o.lastSeen)) : 'Take turns on this phone.'}</div></div><button class="btn" id="swap">Play as ${o.name ? esc(o.name) : 'partner'}</button></div>`}`, render);
        $('hostGo').onclick = () => { this.g.startHosting(); this.closeSheet(); };
        if ($('swap')) $('swap').onclick = () => this.swapPlayer();
        return;
      }
      const guest = T.kind === 'guest';
      const here = guest ? !T.hostLost : T.partnerHere, conn = T.netState === 'joined';
      this.openSheet(this.head('Playing together') + `
        <div class="t2" style="text-align:center;font-weight:900;letter-spacing:.6px">ROOM CODE · share this one</div>
        <div class="roomcode">${S.room}</div>
        <div class="t2" style="text-align:center;margin-bottom:4px">Your partner types it under <b>Join</b>. (Not the 4-letter airport code ${S.code}, which is only for saves on this phone.)</div>
        <div class="t2" style="text-align:center;margin-bottom:10px">${!conn ? '🟡 Connecting…' : guest ? (T.hostLost ? '🟡 Reconnecting…' : `🟢 Live with ${esc(o.name)} · ${esc(o.name)} is hosting`) : here ? `🟢 ${esc(o.name)} is here · you're hosting` : `📡 You're hosting · waiting for ${o.name ? esc(o.name) : 'your partner'}`}</div>
        <p class="muted">Room <b>${S.room}</b> is saved to the cloud. ${esc(o.name || 'Your partner')} can join with the code at <b>${esc(location.host)}</b>, or with this link:</p>
        <div class="row"><div class="grow"><div class="t2" style="word-break:break-all">${esc(link)}</div></div><button class="btn blue" id="shareLink">Share</button></div>
        <p class="muted small">Whoever is in the room first runs the airport. If the host leaves or goes to the background, the other player takes over automatically and keeps playing.</p>
        <button class="big" id="stopHost">${guest ? 'Leave and go back to my airports' : 'Leave the live room'}</button>`, render);
      $('shareLink').onclick = async () => {
        try { if (navigator.share) { await navigator.share({ title: 'Meadowfield', text: `Come run my airport with me! Room ${S.room}`, url: link }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
        try { await navigator.clipboard.writeText(link); this.toast('Link copied'); } catch (e) { this.toast('Room code: ' + S.room); }
      };
      $('stopHost').onclick = () => {
        if (guest) { this.g.leaveOnline(); location.href = location.pathname; return; }
        this.confirm('Leave the live room?', here ? `${o.name} takes over hosting right away and keeps playing. The airport stays in the cloud under room ${S.room}; you can rejoin any time.` : `The airport stays saved in the cloud under room ${S.room}. You can reconnect any time.`, 'Leave', () => { T.stopHosting(); this.g.updateHUD(true); this.closeSheet(); });
      };
    };
    render();
  }
  swapPlayer() {
    const S = this.S, other = this.g.me === 'A' ? 'B' : 'A';
    const name = S.players[other].name || prompt('Partner’s name?', 'Partner') || 'Partner';
    const r = this.g.T.switchSlot(other, name);
    this.closeSheet();
    this.g.seenFeed = 0;
    this.g.started({ swapped: true });
    this.showRecap({ lastSeen: r.lastSeen, swapped: true, firstJoin: r.firstJoin, elapsed: (Date.now() - r.lastSeen) / 1000 });
  }

  // ------------------------------------------------------------ recap
  showRecap(info) {
    const S = this.S, me = this.g.me, p = S.players[me], other = S.players[me === 'A' ? 'B' : 'A'];
    const since = info.lastSeen || 0;
    const news = S.feed.filter(e => e.rt > since && (e.imp || (e.by && e.by !== me))).slice(-8).reverse();
    const sum = info.sum;
    const counts = { rw: 0, tw: 0, st: 0, b: 0 };
    for (const o of S.objects) { if (o.type === 'runway') counts.rw++; else if (o.type === 'taxiway') counts.tw++; else if (o.type === 'stand') counts.st++; else counts.b++; }
    let html = this.head(info.firstJoin ? `Welcome to Meadowfield` : `While you were gone`);
    if (info.firstJoin) html += `<p class="muted">${esc(S.players.A.name)} has been running the field. It already has ${counts.rw} runway${counts.rw > 1 ? 's' : ''}, ${counts.tw} taxiways, ${counts.st} stands and ${counts.b} buildings. Airport level ${S.level}, ${S.stars.toFixed(1)}★.</p>`;
    else if (info.swapped) html += `<p class="muted">Now playing as ${esc(p.name)} on this phone. Here's what changed since you were last here.</p>`;
    else html += `<p class="muted">${fmtDur(info.elapsed || 0)} passed at Meadowfield. The airport kept running without you.${(info.elapsed || 0) < 60 ? ' (Test mode shows this after any absence; in normal play it appears after a minute or more away.)' : ''}</p>`;
    if (sum && !sum.skipped) {
      const gross = sum.income, net = gross - (sum.fuelCost || 0) - sum.wages, row = (l, v) => `<div class="kv"><span>${l}</span><span>${v}</span></div>`;
      const probs = [];
      if (sum.diverts) probs.push(`✈️ ${sum.diverts} plane${sum.diverts > 1 ? 's' : ''} diverted${Object.keys(sum.reasons).length ? ': ' + Object.entries(sum.reasons).map(([k, v]) => `${esc(k)} ×${v}`).join('; ') : ''}`);
      if (sum.unfueled) probs.push(`⛽ ${sum.unfueled} plane${sum.unfueled > 1 ? 's' : ''} left without fuel (no fueler or truck on shift): that is ${fmtMoney(inc(sum.unfueled * AC.ga.fuel))} of fuel sales missed`);
      if (sum.fixed) probs.push(`🔧 A runway closure or broken lights was repaired ${sum.fixed}× (planes waited)`);
      if (sum.hazards) probs.push(`🧹 ${sum.hazards} runway hazard${sum.hazards > 1 ? 's' : ''} cleared`);
      if (sum.wages > sum.income) probs.push(`💸 Crew pay was more than you earned`);
      html += `<div class="gone"><div class="gbig"><span>You made</span><b class="${net < 0 ? 'neg' : ''}">${net < 0 ? '−' : '+'}${fmtMoney(Math.abs(net))}</b><small>after crew pay${sum.fuelCost ? ' and avgas' : ''}</small></div>
        ${row('✈️ Landings', `${sum.landings}${sum.fees ? ' · ' + fmtMoney(sum.fees) + ' in fees' : ''}`)}
        ${sum.fuelSales || sum.fuelCost ? row('⛽ Fuel margin', `${fmtMoney(sum.fuelSales - sum.fuelCost)} (sold ${fmtMoney(sum.fuelSales)}, avgas ${fmtMoney(sum.fuelCost)})`) : ''}
        ${row('🌙 Overnight rent', sum.rent ? `${fmtMoney(sum.rent)}${sum.nights ? ' · ' + sum.nights + ' night' + (sum.nights > 1 ? 's' : '') : ''}` : '$0')}
        ${row('👷 Crew pay', '−' + fmtMoney(sum.wages))}
        ${row('⭐ XP', `+${sum.xp}${sum.xpCapNote ? ` <small class="muted">(away XP is ${Math.round(XP.away.frac * 100)}% of normal, max ${XP.away.perDay} a day)</small>` : ''}${sum.levels > 0 ? ` · level ${sum.level0} → ${sum.level1}` : ''}`)}
        ${row('★ Stars now', S.stars.toFixed(1))}</div>
        <h3>Problems</h3>${probs.length ? probs.map(t => `<div class="note"><div class="nt">${t}</div></div>`).join('') : `<p class="muted">✅ None. Everything ran smoothly.</p>`}`;
    }
    if (news.length) html += `<h3>Highlights</h3>` + news.map(e => `<div class="feedi ${e.imp ? 'imp' : ''}"><div class="fi">${FEED_ICO[e.kind] || '•'}</div><div><div>${esc(e.text)}</div><div class="ft">${ago(e.rt)}</div></div></div>`).join('');
    // a little letter from your partner's avatar summarising what they did
    const otherKey = me === 'A' ? 'B' : 'A';
    const theirs = S.feed.filter(e => e.rt > since && e.by === otherKey);
    if (other.name && theirs.length) {
      const c = (re) => theirs.filter(e => re.test(e.text)).length;
      const bits = [];
      const blocks = theirs.filter(e => /placed \d+/.test(e.text)).reduce((a, e) => a + (+e.text.match(/placed (\d+)/)[1]), 0);
      if (blocks) bits.push(`laid ${blocks} pavement block${blocks > 1 ? 's' : ''}`);
      if (c(/built/)) bits.push(`built ${c(/built/)} thing${c(/built/) > 1 ? 's' : ''}`);
      if (c(/fueled/)) bits.push(`fueled ${c(/fueled/)} plane${c(/fueled/) > 1 ? 's' : ''}`);
      if (c(/loaded the bags/)) bits.push(`loaded bags ${c(/loaded the bags/)}×`);
      if (c(/pushed back/)) bits.push(`pushed back ${c(/pushed back/)}`);
      if (c(/marshalled/)) bits.push(`marshalled ${c(/marshalled/)} in`);
      if (c(/left a note/)) bits.push(`left you ${c(/left a note/)} note${c(/left a note/) > 1 ? 's' : ''}`);
      html += `<div class="letter">📮 Hi ${esc(p.name || 'there')}!<br>While you were out I ${bits.length ? bits.join(', ') : 'kept an eye on things'}. ${S.stars >= 3.5 ? 'The passengers seem happy!' : 'It got a bit busy. Could use your help on the ramp!'}<div class="sig">— ${esc(other.name)}</div></div>`;
    }
    const notes = S.notes.filter(n => !n.done && n.by !== me);
    if (notes.length) html += `<h3>Notes for you</h3>` + notes.slice(-3).map(n => `<div class="note"><div class="nt">${esc(n.text)}</div><div class="nh">${esc(S.players[n.by].name)}${n.pin ? ' · 📍 ' + esc(n.pin.label) : ''}</div></div>`).join('');
    html += `<button class="big blue" data-close>Let's go</button>`;
    this.openSheet(html);
  }

  // ------------------------------------------------------------ settings
  openSettings() {
    const S = this.S, set = this.g.settings;
    const render = () => {
      const saves = LocalTransport.saves(), guest = this.g.T.kind === 'guest';
      const me = S.players[this.g.me];
      this.openSheet(this.head('Settings') + `
        <div class="row"><div class="dot" style="width:44px;height:44px;flex:0 0 44px">${portrait(me.look, me.outfit, me.av)}</div><div class="grow"><div class="t1">My look</div><div class="t2">Hair, skin, clothes, hat and hi-vis vest. Your partner sees it too.</div></div><button class="btn blue" id="myLook">Edit</button></div>
        <div class="row ${DEV ? '' : 'hidden'}"><div class="grow"><div class="t1">Test mode (developer)</div><div class="t2">Everything free and unlocked, time speed-up and weather controls. Turn off for career rules (costs, XP, unlock gates).</div></div><button class="switch ${S.testMode ? 'on' : ''}" id="tm"></button></div>
        <h3>Alerts</h3><div class="chipsrow">${['all', 'important', 'off'].map(a => `<button class="btn small ${set.alerts === a ? 'on' : ''}" data-al="${a}">${a === 'all' ? 'Everything' : a === 'important' ? 'Important only' : 'Off'}</button>`).join('')}</div>
        <p class="muted">In-app alerts while the game is open; the “While you were gone” recap always shows on return. Phone push notifications need the server build.</p>
        <h3>Sound</h3>
        <div class="row"><div class="grow"><div class="t1">Sound on</div><div class="t2">Aircraft sounds only when you're near a plane; vehicles, work, fueling and very faint footsteps. No background music.</div></div><button class="switch ${set.mute ? '' : 'on'}" id="snd"></button></div>
        <div class="kv"><span>Aircraft</span><span></span></div><input class="slider" type="range" min="0" max="1" step="0.05" value="${set.sfx}" id="volS">
        <div class="kv"><span>Vehicles &amp; work</span><span></span></div><input class="slider" type="range" min="0" max="1" step="0.05" value="${set.fx ?? 0.7}" id="volF">
        ${S.testMode ? `<h3>Traffic (Test mode)</h3><div class="chipsrow">${['quiet', 'normal', 'busy'].map(t => `<button class="btn small ${(S.traffic || 'normal') === t ? 'on' : ''}" data-tr="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div><p class="muted">Arrivals also pick up as you hire crew (now about ×${trafficFactor(S).rate.toFixed(1)}, up to ${trafficFactor(S).maxAir} inbound at once).</p>` : ''}
        <h3>Graphics</h3><div class="chipsrow">${['low', 'normal', 'sharp'].map(k => `<button class="btn small gfx ${set.gfx === k ? 'on' : ''}" data-g="${k}">${{ low: 'Low', normal: 'Normal', sharp: 'Sharp' }[k]}</button>`).join('')}</div><p class="muted small">Low: no shadows, lower resolution (fastest). Normal: shadows, balanced. Sharp: full screen resolution.</p><div class="chipsrow"><button class="btn small battery ${set.battery ? 'on' : ''}" id="battBtn">${set.battery ? '🔋 Battery saver: on' : '🔋 Battery saver: off'}</button></div><p class="muted small">Battery saver draws fewer frames and uses a smaller shadow, so your phone stays cooler.</p>
        <h3>Two players</h3>
        <div class="row"><div class="grow"><div class="t1">${guest ? 'Room ' + S.room : this.g.T.hosting ? 'Room ' + S.room : 'Play together'}</div><div class="t2">Playing as ${esc(S.players[this.g.me].name)}. ${guest ? 'Live with ' + esc(S.players[otherSlot(this.g.me)].name) + '. Saved to the cloud.' : this.g.T.hosting ? (this.g.T.partnerHere ? esc(S.players[otherSlot(this.g.me)].name) + ' is here.' : 'Saved to the cloud. Waiting for your partner.') : 'Live on two phones with a room code.'}</div></div><button class="btn blue" id="swapP">${guest || this.g.T.hosting ? 'Details' : 'Play together'}</button></div>
        ${guest ? `<button class="big" id="title">Leave and go back to my airports</button>` : `<h3>Airports on this phone</h3>
        ${saves.map(s => `<div class="row"><div class="grow"><div class="t1">${esc(s.name)} · ${s.code}${s.code === S.code ? ' (open)' : ''}</div><div class="t2">${ago(s.updated)}</div></div>${s.code === S.code ? '' : `<button class="btn small" data-open="${s.code}" data-slot="${s.slot}">Open</button>`}<button class="btn small del" data-del="${s.code}" aria-label="Delete ${esc(s.name)}">🗑</button></div>`).join('')}
        <div style="display:flex;gap:8px"><button class="big" id="newCareer">Start a new airport</button><button class="big ${DEV ? '' : 'hidden'}" id="newTest">New test airport (dev)</button></div>
        <p class="muted">A new airport starts as the old run-down strip with $35,000. This one stays saved.</p>
        <h3>Transfer</h3>
        <div style="display:flex;gap:8px"><button class="big" id="exp">Export airport</button><button class="big" id="imp">Import airport</button></div>
        <h3>Help</h3>
        <div style="display:flex;gap:8px"><button class="big ${DEV && S.intro && S.intro.step !== 'done' ? '' : 'hidden'}" id="tutAgain">Skip tutorial</button><button class="big" id="title">Title screen</button></div>`}
        <p class="muted">Meadowfield update 32 · a game day is 30 real minutes (25 day + 5 night) · saves stay on this phone (browser storage); signed-in players and shared airports are also saved to the cloud · play together live, any time, with a room code.</p>`);
      $('tm').onclick = () => {
        if (S.testMode) this.confirm('Switch to career rules?', 'Everything you built stays. Airport level jumps to match your biggest building, and you get a comfortable operating budget. From then on, new building costs money and unlocks follow levels. You can switch back anytime.', 'Switch to career', () => { this.g.T.send({ type: 'testMode', on: false }); this.g.updateHUD(); this.toast('Career rules on'); });
        else { this.g.T.send({ type: 'testMode', on: true }); render(); this.g.updateHUD(); }
      };
      $('sheet').querySelectorAll('[data-al]').forEach(b => b.onclick = () => { set.alerts = b.dataset.al; this.g.saveSettings(); render(); });
      document.querySelectorAll('.gfx').forEach(b => b.onclick = () => { set.gfx = b.dataset.g; this.g.saveSettings(); render(); });
      const bb = document.getElementById('battBtn'); if (bb) bb.onclick = () => { set.battery = !set.battery; this.g.saveSettings(); render(); };
      $('snd').onclick = () => { set.mute = !set.mute; this.g.sound.unlock(); this.g.saveSettings(); render(); };
      $('volS').oninput = (e) => { set.sfx = +e.target.value; this.g.saveSettings(); };
      $('volF').oninput = (e) => { set.fx = +e.target.value; this.g.saveSettings(); };
      $('sheet').querySelectorAll('[data-tr]').forEach(b => b.onclick = () => { this.g.T.send({ type: 'traffic', level: b.dataset.tr }); render(); });
      $('swapP').onclick = () => this.openPartner();
      if (guest) { $('title').onclick = () => { this.g.leaveOnline(); location.href = location.pathname; }; return; }
      $('sheet').querySelectorAll('[data-open]').forEach(b => b.onclick = async () => { try { this.closeSheet(); this.g.exitBuild(); await this.g.openSave(b.dataset.open, b.dataset.slot || 'A'); } catch (e) { this.toast(e.message || 'Couldn’t open that airport', 'bad'); } });
      $('sheet').querySelectorAll('button[data-del]').forEach(b => b.onclick = (e) => { e.stopPropagation(); this.askDelete(b.dataset.del, () => render()); });
      $('newCareer').onclick = () => this.confirm('Start a new airport?', 'A new run-down strip with its own code, level 1 and $35,000. This one stays saved.', 'Start', () => { const nm = S.players[this.g.me].name; this.g.T.goAway(); this.g.T.create(nm, false); this.g.exitBuild(); this.g.started({}); this.toast(`New airport ${this.S.code} created. Time to fix it up!`, 'imp'); });
      $('newTest').onclick = () => { const nm = S.players[this.g.me].name; this.g.T.goAway(); this.g.T.create(nm, true); this.closeSheet(); this.g.exitBuild(); this.g.started({}); };
      $('exp').onclick = () => {
        const txt = this.g.T.exportSave();
        this.openSheet(this.head('Export airport') + `<p class="muted">Copy this text and paste it into Import on another phone. That phone gets its own copy (no live sync).</p><textarea id="expT" style="min-height:160px;font-size:11px">${txt}</textarea><button class="big blue" id="cp">Copy</button>`);
        $('cp').onclick = async () => { try { await navigator.clipboard.writeText(txt); this.toast('Copied!'); } catch (e) { $('expT').select(); document.execCommand('copy'); this.toast('Copied'); } };
      };
      $('imp').onclick = () => {
        this.openSheet(this.head('Import airport') + `<textarea id="impT" placeholder="Paste the exported text here" style="min-height:140px;font-size:11px"></textarea><button class="big blue" id="doImp">Import</button>`);
        $('doImp').onclick = () => { try { const code = LocalTransport.importSave($('impT').value); this.g.T.goAway(); const info = this.g.T.open(code, 'B'); this.closeSheet(); this.g.started(info); this.toast(`Imported ${code}`); } catch (e) { this.toast('That doesn’t look like a Meadowfield save', 'bad'); } };
      };
      $('myLook').onclick = () => this.openPlayer();
      $('tutAgain').onclick = () => { this.closeSheet(); this.g.skipTutorial(); };
      $('title').onclick = () => { this.g.T.goAway(); location.reload(); };
    };
    render();
  }
}
