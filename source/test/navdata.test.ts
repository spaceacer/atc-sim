// Navigation database (0.21.0): real-world data, source attribution, the
// airspace builder, and traffic using real gates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, bearing, distance, findFix } from '../src/engine/index.js';
import {
  DATASETS,
  allPoints,
  airwayIndex,
  bearingDeg,
  buildAirspaceNav,
  parseAipCoord,
  validateDataset,
  type NavDataset,
} from '../src/data/nav/index.js';
import { project } from '../src/data/geo.js';
import { MAPS, makeScenario } from '../src/data/scenarios.js';
import { VABB } from '../src/data/airports/vabb.js';
import { VOBL } from '../src/data/airports/vobl.js';
import { PARAM_SIZE } from '../src/ai/actions.js';
import { parseCommand } from '../src/commands/parser.js';
import { ticks } from './helpers.js';

test('AIP coordinates parse as printed; malformed ones are refused', () => {
  const bbb = parseAipCoord('190511.19N 0725227.12E')!;
  assert.ok(Math.abs(bbb.lat - (19 + 5 / 60 + 11.19 / 3600)) < 1e-9);
  assert.ok(Math.abs(bbb.lon - (72 + 52 / 60 + 27.12 / 3600)) < 1e-9);
  for (const bad of ['185502N 732525E', '186002N 0732525E', '185502 0732525E', '']) assert.equal(parseAipCoord(bad), null, bad);
});

