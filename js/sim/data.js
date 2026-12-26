// All first-pass numbers live here (from the brief). Test mode ignores gates/costs
// without forking any logic: rules.js checks `testMode` against these tables.

export const FUEL_SECS = 3;            // update 20: the hands-on fueling job takes about 3 s (not skippable)
export const FT_PER_UNIT = 25;          // 1 world unit = 25 ft (stylized, compressed scale)
export const ft = (u) => Math.round(u * FT_PER_UNIT / 50) * 50;

// cumulative XP to reach level (index = level)
export const LEVEL_XP = [0, 0, 100, 250, 450, 750, 1150, 1650, 2250, 3000, 3900, 5000, 6300, 7800, 9550, 11550, 13850, 16450, 19450, 22850, 26650, 30950, 35750, 41150, 47150];
export const MAX_LEVEL = 24;
export const LEVEL_UNLOCKS = {
  1: 'Roads from Hwy 9, concrete pads, Pilot Shack, fuel pump and fuel truck, tie-downs and a T-hangar, runway up to 4,500 ft; hangar, ops truck, baggage cart and tug can be bought',
  2: 'Control tower (build it), Flight School, second hangar, more tie-downs, Pilot Shack lounge',
  3: 'Weather Station & Radar (Tier 1), Airport Diner, hangar office, more farmland, PAPI and approach lights (land in low clouds)',
  4: 'Observation Deck, Skydiving Center, Maintenance Hangar + Mechanic, paved runway upgrade, 5,000 ft cap, taxiway edge lights, snowplow; charters',
  5: 'Helipad, Fuel Farm, Regional Terminal (2 gates), Prairie Hop, parking lots, café, fire & rescue, baggage cart; highway parcels',
  6: 'Cell Phone & Rideshare Lot, Weather Radar Dome (Tier 2), Private Jet FBO (business jets), extra gates, Lakeshore Air, pushback tug',
  7: 'Airport Police & Security HQ, De-icing Pad & Snowplow Barn, Rental Car Center, high-vis outfits',
  8: 'Aviation Museum, Cargo Hangar (overnight freight), Parking Garage, ILS (CAT I): lets planes land in fog',
  9: 'Airline Catering Kitchen, de-icing truck, 6,500 ft cap',
  10: 'Long-Term Parking & Shuttle, Doppler Radar Tower (Tier 3), Airport Subway, Commuter Terminal, SkyBud, shops',
  11: 'Solar Farm, Northstar Connection, field-jacket outfits, more highway parcels',
  12: 'Inter-Terminal People Mover, second runway, follow-me car, upgraded fire station',
  13: 'Crew Base & Simulator Center, neighbor soundproofing; some city-edge parcels',
  14: 'Jet-bridge upgrades; Bellwater waterfront grows',
  15: 'Mainline Terminal, Liberty Airways, Pacific Crest, FreightLine Cargo, 8,500 ft cap',
  16: 'Manager outfits, driveable fire truck',
  17: 'More city-edge parcels, offices in Bellwater',
  18: 'Customs hall, longer-haul domestic routes',
  19: 'ILS CAT II, more city parcels',
  20: 'International Hub, Atlas Global, Aurora International, 12,000 ft cap',
  21: 'Extra concourse, premium lounge, international outfits',
  22: 'Train link to Bellwater; last holdout parcels',
  23: 'Observation deck, aviation museum',
  24: 'Prestige “Meadowfield International” ceremony and jackets',
};

export const RUNWAY_CAP_FT = [[1, 4500], [4, 5000],   // update 9: the starter 3,500 ft strip can grow by a few blocks right away
  [9, 6500], [15, 8500], [20, 12000]];
export function runwayCapFt(level) { let c = 4500; for (const [l, f] of RUNWAY_CAP_FT) if (level >= l) c = f; return c; }

export const XP = {
  landing: { ga: 10, regional: 15, jet: 25, heavy: 40 },   // update 10: GA 8 -> 10
  refuel: { ga: 5, regional: 10, jet: 18, heavy: 30 },       // update 10: fuelling a plane yourself earns XP too
  marshal: { ga: 3, regional: 6, jet: 6, heavy: 6 },
  away: { frac: 0.4, perDay: 80 },                           // update 10: landings while you are away give 40% XP, 80 XP/day at most
  contractWeek: 75, repair: 20, repairCritical: 40,
  build: { small: 15, medium: 40, large: 100 },
  wxPrepared: 30, wxStruggled: 10,
};

// Aircraft classes. len/rad in world units. need = min runway length (units).
export const AC = {
  ga: { name: 'Cessna 172', rad: 3.67, need: 60, app: 24, taxi: 6, size: 1, stay: [90, 170], fuel: 120, fees: { landing: 40, park: 25, pax: 0 }, fuelCost: 70 },   // update 6: a little more for early career. update 10: avgas wholesale $70 vs $120 sale
  regional: { name: 'Turboprop 70', rad: 6.0, need: 100, app: 28, taxi: 6.5, size: 2, stay: [100, 150], fuel: 300, fees: { landing: 250, park: 150, pax: 145 }, fuelCost: 175 },
  jet: { name: 'Twinjet 320', rad: 8.0, need: 180, app: 31, taxi: 7, size: 3, stay: [120, 170], fuel: 700, fees: { landing: 600, park: 300, pax: 410 }, fuelCost: 410 },
  heavy: { name: 'Widebody 787', rad: 11.33, need: 280, app: 33, taxi: 7, size: 4, stay: [150, 200], fuel: 1800, fees: { landing: 1500, park: 600, pax: 1050 }, fuelCost: 1050 },
};
// width rank each class needs (1 narrow, 2 standard, 3 wide)
export const REQ_WIDTH = { ga: { rwy: 1, twy: 1 }, regional: { rwy: 2, twy: 2 }, jet: { rwy: 3, twy: 2 }, heavy: { rwy: 3, twy: 3 } };
export const SIZE_NAME = { 1: 'S', 2: 'M', 3: 'L', 4: 'H' };

