# Meadowfield — update 32: 25-minute days with a 5-minute night, and Build mode (move anything)

- **Uneven day / night** (`weather.js` `gameNow`, constants `DAWN_H` / `DUSK_H` / `DAYTIME_REAL_S` / `NIGHT_REAL_S` in `data.js`).
  - A game day is now 30 real minutes. Daytime (6 am–9 pm on the clock) lasts 25 real minutes, about 100 s per game hour. Night (9 pm–6 am) lasts 5 real minutes, about 33 s per game hour.
  - The clock maps real time to game time piece by piece on the airport's local wall time, so dusk is always 9 pm on the clock. `S.clk` = `{v:32, s, g, off}`. A DST change re-anchors the clock (checked every ~5 s) and game time stays continuous.
  - **Lighting:** night lighting is fully dark for exactly the 5-minute night. Dusk darkens over the last ~60 real s before 9 pm and dawn brightens over the first ~60 s after 6 am, both in daytime. The sun arc and the golden twilight follow the 6 am–9 pm daytime.
  - **Schedules:**
    - Midnight rent, the hotel night and daily goals come once per 30-minute game day, 3 real minutes into the night.
    - Overnight cargo (9 pm–6 am) is exactly the 5-minute night.
    - Flight School (7 am–9 pm) and Diner hours sit inside the daytime.
  - **Real-time pacing kept:** storm cells keep their real-time 60 s beat. Snow and wet pavement keep update 31's real-time pace, day or night.
  - **Offline catch-up:** while you're away, nightly payouts keep the once-per-real-day pace (`paceK = 1/48`).
  - **Clock display:** the clock chip turns dark blue at night. Tapping it shows "🌙 Night · Dawn in m:ss real time" (or "Dusk in …") and explains the split. Test mode +1 h / +6 h skips game hours on the new clock.
  - **Old saves:** an update 31 anchor is converted on load (`anchorClock`, called from `upgrade31`) at the exact same game time, so v31 saves keep their time of day, date, rent and weather stamps.
- **Build mode: ✋ Move** (button above the hammer; `M` on a keyboard).
  - **Enter / exit:** tap ✋ Move to enter. Exit (or ✋ again) leaves Build mode, and asks first if a moved ghost hasn't been confirmed.
  - **Pick up:** tap a building, or a runway / taxiway / stand (ramp) / concrete / parking-lot / road square, to pick it up. You can also press on it and drag straight away.
  - **Placing it:** drag it, or tap where it should go. It snaps to the grid exactly like new construction. Rotate turns buildings 90°. The ghost is green or red with the reason, and the old spot shows in blue.
  - **Confirm / cancel:** "Move here" confirms and Cancel puts it down. Moving is free.
  - **Rules:** the sim runs the same placement checks as building new (`previewBuild` with `ignore`, `previewBlocks` with `ignore`), plus these:
    - Nothing may sit where it lands: no plane, and no parked vehicle on a landing square.
    - A runway in use, an occupied stand, a terminal with planes at or heading to its gates or on its apron lane, and a building with someone inside can't be picked up.
  - **What moves with it:** terminals keep their gate and apron-lane ids, which move with them. The De-icing Pad repaves ramp under it as before.
  - **Nobody gets stuck:**
    - Parked vehicles and their parking spots, and players standing in the way, are moved out of the new footprint.
    - Taxiing planes re-route. If a change cuts a plane off, the FBO tug tows it to a free stand instead of leaving it on the taxiway.
    - A toast warns if a move leaves stands without a taxi route. Undo puts any move back (it checks the old spot is still free).
  - **Commands:** `moveBuilding` (new) and `moveBlock` (now with feed lines, an occupancy check and a level / tutorial lock). Both go through the normal command path, so co-op hosts and guests, local saves and cloud saves all carry the move.
  - **Soak test:** 600 random block moves and 180 building moves during busy traffic gave no errors and no plane left parked off a stand. The longest wait before auto-recovery was 38 s.
- **Saves:** v31 saves load as they were. Verified by making a save with the untouched update 31 code in the browser and opening it with update 32 from a sub-path URL: same airport and money, clock continuous, no console errors.
- **Paths:** all asset paths are relative (`index.html`, `manifest.webmanifest`, `sw.js` registration), so the site runs from any URL path.
- **Untouched:** Supabase auth, cross-device sync (`sync.js` now reports `version: 32`), cloud co-op, and every update 25–31 feature. `sw.js` is `meadowfield-v32`.
- **Files:** `js/sim/weather.js`, `js/sim/data.js`, `js/sim/sim.js`, `js/sim/commands.js`, `js/main.js`, `js/game/ui.js`, `js/net/sync.js`, `index.html`, `css/style.css`, `sw.js`, `README.md`.

# Meadowfield — update 31: progression & pacing (build goals, level-up cash, 2x income, 10-minute days)

- **Build goals** (`js/sim/u31.js`, Goals 🎯 sheet). 34 one-time "build this, build that" goals sit under the daily goals and unlock with the airport level: connect a road to Hwy 9, lay a Concrete Pad, a GA stand row (3 tie-downs, then 6), T-hangar, Hangar, first crew member (then crews of 3 / 6 / 10), Control Tower, Flight School, Airport Diner, PAPI, Ramp stand, Maintenance Hangar, pave the runway, Fuel Farm, Regional Terminal, Parking Lot, Fire Station, Private Jet FBO, De-icing Pad & Snowplow Barn, Rental Car Center, Cargo Hangar, Parking Garage, ILS, Airport Hotel, Airport Subway Station, Commuter Terminal, Jet stand, second runway, Mainline Terminal, International Hub. Each pays cash (shown doubled) + XP once. The host checks them every ~3 s and pays every goal that became true in **one** feed line / toast; the co-op guest gets the same toast through the shared events and the list through the snapshot (`S.u31.bg`). Old saves: goals already built are marked done once with **one** "caught up" toast (cash only, no XP, so the level never jumps on load). An amber dot on 🎯 means a build goal is waiting.
- **+$5,000 every level-up** (`payLevelBonus` in `sim.js`, `LEVEL_UP_BONUS` in `data.js`). Paid by `addXP` the moment the level rises (several levels at once pay for each), shown in the level-up toast ("⭐ Airport level 6! +$5,000 level-up bonus") and feed line. `S.levelBonusPaidTo` records the last level paid, so it can never pay twice (reloads, co-op host handoff, cross-device merges). **Retroactive:** a save without the field starts at 1 and `upgrade31` pays (level − 1) × $5,000 once with a "🎁 Retroactive level-up bonus: +$20,000!" toast (Lv5). This bonus is not income, so it is never doubled. Test-mode levels are not paid.
- **2x income, one constant.** `INCOME_MULT = 2` is applied once, inside `earn()`; every income source in the game goes through it (landing / parking / passenger fees, fuel sales, rent, airline payday, shops, parking lots and the garage, lessons, diner, maintenance, VIP, de-icing bonuses, freight, rental cars, hotel, subway fares, tips, cozy events, story bonuses, daily and build goals). Costs (buildings, upgrades, vehicles, hiring, wholesale fuel) are unchanged, and undo refunds do not go through `earn`. Text that quotes an income amount uses `inc()` (display only): feed lines, building cards, info sheets, contract terms, the Goals sheet, descriptions ($360 / $900 a night, $30 / $36 a car, $40–60 rentals).
- **10 real minutes = 1 game day** (`CLOCK_RATE = 144` in `data.js`, `gameNow` in `weather.js`). `S.simTime` still runs at real pace, so flight patience, turnarounds, fueling, crew walks, de-icing sprays, cars, the subway train and every other real-seconds timer is unchanged. The calendar reads `WX.gameNow(S)` = `S.clk.g + (simTime − S.clk.s) × 144` (25 s per game hour): time of day, dusk / night lighting (the 1.4-hour ramp is now ~35 s), the sun, seasons (5 game days), weather (a period is now 6 game hours = 2.5 min), midnight rent and the hotel night (every 10 min), contract weeks (7 game days), daily goals (a new set every game day), weekends, Flight School hours (7 am–9 pm = ~5.8 min), Diner hours and overnight Cargo (9 pm–6 am = 3.75 min). Before the anchor both clocks were the same, so every stored calendar stamp in an old save stays valid. Daytime / overnight spawners were re-paced for the short day (trainers every 55–90 s, diner fly-ins 80–130 s, freighters 80–130 s with the first one ~30 game minutes after 9 pm, diner cars stay 100–200 s); snow / wet pavement build at ~36× the old real-time rate so an unplowed runway closes ~80 s into a snow spell; storm cells pass on a 60 s beat (26 s overhead); weather XP and "Heads-up" toasts are rate-limited. The tutorial keeps real-time daylight (the anchor slides while it runs). Hour caches re-read every 1.5–2 s, and Intl formatters are cached.
- **Fairness choices.** Crew pay keeps its real-time pace ("$90 per 24 h of play"), so running costs are unchanged. While away (`catchUp`), the clock still fast-forwards but nightly rent, the hotel and crew pay keep the old once-per-real-day pace (`WX.paceK`), weather changes pass quietly, at most one contract week pays XP, and day / night traffic is sampled every 50 s (2 game hours). Co-op: the guest's clock is nudged toward the host's and snaps if it drifts > 1.5 s (= 3.6 game minutes).
- **Saves:** `upgrade31` (called from `upgradeSave`) anchors `S.clk`, sets `S.levelBonusPaidTo`, pays the retroactive bonus and catches up build goals, all idempotent. Verified headless: a save built with the untouched update 30 code at Lv5 loads with +$20,000 + build goals caught up, a reload pays $0, 600 real s advance the clock exactly one day, and it opens in the browser with one review card and no console errors.
- Untouched: the 3-button title + Sign in pill, Supabase auth and cross-device sync (`sync.js` only reports `version: 31` and the game day), cloud co-op, GA taxilanes, visible crew, winter / de-icing / diner / subway / terminal animations, v21b vehicle volumes and plane sounds. `sw.js` is `meadowfield-v31`.
- Files: new `js/sim/u31.js`; `js/sim/data.js`, `js/sim/sim.js`, `js/sim/weather.js`, `js/sim/world.js`, `js/sim/jobs.js`, `js/sim/cozy.js`, `js/sim/prep.js`, `js/sim/u25.js`, `js/sim/u26.js`, `js/sim/commands.js`, `js/sim/intro.js`, `js/render/life.js`, `js/net/coop.js`, `js/net/sync.js`, `js/main.js`, `js/game/ui.js`, `css/style.css`, `index.html`, `sw.js`, `README.md`.

# Meadowfield — update 30: a clean title, optional logins with cross-device saves, and a calmer Lv 5 hint

