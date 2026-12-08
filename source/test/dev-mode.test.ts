// Developer mode (0.20.0): tuning, session commands, and their replay; the wind setting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TUNING, Simulation, replay, resolveTuning, stateHash, type Command } from '../src/engine/index.js';
import { makeScenario } from '../src/data/scenarios.js';
import { emptySim, ticks } from './helpers.js';

test('default tuning is the normal game: a scenario without options matches DEFAULT_TUNING', () => {
  assert.deepEqual(resolveTuning(undefined), { ...DEFAULT_TUNING });
  const t = resolveTuning({ separation: { lateralNm: 5, verticalFt: 2000 }, dev: { scoreLanded: 25, lineUpSec: 3 } });
  assert.equal(t.separationNm, 5);
  assert.equal(t.separationFt, 2000);
  assert.equal(t.scoreLanded, 25);
  assert.equal(t.lineUpSec, 3);
});

test('devTune changes scoring at once and is clamped to its range', () => {
  const sim = emptySim();
  const r = sim.command({ type: 'devTune', callsign: '', tuning: { scoreMissedApproach: -50, lineUpSec: 99999 } });
  assert.equal(r.ok, true, r.message);
  assert.equal(sim.getTuning().scoreMissedApproach, -50);
  assert.equal(sim.getTuning().lineUpSec, 120);
  // A go-around for a runway still occupied at touchdown costs the tuned amount.
  sim.addAircraft({ callsign: 'DEP1', x: 0.9, y: 0, altitude: 0, heading: 270, speed: 0, isArrival: false, status: 'waiting', runway: '27', exitFix: 'BRAVO', exitAltitude: 9000 });
  sim.command({ type: 'lineUp', callsign: 'DEP1' });
  const ac = sim.addAircraft({ callsign: 'TST1', x: 6, y: 0, altitude: 1800, heading: 270, speed: 160 });
  sim.command({ type: 'land', callsign: 'TST1', runway: '27' });
  for (let i = 0; i < ticks(180, sim) && sim.getState().stats.missedApproaches === 0; i++) sim.step();
  assert.equal(sim.getState().stats.missedApproaches, 1);
  assert.equal(sim.getState().stats.score, -50 - 20, 'tuned go-around, plus the runway conflict');
  assert.equal(ac.status, 'airborne');
  // Session commands are logged but are not ATC instructions.
  assert.equal(sim.getState().stats.commandsIssued, 2);
  assert.equal(sim.command({ type: 'devTune', callsign: '', tuning: { nonsense: 1 } as never }).ok, false);
});

test('setWind changes the wind and the runways in use, and can hold it', () => {
  const sim = new Simulation(makeScenario(3, 'xdem'));
  const r = sim.command({ type: 'setWind', callsign: '', direction: 90, speed: 15, hold: true });
  assert.equal(r.ok, true);
  assert.deepEqual(sim.getState().wind, { direction: 90, speed: 15 });
  assert.deepEqual(sim.getState().runwaysInUse, ['09']);
  for (let i = 0; i < ticks(10 * 60, sim); i++) sim.step();
  assert.deepEqual(sim.getState().wind, { direction: 90, speed: 15 }, 'held: no shifting');
  assert.equal(sim.command({ type: 'setWind', callsign: '', direction: 90, speed: -3 }).ok, false);
});

test('a starting wind direction or speed can be set alone without shifting the weather stream', () => {
  const free = new Simulation(makeScenario(11, 'vabb', undefined, { variable: true }));
  const dir = new Simulation(makeScenario(11, 'vabb', undefined, { variable: true, initialDirection: 140 }));
  assert.equal(dir.getState().wind.direction, 140);
  assert.equal(dir.getState().wind.speed, free.getState().wind.speed);
});

test('developer spawn, edit and remove replay exactly', () => {
  const scenario = makeScenario(5, 'vabb');
  const sim = new Simulation(scenario);
  const script: [number, Command][] = [
    [10, { type: 'devSpawn', callsign: 'DEV1', aircraftType: 'B77W', arrival: true, x: 10, y: 5, altitude: 7000 }],
    [20, { type: 'devSpawn', callsign: 'DEV2', aircraftType: 'AT76', arrival: false, runway: '27', exitFix: 'OPAKA' }],
    [30, { type: 'devEdit', callsign: 'DEV1', altitude: 4000, heading: 270, speed: 200 }],
    [40, { type: 'devTune', callsign: '', tuning: { climbScale: 3, runwaysOverride: ['14'] } }],
    [50, { type: 'devScore', callsign: '', score: 1234 }],
    [60, { type: 'takeoff', callsign: 'DEV2' }],
    [400, { type: 'devRemove', callsign: 'DEV1' }],
  ];
  for (let t = 0; t < 2000; t++) {
    for (const [at, cmd] of script) if (at === t) assert.equal(sim.command(cmd).ok, true, `${cmd.type}: ${JSON.stringify(cmd)}`);
    sim.step();
  }
  const s = sim.getState();
  assert.ok(!s.aircraft.some((a) => a.callsign === 'DEV1'));
  assert.deepEqual(s.runwaysInUse, ['14']);
  const copy = replay(scenario, sim.getCommandLog(), 2000);
  assert.equal(stateHash(copy.getState()), stateHash(s));
});

test('paused traffic spawns nothing; a shorter interval spawns more', () => {
  const count = (tuning: object) => {
    const sim = new Simulation({ ...makeScenario(9, 'vabb'), options: { dev: tuning } });
    for (let i = 0; i < ticks(30 * 60, sim); i++) sim.step();
    return sim.getState().stats.arrivalsSpawned;
  };
  assert.equal(count({ arrivalsPaused: true }), 0);
  assert.ok(count({ trafficIntervalScale: 0.25 }) > count({}) * 2);
});