export const AIRLINES = {
  prairie: { name: 'Prairie Hop', code: 'PH', level: 5, cls: 'regional', color: '#E0812F', ontime: 0.85, happy: 0.7, dests: ['Port Halden', 'Granite Falls', 'Meridian City'], pitch: 'Turboprop flights to Meridian City' },
  lakeshore: { name: 'Lakeshore Air', code: 'LS', level: 6, cls: 'regional', color: '#2F8FC9', ontime: 0.75, happy: 0.7, dests: ['Port Halden', 'Granite Falls'], pitch: 'Easygoing regional service to Port Halden' },
  skybud: { name: 'SkyBud', code: 'SB', level: 10, cls: 'jet', color: '#3DB36B', ontime: 0.8, happy: 0.7, dests: ['Meridian City', 'Port Halden', 'Cedar Bay'], pitch: 'Budget jets with fast turns' },
  northstar: { name: 'Northstar Connection', code: 'NC', level: 11, cls: 'jet', color: '#3B4FA8', ontime: 0.85, happy: 0.7, dests: ['Meridian City', 'Harbor Point'], pitch: 'Regional jets for a big partner airline' },
  liberty: { name: 'Liberty Airways', code: 'LA', level: 15, cls: 'jet', color: '#C8323C', ontime: 0.9, happy: 0.8, dests: ['Meridian City', 'Granite Falls', 'Summit City'], pitch: 'Mainline service, strict on-time, great pay' },
  pacific: { name: 'Pacific Crest', code: 'PC', level: 15, cls: 'jet', color: '#1F9C9C', ontime: 0.9, happy: 0.8, dests: ['Port Halden', 'Harbor Point'], pitch: 'Mainline coast routes, strict on-time' },
  atlas: { name: 'Atlas Global', code: 'AG', level: 20, cls: 'heavy', color: '#7A4FC2', ontime: 0.85, happy: 0.8, dests: ['Vellara', 'Kai Minh'], pitch: 'Widebody long-haul to Vellara' },
  aurora: { name: 'Aurora International', code: 'AI', level: 20, cls: 'heavy', color: '#D9A21E', ontime: 0.85, happy: 0.8, dests: ['Santierra', 'Kai Minh'], pitch: 'Widebody leisure to Santierra' },
};
export const GA_ORIGINS = ['Port Halden', 'Granite Falls', 'Meridian City', 'Cedar Bay', 'Willow Creek', 'Harbor Point', 'Bellwater Flight School'];

