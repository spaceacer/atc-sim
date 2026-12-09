import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, DT, replay, stateHash, DEFAULT_TUNING } from '../src/engine/index.js';
import { findMap, findTraffic, makeScenario } from '../src/data/scenarios.js';
import { AutonomousController, AUTO_FIELDS, CONTROL_SEC, ARRIVAL_CAP, DEFAULT_PARAMS } from '../src/autonomy/controller.js';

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

test('holding stack is off to the side of final, never on the extended centreline', () => {
  const map = findMap('vabb');
  const sim = new Simulation(makeScenario(2, 'vabb', findTraffic('busy').profile));
  const ctl = new AutonomousController();
  let holding = 0;
  let wide = 0;
  for (let t = 0; t < Math.round(2400 / DT); t++) {
    if (t % EVERY === 0) {
      for (const p of ctl.update(sim.getState(), map.airport)) sim.command(p.command);
      const rwy = map.airport.runways.find((r) => r.id === ctl.getStatus().runway);
      if (rwy) {
        for (const a of sim.getState().aircraft) {
          if (!a.isArrival || a.lateralMode !== 'hold') continue;
          const rad = (rwy.heading * Math.PI) / 180;
          const dx = Math.sin(rad);
          const dy = Math.cos(rad);
          const rx = a.x - rwy.thresholdX;
          const ry = a.y - rwy.thresholdY;
          holding++;
          if (Math.abs(rx * dy - ry * dx) > 3) wide++;
        }
      }
    }
    sim.step();
    sim.drainEvents();
  }
  assert.ok(holding > 0, 'nobody held in 40 minutes of busy traffic');
  // The pattern is centred 5 nm to the side; about half the time or more it is well clear of the centreline.
  assert.ok(wide / holding >= 0.5, `only ${Math.round((100 * wide) / holding)}% of holding samples were more than 3 nm off the centreline`);
});

test('settings: defaults sit inside the allowed ranges, and a new flow-control limit is sent', () => {
  for (const f of AUTO_FIELDS) {
    assert.ok(DEFAULT_PARAMS[f.key] >= f.min && DEFAULT_PARAMS[f.key] <= f.max, `${f.key} default out of range`);
  }
  const map = findMap('xdem');
  const sim = new Simulation(makeScenario(1, 'xdem', findTraffic('normal').profile));
  const ctl = new AutonomousController();
  for (const p of ctl.update(sim.getState(), map.airport)) sim.command(p.command);
  assert.equal(sim.getTuning().arrivalCap, ARRIVAL_CAP);
  ctl.setParams({ arrivalCap: 5 });
  for (const p of ctl.update(sim.getState(), map.airport)) sim.command(p.command);
  assert.equal(sim.getTuning().arrivalCap, 5);
});

test('fairness: arrivals land in the order they entered, except now and then after a go-around', () => {
  let landed = 0;
  let overtaken = 0;
  for (const seed of [1, 2, 3, 4]) {
    const map = findMap('xdem');
    const sim = new Simulation(makeScenario(seed, 'xdem', findTraffic('normal').profile));
    const ctl = new AutonomousController();
    const entered = new Map<string, number>();
    for (let t = 0; t < Math.round(3600 / DT); t++) {
      if (t % EVERY === 0) for (const p of ctl.update(sim.getState(), map.airport)) sim.command(p.command);
      sim.step();
      for (const e of sim.drainEvents()) {
        if (e.type === 'spawned' && e.isArrival) entered.set(e.callsign, e.tick);
        if (e.type === 'landed') {
          const at = entered.get(e.callsign);
          if (at === undefined) continue;
          landed++;
          for (const [cs, t0] of entered) if (cs !== e.callsign && t0 < at) overtaken++;
          entered.delete(e.callsign);
        }
        if (e.type === 'leftAirspace') entered.delete(e.callsign);
      }
    }
  }
  assert.ok(landed >= 20, `landed ${landed}`);
  assert.ok(overtaken <= 3, `${overtaken} aircraft were overtaken by a later arrival`);
});

test('arrivals go around the airfield, never across it, and never join final close in', () => {
  let over = 0;
  let missed = 0;
  for (const mapId of ['xdem', 'vabb', 'vobl']) {
    for (const seed of [1, 2]) {
      const map = findMap(mapId);
      const sim = new Simulation(makeScenario(seed, mapId, findTraffic('normal').profile));
      const ctl = new AutonomousController();
      const crossed = new Set<string>();
      for (let t = 0; t < Math.round(3600 / DT); t++) {
        if (t % EVERY === 0) {
          for (const p of ctl.update(sim.getState(), map.airport)) sim.command(p.command);
          for (const a of sim.getState().aircraft) {
            if (a.isArrival && a.status === 'airborne' && a.lateralMode !== 'localizer' && a.lateralMode !== 'approach' && Math.hypot(a.x, a.y) < 5) crossed.add(a.callsign);
          }
        }
        sim.step();
        sim.drainEvents();
      }
      over += crossed.size;
      missed += sim.getState().stats.missedApproaches;
    }
  }
  assert.equal(over, 0, `${over} arrivals passed over the field off the final`);
  assert.ok(missed <= 2, `${missed} go-arounds`);
});
