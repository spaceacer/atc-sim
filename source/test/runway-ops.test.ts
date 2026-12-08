// Mixed landing and takeoff on crossing runways (0.20.0): only traffic that will
// use the intersection blocks a crossing runway; same-strip traffic still blocks.
// Also traffic information in clearances, and runway exits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, findRunway, alongRunwayNm, runwaysInUse, type Aircraft, type Scenario, type SimEvent } from '../src/engine/index.js';
import { VABB } from '../src/data/airports/vabb.js';
import { ticks } from './helpers.js';

const NONE = { minIntervalSec: 60, maxIntervalSec: 60, firstSec: 0, max: 0 };

/** Mumbai with no random traffic and calm wind, all four runway ends in use (both directions on). */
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

/** An arrival on the extended centreline of `rwy`, `nm` out, cleared to land. */
function arrival(sim: Simulation, rwy: string, nm: number, callsign = 'ARR1', type = 'A320'): Aircraft {
  const r = findRunway(VABB, rwy)!;
  const h = (r.heading * Math.PI) / 180;
  const ac = sim.addAircraft({
    callsign,
    type,
    x: r.thresholdX - Math.sin(h) * nm,
    y: r.thresholdY - Math.cos(h) * nm,
    altitude: VABB.elevation + Math.min(2500, nm * 318),
    heading: r.heading,
    speed: 160,
  });
  const res = sim.command({ type: 'land', callsign, runway: rwy });
  assert.equal(res.ok, true, res.message);
  return ac;
}

