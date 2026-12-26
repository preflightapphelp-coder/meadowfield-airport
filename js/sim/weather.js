// Weather periods (every 4 h), 12-hour forecast, seasons, local clock.
import { SEASON_LOOK, WEATHER_PERIOD_S, SEASON_PERIOD_S, SEASON_WEIGHTS, SEASON_TEMP_F, WEATHER_KINDS, SEASONS, CROSSWIND_LIMIT, DAWN_H, DUSK_H, DAY_REAL_S, DAYTIME_REAL_S, NIGHT_REAL_S } from './data.js';

// ---------------------------------------------------------------- update 32: the game clock (25 real minutes of day + 5 of night)
// S.simTime keeps running at real pace (all real-second timers use it). The calendar runs on gameNow(). A game day is
// DAY_REAL_S (1,800 real s): local 06:00-21:00 (daytime, 15 game hours) takes DAYTIME_REAL_S (1,500 s, 100 s per game hour)
// and 21:00-06:00 (night, 9 game hours) takes NIGHT_REAL_S (300 s, ~33 s per game hour). The mapping works on the airport's
// local wall time (S.clk.off = UTC offset, refreshed at DST changes by reanchorDst), so dusk always lands at 9 pm on the clock.
// Before the anchor (old saves) game time = sim time, so stored calendar stamps stay valid.
const H = 3600000, DAY = 24 * H;
const RATE_D = (DUSK_H - DAWN_H) * 3600 / DAYTIME_REAL_S;          // game s per real s in daytime (36)
const RATE_N = (24 - DUSK_H + DAWN_H) * 3600 / NIGHT_REAL_S;       // ... at night (108)
const R_DAWN = DAWN_H * H / RATE_N, R_DUSK = R_DAWN + (DUSK_H - DAWN_H) * H / RATE_D, R_DAY = DAY_REAL_S * 1000;
// local game ms -> real ms (monotonic, R_DAY real ms per local day)
function toReal(L) {
  const d = Math.floor(L / DAY), u = L - d * DAY;
  const r = u < DAWN_H * H ? u / RATE_N : u < DUSK_H * H ? R_DAWN + (u - DAWN_H * H) / RATE_D : R_DUSK + (u - DUSK_H * H) / RATE_N;
  return d * R_DAY + r;
}
function fromReal(R) {
  const d = Math.floor(R / R_DAY), r = R - d * R_DAY;
  const u = r < R_DAWN ? r * RATE_N : r < R_DUSK ? DAWN_H * H + (r - R_DAWN) * RATE_D : DUSK_H * H + (r - R_DUSK) * RATE_N;
  return d * DAY + u;
}
export function gameNow(S, t = S.simTime) {
  const c = S.clk;
  if (!c) return t;
  if (c.v !== 32) return t > c.s ? c.g + (t - c.s) * (c.rate || 144) : t;   // an un-upgraded update 31 anchor (anchorClock replaces it on load)
  const off = c.off || 0;
  return fromReal(toReal(c.g + off) + (t - c.s)) - off;
}
// game-clock ms -> real-paced sim ms (inverse of gameNow after the anchor)
export function simAt(S, g) {
  const c = S.clk; if (!c) return g;
  if (c.v !== 32) return g > c.g ? c.s + (g - c.g) / (c.rate || 144) : g;
  const off = c.off || 0;
  return c.s + (toReal(g + off) - toReal(c.g + off));
}
// real seconds between two game times (e.g. how long a weather period really lasts)
export function realBetween(S, g0, g1) { return (simAt(S, g1) - simAt(S, g0)) / 1000; }
// UTC offset (ms) of the airport's zone at game time g
export function tzOffset(S, g) {
  try {
    const p = {}; for (const x of fmtFor(S.tz, 'full').formatToParts(new Date(g))) p[x.type] = x.value;
    const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return Math.round((wall - Math.floor(g / 1000) * 1000) / 60000) * 60000;
  } catch (e) { return -6 * H; }
}
export function anchorClock(S) {
  const c = S.clk;
  if (c && c.v === 32 && Number.isFinite(c.s) && Number.isFinite(c.g) && Number.isFinite(c.off)) return;
  const g = c && Number.isFinite(c.s) && Number.isFinite(c.g) ? gameNow(S) : S.simTime;   // keeps an update 31 clock's time of day
  S.clk = { v: 32, s: S.simTime, g, off: tzOffset(S, g) };
}
// move the anchor to "now" keeping game time continuous (used for DST changes and when the tutorial slides the clock)
export function reanchor(S, gNew = gameNow(S)) { S.clk = { v: 32, s: S.simTime, g: gNew, off: tzOffset(S, gNew) }; }
// the tutorial keeps real-time daylight: game time moves 1:1 with this step
export function slideClock(S, ms) { if (!S.clk) return; const g = gameNow(S); S.clk = { v: 32, s: S.simTime + ms, g: g + ms, off: S.clk.off !== undefined ? S.clk.off : tzOffset(S, g) }; }
// DST: if the zone's offset changed, re-anchor so 9 pm on the clock is still dusk (checked every few seconds by the host)
export function reanchorDst(S) { const c = S.clk; if (!c || c.v !== 32) return; const g = gameNow(S), o = tzOffset(S, g); if (o !== c.off) reanchor(S, g); }
// how far into day / night we are, for the clock card: {night, leftS} = real seconds until the next dusk / dawn
export function phaseInfo(S) {
  const h = localHour(S), night = h >= DUSK_H || h < DAWN_H;
  const g = gameNow(S), toH = night ? (h < DAWN_H ? DAWN_H - h : 24 - h + DAWN_H) : DUSK_H - h;
  return { night, leftS: Math.max(0, realBetween(S, g, g + toH * H)) };
}
// while the offline catch-up runs, nightly payouts and crew pay keep the old once-per-real-day pace (set by sim.js catchUp)
export let paceK = 1;
export function setPace(k) { paceK = k; }
// Intl is slow on phones: one cached formatter per zone
const _fmt = new Map();
function fmtFor(tz, kind) {
  const k = tz + '|' + kind; let f = _fmt.get(k);
  if (!f) {
    f = kind === 'hm' ? new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', hour12: false })
      : kind === 'str' ? new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
      : kind === 'full' ? new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false })
      : kind === 'dow' ? new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' })
      : new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    _fmt.set(k, f);
  }
  return f;
}
export function localDow(S, t) { t = t === undefined ? gameNow(S) : t; try { return fmtFor(S.tz, 'dow').format(new Date(t)); } catch (e) { return new Date(t).toUTCString().slice(0, 3); } }
export function localDate(S, t) { t = t === undefined ? gameNow(S) : t; try { return fmtFor(S.tz, 'day').format(new Date(t)); } catch (e) { return new Date(t).toISOString().slice(0, 10); } }
import { rnd, weighted, rr } from './util.js';

