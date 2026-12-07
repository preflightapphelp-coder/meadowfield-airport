// Update 30: cross-device saves. Every airport still saves to localStorage first (fast, offline-safe); when you are signed in a copy is
// also upserted to public.meadowfield_user_saves (one row per airport code, scoped to you by row-level security). On sign-in the two
// sides are merged by save time: the newer copy wins, nothing local is ever wiped, and local-only airports are pushed up.
// Imports nothing from the sim or the transports (it reads localStorage directly), so there are no import cycles.
import * as Auth from './auth.js';
import { gameNow } from '../sim/weather.js';   // update 31

const META = 'mf:meta', SAVE = (c) => 'mf:save:' + c, TOMB = 'mf:tomb';
const TABLE = '/rest/v1/meadowfield_user_saves';
const MAX_BYTES = 900000, DEBOUNCE = 12000, MIN_GAP = 25000, TOL = 1500;
export const state = {};            // code -> 'synced' | 'syncing' | 'local' | 'cloud' | 'error'
export const info = { busy: false, last: 0, error: '', pulled: 0, pushed: 0, deleted: 0 };
const listeners = new Set(); let timers = {}, lastPush = {}, running = null, lastCloud = {}, active = null;
export function onSync(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => { for (const f of listeners) { try { f(); } catch (e) { console.warn('sync listener', e); } } };
const set = (code, st) => { state[code] = st; };

export function readMeta() { try { return JSON.parse(localStorage.getItem(META)) || { saves: {}, last: null, settings: {} }; } catch (e) { return { saves: {}, last: null, settings: {} }; } }
function writeMeta(m) { try { localStorage.setItem(META, JSON.stringify(m)); } catch (e) { } }
function tombs() { try { return JSON.parse(localStorage.getItem(TOMB)) || {}; } catch (e) { return {}; } }
function setTombs(t) { try { const ks = Object.keys(t); if (ks.length > 60) ks.sort((a, b) => t[a] - t[b]).slice(0, ks.length - 60).forEach(k => delete t[k]); localStorage.setItem(TOMB, JSON.stringify(t)); } catch (e) { } }

// the row we upload for a local save (null when there is nothing to upload)
export function rowFor(code, userId) {
  let raw; try { raw = localStorage.getItem(SAVE(code)); } catch (e) { raw = null; }
  if (!raw) return null;
  let S; try { S = JSON.parse(raw); } catch (e) { return null; }
  if (!S || !S.objects) return null;
  const m = readMeta().saves[code] || {}, at = Number(m.updated) || Date.now();
  let st = S, body = raw;
  if (raw.length > MAX_BYTES) { st = { ...S, feed: (S.feed || []).slice(-30), notes: (S.notes || []).slice(-30), stats: { ...S.stats, moods: ((S.stats && S.stats.moods) || []).slice(-20), recent: ((S.stats && S.stats.recent) || []).slice(-30) } }; body = JSON.stringify(st); if (body.length > MAX_BYTES) return null; }
  return {
    user_id: userId, slot_id: code, airport_name: String(S.name || m.name || '').slice(0, 60), airport_code: code,
    meta: { level: S.level || 1, money: Math.round(S.wallet || 0), day: Math.floor((gameNow(S, S.simTime || 0) - (S.epoch || 0)) / 86400000) + 1, stars: Math.round((S.stars || 0) * 10) / 10, version: 32, savedAt: at, slot: m.slot || 'A', players: m.players || [], room: m.room || null, rev: m.rev || 0, testMode: !!S.testMode },
    state: st, updated_at: new Date(at).toISOString(),
  };
}
const cloudAt = (r) => Number(r.meta && r.meta.savedAt) || Date.parse(r.updated_at) || 0;

async function upsert(code) {
  const u = Auth.getUser(); if (!u) return false;
  const row = rowFor(code, u.id); if (!row) return false;
  set(code, 'syncing');
  const r = await Auth.authFetch(TABLE + '?on_conflict=user_id,slot_id', { body: JSON.stringify([row]), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
  set(code, r.ok ? 'synced' : 'error'); lastPush[code] = Date.now();
  if (r.ok) info.pushed++; else info.error = r.status === 413 ? 'That airport is too big to sync' : (Auth.friendly(r, 'sync'));
  emit(); return r.ok;
}
// the airport just saved locally: upload it soon (debounced; at most once per MIN_GAP). Cheap no-op when signed out.
export function mark(code) {
  if (!code || !Auth.signedIn()) { if (code && state[code] !== 'local') { state[code] = 'local'; } return; }
  if (timers[code]) return;
  const wait = Math.max(DEBOUNCE, MIN_GAP - (Date.now() - (lastPush[code] || 0)));
  timers[code] = setTimeout(() => { delete timers[code]; upsert(code); }, wait);
}
// page is going away: push whatever is waiting right now (best effort; the next sign-in sync fixes anything that doesn't land)
export function flush() {
  for (const code of Object.keys(timers)) { clearTimeout(timers[code]); delete timers[code]; upsert(code); }
}
// a local airport was deleted: remember it (so it can't come back from the cloud) and delete its row now if we can
export async function removed(code) {
  const t = tombs(); t[code] = Date.now(); setTombs(t); delete state[code];
  if (timers[code]) { clearTimeout(timers[code]); delete timers[code]; }
  if (!Auth.signedIn()) return;
  const u = Auth.getUser();
  const r = await Auth.authFetch(`${TABLE}?user_id=eq.${encodeURIComponent(u.id)}&slot_id=eq.${encodeURIComponent(code)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  if (r.ok) { const t2 = tombs(); delete t2[code]; setTombs(t2); info.deleted++; }
  emit();
}

// ---- full two-way merge. Never throws. -> { ok, pulled, pushed, deleted, error }
export function syncNow() {
  if (running) return running;
  running = (async () => {
    const res = { ok: false, pulled: 0, pushed: 0, deleted: 0, error: '' };
    if (!Auth.signedIn()) { res.error = 'Sign in to sync'; return res; }
    info.busy = true; info.error = ''; emit();
    try {
      const u = Auth.getUser();
      const list = await Auth.authFetch(`${TABLE}?select=slot_id,airport_name,airport_code,meta,updated_at&user_id=eq.${encodeURIComponent(u.id)}&order=updated_at.desc&limit=200`, { method: 'GET' });
      if (!list.ok || !Array.isArray(list.data)) { res.error = list.noauth ? 'Signed out. Sign in again to sync.' : Auth.friendly(list, 'sync'); info.error = res.error; return res; }
      const cloud = {}; for (const r of list.data) cloud[r.slot_id] = r;
      lastCloud = cloud;
      const meta = readMeta(), T = tombs();
      // 1. deletes made on this device (while signed out or offline) go up, unless the cloud copy was played after the delete
      for (const code of Object.keys(T)) {
        const c = cloud[code];
        if (c && cloudAt(c) <= T[code] + TOL) {
          const d = await Auth.authFetch(`${TABLE}?user_id=eq.${encodeURIComponent(u.id)}&slot_id=eq.${encodeURIComponent(code)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
          if (d.ok) { delete T[code]; delete cloud[code]; delete lastCloud[code]; res.deleted++; }
        } else if (!c) delete T[code];
        else delete T[code];   // cloud is newer than the delete: keep it (it is downloaded below)
      }
      setTombs(T);
      // 2. cloud rows: download the ones that are new here or newer than the local copy
      for (const code of Object.keys(cloud)) {
        const c = cloud[code], local = meta.saves[code], lt = local ? Number(local.updated) || 0 : 0, ct = cloudAt(c);
        if (code === active) { if (lt > ct + TOL && await upsert(code)) res.pushed++; }
        else if (!local || !localStorage.getItem(SAVE(code))) { if (await download(code, c)) res.pulled++; else set(code, 'cloud'); }
        else if (ct > lt + TOL) { if (await download(code, c)) res.pulled++; else set(code, 'error'); }
        else if (lt > ct + TOL) { if (await upsert(code)) res.pushed++; }
        else set(code, 'synced');
      }
      // 3. local-only airports become cross-device straight away
      const meta2 = readMeta();
      for (const code of Object.keys(meta2.saves)) if (!cloud[code] && localStorage.getItem(SAVE(code))) { if (await upsert(code)) res.pushed++; }
      res.ok = true; info.last = Date.now(); info.pulled += res.pulled;
    } catch (e) { res.error = 'Sync hit a snag. Your airports are safe; try again.'; info.error = res.error; console.warn('sync', e && e.message); }
    finally { info.busy = false; emit(); }
    return res;
  })().finally(() => { running = null; });
  return running;
}
// fetch one cloud row's full state into localStorage (+ the title screen's list); false if it can't
export async function download(code, c) {
  const u = Auth.getUser(); if (!u) return false;
  set(code, 'syncing');
  const r = await Auth.authFetch(`${TABLE}?select=state,meta,airport_name,updated_at&user_id=eq.${encodeURIComponent(u.id)}&slot_id=eq.${encodeURIComponent(code)}`, { method: 'GET' });
  const row = r.ok && Array.isArray(r.data) ? r.data[0] : null;
  if (!row || !row.state || !row.state.objects) return false;
  const S = row.state, at = cloudAt(row), m = readMeta(), cm = row.meta || {};
  try {
    localStorage.setItem(SAVE(code), JSON.stringify(S));
    m.saves[code] = { name: S.name || row.airport_name || (c && c.airport_name) || code, slot: (m.saves[code] && m.saves[code].slot) || cm.slot || 'A',   // a seat (A/B) belongs to this device: never take it from the cloud copy
      updated: at, testMode: !!S.testMode, level: S.level || cm.level || 1, players: Array.isArray(cm.players) && cm.players.length ? cm.players : [S.players && S.players.A && S.players.A.name, S.players && S.players.B && S.players.B.name].filter(Boolean) };
    if (cm.room || S.room) { const room = cm.room || S.room; m.saves[code].room = room; m.saves[code].rev = cm.rev || S.rev || 0; (m.rooms = m.rooms || {})[room] = { slot: m.saves[code].slot, code, updated: at }; }
    if (!m.last) m.last = code;
    writeMeta(m);
  } catch (e) { return false; }
  set(code, 'synced'); return true;
}
// badge for a local save: 'Synced' | 'Syncing…' | 'Local only' | 'Cloud'
export function badge(code) {
  if (!Auth.signedIn()) return { k: 'local', t: 'Local only' };
  const s = state[code];
  if (s === 'synced') return { k: 'synced', t: 'Synced' };
  if (s === 'syncing') return { k: 'syncing', t: 'Syncing…' };
  if (s === 'cloud') return { k: 'cloud', t: 'Cloud' };
  if (s === 'error') return { k: 'error', t: 'Not synced' };
  return { k: 'local', t: info.busy ? 'Syncing…' : 'Local only' };
}
// cloud rows that are not on this device (a download failed or is pending): [{ code, name, level, updated }]
export function cloudOnly() {
  const have = readMeta().saves;
  return Object.values(lastCloud).filter(r => !have[r.slot_id]).map(r => ({ code: r.slot_id, name: r.airport_name || r.slot_id, level: (r.meta && r.meta.level) || 1, updated: cloudAt(r), room: (r.meta && r.meta.room) || null }));
}
export function setActive(code) { active = code; }
// run once when the page opens and whenever the sign-in changes
let wired = false;
export function init() {
  if (wired) return; wired = true;
  Auth.onAuth((u) => { if (u) syncNow(); else { for (const k of Object.keys(state)) delete state[k]; emit(); } });
  if (Auth.signedIn()) syncNow();
  window.addEventListener('online', () => { if (Auth.signedIn()) syncNow(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('pagehide', flush);
}
