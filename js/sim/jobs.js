// "You run the show": player jobs, patience & moods, daily goals, named pilots, special flights,
// runway hazards + inspection. Pure sim code (no DOM).
import { AC, AIRLINES, GOAL_POOL, goalReward, PATIENCE, XP, VEHICLES, inc } from './data.js';
import { feed, emit, addXP, earn, rwyName, rwyLen } from './sim.js';
import { rnd, rr, pick, clamp, toWorld, fmtMoney, distToSeg, projT } from './util.js';
import { runways, objById } from './world.js';
import * as WX from './weather.js';

// ------------------------------------------------------------------ daily goals (shared by both players)
export function localDay(S, t) { return WX.localDate(S, t); }   // update 31: the game-clock date (a new day every 10 real minutes)
export function ensureGoals(S) {
  const day = localDay(S);
  if (S.goals && S.goals.day === day) return S.goals;
  const airline = Object.values(S.contracts).some(c => c.state === 'active');
  const pool = GOAL_POOL.filter(g => !g.airline || airline).slice();
  const list = [];
  while (list.length < 3 && pool.length) {
    const g = pool.splice(Math.floor(rnd(S) * pool.length), 1)[0];
    const n = Math.round(rr(S, g.n[0], g.n[1]));
    list.push({ id: g.id, text: g.text.replace('{n}', n), n, c: 0, done: false });
  }
  S.goals = { day, list, allDone: false };
  S.goalBoost = 0;
  feed(S, 'goal', `New daily goals: ${list.map(g => g.text.toLowerCase()).join('; ')}.`);
  return S.goals;
}
export function goalTick(S, id, by, amt = 1) {
  if (S.intro && S.intro.step !== 'done') return;   // update 8: goals start after the tutorial
  const G = ensureGoals(S);
  for (const g of G.list) {
    if (g.id !== id || g.done) continue;
    g.c = Math.min(g.n, g.c + amt);
    if (g.c >= g.n) {
      g.done = true;
      const GR = goalReward(S.level);   // update 10: scales with the airport level
      addXP(S, GR.xp, 'goal');
      earn(S, GR.cash, 'goal');
      S.goalBoost = Math.min(0.2, (S.goalBoost || 0) + GR.boost);
      feed(S, 'goal', `🎯 Daily goal done: ${g.text} (+${GR.xp} XP${S.testMode ? '' : ', +' + fmtMoney(inc(GR.cash))}, happier passengers).`, true, by || null);
      emit(S, { type: 'goal', g });
    }
  }
  if (!G.allDone && G.list.every(g => g.done)) {
    G.allDone = true;
    const bonus = goalReward(S.level).bonus;
    addXP(S, bonus, 'goals');
    feed(S, 'goal', `🌟 All of today’s goals done! +${bonus} XP bonus.`, true);
  }
}

// ------------------------------------------------------------------ patience & mood
export function patienceFor(f) {
  let p = PATIENCE[f.cls] || 90;
  if (f.special === 'vip') p *= 0.7;
  if (f.special === 'medevac') p *= 0.5;
  if (f.arcFirst) p = 1e6;   // update 11: the coached first airline turnaround waits
  if (f.first && !f.fueled) p = 1e6;   // update 6: the tutorial's first customer waits for you
  return p;
}
export function flightMood(f) {
  const P = patienceFor(f);
  let m = 1 - Math.max(0, f.waitT || 0) / (P * 2);
  if (f.needsFuel && !f.fueled) m -= 0.25;
  if (!f.bags) m -= 0.2;
  if (f.selfPush) m -= 0.15;
  if (f.marshalled) m += 0.15;
  if (f.emergency && !f.emergency.responded) m -= 0.3;
  return clamp(m, 0, 1);
}
export const moodFace = (m) => m >= 0.75 ? '😊' : m >= 0.45 ? '😐' : '😠';
export function recordMood(S, f, m) {
  if (!S.stats.moods) S.stats.moods = [];
  S.stats.moods.push(m);
  if (S.stats.moods.length > 40) S.stats.moods.shift();
  if (f.pilot !== undefined && S.pilots && S.pilots[f.pilot]) {
    const p = S.pilots[f.pilot], before = p.mood;
    p.mood = clamp(p.mood * 0.55 + m * 0.45, 0, 1); p.visits++;
    if (before < 0.75 && p.mood >= 0.75) feed(S, 'pilot', `${p.name} ${moodFace(p.mood)} loves flying into ${S.name || 'Meadowfield'} now and will visit more often.`);
    if (before >= 0.45 && p.mood < 0.45) feed(S, 'pilot', `${p.name} ${moodFace(p.mood)} is grumpy about slow service and may stay away.`, true);
  }
  if (f.airline && S.contracts[f.airline]) { const c = S.contracts[f.airline]; c.sat = clamp(c.sat + (m - 0.6) * 8, 0, 100); }
}
export function pickPilot(S) {
  if (!S.pilots) return -1;
  const busy = new Set(S.flights.map(f => f.pilot));
  let tot = 0; const w = S.pilots.map((p, i) => busy.has(i) ? 0 : 0.25 + p.mood * p.mood * 1.5);
  w.forEach(x => tot += x);
  if (!tot) return -1;
  let r = rnd(S) * tot;
  for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return i; }
  return w.length - 1;
}
export function isReady(f) { return f.phase === 'parked' && f.stay <= 0 && (f.gaveUp || ((!f.needsFuel || f.fueled) && f.bags)); }

