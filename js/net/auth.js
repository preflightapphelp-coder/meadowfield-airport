// Update 30: optional email + password sign-in for cross-device saves ($0: Supabase Auth on the same project as co-op).
// No SDK: just the GoTrue REST endpoints (signup, token?grant_type=password / refresh_token, logout). The session lives in
// localStorage ('mf:auth'). Playing without an account never touches any of this.
export const SB_URL = 'https://epduruzlydtkfvyoridg.supabase.co';
export const SB_KEY = 'sb_publishable_Tl-MNuvdrUZmn6ALYCmLHg_9ajupEx_';
const AUTH_KEY = 'mf:auth';
const listeners = new Set();
let session = null, refreshing = null;

const now = () => Math.floor(Date.now() / 1000);
function readStored() { try { const s = JSON.parse(localStorage.getItem(AUTH_KEY)); return s && s.access_token && s.refresh_token && s.user && s.user.id ? s : null; } catch (e) { return null; } }
function store(s) { session = s; try { if (s) localStorage.setItem(AUTH_KEY, JSON.stringify(s)); else localStorage.removeItem(AUTH_KEY); } catch (e) { } emit(); }
function emit() { for (const f of listeners) { try { f(getUser()); } catch (e) { console.warn('auth listener', e); } } }
export function onAuth(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function getUser() { const s = session || (session = readStored()); return s ? { id: s.user.id, email: s.user.email || '' } : null; }
export const signedIn = () => !!getUser();

async function raw(path, { method = 'POST', body, token, timeout = 12000, headers = {}, keepalive = false } = {}) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctl && !keepalive ? setTimeout(() => ctl.abort(), timeout) : null;
  try {
    const res = await fetch(SB_URL + path, { method, keepalive, signal: ctl && !keepalive ? ctl.signal : undefined, headers: { apikey: SB_KEY, 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || SB_KEY), ...headers }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    let data = null; const txt = await res.text(); try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
    return { ok: res.ok, status: res.status, data };
  } catch (e) { return { ok: false, status: 0, data: null, net: true }; } finally { if (t) clearTimeout(t); }
}
// GoTrue / PostgREST error bodies -> one friendly sentence (never echoes the password)
export function friendly(r, what = 'sign in') {
  if (r.net || r.status === 0) return 'Couldn’t reach the internet. Your airports are safe on this device; try again in a moment.';
  const d = r.data || {}, code = d.error_code || d.code || '', msg = String(d.msg || d.error_description || d.message || d.error || '').toLowerCase();
  if (code === 'invalid_credentials' || msg.includes('invalid login')) return 'That email and password don’t match. Check them and try again.';
  if (code === 'user_already_exists' || msg.includes('already registered') || msg.includes('already been registered')) return 'That email already has an account. Tap “Sign in” instead.';
  if (code === 'weak_password' || msg.includes('password should be') || msg.includes('weak')) return 'Pick a longer password (at least 6 characters).';
  if (code === 'email_not_confirmed' || msg.includes('not confirmed')) return 'Please confirm your email first (check your inbox), then sign in.';
  if (code === 'validation_failed' || msg.includes('valid email') || msg.includes('invalid format') || msg.includes('unable to validate email')) return 'That doesn’t look like a valid email address.';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || r.status === 429) return 'Too many tries just now. Wait a minute and try again.';
  if (code === 'signup_disabled' || msg.includes('signups not allowed')) return 'New accounts are switched off right now.';
  if (r.status >= 500) return 'The sync service is having a moment. Try again shortly.';
  return `Couldn’t ${what} (${r.status}). Try again.`;
}
const clean = (e) => String(e || '').trim().toLowerCase();
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean(e));
function adopt(d) {
  if (!d || !d.access_token || !d.refresh_token || !d.user) return null;
  const s = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Number(d.expires_at) || (now() + (Number(d.expires_in) || 3600)), user: { id: d.user.id, email: d.user.email || '' } };
  store(s); return s;
}
// -> { ok, signedIn, confirm, error }
export async function signUp(email, password) {
  email = clean(email);
  if (!validEmail(email)) return { ok: false, error: 'That doesn’t look like a valid email address.' };
  if (String(password || '').length < 6) return { ok: false, error: 'Pick a longer password (at least 6 characters).' };
  const r = await raw('/auth/v1/signup', { body: { email, password } });
  if (!r.ok) return { ok: false, error: friendly(r, 'create the account') };
  if (adopt(r.data)) return { ok: true, signedIn: true };   // auto-confirm is on: we have a session right away
  // no session = the project wants the email confirmed first (an existing address also looks like this when confirmation is on)
  return { ok: true, signedIn: false, confirm: true };
}
export async function signIn(email, password) {
  email = clean(email);
  if (!validEmail(email)) return { ok: false, error: 'That doesn’t look like a valid email address.' };
  if (!password) return { ok: false, error: 'Type your password.' };
  const r = await raw('/auth/v1/token?grant_type=password', { body: { email, password } });
  if (!r.ok || !adopt(r.data)) return { ok: false, error: friendly(r, 'sign in') };
  return { ok: true };
}
export async function signOut() {
  const s = session || readStored(); store(null);   // local airports always stay on this device
  if (s) raw('/auth/v1/logout', { token: s.access_token, timeout: 6000 }).catch(() => { });
  return { ok: true };
}
// swap the refresh token for a new session; a rejected token signs out (saves stay), a network hiccup keeps the session
export async function refresh() {
  if (refreshing) return refreshing;
  const s = session || readStored(); if (!s) return false;
  refreshing = (async () => {
    const r = await raw('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh_token } });
    if (r.ok && adopt(r.data)) return true;
    if (!r.net && r.status >= 400 && r.status < 500) store(null);   // revoked / expired for good
    return false;
  })().finally(() => { refreshing = null; });
  return refreshing;
}
// a valid access token (refreshed when it expires within a minute), or null
export async function token() {
  let s = session || readStored(); if (!s) return null; session = s;
  if (s.expires_at - now() < 60) { await refresh(); s = session || readStored(); if (!s || s.expires_at - now() < 5) return null; }
  return s.access_token;
}
// REST call as the signed-in user; one refresh + retry on a 401. -> { ok, status, data, net }
export async function authFetch(path, opts = {}) {
  let t = await token(); if (!t) return getUser() ? { ok: false, status: 0, data: null, net: true } : { ok: false, status: 401, data: null, noauth: true };   // still signed in = just can't refresh right now (offline)
  let r = await raw(path, { ...opts, token: t });
  if (r.status === 401) { if (await refresh()) { t = await token(); if (t) r = await raw(path, { ...opts, token: t }); } }
  return r;
}
export function init() { session = readStored(); if (session && session.expires_at - now() < 120) refresh(); return getUser(); }
