import { cleanAv, SKIN, HAIRCOL, SHIRT, HAIRS, HATS, hatColor } from '../sim/avatar.js';
// Round cartoon portraits for the two players (inline SVG, matches the concept's look).
const OUTFIT_TOP = { casual: null, hivis: '#D7E83A', field: '#6E7A45', manager: '#3B3F4A', intl: '#1F3E73', prestige: '#7C55C9' };

export function portrait(look, outfit = 'casual', av = null) {
  if (av) return avatarPortrait(look, outfit, av);
  const top = OUTFIT_TOP[outfit];
  if (look === 'traveler') {
    const jacket = top || '#E08A3C';
    return `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#D8F0CF"/>
<path d="M8 64c2-14 12-20 24-20s22 6 24 20z" fill="${jacket}"/>
<path d="M18 50l5 14M46 50l-5 14" stroke="#2F8F8B" stroke-width="4" stroke-linecap="round"/>
<rect x="27" y="38" width="10" height="9" rx="4" fill="#F2C7A0"/>
<ellipse cx="32" cy="29" rx="13" ry="14" fill="#F2C7A0"/>
<path d="M18 30c-2-12 6-19 15-19 10 0 15 7 13 17-4-6-10-9-17-9-4 0-7 4-11 11z" fill="#7A4A2A"/>
<path d="M44 24c3 3 3 9 1 13" stroke="#7A4A2A" stroke-width="4" stroke-linecap="round" fill="none"/>
<circle cx="27" cy="31" r="1.9" fill="#2A2A2A"/><circle cx="37" cy="31" r="1.9" fill="#2A2A2A"/>
<path d="M28 37c2.5 2 5.5 2 8 0" stroke="#B5523F" stroke-width="2" stroke-linecap="round" fill="none"/>
<circle cx="24" cy="35" r="2.2" fill="#F5A9A0" opacity=".6"/><circle cx="40" cy="35" r="2.2" fill="#F5A9A0" opacity=".6"/></svg>`;
  }
  const jacket = top || '#3E6FB8';
  return `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#CFE6FA"/>
<path d="M8 64c2-14 12-20 24-20s22 6 24 20z" fill="${jacket}"/>
<path d="M26 46l6 8 6-8" fill="#E8EEF5"/>
<rect x="27" y="38" width="10" height="9" rx="4" fill="#F2C7A0"/>
<ellipse cx="32" cy="31" rx="13" ry="13.5" fill="#F2C7A0"/>
<path d="M18 27c0-9 6-14 14-14s14 5 14 14z" fill="#2E4F86"/>
<path d="M30 25h22c1 0 1 3-1 3H30z" fill="#24406E"/>
<path d="M17 28c0-14 30-14 30 0" stroke="#F2C230" stroke-width="3" fill="none"/>
<rect x="13" y="26" width="7" height="11" rx="3.5" fill="#F2C230"/><rect x="44" y="26" width="7" height="11" rx="3.5" fill="#F2C230"/>
<circle cx="27" cy="32" r="1.9" fill="#2A2A2A"/><circle cx="37" cy="32" r="1.9" fill="#2A2A2A"/>
<path d="M28 38c2.5 2 5.5 2 8 0" stroke="#B5523F" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`;
}
export function emptyPortrait() {
  return `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#EEE7DA"/><circle cx="32" cy="26" r="11" fill="#D8CDBA"/><path d="M12 58c3-12 11-17 20-17s17 5 20 17z" fill="#D8CDBA"/><text x="32" y="33" font-size="18" text-anchor="middle" font-weight="900" fill="#fff" font-family="sans-serif">+</text></svg>`;
}

// update 13: a portrait drawn from the player's own look (hair, skin, shirt, hat, vest)
export function avatarPortrait(look, outfit, av) {
  const A = cleanAv(av), skin = SKIN[A.skin], hair = HAIRCOL[A.hairCol], hs = HAIRS[A.hair].id, hat = HATS[A.hat].id, hc = hatColor(A);
  const shirt = (outfit && outfit !== 'casual' && OUTFIT_TOP[outfit]) || SHIRT[A.shirt];
  const bg = look === 'traveler' ? '#D8F0CF' : '#CFE6FA';
  let back = '', front = '', hatSvg = '';
  if (hs === 'long') { back = `<path d="M17 31c-2-15 5-21 15-21s17 6 15 21l1 19H16z" fill="${hair}"/>`; front = `<path d="M18 29c-1-10 6-16 14-16s15 6 14 16c-3-5-8-8-14-8s-11 3-14 8z" fill="${hair}"/>`; }
  if (hs === 'short' || hs === 'bun') front = `<path d="M18 29c-1-10 6-16 14-16s15 6 14 16c-3-5-8-8-14-8s-11 3-14 8z" fill="${hair}"/>` + (hs === 'bun' ? `<circle cx="32" cy="10" r="6" fill="${hair}"/>` : '');
  if (hs === 'curly') front = [[20, 22, 7], [28, 14, 8], [38, 14, 8], [45, 22, 7], [18, 32, 5], [46, 32, 5], [32, 17, 9]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${hair}"/>`).join('');
  if (hs === 'mohawk') front = `<path d="M28 21l1-14h6l1 14z" fill="${hair}"/>`;
  if (hat === 'cap') hatSvg = `<path d="M18 27c0-9 6-14 14-14s14 5 14 14z" fill="${hc}"/><path d="M30 26h22c1 0 1 3-1 3H30z" fill="${hc}" style="filter:brightness(.8)"/>`;
  if (hat === 'beanie') hatSvg = `<path d="M18 28c0-12 6-17 14-17s14 5 14 17z" fill="${hc}"/><rect x="18" y="24" width="28" height="5" rx="2" fill="${hc}" style="filter:brightness(.82)"/><circle cx="32" cy="9" r="3.6" fill="#F5F5F5"/>`;
  if (hat === 'hard') hatSvg = `<path d="M17 28c0-10 6-15 15-15s15 5 15 15z" fill="${hc}"/><rect x="29" y="11" width="6" height="17" fill="${hc}" style="filter:brightness(.85)"/><rect x="14" y="27" width="36" height="3.5" rx="1.7" fill="${hc}" style="filter:brightness(.85)"/>`;
  const vest = A.vest ? `<path d="M20 46l6-2 6 8 6-8 6 2 4 18H16z" fill="#D7E83A"/><path d="M18 56h28M17 61h30" stroke="#fff" stroke-width="2" opacity=".9"/>` : '';
  return `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${bg}"/>${back}
<path d="M8 64c2-14 12-20 24-20s22 6 24 20z" fill="${shirt}"/>${vest}
<rect x="27" y="38" width="10" height="9" rx="4" fill="${skin}"/>
<ellipse cx="32" cy="30" rx="13" ry="14" fill="${skin}"/>${front}${hatSvg}
<circle cx="27" cy="31" r="1.9" fill="#2A2A2A"/><circle cx="37" cy="31" r="1.9" fill="#2A2A2A"/>
<path d="M28 37c2.5 2 5.5 2 8 0" stroke="#B5523F" stroke-width="2" stroke-linecap="round" fill="none"/></svg>`;
}
