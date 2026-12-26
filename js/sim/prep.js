// Update 13: the weather + seasons prep loop. Pure, DOM-free.
// prepNudges(S) looks at the 12-hour forecast and the calendar and says what the player should get ready for;
// prepTick(S) announces each new nudge once; firstFrost / firstStorm are small story beats with a reward for being prepared.
import { PREP, VEHICLES, BUILD, WEATHER_KINDS, inc } from './data.js';
import { runways, buildings } from './world.js';
import { rwyEnds, feed, emit, earn, addXP, onceEvery } from './sim.js';
import * as WX from './weather.js';
import { fmtMoney } from './util.js';
import { introOn } from './intro.js';
import { weatherStationTier } from './u33.js';

export const hasPlow = (S) => S.vehicles.some(v => v.type === 'plow');
export const snowReady = (S) => hasPlow(S) && S.crews.snow > 0;
export const fireCover = (S) => buildings(S).some(b => b.kind === 'firestation') || S.vehicles.some(v => v.type === 'fire') || S.crews.fire > 0;

function runwayEnds(S) {
  const out = [];
  for (const r of runways(S)) for (const E of rwyEnds(r)) out.push({ n: E.num, ils: !!(r.ils && r.ils[E.key]), apl: !!(r.apl && r.apl[E.key]) });
  return out;
}
const whenTxt = (S, p) => {
  const h = (p.start - WX.gameNow(S)) / 3600000;   // update 31: game hours
  return h < 0.75 ? 'within the hour' : `at ${WX.localTimeStr(S, p.start)} (in ~${Math.round(h)} h)`;
};

// How far through the current season, 0..1, and days left in it
export function seasonProgress(S) {
  const x = (WX.gameNow(S) - S.epoch) / 1000 / (5 * 86400);
  const frac = x - Math.floor(x);
  return { frac, daysLeft: (1 - frac) * 5 };
}

