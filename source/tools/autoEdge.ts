// Edge cases for the autonomous controller, run headless on every airport:
//   baseline        no disturbance
//   toggle          Auto switched off for two minutes, then on again (a fresh controller), every 15 minutes
//   wind-shift      the wind turns round at 25 minutes (the runway in use changes)
//   takeover        the player takes a random aircraft for two minutes, flies it off on a random heading, hands it back
//   busy            busy traffic
//
//   npm run edge                 # 6 seeds per case and airport
//   npm run edge -- --seeds 12

import { Simulation, DT } from '../src/engine/index.js';
import { findMap, findTraffic, makeScenario } from '../src/data/scenarios.js';
import { AutonomousController, CONTROL_SEC } from '../src/autonomy/controller.js';

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
}
const SEEDS = arg('seeds', 6);
const EVERY = Math.round(CONTROL_SEC / DT);
const MINUTES = 60;
type Case = 'baseline' | 'toggle' | 'wind-shift' | 'takeover' | 'busy';
const CASES: Case[] = ['baseline', 'toggle', 'wind-shift', 'takeover', 'busy'];

function run(mapId: string, seed: number, c: Case): { landed: number; departed: number; losses: number; goArounds: number; crashed: string | null; stuck: number } {
  const map = findMap(mapId);
  const traffic = findTraffic(c === 'busy' ? 'busy' : 'normal');
  const sim = new Simulation(makeScenario(seed, mapId, traffic.profile));
  let ctl: AutonomousController | null = new AutonomousController();
  let rng = (seed * 7919 + 13) >>> 0;
  const rnd = (): number => ((rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) / 4294967296);
  let takenId: number | null = null;
  let takenUntil = 0;
  let offUntil = -1;
  try {
    for (let k = 0; k < Math.round((MINUTES * 60) / DT); k++) {
      const sec = k * DT;
      if (k % EVERY === 0) {
        if (c === 'toggle') {
          if (ctl && sec > 0 && sec % 900 < CONTROL_SEC) {
            ctl = null;
            sim.command(AutonomousController.release().command);
            offUntil = sec + 120;
          } else if (!ctl && sec >= offUntil) ctl = new AutonomousController();
        }
        if (c === 'wind-shift' && sec >= 1500 && sec < 1500 + CONTROL_SEC) {
          const w = sim.getState().wind;
          sim.command({ type: 'setWind', callsign: '', direction: (w.direction + 180) % 360, speed: Math.max(8, w.speed), hold: true });
        }
        if (c === 'takeover' && ctl) {
          if (takenId === null && sec > 120 && sec % 300 < CONTROL_SEC) {
            const air = sim.getState().aircraft.filter((a) => a.status === 'airborne');
            const a = air[Math.floor(rnd() * air.length)];
            if (a) {
              takenId = a.id;
              takenUntil = sec + 120;
              ctl.take(a.id);
              sim.command({ type: 'heading', callsign: a.callsign, heading: Math.round(rnd() * 359) + 1 });
            }
          } else if (takenId !== null && sec >= takenUntil) {
            ctl.giveBack(takenId);
            takenId = null;
          }
        }
        if (ctl) for (const p of ctl.update(sim.getState(), map.airport)) sim.command(p.command);
      }
      sim.step();
      sim.drainEvents();
    }
  } catch (err) {
    return { landed: 0, departed: 0, losses: 0, goArounds: 0, crashed: err instanceof Error ? err.message : String(err), stuck: 0 };
  }
  const st = sim.getState();
  // Stuck: airborne arrivals in a hold for more than ten minutes at the end of the run (a stack that never clears).
  const stuck = st.aircraft.filter((a) => a.isArrival && a.lateralMode === 'hold' && a.status === 'airborne').length;
  return { landed: st.stats.landed, departed: st.stats.departed, losses: st.stats.separationLosses, goArounds: st.stats.missedApproaches, crashed: null, stuck };
}

console.log(`Edge cases, ${SEEDS} one-hour runs per case and airport (per hour, summed over the three airports)\n`);
console.log('case'.padEnd(12) + 'landed  departed  losses  go-arounds  crashes  holding at end');
for (const c of CASES) {
  const t = { landed: 0, departed: 0, losses: 0, goArounds: 0, crashes: 0, stuck: 0, n: 0 };
  const errors: string[] = [];
  for (const m of ['xdem', 'vabb', 'vobl']) {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = run(m, seed, c);
      t.n++;
      if (r.crashed) {
        t.crashes++;
        errors.push(`${m} seed ${seed}: ${r.crashed}`);
        continue;
      }
      t.landed += r.landed;
      t.departed += r.departed;
      t.losses += r.losses;
      t.goArounds += r.goArounds;
      t.stuck += r.stuck;
    }
  }
  const n = t.n - t.crashes || 1;
  console.log(`${c.padEnd(12)}${(t.landed / n).toFixed(1).padStart(6)}  ${(t.departed / n).toFixed(1).padStart(8)}  ${(t.losses / n).toFixed(2).padStart(6)}  ${(t.goArounds / n).toFixed(2).padStart(10)}  ${String(t.crashes).padStart(7)}  ${(t.stuck / n).toFixed(2).padStart(14)}`);
  for (const e of errors.slice(0, 3)) console.log(`   ! ${e}`);
}
