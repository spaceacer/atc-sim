# Changelog

The project uses [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`.
MAJOR for breaking changes or major releases, MINOR for new features, PATCH
for bug fixes and small corrections. The version lives in `src/version.ts`;
`npm test` checks that every other place states the same one.

While the major version is 0, a minor release may also change behaviour that
saved sessions or trained agents rely on; such changes are listed under
**Changed**.

## 0.28.1 - 2026-12-17

### Fixed
- **Aircraft no longer fly routes nobody cleared.** At the US airports, arrivals came in
  already flying their STAR and departures flew their SID after takeoff, even with Auto
  off. Now an arrival keeps its entry heading (along the STAR) and a departure flies runway
  heading until the controller clears it. The procedure each one expects is on its strip
  ("exp TOPGN2") and in the arrival message ("expecting the TOPGN2 arrival"); `C TOPGN2`
  clears it. With Auto on, Auto gives that clearance itself, so Auto plays as before.

## 0.28.0 - 2026-12-17

### Changed
- **Menu bar on top.** Menu, Save, Settings, Path, Auto (and Dev) sit in a bar along the
  top of the game, with the score and Restart at its right end, instead of a rail on the
  left. The scope gets the full width and height left, so the map is larger.
- **Messages in a fixed box** at the bottom of the panel, about five messages tall, newest
  on top; older ones scroll. The strips above it scroll on their own, and the command line
  under the scope is always in view.
- **Cleaner scope.** Published procedure tracks are no longer drawn (the selected
  aircraft still shows its route and restrictions; the "Published procedures" setting is
  gone). Fix names are smaller and never overlap another name, a fix, a runway or a runway
  number: a name with no free spot is left out. Runways and their numbers are drawn on
  top of everything else; numbers of parallel runways stand in a column in runway order.
  The extended centrelines are fainter and drawn under everything else.
- **Less text.** The menu's airport header shows only the runways and elevation (as chips);
  the session line shows only the airport, with position, difficulty and traffic in its
  tooltip. No more text joined by dots.

## 0.27.0 - 2026-12-17

### Added
- **15 US airports with their published procedures** (approach radar): Atlanta (KATL),
  Denver (KDEN), New York JFK (KJFK), LaGuardia (KLGA), San Francisco (KSFO), Los Angeles
  (KLAX), Boston (KBOS), Seattle (KSEA), Las Vegas (KLAS), Washington National (KDCA),
  Honolulu (PHNL), San Diego (KSAN), Vail/Eagle County (KEGE, a 6,547 ft mountain field),
  San Juan (TJSJ) and Anchorage (PANC). They are listed under their own heading in the
  airport menu.
- **FAA coded procedure data.** Runways, fixes, STARs, SIDs, instrument approaches and
  holds come from the FAA CIFP (ARINC 424-18, public domain), cycle 2612 (effective
  26 Nov to 24 Dec 2026). `tools/cifp/arinc424.ts` reads the records, `npm run cifp`
  extracts an airport into `src/data/procedures/faa/`, and
  `src/data/procedures/build.ts` builds the map: true runway headings with displaced
  thresholds, every procedure variant in published order cut to the airspace, with its
  altitude windows and speed limits. Only two kinds of point are generated: exit gates
  where a SID leaves the airspace and STAR entry points; neither takes a made-up fix name.
- **Flying procedures.** Arrivals appear on a STAR where it enters the airspace and fly it;
  departures get a SID for their runway, with their exit gate on it. New commands:
  `C <procedure>` (`C SERFR4`, `C TRUKN2`, `C I28L`), `DV` / `CV` (descend or climb via the
  published restrictions). A heading leaves the procedure; direct to a fix on it resumes
  it after that fix. `H <fix>` at a fix with a published hold flies it as published
  (inbound course, turns, leg time). `L`/`I` for an aircraft flying an approach's fixes
  clears it via them and it captures the final on the centreline.
- **Scope:** the procedures for the runways in use are drawn faintly (SIDs dashed); the
  selected aircraft shows its route with the restrictions at each fix. Fixes off those
  procedures are small unnamed dots. Setting "Published procedures" turns the tracks off.
  Strips show the procedure (for example "SERFR4 DV").

### Changed
- Runways can have a displaced landing threshold (`displacedM`) and a named approach type
  (`approachLabel`); landing checks and the glidepath use the landing threshold.
- Auto's stack floor is at least the field elevation rounded down to 1,000 ft (needed at
  Eagle County; unchanged at the existing maps).
- Existing maps (VABB, VOBL, XDEM) are unchanged: same traffic and same replays.

## 0.26.0 - 2026-12-09

### Fixed
- **Auto no longer sends arrivals across the airfield.** An arrival that came in on the far
  side of the field from the hold used to fly straight over the field and the departure
  paths to reach it. It now passes the field 12 nm to the side, and crosses the extended
  centreline beyond the hold. In test runs (3 airports x 6 seeds) arrivals passing within
  5 nm of the field off the final went from 26 of 186 to 0 of 185.
- **Auto no longer joins final close to the runway.** The hold pattern could swing far to
  the side, and the release heading (at most 30 degrees to the runway) then met the
  centreline almost at the threshold, so the aircraft cut across the field and often went
  around. An aircraft is now released only when its join will meet the centreline at least
  8 nm out. The hold is now 20 nm out and 3.5 nm to the side. Go-arounds fell to about 0 to
  0.1 an hour (they were 0.4 to 1.0).
- **Fewer and smaller climbs for arrivals.** A new arrival below the top of the stack now
  takes the highest free level at or below its own altitude when that only overtakes
  aircraft that have not already been overtaken once (setting "Times one aircraft may be
  overtaken"). Otherwise it still climbs to the top, now at most about 2,000 ft. The old
  climbs to 8,000 ft and more no longer happen.
- **Runway changes:** after the runway in use changes, Auto releases no arrival and clears
  no departure until the aircraft still landing on the old runway are down (these made
  head-on conflicts), and holders at the old hold fly to the new one. Separation losses in
  the wind-shift test fell from 2.9 to 0.1 an hour.
- **Switching Auto on with traffic already airborne:** each arrival keeps the level nearest
  its own altitude, and two arrivals at the same altitude no longer wait on each other
  forever (the one going higher climbs first).

### Added
- **`npm run edge`** runs Auto through edge cases on all three airports: switched off and
  on again, a wind shift that changes the runway, the player taking aircraft, busy traffic.
  `npm run auto` also prints climbs given to arrivals, holding times and fairness.

Benchmark (normal traffic, 10 one-hour runs per airport): about 7 to 7.6 landings and 17 to
18.5 departures an hour, separation losses 0 to 0.1 an hour (were 0.2 to 0.6).

## 0.25.1 - 2026-12-09

### Fixed
- **Auto no longer sends an aircraft that went around to the back of the queue.** An arrival
  that left final (a go-around) used to be treated as a brand-new arrival at the top of the
  stack, so it could wait through two or three more holds while later arrivals landed first.
  It now goes back in ahead of everyone still waiting (the others move up one level). Arrivals
  land in the order they entered, and a new arrival always joins at the top of the stack
  whatever its own altitude. Benchmark (normal traffic, 10 one-hour runs per airport): aircraft
  overtaken by a later arrival 0.1 to 0.2 an hour (was 0.4 to 0.8), longest hold 730 to 930 s
  (was 1,150 to 1,300 s). Landings, departures and separation losses are unchanged. `npm run
  auto` now also prints holding time and fairness.

## 0.25.0 - 2026-12-09

### Added
- **Auto settings in Developer mode.** A new "Autonomous controller (Auto)" section lists
  every number Auto works with: flow-control limit, holding point, join distance, release
  gaps, takeoff gaps, safety-layer margins and speeds. Changes apply at the controller's next
  step, are kept in the browser, and "Reset to tuned defaults" restores the shipped values. The
  commands Auto sends are saved with the session, so replays stay exact.
- **`npm run tune`**, an offline tuner: it replays seeded hours on all three airports at normal
  and busy traffic, scores each run (aircraft moved, minus heavy penalties for separation
  losses, go-arounds and wrong exits), searches Auto's settings with a seeded hill climb and
  then checks the result on seeds it never trained on. In this release it did not find
  settings that beat the shipped ones on unseen seeds (it overfits the training seeds), so the
  defaults are unchanged; the tool is there to try again with more seeds.

### Changed
- **Auto holds off to the side of the final approach.** The holding stack is no longer on the
  extended centreline: it sits about 19 nm out and 5 nm to one side, the holds turn away from
  final, and the lowest aircraft is released on a heading that joins the centreline at no more
  than 30 degrees, about 10 nm out. Benchmark (normal traffic): about 7 landings and 18 to 19
  departures an hour (before: 8 and 17), separation losses 0.2 to 0.5 an hour. A hold pattern
  can still swing to within about 0.3 nm of the centreline, 1,000 ft or more above the aircraft
  on final.

## 0.24.2 - 2026-12-09

### Changed
- **Autonomous mode routes arrivals through published waypoints.** An arrival now gets
  `direct <waypoint>` (a real or reference fix on the map, such as KALYN or NMB) when
  one lies on its way to the gate with a detour of at most 6 nm, and then turns to the
  gate. Departures already went direct to their exit fix. Messages say which waypoint
  and why. Benchmark unchanged (separation losses 0.3 to 0.5 an hour).

## 0.24.1 - 2026-12-09

### Changed
- **Autonomous mode lines up the next departure early and fits in more takeoffs.**
  The next departure now lines up while the previous one is rolling or an arrival is
  rolling out (as soon as the engine allows), so it can go the moment the runway is
  free. If an arrival gets too close, or the runway in use changes, a lined-up aircraft
  cancels and vacates. Takeoff is now cleared with an arrival 150 s out (130 s with an
  immediate takeoff), down from 170 s and 150 s. Benchmark: about 16 to 17 departures an
  hour (was 15 to 16) with separation losses unchanged (0.3 to 0.6 an hour).

## 0.24.0 - 2026-12-08

### Added
- **Autonomous ATC mode (Approach radar).** A new **Auto** button in the left rail
  hands the traffic to a computer controller, so you can watch. It sends only
  ordinary commands (heading, altitude, speed, hold, direct, land, take off), so
  every aircraft limit and rule still applies, and saved sessions and replays work
  as before. Its method, "stack and release": arrivals fly to a gate 13 nm out on the
  extended centreline and hold at levels 1,000 ft apart, the lowest is released when
  the gap behind the one ahead is large enough, and departures are cleared when the
  runway is clear, wake spacing is met and no arrival is close. A safety layer looks
  90 s ahead and levels off, turns or slows an aircraft that would lose separation.
  Each command appears in Messages with its reason ("AUTO ...").
  Send a command to any aircraft to take it over (the controller then keeps clear of
  it); `AUTO <callsign>` hands it back. Switching Auto off gives you full control. The
  score box is labelled "autonomous play" while it is on. Measured over 10 one-hour
  runs per airport (light and normal traffic): about 8-9 landings and 11-15
  departures an hour with 0.2-0.6 separation losses an hour (not zero yet), and no
  rejected commands.
- **`npm run auto`** runs the controller headless for benchmarking
  (`-- --map vabb --traffic normal --seeds 10`, add `--seed N --verbose` for a log).
- **Developer tuning: "Most arrivals in the airspace at once"** (`arrivalCap`,
  0 = no limit, the default). New arrivals wait outside while this many are airborne
  (flow control). The default leaves the game unchanged. The autonomous controller
  sets it to 3 and resets it when switched off.

## 0.23.2 - 2026-12-08

### Changed
- **Go-arounds cost points only for a separation issue.** A go-around because
  the runway is still occupied at touchdown (runway separation lost) still costs
  -5. A go-around you order with `A`, and one from an approach that could not be
  completed (too high or not aligned at the threshold, no landing clearance in
  time), is still counted in the stats but costs nothing. The `missedApproach`
  event has a new `penalised` flag, and Messages say "(no penalty)". The AI
  reward follows the score, so agents are no longer penalised for safety
  go-arounds. Ground mode is unchanged (its only go-around is for an occupied
  runway).

## 0.23.1 - 2026-12-08

### Fixed
- **Ground mode crash at Mumbai on runway 14.** When every exit near the end of
  the runway had an aircraft waiting at it, an arrival's last-resort exit was a
  runway node with no holding position, and the rollout crashed. It now takes
  the furthest exit that has a holding position, even an occupied one. Found in
  a busy two-hour run; a regression test runs that case.

## 0.23.0 - 2026-12-08

### Added
- **Traffic now (Settings, during a session).** Traffic level, arrival and
  departure rates, turboprop and heavy shares can be changed mid-game with
  "Set traffic", like Wind now. Aircraft already in the airspace stay; the next
  spawn comes no later than the new longest interval, so going busier takes
  effect at once. It is a logged session command (`setTraffic`), so saved
  sessions and replays stay exact, and it becomes the default for the next
  session. Approach mode only.
- **Restart asks first.** The Restart button opens "Restart the session?"
  (Keep playing, Save then restart, Restart). The game pauses while it asks and
  Keep playing resumes at the speed you had. Both modes.

### Changed
- Settings and Restart swapped places on the left rail: Settings is near the
  top (where Restart was) and Restart at the bottom, away from the buttons used
  most. Both modes.

## 0.22.1 - 2026-12-08

### Fixed
- **One direction per runway.** Both ends of a strip (09 and 27) were in use at
  once whenever neither had more than 5 kt of tailwind, so light winds opened
  both. Now each runway is used in one direction: the end with more headwind,
  or in calm or a pure crosswind the airport's preferred end (Mumbai 27 and 32,
  Bengaluru 27L and 27R). The direction in use is kept until its tailwind
  exceeds 2 kt (developer mode: "Runway turns round above tailwind"), so small
  wind shifts do not turn the runway round. Developer mode's "Use both ends of
  a runway" brings back the old rule. Crossing runways are still chosen per
  runway, so Mumbai can still have 27 and 32 in use together.
## 0.22.0 - 2026-12-08

### Added
- **Real navigation data** (`src/data/nav/`). A navigation database of country
  datasets, each record with its source, amendment and effective date, and
  coordinates kept exactly as printed. First dataset, India, from the AIP India
  (Airports Authority of India): ENR 4.1 radio navigation aids (30 VOR/DVOR/DME
  and NDB stations, AIRAC AMDT 11-26, effective 26 Nov 2026) and ENR 4.4
  significant points (108 five-letter waypoints with the ATS routes they are on,
  AMDT 10-26, effective 29 Oct 2026), around Mumbai (17-22 N, 71-76 E) and
  Bengaluru (11-16 N, 75-80 E). Routes struck through in the AIP are left out.
  Navaid positions were compared with OurAirports: nine agree within 0.2 nm;
  where they differ, the AIP is kept. Procedures (SIDs and STARs) have a place
  in the schema; India's are PDF charts, not transcribed yet, and listed as pending.
- **Airspace builder** (`buildAirspaceNav`): any airport gets its real fixes and
  gates from every dataset covering it, by geography, with no airport-specific
  lists. Real VORs, NDBs and waypoints inside the airspace become fixes.
  **Gates** are where tracks to real fixes outside the airspace cross the
  boundary: from the airport's SIDs and STARs when a dataset has them,
  otherwise from the en-route network (airway junctions and VORs within 150 nm,
  spread at least 25 degrees apart). Generated points are marked, and one that
  would borrow a real name is dropped.
- **Arrivals come in at entry gates** (where a map has them): within 3 nm of a
  gate, pointed at the airport give or take 10 degrees, and the message names
  it ("entering from the northeast via AKTIV"). The practice field keeps
  arrivals anywhere on the edge.
- **Scope symbols by kind:** VOR hexagon, NDB circle, published waypoint
  four-point star, generated reference point a small circle with a fainter name.
  The main menu shows each map's real fixes, reference points, gates and source.
- Commands accept 2-letter fix names (NDB idents such as `SO`).
- `npm run nav:check`: validates every dataset (identifiers, coordinates,
  sources and currency, duplicates), lists what each map gets, and with
  `--ourairports navaids.csv` compares navaid positions with OurAirports.

### Changed
- **Mumbai and Bengaluru fixes.** Mumbai: real BBB, NMB (Navi Mumbai VOR) and
  DOGAP; gates AKTIV, OJR, OPAKA, AVKOR, BEKUT, ERVIS, EXOLU, IPNIB; generated
  reference points VASAI, KALYN, PANVL, URAN, COLBA. The invented OSKAR,
  TULIP and exit fixes DAHNU, NASIK, PUNE, ALIBG, PEKUR and LOTAV are gone.
  Bengaluru: real BIA, BBG (HAL VOR) and UGRIX (on BBG); gates VINEP, XIVIL,
  LEKAP, ADKAL, AKTIM, MUDIT, PEXEG, GUNIM, OPAMO; the six town reference points
  stay; HYDRA, PUTAP, CHENA, HOSUR, MYSRU, MANGL and TUMKR are gone. Saved
  sessions and scenarios for these maps replay differently (new spawn points
  and exit fixes), and the AI `direct_fix` action indexes the new fix lists.

## 0.21.1 - 2026-12-08

### Fixed
- **Touchdown in the touchdown zone, not on the threshold.** The glidepath now
  aims at the aiming point 300 m past the threshold, as an ILS does, so arrivals
  cross the threshold at about 50 ft and reach 0 ft AGL 300 m down the runway,
  where they touch down. The too-high check still applies at the threshold
  (200 ft), tightening to 100 ft by the aiming point. The runway-occupied check
  (go-around) is made at touchdown. Tunable in developer mode (Runways >
  Touchdown point past the threshold; 0 gives the old behaviour).

### Changed
- With 300 m less runway ahead at touchdown, some types now take a later exit
  (for example an ATR 72 on Mumbai 32 takes E5 instead of the rapid exit F), so
  runway occupancy after landing is a few seconds longer.

## 0.21.0 - 2026-12-08

### Added
- **Immediate takeoff (`TI`).** The crew lines up and rolls without delay:
  about 3 s from the holding point instead of 6 for a rolling start (or the rest
  of a line-up already started is cut to 3 s). `TI 27 N4` works like `T 27 N4`.
  Tunable in developer mode. Quick button "Immediate".
- **Cancelling a line-up (`A`).** Part way through lining up, the aircraft backs
  off to its holding point in the time it spent lining up. Once lined up it
  cannot turn back, so it taxis ahead at 15 kt to the nearest exit or taxiway
  (the runway's exits and intersections), occupying the runway until it turns off,
  and taxis back to the full-length holding point. With a takeoff clearance, the
  first `A` withdraws the clearance and a second one cancels the line-up. New
  `lineUpCancelled` event; `vacated` names the exit.
- **Intersection holding points (`H N4`).** A departure holding short can be
  sent to an intersection with enough runway left for its type (`H N4` or
  `H 27 N4`; `H 27` goes back to full length); `W` and `T` then use it. Strips
  and the runway view show it (the runway view draws it beside the runway at
  the intersection). Quick buttons "Hold at N4 (2,600 m)" and "Full length".
- **Multiple line-ups on one runway.** A departure can line up 600 m or more
  behind, or ahead of, another one lined up and waiting on the same runway
  (never ahead of one cleared to roll), and a departure lined up and waiting
  behind does not stop a takeoff from further down. So a small aircraft at an
  intersection can go first while a heavy lines up at the threshold behind it;
  the heavy needs no wake wait behind the lighter aircraft.

### Changed
- **Speed bar:** a Pause/Play button on the left (Play resumes the last speed),
  a slider for 1x, 2x, 4x and 8x with ruler labels under it in place of the
  number at the side, and 16x on its own button on the right, so sliding to 8x
  never overshoots to 16x. Press 16x again to go back to the slider speed. The
  old "Max" stop is only in the developer panel now. The ground mode gets the
  same bar (1x-8x, no 16x button).
- A rejected takeoff, once stopped, vacates at the nearest exit ahead instead of
  taking a fixed 40 s (still 40 s where there is no exit ahead, e.g. the
  practice field). `vacateSec` now only covers that case.
- `A` on a departure lined up and not cleared for takeoff used to be refused
  ("nothing to abort"); it now cancels the line-up.
- Departure strips use short states so they fit the line: `Hold N6`, `LU 6s`,
  `LUAW 27`, `T/O 27`, `Roll 27`, `RTO 27` (rejected takeoff), `Vac N4`.
- New command type `holdShort` and `takeoff.immediate` in the engine API; the AI
  action space is unchanged.

### Fixed
- Intersection clearances read "via at N4" and "from at N4"; now "via N4" and
  "from N4".

## 0.20.0 - 2026-12-08

### Added
- **Bengaluru, Kempegowda International (VOBL)**, approach radar. Two parallel
  4,000 m runways, 09L/27R and 09R/27L, about 1.9 km apart, from real threshold
  coordinates; field elevation 3,000 ft, so arrivals enter at 7,000-11,000 ft and
  exit fixes ask for 12,000-15,000 ft. Departures use the south runway first.
  Fixes over real towns (Doddaballapur, Chikkaballapur, Hoskote, Yelahanka,
  Nelamangala, Kolar); exit fixes and runway exits are placeholders.
- **Independent parallel approaches:** two aircraft established on the
  localizers of parallel runways at least 1,035 m apart (ICAO Doc 4444 6.7.3)
  need no separation from each other. Until established, the normal minima apply.
- **Runway exits and turn-off speeds.** Landing aircraft brake to 30 kt, then
  only as needed, and leave the runway at the first exit they can make: a rapid
  (high-speed) exit at 40 kt, a right-angle exit at 15 kt. The landing completes
  when they turn off (it used to be when they stopped on the runway), so runway
  occupancy is now about 30-70 s depending on type and runway. Mumbai's exits
  come from the ground-mode layout traced from the AIP chart (N8, N9 and E1 on
  09/27 and F on 14/32 are rapid exits). Messages, strips and events name the exit.
  The ground mode now takes rapid exits at 40 kt too. Airports without exit data
  (the practice field) keep the old roll-to-a-stop.
- **Runway view:** a zoomed-in map of the runways in a corner of the approach
  radar (bottom right by default), showing departures holding and lined up,
  takeoff rolls, landings rolling out with their speed and exit, and short final.
  Mumbai uses the ground mode's own map (runways, markings, taxiways,
  buildings); other airports draw runways and exits from the radar data.
  Scroll to zoom, drag to pan, double-click or the fit button to reset, click an
  aircraft to select it. Its title bar has an opacity slider, a size button and
  a close button; Settings > Runway view sets corner, size and opacity.
- **Wind direction and speed.** Main menu: starting wind direction and speed
  (or random). In the game: Settings > Wind now sets the wind at once, and can
  hold it there. Changes are logged with the session.
- **Developer mode** (Settings > Assistance > Developer mode, then the Dev button
  on the approach radar). A floating panel, the game keeps running: separation
  minima, runway timings and distances, the crossing and traffic-information
  rules, exit speeds, tailwind limits, wake turbulence times, every score value,
  aircraft performance multipliers (turn, climb, descent, acceleration, takeoff,
  braking), traffic pause and rate, wind (set, hold), forced runways, score, sim
  speed from 0.25x to 128x; add arrivals (by clicking the scope) and departures,
  move or edit the selected aircraft, remove it, and inspect its full state.
  Engine: `src/engine/tuning.ts` (`Tuning`, `TUNING_FIELDS`), scenario option
  `options.dev`, and new session commands `setWind`, `devTune`, `devScore`,
  `devSpawn`, `devEdit`, `devRemove`. They are logged like ATC commands, so saved
  sessions replay exactly, but they do not count as commands issued.
- **Traffic information in clearances:** line-up and takeoff clearances name an
  arrival within 6 nm of the same or a crossing runway ("cleared for takeoff
  runway 32, traffic A320 4.0 nm final runway 27"); landing clearances name
  traffic on the runway or a crossing one ("traffic A320 lined up runway 14").

### Changed
- **Mixed landings and takeoffs on crossing runways** (FAA JO 7110.65 3-9-8,
  3-10-4; ICAO Doc 4444 7.9-7.10). A crossing runway is blocked only by traffic
  that is on the intersection or will still go through it: a departure cleared
  for takeoff and not yet past it, a landing aircraft not yet past it, or one
  stopped on it. An aircraft lined up and waiting away from the intersection no
  longer blocks the other runway, so an arrival no longer goes around because a
  departure is lined up on the crossing runway, and no runway conflict is scored
  for it. A line-up (`W`) is allowed while traffic uses the crossing runway; a
  takeoff (`T`) waits until the other aircraft has passed the intersection, or
  is allowed at once from an intersection beyond it. The same strip, in either
  direction, still blocks as before.
- **Strips are one line each:** callsign, type and wake category, level, heading
  or route (departures on the ground: exit fix and level), speed, and the state
  in the remaining space, shortened ("Final 27 ✓", "Hold 27", "Landed 27 > N8").
  The full text is in the strip's tooltip.
- Approach radar altitudes follow the field elevation in whole thousands
  (arrivals, exit levels, the lowest altitude ATC can assign, 1,000 ft above it).
  Unchanged at Mumbai and the practice field.
- Scores and replays differ from 0.19.0 for sessions with landings at Mumbai
  (rollouts end at exits) or with crossing-runway traffic.

### Fixed
- `npm run typecheck` failed on the UI (`NodeListOf` not iterable): the root
  `tsconfig.json` now includes the `DOM.Iterable` library.
- The headless demo controller (`npm run sim -- --auto`) descended arrivals to
  3,000 ft MSL whatever the field elevation.

## 0.19.0 - 2026-11-15

### Added
- **Anonymous usage counting** with [GoatCounter](https://www.goatcounter.com) (`src/ui/analytics.ts`).
  It records page views and a few named events: a session starting and ending (map, position,
  difficulty, time played and score in buckets), the first separation loss, restart, save, load
  and theme changes. No cookies, no personal data, no command text and no seeds are sent.
  It is off until a GoatCounter code is set in `analytics.ts`, and it never runs from
  `file://`, on localhost, or when the browser sends Do Not Track, so downloaded copies and
  local development send nothing. The simulation engine does not use it.

## 0.18.1 - 2026-11-14

### Changed
- Runway markings are now exact rectangles of standard widths (1.8 m stripes and bars,
  0.9 m centreline dashes, 9 m aiming blocks), laid out symmetrically about the centreline
  to the ICAO pattern and placed from the chart. The designators 09, 27, 14 and 32 are real
  glyphs, and the displaced-threshold arrows are clean arrow shapes.
- The runway-end backgrounds (shoulder and pavement) have rounded corners instead of sharp
  right angles.

### Fixed
- Jet bridges were missing at stands more than 80 m from a terminal outline (most of Apron V);
  they now reach out to 130 m.

## 0.18.0 - 2026-11-14

### Changed
- **Mumbai runways redrawn from the AIP and chart.** 09/27 is 60 m wide with 7.5 m
  shoulders and 14/32 is 45 m wide with 15 m shoulders (AD 2.12). Every painted
  marking on both runways is traced from the tug-release chart: threshold stripes,
  designators, touchdown-zone and aiming-point blocks, centreline dashes,
  displaced-threshold arrows and pavement joints, with edge lines that stop at
  the crossing.
- **Runway 27's displaced threshold was wrong:** it sat 223 m from the pavement end
  and is now 483 m (TORA 3448 m, LDA 2965 m, AD 2.13). Landing distances for all
  four ends now match the AIP within 12 m (checked by a test).

## 0.17.1 - 2026-11-14

### Changed
- The yellow taxi centrelines curve like the pavement and the paths aircraft
  follow: bends are rounded, and lead-in lines curve into each junction.

## 0.17.0 - 2026-11-14

### Added
- **Curved taxi paths (ground mode).** Where a route turns, aircraft now follow a
  curve (up to 60 m before and after the node) instead of a sharp corner, and
  the taxiways are drawn with the same curves, including flared junctions.
  Runways, stands and holding positions stay straight.

### Fixed
- Mumbai: the east end of taxiway N1 and the N1R connector at the runway 27
  end now follow the chart (N1 curves down at the runway end).

## 0.16.0 - 2026-11-14

### Added
- **Land and water on the approach radar (Mumbai).** The real coastline (Natural
  Earth 1:10m, public domain) with land and water in different tints and a thin
  coast line, following the theme.
- **The airport on the approach radar:** Mumbai's taxiways and buildings drawn
  faintly under the enlarged runways, laid on the scope from the ground layout.

### Changed
- Ground-view buildings keep straight edges and sharp corners and are rounded
  only where the traced outline really bends (the terminal arcs, hangar curves);
  the outlines are traced in finer detail.

## 0.15.0 - 2026-11-14

### Added
- **Buildings in Mumbai ground mode.** Terminal 1, Terminal 2 (with its piers),
  the cargo terminal and the other buildings inside the aerodrome are drawn as
  smooth, soft-filled outlines traced from the AIP tug-release chart, with
  names on the terminals once zoomed in. Colours follow the theme.
- **Jet bridges:** a short line from each passenger stand to the nearest
  building edge (approximate; cargo and GA stands have none).

## 0.14.0 - 2026-11-14

### Added
- **Mumbai (VABB) ground mode.** Choose Mumbai in Ground mode: the whole
  airport, built from the AIP (AD 2.8, 2.13, 2.24 charts) and the ADC/TRP
  charts. Both runways, 09/27 (3,448 m) and 14/32 (2,871 m), terminal 1 and 2
  aprons, cargo, general aviation and remote stands, taxiways N, M, E, F, W,
  U, C and the T2 lanes, with crossings of both runways.
- **Wind-driven runway switching.** One runway is in use at a time, as at the
  real airport. When the wind favours another runway (or end), the tower
  waits until nothing is on final, lined up, rolling or on the runways, then
  switches. No new arrivals or line-ups start meanwhile. The inactive runway
  is taxiable; crossing it needs the same clearance as before.
- **Reduced take-off runs** from AIP AD 2.13: 14/32 departures use 90% of the
  runway, intersection departures have their real distances, and every end has
  its full-length holding point. Tests check the figures against the AIP.
- **Pan and zoom** in ground mode: wheel, drag, double-click, and +/-/Fit
  buttons. Stand names appear from zoom 2.2, connector names from 1.5.
- Per-stand fleets: narrow-body only on A stands, small types on the GA apron.

### Changed
- Ground taxi graph: nodes know which runways they lie on, so holding points
  and runway edges follow the active runway. XGND is unchanged.
- Pushback accepts aircraft within 50 degrees of the chosen face (was 45).
- Taxiway and holding-point names accept two letters and two digits (N11, E10).

### Known simplifications
- Curves are drawn as straight legs; stand positions are approximate.
- Taxiway code and wingspan limits (W6/W7 under 36 m), stop bars and tow-ways
  are not modelled. E and E1 share one crossing node.

## 0.13.0 - 2026-11-14

### Added
- **Runway conflicts.** An arrival cleared for or established on an approach,
  2.5 nm or less from the threshold while its runway (or one crossing it) is
  occupied by an aircraft lined up, rolling, aborting or rolling out, turns
  both aircraft orange; at 1 nm or less it is a runway conflict: both red, -20
  (counted as a separation loss, once per pair), event `runwayConflict`. The
  go-around at the threshold still applies (-5).

### Changed
- Two arrivals established on the same final are separated laterally only,
  at 0.5 nm less than the lateral minimum (2.5 nm by default), with no
  vertical minimum; conflict alerts follow the same rule. Before, they were
  judged like aircraft in the open (3 nm or 1,000 ft), which flagged normal
  trail spacing on the ILS.
- Scores differ from 0.12.2 for the same sessions where an arrival closed
  in on an occupied runway. The rule-based baseline is unaffected.

## 0.12.2 - 2026-11-14

### Changed
- Lining up takes 10 s for every aircraft type (it was 25 s for turboprops,
  35 s for jets and 45 s for heavies); a takeoff clearance straight from
  holding short is a rolling start, 4 s quicker (it was 10 s). Departures
  therefore leave sooner than in 0.12.1, so saved sessions replay differently.

## 0.12.1 - 2026-11-13

### Changed
- An aircraft told to line up stays off the scope while it taxis onto the
  runway; it appears when it is lined up (the strip still counts down), or
  when it starts its roll if it was cleared for takeoff at once.
- There is no *Cancel line-up* any more (button or `A`). *Abort takeoff* is
  offered for the whole takeoff roll: below V1 the aircraft stops and vacates;
  above V1 the pilot refuses ("unable, past V1") and takes off. If cleared for
  takeoff while still lining up, `A` withdraws the clearance and the aircraft
  stays lined up.

## 0.12.0 - 2026-11-13

### Added
- Four colour and font themes, chosen on the main menu (top bar) and under
  Settings > Scope display > Theme, applied instantly and remembered:
  **Midnight aviation** (default: deep navy, electric cyan, Space Grotesk and
  Inter), **Aviation green** (deep forest, aviation green, IBM Plex Sans and
  Inter), **Amber phosphor** (classic scope amber, IBM Plex Mono) and
  **Daylight tower** (light scope and panels, Manrope and Inter).
- Themes cover the whole game: menu, panels, strips, radar and ground views.
  Altitude trail colours are the same in every theme so they always mean the
  same height.

### Changed
- The default look is now Midnight aviation (the previous look was a light
  panel beside a dark scope; Daylight tower is the closest to it).
- Fonts load from Google Fonts (Inter, IBM Plex Sans, IBM Plex Mono, Space
  Grotesk, Manrope, JetBrains Mono) with system fallbacks, replacing Barlow.

## 0.11.2 - 2026-11-13

### Fixed
- After a wind shift closed their runway, departures already holding short
  kept it, so `W` and `T` without a runway were refused ("runway 27 not in
  use") while other runways were open. They now move to the preferred runway
  in use when theirs closes (and after vacating, if it closed meanwhile), with
  a message and a `runwayReassigned` event. Aircraft already lined up or
  rolling are left to the controller.

## 0.11.1 - 2026-11-13

### Fixed
- With *Range rings* switched on in Settings, the game failed to start: the
  main menu showed no airports or difficulty. The radar is created while
  hidden, its scale came out negative, and drawing a ring with a negative
  radius threw an error. The scale can no longer go negative, and a problem
  drawing the menu's map can no longer stop the menu.

### Added
- If the game ever fails to start, a banner says why and offers to clear this
  game's saved settings and reload.

## 0.11.0 - 2026-11-13

### Added
- **Path** button on the rail (approach radar): shows the whole route the
  selected aircraft has flown since it entered or took off (up to two hours),
  coloured by altitude like Flightradar24, with the altitude legend. Click
  again to turn it off.

### Fixed
- The Settings icon on the rail is a gear (it looked like a sun).

## 0.10.1 - 2026-11-13

### Changed
- The trail altitude legend appears only while a coloured trail is on the
  scope.
- Heading (leader) line: default 10 s of flight (was 30 s), with 10 s and
  20 s added to Off, 30 s, 1 min and 2 min in Settings. A stored 30 s or 60 s
  setting moves to 10 s once.

### Added
- Settings > *Trails for*: all aircraft, or the selected aircraft only.

## 0.10.0 - 2026-11-13

### Added
- Rejected takeoff: `A` on a rolling departure below V1 (about 10 kt below
  lift-off speed) brakes it to a stop; past V1 the takeoff continues. `A` on
  a lined-up departure cancels the line-up. Either way it takes 40 s to vacate
  and is then back holding short; its roll no longer counts for wake
  turbulence spacing. Quick buttons *Abort takeoff* and *Cancel line-up*.
  Events `takeoffAborted`, `vacated`, `linedUp`.
- Trails coloured by altitude (orange low to violet at 15,000 ft and above)
  as connected lines, with a legend on the scope. Settings: *Show trails*,
  *Trail length* (24 s, 1 min, 2 min; default 1 min) and *Colour trails by
  altitude*.
- The score button flashes green when points are won (landing, departure,
  ground departure or arrival on stand), red after any penalty.

### Changed
- Lining up takes time: 25 s for turboprops, 35 s for jets, 45 s for heavies.
  A takeoff clearance given while lining up starts the roll once lined up;
  cleared straight from holding short, the line-up is 10 s quicker (a rolling
  start). The strip counts down (*Lining up 27, cleared, 12 s*). Wake
  turbulence timing starts when the roll starts. Departures leave later than
  in 0.9.0, so saved sessions replay differently.
- Aircraft state has `groundSec`, `takeoffCleared` and `aborting`.

## 0.9.0 - 2026-11-13

### Changed
- Game layout: an icon rail on the left (Menu, Save, Restart, score, Settings),
  a smaller clock and wind at the top of the panel, the arrival and departure
  strips next, then messages (collapsible) and command help. Speed is a slider
  (pause, 1x-16x, Max) pinned to the foot of the panel. The command line stays
  under the scope.
- The score and its breakdown moved into a popover on the rail's trophy
  (hover or keyboard focus); the trophy flashes red after a penalty.
- Climbs and descents ease in over about 8 s and level off smoothly instead
  of starting and stopping at full rate. Descents are capped at 2,000 ft/min
  (737s and A321s were 2,500). Expedite is 1.5 times the normal rate, at most
  3,000 ft/min (was double, up to 5,000). Sessions saved by 0.8.0 replay with
  slightly different vertical profiles.
- Leader lines default to 30 s of flight (was 60 s); a stored 60 s setting is
  moved to 30 s once.

### Added
- Data blocks place themselves clear of other blocks, aircraft, runways and
  fixes (eight candidate spots, sticky to avoid flicker), with a thin line to
  the blip when moved away, and a translucent backing for legibility. Drag a
  block to move it; double-click to return it to automatic placement.

## 0.8.0 - 2026-11-13

### Added
- Main menu, the first screen: choose the airport, the position (approach
  radar or ground, where the airport offers it) and the difficulty, with a
  static map of the airport's runways and fixes, then start or load a session.
- Difficulty presets Training, Standard and Expert, plus Custom. A preset only
  sets the same controls the player can edit; editing any makes it Custom.
  Training also turns on pause on a separation loss.
- How to play overlay with the commands and scoring for both modes.
- Menu button in both panels: pauses and asks before leaving, with an option
  to save first. The browser's Back button asks the same.

### Changed
- Airport, position, traffic, weather and rules are chosen on the main menu
  and fixed for the session. The mode switch, map and traffic pickers and
  Load are gone from the panel; Restart keeps the choices with new traffic.
- The in-game Settings dialog holds only scope display and assistance, which
  apply at once.
- Links with `?map=...&seed=...&traffic=...` preselect the menu and use that
  seed for the first session.

## 0.7.1 - 2026-11-12

### Fixed
- Ground mode froze (and New session showed an empty map) after selecting an
  arrival still on final: drawing its route failed and stopped the screen
  loop. Fixed, and both modes now keep running after any unexpected error,
  reporting it in Messages.
- Ground tower order: behind landing traffic it sent the aircraft at the
  runway end first, because that position frees up first. Now, among
  departures ready within 45 s of each other, the lighter goes first.
- Settings is reachable from the ground mode too (gear button).
- New session in ground mode resets the strip counts.

### Changed
- Approach radar: `W` (line up and wait) is allowed behind a landing aircraft
  that is slowing down, or a departure rolling, on the same runway once it is
  600 m beyond the line-up point, as the ground tower does. Takeoff still
  needs the runway clear.

## 0.7.0 - 2026-11-12

### Added
- **Intersection takeoffs.** Approach radar: `T 27 N4` / `W 27 N4` at Mumbai,
  with quick buttons for the types that fit (Mumbai intersections are
  placeholders until the AIP TORA charts are added). Ground mode: departures
  can be taxied to mid-runway holding points; the tower accepts them if enough
  runway is left for the type. Each type needs its take-off distance.
- **Wake turbulence spacing** for departures (ICAO): 2 minutes behind a heavy,
  3 from an intersection. The radar refuses an early takeoff clearance with
  the time left; the ground tower waits.
- Ground tower order: whoever can go soonest, then the lighter aircraft first,
  then first come. A waiting runway crossing gets the next gap.
- **Helper buttons** setting (both modes): off to type every instruction.
- Ground mode: wind dial (compass) in the panel, north arrow on the map.
- Python: `takeoff_intersection` action (added at the end).

### Fixed
- Both modes were laid out one below the other (the hidden one showed when
  scrolling).
- Settings is now a visible button with a gear icon.
- Mumbai runway 32 has no ILS: no centreline is drawn and landings on it are
  visual approaches.
- The selected strip turned pale under the mouse.
- Ground: arrivals no longer turn off through a holding position where a
  departure is waiting.

### Changed
- A landed aircraft still braking reads "Landed, slowing 09" on the strip and
  SLOWING on the map (was "Rolling out" / LANDED).
- Ground practice runway lengthened to 3,500 m (every type in the fleet can
  depart at full weight); holding positions and stands keep their names.
- Ground tower lines up only when the departure can go well before the next
  arrival (including any wake wait and landing traffic still vacating).
- Ground `handedToTower` and `wrongHoldingPoint` events carry where and why.
- Standalone file: `ATC-Sim-0.7.0.html`.

## 0.6.0 - 2026-11-12

### Added
- **Ground mode** (switch at the top of the panel): ground controller at a
  fictional practice airport with a taxiway graph, terminal and cargo aprons.
  Pushback with a chosen facing, engine start, taxi routes by button, by
  clicking points on the map, or typed (`PUSH E`, `TAXI A5 VIA A`, `HOLD`,
  `CONT`, `CROSS`), holding, and runway crossings approved by an automatic
  tower. The tower lines up and launches departures and lands arrivals, which
  roll out and turn off by themselves. Conflicts under 40 m, go-arounds,
  taxi-out and taxi-in times. Headless, deterministic engine with tests.
- **Settings** in the approach radar: scope display (label size, trails,
  leader lines, range rings, fix names), traffic and weather (arrival and
  departure rates, turboprop and heavy shares, fixed or shifting wind, wind
  strength), rules (separation minima, separate landing clearance),
  assistance (conflict alerts, pause on loss or go-around, sound).
- **Per-type aircraft performance** for 15 types, from EUROCONTROL's
  performance database, Boeing's published approach speeds and manufacturer
  fact sheets (estimates marked): approach and touchdown speeds, takeoff
  speeds and acceleration, runway braking, climb and descent rates, assignable
  speed range. New types: ATR 72-600, A320neo, A321neo, A350-900, 787-8.
  Mumbai traffic follows an indicative fleet mix.
- **Landing rollout:** landed aircraft roll along the runway to a stop,
  occupying it (and any crossing runway) until then.
- Python: `options` for rule switches; `status_rollout` and `approach_speed`
  aircraft features; each aircraft's performance in the state view.

### Fixed
- Selecting an aircraft no longer resizes and shifts the radar: the quick
  buttons float over the scope.
- `I` (intercept) now lands by itself, like `L`.
- Landed aircraft no longer vanish at the threshold.

### Changed
- The separate landing clearance (0.5.0's `I` then `L` by 4 nm) is now an
  optional rule in Settings, off by default.
- Landings score +10 when the aircraft stops, not at touchdown.
- Speeds, climb and descent rates now depend on the type, so traffic
  behaves differently from 0.5.0 for the same seed; sessions saved by
  earlier versions replay with different results.
- Vector observation: 1,197 values (37 features per aircraft). The state
  view's `runwayBusyUntil` is always empty (rollouts occupy runways as aircraft).
- Standalone file: `ATC-Sim-0.6.0.html`.

## 0.5.0 - 2026-11-12

### Added
- `I 27`, cleared to intercept: the approach clearance on its own. The
  aircraft joins the centreline, holds its altitude until established, then
  follows the glidepath, but does not land until cleared with `L 27`.
- Landing clearance limit: an aircraft on final that is not cleared to land
  by 4 nm from the threshold goes around (scored as a go-around).
- Intercept and Land quick buttons; Land appears on its own for an aircraft
  already cleared to intercept.
- Python and AI interface: `intercept` action (added at the end of the
  action list, so earlier action numbers keep their meaning) and a
  `landing_cleared` aircraft feature; `landingCleared` in the state view;
  `version` in the bridge `info` reply.
- Version shown in the panel, page title and `<meta name="version">`; saved
  sessions record `appVersion`. This changelog.

### Fixed
- An aircraft cleared to land on the runway heading but off the centreline
  flew parallel to it forever. Cleared aircraft now join by themselves (up
  to 30 degrees) whenever the controller's heading would not meet the
  centreline at least 3 nm out; a heading that does is left alone.
- An approach that reached the runway without lining up was never ended; it
  now goes around.
- Newest aircraft now appear at the top of the Arrivals and Departures lists.

### Changed
- Clearances are refused once the aircraft is past the runway threshold.
- The standalone file is named with the version: `ATC-Sim-0.5.0.html`.
- The vector observation grows from 1,101 to 1,133 values (35 features per
  aircraft). Agents trained on 0.4.0 need retraining.
- Sessions saved by 0.4.0 replay under the new approach rules, so an
  approach that used to fly parallel now joins; the replay can differ.

## 0.4.0

### Added
- Python interface: Node bridge over stdio, `AtcEnv` and `AtcVecEnv`
  (Gymnasium API), vector and structured observations, numeric and text
  actions, rule-based `BaselineController`, examples and tests.

### Changed
- Departures never line up by themselves: the controller (or an AI) issues
  every clearance.
- Runways close above 5 kt of tailwind and reopen only at 3 kt or less.

## 0.3.0

### Added
- Holds (`H`), go-arounds (`A`), 60-second conflict prediction alerts,
  traffic levels (Light, Normal, Busy), session save and load, scenario
  files, replay tool.

### Fixed
- Heading 000 is accepted.

## 0.2.0

### Added
- Departures with exit fixes and exit altitudes, direct-to and routes, the
  Mumbai CSMIA map with runways 09/27 and 14/32, runway occupancy,
  wind-driven runway closures, map selector.

## 0.1.0

### Added
- Arrivals, heading, altitude and speed commands, landing, separation,
  headless runner, tests. Click to select on the scope and strips, the
  double-click standalone file, random edge arrivals at 4,000-8,000 ft, wind
  dial, rectangular scope.