// [{key, icon, text, ok, tab}] : ok=true means "you're ready" (shown with a tick, never toasted)
export function prepNudges(S) {
  const out = [];
  if (!runways(S).length) return out;
  const tier = weatherStationTier(S);
  if (tier <= 0) return out;   // update 33: forecast & advance warnings unlock once a Weather Station is built
  WX.ensureForecast(S);
  const maxP = [0, 8, 12, 28][tier] || 8;
  const ends = runwayEnds(S), fc = S.weather.periods.slice(1, 1 + maxP);
  const L = S.level;
  const fog = fc.find(p => p.kind === 'fog');
  if (fog) {
    const shut = ends.filter(e => !e.ils);
    const ic = BUILD.ils.cost, short = !S.testMode && S.wallet < ic;
    const first = shut[0] && shut[0].n, rest = shut.slice(1).map(e => e.n).join(', ');
    // update 15: an ILS is sold per runway end, so say so (and what the other end needs)
    const endNote = shut.length > 1 ? ` (${fmtMoney(ic)} per runway end; RWY ${rest} needs its own later)` : ' (one runway end)';
    out.push(shut.length
      ? { key: 'fog:' + fog.start, icon: '🌫️', ok: false, tab: 'build', tool: 'ils', text: `Fog ${whenTxt(S, fog)}: only an ILS (Lv8) can land planes in fog. ${L >= 8 ? (short ? `Save up ${fmtMoney(ic)} for an ILS on RWY ${first}${endNote}; you have ${fmtMoney(S.wallet)}.` : `Install an ILS on RWY ${first}${endNote}: build tray → ILS.`) : 'Until then arrivals will hold or divert.'}` }
      : { key: 'fogok:' + fog.start, icon: '🌫️', ok: true, text: `Fog ${whenTxt(S, fog)}: every runway end has an ILS, so you stay open.` });
  }
  const low = fc.find(p => p.kind === 'lowcloud');
  if (low) {
    const bad = ends.filter(e => !e.ils && !e.apl);
    out.push(bad.length
      ? { key: 'low:' + low.start, icon: '☁️', ok: false, tab: 'build', text: `Low clouds ${whenTxt(S, low)}: RWY ${bad.map(e => e.n).join(', ')} needs PAPI + approach lights (Lv3, ${fmtMoney(BUILD.papi.cost)} each) to stay open.` }
      : { key: 'lowok:' + low.start, icon: '☁️', ok: true, text: `Low clouds ${whenTxt(S, low)}: your runway ends have PAPI or an ILS, so arrivals continue.` });
  }
  const snow = fc.find(p => p.kind === 'snow' || p.kind === 'heavysnow' || p.kind === 'icestorm');
  const seasonsAhead = WX.seasonIndex(S) === 3 && seasonProgress(S).daysLeft < 2.5;   // Fall -> Winter
  if (snow || seasonsAhead) {
    const missing = [!hasPlow(S) ? `buy a snowplow (Lv${VEHICLES.plow.level}, ${fmtMoney(VEHICLES.plow.cost)})` : '', !S.crews.snow ? 'hire a snow crew' : ''].filter(Boolean).join(' and ');
    const dl = Math.max(1, Math.ceil(seasonProgress(S).daysLeft));   // update 14: pluralize off the number we show
    const head = snow ? `Snow ${whenTxt(S, snow)}` : `Winter is coming (${dl} ${dl === 1 ? 'day' : 'days'} left of fall)`;
    out.push(snowReady(S)
      ? { key: 'snowok:' + (snow ? snow.start : 'w' + WX.seasonIndex(S) + Math.floor((WX.gameNow(S) - S.epoch) / 86400000 / 5)), icon: '❄️', ok: true, text: `${head}: your plow and snow crew are ready.` }
      : { key: 'snow:' + (snow ? snow.start : 'w' + Math.floor((WX.gameNow(S) - S.epoch) / 86400000 / 5)), icon: '❄️', ok: false, tab: hasPlow(S) ? 'crew' : 'vehicles', text: `${head}: ${missing} so runways reopen fast.` });
  }
  const storm = fc.find(p => p.kind === 'storm' || p.kind === 'tstorm');
  if (storm && Object.values(S.contracts || {}).some(c => c.state === 'active')) {
    out.push(fireCover(S)
      ? { key: 'stormok:' + storm.start, icon: '⛈️', ok: true, text: `Storm ${whenTxt(S, storm)}: expect ground stops. Your fire cover is ready.` }
      : { key: 'storm:' + storm.start, icon: '⛈️', ok: false, tab: 'build', tool: 'firestation', text: `Storm ${whenTxt(S, storm)}: ground stops while a cell is overhead. A Fire Station (Lv${BUILD.firestation.level}, ${fmtMoney(BUILD.firestation.cost)}) counts as rescue cover for airline flights; a fire truck (${fmtMoney(VEHICLES.fire.cost)}) also works.` });
  }
  return out;
}

export function prepTick(S) {
  if (!S.prep) S.prep = { seen: {} };
  if (S.testMode || introOn(S)) return;
  const seen = S.prep.seen;
  for (const n of prepNudges(S)) {
    if (n.ok || seen[n.key]) continue;
    seen[n.key] = S.simTime;
    if (!onceEvery(S, 'prepNudge', 150)) continue;   // update 31: weather turns every 2.5 min now; at most one heads-up toast per ~2.5 min
    feed(S, 'weather', `${n.icon} Heads-up: ${n.text}`, true);
    emit(S, { type: 'prepNudge', key: n.key, text: n.text });
  }
  ilsTick(S);
  const ks = Object.keys(seen); if (ks.length > 40) for (const k of ks.sort((a, b) => seen[a] - seen[b]).slice(0, ks.length - 40)) delete seen[k];
}

