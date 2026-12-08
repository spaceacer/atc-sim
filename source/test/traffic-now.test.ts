// Changing the traffic during a session (0.23.0): a logged session command, so replays stay exact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, replay, stateHash } from '../src/engine/index.js';
import { findTraffic, makeScenario } from '../src/data/scenarios.js';

const LIGHT = findTraffic('light').profile;
const BUSY = findTraffic('busy').profile;

function spawnedIn(sim: Simulation, minutes: number): number {
  const before = sim.getState().stats.arrivalsSpawned + sim.getState().stats.departuresSpawned;
  sim.run(Math.round((minutes * 60) / sim.dt));
  return sim.getState().stats.arrivalsSpawned + sim.getState().stats.departuresSpawned - before;
}

test('setTraffic switches light traffic to busy at once, and the change replays exactly', () => {
  const scenario = makeScenario(11, 'vabb', LIGHT);
  const light = new Simulation(scenario);
  const busy = new Simulation(scenario);
  light.run(Math.round(120 / light.dt));
  busy.run(Math.round(120 / busy.dt));
  const r = busy.command({ type: 'setTraffic', callsign: '', traffic: BUSY, label: 'Busy' });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /Traffic set to Busy: arrivals every 40-75 s/);
  assert.equal(busy.getState().stats.commandsIssued, 0, 'a session control, not an ATC instruction');
  const nLight = spawnedIn(light, 20);
  const nBusy = spawnedIn(busy, 20);
  assert.ok(nBusy > nLight * 1.8, `busy ${nBusy} vs light ${nLight}`);

  const copy = replay(scenario, busy.getCommandLog(), busy.tick);
  assert.equal(stateHash(copy.getState()), stateHash(busy.getState()));
});

test('setTraffic rejects nonsense intervals', () => {
  const sim = new Simulation(makeScenario(1, 'xdem'));
  const bad = { arrivals: { minIntervalSec: 0, maxIntervalSec: 10, firstSec: 0 }, departures: { minIntervalSec: 50, maxIntervalSec: 40, firstSec: 0 } };
  assert.equal(sim.command({ type: 'setTraffic', callsign: '', traffic: bad }).ok, false);
});