export function seasonIndex(S, t = gameNow(S)) {
  return (Math.floor((t - S.epoch) / 1000 / SEASON_PERIOD_S) + S.seasonOffset) % 4;
}
export function seasonName(S, t) { return SEASONS[seasonIndex(S, t)]; }

export const MAX_FORECAST_PERIODS = 29;   // current period + 28 future 6h periods = 7 days max

export function genPeriod(S, start, forceKind, prevKind = null) {
  const si = seasonIndex(S, start);
  let kind = forceKind;
  if (!kind) {
    const lv = (S && S.level) || 1;
    const prevSevere = prevKind === 'tstorm' || prevKind === 'heavysnow' || prevKind === 'icestorm';
    // update 33: rarer severe weather that scales gently with airport level (never two severe periods back-to-back)
    const sevChance = prevSevere || lv < 4 ? 0 : lv < 7 ? 0.045 : lv < 12 ? 0.075 : 0.11;
    if (sevChance > 0 && rnd(S) < sevChance) {
      if (si === 0) kind = lv >= 7 && rnd(S) < 0.45 ? 'icestorm' : 'heavysnow';
      else if (si === 1) kind = lv >= 7 && rnd(S) < 0.30 ? 'icestorm' : (lv >= 5 ? 'tstorm' : 'storm');
      else if (si === 2) kind = lv >= 5 ? 'tstorm' : 'storm';
      else kind = lv >= 5 && rnd(S) < 0.55 ? 'tstorm' : 'heavysnow';
    } else {
      kind = weighted(S, SEASON_WEIGHTS[si]);
    }
  }
  let windKt;
  if (kind === 'tstorm') windKt = Math.round(rr(S, 22, 36));
  else if (kind === 'windy') windKt = Math.round(rr(S, 22, 32));
  else if (kind === 'storm' || kind === 'icestorm') windKt = Math.round(rr(S, 16, 30));
  else if (kind === 'heavysnow') windKt = Math.round(rr(S, 14, 24));
  else windKt = Math.round(rr(S, 3, 13));
  // prevailing westerlies with variation
  let windDir = Math.round((270 + rr(S, -110, 110) + 360) % 360 / 10) * 10 || 360;
  let tempF = Math.round(SEASON_TEMP_F[si] + rr(S, -8, 8) + (kind === 'snow' || kind === 'heavysnow' ? -6 : 0));
  if (kind === 'snow' || kind === 'heavysnow') tempF = Math.min(tempF, 28);
  if (kind === 'icestorm') tempF = Math.min(tempF, 30);
  return { kind, windDir, windKt, tempF, start, end: start + WEATHER_PERIOD_S * 1000 };
}