// story beats, called when a new weather period begins
export function weatherBeat(S, next) {
  if (!S.prep) S.prep = { seen: {} };
  if (S.testMode || introOn(S)) return;
  const P = S.prep;
  if (next.kind === 'snow' && !P.frost) {
    P.frost = true;
    if (snowReady(S)) {
      earn(S, PREP.frostCash, 'story'); addXP(S, PREP.frostXP, 'story');
      feed(S, 'story', `❄️ First frost of the year! Your plow and snow crew were ready: +${fmtMoney(inc(PREP.frostCash))} and +${PREP.frostXP} XP for being prepared.`, true);
    } else feed(S, 'story', `❄️ First frost of the year! Snow will ice the runway. Next time, a snowplow (Lv${VEHICLES.plow.level}) and a snow crew make this a bonus.`, true);
    emit(S, { type: 'prepBeat', kind: 'frost' });
  }
  if (next.kind === 'storm' && !P.storm) {
    P.storm = true;
    if (S.level >= 5 && fireCover(S)) {
      earn(S, PREP.stormCash, 'story'); addXP(S, PREP.stormXP, 'story');
      feed(S, 'story', `⛈️ First storm of the year! Your fire & rescue cover was ready: +${fmtMoney(inc(PREP.stormCash))} and +${PREP.stormXP} XP for being prepared.`, true);
    } else feed(S, 'story', `⛈️ First storm of the year! Cells cause ground stops while they pass. At Lv5, fire & rescue cover turns storms into a bonus.`, true);
    emit(S, { type: 'prepBeat', kind: 'storm' });
  }
}

// update 14: the ILS payoff beat for the fog nudge: save up -> install -> "stays open in fog" with a reward on the first fog landing
const hasIls = (S) => runwayEnds(S).some(e => e.ils);
export function ilsTick(S) {
  if (!S.ilsArc) S.ilsArc = { step: 'wait' };
  const a = S.ilsArc; if (a.step === 'done' || S.testMode || introOn(S)) return;
  const cost = BUILD.ils.cost, ils = hasIls(S), fogAhead = S.weather.periods.slice(0, 4).some(p => p.kind === 'fog');
  let step = a.step;
  if (a.step === 'wait') {
    if (S.level >= BUILD.ils.level && fogAhead && runways(S).length) step = ils ? 'fog' : S.wallet >= cost ? 'place' : 'save';
  } else if (a.step === 'save' || a.step === 'place') {
    step = ils ? 'fog' : S.wallet >= cost ? 'place' : 'save';
  } else if (a.step === 'fog') {
    const wx = S.stats.wx;
    if (ils && wx && wx.kind === 'fog' && wx.landed >= 1) {
      a.step = 'done';
      earn(S, PREP.ilsCash, 'story'); addXP(S, PREP.ilsXP, 'story');
      feed(S, 'story', `🌫️ Fog, and you stayed open! Your ILS landed ${wx.landed} plane${wx.landed > 1 ? 's' : ''} while other fields shut down: +${fmtMoney(inc(PREP.ilsCash))} and +${PREP.ilsXP} XP.`, true);
      emit(S, { type: 'prepBeat', kind: 'ils' });
      return;
    }
    if (!ils) step = S.wallet >= cost ? 'place' : 'save';
  }
  if (step === a.step) return;
  a.step = step;
  if (step === 'save') feed(S, 'story', `📡 Fog is coming. An ILS (${fmtMoney(cost)} per runway end) is what keeps planes landing in it: save up for one end (you have ${fmtMoney(S.wallet)}).`, true);
  if (step === 'place') feed(S, 'story', `📡 You can afford an ILS now (${fmtMoney(cost)} per runway end). Build tray → ILS, then tap near a runway end.`, true);
  if (step === 'fog') feed(S, 'story', `📡 ILS ready! Next time fog rolls in, your runway stays open. Watch the first landing for a bonus.`, true);
  emit(S, { type: 'ilsStep', step });
}
