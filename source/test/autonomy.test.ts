import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, DT, replay, stateHash, DEFAULT_TUNING } from '../src/engine/index.js';
import { findMap, findTraffic, makeScenario } from '../src/data/scenarios.js';
import { AutonomousController, CONTROL_SEC, ARRIVAL_CAP } from '../src/autonomy/controller.js';

const EVERY = Math.round(CONTROL_SEC / DT);

function run(mapId: string, seed: number, minutes: number, manual?: (sim: Simulation, ctl: AutonomousController) => void): { sim: Simulation; ctl: AutonomousController; rejected: number } {
  const map = findMap(mapId);
  const sim = new Simulation(makeScenario(seed, mapId, findTraffic('normal').profile));
  const ctl = new AutonomousController();
  let rejected = 0;
  for (let t = 0; t < Math.round((minutes * 60) / DT); t++) {
    if (t % EVERY === 0) {
      manual?.(sim, ctl);
      for (const p of ctl.update(sim.getState(), map.airport)) if (!sim.command(p.command).ok) rejected++;
    }
    sim.step();
    sim.drainEvents();
  }
  return { sim, ctl, rejected };
}

test('autonomous controller: lands and departs traffic, every command accepted', () => {
  const { sim, rejected } = run('xdem', 1, 40);
  const s = sim.getState().stats;
  assert.ok(s.landed >= 3, `landed ${s.landed}`);
  assert.ok(s.departed >= 3, `departed ${s.departed}`);
  assert.equal(rejected, 0);
});

test('autonomous controller: few separation losses across airports (regression guard)', () => {
  let losses = 0;
  let landed = 0;
  for (const m of ['xdem', 'vabb', 'vobl']) {
    for (const seed of [1, 2, 3]) {
      const { sim } = run(m, seed, 40);
      losses += sim.getState().stats.separationLosses;
      landed += sim.getState().stats.landed;
    }
  }
  assert.ok(landed >= 30, `landed ${landed}`);
  assert.ok(losses <= 3, `separation losses ${losses}`);
});

test('autonomous run is deterministic and replays from its command log', () => {
  const a = run('vabb', 5, 20);
  const b = run('vabb', 5, 20);
  assert.equal(stateHash(a.sim.getState()), stateHash(b.sim.getState()));
  const again = replay(a.sim.scenario, a.sim.getCommandLog(), a.sim.tick);
  assert.equal(stateHash(again.getState()), stateHash(a.sim.getState()));
});

test('flow control: arrivalCap holds back new arrivals; default 0 means no limit', () => {
  assert.equal(DEFAULT_TUNING.arrivalCap, 0);
  const { sim } = run('xdem', 2, 30);
  const maxAir = sim.getState().aircraft.filter((a) => a.isArrival && a.status === 'airborne').length;
  assert.ok(maxAir <= ARRIVAL_CAP + 1, `arrivals airborne ${maxAir}`);
});

test('taking over an aircraft: the controller sends it nothing more', () => {
  const taken: number[] = [];
  const map = findMap('xdem');
  const sim = new Simulation(makeScenario(3, 'xdem', findTraffic('normal').profile));
  const ctl = new AutonomousController();
  let id: number | null = null;
  for (let t = 0; t < Math.round(900 / DT); t++) {
    if (t % EVERY === 0) {
      const plans = ctl.update(sim.getState(), map.airport);
      if (id !== null) for (const p of plans) assert.notEqual((p.command as { callsign?: string }).callsign, sim.getState().aircraft.find((a) => a.id === id)?.callsign);
      for (const p of plans) sim.command(p.command);
      if (id === null) {
        const ac = sim.getState().aircraft.find((a) => a.isArrival && a.status === 'airborne');
        if (ac) {
          id = ac.id;
          ctl.take(ac.id);
          taken.push(ac.id);
        }
      }
    }
    sim.step();
    sim.drainEvents();
  }
  assert.equal(taken.length, 1);
});