- **Title screen = 3 buttons.** The first screen is only the logo and **Play / Load / Customize**, plus a small **Sign in** pill top-right. *Play* = Continue your last airport (if any) or start a New Airport (name + airport name); *Load* = every saved airport (Open / Delete, a Synced / Cloud / Local only badge each, **Sync now** when signed in) and the **Join a co-op room** box; *Customize* = your name and look. Every sub-screen has Back. `?room=CODE` invite links open Load with the code filled in. (`index.html`, `ui.js showJoin`, `style.css`.)
- **Optional account (email + password), $0 on the existing Supabase project.** `js/net/auth.js` talks to GoTrue over REST (`/auth/v1/signup`, `token?grant_type=password|refresh_token`, `logout`), keeps the session in `localStorage` (`mf:auth`), refreshes the token before it expires and once more on a 401, and signs out cleanly if the refresh token is revoked. If sign-up returns no session (email confirmation on) the modal says: "Account created! Check your email to confirm, then sign in here — your local airports are safe on this device." The live project currently has `mailer_autoconfirm: true` (read from `/auth/v1/settings`), so sign-up signs you in at once.
- **Cross-device saves.** `js/net/sync.js` + `public.meadowfield_user_saves` (RLS: own rows only). Saving still writes `localStorage` first; when signed in the airport is upserted (`Prefer: resolution=merge-duplicates`, debounced ~12 s, at most every 25 s, flushed when the page is hidden). On sign-in the two sides merge by save time: the newer copy wins, local-only airports are pushed up, nothing local is ever wiped. Deleting removes the local save and the cloud row (a delete made while signed out is sent at the next sign-in and never resurrects the airport). Co-op rooms (`meadowfield_rooms`, `cloud.js`) are untouched and work signed in or out; a co-op guest has no separate airport file, so nothing is duplicated.
- **Lv 5 "save up $40,000 for a Regional Terminal" hint** is now a one-time heads-up: **Got it** / **×**, auto-dismisses after ~9 s, and the dismissal is saved (`S.u30.hide.arcSave`, command `dismiss`, shared by both co-op players) so it never comes back while you save. The same goal lives on as a card under **Goals 🎯** and **Build → Airlines** (with a **Show tip** button); the "You can afford it → place" step still shows.
- **Saves:** `upgrade30` (`u30.js`, called from `upgradeSave`) adds `S.u30 = {v:1, hide:{}}`; v28 / v29 saves load as they were.
- Untouched: cloud co-op (`cloud.js`, `realtime.js`, `coop.js`), v21b vehicle volumes and plane sounds (`audio.js`), all update 28–29 features and the 10-unit grid. `sw.js` is `meadowfield-v30`.

# Meadowfield — update 29: living world animations, winter and night