// Placeable things. kind: draw (two points) | place (point + rotation) | tap (pick object)
export const BUILD = {
  runway: { name: 'Runway', short: '5+ blocks in a row', icon: '🛬', kind: 'block', blockKind: 'runway', level: 1, size: 'small', w: 9, cost: 1000, desc: 'A straight row of 5+ runway blocks is a runway (250 ft per block).' },
  taxiway: { name: 'Taxiway', short: 'Links runways and stands', icon: '〰️', kind: 'block', blockKind: 'taxiway', level: 1, size: 'small', w: 5, cost: 600, desc: 'Taxiway blocks link to neighbouring blocks, runways and terminal lanes.' },
  standS: { name: 'GA tie-down', short: '1×1, next to a taxiway', icon: '🅿️', kind: 'block', blockKind: 'stand', level: 1, size: 'small', standSize: 1, cost: 1000, desc: '1×1 block. Put it next to a taxiway block.' },
  standM: { name: 'Ramp stand', short: '2×2, fits turboprops', icon: '🅿️', kind: 'block', blockKind: 'stand', level: 1, size: 'small', standSize: 2, cost: 4000, desc: '2×2 blocks, fits turboprops. Next to a taxiway.' },
  standL: { name: 'Jet stand', short: '3×3, fits jets', icon: '🅿️', kind: 'block', blockKind: 'stand', level: 10, size: 'medium', standSize: 3, cost: 8000, desc: '3×3 blocks, fits jets. Next to a taxiway.' },
  road: { name: 'Road', short: 'Hwy 9 to the terminal', icon: '🛣️', kind: 'block', blockKind: 'road', level: 1, size: 'small', cost: 300, desc: 'Landside road. Start from the Hwy 9 access road (it comes down from the highway at the far north edge of the map to the edge of your land) and run it to a terminal, the Pilot Shack, the Fire Station or the Fuel Pump. Driveways to the door are paved for you. Keep it a square away from taxiways, stands and runways.' },   // update 17 (update 24: Hwy 9 moved to the map edge)
  pad: { name: 'Concrete', short: 'Apron pad, joins anything', icon: '⬜', kind: 'block', blockKind: 'pad', level: 1, size: 'small', cost: 175, desc: 'General-purpose concrete pad. Joins flush with other concrete, roads, taxiways and stands, can go right up under and around buildings, and hangars, the fuel pump, the tower and other buildings can sit on it. Trucks drive across it at full speed. Tap a start square, then an end square to fill the rectangle.' },   // update 24
  lot: { name: 'Parking lot', short: '12 spaces, $30 a car', icon: '🚗', kind: 'block', blockKind: 'lot', level: 5, size: 'small', standSize: 2, cost: 4000, desc: '2×2 squares, 12 spaces. Put it next to a road that reaches Hwy 9. Travelers park here and walk to the terminal; a full car park turns travelers away. Pays $30 per car.' },   // update 17
  shack: { name: 'Pilot Shack', short: 'Lounge and a counter', icon: '🏠', kind: 'place', level: 1, size: 'small', cost: 6000, tier: 1, w: 16, d: 11, desc: 'Small FBO: lounge and a counter.' },
  regional: { name: 'Regional Terminal', short: '2 gates + an apron lane', icon: '🏢', kind: 'place', level: 5, size: 'large', cost: 40000, tier: 2, gates: 2, gateSize: 2, w: 34, d: 16, desc: '2 gates + apron lane. Connect it with a taxiway.' },
  commuter: { name: 'Commuter Terminal', short: 'Jet bridges, 3 gates', icon: '🏢', kind: 'place', level: 10, size: 'large', cost: 120000, tier: 3, gates: 3, gateSize: 3, w: 62, d: 20, desc: 'Jet bridges, 3 jet gates.' },
  mainline: { name: 'Mainline Terminal', short: '737/A320 gates, food court', icon: '🏬', kind: 'place', level: 15, size: 'large', cost: 350000, tier: 4, gates: 4, gateSize: 3, w: 86, d: 24, desc: '737/A320-class gates, food court.' },
  hub: { name: 'International Hub', short: 'Widebody gates, customs', icon: '🌐', kind: 'place', level: 20, size: 'large', cost: 800000, tier: 5, gates: 4, gateSize: 4, w: 120, d: 28, desc: 'Widebody gates, customs.' },
  thangar: { name: 'T-hangar', short: 'Two planes, $280 a night', icon: '🏚️', kind: 'place', level: 1, size: 'small', cost: 2500, w: 14, d: 10, rent: 140, desc: 'Cheap starter hangar for two based planes. Pays $280 rent every night.' },
  pave: { name: 'Pave runway', short: 'Asphalt + lights, +25% fees', icon: '🚧', kind: 'tap', level: 4, size: 'medium', cost: 150, desc: 'Tap the gravel strip. Turns it into asphalt with markings and lights: +25% landing fees. $150 per block.' },
  papi: { name: 'PAPI + approach lights', short: 'Lights the final approach', icon: '💡', kind: 'tap', level: 3, size: 'small', cost: 3000, desc: 'Tap a runway end. Lights the final approach so planes can land in low clouds. Fog still needs an ILS.' },
  hangar: { name: 'Hangar', short: 'Based planes, $700 a night', icon: '🛩️', kind: 'place', level: 1, size: 'medium', cost: 8000, w: 20, d: 16, rent: 350, desc: 'Big hangar for based planes. Pays $700 rent every night.' },
  tower: { name: 'Control Tower', short: 'Hire a tower controller', icon: '🗼', kind: 'place', level: 2, size: 'medium', cost: 9000, w: 8, d: 8, desc: 'A control tower with a beacon over the field. Lets you hire a tower controller (Crew tab) to clear takeoffs for you. Planes are cleared after 25 s without one.' },
  fuelpump: { name: 'Fuel Pump', short: 'Fuel trucks refill here', icon: '⛽', kind: 'place', level: 1, size: 'small', cost: 3000, w: 7, d: 5, desc: 'Fuel trucks refill here.' },
  fuelfarm: { name: 'Fuel Farm', short: 'Cheaper fuel, fast truck refills', icon: '🛢️', kind: 'place', level: 5, size: 'medium', cost: 18000, w: 16, d: 10, desc: 'White Avgas and Jet-A tanks inside a safety berm. Buys fuel in bulk (20% cheaper per gallon on every fueling job), refills up to 3 fuel trucks at once and about 3x faster than the starter pump. Gets a driveway from a nearby road and an apron out to a nearby taxiway.' },   // update 25: Lv5, $18,000 (was Lv7, $20,000)
  flightschool: { name: 'Flight School', short: 'Student training flights', icon: '🎓', kind: 'place', level: 2, size: 'medium', cost: 7500, w: 18, d: 14, desc: 'A cozy flight school with two trainer tie-downs out front. Students fly touch-and-goes in the pattern all day: steady lesson income and XP. Put it near a taxiway (an apron grows to it) and a road (a driveway grows to it).' },   // update 25
  diner: { name: 'Airport Diner', short: '$100 hamburger, patio', icon: '🍔', kind: 'place', level: 3, size: 'medium', cost: 8500, w: 18, d: 16, desc: 'The classic “$100 hamburger” diner with a patio facing the field. Brings extra daytime GA fly-ins (more on weekends) and, once a road links it to Hwy 9, locals driving in from Bellwater. Earns food income from both.' },   // update 25
  mxhangar: { name: 'Maintenance Hangar', short: 'Inspections, repairs, Mechanic', icon: '🔧', kind: 'place', level: 4, size: 'medium', cost: 14000, w: 22, d: 16, desc: 'An open-bay maintenance shop. Visiting planes now and then need an inspection or have a squawk to fix: walk up and tap 🔧 for a payout and XP, or hire a Mechanic (Crew tab) to do it for you.' },   // update 25
  fbo: { name: 'Private Jet FBO', short: 'Business jets, VIPs, Jet-A', icon: '💼', kind: 'place', level: 6, size: 'large', cost: 28000, w: 24, d: 14, desc: 'An upscale executive terminal for Part 91/135 charter and business jets. Brings visiting bizjets that pay big ramp fees, buy large Jet-A loads and carry VIP passengers.' },   // update 25
  // update 26: building expansion, batch 2 (hub, cargo, winter and transit)
  deicepad: { name: 'De-icing Pad & Snowplow Barn', short: 'Winter flights leave on time', icon: '❄️', kind: 'place', level: 7, size: 'medium', cost: 22000, w: 24, d: 18, desc: 'A glycol de-icing pad with a spray-boom gantry and a snowplow barn. In frost and snow, departures are de-iced on the pad as they leave instead of sitting out a frost delay, and snow no longer cancels airline flights. Every flight it saves pays a small winter on-time bonus and XP. Put it near a taxiway (an apron grows to it) and a road.' },
  rental: { name: 'Rental Car Center', short: 'Renters pay, eases parking', icon: '🚙', kind: 'place', level: 7, size: 'medium', cost: 24000, w: 22, d: 18, desc: 'A rental counter with a fleet lot of cars. Once a road links it to Hwy 9, arriving airline passengers and VIPs rent cars ($40 to $60 each), and travelers returning a rental for their flight need no parking space.' },
  cargo: { name: 'Cargo Hangar & Ramp', short: 'Overnight freight flights', icon: '📦', kind: 'place', level: 8, size: 'large', cost: 34000, w: 30, d: 20, desc: 'A freight warehouse with roll-up doors and a cargo ramp. From 9 pm to 6 am, FreightLine feeder freighters (boxy turboprops, and jets when you have a jet stand) fly in overnight: strong freight handling fees plus fuel, while passenger traffic is quiet. They park on ramp stands and need freight loaded (the baggage cart), fuel and a pushback.' },
  garage: { name: 'Parking Garage', short: '44 spaces, $36 a car', icon: '🅿️', kind: 'place', level: 8, size: 'medium', cost: 30000, w: 20, d: 22, desc: 'A four-level parking structure on a lot-sized footprint: 44 spaces (nearly four surface lots) at $36 a car. Run a road to its entrance (landside) that reaches Hwy 9, like a parking lot.' },
  // update 33: 12 new airport buildings (no hotel/lodging)
  weatherstation: { name: 'Weather Station & Radar', short: 'Unlocks weather forecast (3 tiers)', icon: '📡', kind: 'place', level: 3, size: 'small', cost: 14000, w: 10, d: 10, desc: 'Unlocks weather forecasts and advance storm/fog warnings. Starts as Tier 1 Instrument Mast (Today + Tomorrow). Tap to upgrade to Tier 2 Radar Dome (3-day forecast, Lv6, $35,000) and Tier 3 Doppler Radar Tower (7-day forecast, Lv10, $95,000).' },
  obsdeck: { name: 'Observation Deck', short: 'Plane-spotting park, +happiness', icon: '🔭', kind: 'place', level: 4, size: 'medium', cost: 28000, w: 14, d: 12, desc: 'An elevated plane-spotting park with binoculars and benches. Boosts passenger happiness (+8%) and brings steady visitor donations.' },
  skydive: { name: 'Skydiving Center', short: 'Jump planes & tandem GA traffic', icon: '🪂', kind: 'place', level: 4, size: 'medium', cost: 42000, w: 14, d: 12, desc: 'A lively drop-zone hangar with jump planes and tandem skydivers on clear days. Brings extra GA sorties and pays jump fees.' },
  helipad: { name: 'Helipad', short: 'Medevac, news & tour choppers', icon: '🚁', kind: 'place', level: 5, size: 'medium', cost: 38000, w: 14, d: 14, desc: 'A lit H-marked helipad with windsock and beacons. Attracts medevac, news and scenic tour helicopters that pay landing fees and boost medical emergency rewards.' },
  celllot: { name: 'Cell Phone & Rideshare Lot', short: 'Eases curb traffic, +24 spaces', icon: '📱', kind: 'place', level: 6, size: 'medium', cost: 55000, w: 20, d: 16, desc: 'A landside waiting lot and rideshare pickup zone. Relieves terminal curb congestion (+24 traveler pickup capacity) and earns rideshare fees when connected to a road.' },
  security: { name: 'Police & Security HQ', short: 'Faster screening, handles incidents', icon: '🚔', kind: 'place', level: 7, size: 'medium', cost: 125000, w: 18, d: 14, desc: 'Airport police and security command center. Speeds up airline turnarounds (-15% gate wait), boosts safety rating (+8%) and handles lost or unruly passenger incidents automatically for bonus pay.' },
  museum: { name: 'Aviation Museum', short: 'Vintage planes, ticket income', icon: '🏛️', kind: 'place', level: 8, size: 'large', cost: 140000, w: 24, d: 18, desc: 'A heritage hangar with classic vintage aircraft on display outside. Attracts visitors from Bellwater and pays steady museum ticket income.' },
  catering: { name: 'Airline Catering Kitchen', short: 'Catering trucks service jets', icon: '🍱', kind: 'place', level: 9, size: 'large', cost: 165000, w: 20, d: 14, desc: 'A high-lift airline commissary. Catering trucks drive out to service parked regional and mainline jets, paying catering fees per flight and boosting passenger happiness.' },
  longpark: { name: 'Long-Term Parking & Shuttle', short: '60 spaces + terminal shuttles', icon: '🚌', kind: 'place', level: 10, size: 'large', cost: 240000, w: 26, d: 20, desc: 'A big remote parking lot (60 spaces) with shuttle buses that run along your roads to the terminals. Keeps travelers arriving even at busy hubs and earns steady parking revenue.' },
  solarfarm: { name: 'Solar Farm', short: 'Cuts running costs by 20%', icon: '☀️', kind: 'place', level: 11, size: 'large', cost: 380000, w: 28, d: 22, desc: 'Rows of utility-scale solar panels. Cuts crew wages and wholesale fuel costs by 20% and earns nightly clean-energy grid credits.' },
  mover: { name: 'Inter-Terminal People Mover', short: 'Links terminals, +15% pax flow', icon: '🚝', kind: 'place', level: 12, size: 'large', cost: 320000, w: 22, d: 12, desc: 'An elevated automated train linking your terminals together. Boosts passenger flow (+15% pax fees) and earns transfer fees when you operate 2 or more terminals.' },
  crewbase: { name: 'Crew Base & Sim Center', short: '+20% airline payouts, sim fees', icon: '🧑‍✈️', kind: 'place', level: 13, size: 'large', cost: 450000, w: 24, d: 18, desc: 'Airlines base flight crews and run full-motion simulators here. Boosts airline contract & flight payouts by 20% and earns daily simulator training revenue.' },
  subway: { name: 'Airport Subway Station', short: 'People mover from Bellwater', icon: '🚇', kind: 'place', level: 10, size: 'large', cost: 60000, w: 28, d: 12, desc: 'An elevated people-mover station with a rail spur to Bellwater at the map edge. Trains bring waves of travelers straight to the airport, no parking needed: far more of each flight’s travelers make it, and each party pays a small transit fee.' },
  firestation: { name: 'Fire Station', short: 'Rescue coverage', icon: '🚒', kind: 'place', level: 5, size: 'medium', cost: 20000, w: 16, d: 12, desc: 'Rescue coverage (safety rating).' },
  ils: { name: 'ILS (per runway end)', short: 'Land in fog, per runway end', icon: '📡', kind: 'tap', level: 8, size: 'small', cost: 25000, desc: 'Tap near a runway end. Lets planes land in fog. Priced per runway end: each end needs its own.' },
  bulldoze: { name: 'Remove', short: 'Tap something to remove it', icon: '🧹', kind: 'tap', level: 1, size: 'small', cost: 0, desc: 'Tap something to remove it.' },
};
export const BUILD_ORDER = ['runway', 'taxiway', 'standS', 'standM', 'standL', 'road', 'pad', 'lot', 'shack', 'regional', 'commuter', 'mainline', 'hub', 'thangar', 'hangar', 'tower', 'fuelpump', 'fuelfarm', 'flightschool', 'diner', 'mxhangar', 'fbo', 'deicepad', 'rental', 'cargo', 'garage', 'subway', 'weatherstation', 'obsdeck', 'skydive', 'helipad', 'celllot', 'security', 'museum', 'catering', 'longpark', 'solarfarm', 'mover', 'crewbase', 'firestation', 'ils', 'pave', 'papi', 'bulldoze'];
export const TERMINAL_KINDS = ['shack', 'regional', 'commuter', 'mainline', 'hub'];
export const TERMINAL_LEVEL = { shack: 1, regional: 5, commuter: 10, mainline: 15, hub: 20 };

