// update 33: Airport Hotel removal + refund, severe weather helpers, 6 new emergency types,
// late-December holiday rush, Weather Station 3-tier forecast unlock, and 12 new buildings.
import { U33, BUILD, TERMINAL_KINDS, inc } from './data.js';
import { rnd, rr, pick, fmtMoney } from './util.js';
import * as WX from './weather.js';
import { roadNet, roadPath, repairLandsideRoads, repairTerminalFronts } from './landside.js';

export const hasB = (S, kind) => (S.objects || []).some(o => o.type === 'building' && o.kind === kind);
export const countB = (S, kind) => (S.objects || []).filter(o => o.type === 'building' && o.kind === kind).length;
const introOn = (S) => !!(S.intro && S.intro.step !== 'done');
const cents = (v) => Math.round((+v || 0) * 100) / 100;

export function u33Init() {
  return {
    v: 1,
    roadsFixed: false,
    emerg: null,
    emergNext: 3600,   // update 35: rare, see EMERG_GAP
    emergDone: 0,
    helis: [],
    caters: [],
    shuttles: [],
    timers: { heli: 45, obs: 80, mus: 90, sec: 140, sky: 65, shuttle: 12 },
    nightlyAt: null,
  };
}

export function U33State(S) {
  if (!S.u33 || typeof S.u33 !== 'object') S.u33 = u33Init();
  const u = S.u33;
  if (!u.timers || typeof u.timers !== 'object') u.timers = { heli: 45, obs: 80, mus: 90, sec: 140, sky: 65, shuttle: 12 };
  if (!Array.isArray(u.helis)) u.helis = [];
  if (!Array.isArray(u.caters)) u.caters = [];
  if (!Array.isArray(u.shuttles)) u.shuttles = [];
  if (!Number.isFinite(u.emergNext)) u.emergNext = 3600;
  // update 35: at most one emergency per hour of play, random 60-120 min gap. Old saves with the short 5-9 min timer get a fresh rare gap once.
  if (u.emergGapV !== 35) { u.emergGapV = 35; if (u.emergNext < 3600) u.emergNext = rr(S, 3600, 7200); }
  if (!Number.isFinite(u.emergDone)) u.emergDone = 0;
  return u;
}

// Highest Weather Station tier built on the airport (0 = none, 1 = Mast, 2 = Radar Dome, 3 = Doppler Tower)
export function weatherStationTier(S) {
  let best = 0;
  for (const o of (S && S.objects) || []) {
    if (o.type === 'building' && o.kind === 'weatherstation') {
      const t = Math.max(1, Math.min(3, Math.round(o.tier || 1)));
      if (t > best) best = t;
    }
  }
  return best;
}

// Late-December holiday rush: Dec 18 through Dec 31 (either on the airport's game calendar OR real-world date)
export function isHolidayRush(S) {
  const checkStr = (s) => {
    if (!s || typeof s !== 'string') return false;
    const m = s.match(/^d{4}-(d{2})-(d{2})/);
    if (!m) return false;
    return Number(m[1]) === 12 && Number(m[2]) >= 18 && Number(m[2]) <= 31;
  };
  try {
    if (S && checkStr(WX.localDate(S))) return true;
  } catch (e) { }
  try {
    const now = new Date();
    if (now.getMonth() === 11 && now.getDate() >= 18 && now.getDate() <= 31) return true;
  } catch (e) { }
  return false;
}

// Lightning hold during Severe Thunderstorms (pauses ramp work while lightning cell is overhead)
export function lightningHold(S) {
  if (!S || !S.weather || !S.weather.periods || !S.weather.periods[0]) return false;
  return S.weather.periods[0].kind === 'tstorm' && WX.stormActive(S);
}

