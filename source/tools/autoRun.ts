// Headless benchmark for the autonomous controller.
//
//   npm run auto                              # 20 seeds x 60 min, Mumbai, normal traffic
//   npm run auto -- --map xdem --traffic light --seeds 50
//   npm run auto -- --seed 3 --verbose        # one run, print every command with its reason
//
// Prints landings, departures, separation losses, go-arounds and delays per run, then totals.

import { Simulation, DT } from '../src/engine/index.js';
import { findMap, findTraffic, makeScenario } from '../src/data/scenarios.js';
import { AutonomousController, CONTROL_SEC } from '../src/autonomy/controller.js';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const seeds = Number(arg('seeds', '20'));
const only = process.argv.includes('--seed') ? Number(arg('seed', '1')) : null;
const minutes = Number(arg('minutes', '60'));
const map = findMap(arg('map', 'vabb'));
const traffic = findTraffic(arg('traffic', 'normal'));
const verbose = process.argv.includes('--verbose');
const every = Math.round(CONTROL_SEC / DT);

const tot = { landed: 0, departed: 0, losses: 0, missed: 0, wrong: 0, left: 0, score: 0, rejected: 0, spawnedA: 0, spawnedD: 0, overtaken: 0, worstWait: 0, climbs: 0, climbFt: 0, climbSum: 0, holdSec: 0, holdMax: 0, landedCount: 0, longHolds: 0 };
const rows: string[] = [];
const list = only !== null ? [only] : Array.from({ length: seeds }, (_, i) => i + 1);
const start = performance.now();
for (const seed of list) {
  const sim = new Simulation(makeScenario(seed, map.id, traffic.profile));
  const ctl = new AutonomousController();
  const ticks = Math.round((minutes * 60) / DT);
  let rejected = 0;
  const entered = new Map<string, number>();
  const held = new Map<string, number>();
  for (let t = 0; t < ticks; t++) {
    if (t % every === 0) {
      for (const a of sim.getState().aircraft) if (a.isArrival && a.lateralMode === 'hold') held.set(a.callsign, (held.get(a.callsign) ?? 0) + CONTROL_SEC);
      for (const p of ctl.update(sim.getState(), map.airport)) {
        if (p.command.type === 'altitude') {
          const ac = sim.getState().aircraft.find((a) => a.callsign === p.command.callsign);
          if (ac && ac.isArrival && ac.altitude >= 3500 && (p.command as { altitude: number }).altitude > ac.altitude + 50) { tot.climbs++; tot.climbFt = Math.max(tot.climbFt, (p.command as { altitude: number }).altitude - ac.altitude); tot.climbSum += (p.command as { altitude: number }).altitude - ac.altitude; }
        }
        const r = sim.command(p.command);
        if (verbose) console.log(`${(sim.tick * DT).toFixed(0).padStart(5)} s  ${r.ok ? ' ok ' : 'FAIL'}  ${p.reason}${r.ok ? '' : `   -> ${r.message}`}`);
        if (!r.ok) rejected++;
      }
    }
    sim.step();
    for (const e of sim.drainEvents()) {
      if (e.type === 'spawned' && e.isArrival) entered.set(e.callsign, e.tick);
      if (e.type === 'landed') {
        // Fairness: arrivals that entered earlier and are still waiting, and the longest time anyone took.
        const at = entered.get(e.callsign);
        if (at !== undefined) {
          for (const [cs, t0] of entered) if (cs !== e.callsign && t0 < at) tot.overtaken++;
          tot.worstWait = Math.max(tot.worstWait, (e.tick - at) * DT);
          if (verbose && (e.tick - at) * DT > 1200) console.log(`${(e.tick * DT).toFixed(0).padStart(5)} s  SLOW  ${e.callsign} took ${Math.round((e.tick - at) * DT)} s`);
          entered.delete(e.callsign);
          const h = held.get(e.callsign) ?? 0;
          tot.holdSec += h;
          tot.holdMax = Math.max(tot.holdMax, h);
          tot.landedCount++;
          if (h > 300) tot.longHolds++;
        }
      }
      if (e.type === 'leftAirspace') entered.delete((e as { callsign: string }).callsign);
      if (verbose && ['separationLoss', 'runwayConflict', 'missedApproach', 'wrongExit', 'leftAirspace'].includes(e.type)) console.log(`${(e.tick * DT).toFixed(0).padStart(5)} s  !!!!  ${JSON.stringify(e)}`);
    }
  }
  const s = sim.getState().stats;
  tot.landed += s.landed; tot.departed += s.departed; tot.losses += s.separationLosses; tot.missed += s.missedApproaches;
  tot.wrong += s.wrongExits; tot.left += s.leftAirspace; tot.score += s.score; tot.rejected += rejected;
  tot.spawnedA += s.arrivalsSpawned; tot.spawnedD += s.departuresSpawned;
  rows.push(`seed ${String(seed).padStart(3)}: landed ${String(s.landed).padStart(2)}/${String(s.arrivalsSpawned).padStart(2)}  departed ${String(s.departed).padStart(2)}/${String(s.departuresSpawned).padStart(2)}  losses ${s.separationLosses}  go-arounds ${s.missedApproaches}  bad exits ${s.wrongExits}  rejected ${rejected}  score ${s.score}`);
}
if (only !== null || list.length <= 20) console.log(rows.join('\n'));
const n = list.length;
console.log(`\n${map.label}, ${traffic.label} traffic, ${n} run(s) x ${minutes} min, autonomous controller`);
console.log(`Per hour: landed ${(tot.landed * 60 / (n * minutes)).toFixed(1)}  departed ${(tot.departed * 60 / (n * minutes)).toFixed(1)}  separation losses ${(tot.losses * 60 / (n * minutes)).toFixed(2)}  go-arounds ${(tot.missed * 60 / (n * minutes)).toFixed(2)}  bad exits ${(tot.wrong * 60 / (n * minutes)).toFixed(2)}  left airspace ${(tot.left * 60 / (n * minutes)).toFixed(2)}`);
console.log(`Arrivals told to climb: ${(tot.climbs * 60 / (n * minutes)).toFixed(2)} per hour, average ${Math.round(tot.climbSum / Math.max(1, tot.climbs))} ft, most ${Math.round(tot.climbFt)} ft`);
console.log(`Holding: average ${(tot.holdSec / Math.max(1, tot.landedCount)).toFixed(0)} s per landed arrival, longest ${tot.holdMax} s, ${tot.longHolds} of ${tot.landedCount} held more than 5 minutes`);
console.log(`Fairness: aircraft overtaken by a later arrival ${(tot.overtaken * 60 / (n * minutes)).toFixed(2)} per hour; longest time from entering the airspace to landing ${Math.round(tot.worstWait)} s`);
console.log(`Mean score ${(tot.score / n).toFixed(1)}  rejected commands per run ${(tot.rejected / n).toFixed(1)}  (${((performance.now() - start) / 1000).toFixed(1)} s)`);