export function runwayCost(lenUnits) { const f = lenUnits * FT_PER_UNIT; return Math.round(12000 * Math.pow(f / 3500, 1.35) / 100) * 100; }
export function taxiwayCost(lenUnits) { return Math.max(1, Math.ceil(lenUnits / 16)) * 1500; }

export const VEHICLES = {
  ops: { name: 'Ops truck', level: 1, cost: 6000, speed: 18 },
  fuel: { name: 'Fuel truck', level: 1, cost: 18000, speed: 14.5 },
  plow: { name: 'Snowplow', level: 4, cost: 22000, speed: 13 },
  bag: { name: 'Baggage cart', level: 1, cost: 7000, speed: 13 },
  tug: { name: 'Pushback tug', level: 1, cost: 12000, speed: 11 },
  deice: { name: 'De-icing truck', level: 9, cost: 30000, speed: 12 },
  follow: { name: 'Follow-me car', level: 12, cost: 9000, speed: 20 },
  fire: { name: 'Fire truck', level: 5, cost: 60000, speed: 17 },
};

// Crews start at zero: players do every job until they hire help (one job at a time).
export const CREWS = {
  fuel: { name: 'Fueler', wage: 90, vehicle: 'fuel', job: 'Drives the fuel truck to planes that need fuel.' },
  ground: { name: 'Baggage handler', wage: 80, vehicle: 'bag', job: 'Brings the baggage cart to airline planes.' },
  tug: { name: 'Tug driver', wage: 80, vehicle: 'tug', job: 'Pushes airline planes back from their stands.' },
  ops: { name: 'Ops / maintenance', wage: 70, vehicle: 'ops', job: 'Fixes lights, clears debris and chases birds off runways.' },
  atc: { name: 'Tower controller', wage: 120, vehicle: null, job: 'Answers radio calls: clears takeoffs automatically.' },
  snow: { name: 'Snow crew', wage: 100, vehicle: 'plow', job: 'Plows runways when it snows.' },
  fire: { name: 'Fire & rescue', wage: 200, vehicle: 'fire', job: 'Meets emergency landings with the fire truck.' },
  agent: { name: 'Check-in agent', wage: 60, vehicle: null, job: 'Staffs a check-in desk inside (+4% shop spend), fixes kiosks and restocks the cafe.' },   // update 19
  screener: { name: 'Security screener', wage: 70, vehicle: null, job: 'Staffs a security lane (+4% shop spend). Needs a Regional Terminal.' },   // update 19
  mech: { name: 'Mechanic', wage: 110, vehicle: null, job: 'Walks out from the Maintenance Hangar to inspect visiting planes and fix their squawks. Needs a Maintenance Hangar.' },   // update 25
};
export const HIRE_FEE_DAYS = 1;           // hiring costs one day's wage up front (career)
export const CREW_KEYS = Object.keys(CREWS);

