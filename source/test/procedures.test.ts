// Airports built from published procedure data (FAA CIFP, 0.27.0): the ARINC 424
// reader, the airport builder, and the engine flying SIDs, STARs, approaches and holds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, findFix, findRunway, stateHash, type Aircraft, type Scenario, type Wind } from '../src/engine/index.js';
import { MAPS, findMap, makeScenario } from '../src/data/scenarios.js';
import { parseAltitude, parseCifpLatLon, parseLeg, parseMagVar } from '../tools/cifp/arinc424.js';
import { approachRunway, oppositeId, projectAzimuthal, runwaysOf } from '../src/data/procedures/build.js';
import { KSFO_CIFP } from '../src/data/procedures/faa/ksfo.js';
import { KSFO } from '../src/data/airports/ksfo.js';
import { parseCommand } from '../src/commands/parser.js';
import { AutonomousController } from '../src/autonomy/controller.js';
import { ticks } from './helpers.js';

const PROC_MAPS = MAPS.filter((m) => m.airport.procedures);
const NONE = { minIntervalSec: 60, maxIntervalSec: 60, firstSec: 0, max: 0 };
const WEST: Wind = { direction: 280, speed: 12 };

function quiet(airportId: string, wind: Wind = WEST): Scenario {
  return { seed: 1, airport: findMap(airportId).airport, traffic: { arrivals: NONE, departures: NONE }, weather: { initialWind: wind, variable: false } };
}

let serial = 0;
const nextCallsign = () => `TST${++serial}`;

function spawnArrival(sim: Simulation, x: number, y: number, altitude: number, heading: number, speed = 250): Aircraft {
  const r = sim.command({ type: 'devSpawn', callsign: nextCallsign(), aircraftType: 'A320', arrival: true, x, y, altitude, heading, speed });
  assert.ok(r.ok, r.message);
  return sim.getState().aircraft[sim.getState().aircraft.length - 1];
}

// ---------------------------------------------------------------------------
// ARINC 424 reader (records copied from FAACIFP18, cycle 2612)

test('CIFP coordinates, variation and altitudes are read as coded', () => {
  const c = parseCifpLatLon('N37363403', 'W122225483')!;
  assert.ok(Math.abs(c.lat - (37 + 36 / 60 + 34.03 / 3600)) < 1e-9);
  assert.ok(Math.abs(c.lon + (122 + 22 / 60 + 54.83 / 3600)) < 1e-9);
  assert.equal(parseCifpLatLon('N3736340', 'W122225483'), null);
  assert.equal(parseMagVar('E0140'), 14);
  assert.equal(parseMagVar('W0094'), -9.4);
  assert.equal(parseAltitude('FL270'), 27000);
  assert.equal(parseAltitude('06000'), 6000);
  assert.equal(parseAltitude('     '), undefined);
});

test('CIFP legs: fix, path terminator, altitude window, speed, hold and approach roles', () => {
  const epick = parseLeg('SUSAP KSFOK2ESERFR45RW28B 040EPICKK2PC0E       TF                                 B 1500010000                             147761913');
  assert.equal(epick.fix, 'EPICK');
  assert.equal(epick.pt, 'TF');
  assert.deepEqual(epick.alt, { kind: 'between', ft: 15000, ft2: 10000, code: 'B' });
  const nrrli = parseLeg('SUSAP KSFOK2ESERFR45RW28B 020NRRLIK2PC0E       TF                                 + FL200          280                     147741913');
  assert.deepEqual(nrrli.alt, { kind: 'atOrAbove', ft: 20000, code: '+' });
  assert.deepEqual(nrrli.speed, { kind: 'at', kt: 280 });
  const hold = parseLeg('SUSAP KSFOK2FI28L  I      050OLYMMK2PC0EE  L   HM                     2752T010    + 04000                           0 DS   148941310');
  assert.equal(hold.pt, 'HM');
  assert.equal(hold.turn, 'L');
  assert.equal(hold.courseMag, 275.2);
  assert.equal(hold.holdMin, 1);
  const faf = parseLeg('SUSAP KSFOK2FI28L  I      020DUYETK2PC0E  F    CF ISFOK2      1038007728400043PI  H 0180001800            SFO   K2D 0 DS   148912107');
  assert.equal(faf.role, 'FAF');
  assert.equal(faf.alt?.kind, 'atOrAbove');
  assert.equal(faf.alt?.ft, 1800);
  const map = parseLeg('SUSAP KSFOK2FI28L  I      030RW28LK2PG0GY M    CF ISFOK2      1038001928400057PI    00065             -285          0 DS   148921503');
  assert.equal(map.role, 'MAP');
  assert.equal(map.fix, 'RW28L');
});

