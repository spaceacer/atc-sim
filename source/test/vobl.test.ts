// Bengaluru (VOBL, 0.20.0): parallel runways, independent approaches, high field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, findRunway, independentParallelPairs, type Scenario } from '../src/engine/index.js';
import { VOBL } from '../src/data/airports/vobl.js';
import { findMap, makeScenario } from '../src/data/scenarios.js';
import { ticks } from './helpers.js';

const NONE = { minIntervalSec: 60, maxIntervalSec: 60, firstSec: 0, max: 0 };
const calm: Scenario = { seed: 3, airport: VOBL, traffic: { arrivals: NONE, departures: NONE }, weather: { initialWind: { direction: 270, speed: 0 }, variable: false } };

test('Bengaluru is a map: approach only, two parallel 4,000 m runways about 1.9 km apart', () => {
  const m = findMap('vobl');
  assert.equal(m.airport.icao, 'VOBL');
  assert.deepEqual(m.modes, ['approach']);
  const a = findRunway(VOBL, '09L')!;
  const b = findRunway(VOBL, '27R')!;
  const len = Math.hypot(a.thresholdX - b.thresholdX, a.thresholdY - b.thresholdY) * 1852;
  assert.ok(Math.abs(len - 4000) < 60, `09L/27R ${Math.round(len)} m`);
  assert.deepEqual([...independentParallelPairs(VOBL, 1035)].sort(), ['09L|09R', '27L|27R']);
});

function parallelPair(dev?: { parallelApproachMinM: number }) {
  // Kept apart until established (1,100 ft here), then both on their glidepaths
  // within 1,000 ft of each other and about 1 nm apart laterally.
  const sim = new Simulation(dev ? { ...calm, options: { dev } } : calm);
  for (const [cs, rwy, out, alt] of [['AAA1', '27R', 8, 5500], ['BBB2', '27L', 8.6, 4400]] as const) {
    const r = findRunway(VOBL, rwy)!;
    sim.addAircraft({ callsign: cs, x: r.thresholdX + out, y: r.thresholdY, altitude: alt, heading: 270, speed: 160 });
    assert.equal(sim.command({ type: 'land', callsign: cs, runway: rwy }).ok, true);
  }
  let losses = 0;
  let landed = 0;
  let closest = Infinity;
  for (let i = 0; i < ticks(6 * 60, sim); i++) {
    sim.step();
    const [a, b] = sim.getState().aircraft;
    if (a && b && a.status === 'airborne' && b.status === 'airborne') {
      if (Math.abs(a.altitude - b.altitude) < 1000) closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y));
    }
    for (const e of sim.drainEvents()) {
      if (e.type === 'separationLoss') losses++;
      if (e.type === 'landed') landed++;
    }
  }
  return { losses, landed, closest };
}

test('established on the two parallel localizers, 1 nm apart and level: no separation loss', () => {
  const { losses, landed, closest } = parallelPair();
  assert.ok(closest < 3, `the pair should come within 3 nm and 1,000 ft (closest ${closest})`);
  assert.equal(losses, 0);
  assert.equal(landed, 2);
  // With independent approaches turned off (developer mode) the same pair is a loss.
  assert.equal(parallelPair({ parallelApproachMinM: 0 }).losses, 1);
});

test('high field: arrivals spawn 3,000 ft higher, and ATC cannot assign below 4,000 ft', () => {
  const sim = new Simulation(makeScenario(21, 'vobl'));
  for (let i = 0; i < ticks(20 * 60, sim); i++) sim.step();
  const arrivals = sim.getState().aircraft.filter((a) => a.isArrival);
  assert.ok(arrivals.length > 0);
  for (const a of arrivals) assert.ok(a.targetAltitude >= 7000, `${a.callsign} at ${a.targetAltitude}`);
  for (const d of sim.getState().aircraft.filter((a) => !a.isArrival)) assert.ok(d.exitAltitude >= 12000);
  const r = sim.command({ type: 'altitude', callsign: arrivals[0].callsign, altitude: 3000 });
  assert.equal(r.ok, false);
  assert.match(r.message, /4,000 to/);
});