// How long a parked plane will wait (seconds past its turnaround) before it gets impatient; it gives up at 2x. Update 7: doubled for every class.
export const PATIENCE = { ga: 150, regional: 180, jet: 200, heavy: 240 };   // update 7: doubled

export const PILOT_NAMES = [
  ['Maya Ortiz', 'N482MO'], ['Gus Bellamy', 'N17GB'], ['Priya Shah', 'N903PS'], ['Tom Okafor', 'N55TK'],
  ['Lena Fischer', 'N210LF'], ['Rosa Delgado', 'N61RD'], ['Ben Hart', 'N734BH'], ['June Park', 'N88JP'],
  ['Omar Haddad', 'N402OH'], ['Ellie Moss', 'N150EM'], ['Sam Whitlock', 'N3103W'], ['Nora Quinn', 'N26NQ'],
];
export const STUDENTS = ['Ellie Moss', 'June Park', 'Tom Okafor'];

export const GOAL_POOL = [
  { id: 'fuel', text: 'Fuel {n} planes yourself', n: [3, 5] },
  { id: 'bags', text: 'Load bags for {n} airline flights', n: [2, 3], airline: true },
  { id: 'push', text: 'Push back {n} planes with the tug', n: [2, 3], airline: true },
  { id: 'marshal', text: 'Marshal {n} arrivals into their stands', n: [2, 4] },
  { id: 'clear', text: 'Clear {n} takeoffs on the radio', n: [3, 6] },
  { id: 'land', text: 'Handle {n} landings', n: [6, 10] },
  { id: 'inspect', text: 'Inspect a whole runway with the ops truck', n: [1, 1] },
];
export const GOAL_REWARD = { xp: 40, cash: 1500, boost: 0.05 };   // (old flat values, kept for reference)
// update 10: daily goals scale with the airport. About $250 / 15 XP until Lv5, then growing every level.
export function goalReward(level) {
  const l = Math.max(1, level | 0), over = Math.max(0, l - 4);
  return { xp: 15 + over * 5, cash: 250 + over * 250, boost: 0.05, bonus: l < 5 ? 25 : 60 };
}