// Strip any Airport Hotel from a save, refund $45,000 each, clean up hotel fields, and repair auto-generated roads once
export function upgrade33(S) {
  const u = U33State(S);

  // 1. Remove any Airport Hotel buildings & refund their cost ($45,000 each, exact, not multiplied)
  const hotels = (S.objects || []).filter(o => o.type === 'building' && o.kind === 'hotel');
  if (hotels.length) {
    const ids = new Set(hotels.map(h => h.id));
    S.objects = S.objects.filter(o => !ids.has(o.id) && !ids.has(o.parent));
    const refund = hotels.length * U33.hotelRefund;
    if (!S.testMode) S.wallet = cents((S.wallet || 0) + refund);
    if (S.undo) {
      for (const k of ['A', 'B']) {
        if (Array.isArray(S.undo[k])) S.undo[k] = S.undo[k].filter(x => !ids.has(x.id));
      }
    }
    if (S.ver) S.ver.layout = (S.ver.layout || 0) + 1;
    S.feed = S.feed || [];
    S.feed.push({
      t: S.simTime || 0,
      rt: Date.now(),
      kind: 'money',
      text: `Removed ${hotels.length} Airport Hotel${hotels.length > 1 ? 's' : ''} and refunded ${fmtMoney(refund)} to your wallet.`,
      imp: true,
    });
  }
  if (S.u26 && typeof S.u26 === 'object') {
    delete S.u26.hotelNext;
    delete S.u26.hotelLast;
  }

  // 2. Ensure any Weather Station has a valid tier (1..3)
  for (const o of S.objects || []) {
    if (o.type === 'building' && o.kind === 'weatherstation') {
      if (!Number.isFinite(o.tier) || o.tier < 1) o.tier = 1;
      if (o.tier > 3) o.tier = 3;
    }
  }

  // 3. Repair existing saves' auto-generated landside roads once (never deletes player-placed roads)
  if (!u.roadsFixed) {
    u.roadsFixed = true;
    try { repairLandsideRoads(S); } catch (e) { console.warn('road repair', e); }
  }
  // update 34: full-width frontage road along every connected airline terminal (idempotent, adds only)
  try { repairTerminalFronts(S); } catch (e) { console.warn('terminal front repair', e); }
}

// ------------------------------------------------------------------ 6 new emergency types
const EMERG_DEFS = [
  {
    kind: 'engine_fail',
    minLevel: 3,
    icon: '🔥',
    title: 'Engine Failure on Approach',
    desc: (S, e) => `${e.call} reports an engine failure on final approach and requests emergency equipment standing by.`,
    choices: [
      { id: 'fire', label: '🚒 Dispatch Fire & Rescue', hint: 'Best reward (free with Fire Station/Truck, else $300)' },
      { id: 'rwy', label: '📡 Clear Priority Runway', hint: 'Safe landing, smaller bonus' },
    ],
  },
  {
    kind: 'blown_tire',
    minLevel: 4,
    icon: '🛞',
    title: 'Blown Tire on Runway',
    desc: (S, e) => `${e.call} blew a main tire on touchdown! RWY ${e.rwyName || 'Active'} is closed until the tire debris is cleared.`,
    choices: [
      { id: 'tow', label: '🔧 Fast Tow & Sweep Now', hint: 'Reopens runway immediately (free w/ Ops crew, else $400)' },
      { id: 'ops', label: '🚗 Send Ops Crew', hint: 'Clears runway in ~20 s' },
    ],
  },
  {
    kind: 'fuel_spill',
    minLevel: 3,
    icon: '⛽',
    title: 'Fuel Spill on the Ramp',
    desc: () => `A refueling hose burst on the ramp! Quick containment keeps stands open and safe.`,
    choices: [
      { id: 'foam', label: '🧯 Foam & Hazmat Containment', hint: 'Fast cleanup (+bonus with Fire Station)' },
      { id: 'absorb', label: '🚧 Cordon & Absorbent Crew', hint: 'Safe cleanup, smaller bonus' },
    ],
  },
  {
    kind: 'sick_pax',
    minLevel: 5,
    icon: '🚑',
    title: 'Medical Emergency on Board',
    desc: (S, e) => `${e.call} has a sick passenger on board and needs immediate EMS at the gate.`,
    choices: [
      { id: 'ems', label: '🚑 Priority Gate & EMS', hint: 'Fast transfer (+bonus with Helipad or Security HQ)' },
      { id: 'clinic', label: '🏥 Direct to Clinic Bay', hint: 'Safe handoff' },
    ],
  },
  {
    kind: 'hydraulic',
    minLevel: 6,
    icon: '⚠️',
    title: 'Hydraulic Failure — Long Runway Needed',
    desc: (S, e) => `${e.call} lost primary hydraulics and requests your longest runway (5,000+ ft) with foam standby.`,
    choices: [
      { id: 'long', label: '🛬 Assign Longest Runway + Foam', hint: 'Big reward with a 5,000+ ft runway' },
      { id: 'divert', label: '↪️ Divert to Regional Hub', hint: 'Safe diversion, no penalty' },
    ],
  },
  {
    kind: 'lost_ga',
    minLevel: 2,
    icon: '🧭',
    title: 'Lost GA Pilot Requests Vector',
    desc: (S, e) => `${e.call} (student pilot) is disoriented near Bellwater and needs help finding the field.`,
    choices: [
      { id: 'vector', label: '📻 Give Radar Vector & Lights', hint: 'Best reward (+bonus with Tower or Weather Station)' },
      { id: 'beacon', label: '🔦 Turn Up Beacon & Guide In', hint: 'Safe arrival' },
    ],
  },
];

