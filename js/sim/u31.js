// update 31: progression & pacing.
//  - Build goals: a long "build this, build that" track that sits beside the daily goals. Each one unlocks with the airport level,
//    pays cash (doubled like every other income, inside earn) + XP once, and is checked by the host every ~3 s (sim.js tick), so
//    the co-op guest just sees S.u31 arrive in the next snapshot and gets the host's toast through the shared events.
//  - The +$5,000 level-up bonus: S.levelBonusPaidTo (default 1 on old saves) remembers the last level paid. A save loaded above
//    that level is paid the difference once, with one friendly toast.
//  - The game clock anchor (S.clk) for 10-minute days: see weather.js gameNow().
import { BUILD, CREWS, LEVEL_UP_BONUS, inc } from './data.js';
import { feed, emit, earn, addXP, payLevelBonus } from './sim.js';
import { buildings, runways, stands } from './world.js';
import { roadNet } from './landside.js';
import { anchorClock } from './weather.js';
import { fmtMoney } from './util.js';

const hasB = (S, kind, n = 1) => buildings(S).filter(o => o.kind === kind).length >= n;
const blocks = (S, k, size) => (S.blocks || []).filter(b => b.k === k && (size === undefined || (b.size || 1) === size));
const tieDowns = (S) => stands(S).filter(s => s.size === 1 && !s.parent && !s.gate).length;
const crewTotal = (S) => Object.keys(S.crews || {}).reduce((a, k) => a + (CREWS[k] ? S.crews[k] || 0 : 0), 0);
const roadLinked = (S) => { const n = roadNet(S); return !!(n && n.conn && n.conn.size > 0); };
const B = (kind) => (S) => hasB(S, kind);