// Parcel grid
// v4 (B3): the map grew west and north to 15 x 10 parcels (old grid sits at columns 6-14, rows 0-5)
export const PARCEL = { size: 70, x0: -735, z0: -210, cols: 15, rows: 10 };
export const OLD_PARCEL = { cols: 9, rows: 6, colShift: 6 };
export const MAP = { x0: PARCEL.x0, x1: PARCEL.x0 + PARCEL.cols * PARCEL.size, z0: PARCEL.z0, z1: PARCEL.z0 + PARCEL.rows * PARCEL.size };
// v4 (B3): aircraft are drawn and simulated at 2/3 of their old size, so the ground (grid, aprons, terminals) is 1.5x roomier
export const PLANE_SCALE = 2 / 3;
// update 20 scale pass: one object scale (~4.5-5 ft per world unit) for planes, people and vehicles. Field LENGTHS stay at
// 25 ft per unit (runway feet, caps and costs are unchanged); widths and objects use the object scale.
// Cessna span ~7.9 units (36 ft), turboprop ~15.6, twinjet ~21.6, widebody ~29.5: airliners grew toward their real size
// next to a Cessna while still fitting their stands (1x1 / 2x2 / 3x3 blocks) and gate spacing. People shrank to ~1.6 units
// (were 3.2, as tall as half a Cessna's wingspan); trucks (~5 units, ~23 ft) already matched.
export const PLANE_CLS_SCALE = { ga: 1.1, regional: 1.3, jet: 1.35, heavy: 1.3, biz: 1.0, cargoR: 1.3, cargoJ: 1.35 };   // update 25: biz = the business jet model; update 26: freighters
export const planeScale = (cls) => PLANE_SCALE * (PLANE_CLS_SCALE[cls] || 1);
for (const k in AC) AC[k].rad = Math.round(AC[k].rad * PLANE_CLS_SCALE[k] * 100) / 100;   // sim spacing/holds/hit radius follow the drawn size
export const PERSON_SCALE = 0.45;  // was 0.9 (avatar model 3.6 tall -> ~1.6 units)
export const PAX_SCALE = 0.52;     // was 0.85 (traveler model 3.1 tall -> ~1.6 units)
export const VEH_SCALE = 1;        // vehicles keep their size (a fuel truck ~5 units ~ 23 ft)
export function parcelPrice(col, row, level) {
  const cx = PARCEL.x0 + (col + 0.5) * PARCEL.size, cz = PARCEL.z0 + (row + 0.5) * PARCEL.size;
  let base = 9000 + ((col * 7 + row * 3) % 5) * 1500;               // farmland
  let zone = 'farm', needLevel = 1, needStars = 0;
  if (cx > 200) { base = 25000 + ((row * 5) % 4) * 5000; zone = 'highway'; needLevel = 5; needStars = 2.5; }
  if (cz < -150) { base = 50000 + ((col * 3) % 4) * 8000; zone = 'city'; needLevel = 13; needStars = 3.5; }
  if (cx > 200 && cz < -150) { needStars = 4; needLevel = 22; zone = 'holdout'; }
  const price = Math.round(base * (1 + (level - 1) * 0.06) / 500) * 500;
  return { price, zone, needLevel, needStars };
}

export const WEATHER_KINDS = {
  clear: { name: 'Clear', icon: '☀️', ceiling: 99999, vis: 10 },
  cloudy: { name: 'Cloudy', icon: '⛅', ceiling: 4500, vis: 10 },
  windy: { name: 'Strong wind', icon: '💨', ceiling: 6000, vis: 10 },
  fog: { name: 'Fog', icon: '🌫️', ceiling: 200, vis: 0.25 },
  lowcloud: { name: 'Low clouds', icon: '☁️', ceiling: 500, vis: 2 },
  rain: { name: 'Rain', icon: '🌧️', ceiling: 1800, vis: 4 },
  storm: { name: 'Thunderstorms', icon: '⛈️', ceiling: 2500, vis: 3 },
  snow: { name: 'Snow', icon: '🌨️', ceiling: 1500, vis: 1.5 },
  tstorm: { name: 'Severe Storm', icon: '⛈️', ceiling: 1200, vis: 1.5, severe: true },
  heavysnow: { name: 'Heavy Snow', icon: '❄️', ceiling: 800, vis: 0.75, severe: true },
  icestorm: { name: 'Ice Storm', icon: '🧊', ceiling: 900, vis: 1.0, severe: true },
};
export const SEASONS = ['Winter', 'Spring', 'Summer', 'Fall'];
export const SEASON_WEIGHTS = [
  { clear: 3, cloudy: 3, windy: 2, fog: 2, lowcloud: 1, snow: 4, rain: 0.4, storm: 0 },
  { clear: 3, cloudy: 2, windy: 2, fog: 1.5, lowcloud: 1, rain: 3, storm: 2, snow: 0.3 },
  { clear: 5, cloudy: 2, windy: 1, fog: 0.7, lowcloud: 0.5, rain: 1.5, storm: 3, snow: 0 },
  { clear: 4, cloudy: 3, windy: 2, fog: 2, lowcloud: 1, rain: 2, storm: 0.5, snow: 0.3 },
];
export const SEASON_TEMP_F = [24, 55, 82, 52];
export const WEATHER_PERIOD_S = 6 * 3600;     // weather changes every 6 game hours (update 32: 10 real minutes by day, ~3.3 at night)
// update 31 made the game clock fast (10 real minutes a day); update 32 makes it uneven: see DAWN_H / DUSK_H below.
// S.simTime stays in real-paced milliseconds (every patience / turnaround / walk / train timer reads it); the time of day, weather,
// seasons and rent read the game clock (WX.gameNow), anchored in S.clk.
export const CLOCK_RATE = 144;   // update 31's even rate: only used to read an un-upgraded update 31 anchor
// update 32: uneven day / night. A game day is 30 real minutes: daytime (06:00-21:00) lasts 25 real minutes and night
// (21:00-06:00) 5 real minutes. See weather.js gameNow().
export const DAWN_H = 6, DUSK_H = 21;
export const DAYTIME_REAL_S = 25 * 60, NIGHT_REAL_S = 5 * 60, DAY_REAL_S = DAYTIME_REAL_S + NIGHT_REAL_S;
// update 31: every source of income pays double. Applied ONCE, inside earn() (sim.js); inc() is only for showing amounts in text.
export const INCOME_MULT = 2;
export const inc = (x) => Math.round((x || 0) * INCOME_MULT * 100) / 100;
export const LEVEL_UP_BONUS = 5000;   // update 31: cash on every airport level-up (Lv2, Lv3, ...), never multiplied
export const SEASON_PERIOD_S = 5 * 86400;     // seasons change every 5 days
export const CROSSWIND_LIMIT = { ga: 15, regional: 22, jet: 28, heavy: 30 };