export function emergDef(kind) { return EMERG_DEFS.find(d => d.kind === kind) || null; }

function pickCall(S) {
  const live = (S.flights || []).find(f => f.phase !== 'gone' && f.call);
  if (live) return live.call;
  return pick(S, ['N418MF', 'N702BW', 'PH 214', 'LS 309', 'SB 518', 'N924CP']);
}

export function triggerEmergency(S, kind, H) {
  const u = U33State(S);
  const def = emergDef(kind);
  if (!def) return null;
  const rws = (S.objects || []).filter(o => o.type === 'runway');
  const r = rws.length ? rws[0] : null;
  let rwyId = null, rwyNameStr = '';
  if (kind === 'blown_tire' && r && !r.hazard) {
    rwyId = r.id;
    rwyNameStr = H.rwyName ? H.rwyName(r) : 'Active';
    r.hazard = { kind: 'tire', x: (r.a.x + r.b.x) / 2, z: (r.a.z + r.b.z) / 2, t: S.simTime, age: 0 };
  }
  const e = {
    id: 'em' + Math.floor((S.simTime || Date.now()) % 1e9) + '_' + (u.emergDone + 1),
    kind,
    call: pickCall(S),
    rwyId,
    rwyName: rwyNameStr,
    at: S.simTime,
    ttl: 90,
  };
  u.emerg = e;
  H.feed(S, 'rescue', `${def.icon} ${def.title}: ${def.desc(S, e)}`, true);
  H.emit(S, { type: 'emerg', kind, id: e.id });
  return e;
}

