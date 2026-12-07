// update 30: one small save field. S.u30.hide remembers which gentle coach cards a player has dismissed ("Got it" or the timer), so a hint
// like "save up $40,000 for a Regional Terminal" never comes back on its own while you are saving. Safe to run on every load.
export const HINT_KEYS = ['arcSave'];
export function u30Init() { return { v: 1, hide: {} }; }
export function upgrade30(S) {
  if (!S.u30 || typeof S.u30 !== 'object') S.u30 = u30Init();
  if (!S.u30.hide || typeof S.u30.hide !== 'object' || Array.isArray(S.u30.hide)) S.u30.hide = {};
  if (!Number.isFinite(S.u30.v)) S.u30.v = 1;
}
export const hintHidden = (S, key) => !!(S.u30 && S.u30.hide && S.u30.hide[key]);