test('runway and procedure identifiers', () => {
  assert.equal(oppositeId('28L'), '10R');
  assert.equal(oppositeId('09'), '27');
  assert.equal(oppositeId('18C'), '36C');
  assert.equal(oppositeId('36'), '18');
  const ids = ['01L', '01R', '10L', '10R', '19L', '19R', '28L', '28R'];
  assert.deepEqual(runwaysOf('RW28B', ids), ['28L', '28R']);
  assert.deepEqual(runwaysOf('RW01R', ids), ['01R']);
  assert.deepEqual(runwaysOf('ALL', ids), ids);
  assert.equal(runwaysOf('INYOE', ids), null);
  assert.equal(approachRunway('I28L'), '28L');
  assert.equal(approachRunway('R19RY'), '19R');
  assert.equal(approachRunway('H25-X'), '25');
  assert.equal(approachRunway('VOR-A'), null);
});

// ---------------------------------------------------------------------------
// Built airports: published data, published order

test('every procedure airport: runways, fixes, procedures and holds are consistent', () => {
  assert.ok(PROC_MAPS.length >= 15);
  for (const m of PROC_MAPS) {
    const a = m.airport;
    const b = a.boundary;
    const names = new Set<string>();
    for (const f of a.fixes) {
      assert.ok(!names.has(f.name), `${a.icao}: fix ${f.name} twice`);
      names.add(f.name);
      if (f.kind === 'exit') {
        assert.equal(f.source, 'generated', `${a.icao} ${f.name}`);
        const onEdge = Math.abs(Math.abs(f.x) - b.halfWidth) < 0.01 || Math.abs(Math.abs(f.y) - b.halfHeight) < 0.01;
        assert.ok(onEdge, `${a.icao}: gate ${f.name} on the boundary`);
      } else {
        assert.equal(f.source, 'real', `${a.icao} ${f.name}`);
        assert.ok(Math.abs(f.x) < b.halfWidth && Math.abs(f.y) < b.halfHeight, `${a.icao}: ${f.name} inside`);
      }
    }
    for (const r of a.runways) {
      assert.ok(findRunway(a, r.oppositeId), `${a.icao} ${r.id}: opposite end`);
      assert.ok(a.preferredRunways.length > 0);
    }
    assert.ok(a.procedures!.some((p) => p.kind === 'STAR'), `${a.icao}: STARs`);
    assert.ok(a.procedures!.some((p) => p.kind === 'SID'), `${a.icao}: SIDs`);
    assert.ok(a.procedures!.some((p) => p.kind === 'APPROACH'), `${a.icao}: approaches`);
    assert.ok(a.fixes.some((f) => f.kind === 'exit'), `${a.icao}: exit gates`);
    for (const p of a.procedures!) {
      for (const r of p.runways) assert.ok(findRunway(a, r), `${a.icao} ${p.id}: runway ${r}`);
      // Every leg is a known fix, in the published order of the path.
      let at = -1;
      for (const l of p.legs) {
        const f = findFix(a, l.fix);
        assert.ok(f, `${a.icao} ${p.id}: fix ${l.fix}`);
        if (f.kind === 'exit') {
          assert.equal(l.fix, p.exitGate, `${a.icao} ${p.id}: the gate is the SID's last leg`);
          continue;
        }
        const i = p.path.indexOf(l.fix, at + 1);
        assert.ok(i > at, `${a.icao} ${p.id}: ${l.fix} out of published order (${p.path.join(' ')})`);
        at = i;
      }
      if (p.kind === 'STAR') {
        assert.ok(p.entry, `${a.icao} ${p.id}: entry`);
        const e = p.entry!;
        const onEdge = Math.abs(Math.abs(e.x) - b.halfWidth) < 0.01 || Math.abs(Math.abs(e.y) - b.halfHeight) < 0.01;
        assert.ok(onEdge, `${a.icao} ${p.id}: entry on the boundary`);
        // The STAR's legs are the published path from where it enters the airspace to its end, nothing skipped.
        const real = p.path.filter((n) => !n.startsWith('RW'));
        const tail = real.slice(real.length - p.legs.length);
        assert.deepEqual(p.legs.map((l) => l.fix), tail, `${a.icao} ${p.id}`);
      }
      if (p.kind === 'SID' && p.exitGate) assert.equal(findFix(a, p.exitGate)?.kind, 'exit');
    }
    for (const h of a.holds!) {
      assert.ok(findFix(a, h.fix), `${a.icao}: hold fix ${h.fix}`);
      assert.ok(h.inbound > 0 && h.inbound <= 360 && (h.turn === 'L' || h.turn === 'R'));
    }
  }
});