test('every dataset validates: identifiers, coordinates, sources with currency, no duplicates', () => {
  for (const ds of DATASETS) {
    const issues = validateDataset(ds);
    assert.deepEqual(issues, [], `${ds.country}: ${issues.map((i) => i.message).join('; ')}`);
    assert.ok(ds.sources.length > 0);
    for (const s of ds.sources) {
      assert.match(s.url, /^https:\/\//);
      assert.match(s.effective, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(s.amendment, /AMDT/);
    }
    for (const r of [...ds.navaids, ...ds.waypoints]) assert.ok(ds.sources.some((s) => s.id === r.source), `${r.ident} has a source`);
  }
});

test('validation catches duplicates, bad identifiers, unknown sources and withdrawn-looking data', () => {
  const src = { id: 'S', authority: 'A', title: 'T', url: 'https://x', amendment: 'AMDT 1', effective: '2026-01-01', retrieved: '2026-01-02' };
  const ds: NavDataset = {
    country: 'ZZ',
    firs: [],
    sources: [src],
    coverage: [{ label: 'all', south: -90, west: -180, north: 90, east: 180 }],
    navaids: [{ ident: 'ABCD', name: 'X', type: 'VOR', freq: '110.0 MHz', coord: '100000N 0100000E', source: 'S' }],
    waypoints: [
      { ident: 'ALPHA', coord: '100000N 0100000E', airways: ['W1'], usage: 'enroute', source: 'S' },
      { ident: 'ALPHA', coord: '100010N 0100000E', airways: ['W1', 'W1'], usage: 'enroute', source: 'NOPE' },
      { ident: 'BRAVO', coord: '106000N 0100000E', airways: ['not a route'], usage: 'enroute', source: 'S' },
    ],
    procedures: [],
  };
  const msgs = validateDataset(ds).map((i) => i.message).join('\n');
  assert.match(msgs, /ABCD: malformed identifier/);
  assert.match(msgs, /ALPHA duplicates/);
  assert.match(msgs, /unknown source NOPE/);
  assert.match(msgs, /route listed twice/);
  assert.match(msgs, /BRAVO: malformed coordinates/);
  assert.match(msgs, /ALPHA appears 2 times/);
});

test('India: Mumbai and Bengaluru navaids and route points match the AIP', () => {
  const pts = new Map(allPoints().map((p) => [p.ident, p]));
  // Spot checks against AIP India ENR 4.1 (AMDT 11-26) and ENR 4.4 (AMDT 10-26).
  assert.equal(pts.get('BBB')?.kind, 'vor');
  assert.equal((pts.get('BBB')?.record as { freq: string }).freq, '116.600 MHz');
  assert.equal(pts.get('MUBKU')?.record.coord, '185502N 0732525E');
  assert.deepEqual(pts.get('MUBKU')?.airways, ['V108', 'W134']);
  assert.equal(pts.get('SAI')?.kind, 'ndb');
  // Withdrawn (struck-through) routes are not carried.
  assert.ok(!pts.get('ADKAL')?.airways.includes('W42'));
  // Airways can be listed with their points.
  assert.ok(airwayIndex([...pts.values()]).get('W134')?.includes('MIDOK'));
});

test('Mumbai and Bengaluru: real fixes at their AIP positions, generated ones marked and never under a real name', () => {
  const realNames = new Set(allPoints().map((p) => p.ident));
  for (const [airport, arp] of [[VABB, { lat: 19.088699, lon: 72.867897 }], [VOBL, { lat: 13.1979, lon: 77.706299 }]] as const) {
    const real = airport.fixes.filter((f) => f.source === 'real');
    assert.ok(real.length >= 3, `${airport.icao} has real fixes`);
    for (const f of real) {
      const p = allPoints().find((q) => q.ident === f.name)!;
      const at = project(arp, p);
      assert.ok(Math.hypot(at.x - f.x, at.y - f.y) < 0.01, `${f.name} at its AIP position`);
    }
    for (const f of airport.fixes.filter((g) => g.kind !== 'exit' && g.source !== 'real')) {
      assert.equal(f.source, 'generated');
      assert.ok(!realNames.has(f.name), `${f.name} is generated and must not borrow a real name`);
    }
    assert.ok(airport.navDataSources?.some((s) => /AIP India, ENR 4\.4.*effective 2026-10-29/.test(s)));
  }
  // The waypoint on the HAL VOR is accepted but drawn once.
  assert.equal(findFix(VOBL, 'UGRIX')?.sameAs, 'BBG');
});

test('exit and entry gates sit on the boundary, on the track toward a real fix outside the airspace', () => {
  for (const airport of [VABB, VOBL]) {
    const { halfWidth: hw, halfHeight: hh } = airport.boundary;
    const gates = airport.fixes.filter((f) => f.kind === 'exit');
    assert.ok(gates.length >= 6, `${airport.icao}: ${gates.length} gates`);
    const real = new Set(allPoints().map((p) => p.ident));
    for (const g of gates) {
      assert.ok(Math.abs(Math.abs(g.x) - hw) < 0.01 || Math.abs(Math.abs(g.y) - hh) < 0.01, `${g.name} on the boundary`);
      assert.ok(g.toward && real.has(g.toward.name), `${g.name} leads toward a real fix`);
      assert.ok(Math.abs(((bearing(0, 0, g.x, g.y) - g.toward!.bearing + 540) % 360) - 180) < 3, `${g.name} on the bearing of ${g.toward!.name}`);
    }
    // Spread around the compass: no two gates within 25 degrees.
    const brgs = gates.map((g) => g.toward!.bearing).sort((a, b) => a - b);
    for (let i = 1; i < brgs.length; i++) assert.ok(brgs[i] - brgs[i - 1] >= 24);
    assert.deepEqual(airport.entryGates?.map((e) => e.name), gates.map((g) => g.name));
  }
});

test('the builder is global: procedures give the gates, uncovered places are reported, clashing names dropped', () => {
  const src = { id: 'ZZ-AIP', authority: 'Test', title: 'Test AIP', url: 'https://example.org', amendment: 'AIRAC AMDT 1', effective: '2026-01-01', retrieved: '2026-01-02' };
  const ds: NavDataset = {
    country: 'ZZ',
    firs: ['ZZZZ'],
    sources: [src],
    coverage: [{ label: 'test', south: 0, west: 0, north: 2, east: 2 }],
    navaids: [{ ident: 'ZZV', name: 'TEST', type: 'VOR/DME', freq: '113.0 MHz', coord: '010000N 0010000E', source: 'ZZ-AIP' }],
    waypoints: [
      { ident: 'NORTH', coord: '014500N 0010000E', airways: ['A1'], usage: 'both', source: 'ZZ-AIP' },
      { ident: 'SOUTH', coord: '001500N 0010000E', airways: ['A1'], usage: 'both', source: 'ZZ-AIP' },
      { ident: 'EASTT', coord: '010000N 0014500E', airways: [], usage: 'terminal', source: 'ZZ-AIP' },
      { ident: 'INSID', coord: '010500N 0010500E', airways: [], usage: 'terminal', source: 'ZZ-AIP' },
    ],
    procedures: [
      { airport: 'ZZAA', kind: 'SID', ident: 'NORT1A', runways: ['09'], fixes: ['INSID', 'NORTH'], source: 'ZZ-AIP' },
      { airport: 'ZZAA', kind: 'STAR', ident: 'SOUT1A', runways: ['09'], fixes: ['SOUTH', 'INSID'], source: 'ZZ-AIP' },
    ],
  };
  const arp = { lat: 1, lon: 1 };
  const nav = buildAirspaceNav(arp, { halfWidth: 20, halfHeight: 20 }, {
    icao: 'ZZAA',
    datasets: [ds],
    generated: [{ name: 'INSID', x: 1, y: 1, kind: 'fix' }, { name: 'HOMER', x: 2, y: 2, kind: 'fix' }],
  });
  assert.equal(nav.gateBasis, 'procedures');
  assert.deepEqual(nav.fixes.filter((f) => f.kind === 'exit').map((f) => f.name), ['NORTH']); // the SID's last fix
  assert.deepEqual(nav.entryGates.map((g) => g.name), ['SOUTH']); // the STAR's first fix
  assert.deepEqual(nav.entryGates[0], { name: 'SOUTH', x: 0, y: -20 });
  assert.deepEqual(nav.fixes.filter((f) => f.source === 'real').map((f) => f.name), ['ZZV', 'INSID']);
  assert.deepEqual(nav.fixes.filter((f) => f.kind !== 'exit' && f.source === 'generated').map((f) => f.name), ['HOMER']);
  assert.match(nav.notes.join('\n'), /generated fix INSID dropped/);
  assert.deepEqual(nav.sources, ['Test AIP, AIRAC AMDT 1, effective 2026-01-01']);

  // Without procedures: the en-route network (fixes on airways, VORs), not terminal points with no route.
  const enroute = buildAirspaceNav(arp, { halfWidth: 20, halfHeight: 20 }, { icao: 'ZZBB', datasets: [ds] });
  assert.equal(enroute.gateBasis, 'en-route network');
  assert.deepEqual(enroute.entryGates.map((g) => g.name).sort(), ['NORTH', 'SOUTH']);

  // Somewhere no dataset covers: no real data, and it says so.
  const nowhere = buildAirspaceNav({ lat: 50, lon: 50 }, { halfWidth: 20, halfHeight: 20 }, { icao: 'ZZCC', datasets: [ds] });
  assert.equal(nowhere.gateBasis, 'none');
  assert.match(nowhere.notes.join('\n'), /no navigation dataset covers ZZCC/);
  assert.ok(Math.abs(bearingDeg(arp, { lat: 2, lon: 1 })) < 1e-9);
});

test('every map keeps its fixes within reach of the AI direct-to action', () => {
  for (const m of MAPS) {
    if (m.airport.procedures) {
      // Airports with published procedures have more fixes than the action can index: the exit gates
      // come first (a departure's own gate is also reachable with the direct_exit action).
      const gates = m.airport.fixes.filter((f) => f.kind === 'exit').length;
      assert.ok(m.airport.fixes.slice(0, gates).every((f) => f.kind === 'exit'), `${m.id}: gates first`);
      continue;
    }
    assert.ok(m.airport.fixes.length <= PARAM_SIZE, `${m.id}: ${m.airport.fixes.length} fixes`);
  }
});

test('arrivals come in at the entry gates; departures are assigned real gates; both replay exactly', () => {
  for (const id of ['vabb', 'vobl']) {
    const sim = new Simulation(makeScenario(5, id));
    const airport = sim.scenario.airport;
    const gates = airport.entryGates!;
    const seen = new Set<string>();
    for (let i = 0; i < ticks(40 * 60, sim); i++) {
      sim.step();
      for (const e of sim.drainEvents()) {
        if (e.type !== 'spawned' || !e.isArrival) continue;
        const m = / via (\w+)$/.exec(e.where);
        assert.ok(m, `"${e.where}" names the gate`);
        const gate = gates.find((g) => g.name === m![1])!;
        const ac = sim.getState().aircraft.find((a) => a.callsign === e.callsign)!;
        assert.ok(distance(ac.x, ac.y, gate.x, gate.y) <= 3.01 + 4, `${e.callsign} near ${gate.name}`);
        seen.add(gate.name);
      }
    }
    assert.ok(seen.size >= 3, `${id}: arrivals from ${[...seen].join(', ')}`);
    for (const d of sim.getState().aircraft.filter((a) => !a.isArrival)) {
      assert.equal(findFix(airport, d.exitFix!)?.kind, 'exit');
      assert.ok(findFix(airport, d.exitFix!)?.toward, `${d.exitFix} is a gate toward a real fix`);
    }
  }
});

test('commands accept navaid idents: 3-letter VORs and 2-letter NDBs', () => {
  const r = parseCommand('IGO1 C BBB NMB SO');
  assert.ok(r.ok);
  assert.deepEqual(r.commands, [{ type: 'direct', callsign: 'IGO1', fixes: ['BBB', 'NMB', 'SO'] }]);
  const sim = new Simulation(makeScenario(1, 'vabb', { arrivals: { minIntervalSec: 60, maxIntervalSec: 60, firstSec: 0, max: 0 }, departures: { minIntervalSec: 60, maxIntervalSec: 60, firstSec: 0, max: 0 } }));
  sim.addAircraft({ callsign: 'IGO1', x: 20, y: 10, altitude: 6000, heading: 270, speed: 250 });
  assert.equal(sim.command({ type: 'direct', callsign: 'IGO1', fixes: ['NMB', 'DOGAP'] }).ok, true);
});