export function resolveEmergency(S, slot, choiceId, H) {
  const u = U33State(S);
  const e = u.emerg;
  if (!e) return { ok: false, why: 'No active emergency' };
  const def = emergDef(e.kind);
  const who = slot && S.players && S.players[slot] ? S.players[slot].name : 'Airport ops';
  let cash = 400, xp = 20, msg = '';

  const hasFire = hasB(S, 'firestation') || (S.vehicles || []).some(v => v.type === 'fire') || (S.crews && S.crews.fire > 0);
  const hasOps = (S.crews && S.crews.ops > 0) || (S.vehicles || []).some(v => v.type === 'ops');

  if (e.kind === 'engine_fail') {
    if (choiceId === 'fire') {
      if (!hasFire && !S.testMode && S.wallet >= 300) H.spend(S, 300);
      cash = hasFire ? 950 : 800; xp = 45;
      msg = `🚒 ${who} dispatched Fire & Rescue for ${e.call}'s engine failure — safe landing!`;
    } else {
      cash = 450; xp = 25;
      msg = `📡 ${who} cleared a priority runway for ${e.call} — landed safely.`;
    }
  } else if (e.kind === 'blown_tire') {
    const r = (S.objects || []).find(o => o.id === e.rwyId) || (S.objects || []).find(o => o.type === 'runway' && o.hazard && o.hazard.kind === 'tire');
    if (choiceId === 'tow') {
      if (!hasOps && !S.testMode && S.wallet >= 400) H.spend(S, 400);
      if (r && r.hazard) r.hazard = null;
      cash = 800; xp = 40;
      msg = `🔧 ${who} cleared the blown tire debris immediately — RWY ${e.rwyName || 'Active'} is back open!`;
    } else {
      if (r && r.hazard) r.hazard.age = 580;   // clears in ~20s via normal hazard sweep
      cash = 500; xp = 25;
      msg = `🚗 ${who} sent the ops crew to clear the blown tire on RWY ${e.rwyName || 'Active'}.`;
    }
  } else if (e.kind === 'fuel_spill') {
    if (choiceId === 'foam') {
      cash = hasFire ? 850 : 650; xp = 35;
      msg = `🧯 ${who} contained the ramp fuel spill with foam — stands stayed open!`;
    } else {
      cash = 400; xp = 20;
      msg = `🚧 ${who} cordoned and cleaned up the fuel spill safely.`;
    }
  } else if (e.kind === 'sick_pax') {
    const bonus = hasB(S, 'helipad') || hasB(S, 'security');
    if (choiceId === 'ems') {
      cash = bonus ? 950 : 750; xp = 40;
      msg = `🚑 ${who} rushed EMS to ${e.call}'s gate — passenger safely in care!`;
    } else {
      cash = 450; xp = 25;
      msg = `🏥 ${who} guided ${e.call} to the clinic bay for a safe medical handoff.`;
    }
  } else if (e.kind === 'hydraulic') {
    const maxLenFt = Math.max(0, ...(S.objects || []).filter(o => o.type === 'runway').map(r => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) * 25));
    if (choiceId === 'long') {
      if (maxLenFt >= 4900) {
        cash = 1200; xp = 55;
        msg = `🛬 ${who} brought ${e.call} down safely on the long runway with foam standby!`;
      } else {
        cash = 600; xp = 30;
        msg = `🛬 ${who} guided ${e.call} onto a tight runway — stopped safely just before the end!`;
      }
    } else {
      cash = 300; xp = 15;
      msg = `↪️ ${who} safely diverted ${e.call} to the regional hub.`;
    }
  } else if (e.kind === 'lost_ga') {
    const bonus = hasB(S, 'tower') || weatherStationTier(S) >= 1;
    if (choiceId === 'vector') {
      cash = bonus ? 650 : 500; xp = 35;
      msg = `📻 ${who} vectored ${e.call} onto final with full runway lights — grateful pilot on the ground!`;
    } else {
      cash = 350; xp = 20;
      msg = `🔦 ${who} boosted the beacon and guided ${e.call} safely home.`;
    }
  }

  const paid = H.earn(S, cash, 'emergency');
  H.addXP(S, xp, 'emergency');
  H.feed(S, 'rescue', `${msg} (+${fmtMoney(paid)}, +${xp} XP)`, true, slot);
  u.emerg = null;
  u.emergDone++;
  u.emergNext = rr(S, 3600, 7200);   // update 35: random 60-120 minutes of active play until the next emergency
  return { ok: true, paid, xp };
}