test('KSFO matches the published data: positions, runway geometry, SERFR4 and the ILS 28L hold', () => {
  // Fixes sit at their coded positions (azimuthal equidistant about the airport reference point).
  for (const name of ['FOLET', 'EDDYY', 'LOZIT', 'ARCHI', 'DUYET', 'OLYMM']) {
    const f = findFix(KSFO, name)!;
    const p = projectAzimuthal(KSFO_CIFP.arp, KSFO_CIFP.points[name]);
    assert.ok(Math.abs(f.x - p.x) < 0.002 && Math.abs(f.y - p.y) < 0.002, name);
  }
  // Runway 28L: true heading = magnetic 284 + variation 14 E; landing threshold 300 ft displaced.
  const r28l = findRunway(KSFO, '28L')!;
  assert.ok(Math.abs(r28l.heading - 298) < 1, `28L ${r28l.heading}`);
  assert.equal(r28l.displacedM, 91);
  assert.equal(r28l.approachLabel, 'ILS');
  assert.equal(findRunway(KSFO, '01R')!.ils, false); // no straight-in instrument approach to 01R
  // SERFR4 to runways 28: the coded path in order; legs from where it enters the airspace (EPICK lies outside).
  const serfr = KSFO.procedures!.find((p) => p.name === 'SERFR4' && p.runways.includes('28L'))!;
  assert.deepEqual(serfr.path, ['SERFR', 'NRRLI', 'WWAVS', 'EPICK', 'FOLET', 'EDDYY']);
  assert.deepEqual(serfr.legs.map((l) => l.fix), ['FOLET', 'EDDYY']);
  assert.equal(findFix(KSFO, 'EPICK'), undefined);
  const bdega = KSFO.procedures!.find((p) => p.name === 'BDEGA4' && p.runways.includes('28L'))!;
  assert.deepEqual(bdega.legs.find((l) => l.fix === 'LOZIT')!.alt, { kind: 'between', ft: 16000, ft2: 14000 });
  assert.deepEqual(serfr.legs.find((l) => l.fix === 'EDDYY')!.alt, { kind: 'at', ft: 6000 });
  assert.deepEqual(serfr.legs.find((l) => l.fix === 'FOLET')!.speed, { kind: 'at', kt: 240 });
  // Missed approach hold at OLYMM: 275.2 magnetic + 14 = 289.2 true, left turns, 1-minute legs.
  const hold = KSFO.holds!.find((h) => h.fix === 'OLYMM')!;
  assert.equal(hold.inbound, 289.2);
  assert.equal(hold.turn, 'L');
  assert.equal(hold.legSec, 60);
  // The ILS 28L final: HEMAN (intermediate fix), DUYET (final approach fix) on the extended centreline.
  const ils = KSFO.procedures!.find((p) => p.id === 'I28L')!;
  assert.deepEqual(ils.legs.map((l) => l.fix), ['HEMAN', 'DUYET']);
  assert.equal(ils.legs[1].role, 'FAF');
  for (const name of ['HEMAN', 'DUYET']) {
    const f = findFix(KSFO, name)!;
    const h = (r28l.heading * Math.PI) / 180;
    const cross = (f.x - r28l.thresholdX) * Math.cos(h) - (f.y - r28l.thresholdY) * Math.sin(h);
    assert.ok(Math.abs(cross) < 0.15, `${name} ${cross} nm off the centreline`);
  }
});

// ---------------------------------------------------------------------------
// The engine flying them