- **Lights that beat the weather.** At night and in storms, snow, rain and fog, windows and lamps glow brighter and the fog no longer swallows them (`renderer.js`: a `uLights` level from night + murk, emissive surfaces resist fog). Every building's lamps and lit windows (hotel rooms, the tower cab, dock and yard lights...) are noted while its mesh is built (`buildingMeshLit` in `life.js`) and get soft glow sprites, which are never fogged. Terminals get apron flood-light masts at both ends of the gate row.
- **Control Tower beacon.** A classic rotating drum on the tower roof with a green lens and a clear lens back to back (~12 rpm): a bright flash each time a lens faces you, and short green / white beams that sweep through the murk. Shows at dusk, at night and in bad weather.
- **Winter.** All Winter a light, patchy snow blanket lies on the grass, trees and roofs (`uBlanket`; planes and vehicles stay clean). While snow lies on the field the taxiways are white; a plow driving over them leaves dark cleared pavement with low banks either side, which slowly fills in while it keeps snowing, and the plow throws snow off its blade. A hired snow crew now **sweeps the taxiways** between runway runs (least recently swept first).
- **De-icing Pad visits.** A departure the pad keeps on time now rolls onto the pad on its way out (when the pad is near its route: it uses the existing path, or detours stand → pad → runway if that adds at most ~320 units and never runs one single-lane stretch both ways), stops under the orange gantry for an orange glycol spray and mist (8–15 s by size, beacon flashing), pivots, waits for a gap and rolls back onto the taxiway. New flight phase `deice` (sim.js); bonuses and on-time rules are unchanged.
- **Subway & Diner.** The people-mover's doors slide open while it dwells; riders step off, walk the platform, come down the station stairs and head to the terminal. When the Airport Diner is open and road-linked to Hwy 9, guests sit at the patio tables under the umbrellas, regulars' cars park out front and grill steam drifts from the hood vent.
- **Busy terminals.** Queues at Check-in and Security that shuffle forward, trays sliding through the scanner, bags riding round the claim belt, a barista at every cafe / coffee cart / food stall, a janitor with a mop cart, and the quick jobs shown on the spot (cone + out-of-order sign at a broken kiosk, wet-floor sign at the restroom, deliveries stacked at a cafe that ran out).
- **Ramp life.** A tug and towbar on every pushback (the airline's / FBO's own when yours isn't on it) and a wing walker beside bigger jets; airline-liveried baggage carts drive up to meet each arriving airliner and come back for the last bags before departure (never where your own cart is working); a K-loader and handlers with pallet jacks unload each freighter, and the Cargo Hangar's dock crew shuttle containers at night; the mechanic pulls a rolling tool chest (drawer out while he works); marshallers now meet every airliner, freighter and bizjet (GA with your ground crew) and their wands glow.
- **Phone budget.** Everything is drawn from synced state + the shared sim clock (the co-op guest sees the same thing; `coop.js` only adds the de-icing stage to its change signature). Hard caps: 30 extra people / 8 extra vehicles a frame (Low: 9 / 3), cached meshes per kind, a few point-sprite draws, and the taxiway snow is one merged mesh rebuilt at most ~3×/s when it changes. Low skips window halos and beacon beams. Measured scene build cost: +0.05 ms a frame.
- **Saves:** `upgrade29` (`u29.js`, called from `upgradeSave`) fills in `S.u29` and puts any plane saved mid de-icing back on its taxiway. Verified by building a save with the untouched update 28 code, running it in snow, and opening it here: same buildings, money, level, vehicles and crew, no console errors.
- Untouched: cloud co-op (`cloud.js`, `local.js`, `realtime.js`), v21b vehicle volumes and plane sounds (`audio.js`), all update 28 features and the 10-unit grid. `sw.js` is `meadowfield-v29`.
- Files: new `js/sim/u29.js`, `js/render/life.js`; `js/sim/sim.js`, `js/sim/world.js`, `js/engine/renderer.js`, `js/render/scene.js`, `js/render/people.js`, `js/render/interior.js`, `js/net/coop.js`, `js/main.js`, `js/game/ui.js` (footer), `sw.js`, `README.md`.

# Meadowfield — update 28: visible crew, real GA ramps, playtest fixes

- **Silent parking.** Getting out of a vehicle leaves it parked with no "Parked here" toast, and both action buttons clear at once (no lingering Repair / Exit).
- **Hired crew you can see** (`js/sim/crew.js`, `js/render/people.js`). Every crew role wears its own hi-vis vest and cap: fueler red, baggage handler orange, tug driver lime, ops yellow / white hard hat, snow crew blue, fire & rescue tan with a red helmet, marshaller orange with lit wands. When a job starts, the worker walks from their post (the nearest suitable building: fuel pump / farm, terminal, tower, fire station, Pilot Shack...) to wherever the vehicle is parked, climbs in, drives to the plane, gets out and works beside it, drives back, parks and walks back. Idle workers wait at their post; with ground crew hired a marshaller waves each plane onto its stand. The worker state rides on the vehicle (`v.crew`, sim-time stamped), so the co-op guest draws the same walk from the snapshot; the snapshot signature includes it. Phone caps: at most 16 workers drawn (6 on Low), one cached mesh per role.
- **GA ramp taxilanes** (`gaRampLayout` in `blocks.js`, `graph.js`, `scene.js`). Touching 1x1 tie-downs form a ramp. Straight yellow taxilanes run away from the taxiway between paired rows (nose to the lane, tail to tail with the next pair); a single row along a taxiway parks straight off it. Planes taxi down the lane, turn into their spot and are squared up to the row's exact heading (never sideways), and spots fill back to front. Departures pull forward onto the lane. Lanes are single-lane corridors (no nose-to-nose meetings), a parked plane releases the lane behind it, and a ramp plane waits on its tie-down while 3+ departures queue for its runway, so stacked ramps don't gridlock (overload test: 39 departures / 3 stuck vs 32 / 6 in update 27). Markings: crisp yellow T-lines with small tie-down rings on slightly darker ramp asphalt (the black dots are gone).
- **Playtest fixes.** A second Repair tap never restarts the bar, and the FBO repair works from any side of the Pilot Shack. A terminal with no taxi route shows a tappable "Connect to taxiway" chip (plus a toast right after placing); it lays the short connector and now checks that terminal's own gates. The De-icing Pad sits on concrete and on empty ramp squares (they become concrete under it). New vehicles fan out into a tidy row of free spots. Taps on the build tray or any panel never reach the map behind it. Done with an unplaced building asks "Place it here?", and build-mode zoom changes are eased (no jump). Behind a building, your avatar shows as a soft see-through silhouette + ring (x-ray pass in `renderer.js`). Click-to-move eases in and never overshoots.
- **Phone HUD.** The tutorial card is a compact one-liner (More shows the full text). Inside a terminal, room labels slide out from under the right-hand buttons and the button column slims down. Level-ups and contract offers gather into one review card instead of a stream of toasts, and repeated toasts are dropped. Stand lead-ins start at the taxiway edge at junctions (no yellow "+" in a T). The Airport Diner shows a gentle "No road to Hwy 9 yet" note. The join screen and Invite sheet label the 5-letter room code (for your partner) vs the 4-letter airport code (this phone's saves).
- **Saves:** `upgrade28` (`world.js`) rebuilds the derived pavement once, squares already-parked GA planes onto their new tie-downs and drops any malformed crew state. Verified by building a save with the untouched update 27 code and opening it here: buildings, money, level, vehicles and hired crew identical, no console errors.
- Untouched: cloud co-op (`cloud.js`, `local.js`, `realtime.js`; `coop.js` only gains crew fields in its change signature), v21b vehicle volumes and plane sounds (`audio.js`), and the 10-unit grid. `sw.js` is `meadowfield-v28`.

# Meadowfield — update 27: ramps and hangars join up, clean taxiway markings, compact signs

Four targeted fixes to the airfield (no new buildings, no sim-rule changes beyond routing).

- **Hangars connect to ramps.** Hangars, T-hangars and the Maintenance Hangar used to draw their apron only to a taxiway square, leaving a grass gap in front of a ramp, stand or concrete pad. `hangarFront` (`blocks.js`) now finds the nearest taxiway, terminal lane, ramp / stand square or concrete pad square in front of the door (about 1.5 squares), `hangarApron` (`joins.js`) draws a flush apron from the door to it with no gap, and the hangar counts as airside-connected through it (when that ramp or pad reaches a taxiway).
- **Connected ramps and stands share taxi access.** Touching GA / jet stands and concrete pads are now one apron network. In `rebuildPavement` each touching cluster that reaches a taxiway gets internal apron lanes (`S.aprLanes`, read by `graph.js` as non-corridor `apron` segments) and every stand in it joins the graph at its own cells, so back-row stands get a valid taxi route (no more "No taxi route") and planes taxi across the ramp to reach them. Parked planes do not block the through-route.
- **Clean taxiway markings.** White edge lines and blue edge lights are drawn only on true outer edges (`twyInfo` in `scene.js`): never across an open T or 90° turn, never at a taxiway-to-ramp / stand / pad / lane join, and never on the shared edges between touching ramps and stands. Outside corners get a rounded white edge, inside corners a filleted one, and yellow centrelines curve through turns and meet cleanly at T-junctions.
- **Compact signs.** Airfield signs are about half the old size and low to the ground. Runway-holding signs are one per hold-short (the extra "location" sign is gone) and direction signs one per intersection, placed on the grass verge outside the taxiway edge, at least 13 units apart and never over pavement, ramps, stands or buildings.
- **Saves:** `upgrade27` in `world.js` sets `S.u27` and rebuilds the derived pavement once, so update 26 saves get their apron lanes, stand entries and signs (verified by building a save with the untouched update 26 code and opening it here: no console errors). Co-op snapshots carry it unchanged.
- Untouched: the 10-unit grid, all plane sounds (`audio.js`) and v21b vehicle volumes, cloud saves and co-op (`cloud.js`, `coop.js`), and every update 25 / 26 building and mechanic.
- Files: `js/sim/blocks.js`, `js/sim/graph.js`, `js/sim/world.js`, `js/render/scene.js`, `js/render/joins.js`, `js/game/ui.js` (footer), `sw.js` (`meadowfield-v27`), `README.md`.

# Meadowfield — update 26: building expansion, batch 2 (hub, cargo, winter and transit)

Six more buildings in **Build → Buildings**. Like batch 1, each one sits on concrete (and concrete can be laid around it), grows a flush driveway to a road within reach on its landside (back, local −z) using the update 24 rules (`frontSpec` / `SVC_KINDS` in `landside.js`), and is a road snap target while building. The two airside ones (De-icing Pad, Cargo Hangar) are also in `APRON_KINDS` (`blocks.js`), so they grow a flush apron out to a taxiway square in front and are taxiway snap targets.

- **❄️ De-icing Pad & Snowplow Barn** (Lv7, $22,000, 24 × 18). A glycol-stained pad with a collection trench, an orange spray-boom gantry with an operator cab and beacon, Type I / Type IV glycol tanks, and a red snowplow barn with the plow parked outside and a salt pile. **Icing** = snow, or 32°F or colder. Without a pad, a plane that is ready to leave in icing first sits out a **frost delay** (GA 30 s, turboprop 60 s, jet 75 s, widebody 95 s; a De-icing truck halves it; the plane shows 🥶), and **snow cancels ~12% of airline flights** before they launch. With a pad, departures are de-iced on the way out with no delay and snow cancels nothing; every flight it saves pays a **winter on-time bonus** ($40 / $120 / $220 / $340 by size, $160 for a bizjet; +3 / 6 / 9 / 12 XP) and every cancellation it prevents pays $250 + 8 XP. Away: each flight resolved in icing pays the bonus.
- **🚙 Rental Car Center** (Lv7, $24,000, 22 × 18). A counter building with a glass front and teal sign, a fleet lot of parked rental cars and a covered returns lane. Once its driveway reaches a road linked to Hwy 9: **12% of each arriving airline flight's passengers rent a car at $20–$30** (at most 30 a flight) and half of a VIP / bizjet party (at most 8 people) rents at $30. **20% of departing travelers return a rental instead of parking**, so they always make their flight without using a space (the Airport tab shows it).
- **📦 Cargo Hangar & Ramp** (Lv8, $34,000, 30 × 20). A corrugated freight warehouse with four roll-up doors (one open and lit), an orange FreightLine band, ULD containers on dollies behind a tug, a K-loader, and truck docks with a parked semi on the landside. **From 9 pm to 6 am**, FreightLine Feeder freighters (`FLF ###`) fly in every ~5–9 min (at most 2 on the field per hangar): a **boxy high-wing twin-turboprop** (Sherpa-style, no windows, side cargo door, white / orange / navy) on ramp stands, or a **jet freighter** (no windows, main-deck cargo door, navy cheatline; 35% when a jet stand is free and a runway is long and wide enough). Each pays the normal landing and parking fees, a **$700 freight handling fee ($1,400 jet) + 12 XP** on arrival, and buys fuel (turboprop $300 sale, jet $700). Freight is loaded with the baggage cart (📦 Load freight; the baggage crew does it too), and it needs a pushback. Away: 1 freighter per night hour (2 with two hangars) when a ramp stand exists.
- **🅿️ Parking Garage** (Lv8, $30,000, 20 × 22, about a 2 × 2 lot). Four open concrete decks with columns, parapets and ramps, stair / elevator towers at the front corners, a blue P sign, gate arm and ticket post at the landside entrance, and cars parked on every deck. **44 spaces at $18 a car** (a surface lot is 12 at $15). It counts as parking as soon as its driveway reaches a road linked to Hwy 9, exactly like a lot; travelers fill the lots first, then the garages. Garage cars drive in through the entrance and park out of sight; their people walk out of the stair towers to the terminal. The Airport tab counts garages in 🅿️ Parking.
- **🏨 Airport Hotel** (Lv9, $45,000, 22 × 16). A glassy lobby podium with a rooftop terrace pool, a six-floor tower whose room windows glow from dusk through the night (a few left dark), red HOTEL letters on both faces of the roof, and a porte-cochère over the driveway. **Every night at midnight** it books rooms = 6 + 1.2 × airport level + 0.25 × the day's landings + 1.5 × late flights (up to 10) + 1 × freighters, **up to 60 rooms per hotel, at $90 a room** (e.g. Lv9 with 40 landings, 4 late flights and 6 freighters: 39 rooms, $3,510). The info sheet and the Airport tab show tonight's rooms so far; the feed posts the night's bookings. Nights missed while away are paid on the next load.
- **🚇 Airport Subway / People Mover Station** (Lv10, $60,000, 28 × 12). An elevated station: a platform deck on columns, two side platforms under glass canopies (open over the trackway so the train shows), a glass concourse below, stairs up at both ends, a blue line sign and a roundel totem. An **elevated guideway on T-pylons** leaves the end of the platform, curves round and runs straight out to a **portal at the nearest map edge** (Bellwater is out past every edge), avoiding runways and then buildings when another edge is clear. A sleek white three-car **people-mover train** (blue stripe, lit windows at night) glides in, dwells 20 s and leaves about every 2 minutes on the shared sim clock, so the co-op guest sees the same train; each arrival sends a wave of travelers down the steps toward the terminal. **35% of every flight's traveler parties ride the train**: they always make it (no road, no parking space) and pay a **$15 transit fare**. Low graphics draws a 2-car train and fewer walkers.
- **Info sheets** on all six show live numbers (driveway status, icing now and flights kept on time, renters and parking relief, freighters and freight income, cars in the garage, tonight's rooms, where the train is and riders). The **Airport tab** adds winter bonuses, rental cars, overnight freight, the garage, subway fares and the hotel (so far + tonight), and Ground access shows garages, train riders and rental returns. Freighters show 🚚 / 📦 chips and a 📦 flight sheet; frost delays show 🥶 and a row in the flight sheet.
- **Saves:** `upgrade26` in `world.js` fills in `S.u26` (de-icing / frost / cancellation counters, the hotel's day counters and next night), `S.spawn.cargo`, `stats.cargo` / `stats.renters` and `ls.rode` / `ls.returned` when missing, so update 25 saves load unchanged (verified by building a save with the untouched update 25 code and opening it here: no console errors). Co-op snapshots carry everything; the snapshot signature also watches de-icing saves, frost delays, cancellations and the hotel's night.
- **Fixed on the way:** in update 25 the co-op snapshot signature in `coop.js` accidentally had both players' outfit and look entries inside a `//` comment, so a look change waited for the 4-second snapshot instead of syncing at once; they are back in the signature.
- Untouched: cloud saves and automatic host handoff (`cloud.js`, `local.js`), update 24 pavement / concrete / parked vehicles / Hwy 9, every update 25 building and mechanic, all plane sounds (freighters use the turboprop and jet sounds by class, `audio.js` is unchanged) and the v21b vehicle volumes, and the walker / car / particle caps and Low graphics budget (train walkers and garage cars share them).
- Files: new `js/sim/u26.js`; `js/sim/data.js`, `js/sim/sim.js`, `js/sim/world.js`, `js/sim/landside.js`, `js/sim/blocks.js`, `js/sim/jobs.js`, `js/render/models.js`, `js/render/scene.js`, `js/render/people.js`, `js/game/ui.js`, `js/net/coop.js`, `js/main.js`, `sw.js` (`meadowfield-v26`), `README.md`.

# Meadowfield — update 25: building expansion, batch 1 (early-to-mid aviation & GA)

Five buildings in **Build → Buildings**. Every one sits on concrete (and concrete can be laid around it), grows a flush driveway to a road within reach on its landside (back, local −z) and a flush apron out to a taxiway square in front of its airside (front, local +z), using the update 24 rules (`frontSpec` / `SVC_KINDS` in `landside.js`, the new `APRON_KINDS` in `blocks.js`, `hangarApron` in `scene.js`). They are road snap targets and taxiway snap targets while building.

- **🎓 Flight School** (Lv2, $7,500, 18 × 14). A clapboard schoolhouse with a roof sign, porch, windsock and two trainers tied down on its ramp. From 7 am to 9 pm, a trainer (N172MF…) comes every ~95–150 s (a second school adds half again; at most 2 trainers in the air) and flies 2–3 **real touch-and-goes**: it touches down, rolls, goes back to full power, climbs out and flies the pattern round to the approach again, then makes a full-stop landing. Each touch-and-go pays a **$30 lesson fee + 3 XP**; the full stop pays the usual GA landing / parking plus **$70 + 6 XP**, then a short 35–70 s stay. Away: ~1.6 trainer visits per daytime hour.
- **🍔 Airport Diner** (Lv3, $8,500, 18 × 16). A chrome-and-red railcar diner with a neon sign, a tall roadside sign, a patio / observation deck with umbrellas facing the field, and six parking spaces on its forecourt. From 7 am to 8 pm it brings extra GA fly-ins every ~170–280 s (×1.6 on Saturdays and Sundays) that spend **$45 + 3 XP** on lunch; other GA visitors stop in 35% of the time ($18). Once a road links it to Hwy 9 / the access road, **locals drive in from Bellwater** every ~55–110 s (×1.6 weekends), park on the forecourt (6 spaces), walk in and pay **$22** a table. Cars are clock-driven like the car park, so the co-op guest sees them too. Away: 0.9 fly-ins and 9 cars per daytime hour.
- **🔧 Maintenance Hangar** (Lv4, $14,000, 22 × 16). A Quonset-roof shop with its bay open, shop lights, a Cessna nosing out for service, tool chest, bench, engine stand and parts rack, plus a parts office on the landside. With one on the field, planes that park sometimes need work (GA 16%, bizjets 24%, regional 10%, jets 8%, widebodies 6%): **inspections** (pay $320 / $650 / $1,100 / $1,600 by size; 12 XP; optional, lost if the plane leaves first) or **squawks** (45% of jobs; $480 / $950 / $1,600 / $2,400; 20 XP; the plane can't leave until it's fixed, or it gives up after its normal patience). Business jets pay ×2.2 (a bizjet inspection is $700, a squawk $1,060). Walk up to the plane and tap **🔧 Inspect / Fix squawk** (a 4 s job; the host finishes it). Parked planes show 🔧 in their need chip and in their info sheet.
  - **New crew: Mechanic** ($110/day, needs a Maintenance Hangar). Walks out from the hangar door (or takes the orange shop cart along the taxiways when the plane is more than ~50 units away), works 9 s (13 s for a squawk), signs it off and heads back. One job per mechanic at a time. The walk is stored as a timed path in `S.mx.jobs`, so the guest draws the same mechanic from the shared clock. Away: each landing earns the expected maintenance value when a mechanic is hired.
- **🛢️ Fuel Farm** (now **Lv5, $18,000**, was Lv7 / $20,000; same 16 × 10 footprint, so saved farms keep their place). New model: white 100LL Avgas (blue band) and Jet-A (black band) horizontal tanks on saddles inside a concrete safety berm, catwalk and ladder, piping out to a covered truck-fill rack, placards. It **buys fuel 20% cheaper** for every fueling job (GA avgas $70 → $56 a fill, margin $50 → $64), and **refills up to 3 fuel trucks at once at 360 gal/s** (full in ~8 s) versus the pump's **one truck at a time at 110 gal/s** (~27 s).
  - **Fuel trucks now carry fuel**: 3,000 gal, using 40 gal per GA fill, 300 regional, 900 jet, 2,400 widebody, 450 bizjet. Park a truck next to the Fuel Pump or Fuel Farm (stopped) and it fills; the action button shows the tank and "Filling up". Hired fuelers top up by themselves when a job needs more than is left or the tank drops under 30%. A field with no pump or farm keeps the old behavior (the supplier tops trucks up). Saved trucks load full; trucks are topped up after an absence.
- **💼 Private Jet FBO** (Lv6, $28,000, 24 × 14). A low executive lounge: floor-to-ceiling glass under a floating white roof with gold fascia, navy fins, a dark cantilevered airside canopy with downlights, a red carpet and velvet rope out to the ramp, a landside porte-cochère and flagpole. It brings **business jets** every ~320–500 s (×2.5 slower at night) with their own model in `models.js` (swept low wing with winglets, two rear engines, T-tail, oval windows, gold pinstripe) and the jet engine sound. A bizjet uses GA stands and taxiways but pays **$200 landing (+25% paved) + $160 ramp/parking + $70 per VIP passenger (2–6)**, always wants a **450-gal Jet-A load ($1,100 sale, $650 cost; $520 with a Fuel Farm)**, and gives 22 XP landing / 14 XP fueling. Away: ~0.6 bizjets an hour.
- **Info sheets** on the five buildings show live numbers (driveway status, touch-and-goes and lesson income, diner food and cars, maintenance jobs and mechanics, fuel discount and trucks filling, bizjets and VIP fees). The Airport tab lists lessons, diner, maintenance and VIP income. Flights show 🎓 / 💼 and their lesson or VIP details.
- **Saves:** `upgrade25` in `world.js` fills in `S.mx`, `S.crews.mech`, the four new spawn timers, truck tanks, `stats.tng` / `stats.mx` and `players.X.mxJob` when missing, so update 24 saves load unchanged. Co-op snapshots carry everything; the snapshot signature also watches mechanic jobs, hands-on inspections and maintenance flags.
- Untouched: cloud saves / automatic host handoff (`cloud.js`, `local.js`; `coop.js` only gained three entries in its change signature), update 24 pavement / concrete / parked vehicles / Hwy 9, every existing plane sound (`audio.js` only routes the new bizjet to the jet sound), the v21b vehicle volumes, and the walker / car caps and Low graphics budget (the mechanic and diner cars share them).
- Files: new `js/sim/u25.js`; `js/sim/data.js`, `js/sim/sim.js`, `js/sim/world.js`, `js/sim/landside.js`, `js/sim/blocks.js`, `js/sim/commands.js`, `js/render/models.js`, `js/render/scene.js`, `js/render/people.js`, `js/render/fueling.js`, `js/game/ui.js`, `js/game/audio.js`, `js/net/coop.js`, `js/main.js`, `sw.js` (`meadowfield-v25`), `README.md`.

# Meadowfield — update 24: flush joins, concrete, parked trucks, Hwy 9 at the map edge

- **Roads meet buildings flush.** Every terminal with a connected road gets a full-width driveway (7-unit asphalt + matching kerb) from the edge of its road square to the built-in curb, square-on with rounded fillets where it T's into the drop-off lane. Off-axis roads get a short L-jog (rounded outside, filleted inside), never a diagonal. The drop-off lane is now the same asphalt and height as player roads, and a paved walk runs from the curb to the doors. The Pilot Shack's thin tongue is replaced by a 7-wide driveway that meets its slab. The Fire Station (bay doors), Fuel Pump, Fuel Farm and Tower get the same driveway from a road within reach. Old saves (including the free roads from update 17) look fixed on load with no rebuilding.
- **Airside aprons are continuous.** Terminals sit on one apron slab from the airside wall out past the apron lane, so there is no grass between gates or between the lane and the gate pads; the lane is standard taxiway width (7). Block stands are full squares; where a stand meets a taxiway or apron lane the half-square between them is paved flush (no skinny strip), the corner is filleted where the taxiway runs on, and the white edge line stays only on open sides. Hangars and T-hangars get a door-width apron out to a taxiway up to ~2 squares in front.
- **Network polish.** Road corners and T's have rounded kerbs and the centreline stops before them; dead ends are rounded. Roads flare into Hwy 9 with rounded corners and a stop line. Parking lots cut a road-wide opening through the hedge and kerb on any side touching a road, with no stall lines in the opening. Taxiway turns are filleted on the inside, and taxiways meeting concrete or a terminal apron join without grass bites. Low graphics draws the same joins.
- **Snapping.** A road can now end up to ~1.5 squares from a terminal curb or building door (the shack's first legal square, 9.9 away, now shows the green dot). Hangars / T-hangars are taxiway snap targets; Fire Station, Fuel Pump, Fuel Farm and Tower are road snap targets. Roads, lots and airside blocks can't pave over a terminal's built-in curb (and a terminal can't be placed with its curb on a road).
- **New: ⬜ Concrete** (Paving, Lv1, $175 a square). Tap one corner, then the opposite corner, to fill a rectangle (up to 16 × 16). Concrete joins flush with concrete, roads, taxiways and stands; it can go right up under and around buildings, and hangars, the fuel pump, tower, fire station and other buildings can be placed on it. Roads, taxiways, stands and lots can be laid over concrete (Undo brings the concrete back). Trucks drive at full speed on concrete, roads, lots and Hwy 9. Saved as ordinary blocks (`k: 'pad'`), so saves and co-op snapshots carry it.
- **Vehicles stay where you park them.** Getting out no longer sends the truck home. A player-parked vehicle never drives itself back; crew only borrow it for a real job when no other vehicle of its kind is free, it has sat for 2 minutes, and no one is standing near it. Park it at (or near) its home spot to hand it straight back to the crew. Offline catch-up and a player dropping out leave it parked too.
- **Hwy 9 moved to the far north edge of the map** (just past the last parcel row), so buying land never puts a highway through the airport. A free access road runs from it down to the north edge of the starting land (new fields and old). On old saves every road that touched the old highway is joined along the old highway row to the access road, so everything stays connected; the feed explains the move.
- Files: new `js/render/joins.js`; `js/render/scene.js`, `js/render/models.js`, `js/sim/blocks.js`, `js/sim/landside.js`, `js/sim/commands.js`, `js/sim/sim.js`, `js/sim/world.js`, `js/sim/data.js`, `js/net/local.js`, `js/main.js`, `js/game/ui.js`, `sw.js` (`meadowfield-v24`). Co-op, cloud saves and host handoff (`cloud.js`, `coop.js`, seat-based slots) are unchanged.

# Meadowfield — update 23b: play-anytime, cloud-saved co-op

- **Seats, not roles.** Each player keeps a permanent seat in a room (A = creator, B = joiner), remembered per room on that phone along with their own look. Either seat can be the host (runs the airport, applies both players' moves, saves it) or the guest.
- **Cloud saves.** The host saves the whole airport to the room in the cloud (Supabase `meadowfield_save_room`, a rising `rev`): when the room is created or claimed, ~2.5 s after a meaningful change (build, upgrade, delete, hire, level-up, look, job, interior edit, new day), every ~20 s while playing, and at once when the app is hidden or closed (`keepalive` when the save is under 60 KB). If the cloud holds a newer rev, ours jumps past it (or, if nothing was played yet, takes theirs).
- **Opening a room.** Connect, ask "is a host here?" (`probe`), wait ~1.4 s. A host answers: join live as guest in your own seat. Nobody answers: load the newer of the local backup and the cloud copy (higher rev wins) and become the host, even alone.
- **Automatic handoff.** When the host backgrounds, closes or leaves the room it sends a `handoff` (rev + latest state) and saves; the guest becomes host immediately ("You're hosting now — keep playing!"). If the host just goes silent (~5.5 s without a heartbeat), the guest checks the cloud (uses it if newer), becomes host and carries on. A returning player probes first: if the partner is hosting they step down to guest and sync; if not, they resume from the newest copy. If two phones ever host at once, the higher rev wins (seat A on a tie) and the other steps down.
- **No more "Field paused" wall.** The pause screen is gone; the partner is never locked out.
- Files: new `js/net/cloud.js`; `js/net/coop.js` (seat-based host/guest + room manager), `local.js` (load/persist room, seat, rev), `js/main.js`, `js/game/ui.js` (room sheet, saves list), `sw.js` (`meadowfield-v23b`).

# Meadowfield — update 12: the first airline plays smoothly

- **Terminal placement:** the Regional Terminal ghost now starts at the best spot on your field: on land you own, apron and gates facing the camera, and an apron lane only a couple of blocks from your taxiways (on a fresh field: beside the tower, gates facing east). **Best spot** jumps back to it, **Rotate** turns the ghost (sliding it to the nearest place it still fits), and the hint says whether the gates face you and how many connector blocks (drawn in blue) join it to your taxiways.
- **Lay connector:** the coach's connect step has a one-tap button that lays the shortest taxiway connector (2 blocks cost $1,200).
- **First turnaround:** Prairie Hop's own crew covers the first flight: bags at ~25 s, fuel at ~45 s, boarding takes ~70 s and a tug is borrowed after ~20 s, so the payday arrives about 90 s after parking (was 4-5 min). The coach says so up front; beat them to the fuel with your truck to keep the margin.
- **Crew-hiring beat:** after the first payday the coach walks you through buying a baggage cart + hiring a handler, then a fueler (it quotes the fuel sales you missed on flight 1), then "watch them work": visit 2 arrives about a minute later, hired trucks and carts drive over by themselves and wear a green crew chip. Tap Watch crew to follow them. Later skips the beat; older saves are never nagged.
- **First landing:** the plane starts 180 units out on a slower final (about 10 s), and stale tutorial toasts are cleared when the landing starts.

## Update 11: the first airline

- **Weather sheet teaches the split:** PAPI + approach lights (Lv3) keep a runway end open in low clouds; only an ILS (Lv8) lands planes in fog. The blurb and each runway row now show that end's real equipment (ILS / PAPI / no lights) and status.
- **First airline contract at Lv5, coached in 4 steps:** save up for and place the Regional Terminal ($40,000) -> connect the apron (the "No taxi route" warning clears) -> Prairie Hop offers a contract with terms, you sign -> the first turboprop arrives. The test-mode auto-accept is gone: contracts are always offered and wait for you. Saves that already have airlines keep them.
- **Terminal life:** cars drop passengers at the curb, they walk in, wait in the gate area and board the turboprop. Fewer walkers and no cars on Low graphics.
- **First-passenger payday:** the first Prairie Hop turnaround pays a $1,500 launch bonus + $35 per passenger and 50 XP.
- **First landing:** the plane starts 156 units out (about 10 s of landing) and the camera keeps it clear of the toasts.

## Update 10: real margins, gravel to asphalt

- **Goal rewards scale with level:** $250 / 15 XP per daily goal through Lv4, then +$250 / +5 XP per level (Lv8 $1,250 / 35 XP); all-three bonus 25 XP (Lv1-4) or 60 XP.
- **Early XP:** landing 10, refuel 5, marshal 3 (GA), more for bigger planes. Lv3 arrives about 10-14 minutes after the tutorial.
- **Land camera:** the first tutorial plane appears on final, ~136 units from the threshold, and the camera starts zoomed out with the strip and the plane both in frame from the first frame.
- **Build sheet:** "Best early buys" is now the first thing in the sheet; a GA visit is $205 with the tip ($135 after avgas).
- **Fuel has a wholesale cost** (GA $70 vs $120 sale, regional $175/$300, jet $410/$700, widebody $1,050/$1,800). The Refuel chip, the first-customer toast, the Airport tab and the Vehicles tab show the margin.
- **Gravel -> asphalt:** new fields start with a gravel strip (cones, no lights). The Pave tool (Lv4, $150 per block) turns it into asphalt with markings and lights and landing fees go up 25%. Existing saves keep their asphalt.
- **Away XP** is 40% of normal and at most 80 XP per day away. Returning after a minute or more shows a "While you were gone" card: money made, landings, fuel margin, rent, crew pay, XP, and a Problems list.
- **PAPI + approach lights** (Lv3, $3,000 per runway end) let planes land in low clouds. Fog still needs an ILS (Lv8). Existing runways keep their lights.
- **Stand rent:** ramp stands pay an overnight fee too ($60, jet stands $120, wide-body $200).

# Meadowfield — update 9: no soft-locks, early money

- **Land camera:** the camera frames the inbound Cessna by where it is drawn (altitude counted), and brings the end of the strip into the frame as it comes in. The tip shrinks to two lines during the landing, and Walk there / Drive only appear once the plane is down.
- **Fuel step can't soft-lock:** the camera pans to the fuel truck, a pulsing "Drive me" marker sits on it, and "Walk there" walks you to it. The truck now waits in the open at (-6, -2) near the pump and the ramp instead of behind the tower (a tutorial still in progress gets its truck moved). Safety nets: a broke player gets a small top-up, a missing truck is replaced, and the plane parks by itself if nobody marshals.
- **Runway:** the early cap is 4,500 ft (was 3,500) so the starter strip can grow by up to 4 blocks right away. A second, separate runway still needs level 12.
- **Early money:** overnight rent at midnight game time ($25 per GA tie-down, $180 per T-hangar, $450 per hangar) with a "🌙 Overnight rent" toast; new $2,500 T-hangar (14-night payback; the old $8,000 hangar now pays $450, 18 nights); Refuel button and first-customer toast show the fuel sale (+$120) and what the money was; Build sheet shows rent on each card with a "Best early buys" box that says a 2nd $18,000 fuel truck earns nothing by itself; Airport tab shows fuel sales and rent.
- **Polish:** tutorial titles fit one line ("Step 5/7 · Marshal it in"); "Airport level" and "Tutorial done" toasts take turns; no "Repairing 100%" flash.

# Meadowfield — update 8: a calmer first morning

- New airports start at 8:00 AM game time whatever the real clock says (no more midnight starts). Reopening a save mid-tutorial never fast-forwards the clock, and the daily goals don't start until the tutorial is done.
- The camera now pans to the inbound Cessna, then to the glowing tie-down. A "Walk there" button in the tip (and tapping the stand marker) walks you to the stand. Moving the camera yourself cancels the guide.
- The Runway tool is no longer locked once a runway exists: lengthen it or paint on it. Only a second, separate runway still waits for level 12.
- A stale "Repairing…" no longer hides the Marshal button.
- Stars hold near 3.0 through the first few flights instead of climbing during the tutorial.
- The Repair / Marshal buttons are two-line chips (action on top, price below) so $250 / $1,500 / $1,000 always show on a 390 px phone.
- Daily goals, notes and the radio/feed badges stay hidden until the tutorial is done.
- Copy: the level-3 unlock text no longer promises a fuel truck; the Build sheet marks an existing tower, shack and fuel pump as "✓ Owned"; radio calls use your airport's name.

# Meadowfield — update 7: a stricter start

- The tutorial can no longer be skipped, except with `?dev=1` (host only; a co-op guest can never skip).
- New airports start with only the fuel truck. Ops, bag, tug, plow and fire trucks are bought later from the Vehicles tab. Existing saves keep the vehicles they already have.
- New airports start with only the control tower, the run-down FBO shack and the rusty fuel pump (plus the dirt strip, taxiways and a few tie-downs so the first plane can park). No hangar or other buildings. Existing saves keep theirs.
- Plane patience is doubled for every class (GA 150 s, then they leave at 2×).
- Saved airports can be deleted from the title list or Settings (trash button, confirm dialog). If that airport is hosting co-op, hosting stops first. A guest cannot delete the host’s airport.

# Meadowfield — update 6: run-down start, test mode off

- **Test mode is gone for players.** Normal rules everywhere: costs, level unlocks, normal speed. Developer switch: add `?dev=1` to the URL to get the Test mode toggle and "New test airport" back. Old test airports switch to normal rules when opened (nothing is wiped; the level matches what is built and the wallet gets a comfortable budget).
- **New airports start run-down** (`js/sim/intro.js`): dirt strip with potholes, weeds and debris; worn FBO shack; rusty, broken fuel pump. Guided steps: fix 4 strip spots ($250 each), the FBO ($1,500), the pump ($1,000), then the first Cessna radios in, lands, you marshal it to the glowing tie-down, drive the fuel truck over and refuel, get paid, then build your first thing. "Skip tutorial" fixes everything for free. Build is locked until the first customer is paid. Shared in co-op: either player can repair.
- **Economy:** start $35,000; repairs $3,500 total; GA landing $40, parking $25, fuel $120 (+$20 marshal tip); GA every 90–160 s by day. No wages until you hire crew.
- **Night flashlights** for both players (shader uniforms `uLamp`, `uLampK`; free on Low graphics). Airport glow dots are smaller.
- **iOS audio:** the context is created/resumed on touchend/click/pointerup/keydown, on every tap while not running (covers 'interrupted'), silent buffer + looping silent `<audio>` (silent switch) + `navigator.audioSession.type = 'playback'`, suspend/resume on visibility change. `game.sound.level()` reads the output level for tests.

# Meadowfield — update 5: live two-player co-op

Added by Grok Bot (not Claude). **Keep these files when building the next update:** `js/net/coop.js`, `js/net/realtime.js`, the `replicaTick` / `vehicleAttached` exports at the end of `js/sim/sim.js`, and the co-op bits in `js/main.js` (`HostTransport`, `joinOnline`, `onNet`, `updateNetChip`), `js/game/ui.js` (`openPartner`, join button, settings "Two players") and `index.html` (`#netChip`, 6-char code box).

- **How it works:** Supabase Realtime **Broadcast** only (project epduruzlydtkfvyoridg, public publishable key, no tables). Channel `meadowfield:<ROOM>`; room = 5 chars, saved as `S.room` in the host's save so the same code/link works next time.
- **Host-authoritative:** the host phone runs the sim and keeps the save. The guest is a replica: it moves its own avatar/vehicle locally (`replicaTick`) and sends commands (`cmd` with seq, replayed on top of snapshots until acked). Host sends gzip snapshots (on change, else every 4 s) and 5 Hz motion (flights, vehicles, host avatar, events); both sides interpolate 300 ms behind.
- **Limits:** 2 players. The host must keep the app open (backgrounded host = airport paused for both). Guest's progress lives only in the host's save.
- Solo play never opens a network connection.

# Meadowfield — update 4 notes

## Part A: bug fixes (all 16 done)
1. **HiDPI taps:** pointers now map through the canvas's on-screen box. The render resolution is kept separate from input. Taps, drags, building and the joystick were tested at 1×, 1.875×, 2× and 3× on a phone and a 1920×1072 desktop.
2. **Head-on deadlocks:**
   - Single-lane taxiway stretches between junctions are now one-way at a time. A plane reserves its whole route before it moves.
   - Departures wait parked if the lane ahead has oncoming traffic, and at least one runway exit is always kept free for landing planes.
   - Auto-recovery: after about 30 s stuck, a plane tries another route. About 8 s later the FBO tug tows it to a free stand.
   - Soak test: 8 airports × 1 busy hour, with zero jams and zero overlaps.
3. **Stuck planes:** tapping a "stuck · tap" label, a toast or a feed entry opens Reroute / Send to stand / Tow clear.
4. **Night:** night is now dark. Taxiway, runway, threshold, end, approach and PAPI lights glow, signs are lit, and the weather chip shows a moon on clear nights.
5. **XP:** XP is earned only the first time a cell is paved, so Undo plus rebuild earns nothing. Repeated feed lines are deduplicated.
6. **Marshal:** the button marshals the plane at the stand you're standing at and shows its call sign.
7. **Movement:**
   - WASD and the arrow keys always move the avatar, and a quick key tap still takes a step.
   - The joystick reaches full speed from about half deflection.
   - Keyboard movement counts for the tutorial.
8. **Sheets:** the grey band behind sheets is gone.
9. **Panels:** tapping anywhere else closes an open panel.
10. **Undo:** an Undo that's blocked (for example, a plane on the runway) keeps its entry instead of losing it.
11. **Recap:** in Test mode, "While you were away" shows after any absence of 5 s or more. Short absences are simulated live, so planes keep their places. Normal play shows it after 1 minute or more.
12. **Airport name:** there's now an "Airport name" field on the create screen.
13. **Build ghost:**
    - Green and red ghosts show while dragging. On desktop the ghost also shows on hover.
    - A red tag gives the reason, for example "Runways can't sit side by side".
    - A green tag shows the length or block count.
14. **Wide runways:** a runway takes the width you paint, and the whole runway is resurfaced to match. Wide is about 1.45× Standard.
15. **Time button:** the time button reads "⏩ Time 1× / 10× / 60× / 360×".
16. **Graphics setting:** Low, Normal or Sharp, with Normal as the default. Low turns shadows off and lowers resolution. Every preset also caps the pixel count.

## Part B
- **B3 Bigger scale (done):**
  - The map grows from 9×6 to 15×10 parcels, extending west and north, so runways can be up to about 26,000 ft. That's room for an O'Hare-style layout with several parallel runways.
  - Aircraft are now 2/3 of their old size compared with everything else. This makes the grid, aprons, stands and terminals 1.5× roomier compared with the planes.
  - The camera now zooms out much further for a hub view.
  - Traffic spawns, holds and departs around your runways instead of the old map centre.
  - Old saves migrate automatically: land you own and pinned notes move to the new grid, and the layout stays unchanged.

## Deferred to update 5
- **B1:** run-down start and repair tutorial (dirt strip, run-down FBO, rusty pump, before and after visuals, guided first plane).
- **B2:** expandable terminals (upgrade in place from small to medium to large, plus wings, piers and concourses with more gates).
- **B4:** mowing and snow, cargo weight and balance, decorating, a growing town, events, seaplane, de-icing, café tips, co-op gifts.

Other notes:
- The service worker cache is now meadowfield-v4.
- (Old note, no longer true: test mode is **off** by default since update 6.)

---

# Meadowfield — prototype 3 (static build)

## What changed in Meadowfield 3
**You run the show**
- **New airports start with no crew.** You do the jobs yourselves:
  - Fuel truck: tap **Refuel**.
  - Baggage cart: tap **Load bags** (airliners).
  - Tug: tap **Push back** when the plane is ready.
  - On foot near a stand: tap **Marshal in** while a plane taxis in. Your avatar waves orange wands and you get a tip.
  - Fire truck: tap **Respond** to emergency landings.
  - Ops truck: fix lights, pick up debris, chase off birds.
- **Parked planes show what they need** with little bubbles: ⛽ 🧳 🚜. A plane that waits past its patience turns 😠, and its mood feeds the passenger-happiness part of the star rating. At 2× its patience it leaves anyway, unhappy.
- **Hiring.** The Crew tab hires one job at a time: Fueler, Baggage handler, Tug driver, Ops/maintenance, Tower controller, Snow crew, Fire & rescue. In career, hiring costs one day's wage up front. Crews then do that job automatically, including while you're both away.
- **Starter fleet:** ops truck, fuel truck, baggage cart and tug. Test mode (`?dev=1` only) also adds a plow and a fire truck.
- **Walking and driving are 1.2× faster.**
- **Daily goals** (🎯 button): three shared goals per day, e.g. "Fuel 5 planes yourself". Each one gives +40 XP, cash in career, and a happiness boost. Finishing all three adds +60 XP.

**Traffic control**
- **One aircraft per runway.** Landing, rollout, line-up, takeoff and crossing all hold the runway. Arrivals go around and departures wait at the hold-short line.
- **No pile-ups.** Planes reserve the taxiway junctions ahead of them, yield at junctions and keep their spacing. They never slide through each other any more.
- **Radio** (📻 button): planes holding short call "ready for departure" and you tap **Cleared for takeoff**. The tower answers for you after 25 s; a hired Tower controller answers instantly.
- **Stuck planes** get a 🚧 alert on the map and in the feed. Fix them by tapping the plane and choosing **Reroute** or **Send to a free stand**, or by driving the tug next to it and tapping **Tow**. If nobody helps, the pilots retry every so often and the FBO clears the jam after about 5 minutes.
- **Live traffic is about half of update 2.** It grows as you hire crew. A Quiet / Normal / Busy setting is in Settings (dev Test mode).

**Widths and connections**
- **Narrow, Standard or Wide** runways and taxiways, picked in the build bar. You can see the difference on the ground.
  - Small planes use anything.
  - Turboprops need standard pavement.
  - Jets need a wide runway.
  - Widebodies need wide taxiways the whole way to the stand.
  - Otherwise a plane picks another runway or diverts, and the feed explains why (e.g. "Twinjet 320 needs a wide runway").
- **Taxiways connect to a terminal apron lane or a stand on any edge,** both ends and the sides. Green dots show the connection points while you build taxiways.
- **Stands are drive-through.** A plane can come in one side and leave the other. Leaving straight ahead needs no pushback.

**Signs, markings, lights**
- **Hold-short lines at every taxiway/runway junction** (2 dashed + 2 solid, solid on the taxiway side). Planes stop there before entering.
- **Signs:** a red runway sign (e.g. 27-09, laid out the real way), a black/yellow location sign, and yellow direction signs where taxiways branch. Taxiways are named A, B, C… automatically.
- **Lights:** blue taxiway edges, white runway edges, green thresholds, red runway ends, approach light bars, and PAPI on every runway end. Lights stay visible in fog and at night.
- **A rotating green/white beacon** on the tower. The windsock is still there.

**Sound** (Settings → Sound, with mute and separate Music / Aircraft volume)
- Quiet, relaxing generated background music.
- Aircraft engine sound only near planes, louder the closer you are. Small planes buzz; jets have a soft whine.

**Content added this round**
- **Runway hazards:** debris and birds close a runway until the ops truck clears them. They also clear on their own after a while.
- **Sunrise runway inspection:** drive the ops truck along a runway to inspect it.
- **Named pilots** with moods who come back more often when they're treated well. There are small stories too (a student's first solo, a proposal flight).
- **Special flights:** VIP jets (+$5,000, impatient) and medevac flights (+$1,500, quick turn).
- **Emergency landings** that need the fire truck within 90 s.
- **A "letter" from your partner** in the "While you were away" recap.

**Deferred to later rounds**
- Mowing grass
- Cargo weight & balance
- Decorating the terminal/lounge and a crew room/house
- More outfits
- City growth, roads, parking and shuttle bus
- Noise complaints
- Zoning land
- Airshow, pancake fly-in and Santa flight
- Seaplane, helipad and blimp
- De-icing gameplay
- Café tips
- Gifts between players

Live two-phone sync still needs the server build.

**Saves:** older airports open fine. They keep any crew they already had, gain a tug and a baggage cart, and their pavement gets hold lines and signs. The offline cache is bumped to `meadowfield-v3`.


## What changed in Meadowfield 2
- **Walking is 1.5× faster** with the stick and with tap-to-walk. Vehicles are unchanged.
- **Runways, taxiways and stands are now grid blocks.** One block is 250 ft. A faint grid shows while you build.
  - Tap a square to place one block. Slide your finger along a row to paint a straight line of blocks. A green, amber or red ghost shows what will happen, and lifting your finger places them.
  - Long-press a placed block to pick it up, then drag it somewhere else. **Remove** clears one block with a tap, or a whole row with a slide.
  - **Undo** takes back the last placement, move or removal.
  - Two fingers still pan and zoom.
- **Runways need 5 or more blocks in a straight row (1,250 ft).** Shorter rows are marked "Too short". In build mode, each runway shows its designator, length and any ILS. In normal play, tapping a runway shows its label for a few seconds.
- **Blocks connect on their own.** Runway markings and lights, yellow taxi lines and stand markings appear automatically. Taxiway blocks join neighbouring taxiways, runways and terminal apron lanes. A stand connects through a taxiway block next to the middle of one of its sides.
- **Stand sizes:** a GA tie-down is 1×1 blocks, a ramp stand is 2×2, and a jet stand is 3×3.
- **Prices:** runway blocks cost $1,000, taxiway blocks $600, and stands keep their old prices.
- **Overlap rules.** A bad spot shows a red ghost and won't build:
  - no two blocks on the same square
  - no runways side by side (leave at least one square between)
  - a stand can't touch a runway (put a taxiway between)
  - runways keep clearance from buildings and terminal aprons
  - terminals can't put their gates or apron lane on top of blocks or too close to a runway

  Taxiways are allowed to touch anything; that's how things connect.
- **Parallel runways get real designators.** Two parallel runways become L and R (27L/27R, with the opposite ends mirrored as 09R/09L), and three become L, C and R. Order is left to right as seen from the approach end. The letter is painted on the runway under the number, and it shows in labels, the feed, the weather sheet's runway status and the hold or divert messages. The grid only allows E–W (09/27) and N–S (18/36) runways.
- **Buildings snap to the same grid** in 90° turns. Terminals line their apron lane up with a row of squares, so a taxiway block placed next to the lane connects.
- **Desktop controls:**
  - mouse wheel: zoom
  - right- or middle-drag: pan
  - **Q / E:** rotate the view
  - **F or Space:** Drive/Exit and other actions (this used to be E)
  - **R:** rotate a building ghost
  - WASD / arrow keys: walk
  - B: build tray
  - Esc: close
- **Old saves convert themselves.** When a prototype-1 airport is opened, its drawn runways, taxiways and stands are turned into blocks, ILS settings are kept, and the feed says so. Diagonal paths become staircases of blocks. The offline cache version is bumped to `meadowfield-v2`, so phones pick up the new files.


A cozy co-op airport on the grass edge of Bellwater. This build is a plain static folder with no build step. Upload the whole folder (with `index.html` at the root) to Netlify, either by drag-and-drop or by connecting a repo. Nothing loads from a CDN, so it also works offline after the first visit.

**Run locally:** in this folder, run `python3 -m http.server 8000`, then open http://localhost:8000. Opening `index.html` directly as a file won't work, because browsers block ES modules from `file://`.

## Update 14: playtest fixes (tug, connector, wording, storm prep, look editor, second airline, co-op presence, ILS payoff)
- **Visit 2 tug.** The crew beat now has a tug step (4 steps: cart + handler, fueler, tug, watch). Your first Pushback tug is a used one for **$5,000** (`TUG_FIRST`, the second costs $12,000), so it fits right after the baggage cart. If you can't afford it yet the beat skips ahead and the airline lends you a tug after ~20 s (also for the first three visits after the beat), instead of the plane waiting minutes.
- **Lay connector** is idempotent: the command is a no-op if the gates are already linked (or it just laid a connector), and the button disables itself after a success.
- **"1 day / 2 days left of fall"** now pluralizes off the number it shows.
- **Storm prep** points at the $20,000 Fire Station (counts as cover) with the fire truck as the alternative, and the Build tab highlights that card.
- **Look editor** is compact and tabbed (Hair, Skin, Clothes, Hat) so it fits 390x844 on the create screen. The hat has its own colour swatches; hard hats start yellow. Update-13 looks keep their old hat colour.
- **Second airline.** Lakeshore Air (and every later airline) only calls after Prairie Hop has 3+ on-time visits (`SECOND_AIRLINE_VISITS`), after a radio heads-up, and never while another offer is waiting.
- **Co-op presence.** A line under the top chips says what your partner is doing ("Adrian is fueling PH 786…", worked out from replicated state, `js/sim/presence.js`). When the host goes offline or into the background the guest gets a "Field paused" card, an "offline" partner badge, and different wording for a closed app vs a backgrounded one.
- **ILS payoff.** When fog is in the forecast at Lv8+, a short beat: save up ($25,000) -> install -> "stays open in fog", with a $2,000 + 60 XP reward on the first fog landing. The weather checklist shows the save-up and the ILS card is highlighted.

## Update 13: weather and seasons prep, and character customization
- **Prep loop.** The forecast and the calendar now tell you what to get ready for. Fog ahead says you need an ILS (Lv8), low clouds say PAPI + approach lights (Lv3), snow (or the last 2.5 days of fall) says buy a snowplow and hire a snow crew, and a storm with airlines signed says fire and rescue cover (Lv5). Each nudge shows once as a toast and in the activity feed, and the weather sheet has a **Get ready** checklist (tap a nudge's button to jump to Build, Vehicles or Crew; it ticks green when you are ready). Logic is in `js/sim/prep.js`, so it works offline and for both co-op players.
- **First frost / first storm.** The first snow and the first storm each play a short story beat. If you were ready (plow + snow crew, or fire cover at Lv5+) you get a small reward (`PREP` in `data.js`: $600 + 30 XP, $500 + 25 XP); if not, you get a tip. Not in Test mode or during the tutorial.
- **Seasons you can see.** Grass, crops and tree leaves tint by season: fresh green in spring, deep green in summer, gold with soft rusty drifts in fall, pale and frosty in winter (snow cover still comes from snow weather). It is one shader uniform (`uSeason`), blended over the last 20% of each season, so it costs nothing extra on Low graphics.
- **Character customization.** Hair style (6) and colour (10), skin tone (7), shirt (10) and pants (8) colours, a hat (none, cap, beanie, hard hat) and a hi-vis vest, with a live preview. It is on the create screen (and the join screen) and in **Settings > My look** (also the tap on your portrait). The look is saved with the player (`players.A/B.av`) and remembered on this phone (`mf:meta.av`). In co-op the guest's look rides along with `hello`, later edits go through the `avatar` command, and the host's snapshot carries both looks, so each player sees the other's portrait and 3D avatar. Old saves get a look close to the original until you change it. Level outfits (hi-vis, field, manager...) still override the shirt colour.
- **Developer (`?dev=1`):** the weather sheet has *Jump to Winter/Spring/Summer/Fall* and *Late fall* buttons (the `devSeason` command).

## How to play
- **Start:** type your name and tap **Create an airport**. You get a 4-letter code. **Test mode is OFF** (since update 6): career rules, with costs, level unlocks and normal speed. Add `?dev=1` to the URL for the Test mode toggle.
- **Walk:** drag the stick (bottom-left), or tap the grass. Keyboard: WASD or the arrow keys. F or Space is Drive/Exit, and Q/E rotate the view.
- **Camera:** drag with one finger to pan and pinch to zoom. ⟲ ⟳ rotate the view, and ◎ re-centers on you.
- **Drive:** walk up to a truck, tap **Drive**, steer with the stick, and tap **Exit** to get out. Trucks are slower on grass than on pavement.
  - Fuel truck: park beside a plane that needs fuel and tap **Refuel**.
  - Ops truck: drive to the orange cone and tap **Fix lights**.
  - Snowplow: clears runway snow as you drive over it.
- **Build:** tap the blue hammer.
  - Runway, taxiway and stands: tap a grid square, slide to paint a row, or long-press a block to move it. Two fingers move the map while you build.
  - Buildings: drag the ghost into place, tap **Rotate**, then **Place**. They snap to the grid.
  - ILS: tap near a runway end.
  - Remove: tap the thing to remove.
  - **Undo** takes back your last build.
  - Other tabs in the tray: **Land, Vehicles, Crew, Airlines, Airport stats**.
- **Terminals** come with gates and an apron lane. Draw a taxiway from the lane to your field, or planes can't reach the gates. Unconnected stands show "⚠ No taxi route".
- **Notes:** tap the speech bubble. Notes can be pinned to a building, vehicle, runway or parcel. Pinned notes show 💬 on the map.
- **Feed:** tap the ☰ button. The red badge counts important events.
- **Weather:** tap the weather chip for runway status and the 12-hour forecast. With `?dev=1` (Test mode) the same sheet can set the weather, speed time up (×1/10/60/360) and skip ahead +1h / +6h.
- **Settings (⚙️):**
  - Test mode toggle (career rules)
  - Alert level
  - Shadows and sharpness
  - **Play as partner**
  - Your airports, and **Start fresh career airport**
  - Export/Import an airport
  - Replay the tutorial

## What works
- An isometric 3D airport in the concept-art palette:
  - gold coin bar, purple star bar, round portraits, notes bubble, blue hammer
  - day/night in Central time
  - shadows, waterfront skyline, farms, for-sale signs, highway traffic
- The starter field: a 3,500 ft runway, tower, Pilot Shack, hangar, fuel pump, 3 tie-downs, a ramp stand, and the ops, fuel, plow and baggage vehicles.
- Walking (stick and tap-to-walk) and arcade driving of 8 vehicle types. Crews drive any vehicle a player isn't using.
- Free-form building:
  - runways (heading + length, with painted numbers)
  - taxiways, GA, ramp and jet stands
  - all 5 terminal tiers, hangar, tower, fuel pump, fuel farm, fire station
  - ILS per runway end, land parcels, remove, undo
- AI traffic:
  - GA planes, turboprops, jets and widebodies arrive, land into the wind, roll out to an exit, and taxi on *your* pavement graph to a free stand.
  - They then get fuel and bags, push back, taxi out, wait for the runway, and take off.
  - With no route they hold in the air and the feed explains why, then divert.
  - Head-on and queued taxiing causes visible jams, reported in the feed.
- Weather every 4 hours with a 12-hour forecast, plus seasons:
  - **Fog / low cloud closes runway ends without an ILS.**
  - Storms bring ground stops.
  - Crosswinds close badly aligned runways.
  - Snow builds up on runways until a plow clears it.
  - Rain slows taxiing.
- Economy and progression:
  - shared wallet, fees, fuel sales, hangar rent, crew wages
  - XP and levels 1–24 using the brief's tables
  - star rating from on-time, happiness, safety and contracts
  - airline contracts with satisfaction meters
  - runway-light breakdowns and repairs
- **Keeps running while away:** the game saves on every change and every 5 seconds. On return it fast-forwards the real elapsed time (up to 30 days) and shows a **"While you were away"** recap. Fairness rule: nothing gets wiped. Crews keep plowing and fixing.
- **Test mode is off by default** (since update 6; it only exists behind `?dev=1`). Turning it off keeps everything built, sets the level to match your biggest building, ILS or runway, and gives you a comfortable budget. A fresh career airport starts at level 1 with $35,000.
- A 5-step skippable tutorial: walk, build, drive, refuel a GA arrival, leave a note.
- Works in portrait and landscape, touch only. It installs as a home-screen app (PWA).

## What's stubbed (honest list)
- **Two phones live together: not yet.** This needs the 24/7 server, which a static Netlify site can't run. What is real today:
  - the 4-letter code and the two player slots
  - the shared wallet, feed and notes
  - "while you were away" for each player
  - avatars leave and vehicles are released when you close the app

  To try co-op now:
  - **Settings → Play as partner** hands this phone to your partner. They get their own avatar and a recap of what changed.
  - **Settings → Export/Import** copies an airport to another phone. That copy doesn't stay in sync.
  - Joining a code that isn't on this phone explains this.
- **Seeing each other move in real time.** This comes with the server.
- **Phone push notifications.** For now there are in-app alerts plus the return recap.
- The sim is already split out for the server: `js/sim/*` has no DOM or rendering code, the UI talks only to `js/net/local.js`, and `js/net/remote.js` documents the WebSocket protocol.

## Mapping to the brief's "done when"
| # | Status |
|---|---|
| 1 Two phones join with a code | **Partial**: code + slots + same-phone/transfer; live join needs server |
| 2 Walk + see each other | **Partial**: walking works; seeing partner live needs server (hot-seat shows both avatars' slots) |
| 3 Drive, two drivers, release on disconnect | **Done** (release on app close; two simultaneous drivers needs server) |
| 4 Build runway/taxiway/terminal on owned land | **Done** |
| 5 Planes land/taxi/park/depart, jams, "no path" | **Done** |
| 6 Wallet/feed/notes sync + survive refresh | **Done** on one phone (survive refresh/rejoin); cross-phone sync needs server |
| 7 Weather cycle + speed-up + fog/ILS effect | **Done** |
| 8 Test mode toggle (dev only), conversion, fresh career | **Done** (test mode is off by default since update 6) |
| 9 Concept-art look | **Done** (placeholder-but-pretty models) |
| 10 Sim continues while away + recap | **Done** (offline catch-up on return) |
| 11 Touch-only iOS Safari / Android Chrome | Built for it; tested in headless Chromium at phone size, **not yet on real devices** |
| 12 Skippable tutorial | **Done** |

## Known rough edges
- The 3D engine is a small built-in WebGL2 renderer, not Three.js, because the Three.js CDN was blocked in my sandbox. It needs iOS 15+ or a current Android Chrome.
- Planes don't steer around each other in the air. On the ground, a plane stuck in a jam for about 30 seconds slides through the other plane so the airport never deadlocks.
- Buildings block walking and driving, but planes and vehicles pass through each other.
- If you remove pavement under a taxiing plane, it tries to reroute. If it can't, it quietly leaves.
- Runway numbers are simple painted segments. Grid runways can only face E–W or N–S.
- Phone performance is untested. If it stutters, turn off **Shadows** or **Sharp** in Settings.

## Balance notes (first pass, all in `js/sim/data.js`)
- Live play: a GA arrival about every 55–95 seconds, and each signed airline about every 2–3 minutes. Offline is quieter: 2.5 GA per hour by day and 1.5 airline flights per hour by day per contract.
- Offline XP adds up fast once several airlines are signed. A 3-day test with 6 contracts gave about 8,000 XP. In career that's slower because contracts must be accepted and gated by level.
- The GA landing fee is $25, fuel adds $80, and parking $15. That makes early career income slow while crew pay runs about $340/day for 4 crews. It probably needs a small boost.
- Fog with no ILS diverts everyone after about 3 minutes of holding. The ILS unlocks at level 8 in career, so early career fog days really hurt. Consider allowing GA in light fog.


---
# Meadowfield — update 15: night light, cozy events, a growing Bellwater

Test mode is **off by default** and has been since update 6; it is only reachable with `?dev=1`. Older notes above that say otherwise are out of date.

- **Dusk, dawn and night.** Dusk and dawn are warmer: a twilight factor (`twilight()` in `sim/weather.js`, strongest as the sun meets the horizon) warms the sun, the ambient light and the sky, plus one golden colour multiply in the shader (`uDusk`). The flashlight is a bit bigger (pool radius 10 → 14, held further ahead). Taxiway, apron and runway edges have pale lines that glow faintly after dark, next to the blue and white edge lights. Blue-ish glass with a little glow (cabin, tower cab, terminal curtain wall, house windows, city towers) turns warm yellow at night. All of it is shader maths or a few thin strips, so Low graphics costs the same as before.
- **Cozy events** (`sim/cozy.js`, constants in `COZY`). After about 30 minutes of play, in fine weather and daylight, one small event at a time: a **Saturday fly-in** (3 GA planes, $60 tip each, $250 + 30 XP if all park), a **banner tow** (a plane trailing a banner, $150 + 25 XP), a **pancake breakfast** on a morning (4 donations of $40, then $150 + 20 XP). They never cost anything, and they begin before the first edge-light failure or other hazard (those wait for the first event, for at most 7 minutes). Not in Test mode or the tutorial.
- **Bellwater grows** with the airport: Lv10 a waterfront row of mid-rises and more town lots, Lv15 a taller downtown layer, Lv20 skyscrapers and the last infill (`skylineTier()`; a feed line announces each step). Low graphics stops at the first step.
- **Readable alerts.** Toasts and the coach card have a stronger edge and darker text, and a white and dark ring in fog, dusk and night.
- **ILS price is per runway end.** The fog tip, the build card and the ILS beat all say so ("$25,000 per runway end; RWY 27 needs its own later").
- **Host away, hardened.** An away host sends no motion or snapshots, so the guest stays paused (an in-flight motion message cannot clear the pause; the host sends `resume` when it is back). The pause card sits above the join recap. "No taxi route" goes away once the connector says Connected.
- **Nits.** "Buy a used pushback tug"; the wallet is kept in whole cents; this README.
- Service worker cache: `meadowfield-v15`.

---
# Meadowfield — update 16: mellow sound, vehicle and work sounds, no starter tower, icon build tray

- **Music**: slower, lower and about 7 dB quieter. Soft sine pads on low major-7th chords with a few warm low notes; nothing above ~400 Hz, no plucks.
- **No dings**: every toast and UI cue (`Sound.cue`: toast, ok, level, bad) is now a soft, low tone (110–220 Hz), rate-limited.
- **Plane sounds are untouched**: `setupEngines()`, `update()` and the aircraft bus level are byte-identical to update 15. All new sounds run on a separate `fxBus` (Settings → "Vehicles & work" slider) so they never change the plane mix.
- **Vehicles**: getting in plays a door open/close and an engine start that settles into a soft idle hum (pitch rises a little with speed, different per vehicle). It stops, with a door sound, on exit.
- **Work sounds**: hammer knocks and saw strokes play while building, repairing and storm/weather prep (ILS, PAPI, paving, fire station) are happening, and stop when the work is done. The tutorial repair follows its real timer.
- **No control tower at the start**: a new field has only the Pilot Shack and fuel pump. The Control Tower is a Lv2 build ($9,000) and is needed to hire a Tower controller. Saves that already have a tower keep it. Without a tower, departures are still cleared after 25 s (the radio sheet says "Field radio").
- **Icon build tray**: each card is just an icon and its price. Locked = greyed icon with a lock and the level in a corner pip; owned = green tick; the tutorial/prep highlight is the pulsing amber ring. Tabs are icons. Press and hold a card (or tap its small **i**) for the description popup; the "i" in the tray header holds the how-to-build help and the early-buys tips.
- Settings footer: "Meadowfield update 16". Service worker cache: `meadowfield-v16`.

---
# Meadowfield — update 17: roads, parking and people

- **Hwy 9** (`sim/landside.js`, constants in `LANDSIDE` in `sim/data.js`): an east–west highway on grid row `S.ls.hwy` (row 7, z 70–80, on a new field). It runs along the north edge of the starter land and joins the existing east highway. The shore road is beyond the runway and six unowned parcels, so a road from there would not be reachable early. Buildings and blocks can't sit on it.
- **Roads** (🛣️ Lv1, $300 a square) use the existing block/slide builder. Travelers reach a terminal when a chain of road squares connects Hwy 9 to the terminal's landside curb. With no connection, only ~15% of an airline's travelers arrive (taxis and walk-ins). Roads and lots must stay a square away from runways, taxiways and stands.
- **Parking lots** (🚗 Lv5, $4,000, 2×2, 12 spaces) beside a connected road. Each airline flight sends 6 car parties. Each one parks if a space is free (paid parking is $15 a car, shown as "Paid parking" in Airport → Ground access) and stays 5–12 minutes. If the lots are full, only 40% get dropped off. The share that makes it sets how many board and the passenger fee. The first coached flight is exempt. Offline catch-up uses the same expected share.
- **People**: cars drive in from the highway along the roads into a space, and their passengers walk to the terminal. At remote stands, airliner passengers deplane and walk to the terminal, then a new group (sized by the bookings that made it) walks out to board. GA planes: the pilot gets out, passengers walk around the nose, shake hands, then head to the Pilot Shack.
- **Phone budget** (`render/people.js`): at most 32 walkers and 14 moving cars (Low: 10 and 5, no handshake arms, no return walks). Parked cars are one merged mesh, rebuilt at most twice a second. Meshes are shared through the world cache.
- **Co-op**: cosmetic and host-authoritative. Cars and walkers are derived from the synced `S.ls.cars` list and the flight's `parkT`/`boardN` plus sim time, so both phones show the same scene.
- **Old saves**: on load, an airline terminal gets a free short road to Hwy 9 and a small free lot, with a feed note. If no route fits, the save keeps full flow (`legacy`) until a road is built. Nothing is removed. The highway picks the first clear row near the starter land.
- **Gentle coaching**: one card at a time (build a road → build a lot → the lot is full), only after the tutorial and early beats are done, with Later / Show me / Build buttons.
- Settings footer: "Meadowfield update 17". Service worker cache: `meadowfield-v17`.

---
# Meadowfield — update 18: names back on the build cards

- **Build cards show their text again.** Each card has the icon, the name, a short one-line description, and the price. The lock and level badge, the owned tick and the tutorial highlight ring are unchanged.
- **The long how-to and “Best early buys” text** stay hidden behind the header **i**, which is the only tray text Adrian wanted gone. Long-press a card, or tap its small **i**, for the full description (same popup as update 16).
- **Tabs** are an icon plus a short label (Build, Land, Vehicles, Crew, Airlines, Airport) so they stay readable.
- Settings footer: "Meadowfield update 18". Service worker cache: `meadowfield-v18`.

---

## Update 19: terminals and going inside

- **Walk inside.** Walk your avatar into a terminal door (or tap the terminal → **🚪 Go inside**, or the **Go inside** button at a door) and the view switches to the interior. Walk back out through any door (front door to the field, gate doors to the apron), or tap **🚪 Outside**. In co-op your partner shows inside too, and the presence line says who's inside.
- **The interior matches the terminal.** The Pilot Shack is a small lobby with a counter, seats, restrooms, vending and a departures board. A Regional Terminal and up add check-in counters, self check-in kiosks, a security checkpoint, gate seating at each gate door, baggage claim and a cafe; Commuter adds a shop, Mainline a food court, and the International Hub duty free.
- **Build and decorate inside.** The hammer opens on a new **🛋️ Inside** tab while you're inside: bench seats, plants, vending, art, coffee cart, kiosks, info desk, newsstand, shop, food court and duty free, each with its price and level/terminal-size unlock. Cards keep the update 18 style (name, short line, price, lock pip, i/long-press). Tap the floor to move the ghost, Rotate, Place; **Remove** gives half back. Shops and food earn a little per traveler (shown under **🛍️ Shops inside so far** in the Airport tab).
- **A living interior.** Arriving airline passengers walk from the gate past security to baggage claim and out the front; departing ones come in from the curb, check in, go through security, wait at the gate and board on the same clock as outside. GA visitors stop at the FBO counter. Hire **Check-in agents** and **Security screeners** (Crew tab) and they stand at their posts; each staffed post lifts shop spend a little.
- **Quick tasks.** Now and then a kiosk breaks, a restroom goes out of order, the cafe runs out, or a passenger gets lost. A **🔧 job inside** tag shows over the terminal; walk up and tap the action (+10–15 XP). Crew sort out old ones after a couple of minutes.
- The field sim keeps running while you're inside; the interior reuses the walker pools with the same caps (Low graphics: fewer people). Old saves get a default interior for every terminal.
- Settings footer: "Meadowfield update 19". Service worker cache: `meadowfield-v19`.

---

## Update 20: easier building, hands-on fueling, new sounds, and a scale pass

- **Hammer on the right.** The blue build hammer now sits at the bottom right. The action buttons stack above it, and the joystick stays at the bottom left.
- **A calmer build menu.** The Build tab shows one category at a time: Paving, Stands, Terminals, Buildings and Nav aids. Category tabs are big (44 px), cards are larger with more space between them, and each card keeps its name, short line and price. Remove is its own row at the bottom. The Inside tab works the same way, with Decor, Shops and Service categories. A tutorial hint opens the right category for you.
- **Point-to-point roads, taxiways and runways.** Tap once to set the start. Dragging with one finger only moves the map: it never draws or places anything, for any build tool. A live line and its cost follow the crosshair (or your mouse) from the start point. Tap again to set the end. Taps near a valid connection snap to it: existing roads, Hwy 9, parking lots and terminal fronts for roads; taxiways, runways, stands and apron lanes for taxiways; and runway ends or taxiways for runways. Green dots show where a connection is possible. Tap **Confirm** to build, or **Cancel** to step back. After you confirm, the end becomes the next start, so you can keep going until you tap **Done**. Stands and lots still place with a single tap.
- **Fueling takes about 3 seconds and can't be skipped.** The avatar climbs out of the truck, raises the hose to the wing (with a gold nozzle and a sagging hose from the truck reel), and the pump hums while a small ring fills over the wing. Then the avatar unhooks, and only then is the fuel applied and paid. Exit and Refuel are locked while this runs. The job is host-authoritative, so co-op partners see the same steps. The tutorial waits for the fueling to finish.
- **No background music.** The music, its Settings slider and the whole music code path are gone. The iOS audio unlock never depended on music and still works.
- **Believable vehicle engines.** Each engine layers a sawtooth, a square and a sub-octave in the 40–80 Hz range, adds filtered noise, a firing-pulse tremolo and a slightly uneven idle, and cranks over on start. Pitch, brightness and volume rise with speed. Each vehicle type has its own base pitch, and all of it sits under **Vehicles & work**.
- **Very faint footsteps.** Each foot fall makes a soft crunch on grass and gravel or a low heel tap on paving and terminal floors, with slight variation each time. There are no footsteps while driving, and they play under Vehicles & work.
- **Scale pass.** People are about 1.6 units tall, roughly 1/5 of a Cessna's wingspan. Airliners grew toward their real size next to the Cessna while still fitting their stands and gate spacing: Cessna ~8, turboprop ~15.6, twinjet ~21.6 and widebody ~29.5 units of span. The sim's spacing and hit radii follow the new sizes. Runways are wider (narrow 11, standard 14, wide 18 units) and taxiways are half the runway width (5.5, 7, 9). Markings, edge and threshold lights, approach lights and the PAPI scale with each runway's width. Runway lengths, feet, caps (4,500 ft at Lv1–3) and costs are unchanged, and every save re-derives its runways and taxiways on load. The default view is closer (zoom 24, was 40), and building returns to your view when you're done.
- **Quieter labels.** In-world tags are smaller and softer. Name tags and crew chips show only when you're zoomed in, and need badges show at mid zoom or on the plane you tapped. Alerts and tap-to-act chips always show and keep a finger-sized hit area.
- Settings footer: "Meadowfield update 20". Service worker cache: `meadowfield-v20`.

---

## Update 21: quieter footsteps and engines

- **Engines and footsteps are about half as loud** as they were in update 20, at the same default **Vehicles & work** slider setting. Footsteps should be barely audible. The engine still rumbles and still rises with speed; only the volume came down.
- Plane sounds, fueling, work sounds (hammer and saw), door thuds and the iOS audio unlock are unchanged.
- Settings footer: "Meadowfield update 21". Service worker cache: `meadowfield-v21`.

---

## Update 23, part 1 (v23a): clean base without the flyable Cessna

- Built on the v21b hotfix (quieter vehicle engines). The update 22 flyable flight-school Cessna is not part of this build.
- Saves made by update 22 load cleanly: a player who was mid-flight is put back on foot beside the old trainer spot (or the FBO), and the v22-only save fields are removed (`players.A/B.fly`, `trainer`, `logbook`, `flightLog`; feed lines about flights become plain notes; the `fly` / `flight school` income keys are dropped). The live traffic list `flights` is kept.
- Settings footer: "Meadowfield update 23a". Service worker cache: `meadowfield-v23a`.