export function ensureForecast(S) {
  if (!S || !S.weather || !Array.isArray(S.weather.periods) || !S.weather.periods.length) return;
  const P = S.weather.periods;
  while (P.length < MAX_FORECAST_PERIODS) {
    const last = P[P.length - 1];
    P.push(genPeriod(S, last.end, null, last.kind));
  }
  if (P.length > MAX_FORECAST_PERIODS) P.length = MAX_FORECAST_PERIODS;
}

export function initWeather(S) {
  const start = gameNow(S);
  const periods = [];
  // first period always pleasant so the first session shows a working field
  periods.push(genPeriod(S, start, 'clear'));
  for (let i = 1; i < MAX_FORECAST_PERIODS; i++) periods.push(genPeriod(S, periods[i - 1].end, null, periods[i - 1].kind));
  return { periods, snowCover: 0, wet: 0 };
}

export function current(S) { return S.weather.periods[0]; }

// shift to next period; returns {prev, next}
export function advance(S, now = gameNow(S), forceKind) {
  const W = S.weather;
  const prev = W.periods.shift();
  if (forceKind) W.periods[0] = genPeriod(S, now, forceKind);
  else { W.periods[0].start = now; W.periods[0].end = now + WEATHER_PERIOD_S * 1000; }
  // re-chain following periods
  for (let i = 1; i < W.periods.length; i++) { W.periods[i].start = W.periods[i - 1].end; W.periods[i].end = W.periods[i].start + WEATHER_PERIOD_S * 1000; }
  while (W.periods.length < MAX_FORECAST_PERIODS) W.periods.push(genPeriod(S, W.periods[W.periods.length - 1].end, null, W.periods[W.periods.length - 1].kind));
  return { prev, next: W.periods[0] };
}