// ------------------------------------------------------------------ tick for emergencies + 12 new buildings
export function u33Tick(S, dt, live, H) {
  if (introOn(S)) return;
  const u = U33State(S);
  const T = u.timers;

  // 1. Emergencies (only when live, max 1 at a time, auto-resolves gently after 90s if ignored)
  if (live) {
    if (u.emerg) {
      u.emerg.ttl = (u.emerg.ttl || 90) - dt;
      if (u.emerg.ttl <= 0) {
        const def = emergDef(u.emerg.kind);
        resolveEmergency(S, null, def ? def.choices[1].id : 'auto', H);
      }
    } else {
      u.emergNext -= dt;
      if (u.emergNext <= 0) {
        const pool = EMERG_DEFS.filter(d => (S.level || 1) >= d.minLevel);
        if (pool.length && (S.objects || []).some(o => o.type === 'runway')) {
          const picked = pick(S, pool);
          triggerEmergency(S, picked.kind, H);
        } else {
          u.emergNext = 600;
        }
      }
    }
  }

  // 2. Helipad: spawn medevac / news / tour helicopters (visible in scene.js)
  const pads = (S.objects || []).filter(o => o.type === 'building' && o.kind === 'helipad');
  u.helis = u.helis.filter(h => S.simTime < h.tEnd);
  if (pads.length && live) {
    T.heli -= dt;
    if (T.heli <= 0) {
      T.heli = rr(S, U33.helipad.every[0], U33.helipad.every[1]) / Math.min(2, pads.length);
      const pad = pick(S, pads);
      const kind = pick(S, ['medevac', 'news', 'tour']);
      const dur = 28000;   // 10s inbound, 10s landed, 8s outbound
      const ang = rnd(S) * Math.PI * 2;
      u.helis.push({ id: 'h' + Math.floor(S.simTime % 1e8), padId: pad.id, x: pad.x, z: pad.z, ang, kind, t0: S.simTime, tEnd: S.simTime + dur });
      const fee = U33.helipad.fee[kind] || 300;
      const paid = H.earn(S, fee, 'helipad');
      H.addXP(S, U33.helipad.xp, 'helipad');
      const lbl = kind === 'medevac' ? 'Medevac chopper' : kind === 'news' ? 'Bellwater News chopper' : 'Scenic tour helicopter';
      if (H.onceEvery(S, 'u33heli', 300)) H.feed(S, 'money', `🚁 ${lbl} landed at your Helipad (+${fmtMoney(paid)}).`);
    }
  }

  // 3. Observation Deck: visitor donations
  const obs = countB(S, 'obsdeck');
  if (obs && live) {
    T.obs -= dt;
    if (T.obs <= 0) {
      T.obs = rr(S, U33.obsdeck.every[0], U33.obsdeck.every[1]);
      H.earn(S, U33.obsdeck.fee * Math.min(3, obs), 'obsdeck');
    }
  }

  // 4. Aviation Museum: visitor ticket bursts
  const mus = countB(S, 'museum');
  if (mus && live) {
    T.mus -= dt;
    if (T.mus <= 0) {
      T.mus = rr(S, U33.museum.every[0], U33.museum.every[1]);
      const paid = H.earn(S, U33.museum.ticket * Math.min(2, mus), 'museum');
      if (H.onceEvery(S, 'u33mus', 420)) H.feed(S, 'money', `🏛️ Tour group visited the Aviation Museum (+${fmtMoney(paid)} in tickets).`);
    }
  }

  // 5. Police & Security HQ: handles lost/unruly passenger incidents automatically
  if (hasB(S, 'security') && live) {
    T.sec -= dt;
    if (T.sec <= 0) {
      T.sec = rr(S, U33.security.incidentEvery[0], U33.security.incidentEvery[1]);
      const paid = H.earn(S, U33.security.incidentPay, 'security');
      H.addXP(S, U33.security.incidentXP, 'security');
      if (H.onceEvery(S, 'u33sec', 480)) {
        const what = pick(S, ['reunited a lost traveler with their family', 'calmly escorted an unruly passenger from the gate', 'cleared a quick security screening rush']);
        H.feed(S, 'info', `🚔 Airport Police ${what} (+${fmtMoney(paid)}, +${U33.security.incidentXP} XP).`);
      }
    }
  }

  // 6. Skydiving Center: clear-day jump sorties
  const sky = countB(S, 'skydive');
  const wxk = S.weather && S.weather.periods && S.weather.periods[0] ? S.weather.periods[0].kind : 'clear';
  if (sky && live && (wxk === 'clear' || wxk === 'cloudy')) {
    T.sky -= dt;
    if (T.sky <= 0) {
      T.sky = rr(S, U33.skydive.every[0], U33.skydive.every[1]);
      const paid = H.earn(S, U33.skydive.fee * Math.min(2, sky), 'skydive');
      H.addXP(S, U33.skydive.xp, 'skydive');
      if (H.onceEvery(S, 'u33sky', 360)) H.feed(S, 'money', `🪂 Tandem skydiving load dropped in over the field (+${fmtMoney(paid)}).`);
    }
  }

  // 7. Airline Catering Kitchen: visible catering trucks driving to parked jets/regionals
  const kitchens = (S.objects || []).filter(o => o.type === 'building' && o.kind === 'catering');
  u.caters = u.caters.filter(c => S.simTime < c.tEnd);
  if (kitchens.length && live && !lightningHold(S)) {
    for (const f of S.flights || []) {
      if (f.phase !== 'parked' || f.cls === 'ga' || f.catered) continue;
      f.catered = true;
      const k = kitchens[0];
      u.caters.push({ id: 'ct' + f.id, sx: k.x, sz: k.z, tx: f.x, tz: f.z, t0: S.simTime, tEnd: S.simTime + 20000 });
      const fee = U33.catering.fee[f.cls] || 150;
      const paid = H.earn(S, fee, 'catering');
      if (H.onceEvery(S, 'u33cat', 300)) H.feed(S, 'money', `🍱 Catering truck provisioned ${f.call} (+${fmtMoney(paid)}).`);
    }
  }

  // 8. Long-Term Parking & Shuttle: visible shuttle buses driving along the fixed roads to terminals
  u.shuttles = u.shuttles.filter(sh => S.simTime < sh.tEnd);
  const lps = (S.objects || []).filter(o => o.type === 'building' && o.kind === 'longpark');
  if (lps.length && live) {
    T.shuttle -= dt;
    if (T.shuttle <= 0) {
      T.shuttle = 18;
      try {
        const net = roadNet(S);
        const terms = (net.terms || []).filter(t => t.tier >= 2 && t.cell);
        const lpSvc = (net.svc || []).filter(s => s.o.kind === 'longpark' && s.cell);
        if (terms.length && lpSvc.length && u.shuttles.length < 4) {
          const src = pick(S, lpSvc), dst = pick(S, terms);
          const p1 = roadPath(net, src.cell), p2 = roadPath(net, dst.cell);
          if (p1.length && p2.length) {
            // Find lowest common ancestor on the road tree so the shuttle drives directly along the roads
            let lca = 0;
            while (lca + 1 < p1.length && lca + 1 < p2.length && Math.hypot(p1[lca + 1].x - p2[lca + 1].x, p1[lca + 1].z - p2[lca + 1].z) < 1) lca++;
            const pts = [...p1.slice(lca).reverse(), ...p2.slice(lca + 1)];
            if (pts.length >= 2) {
              u.shuttles.push({ id: 'sh' + Math.floor(S.simTime % 1e8), pts, t0: S.simTime, tEnd: S.simTime + 26000 });
            }
          }
        }
      } catch (e) { }
    }
  }
}