// cash is the base amount (earn() doubles it: the Goals sheet shows the doubled figure); level = when it shows up
export const BUILD_GOALS = [
  { id: 'road', level: 1, icon: '🛣️', text: 'Connect a road to Hwy 9', cash: 300, xp: 15, check: roadLinked },
  { id: 'pad', level: 1, icon: '⬜', text: 'Lay a Concrete Pad', cash: 200, xp: 10, check: (S) => blocks(S, 'pad').length > 0 },
  { id: 'gaRow', level: 1, icon: '🅿️', text: 'Build a GA stand row (3 tie-downs)', cash: 400, xp: 20, check: (S) => tieDowns(S) >= 3 },
  { id: 'thangar', level: 1, icon: '🏚️', text: 'Build a T-hangar', cash: 500, xp: 20, check: B('thangar') },
  { id: 'hire1', level: 1, icon: '🦺', text: 'Hire your first crew member', cash: 300, xp: 15, check: (S) => crewTotal(S) >= 1 },
  { id: 'hangar', level: 1, icon: '🛩️', text: 'Build a Hangar', cash: 800, xp: 25, check: B('hangar') },
  { id: 'tower', level: 2, icon: '🗼', text: 'Build the Control Tower', cash: 1000, xp: 30, check: B('tower') },
  { id: 'flightschool', level: 2, icon: '🎓', text: 'Open a Flight School', cash: 1000, xp: 30, check: B('flightschool') },
  { id: 'gaRow2', level: 2, icon: '🅿️', text: 'Grow the GA ramp to 6 tie-downs', cash: 600, xp: 20, check: (S) => tieDowns(S) >= 6 },
  { id: 'diner', level: 3, icon: '🍔', text: 'Open the Airport Diner', cash: 1200, xp: 35, check: B('diner') },
  { id: 'papi', level: 3, icon: '💡', text: 'Install PAPI + approach lights', cash: 800, xp: 25, check: (S) => runways(S).some(r => r.apl && (r.apl.a || r.apl.b)) },
  { id: 'rampStand', level: 3, icon: '🅿️', text: 'Add a Ramp stand (2×2)', cash: 800, xp: 25, check: (S) => blocks(S, 'stand', 2).length > 0 },
  { id: 'mxhangar', level: 4, icon: '🔧', text: 'Build a Maintenance Hangar', cash: 1500, xp: 40, check: B('mxhangar') },
  { id: 'pave', level: 4, icon: '🚧', text: 'Pave the runway', cash: 1200, xp: 35, check: (S) => runways(S).some(r => !r.gravel) },
  { id: 'crew3', level: 4, icon: '🦺', text: 'Hire a crew of 3', cash: 800, xp: 25, check: (S) => crewTotal(S) >= 3 },
  { id: 'fuelfarm', level: 5, icon: '🛢️', text: 'Build a Fuel Farm', cash: 1800, xp: 45, check: B('fuelfarm') },
  { id: 'regional', level: 5, icon: '🏢', text: 'Open a Regional Terminal', cash: 3000, xp: 60, check: B('regional') },
  { id: 'lot', level: 5, icon: '🚗', text: 'Build a Parking Lot', cash: 1000, xp: 30, check: (S) => blocks(S, 'lot').length > 0 },
  { id: 'firestation', level: 5, icon: '🚒', text: 'Build a Fire Station', cash: 1500, xp: 40, check: B('firestation') },
  { id: 'crew6', level: 5, icon: '🦺', text: 'Grow your crew to 6', cash: 1200, xp: 35, check: (S) => crewTotal(S) >= 6 },
  { id: 'fbo', level: 6, icon: '💼', text: 'Open a Private Jet FBO', cash: 3000, xp: 60, check: B('fbo') },
  { id: 'deicepad', level: 7, icon: '❄️', text: 'Build the De-icing Pad & Snowplow Barn', cash: 3500, xp: 70, check: B('deicepad') },
  { id: 'rental', level: 7, icon: '🚙', text: 'Open a Rental Car Center', cash: 3500, xp: 70, check: B('rental') },
  { id: 'cargo', level: 8, icon: '📦', text: 'Build a Cargo Hangar', cash: 4500, xp: 80, check: B('cargo') },
  { id: 'garage', level: 8, icon: '🅿️', text: 'Build a Parking Garage', cash: 4000, xp: 75, check: B('garage') },
  { id: 'ils', level: 8, icon: '📡', text: 'Install an ILS', cash: 3500, xp: 70, check: (S) => runways(S).some(r => r.ils && (r.ils.a || r.ils.b)) },
  { id: 'crew10', level: 8, icon: '🦺', text: 'Grow your crew to 10', cash: 2500, xp: 50, check: (S) => crewTotal(S) >= 10 },
  // update 33: build goals for all 12 new buildings
  { id: 'weatherstation', level: 3, icon: '📡', text: 'Build a Weather Station & Radar', cash: 2500, xp: 45, check: B('weatherstation') },
  { id: 'obsdeck', level: 4, icon: '🔭', text: 'Open an Observation Deck', cash: 3200, xp: 55, check: B('obsdeck') },
  { id: 'skydive', level: 4, icon: '🪂', text: 'Open the Skydiving Center', cash: 4000, xp: 60, check: B('skydive') },
  { id: 'helipad', level: 5, icon: '🚁', text: 'Build a Helipad', cash: 4200, xp: 65, check: B('helipad') },
  { id: 'celllot', level: 6, icon: '📱', text: 'Build the Cell Phone & Rideshare Lot', cash: 5000, xp: 75, check: B('celllot') },
  { id: 'security', level: 7, icon: '🚔', text: 'Build Airport Police & Security HQ', cash: 7500, xp: 95, check: B('security') },
  { id: 'museum', level: 8, icon: '🏛️', text: 'Open the Aviation Museum', cash: 8500, xp: 105, check: B('museum') },
  { id: 'catering', level: 9, icon: '🍱', text: 'Build the Airline Catering Kitchen', cash: 9500, xp: 115, check: B('catering') },
  { id: 'longpark', level: 10, icon: '🚌', text: 'Open Long-Term Parking & Shuttle', cash: 12000, xp: 130, check: B('longpark') },
  { id: 'solarfarm', level: 11, icon: '☀️', text: 'Build the Solar Farm', cash: 16000, xp: 150, check: B('solarfarm') },
  { id: 'mover', level: 12, icon: '🚝', text: 'Build the Inter-Terminal People Mover', cash: 15000, xp: 145, check: B('mover') },
  { id: 'crewbase', level: 13, icon: '🧑‍✈️', text: 'Open the Crew Base & Sim Center', cash: 20000, xp: 180, check: B('crewbase') },
  { id: 'subway', level: 10, icon: '🚇', text: 'Open the Airport Subway Station', cash: 7000, xp: 110, check: B('subway') },
  { id: 'commuter', level: 10, icon: '🏢', text: 'Open a Commuter Terminal', cash: 7000, xp: 110, check: B('commuter') },
  { id: 'jetStand', level: 10, icon: '🅿️', text: 'Add a Jet stand (3×3)', cash: 3000, xp: 60, check: (S) => blocks(S, 'stand', 3).length > 0 },
  { id: 'runway2', level: 12, icon: '🛬', text: 'Build a second runway', cash: 8000, xp: 120, check: (S) => runways(S).length >= 2 },
  { id: 'mainline', level: 15, icon: '🏢', text: 'Open a Mainline Terminal', cash: 12000, xp: 160, check: B('mainline') },
  { id: 'hub', level: 20, icon: '🌐', text: 'Open the International Hub', cash: 20000, xp: 250, check: B('hub') },
];
for (const g of BUILD_GOALS) if (g.level < 1) g.level = 1;