export function localHour(S, t = gameNow(S)) {
  try {
    const parts = fmtFor(S.tz, 'hm').formatToParts(new Date(t));
    const h = +parts.find(p => p.type === 'hour').value % 24, m = +parts.find(p => p.type === 'minute').value;
    return h + m / 60;
  } catch (e) { const d = new Date(t); return d.getUTCHours() - 6 + d.getUTCMinutes() / 60; }
}
export function localTimeStr(S, t = gameNow(S)) {
  try { return fmtFor(S.tz, 'str').format(new Date(t)); }
  catch (e) { return new Date(t).toLocaleTimeString(); }
}
// 0 = day, 1 = full night. update 32: night is exactly the 5-minute 21:00-06:00 stretch; dusk darkens over the last
// 0.6 game hours before 9 pm (~60 real s) and dawn brightens over the first 0.6 after 6 am, both inside the daytime
const RAMP = 0.6;
export function nightFactor(S, t = gameNow(S)) {
  const h = localHour(S, t);
  if (h >= DUSK_H || h < DAWN_H) return 1;
  if (h > DUSK_H - RAMP) return smooth((h - (DUSK_H - RAMP)) / RAMP);
  if (h < DAWN_H + RAMP) return smooth((DAWN_H + RAMP - h) / RAMP);
  return 0;
}
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
export function sunInfo(S, t = gameNow(S)) {
  const h = localHour(S, t);
  const si = seasonIndex(S, t);
  const k = (h - DAWN_H) / (DUSK_H - DAWN_H); // 0..1 over the daytime
  const elev = Math.sin(Math.max(0, Math.min(1, k)) * Math.PI) * ([28, 50, 65, 40][si]);
  const az = -70 + k * 140; // degrees east->west through south
  return { elev, az, day: k > 0 && k < 1 };
}

// is a thunderstorm cell overhead right now (cells pass through ~40% of the time)
// cells come and go on a real-time beat (a 60 s cycle, ~26 s overhead) whatever the clock speed
export function stormActive(S, t = gameNow(S)) {
  const w = current(S);
  if (w.kind !== 'storm' && w.kind !== 'tstorm') return false;
  const real = Math.max(0, realBetween(S, w.start, t));
  return (real % 60) < 26;
}

export function lowVis(S) { const k = current(S).kind; return k === 'fog' || k === 'lowcloud'; }

// crosswind/headwind components for landing toward compass heading h
export function windComponents(S, hdg) {
  const w = current(S);
  const d = (w.windDir - hdg) * Math.PI / 180;
  return { head: w.windKt * Math.cos(d), cross: Math.abs(w.windKt * Math.sin(d)) };
}
export function crosswindLimit(cls) { return CROSSWIND_LIMIT[cls]; }
export function weatherLabel(w) { return WEATHER_KINDS[w.kind].name; }

// update 13: the field's seasonal colours, blended into the next season over the last ~20% of each season
export function seasonLook(S) {
  const x = (gameNow(S) - S.epoch) / 1000 / SEASON_PERIOD_S, i = seasonIndex(S), frac = x - Math.floor(x);
  const A = SEASON_LOOK[i], B = SEASON_LOOK[(i + 1) % 4];
  const k = Math.min(1, Math.max(0, (frac - 0.8) / 0.2)), t = k * k * (3 - 2 * k);
  const mix = (a, b) => a + (b - a) * t;
  return { col: A.col.map((c, j) => mix(c, B.col[j])), a: mix(A.a, B.a), frost: mix(A.frost, B.frost), fall: mix(i === 3 ? 1 : 0, (i + 1) % 4 === 3 ? 1 : 0), idx: i };
}

// update 15: how deep into dawn/dusk we are, 0..1 (peaks as the sun meets the horizon), used to warm the light
// update 32: centred on the dusk / dawn ramps either side of the 9 pm - 6 am night
export function twilight(S, t = gameNow(S)) {
  const h = localHour(S, t);
  const bump = (c, w) => { const x = Math.max(0, 1 - Math.abs(h - c) / w); return x * x * (3 - 2 * x); };
  return Math.max(bump(DAWN_H + 0.35, 0.9), bump(DUSK_H - 0.35, 0.9));
}