// Nightly payouts for Museum, Solar Farm, and Crew Base (called at game midnight alongside rent)
export function u33Nightly(S, live, H) {
  const mus = countB(S, 'museum');
  if (mus) {
    const p = H.earn(S, U33.museum.nightly * mus * WX.paceK, 'museum');
    if (live) H.feed(S, 'money', `🏛️ Aviation Museum daily ticket sales: +${fmtMoney(p)}.`);
  }
  const sol = countB(S, 'solarfarm');
  if (sol) {
    const p = H.earn(S, U33.solarfarm.nightlyCredit * sol * WX.paceK, 'solar');
    if (live) H.feed(S, 'money', `☀️ Solar Farm clean-energy grid credit: +${fmtMoney(p)}.`);
  }
  const cb = countB(S, 'crewbase');
  if (cb) {
    const p = H.earn(S, U33.crewbase.nightlySim * cb * WX.paceK, 'crewbase');
    if (live) H.feed(S, 'money', `🧑‍✈️ Crew Base simulator training revenue: +${fmtMoney(p)}.`);
  }
  // Inter-Terminal People Mover transfer bonus if 2+ terminals exist
  const nTerms = (S.objects || []).filter(o => o.type === 'building' && TERMINAL_KINDS.includes(o.kind) && o.kind !== 'shack').length;
  if (hasB(S, 'mover') && nTerms >= 2) {
    const p = H.earn(S, U33.mover.transferFee * nTerms * 2 * WX.paceK, 'transit');
    if (live) H.feed(S, 'money', `🚝 Inter-Terminal People Mover transfer fees: +${fmtMoney(p)}.`);
  }
}