test('arrivals enter where a STAR for a runway in use enters the airspace, heading along it, with no route until cleared; departures wait with no route either', () => {
  for (const m of PROC_MAPS) {
    const sim = new Simulation(makeScenario(3, m.id));
    const a = sim.scenario.airport;
    let arrivals = 0;
    let departures = 0;
    for (let i = 0; i < ticks(25 * 60, sim) && (arrivals < 3 || departures < 3); i++) {
      sim.step();
      for (const e of sim.drainEvents()) {
        if (e.type !== 'spawned') continue;
        const ac = sim.getState().aircraft.find((x) => x.callsign === e.callsign)!;
        // Nothing is flown without a clearance: no route, no procedure, heading mode.
        assert.equal(ac.lateralMode, 'heading', `${m.id} ${e.callsign}`);
        assert.deepEqual(ac.route, []);
        assert.ok(!ac.procedure, `${m.id} ${e.callsign} procedure ${ac.procedure}`);
        if (e.isArrival) {
          arrivals++;
          const name = /expecting the (\S+) arrival/.exec(e.where)?.[1];
          const star = a.procedures!.find(
            (p) => p.kind === 'STAR' && p.name === name && p.entry!.x === ac.x && p.entry!.y === ac.y && p.runways.some((r) => sim.getState().runwaysInUse.includes(r)),
          );
          assert.ok(star, `${m.id} ${e.callsign}: ${e.where}`);
          assert.equal(ac.heading, Math.round(star!.entry!.heading) || 360);
        } else {
          departures++;
          const exit = findFix(a, ac.exitFix!);
          assert.equal(exit?.kind, 'exit', `${m.id} ${e.callsign} exit ${ac.exitFix}`);
          const sids = a.procedures!.filter((p) => p.kind === 'SID' && p.runways.includes(ac.runway!));
          if (sids.length > 0) assert.ok(sids.some((p) => p.exitGate === ac.exitFix), `${m.id} ${e.callsign}: ${ac.exitFix} is a gate of a SID from ${ac.runway}`);
        }
      }
    }
    assert.ok(arrivals >= 3 && departures >= 3, `${m.id}: ${arrivals} arrivals, ${departures} departures`);
  }
});

test('with no controller, nothing turns by itself: arrivals keep their heading, departures fly runway heading', () => {
  for (const id of ['ksfo', 'katl', 'kege']) {
    const sim = new Simulation(makeScenario(5, id));
    const headings = new Map<string, number>();
    let departed = 0;
    for (let i = 0; i < ticks(30 * 60, sim); i++) {
      sim.step();
      for (const e of sim.drainEvents()) if (e.type === 'spawned' && !e.isArrival) sim.command({ type: 'takeoff', callsign: e.callsign });
      for (const ac of sim.getState().aircraft) {
        assert.ok(ac.lateralMode === 'heading', `${id} ${ac.callsign} ${ac.lateralMode}`);
        assert.deepEqual(ac.route, []);
        if (ac.status !== 'airborne') continue;
        if (!ac.isArrival) departed++;
        const h = headings.get(ac.callsign);
        if (h === undefined) headings.set(ac.callsign, ac.targetHeading);
        else assert.equal(ac.targetHeading, h, `${id} ${ac.callsign} turned by itself`);
      }
    }
    assert.ok(departed > 0, `${id}: some departure got airborne`);
  }
});

test('every procedure airport works with the autonomous controller: landings and departures, no losses', () => {
  for (const m of PROC_MAPS) {
    const sim = new Simulation(makeScenario(2, m.id));
    const ctl = new AutonomousController();
    for (let t = 0; t < ticks(40 * 60, sim); t++) {
      if (t % ticks(5, sim) === 0) for (const p of ctl.update(sim.getState(), sim.scenario.airport)) sim.command(p.command);
      sim.step();
      sim.drainEvents();
    }
    const s = sim.getState().stats;
    assert.ok(s.landed >= 2, `${m.id}: ${s.landed} landed`);
    assert.ok(s.departed >= 4, `${m.id}: ${s.departed} departed`);
    assert.equal(s.separationLosses, 0, `${m.id}: separation losses`);
  }
});

test('a procedure airport replays exactly', () => {
  const run = () => {
    const sim = new Simulation(makeScenario(9, 'ksfo'));
    for (let i = 0; i < ticks(20 * 60, sim); i++) sim.step();
    return stateHash(sim.getState());
  };
  assert.equal(run(), run());
});