export const OUTFITS = [
  { id: 'casual', name: 'Casual', level: 1 },
  { id: 'hivis', name: 'High-vis', level: 7 },
  { id: 'field', name: 'Field jacket', level: 11 },
  { id: 'manager', name: 'Manager', level: 16 },
  { id: 'intl', name: 'International', level: 21 },
  { id: 'prestige', name: 'Meadowfield jacket', level: 24 },
];

// live traffic pacing (seconds of real time while someone is watching)
export const LIVE = { gaEvery: [90, 160], airlineEvery: [220, 340], holdLimit: 170, maxAirborne: 2, breakdownEvery: 1100 };
// offline traffic (per hour), quieter but honest
export const OFFLINE = { gaDay: 2.5, gaNight: 0.6, airlineDay: 1.5, airlineNight: 0.3 };

// update 9: overnight rent, paid at midnight game time
export const RENT = { tiedown: 20, stand: { 2: 50, 3: 100, 4: 180 } };   // per night: GA tie-down; ramp / jet / widebody stands (not terminal gates). Hangars carry their own rent in BUILD.
export const PAVED_FEE_BONUS = 0.25;                  // update 10: asphalt strips earn +25% landing fees
export const PAVE_COST_PER_BLOCK = 150;
export const rentOf = (kind) => (BUILD[kind] && BUILD[kind].rent) || 0;

export const START_WALLET = 35000;
export const BIG_SPEND = (wallet) => Math.max(5000, wallet * 0.15);

// update 11: the first airline contract, coached step by step (S.arc), and a one-time first-passenger payday
export const ARC = { level: 5, payday: 1500, paydayXP: 50, fare: 35, stay: 70, bagsAt: 25, fuelAt: 45, tugWait: 20 };   // update 12: the first turnaround is quick (the airline's own crew covers it)   // bonus = $1,500 launch bonus + $35 per boarded passenger
export const ARC_STEPS = [   // shown in the coach (ids are derived from the state each second, see sim.js arcTick)
  { ids: ['save', 'place'], title: 'Get a terminal' },
  { ids: ['connect'], title: 'Connect the apron' },
  { ids: ['offer', 'accept'], title: 'Sign Prairie Hop' },
  { ids: ['arrive', 'serve'], title: 'First flight' },
];
// what an airline contract means in this sim, in numbers the offer card can show
export function contractTerms(key) {
  const A = AIRLINES[key], C = AC[A.cls];
  const fee = inc(C.fees.landing + C.fees.park + C.fees.pax);   // update 31: shown at the doubled income
  return {
    visit: fee + inc(C.fuel) - (C.fuelCost || 0),   // landing + parking + passengers + fuel margin (gravel strip landing fee)
    fee, fuelMargin: inc(C.fuel) - (C.fuelCost || 0),
    ontime: Math.round(A.ontime * 100), unhappy: 50, weekXP: XP.contractWeek, weekSat: 60,
    needs: `${['', 'tie-down', 'ramp-size gate or stand', 'jet gate', 'widebody gate'][C.size]}`,
  };
}

// update 12: the crew-hiring beat right after the first airline payday
export const CREW_BEAT = { bagVehicle: 'bag', steps: ['bag', 'fuel', 'tug', 'watch'] };
// update 14: the first pushback tug is a used one, so visit 2 can afford it right after the baggage cart
export const TUG_FIRST = 5000;
export function vehicleCost(S, type) { const V = VEHICLES[type]; return type === 'tug' && !S.vehicles.some(v => v.type === 'tug') ? Math.min(V.cost, TUG_FIRST) : V.cost; }

// update 13: weather + seasons prep rewards (first frost / first storm, only when you were ready)
// update 15: cozy events (sim/cozy.js). Small rewards; they begin after the first ~30 minutes of play.
export const COZY = {
  afterSec: 1800, holdSec: 420, gapSec: 1200, windowSec: 900, maxEach: 2, maxTotal: 5,
  fly: { tip: 60, bonus: 250, xp: 30 }, banner: { tip: 150, xp: 25 }, pancake: { n: 4, tip: 40, bonus: 150, xp: 20 },
};
// update 15: Bellwater's skyline and town lots grow in three steps as the airport does (Lv10 / 15 / 20)
export const SKY_LEVELS = [10, 15, 20];
export const skylineTier = (lv) => SKY_LEVELS.filter(l => lv >= l).length;
export const PREP = { frostCash: 600, frostXP: 30, stormCash: 500, stormXP: 25, ilsCash: 2000, ilsXP: 60 };   // update 14: + the ILS payoff
// update 13: seasonal look (rgb target for green things, strength). Index = season index (Winter, Spring, Summer, Fall)
export const SEASON_LOOK = [
  { col: [0.80, 0.84, 0.82], a: 0.60, frost: 0.42 },   // winter: pale, frosted
  { col: [0.52, 0.80, 0.34], a: 0.30, frost: 0 },      // spring: fresh bright green
  { col: [0.36, 0.64, 0.24], a: 0.25, frost: 0 },      // summer: deep green
  { col: [0.86, 0.62, 0.20], a: 0.88, frost: 0 },      // fall: golden
];

// update 14: Prairie Hop must have this many on-time visits before a second airline (Lakeshore Air) calls
export const SECOND_AIRLINE_VISITS = 3;