// ------------------------------------------------------------------ player / crew jobs
export function doBags(S, f, by) {
  if (f.bags) return false;
  f.bags = true;
  if (!by && f.airline && S.crewArc && S.crewArc.step === 'watch') S.crewArc.seen = (S.crewArc.seen || 0) + 1;   // update 12: the hired handler did one
  earn(S, 60, 'bags');
  if (by) { feed(S, 'bags', `${S.players[by].name} loaded ${f.cargo ? 'the freight' : 'the bags'} for ${f.call}.`, false, by); goalTick(S, 'bags', by); }   // update 26: freighters
  return true;
}
export function doPush(S, f, v, by) {
  if (f.pushReady) return false;
  f.pushReady = true; f.tugBy = v ? v.id : null;
  if (by) { goalTick(S, 'push', by); }
  return true;
}
export function doMarshal(S, f, by) {
  if (f.marshalled) return false;
  f.marshalled = true;
  earn(S, f.cls === 'ga' ? 20 : 60, 'tip');
  addXP(S, XP.marshal[f.cls] || 3, 'marshal');
  S.players[by].wave = 3.5;
  feed(S, 'marshal', `${S.players[by].name} marshalled ${f.call} in with the wands (+${fmtMoney(inc(f.cls === 'ga' ? 20 : 60))} tip).`, false, by);
  goalTick(S, 'marshal', by);
  return true;
}
export function doRespond(S, f, by) {
  if (!f.emergency || f.emergency.responded) return false;
  f.emergency.responded = true;
  addXP(S, 40, 'rescue');
  feed(S, 'rescue', `🚒 ${by ? S.players[by].name : 'Fire & rescue'} met ${f.call}'s emergency landing. Everyone is safe (+40 XP).`, true, by);
  return true;
}
export function clearTakeoff(S, f, by) {
  if (f.phase !== 'holdShort' || f.cleared) return false;
  f.cleared = true;
  if (by) goalTick(S, 'clear', by);
  return true;
}

// ------------------------------------------------------------------ runway hazards (debris, birds) + inspection
export function hazards(S, dt) {
  // kind fallback: birds wander off and FBO staff sweep debris if nobody comes (never shuts the field for long)
  for (const r of runways(S)) {
    if (!r.hazard) continue;
    r.hazard.age = (r.hazard.age || 0) + dt;
    if (r.hazard.age > (r.hazard.kind === 'birds' ? 360 : 600)) {
      feed(S, 'repair', r.hazard.kind === 'birds' ? `🐦 The birds left RWY ${rwyName(r)} on their own.` : `FBO staff swept the debris off RWY ${rwyName(r)} (it was closed a long time).`);
      r.hazard = null;
    }
  }
  S.nextHazard = (S.nextHazard === undefined ? 600 : S.nextHazard) - dt;
  const h = WX.localHour(S);
  const sunrise = h >= 6 && h < 9;
  if (S.nextHazard > 0) return;
  S.nextHazard = rr(S, 700, 1300) * (sunrise ? 0.5 : 1);
  const rws = runways(S).filter(r => !r.hazard);
  if (!rws.length) return;
  const r = pick(S, rws), t = rr(S, 0.2, 0.8);
  const kind = rnd(S) < 0.55 ? 'fod' : 'birds';
  r.hazard = { kind, x: r.a.x + (r.b.x - r.a.x) * t, z: r.a.z + (r.b.z - r.a.z) * t, t: S.simTime };
  feed(S, 'hazard', kind === 'fod'
    ? `🔩 Debris spotted on RWY ${rwyName(r)}. It's closed until someone drives the ops truck over to pick it up.`
    : `🐦 A flock of birds settled on RWY ${rwyName(r)}. Chase them off with the ops truck.`, true);
}
export function clearHazard(S, r, by) {
  if (!r.hazard) return false;
  const k = r.hazard.kind;
  r.hazard = null;
  addXP(S, XP.repair, 'hazard');
  feed(S, 'repair', `${by ? S.players[by].name : 'Ops crew'} ${k === 'fod' ? 'cleared the debris from' : 'chased the birds off'} RWY ${rwyName(r)} (+${XP.repair} XP).`, false, by);
  if (by) goalTick(S, 'fix', by);
  return true;
}
// driving the ops truck along a runway counts as an inspection once 80% of its length is covered
export function inspectTick(S, v) {
  if (v.type !== 'ops' || !v.driver) return;
  const day = localDay(S);
  if (!S.inspect || S.inspect.day !== day) S.inspect = { day, cov: {}, done: [] };
  for (const r of runways(S)) {
    if (distToSeg(v, r.a, r.b) > r.w / 2 + 2) continue;
    const n = Math.max(4, Math.round(rwyLen(r) / 10));
    const i = Math.floor(clamp(projT(v, r.a, r.b), 0, 0.999) * n);
    const cov = S.inspect.cov[r.id] || (S.inspect.cov[r.id] = []);
    if (!cov.includes(i)) cov.push(i);
    if (cov.length >= n * 0.8 && !S.inspect.done.includes(r.id)) {
      S.inspect.done.push(r.id);
      addXP(S, 20, 'inspect');
      feed(S, 'repair', `🔦 ${S.players[v.driver].name} inspected RWY ${rwyName(r)}: all clear (+20 XP).`, false, v.driver);
      goalTick(S, 'inspect', v.driver);
    }
  }
}

// ------------------------------------------------------------------ special flights
export function specialKind(S) {
  // called when a flight spawns; returns null | 'vip' | 'medevac'
  const r = rnd(S);
  if (r < 0.05) return 'medevac';
  if (r < 0.08) return 'vip';
  return null;
}