/** A departure holding short of `rwy`. */
function departure(sim: Simulation, rwy: string, callsign = 'DEP1'): Aircraft {
  const r = findRunway(VABB, rwy)!;
  return sim.addAircraft({
    callsign,
    type: 'A320',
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

test('an arrival does not go around for traffic lined up on a crossing runway away from the intersection', () => {
  const sim = mumbai();
  departure(sim, '14');
  assert.equal(sim.command({ type: 'lineUp', callsign: 'DEP1' }).ok, true);
  arrival(sim, '27', 6);
  const seen = runUntil(sim, 5 * 60, (e) => e.type === 'touchdown' || e.type === 'missedApproach');
  assert.ok(seen.some((e) => e.type === 'touchdown'), 'should land on 27');
  assert.ok(!seen.some((e) => e.type === 'missedApproach' || e.type === 'runwayConflict' || e.type === 'conflictWarning'));
});

test('traffic lined up on the same runway, at the other end, still sends the arrival around', () => {
  const sim = mumbai();
  departure(sim, '09');
  sim.command({ type: 'lineUp', callsign: 'DEP1' });
  arrival(sim, '27', 6);
  const seen = runUntil(sim, 5 * 60, (e) => e.type === 'touchdown' || e.type === 'missedApproach');
  const missed = seen.find((e) => e.type === 'missedApproach');
  assert.ok(missed && missed.type === 'missedApproach' && /occupied by DEP1/.test(missed.reason));
});

test('a departure cleared for takeoff on a crossing runway blocks it until it is past the intersection', () => {
  const sim = mumbai();
  departure(sim, '14');
  sim.command({ type: 'lineUp', callsign: 'DEP1' });
  runUntil(sim, 15, (e) => e.type === 'linedUp');
  const arr = arrival(sim, '27', 1.2);
  assert.equal(sim.command({ type: 'takeoff', callsign: 'DEP1' }).ok, true);
  const seen = runUntil(sim, 60, (e) => e.type === 'touchdown' || e.type === 'missedApproach');
  // 1.2 nm out at 160 kt the arrival reaches the threshold before the A320 crosses 27 (1,557 m down 14).
  assert.ok(seen.some((e) => e.type === 'runwayConflict'), 'runway conflict expected');
  assert.ok(seen.some((e) => e.type === 'missedApproach'), `go-around expected, got ${arr.status}`);
});

test('line up on a crossing runway while traffic lands; take off once it has passed the intersection', () => {
  const sim = mumbai();
  const dep = departure(sim, '14');
  const arr = arrival(sim, '27', 5);
  runUntil(sim, 5 * 60, (e) => e.type === 'touchdown');
  assert.equal(arr.status, 'rollout');
  // Rolling out towards the intersection: line-up yes, takeoff no.
  const w = sim.command({ type: 'lineUp', callsign: 'DEP1' });
  assert.equal(w.ok, true, w.message);
  assert.match(w.message, /traffic A320 landing runway 27|line up and wait runway 14/);
  const t = sim.command({ type: 'takeoff', callsign: 'DEP1' });
  assert.equal(t.ok, false);
  assert.match(t.message, /occupied by ARR1/);
  // Once the landing aircraft is past the crossing (1,388 m down 27) or off the runway, takeoff is allowed.
  const r27 = findRunway(VABB, '27')!;
  const h = (r27.heading * Math.PI) / 180;
  let ok = false;
  for (let i = 0; i < ticks(120, sim) && !ok; i++) {
    sim.step();
    sim.drainEvents();
    if (dep.status !== 'lineup' || dep.groundSec > 0) continue;
    const along = arr.status === 'rollout' ? ((arr.x - r27.thresholdX) * Math.sin(h) + (arr.y - r27.thresholdY) * Math.cos(h)) * 1852 : Infinity;
    const res = sim.command({ type: 'takeoff', callsign: 'DEP1' });
    if (res.ok) {
      ok = true;
      assert.ok(along > 1388, `cleared with the landing aircraft only ${Math.round(along)} m down 27`);
    }
  }
  assert.ok(ok, 'takeoff never allowed');
});

test('takeoff and line-up clearances mention an arrival close in; landing clearances mention runway traffic', () => {
  const sim = mumbai();
  departure(sim, '27');
  departure(sim, '32', 'DEP2');
  arrival(sim, '27', 4);
  const w = sim.command({ type: 'lineUp', callsign: 'DEP1' });
  assert.match(w.message, /line up and wait runway 27, traffic A320 4\.0 nm final runway 27/);
  // 32 crosses 27: the arrival is traffic for it too.
  const t = sim.command({ type: 'takeoff', callsign: 'DEP2' });
  assert.ok(t.ok, t.message);
  assert.match(t.message, /cleared for takeoff runway 32, traffic A320 4\.0 nm final runway 27/);
  const l = arrival(sim, '27', 9, 'ARR2');
  assert.ok(l);
  const log = sim.drainEvents().filter((e) => e.type === 'commandAccepted').map((e) => (e.type === 'commandAccepted' ? e.message : ''));
  assert.ok(log.some((m) => /ARR2 cleared to land runway 27, traffic A320 (lined up|departing) runway (27|32)/.test(m)), log.join('\n'));
});

test('landing aircraft leave at an exit, at its turn-off speed, and score there', () => {
  const sim = mumbai();
  const arr = arrival(sim, '27', 5);
  runUntil(sim, 5 * 60, (e) => e.type === 'touchdown');
  const t0 = sim.tick;
  assert.ok(arr.exit, 'an exit is chosen at touchdown');
  const seen = runUntil(sim, 180, (e) => e.type === 'landed');
  const landed = seen.find((e) => e.type === 'landed');
  assert.ok(landed && landed.type === 'landed');
  assert.equal(landed.exit, arr.exit!.name);
  assert.ok(Math.abs(landed.speedKt! - (arr.exit!.rapid ? 40 : 15)) <= 2, `left at ${landed.speedKt} kt`);
  const rot = (sim.tick - t0) * sim.dt;
  assert.ok(rot > 30 && rot < 90, `runway occupancy ${rot} s`);
  assert.equal(sim.getState().stats.landed, 1);
});

test('a rapid exit is taken at rapid-exit speed when it is the first one the aircraft can make', () => {
  // Runway 09: right-angle Q at 1,870 m, then rapid exit E1 at 2,347 m. An A320 touching down
  // 300 m past the threshold cannot slow to 15 kt by Q, but can make E1 at 40 kt.
  const sim = mumbai();
  const arr = arrival(sim, '09', 5, 'ARR1', 'A320');
  runUntil(sim, 5 * 60, (e) => e.type === 'touchdown');
  assert.deepEqual(arr.exit && { name: arr.exit.name, rapid: arr.exit.rapid }, { name: 'E1', rapid: true });
  const seen = runUntil(sim, 180, (e) => e.type === 'landed');
  const landed = seen.find((e) => e.type === 'landed');
  assert.ok(landed && landed.type === 'landed');
  assert.ok(Math.abs(landed.speedKt! - 40) <= 2, `left at ${landed.speedKt} kt`);
});

test('the glidepath aims at the touchdown zone: about 50 ft over the threshold, touchdown 300 m beyond it', () => {
  const sim = mumbai();
  const arr = arrival(sim, '27', 5, 'ARR1', 'A320');
  const r = findRunway(VABB, '27')!;
  const along = () => alongRunwayNm(r, arr.x, arr.y) * 1852;
  let atThreshold: number | null = null;
  let touchdownAt: number | null = null;
  for (let i = 0; i < ticks(5 * 60, sim) && touchdownAt === null; i++) {
    sim.step();
    if (atThreshold === null && along() >= 0) atThreshold = arr.altitude - VABB.elevation;
    if (sim.drainEvents().some((e) => e.type === 'touchdown')) touchdownAt = along();
  }
  assert.ok(atThreshold !== null && atThreshold > 30 && atThreshold < 80, `over the threshold at ${atThreshold} ft AGL`);
  assert.ok(touchdownAt !== null && touchdownAt >= 290 && touchdownAt < 360, `touched down ${touchdownAt} m past the threshold`);
});

test('one direction per runway: the end into wind, the preferred end in calm, kept through small shifts', () => {
  const ids = (dir: number, kt: number, prev?: string[]) => runwaysInUse(VABB, { direction: dir, speed: kt }, prev);
  // 270 at 5 kt: 27 and 32, never 09 or 14 as well.
  assert.deepEqual(ids(270, 5).sort(), ['27', '32']);
  // Calm: the preferred ends (27 before 09, 32 before 14).
  assert.deepEqual(ids(0, 0).sort(), ['27', '32']);
  // Wind backs to 090 at 2 kt: 27 keeps going (2 kt tailwind), 3 kt turns it round.
  assert.deepEqual(ids(90, 2, ['27', '32']).filter((r) => r === '27' || r === '09'), ['27']);
  assert.deepEqual(ids(90, 3, ['27', '32']).filter((r) => r === '27' || r === '09'), ['09']);
  // The old rule is still there in developer mode.
  assert.deepEqual(
    runwaysInUse(VABB, { direction: 270, speed: 0 }, undefined, { maxTailwindKt: 5, reopenTailwindKt: 3, bothDirections: true }).sort(),
    ['09', '14', '27', '32'],
  );
});