// update 17: ground access. Hwy 9 runs along the north edge of the starter land; roads link it to terminals, lots hold travelers' cars.
// A car is one party of travelers (pax per car scales with the plane). share = how many of a flight's departing travelers make it.
export const LANDSIDE = {
  hwyGz: 7,                 // update 17 row of Hwy 9 (z 70-80). Update 24 moved the highway to the map edge (HWY_EDGE_GZ in landside.js);
                            // this row is now where the free starter access road ends, just outside the starting land
  spaces: 12,               // per 2x2 lot
  fee: 15,                  // paid parking, per car
  carsPerFlight: 6,         // parties driving in for one airline departure
  stay: [300, 720],         // sim seconds a car stays parked
  noRoad: 0.15,             // share of travelers who still turn up without a road (taxis, shuttle)
  dropOff: 0.4,             // connected but no free space: some get dropped off at the curb
  driveS: 12,               // seconds a car takes from the highway to its space (cosmetic)
  maxCars: 240,
};

// ------------------------------------------------------------------ update 25: building expansion, batch 1
// Business jets fly as GA-class traffic (tie-downs, narrow taxiways) with their own model, fees, fuel and sound.
export const BIZ = { name: 'Business jet', app: 30, taxi: 6.5, stay: [110, 170], fuel: 1100, fuelCost: 650, fees: { landing: 200, park: 160, pax: 0 }, vipFee: 70, pax: [2, 6], gal: 450, xpLand: 22, xpFuel: 14 };
// per-flight aircraft numbers (a bizjet overrides the GA class)
export function acFor(f) { const A = AC[f.cls]; if (!f || !f.biz) return A; return { ...A, ...BIZ, rad: A.rad, size: A.size, need: A.need }; }
export const U25 = {
  school: { every: [55, 90], tng: [2, 3], tngFee: 30, tngXP: 3, lessonFee: 70, lessonXP: 6, stay: [35, 70], day: [7, 21], offline: 1.6 },   // trainers per daytime hour away
  diner: { gaEvery: [80, 130], weekend: 1.6, gaFood: 45, gaFoodXP: 3, anyGaFood: 0.35, anyGaFoodAmt: 18, carEvery: [55, 110], carFood: 22, carStay: [100, 200], spaces: 6, day: [7, 20], offlineGA: 0.9, offlineCars: 9 },
  biz: { every: [320, 500], night: 2.5, offline: 0.6 },
  mx: { chance: { ga: 0.16, regional: 0.1, jet: 0.08, heavy: 0.06 }, bizChance: 0.24, squawk: 0.45, inspectPay: [0, 320, 650, 1100, 1600], squawkPay: [0, 480, 950, 1600, 2400], bizMult: 2.2, xp: { inspect: 12, squawk: 20 }, playerSecs: 4, mechWork: 9, mechSpeed: 3.0, offlineRate: 0.12 },
  fuel: { cap: 3000, gal: { ga: 40, regional: 300, jet: 900, heavy: 2400 }, pumpRate: 110, farmRate: 360, pumpBays: 1, farmBays: 3, farmCostCut: 0.2, low: 0.3 },
};

// ------------------------------------------------------------------ update 26: building expansion, batch 2 (hub, cargo, winter, transit)
export const U26 = {
  // De-icing Pad: icing = snow, or 32°F or colder. Without a pad a departure sits out a frost delay (s, by size; a de-icing
  // truck halves it) and snow cancels some airline arrivals. With a pad: no delay, no cancellation, a bonus + XP per save.
  deice: { wait: [0, 30, 60, 75, 95], truckCut: 0.5, cancel: 0.12, bonus: [0, 40, 120, 220, 340], bizBonus: 160, xp: [0, 3, 6, 9, 12], cancelBonus: 250, cancelXP: 8 },
  // Rental Car Center (road-linked): a share of each arriving airline flight's passengers rent at $20-30; half the VIPs at $30.
  // A share of departing travelers return a rental instead of parking (they always make it, no space used).
  rental: { share: 0.12, fee: [20, 30], bizShare: 0.5, bizFee: 30, maxRenters: 30, returnShare: 0.2 },
  // Cargo Hangar: overnight freighters (FreightLine Feeder). Live: one every ~5-9 min, at most 2 on the field per hangar.
  cargo: { every: [80, 130], from: 21, to: 6, fee: { regional: 700, jet: 1400 }, xp: 12, jetChance: 0.35, max: 2, offline: 1.0 },
  garage: { spaces: 44, fee: 18 },
  // Subway: a share of every flight's traveler parties ride the train (no road or space needed) and pay a transit fee.
  subway: { share: 0.35, fee: 15, every: 120, arrive: 14, dwell: 20 },
};

// ------------------------------------------------------------------ update 33: severe weather, 6 emergencies, holiday rush, 12 buildings
export const U33 = {
  hotelRefund: 45000,
  wxTiers: {
    1: { name: 'Instrument Mast', days: 2, periods: 8, cost: 14000, level: 3 },
    2: { name: 'Radar Dome', days: 3, periods: 12, cost: 35000, level: 6 },
    3: { name: 'Doppler Radar Tower', days: 7, periods: 28, cost: 95000, level: 10 },
  },
  helipad: { every: [75, 130], fee: { medevac: 450, news: 340, tour: 280 }, xp: 8 },
  obsdeck: { happyBonus: 0.08, every: [110, 170], fee: 95 },
  museum: { every: [120, 180], ticket: 320, nightly: 600 },
  catering: { fee: { regional: 120, jet: 220, heavy: 360 }, happyBonus: 0.05 },
  security: { stayCut: 0.15, safetyBonus: 0.08, incidentEvery: [190, 310], incidentPay: 220, incidentXP: 10 },
  mover: { paxBonus: 0.15, transferFee: 90 },
  celllot: { spaces: 24, fee: 16 },
  solarfarm: { costCut: 0.20, nightlyCredit: 450 },
  skydive: { every: [85, 145], fee: 210, xp: 6 },
  crewbase: { payoutBonus: 0.20, nightlySim: 1100 },
  longpark: { spaces: 60, fee: 22 },
  holiday: { spawnMult: 1.30, paxMult: 1.25, fareMult: 1.20, vipChance: 0.22, charterChance: 0.28 },
};
