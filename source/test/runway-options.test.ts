// Takeoff options (0.21.0): immediate takeoff, cancelling a line-up (back to the holding
// point, or vacating at the nearest exit ahead), intersection holding points and
// multiple line-ups on one runway, so a small aircraft from an intersection can go first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, findRunway, alongRunwayNm, type Aircraft, type Scenario, type SimEvent } from '../src/engine/index.js';
import { VABB } from '../src/data/airports/vabb.js';
import { parseCommand } from '../src/commands/parser.js';
import { ticks } from './helpers.js';

const NONE = { minIntervalSec: 60, maxIntervalSec: 60, firstSec: 0, max: 0 };

function mumbai(): Simulation {
  const scenario: Scenario = {
    seed: 7,
    airport: VABB,
    traffic: { arrivals: NONE, departures: NONE },
    weather: { initialWind: { direction: 270, speed: 0 }, variable: false },
    // Every runway end in use, to test the runway rules in any combination.
    options: { dev: { bothDirections: true } },
  };
  return new Simulation(scenario);
}

function departure(sim: Simulation, rwy: string, callsign: string, type = 'A320'): Aircraft {
  const r = findRunway(VABB, rwy)!;
  return sim.addAircraft({
    callsign,
    type,
    isArrival: false,
    status: 'waiting',
    x: r.thresholdX,
    y: r.thresholdY,
    altitude: VABB.elevation,
    heading: r.heading,
    speed: 0,
    runway: r.id,
    exitFix: 'OPAKA',
    exitAltitude: 10000,
  });
}

function runUntil(sim: Simulation, seconds: number, stop: (e: SimEvent) => boolean): SimEvent[] {
  const seen: SimEvent[] = [];
  for (let i = 0; i < ticks(seconds, sim); i++) {
    sim.step();
    for (const e of sim.drainEvents()) {
      seen.push(e);
      if (stop(e)) return seen;
    }
  }
  return seen;
}

function until(sim: Simulation, seconds: number, done: () => boolean): void {
  for (let i = 0; i < ticks(seconds, sim) && !done(); i++) sim.step();
}

function along(ac: Aircraft): number {
  return alongRunwayNm(findRunway(VABB, ac.runway!)!, ac.x, ac.y) * 1852;
}

test('parser: TI, and H with a runway or an intersection for a departure', () => {
  assert.deepEqual(parseCommand('IGO1 TI'), { ok: true, callsign: 'IGO1', commands: [{ type: 'takeoff', callsign: 'IGO1', immediate: true }] });
  assert.deepEqual(parseCommand('IGO1 TI 27 N4'), {
    ok: true,
    callsign: 'IGO1',
    commands: [{ type: 'takeoff', callsign: 'IGO1', runway: '27', intersection: 'N4', immediate: true }],
  });
  assert.deepEqual(parseCommand('IGO1 H N6'), { ok: true, callsign: 'IGO1', commands: [{ type: 'holdShort', callsign: 'IGO1', intersection: 'N6' }] });
  assert.deepEqual(parseCommand('IGO1 H 27 N6'), {
    ok: true,
    callsign: 'IGO1',
    commands: [{ type: 'holdShort', callsign: 'IGO1', runway: '27', intersection: 'N6' }],
  });
  assert.deepEqual(parseCommand('IGO1 H 27'), { ok: true, callsign: 'IGO1', commands: [{ type: 'holdShort', callsign: 'IGO1', runway: '27' }] });
  // Airborne holds are unchanged.
  assert.deepEqual(parseCommand('AIC1 H OPAKA L'), { ok: true, callsign: 'AIC1', commands: [{ type: 'hold', callsign: 'AIC1', fix: 'OPAKA', turn: 'L' }] });
});

test('immediate takeoff lines up and rolls in 3 s, from the holding point or while lining up', () => {
  const sim = mumbai();
  const a = departure(sim, '27', 'IGO1');
  const r = sim.command({ type: 'takeoff', callsign: 'IGO1', immediate: true });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /cleared for immediate takeoff runway 27/);
  assert.equal(a.groundSec, 3);
  sim.run(ticks(3, sim));
  assert.equal(a.status, 'rolling');

  const sim2 = mumbai();
  const b = departure(sim2, '09', 'IGO2');
  sim2.command({ type: 'lineUp', callsign: 'IGO2' });
  sim2.run(ticks(2, sim2));
  assert.equal(b.groundSec, 8);
  sim2.command({ type: 'takeoff', callsign: 'IGO2', immediate: true });
  assert.equal(b.groundSec, 3, 'the rest of the line-up is hurried');
});

test('A on a lined-up departure: it vacates ahead at the nearest exit, then holds short again', () => {
  const sim = mumbai();
  const a = departure(sim, '27', 'IGO1');
  sim.command({ type: 'lineUp', callsign: 'IGO1' });
  runUntil(sim, 20, (e) => e.type === 'linedUp');
  const r = sim.command({ type: 'goAround', callsign: 'IGO1' });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /line-up cancelled, vacate runway 27 via N4/);
  assert.ok(a.aborting);
  assert.deepEqual(a.vacate?.name, 'N4');
  // It occupies the runway until it turns off.
  assert.match(sim.command({ type: 'takeoff', callsign: 'IGO1' }).message, /vacating/);
  const other = departure(sim, '27', 'IGO2');
  assert.match(sim.command({ type: 'lineUp', callsign: 'IGO2' }).message, /occupied by IGO1/);
  sim.run(ticks(20, sim));
  assert.ok(a.speed > 10 && a.speed <= 15, `taxiing at about 15 kt, got ${a.speed}`);
  assert.ok(along(a) > 50, 'moved down the runway');
  const seen = runUntil(sim, 120, (e) => e.type === 'vacated');
  const v = seen.find((e) => e.type === 'vacated');
  assert.ok(v && v.type === 'vacated' && v.exit === 'N4', 'vacated via N4');
  assert.equal(a.status, 'waiting');
  assert.ok(!a.aborting);
  assert.ok(along(a) < 1, 'back at the full-length holding point');
  assert.equal(sim.command({ type: 'lineUp', callsign: 'IGO2' }).ok, true);
  void other;
});