function U(S) {
  if (!S.u31 || typeof S.u31 !== 'object') S.u31 = { v: 1, bg: {} };
  if (!S.u31.bg || typeof S.u31.bg !== 'object' || Array.isArray(S.u31.bg)) S.u31.bg = {};
  return S.u31;
}
const safe = (g, S) => { try { return !!g.check(S); } catch (e) { return false; } };

// for the Goals sheet: open build goals (unlocked, not done), the next few locked ones, and the tally
export function buildGoalView(S) {
  const done = (S.u31 && S.u31.bg) || {};
  const open = BUILD_GOALS.filter(g => !done[g.id] && g.level <= (S.level || 1));
  const next = BUILD_GOALS.filter(g => !done[g.id] && g.level > (S.level || 1)).slice(0, 2);
  return { open, next, done: BUILD_GOALS.filter(g => done[g.id]).length, total: BUILD_GOALS.length, cash: (g) => inc(g.cash) };
}

// host only (sim.js tick, every ~3 s): pay every unlocked build goal whose building now exists, in ONE feed line / toast
export function buildGoalTick(S) {
  if (S.intro && S.intro.step !== 'done') return;
  const u = U(S), got = [];
  for (const g of BUILD_GOALS) {
    if (u.bg[g.id] || g.level > (S.level || 1)) continue;
    if (safe(g, S)) { u.bg[g.id] = S.simTime || 1; got.push(g); }
  }
  if (!got.length) return;
  let cash = 0, xp = 0;
  for (const g of got) { cash += earn(S, g.cash, 'buildgoal'); xp += g.xp; }
  const text = got.length === 1
    ? `🏗️ Build goal done: ${got[0].text} (+${fmtMoney(cash)}, +${xp} XP).`
    : `🏗️ ${got.length} build goals done: ${got.map(g => g.text).join('; ')} (+${fmtMoney(cash)}, +${xp} XP).`;
  feed(S, 'goal', text, true);
  emit(S, { type: 'buildGoal', ids: got.map(g => g.id), cash });
  addXP(S, xp, 'goal');   // after the feed line, so a level-up it causes reads in order
}

// called from upgradeSave on every load (and right after a new airport is made). Idempotent.
export function upgrade31(S) {
  anchorClock(S);
  if (!S.stats) return;
  const first = !S.u31 || typeof S.u31 !== 'object';
  const u = U(S);
  if (!Number.isFinite(u.v)) u.v = 1;
  const fresh = first && (S.level || 1) <= 1 && !(S.xp > 0) && !(S.stats.landings > 0);
  // retroactive +$5,000 per level already reached (old saves start at levelBonusPaidTo = 1)
  if (!Number.isFinite(S.levelBonusPaidTo)) S.levelBonusPaidTo = 1;
  const owed = Math.max(0, (S.level | 0) - S.levelBonusPaidTo);
  const paid = payLevelBonus(S);
  if (paid) {
    const text = `🎁 Retroactive level-up bonus: +${fmtMoney(paid)}! (${owed} level${owed > 1 ? 's' : ''} × ${fmtMoney(LEVEL_UP_BONUS)})`;
    feed(S, 'level', text, true);
    emit(S, { type: 'bonus', text });
  }
  // build goals the airport already finished before update 31: marked done once, cash only (no XP, so the level stays put), one toast
  if (first) {
    const got = BUILD_GOALS.filter(g => g.level <= Math.max(1, S.level || 1) && safe(g, S));
    for (const g of got) u.bg[g.id] = S.simTime || 1;
    if (got.length && !fresh && !S.testMode) {
      let cash = 0; for (const g of got) cash += earn(S, g.cash, 'buildgoal');
      const text = `🏗️ ${got.length} build goal${got.length > 1 ? 's' : ''} already done on your airport: +${fmtMoney(cash)} caught up. More under Goals 🎯.`;
      feed(S, 'level', text, true);   // 'level' lines are not toasted from the feed: the 'bonus' event below is the one toast
      emit(S, { type: 'bonus', text });
    }
  }
}
