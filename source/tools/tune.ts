// Offline tuner for the autonomous controller: replays many seeded hours, scores every
// run, and searches for better controller settings (src/autonomy/controller.ts, AutoParams).
//
//   npm run tune                          # 120 steps, train seeds 1-6, check on seeds 101-106
//   npm run tune -- --iters 300 --train 8 --validate 8 --seed 7
//
// Objective, per simulated hour summed over airports and traffic levels: aircraft moved
// (landed + departed), minus a heavy penalty for each separation loss, go-around and wrong exit.
// Zero losses comes first because of that penalty. The search is a seeded hill climb: it perturbs
// one to three settings, keeps the change if the training score improves, and at the end
// compares the best against the defaults on seeds it never trained on. Deterministic for a given --seed.

import { Simulation, DT } from '../src/engine/index.js';
import { findMap, findTraffic, makeScenario } from '../src/data/scenarios.js';
import { AutonomousController, AUTO_FIELDS, CONTROL_SEC, DEFAULT_PARAMS, type AutoParams } from '../src/autonomy/controller.js';

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
}

const ITERS = arg('iters', 120);
const TRAIN = arg('train', 6);
const VALIDATE = arg('validate', 6);
const SEED = arg('seed', 1);
const MAPS = ['xdem', 'vabb', 'vobl'];
const TRAFFIC = ['normal', 'busy'];
const MINUTES = 60;
const EVERY = Math.round(CONTROL_SEC / DT);

// Search ranges (min, max, step). Settings the controller relies on for safety stay in sensible bounds.
const RANGE = Object.fromEntries(AUTO_FIELDS.map((f) => [f.key, [f.min, f.max, f.step]])) as Record<keyof AutoParams, [number, number, number]>;

interface Totals {
  runs: number;
  landed: number;
  departed: number;
  losses: number;
  goArounds: number;
  wrongExits: number;
  rejected: number;
}

function evaluate(params: AutoParams, seeds: number[]): Totals {
  const t: Totals = { runs: 0, landed: 0, departed: 0, losses: 0, goArounds: 0, wrongExits: 0, rejected: 0 };
  for (const mapId of MAPS) {
    const map = findMap(mapId);
    for (const trafficId of TRAFFIC) {
      const traffic = findTraffic(trafficId);
      for (const seed of seeds) {
        const sim = new Simulation(makeScenario(seed, mapId, traffic.profile));
        const ctl = new AutonomousController(params);
        for (let k = 0; k < Math.round((MINUTES * 60) / DT); k++) {
          if (k % EVERY === 0) for (const p of ctl.update(sim.getState(), map.airport)) if (!sim.command(p.command).ok) t.rejected++;
          sim.step();
          sim.drainEvents();
        }
        const s = sim.getState().stats;
        t.runs++;
        t.landed += s.landed;
        t.departed += s.departed;
        t.losses += s.separationLosses;
        t.goArounds += s.missedApproaches;
        t.wrongExits += s.wrongExits;
      }
    }
  }
  return t;
}

/** Higher is better: aircraft moved per run, with heavy penalties for the mistakes. */
function fitness(t: Totals): number {
  return (t.landed + t.departed - 300 * t.losses - 8 * t.goArounds - 4 * t.wrongExits - 0.5 * t.rejected) / t.runs;
}

function show(label: string, t: Totals): string {
  const r = t.runs;
  return `${label.padEnd(10)} moved/h ${((t.landed + t.departed) / r).toFixed(2).padStart(6)} (landed ${(t.landed / r).toFixed(2)}, departed ${(t.departed / r).toFixed(2)})  separation losses ${t.losses} (${(t.losses / r).toFixed(2)}/h)  go-arounds ${t.goArounds}  wrong exits ${t.wrongExits}  rejected ${t.rejected}  fitness ${fitness(t).toFixed(2)}`;
}

// Seeded generator so a tuning run can be repeated.
let rngState = SEED * 2654435761 >>> 0;
function rnd(): number {
  rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
  return rngState / 4294967296;
}

const trainSeeds = Array.from({ length: TRAIN }, (_, i) => i + 1);
const validateSeeds = Array.from({ length: VALIDATE }, (_, i) => 101 + i);
const keys = Object.keys(RANGE) as (keyof AutoParams)[];
const started = performance.now();

let best: AutoParams = { ...DEFAULT_PARAMS };
const baseTrain = evaluate(best, trainSeeds);
let bestFit = fitness(baseTrain);
console.log(`Training on seeds ${trainSeeds.join(',')} x ${MAPS.length} airports x ${TRAFFIC.length} traffic levels (${baseTrain.runs} one-hour runs per step)`);
console.log(show('defaults', baseTrain));

for (let i = 1; i <= ITERS; i++) {
  const cand: AutoParams = { ...best };
  const n = 1 + Math.floor(rnd() * 3);
  const changed: string[] = [];
  for (let j = 0; j < n; j++) {
    const k = keys[Math.floor(rnd() * keys.length)];
    const [lo, hi, step] = RANGE[k];
    // A step or two away from the current value, now and then anywhere in range.
    const jump = rnd() < 0.2 ? Math.floor(rnd() * ((hi - lo) / step + 1)) * step + lo : cand[k] + (rnd() < 0.5 ? -1 : 1) * step * (1 + Math.floor(rnd() * 2));
    cand[k] = Math.min(hi, Math.max(lo, Math.round(jump / step) * step));
    changed.push(`${k} ${best[k]} -> ${cand[k]}`);
  }
  if (keys.every((k) => cand[k] === best[k])) continue;
  const t = evaluate(cand, trainSeeds);
  const f = fitness(t);
  if (f > bestFit + 1e-9) {
    best = cand;
    bestFit = f;
    console.log(`step ${String(i).padStart(3)}: better (${f.toFixed(2)})  ${changed.join(', ')}  | losses ${t.losses}, moved/h ${((t.landed + t.departed) / t.runs).toFixed(2)}`);
  }
}

console.log('');
const a = evaluate(DEFAULT_PARAMS, validateSeeds);
const b = evaluate(best, validateSeeds);
console.log(`Held-out check on seeds ${validateSeeds.join(',')} (never trained on):`);
console.log(show('defaults', a));
console.log(show('tuned', b));
console.log('');
console.log('Tuned settings:');
for (const k of keys) console.log(`  ${k}: ${best[k]}${best[k] !== DEFAULT_PARAMS[k] ? `   (default ${DEFAULT_PARAMS[k]})` : ''}`);
console.log(`\n${((performance.now() - started) / 1000).toFixed(0)} s`);