test('a rejected takeoff stops, then vacates at the next exit ahead', () => {
  const sim = mumbai();
  const a = departure(sim, '27', 'IGO1');
  sim.command({ type: 'takeoff', callsign: 'IGO1' });
  until(sim, 60, () => a.status === 'rolling' && a.speed > 80);
  assert.equal(sim.command({ type: 'goAround', callsign: 'IGO1' }).ok, true);
  until(sim, 60, () => a.speed === 0);
  assert.equal(a.status, 'lineup');
  const stop = along(a);
  assert.ok(a.vacate, 'heading for an exit');
  assert.ok(a.vacate!.alongNm * 1852 > stop, 'the exit is ahead of where it stopped');
  const seen = runUntil(sim, 300, (e) => e.type === 'vacated');
  const v = seen.find((e) => e.type === 'vacated');
  assert.ok(v && v.type === 'vacated' && v.exit !== undefined);
  assert.equal(a.status, 'waiting');
});

test('H N6 sends a waiting departure to an intersection holding point; W and T use it', () => {
  const sim = mumbai();
  const small = departure(sim, '27', 'IGO1', 'AT76');
  const r = sim.command({ type: 'holdShort', callsign: 'IGO1', intersection: 'N6' });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /holding point N6, hold short runway 27, 2,000 m available/);
  assert.equal(small.fromIntersection, 'N6');
  assert.ok(Math.abs(along(small) - (3480 - 2000)) < 60, `at N6, ${along(small)} m`);
  const w = sim.command({ type: 'lineUp', callsign: 'IGO1' });
  assert.match(w.message, /IGO1 via N6, line up and wait runway 27/);
  assert.equal(small.fromIntersection, 'N6');

  // A heavy cannot be given an intersection without enough runway.
  const big = departure(sim, '27', 'AIC1', 'B77W');
  assert.match(sim.command({ type: 'holdShort', callsign: 'AIC1', intersection: 'N6' }).message, /unable/);
  // H 27 (full length) clears an assigned holding point.
  const c = departure(sim, '27', 'IGO3', 'AT76');
  sim.command({ type: 'holdShort', callsign: 'IGO3', intersection: 'N4' });
  assert.equal(sim.command({ type: 'holdShort', callsign: 'IGO3', runway: '27' }).ok, true);
  assert.equal(c.fromIntersection, null);
  assert.ok(along(c) < 1);
  void big;
});

test('multiple line-ups: a small aircraft at an intersection goes first while a heavy lines up behind it', () => {
  const sim = mumbai();
  const small = departure(sim, '27', 'IGO1', 'AT76');
  const big = departure(sim, '27', 'AIC1', 'B77W');
  sim.command({ type: 'holdShort', callsign: 'IGO1', intersection: 'N6' });
  assert.equal(sim.command({ type: 'lineUp', callsign: 'IGO1' }).ok, true);
  // The heavy lines up at the threshold, 1,480 m behind.
  const w = sim.command({ type: 'lineUp', callsign: 'AIC1' });
  assert.equal(w.ok, true, w.message);
  until(sim, 15, () => small.groundSec === 0 && big.groundSec === 0);
  // The heavy cannot go with the small one on the runway ahead of it...
  assert.match(sim.command({ type: 'takeoff', callsign: 'AIC1' }).message, /occupied by IGO1/);
  // ...but the small one can go with the heavy waiting behind it.
  const t = sim.command({ type: 'takeoff', callsign: 'IGO1' });
  assert.equal(t.ok, true, t.message);
  runUntil(sim, 120, (e) => e.type === 'tookOff' && e.callsign === 'IGO1');
  assert.equal(small.status, 'airborne');
  // Heavier behind lighter: no wake wait.
  const t2 = sim.command({ type: 'takeoff', callsign: 'AIC1' });
  assert.equal(t2.ok, true, t2.message);
});

test('multiple line-ups need room, and never ahead of a departure cleared to roll', () => {
  const sim = mumbai();
  const a = departure(sim, '27', 'IGO1', 'AT76');
  const b = departure(sim, '27', 'IGO2', 'AT76');
  sim.command({ type: 'lineUp', callsign: 'IGO1' });
  // Same point: no.
  assert.match(sim.command({ type: 'lineUp', callsign: 'IGO2' }).message, /occupied by IGO1/);
  // At N6, 1,480 m ahead of a departure lined up and waiting: yes.
  assert.equal(sim.command({ type: 'lineUp', callsign: 'IGO2', runway: '27', intersection: 'N6' }).ok, true);

  const sim2 = mumbai();
  departure(sim2, '27', 'IGO1', 'AT76');
  departure(sim2, '27', 'IGO2', 'AT76');
  sim2.command({ type: 'takeoff', callsign: 'IGO1' });
  // Ahead of one cleared for takeoff: no.
  assert.match(sim2.command({ type: 'lineUp', callsign: 'IGO2', runway: '27', intersection: 'N6' }).message, /occupied by IGO1/);
  void a;
  void b;
});
