// Update 15: a few cozy events after the first ~30 minutes of play. Small rewards, never a penalty.
//   Saturday fly-in  : a little flock of GA planes drops in (Saturdays, daytime); each one that parks tips, all three pay a bonus
//   Banner tow       : a pilot tows a banner over Bellwater, lands, and thanks you (daytime)
//   Pancake breakfast: the FBO flips pancakes on a morning; GA pilots who park donate to the fund
// Pure and DOM-free. cozyTick(S) runs every 3 s from tick(); cozyParked(S, f) is called when a plane parks.
import { COZY } from './data.js';
import { runways, stands } from './world.js';
import { spawnFlight, feed, emit, earn, addXP } from './sim.js';
import * as WX from './weather.js';
import { fmtMoney } from './util.js';
import { inc } from './data.js';   // update 31
import { introOn } from './intro.js';

const FINE_WX = ['clear', 'cloudy', 'windy'];
export function localDow(S, t) { return WX.localDow(S, t); }   // update 31: on the game clock
function cozyState(S) {
  if (!S.cozy) S.cozy = { play: (S.stats && S.stats.landings >= 25) ? COZY.afterSec : 0, seen: {}, n: 0, last: -1e9, active: null };
  return S.cozy;
}
export function cozyOn(S) { return !S.testMode && !introOn(S); }

// Punishing things (edge-light failures and other hazards) wait for the first cozy event, but never longer than a few minutes
export function cozyHold(S) {
  if (!cozyOn(S)) return false;
  const C = cozyState(S);
  return C.play >= COZY.afterSec && !C.n && C.play < COZY.afterSec + COZY.holdSec;
}

const KINDS = {
  fly: {
    name: 'Saturday fly-in', icon: '🛩️', gate: (S, h) => localDow(S) === 'Sat' && h >= 9 && h < 17,
    start: (S, C) => {
      C.active.need = 3;
      for (let i = 0; i < 3; i++) { const f = spawnFlight(S, 'ga', null, null); f.cozy = 'fly'; }
      return `🛩️ Saturday fly-in! A little flock of club pilots is dropping in for a look at ${S.players.A.name ? S.players.A.name + "'s" : 'your'} field. Park them in the tie-downs: ${fmtMoney(inc(COZY.fly.tip))} tip each, plus ${fmtMoney(inc(COZY.fly.bonus))} if all three get in.`;
    },
    park: (S, C, f) => { earn(S, COZY.fly.tip, 'cozy'); C.active.got++; return `🛩️ ${f.call} is in for the fly-in: +${fmtMoney(inc(COZY.fly.tip))} tip (${C.active.got}/3).`; },
    done: (S) => { earn(S, COZY.fly.bonus, 'cozy'); addXP(S, COZY.fly.xp, 'cozy'); return `🎉 Fly-in complete! All three planes made it in: +${fmtMoney(inc(COZY.fly.bonus))} and +${COZY.fly.xp} XP. Everyone is talking about Bellwater.`; },
  },
  banner: {
    name: 'Banner tow', icon: '🎏', gate: (S, h) => h >= 9 && h < 17.5,
    start: (S, C) => {
      C.active.need = 1;
      const f = spawnFlight(S, 'ga', null, null); f.cozy = 'banner'; f.call = 'BANNER ' + (1 + (C.seen.banner || 0));
      return `🎏 A banner tow is coming in! A local pilot is towing “Welcome to Bellwater” over town and wants to land here. Park ${f.call} for a thank-you.`;
    },
    park: (S, C, f) => { earn(S, COZY.banner.tip, 'cozy'); C.active.got++; return `🎏 ${f.call} is down and the pilot waves from the cockpit: +${fmtMoney(inc(COZY.banner.tip))}.`; },
    done: (S) => { addXP(S, COZY.banner.xp, 'cozy'); return `🎏 The banner made the whole town look up: +${COZY.banner.xp} XP.`; },
  },
  pancake: {
    name: 'Pancake breakfast', icon: '🥞', gate: (S, h) => h >= 6.5 && h < 10.5,
    start: (S, C) => {
      C.active.need = COZY.pancake.n;
      return `🥞 Pancake breakfast at the FBO! Pilots who park this morning drop a donation in the jar: ${fmtMoney(inc(COZY.pancake.tip))} each for the next ${COZY.pancake.n}, then a ${fmtMoney(inc(COZY.pancake.bonus))} thank-you from the club.`;
    },
    park: (S, C, f) => { earn(S, COZY.pancake.tip, 'cozy'); C.active.got++; return `🥞 ${f.call}'s pilot had pancakes and gave +${fmtMoney(inc(COZY.pancake.tip))} (${C.active.got}/${COZY.pancake.n}).`; },
    done: (S) => { earn(S, COZY.pancake.bonus, 'cozy'); addXP(S, COZY.pancake.xp, 'cozy'); return `🥞 The jar is full! The flying club adds +${fmtMoney(inc(COZY.pancake.bonus))} and +${COZY.pancake.xp} XP.`; },
  },
};
export const COZY_KINDS = Object.keys(KINDS);

function eligible(S, C) {
  if (!runways(S).length || stands(S).length < 2) return null;   // needs a couple of places to park
  if (!FINE_WX.includes(WX.current(S).kind) || WX.nightFactor(S) > 0.2) return null;
  const h = WX.localHour(S);
  const order = COZY_KINDS.slice().sort((a, b) => (C.seen[a] || 0) - (C.seen[b] || 0));
  return order.find(k => (C.seen[k] || 0) < COZY.maxEach && KINDS[k].gate(S, h)) || null;
}

export function cozyTick(S) {
  if (!cozyOn(S)) return;
  const C = cozyState(S);
  C.play += 3;
  const a = C.active;
  if (a) {
    if (a.kind !== 'banner' && S.spawn.ga > 25) S.spawn.ga = 25;   // a livelier field while the party is on
    if (C.play >= a.until) {   // no penalty for missing it: it just wraps up
      C.active = null; C.last = C.play;
      feed(S, 'story', `${KINDS[a.kind].icon} The ${KINDS[a.kind].name.toLowerCase()} is winding down. Thanks for hosting!`, false);
      emit(S, { type: 'cozy', kind: a.kind, phase: 'end' });
    }
    return;
  }
  if (C.play < COZY.afterSec || C.play - C.last < COZY.gapSec || C.n >= COZY.maxTotal) return;
  const kind = eligible(S, C); if (!kind) return;
  C.seen[kind] = (C.seen[kind] || 0) + 1; C.n++;
  C.active = { kind, got: 0, need: 1, until: C.play + COZY.windowSec, id: C.n };
  const txt = KINDS[kind].start(S, C);
  feed(S, 'story', txt, true);
  emit(S, { type: 'cozy', kind, phase: 'start' });
}

// called when a plane parks (sim.js taxiIn)
export function cozyParked(S, f) {
  const C = S.cozy; if (!C || !C.active || f.cls !== 'ga') return;
  const a = C.active, K = KINDS[a.kind];
  const mine = f.cozy === a.kind;
  if (a.kind === 'pancake' ? false : !mine) return;   // fly-in and banner only count their own planes
  if (a.got >= a.need) return;
  feed(S, 'story', K.park(S, C, f), false);
  if (a.got >= a.need) {
    feed(S, 'story', K.done(S), true);
    emit(S, { type: 'cozy', kind: a.kind, phase: 'done' });
    C.active = null; C.last = C.play;
  }
}