test('C BDEGA4 joins the arrival ahead; DV descends to each restriction in turn and slows', () => {
  const sim = new Simulation(quiet('ksfo'));
  const a = sim.scenario.airport;
  const lozit = findFix(a, 'LOZIT')!;
  const bdega = findFix(a, 'BDEGA')!;
  // Just before LOZIT, coming from the north-west along the arrival.
  const dx = lozit.x - bdega.x, dy = lozit.y - bdega.y, d = Math.hypot(dx, dy);
  const hdg = Math.round(((Math.atan2(-dx, -dy) * 180) / Math.PI + 360) % 360);
  const ac = spawnArrival(sim, lozit.x + (dx / d) * 3, lozit.y + (dy / d) * 3, 17000, hdg, 290);
  const cs = ac.callsign;
  const join = sim.command({ type: 'procedure', callsign: cs, name: 'BDEGA4' });
  assert.ok(join.ok, join.message);
  let s = sim.getState().aircraft.find((x) => x.callsign === cs)!;
  assert.deepEqual(s.route, ['LOZIT', 'BDEGA', 'CORKK', 'BRIXX']);
  assert.ok(sim.command({ type: 'via', callsign: cs }).ok);
  sim.step();
  s = sim.getState().aircraft.find((x) => x.callsign === cs)!;
  assert.equal(s.targetAltitude, 14000); // LOZIT: between 16,000 and 14,000: down to the floor
  assert.ok(s.targetSpeed <= 280);
  const seen: number[] = [];
  let slowed = false;
  for (let i = 0; i < ticks(20 * 60, sim); i++) {
    sim.step();
    const now = sim.getState().aircraft.find((x) => x.callsign === cs);
    if (!now) break;
    if (seen[seen.length - 1] !== now.targetAltitude) seen.push(now.targetAltitude);
    if (now.targetSpeed <= 250) slowed = true;
    if (now.route.length === 0) break;
  }
  // 14,000 (LOZIT floor), 13,000 (BDEGA at or above), 11,000 (CORKK, BRIXX).
  assert.deepEqual(seen, [14000, 13000, 11000]);
  assert.ok(slowed, 'slowed to 250 for CORKK');
  // An altitude instruction cancels the descent via.
  const f = sim.getState().aircraft.find((x) => x.callsign === cs);
  if (f) {
    assert.ok(sim.command({ type: 'altitude', callsign: cs, altitude: 5000 }).ok);
    assert.equal(sim.getState().aircraft.find((x) => x.callsign === cs)!.via?.altitude ?? false, false);
  }
});

test('direct to a fix on the procedure resumes it after the fix; a heading leaves it', () => {
  const sim = new Simulation(quiet('ksfo'));
  const lozit = findFix(sim.scenario.airport, 'LOZIT')!;
  const cs = spawnArrival(sim, lozit.x - 4, lozit.y + 4, 16000, 135).callsign;
  assert.ok(sim.command({ type: 'procedure', callsign: cs, name: 'BDEGA4' }).ok);
  const r = sim.command({ type: 'direct', callsign: cs, fixes: ['CORKK'] });
  assert.match(r.message, /direct CORKK, then BDEGA4/);
  assert.deepEqual(sim.getState().aircraft.find((x) => x.callsign === cs)!.route, ['CORKK', 'BRIXX']);
  assert.ok(sim.command({ type: 'via', callsign: cs }).ok);
  const h = sim.command({ type: 'heading', callsign: cs, heading: 270 });
  assert.match(h.message, /BDEGA4 and its restrictions cancelled/);
  const s = sim.getState().aircraft.find((x) => x.callsign === cs)!;
  assert.equal(s.procedure, null);
  assert.equal(s.via, null);
});

test('H at a fix with a published hold flies it as published', () => {
  const sim = new Simulation(quiet('ksfo'));
  const olymm = findFix(sim.scenario.airport, 'OLYMM')!;
  const cs = spawnArrival(sim, olymm.x + 5, olymm.y, 6000, 270, 220).callsign;
  const r = sim.command({ type: 'hold', callsign: cs, fix: 'OLYMM' });
  assert.match(r.message, /hold at OLYMM as published, inbound 289, left turns, 1-minute legs/);
  const h = sim.getState().aircraft.find((x) => x.callsign === cs)!.hold!;
  assert.equal(h.inbound, 289.2);
  assert.equal(h.turn, 'L');
  assert.equal(h.legSec, 60);
  // A turn direction given by the controller is a hold of its own (inbound as the aircraft arrives).
  const own = sim.command({ type: 'hold', callsign: cs, fix: 'OLYMM', turn: 'R' });
  assert.match(own.message, /right turns/);
});

