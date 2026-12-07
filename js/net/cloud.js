// Update 23b: cloud saves for co-op rooms (Supabase REST RPC, same project and publishable key as realtime.js).
// The host phone saves the whole airport under the room code; whoever opens the room next (even alone) resumes from it.
const BASE = 'https://epduruzlydtkfvyoridg.supabase.co/rest/v1/rpc/';
const KEY = 'sb_publishable_Tl-MNuvdrUZmn6ALYCmLHg_9ajupEx_';
export const KEEPALIVE_MAX = 60000, SIZE_CAP = 500000;

async function rpc(name, body, { keepalive = false, timeout = 9000 } = {}) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctl && !keepalive ? setTimeout(() => ctl.abort(), timeout) : null;
  try {
    const res = await fetch(BASE + name, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body), keepalive, signal: ctl && !keepalive ? ctl.signal : undefined });
    if (!res.ok) throw new Error('cloud ' + res.status);
    return await res.json();
  } finally { if (t) clearTimeout(t); }
}
// -> null (no such room) or { state, rev, updated_by, updated_at }; throws if the cloud can't be reached
export async function getRoom(code) {
  const r = await rpc('meadowfield_get_room', { p_code: code });
  return Array.isArray(r) && r.length ? r[0] : null;
}
// -> { saved, rev }; never throws (null when the cloud can't be reached)
export async function saveRoom(code, S, rev, slot, { keepalive = false } = {}) {
  let st = S, body = JSON.stringify({ p_code: code, p_state: st, p_rev: rev, p_slot: slot });
  if (body.length > SIZE_CAP) {   // too big for the 512 KB cap: a trimmed copy (older feed lines and mood history go first)
    st = { ...S, feed: (S.feed || []).slice(-40), notes: (S.notes || []).slice(-40), stats: { ...S.stats, moods: ((S.stats && S.stats.moods) || []).slice(-30) } };
    body = JSON.stringify({ p_code: code, p_state: st, p_rev: rev, p_slot: slot });
  }
  try {
    const r = await rpc('meadowfield_save_room', body, { keepalive: keepalive && body.length < KEEPALIVE_MAX });
    const row = Array.isArray(r) ? r[0] : r;
    return row && typeof row.saved === 'boolean' ? { saved: row.saved, rev: row.rev, size: body.length } : null;
  } catch (e) { console.warn('cloud save failed', e && e.message); return null; }
}
