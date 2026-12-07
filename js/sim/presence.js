// Update 14: "what is my partner doing right now", worked out from replicated state only (so host and guest agree).
import { VEHICLES } from './data.js';
import { runways } from './world.js';

export function activityOf(S, slot) {
  const p = S.players[slot];
  if (!p || !p.name || !p.online) return '';
  if (S.intro && S.intro.fix && S.intro.fix[slot]) return `${p.name} is repairing the strip…`;
  if (p.inside) { const b = S.objects.find(o => o.id === p.inside); return b ? `${p.name} is inside the ${b.kind === 'shack' ? 'Pilot Shack' : 'terminal'}…` : ''; }   // update 19
  if (p.vehicle) {
    const v = S.vehicles.find(v => v.id === p.vehicle); if (!v) return '';
    const nearest = (pred) => S.flights.filter(f => pred(f) && Math.hypot(f.x - v.x, f.z - v.z) < 32).sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z))[0];
    if (v.type === 'fuel') { const f = nearest(f => f.phase === 'parked' && f.needsFuel && !f.fueled); if (f) return `${p.name} is fueling ${f.call}…`; }
    if (v.type === 'bag') { const f = nearest(f => f.phase === 'parked' && !f.bags); if (f) return `${p.name} is loading bags for ${f.call}…`; }
    if (v.type === 'tug') { const f = nearest(f => f.tugBy === v.id || (f.wantsTug && !f.pushReady)); if (f) return `${p.name} is pushing back ${f.call}…`; }
    if (v.type === 'plow' && S.weather && S.weather.snowCover > 0.05) return `${p.name} is plowing snow…`;
    if (v.type === 'ops' && runways(S).some(r => r.broken || r.hazard)) return `${p.name} is fixing the runway…`;
    if (v.type === 'fire') { const f = nearest(f => f.emergency && !f.emergency.responded); if (f) return `${p.name} is meeting ${f.call}'s emergency…`; }
    return Math.abs(v.spd || 0) > 0.3 ? `${p.name} is driving the ${(VEHICLES[v.type] || { name: 'vehicle' }).name.toLowerCase()}…` : '';
  }
  return p.moving ? `${p.name} is walking the field…` : '';
}