test('C I28L then I 28L: flown via the published fixes, captured on the centreline, landed', () => {
  const sim = new Simulation(quiet('ksfo'));
  const archi = findFix(sim.scenario.airport, 'ARCHI')!;
  // East of ARCHI at 7,000 ft, heading west: far from the runway heading, too high for a vectored clearance.
  const cs = spawnArrival(sim, archi.x + 3, archi.y + 1, 7000, 270, 210).callsign;
  const join = sim.command({ type: 'procedure', callsign: cs, name: 'I28L' });
  assert.ok(join.ok, join.message);
  assert.equal(sim.getState().aircraft.find((x) => x.callsign === cs)!.route[0], 'ARCHI');
  assert.ok(sim.command({ type: 'via', callsign: cs }).ok);
  const clr = sim.command({ type: 'land', callsign: cs, runway: '28L' });
  assert.ok(clr.ok, clr.message);
  assert.match(clr.message, /cleared ILS approach via ARCHI and to land runway 28L/);
  let captured = false;
  let landed = false;
  for (let i = 0; i < ticks(20 * 60, sim) && !landed; i++) {
    sim.step();
    for (const e of sim.drainEvents()) {
      if (e.type === 'localizerCaptured' && e.callsign === cs) captured = true;
      if ((e.type === 'touchdown' || e.type === 'landed') && e.callsign === cs) landed = true;
      if (e.type === 'missedApproach' && e.callsign === cs) assert.fail(`missed approach: ${e.reason}`);
    }
  }
  assert.ok(captured, 'localizer captured');
  assert.ok(landed, 'landed');
});

test('departures fly their SID after takeoff; CV keeps to the published speed limit', () => {
  const sim = new Simulation(quiet('ksfo'));
  // WESLA5 from runway 28L to KAYEX: WESLA at or above 2,000 ft and 230 kt, then PORTE, KAYEX.
  const r = sim.command({ type: 'devSpawn', callsign: nextCallsign(), aircraftType: 'A320', arrival: false, runway: '28L', exitFix: 'KAYEX' });
  assert.ok(r.ok, r.message);
  const cs = sim.getState().aircraft[0].callsign;
  const sid = sim.command({ type: 'procedure', callsign: cs, name: 'WESLA5' });
  assert.ok(sid.ok, sid.message);
  const ac = sim.getState().aircraft[0];
  assert.deepEqual(ac.route, ['WESLA', 'PORTE', 'KAYEX']);
  assert.equal(ac.exitFix, 'KAYEX');
  const cv = sim.command({ type: 'via', callsign: cs });
  assert.ok(cv.ok, cv.message);
  assert.ok(sim.command({ type: 'takeoff', callsign: cs }).ok);
  let passedWesla = false;
  let heldSpeed = false;
  for (let i = 0; i < ticks(10 * 60, sim); i++) {
    sim.step();
    const now = sim.getState().aircraft.find((x) => x.callsign === cs);
    if (!now) break;
    if (now.status === 'airborne' && now.route[0] === 'WESLA' && now.targetSpeed === 230) heldSpeed = true;
    if (now.status === 'airborne' && !now.route.includes('WESLA')) passedWesla = true;
  }
  assert.ok(heldSpeed, '230 kt to WESLA');
  assert.ok(passedWesla, 'flew over WESLA');
});

test('the parser reads procedures and descend/climb via', () => {
  assert.deepEqual(parseCommand('UAL12 C SERFR4 DV'), {
    ok: true,
    callsign: 'UAL12',
    commands: [{ type: 'procedure', callsign: 'UAL12', name: 'SERFR4' }, { type: 'via', callsign: 'UAL12' }],
  });
  const app = parseCommand('UAL12 C I28L I 28L');
  assert.ok(app.ok && app.commands[0].type === 'procedure' && app.commands[1].type === 'intercept');
  const cv = parseCommand('UAL12 CV');
  assert.ok(cv.ok && cv.commands[0].type === 'via');
  // Fixes and headings still read as before.
  const d = parseCommand('UAL12 C EPICK C 240 C 11');
  assert.ok(d.ok && d.commands.map((c) => c.type).join() === 'direct,heading,altitude');
});
