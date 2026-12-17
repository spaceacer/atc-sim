// The simulation engine. Pure TypeScript: no DOM, no timers, no wall clock.
//
//   const sim = new Simulation(scenario);
//   sim.command({ type: 'heading', callsign: 'AIC12', heading: 270 });
//   sim.step();                    // advances exactly DT seconds of sim time
//   const state = sim.getState();  // plain data (treat as read-only)
//   const events = sim.drainEvents();
//
// Determinism: same scenario (seed) + same commands applied at the same ticks
// => identical state, within one JavaScript runtime version.

import { SESSION_COMMANDS } from './types.js';
import type {
  Aircraft,
  Command,
  CommandResult,
  LoggedCommand,
  RunwayEnd,
  Scenario,
  SimEvent,
  SimState,
  SpawnProfile,
  TrafficProfile,
  Wind,
} from './types.js';
import { CATEGORY_TYPE, TYPE_DATA, performanceOf, takeoffRunNeeded, type Performance } from './aircraft/performance.js';
import { wakeRank } from './rules/wake.js';
import { applyTuning, resolveTuning, type Tuning } from './tuning.js';
import { integrate } from './aircraft/flight.js';
import {
  checkLandingClearance,
  checkThreshold,
  startMissedApproach,
  updateApproachGuidance,
} from './airspace/approach.js';
import {
  alongRunwayNm,
  blockingStrips,
  crossingAlongNm,
  independentParallelPairs,
  findFix,
  findRunway,
  insideBoundary,
  runwaysInUse,
  stripId,
  tailwind,
} from './airspace/airport.js';
import { updateDirectGuidance } from './airspace/navigation.js';
import { startHold, updateHoldGuidance } from './airspace/holding.js';
import { findProcedure, findPublishedHold, joinProcedure, updateViaGuidance } from './airspace/procedures.js';
import { predictConflicts } from './rules/prediction.js';
import { checkSeparation, type SeparationMinima } from './rules/separation.js';
import {
  DEPARTURE_TURN_HEIGHT,
  altitudeBase,
  createSpawner,
  trySpawnArrival,
  trySpawnDeparture,
  type SpawnerState,
} from './traffic/spawner.js';
import { initialWind, updateWind, WIND_UPDATE_SEC } from './weather.js';
import { createRng, type RngState } from './rng.js';
import { distance, normHeading } from './geometry.js';

/** Departures' climb speed, kt (as the spawner gives them). */
const DEPARTURE_SPEED_KT = 250;
/** Seconds to line up from the holding point (taxi onto the runway and align). */
export const LINE_UP_SEC = 10;
export function lineUpSec(_ac: Aircraft): number {
  return LINE_UP_SEC;
}
/** Cleared straight for takeoff, the line-up flows into the roll and is this much quicker. */
export const ROLLING_START_SAVING_SEC = 4;
/** An arrival this close to a runway that is still occupied is alerted (orange)... */
export const RUNWAY_ALERT_NM = 2.5;
/** ...and this close it is a runway conflict (red, scored). About 25 s from the threshold at approach speed. */
export const RUNWAY_CONFLICT_NM = 1;
/** Seconds to vacate the runway after a cancelled line-up or a rejected takeoff. */
export const VACATE_SEC = 40;
/** A takeoff can be rejected until this many knots below lift-off speed (about V1). */
export const V1_MARGIN_KT = 10;
/** Braking in a rejected takeoff, relative to normal landing braking. */
const REJECT_BRAKING = 1.4;
/** A vacating aircraft can turn off at an exit at least this far ahead (about 50 m). */
const VACATE_AHEAD_NM = 50 / 1852;

export const DT = 0.5;

/** Aircraft this far outside the boundary have left the airspace, nm. */
const EXIT_MARGIN_NM = 0.5;
/** A departure leaving within this distance of its exit fix counts as on track, nm. */
export const EXIT_FIX_TOLERANCE_NM = 5;
/** A departure may line up behind same-runway traffic this far beyond its line-up point, nm (600 m). */
/** Conflict prediction runs every this many ticks (2 s). */
const PREDICT_EVERY_TICKS = 4;
/** Salt for the weather PRNG stream, so weather never shifts traffic. */
const WEATHER_SALT = 0x9e3779b9;

export class Simulation {
  readonly scenario: Scenario;
  readonly dt = DT;

  private state: SimState;
  private rng: RngState;
  private weatherRng: RngState;
  private spawner: SpawnerState;
  /** Traffic in force: the scenario's, until a setTraffic command changes it. */
  private traffic: TrafficProfile;
  private events: SimEvent[] = [];
  private conflictPairs = new Set<string>();
  private warningPairs = new Set<string>();
  private runwayConflictPairs = new Set<string>();
  private runwayWarningPairs = new Set<string>();
  private nextId = 1;
  private log: LoggedCommand[] = [];
  /** Last takeoff per runway strip, for wake turbulence spacing. Rebuilt exactly on replay. */
  private lastTakeoff = new Map<string, { tick: number; callsign: string; type: string; category: Aircraft['category'] }>();
  /** The takeoff each roll replaced in lastTakeoff, restored if that roll is rejected. */
  private replacedTakeoff = new Map<string, { strip: string; last: { tick: number; callsign: string; type: string; category: Aircraft['category'] } | undefined }>();
  /** Runway end id -> its strip id and the strips that share concrete with it (static per airport). */
  private readonly strips = new Map<string, { strip: string; blocking: string[] }>();
  /** Runway end id -> strip id of each runway crossing it -> where it crosses, nm from this end's threshold. */
  private readonly crossings = new Map<string, Map<string, number>>();
  /** Rules and numbers developer mode can change; defaults are the normal game. */
  private tune: Tuning;
  private minima!: SeparationMinima;
  /** Performance with developer-mode multipliers, per type (empty when all are 1). */
  private perfCache = new Map<string, Performance>();
  private scaledPerf = false;

  constructor(scenario: Scenario) {
    this.scenario = scenario;
    for (const end of scenario.airport.runways) {
      this.strips.set(end.id, { strip: stripId(end), blocking: blockingStrips(scenario.airport, end) });
      const cross = new Map<string, number>();
      for (const other of scenario.airport.runways) {
        const at = crossingAlongNm(scenario.airport, end, other);
        if (at !== null) cross.set(stripId(other), at);
      }
      this.crossings.set(end.id, cross);
    }
    this.tune = resolveTuning(scenario.options);
    this.retune();
    this.rng = createRng(scenario.seed);
    this.weatherRng = createRng((scenario.seed ^ WEATHER_SALT) >>> 0);
    this.traffic = scenario.traffic;
    this.spawner = createSpawner(scenario.traffic.arrivals, scenario.traffic.departures, DT);
    const wind = initialWind(scenario.weather, this.weatherRng);
    this.state = {
      tick: 0,
      time: 0,
      aircraft: [],
      wind,
      runwaysInUse: this.computeRunwaysInUse(wind),
      runwayBusyUntil: {},
      stats: {
        score: 0,
        arrivalsSpawned: 0,
        departuresSpawned: 0,
        landed: 0,
        departed: 0,
        wrongExits: 0,
        separationLosses: 0,
        conflictWarnings: 0,
        missedApproaches: 0,
        leftAirspace: 0,
        commandsIssued: 0,
      },
    };
  }

  get tick(): number {
    return this.state.tick;
  }

  /** Current state. Live object for speed: callers must not mutate it. */
  getState(): SimState {
    return this.state;
  }

  /** Events since the last drain, oldest first. */
  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Every command applied so far, with the tick it applied before. */
  getCommandLog(): readonly LoggedCommand[] {
    return this.log;
  }

  /** Advance the simulation by one tick (DT seconds). */
  step(): void {
    const { airport } = this.scenario;
    const s = this.state;
    const tick = s.tick;

    // 0. Weather.
    if (this.scenario.weather.variable && tick > 0 && tick % Math.round(WIND_UPDATE_SEC / DT) === 0 && !this.tune.windFrozen) {
      updateWind(s.wind, this.weatherRng, this.scenario.weather.strength);
      this.refreshRunways(tick);
    }

    // 1. Ground roll, guidance, kinematics.
    for (const ac of s.aircraft) {
      const perf = this.perf(ac);
      if (ac.status === 'lineup') {
        this.lineUpPhase(ac, tick);
        continue;
      }
      if (ac.status === 'rolling') {
        this.takeoffRoll(ac, tick);
        continue;
      }
      if (ac.status === 'rollout') {
        this.landingRollout(ac, tick);
        continue;
      }
      if (ac.status !== 'airborne') continue;
      const outcome = updateApproachGuidance(ac, airport, perf, this.tune.touchdownZoneM);
      if (outcome.kind === 'captured') {
        this.events.push({ type: 'localizerCaptured', tick, callsign: ac.callsign, runway: outcome.runway });
      }
      updateDirectGuidance(ac, airport);
      updateHoldGuidance(ac, DT);
      if (ac.via) updateViaGuidance(ac, airport, perf.maxAltitude, Math.min(DEPARTURE_SPEED_KT, perf.maxSpeed));
      integrate(ac, perf, DT);
    }

    // 2. Landing, missed approach, leaving the airspace.
    for (const ac of s.aircraft) {
      if (ac.status !== 'airborne') continue;
      const outcome = checkThreshold(ac, airport, this.landingClearanceNm(), this.tune.touchdownZoneM);
      if (outcome.kind === 'landed') {
        const runway = findRunway(airport, outcome.runway);
        const blocker = runway ? this.runwayBlocker(runway, ac) : null;
        if (runway && blocker) {
          this.missedApproach(ac, runway, `runway occupied by ${blocker}`, tick, true);
        } else if (runway) {
          // Touchdown: roll out along the runway, occupying it until stopped.
          ac.status = 'rollout';
          ac.altitude = airport.elevation;
          ac.targetAltitude = airport.elevation;
          ac.heading = runway.heading;
          ac.targetHeading = runway.heading;
          ac.lateralMode = 'heading';
          ac.speed = Math.min(ac.speed, this.perf(ac).touchdownSpeed);
          ac.targetSpeed = 0;
          ac.exit = this.chooseExit(ac, runway);
          if (ac.exit) ac.targetSpeed = ac.exit.speedKt;
          const ev: SimEvent = { type: 'touchdown', tick, callsign: ac.callsign, runway: runway.id };
          if (ac.exit) ev.exit = ac.exit.name;
          this.events.push(ev);
        }
      } else if (outcome.kind === 'missed') {
        const runway = findRunway(airport, outcome.runway);
        if (runway) this.missedApproach(ac, runway, outcome.reason, tick);
      } else if (!insideBoundary(airport.boundary, ac.x, ac.y, EXIT_MARGIN_NM)) {
        this.leaveAirspace(ac, tick);
      }
    }
    if (s.aircraft.some((a) => a.status === 'landed' || a.status === 'exited')) {
      s.aircraft = s.aircraft.filter((a) => a.status !== 'landed' && a.status !== 'exited');
    }

    // 3. Separation (airborne only).
    const minima = this.minima;
    for (const loss of checkSeparation(s.aircraft, this.conflictPairs, airport.elevation, minima)) {
      s.stats.separationLosses++;
      s.stats.score += this.tune.scoreSeparationLoss;
      this.events.push({
        type: 'separationLoss',
        tick,
        a: loss.a.callsign,
        b: loss.b.callsign,
        distance: loss.distance,
        verticalFt: loss.verticalFt,
      });
    }

    // 3b. Conflict prediction (warnings only).
    const lookahead = this.tune.conflictLookaheadSec;
    if (lookahead > 0 && tick % PREDICT_EVERY_TICKS === 0) {
      for (const w of predictConflicts(s.aircraft, this.warningPairs, airport.elevation, minima, lookahead)) {
        s.stats.conflictWarnings++;
        this.events.push({ type: 'conflictWarning', tick, a: w.a.callsign, b: w.b.callsign, inSeconds: w.inSeconds });
      }
    }

    // 3c. Runway conflicts: an arrival close in to a runway that is still occupied.
    this.checkRunwayConflicts(tick);

    // 4. New traffic.
    const { traffic } = this;
    const cap = this.tune.arrivalCap;
    const arrivalsHeldBack = cap > 0 && s.aircraft.reduce((n, a) => n + (a.isArrival && a.status === 'airborne' ? 1 : 0), 0) >= cap;
    const arrival = this.tune.arrivalsPaused || arrivalsHeldBack
      ? null
      : trySpawnArrival(this.spawner, this.rng, this.spawnProfile(traffic.arrivals), airport, s.aircraft, tick, DT, this.nextId, traffic.mix, s.runwaysInUse);
    if (arrival) {
      this.nextId++;
      s.aircraft.push(arrival.aircraft);
      s.stats.arrivalsSpawned++;
      this.events.push({ type: 'spawned', tick, callsign: arrival.aircraft.callsign, isArrival: true, where: arrival.where });
    }
    const departure = this.tune.departuresPaused
      ? null
      : trySpawnDeparture(
      this.spawner,
      this.rng,
      this.spawnProfile(traffic.departures),
      airport,
      s.aircraft,
      s.runwaysInUse,
      tick,
      DT,
      this.nextId,
      traffic.mix,
    );
    if (departure) {
      this.nextId++;
      s.aircraft.push(departure.aircraft);
      s.stats.departuresSpawned++;
      this.events.push({ type: 'spawned', tick, callsign: departure.aircraft.callsign, isArrival: false, where: departure.where });
    }

    s.tick = tick + 1;
    s.time = s.tick * DT;
  }

  /** Run n ticks with no commands. */
  run(ticks: number): void {
    for (let i = 0; i < ticks; i++) this.step();
  }

  /**
   * Apply an ATC command now (before the next tick). Logged with the current
   * tick so the session can be replayed exactly.
   */
  command(cmd: Command): CommandResult {
    const result = this.applyCommand(cmd);
    const tick = this.state.tick;
    if (result.ok) {
      this.log.push({ tick, command: cmd });
      if (!SESSION_COMMANDS.includes(cmd.type)) this.state.stats.commandsIssued++;
      this.events.push({ type: 'commandAccepted', tick, callsign: cmd.callsign, message: result.message });
    } else {
      this.events.push({ type: 'commandRejected', tick, callsign: cmd.callsign, message: result.message });
    }
    return result;
  }

  /** Add an aircraft directly (scenario setup and tests). Not logged. */
  addAircraft(spec: Partial<Aircraft> & Pick<Aircraft, 'callsign' | 'x' | 'y' | 'altitude' | 'heading'>): Aircraft {
    const category = spec.category ?? 'medium';
    const speed = spec.speed ?? 250;
    const ac: Aircraft = {
      id: this.nextId++,
      type: CATEGORY_TYPE[category],
      category,
      isArrival: true,
      status: 'airborne',
      speed,
      targetHeading: spec.heading,
      turnDirection: null,
      targetAltitude: spec.altitude,
      targetSpeed: speed,
      expedite: false,
      verticalSpeed: 0,
      groundSec: 0,
      takeoffCleared: false,
      aborting: false,
      lateralMode: 'heading',
      route: [],
      runway: null,
      lastCrossTrack: null,
      landingCleared: false,
      fromIntersection: null,
      turnAltitude: 0,
      hold: null,
      exitFix: null,
      exitAltitude: 0,
      inConflict: false,
      conflictWarning: false,
      spawnTick: this.state.tick,
      ...spec,
    };
    this.state.aircraft.push(ac);
    return ac;
  }

  /** Current tuning (developer mode). Live object: callers must not mutate it. */
  getTuning(): Readonly<Tuning> {
    return this.tune;
  }

  // -------------------------------------------------------------------------
  // Tick helpers

  /** Recompute everything derived from the tuning. */
  private retune(): void {
    const t = this.tune;
    this.minima = {
      lateralNm: t.separationNm,
      verticalFt: t.separationFt,
      independentRunways: independentParallelPairs(this.scenario.airport, t.parallelApproachMinM),
    };
    this.perfCache.clear();
    this.scaledPerf =
      t.turnRateScale !== 1 || t.climbScale !== 1 || t.descentScale !== 1 ||
      t.airSpeedChangeScale !== 1 || t.takeoffAccelScale !== 1 || t.brakingScale !== 1;
  }

  /** The aircraft's performance, with developer-mode multipliers. */
  private perf(ac: Aircraft): Performance {
    const base = performanceOf(ac);
    if (!this.scaledPerf) return base;
    const key = `${ac.type}/${ac.category}`;
    let p = this.perfCache.get(key);
    if (!p) {
      const t = this.tune;
      p = {
        ...base,
        turnRate: base.turnRate * t.turnRateScale,
        climbRate: base.climbRate * t.climbScale,
        descentRate: base.descentRate * t.descentScale,
        accel: base.accel * t.airSpeedChangeScale,
        decel: base.decel * t.airSpeedChangeScale,
        takeoffAccel: base.takeoffAccel * t.takeoffAccelScale,
        rolloutDecel: base.rolloutDecel * t.brakingScale,
      };
      this.perfCache.set(key, p);
    }
    return p;
  }

  /** Spawn intervals with the developer-mode multiplier (the scenario's own object when it is 1). */
  private spawnProfile(p: SpawnProfile): SpawnProfile {
    const k = this.tune.trafficIntervalScale;
    return k === 1 ? p : { ...p, minIntervalSec: p.minIntervalSec * k, maxIntervalSec: p.maxIntervalSec * k };
  }

  private computeRunwaysInUse(wind: Wind, previous?: readonly string[]): string[] {
    const { airport } = this.scenario;
    const forced = this.tune.runwaysOverride;
    if (forced) return airport.runways.filter((r) => forced.includes(r.id)).map((r) => r.id);
    return runwaysInUse(airport, wind, previous, this.tune);
  }

  /** Re-evaluate the runways in use after a wind or tuning change. */
  private refreshRunways(tick: number): void {
    const s = this.state;
    const inUse = this.computeRunwaysInUse(s.wind, s.runwaysInUse);
    if (inUse.join() === s.runwaysInUse.join()) return;
    s.runwaysInUse = inUse;
    this.events.push({ type: 'runwaysChanged', tick, inUse });
    // Departures holding short of a runway that just closed taxi to the runway now in use.
    for (const ac of s.aircraft) if (ac.status === 'waiting') this.reassignIfClosed(ac);
  }

  /** Separate landing clearance distance, or null when I/L both land by themselves (the default). */
  private landingClearanceNm(): number | null {
    return this.tune.requireLandingClearance ? this.tune.landingClearanceNm : null;
  }

  /**
   * Decelerate along the runway. With an exit chosen at touchdown: brake at the
   * normal rate down to the exit's turn-off speed, keep it, and leave the runway
   * at the exit (the landing is complete there). Without one: stop, then leave.
   */
  private landingRollout(ac: Aircraft, tick: number): void {
    const perf = this.perf(ac);
    const before = ac.speed;
    const runway = ac.runway ? findRunway(this.scenario.airport, ac.runway) : undefined;
    const exit = ac.exit && runway ? ac.exit : null;
    if (exit && runway) {
      // Normal braking, harder only if needed to make the exit at its speed; never below it.
      const left = Math.max(0, exit.alongNm - alongRunwayNm(runway, ac.x, ac.y)) * 1852;
      const curve = Math.sqrt((exit.speedKt * KT_MS) ** 2 + 2 * perf.rolloutDecel * KT_MS * left) / KT_MS;
      // Normal braking down to runway taxi speed, then only as needed to make the exit (as in the ground mode).
      const braked = Math.max(RUNWAY_TAXI_KT, ac.speed - perf.rolloutDecel * DT);
      ac.speed = Math.max(exit.speedKt, Math.min(braked, curve));
      ac.speed = Math.min(ac.speed, before);
    } else {
      ac.speed = Math.max(0, ac.speed - perf.rolloutDecel * DT);
    }
    const distNm = (((before + ac.speed) / 2) / 3600) * DT;
    const h = (ac.heading * Math.PI) / 180;
    ac.x += Math.sin(h) * distNm;
    ac.y += Math.cos(h) * distNm;
    if (exit && runway) {
      if (alongRunwayNm(runway, ac.x, ac.y) < exit.alongNm) return;
    } else if (ac.speed > 0) {
      return;
    }
    const s = this.state;
    ac.status = 'landed';
    s.stats.landed++;
    s.stats.score += this.tune.scoreLanded;
    const ev: SimEvent = { type: 'landed', tick, callsign: ac.callsign, runway: ac.runway ?? '' };
    if (exit) {
      ev.exit = exit.name;
      ev.speedKt = Math.round(ac.speed);
    }
    this.events.push(ev);
  }

  /**
   * The first exit this aircraft can make with normal braking: a rapid exit at
   * rapidExitKt, a right-angle one at exitKt. Null on runways without exits
   * (it stops on the runway). If it can make none, the last one.
   */
  private chooseExit(ac: Aircraft, runway: RunwayEnd): Aircraft['exit'] {
    const exits = runway.exits;
    if (!exits || exits.length === 0) return null;
    const decel = this.perf(ac).rolloutDecel * KT_MS; // m/s^2
    const v = ac.speed * KT_MS;
    const here = alongRunwayNm(runway, ac.x, ac.y) * 1852;
    const sorted = [...exits].sort((a, b) => a.distM - b.distM);
    for (const e of sorted) {
      const ve = (e.rapid ? this.tune.rapidExitKt : this.tune.exitKt) * KT_MS;
      const need = here + Math.max(0, (v * v - ve * ve) / (2 * decel));
      if (e.distM >= need) return exitPlan(e, e.rapid ? this.tune.rapidExitKt : this.tune.exitKt);
    }
    const last = sorted[sorted.length - 1];
    return last.distM > here ? exitPlan(last, last.rapid ? this.tune.rapidExitKt : this.tune.exitKt) : null;
  }

  /** Lining up takes time; so does vacating after a cancelled line-up or a rejected takeoff. */
  private lineUpPhase(ac: Aircraft, tick: number): void {
    if (ac.aborting && ac.vacate) {
      this.vacateTaxi(ac, tick);
      return;
    }
    if (ac.groundSec <= 0) return; // lined up and waiting
    ac.groundSec = Math.max(0, ac.groundSec - DT);
    if (ac.groundSec > 0) return;
    const runway = ac.runway ?? '';
    if (ac.aborting) {
      // Off the runway: back to the holding point it lined up from (a line-up cancelled part way),
      // or to the full-length holding point (vacated with no exit ahead).
      this.finishVacate(ac, tick, undefined);
    } else if (ac.takeoffCleared) {
      this.startRoll(ac);
    } else {
      this.events.push({ type: 'linedUp', tick, callsign: ac.callsign, runway });
    }
  }

  /** Taxi along the runway to the exit chosen in startVacate, then leave it. */
  private vacateTaxi(ac: Aircraft, tick: number): void {
    const end = ac.runway ? findRunway(this.scenario.airport, ac.runway) : undefined;
    const to = ac.vacate;
    if (!end || !to) return;
    const along = alongRunwayNm(end, ac.x, ac.y);
    const left = to.alongNm - along;
    // Accelerate gently to taxi speed, slow down for the turn-off.
    const accel = 2; // kt per s
    const turnKt = Math.min(this.tune.vacateTaxiKt, this.tune.exitKt);
    const brakeKt = Math.sqrt(turnKt * turnKt + 2 * accel * 3600 * Math.max(0, left));
    ac.speed = Math.max(Math.min(turnKt, 5), Math.min(this.tune.vacateTaxiKt, ac.speed + accel * DT, brakeKt));
    const d = Math.min(Math.max(0, left), (ac.speed / 3600) * DT);
    const h = (end.heading * Math.PI) / 180;
    ac.x += Math.sin(h) * d;
    ac.y += Math.cos(h) * d;
    if (left - d <= 1e-6) this.finishVacate(ac, tick, to.name);
  }

  /**
   * Leave the runway after a cancelled line-up or a rejected takeoff: taxi ahead to the nearest
   * exit or taxiway (exits and intersections of this runway end), or, with none ahead, take vacateSec.
   * Returns the exit's name, if there is one.
   */
  private startVacate(ac: Aircraft): string | undefined {
    ac.aborting = true;
    ac.takeoffCleared = false;
    const end = ac.runway ? findRunway(this.scenario.airport, ac.runway) : undefined;
    if (!end) {
      ac.groundSec = this.tune.vacateSec;
      return undefined;
    }
    const here = alongRunwayNm(end, ac.x, ac.y);
    const lengthM = this.runwayLengthM(end);
    const ways: { name: string; alongNm: number }[] = [
      ...(end.exits ?? []).map((e) => ({ name: e.name, alongNm: e.distM / 1852 })),
      ...(end.intersections ?? []).map((i) => ({ name: i.name, alongNm: Math.max(0, lengthM - i.remainingM) / 1852 })),
    ];
    let best: { name: string; alongNm: number } | undefined;
    for (const w of ways) {
      if (w.alongNm < here + VACATE_AHEAD_NM) continue; // it cannot turn back onto a taxiway behind it
      if (!best || w.alongNm < best.alongNm) best = w;
    }
    if (best) {
      ac.vacate = { ...best };
      ac.groundSec = 0;
      return best.name;
    }
    ac.vacate = undefined;
    ac.groundSec = this.tune.vacateSec;
    return undefined;
  }

  /** Off the runway and back holding short, ready to be cleared again. */
  private finishVacate(ac: Aircraft, tick: number, exit: string | undefined): void {
    const runway = ac.runway ?? '';
    ac.aborting = false;
    ac.takeoffCleared = false;
    ac.status = 'waiting';
    ac.speed = 0;
    ac.vacate = undefined;
    // Through an exit down the runway it taxis back to the full-length holding point.
    if (exit !== undefined) ac.fromIntersection = null;
    if (ac.runway) this.moveToRunway(ac, ac.runway, this.holdingOffsetNm(ac.runway, ac.fromIntersection));
    const e: SimEvent = { type: 'vacated', tick, callsign: ac.callsign, runway };
    if (exit !== undefined) e.exit = exit;
    this.events.push(e);
    this.reassignIfClosed(ac);
  }

  /** Distance from the threshold to an intersection holding point, nm (0 for full length or unknown). */
  private holdingOffsetNm(runwayId: string, intersection: string | null): number {
    const end = findRunway(this.scenario.airport, runwayId);
    const i = intersection ? end?.intersections?.find((x) => x.name === intersection) : undefined;
    return end && i ? Math.max(0, this.runwayLengthM(end) - i.remainingM) / 1852 : 0;
  }

  private startRoll(ac: Aircraft): void {
    const runway = ac.runway ? findRunway(this.scenario.airport, ac.runway) : undefined;
    ac.status = 'rolling';
    ac.speed = 0;
    ac.takeoffCleared = false;
    if (!runway) return;
    // Wake turbulence timing starts when the roll starts.
    const strip = this.strips.get(runway.id)?.strip ?? stripId(runway);
    this.replacedTakeoff.set(ac.callsign, { strip, last: this.lastTakeoff.get(strip) });
    this.lastTakeoff.set(strip, { tick: this.state.tick, callsign: ac.callsign, type: ac.type, category: ac.category });
  }

  private takeoffRoll(ac: Aircraft, tick: number): void {
    const perf = this.perf(ac);
    if (ac.aborting) {
      // Rejected takeoff: maximum braking (the landing figure is normal braking, 1.4 times gentler).
      const before = ac.speed;
      ac.speed = Math.max(0, ac.speed - perf.rolloutDecel * REJECT_BRAKING * DT);
      const d = (((before + ac.speed) / 2) / 3600) * DT;
      const hr = (ac.heading * Math.PI) / 180;
      ac.x += Math.sin(hr) * d;
      ac.y += Math.cos(hr) * d;
      if (ac.speed === 0) {
        ac.status = 'lineup';
        this.startVacate(ac);
      }
      return;
    }
    if (ac.speed === 0) this.replacedTakeoff.delete(ac.callsign);
    ac.speed = Math.min(perf.rotateSpeed, ac.speed + perf.takeoffAccel * DT);
    const distNm = (ac.speed / 3600) * DT;
    const h = (ac.heading * Math.PI) / 180;
    ac.x += Math.sin(h) * distNm;
    ac.y += Math.cos(h) * distNm;
    if (ac.speed >= perf.rotateSpeed) {
      ac.status = 'airborne';
      ac.turnAltitude = this.scenario.airport.elevation + DEPARTURE_TURN_HEIGHT;
      ac.targetSpeed = Math.max(ac.targetSpeed, perf.minSpeed);
      this.events.push({ type: 'tookOff', tick, callsign: ac.callsign, runway: ac.runway ?? '' });
      this.replacedTakeoff.delete(ac.callsign);
      ac.runway = null;
    }
  }

  /** Put the aircraft on the runway, at the threshold or `offsetNm` down it (an intersection). */
  private moveToRunway(ac: Aircraft, runwayId: string, offsetNm = 0): void {
    const { airport } = this.scenario;
    const runway = findRunway(airport, runwayId);
    if (!runway) return;
    const old = ac.runway ? findRunway(airport, ac.runway) : undefined;
    if (!old || ac.targetHeading === old.heading) ac.targetHeading = runway.heading;
    const h = (runway.heading * Math.PI) / 180;
    if (ac.procedure && ac.runway !== runway.id) this.refitSid(ac, runway.id);
    ac.runway = runway.id;
    ac.x = runway.thresholdX + Math.sin(h) * offsetNm;
    ac.y = runway.thresholdY + Math.cos(h) * offsetNm;
    ac.heading = runway.heading;
  }

  /**
   * A departure moved to another runway keeps its SID if it is published for
   * that runway too (the variant with the same exit), else the route is dropped.
   */
  private refitSid(ac: Aircraft, runwayId: string): void {
    const { airport } = this.scenario;
    const cur = findProcedure(airport, ac.procedure);
    if (!cur || cur.kind !== 'SID' || ac.status === 'airborne') return;
    const same = (airport.procedures ?? []).filter((p) => p.kind === 'SID' && p.name === cur.name && p.runways.includes(runwayId));
    const next = same.find((p) => p.exitGate === cur.exitGate && p.transition === cur.transition) ?? same.find((p) => p.exitGate === cur.exitGate);
    if (next) {
      ac.procedure = next.id;
      ac.route = next.legs.map((l) => l.fix);
      ac.lateralMode = ac.route.length > 0 ? 'direct' : 'heading';
    } else {
      ac.procedure = null;
      ac.via = null;
      ac.route = [];
      ac.lateralMode = 'heading';
    }
  }

  /** Runway length from threshold to the far end, m. */
  private runwayLengthM(runway: RunwayEnd): number {
    const opp = findRunway(this.scenario.airport, runway.oppositeId);
    return opp ? distance(runway.thresholdX, runway.thresholdY, opp.thresholdX, opp.thresholdY) * 1852 : 3000;
  }

  /** Seconds this departure must still wait for wake turbulence, and behind whom. */
  private wakeWait(ac: Aircraft, runway: RunwayEnd, fromIntersection: boolean): { sec: number; leader: string } {
    let worst = { sec: 0, leader: '' };
    for (const strip of this.strips.get(runway.id)?.blocking ?? []) {
      const last = this.lastTakeoff.get(strip);
      if (!last || last.callsign === ac.callsign) continue;
      const need =
        wakeRank(ac.category) >= wakeRank(last.category) ? 0 : this.tune.wakeDepartureSec + (fromIntersection ? this.tune.wakeIntersectionExtraSec : 0);
      const left = Math.ceil(need - (this.state.tick - last.tick) * DT);
      if (left > worst.sec) worst = { sec: left, leader: `${last.callsign} (${last.type})` };
    }
    return worst;
  }

  /**
   * Go around. Only a separation issue costs points (the runway still occupied at
   * touchdown: runway separation lost). A go-around ATC orders for safety (A), or one
   * from an approach that could not be completed (too high, not aligned, no landing
   * clearance), is counted but not penalised.
   */
  private missedApproach(ac: Aircraft, runway: RunwayEnd, reason: string, tick: number, separation = false): void {
    startMissedApproach(ac, this.scenario.airport, runway.heading);
    const s = this.state;
    s.stats.missedApproaches++;
    if (separation) s.stats.score += this.tune.scoreMissedApproach;
    this.events.push({ type: 'missedApproach', tick, callsign: ac.callsign, runway: runway.id, reason, penalised: separation });
  }

  private leaveAirspace(ac: Aircraft, tick: number): void {
    const s = this.state;
    ac.status = 'exited';
    if (ac.isArrival || !ac.exitFix) {
      s.stats.leftAirspace++;
      s.stats.score += this.tune.scoreLeftAirspace;
      this.events.push({ type: 'leftAirspace', tick, callsign: ac.callsign });
      return;
    }
    const fix = findFix(this.scenario.airport, ac.exitFix);
    const near = fix !== undefined && distance(ac.x, ac.y, fix.x, fix.y) <= this.tune.exitFixToleranceNm;
    const high = ac.altitude >= ac.exitAltitude - 50;
    if (near && high) {
      s.stats.departed++;
      s.stats.score += this.tune.scoreDeparted;
      this.events.push({ type: 'departed', tick, callsign: ac.callsign, fix: ac.exitFix });
      return;
    }
    const reason = !near
      ? `left the airspace away from ${ac.exitFix}`
      : `left via ${ac.exitFix} at ${fmtAlt(ac.altitude)}, needed ${fmtAlt(ac.exitAltitude)}`;
    s.stats.wrongExits++;
    s.stats.score += this.tune.scoreWrongExit;
    this.events.push({ type: 'wrongExit', tick, callsign: ac.callsign, reason });
  }

  /**
   * Runway environment, judged by runway rules rather than 3 nm / 1,000 ft: an
   * arrival established or cleared for an approach must not cross the threshold
   * while the runway (or one crossing it) is occupied. Within RUNWAY_ALERT_NM
   * both aircraft are flagged orange; inside RUNWAY_CONFLICT_NM it is a conflict
   * (red, scored like a loss of separation). The pilot still goes around at the
   * threshold if the runway is not clear by then.
   */
  private checkRunwayConflicts(tick: number): void {
    const s = this.state;
    const { airport } = this.scenario;
    const nowLoss = new Set<string>();
    const nowWarn = new Set<string>();
    for (const ac of s.aircraft) {
      if (!ac.isArrival || ac.status !== 'airborne' || !ac.runway) continue;
      if (ac.lateralMode !== 'localizer' && ac.lateralMode !== 'approach') continue;
      const runway = findRunway(airport, ac.runway);
      if (!runway) continue;
      const d = distance(ac.x, ac.y, runway.thresholdX, runway.thresholdY);
      if (d > this.tune.runwayAlertNm) continue;
      const blocker = this.runwayBlocker(runway, ac);
      const other = blocker ? s.aircraft.find((a) => a.callsign === blocker) : undefined;
      if (!other) continue;
      const key = `${ac.id}-${other.id}`;
      ac.conflictWarning = true;
      other.conflictWarning = true;
      if (!this.runwayWarningPairs.has(key)) {
        this.events.push({ type: 'conflictWarning', tick, a: ac.callsign, b: other.callsign, inSeconds: Math.round((d / Math.max(60, ac.speed)) * 3600) });
        s.stats.conflictWarnings++;
      }
      nowWarn.add(key);
      if (d <= this.tune.runwayConflictNm) {
        ac.inConflict = true;
        other.inConflict = true;
        nowLoss.add(key);
        if (!this.runwayConflictPairs.has(key)) {
          s.stats.separationLosses++;
          s.stats.score += this.tune.scoreSeparationLoss;
          this.events.push({ type: 'runwayConflict', tick, arrival: ac.callsign, blocker: other.callsign, runway: runway.id, distanceNm: d });
        }
      }
    }
    this.runwayConflictPairs = nowLoss;
    this.runwayWarningPairs = nowWarn;
  }

  /**
   * Callsign of whatever occupies this runway (or one crossing it), or null if clear.
   *
   * Same strip (either direction): anything lined up, rolling or rolling out
   * blocks it. With `lineUpAtNm` (a line-up `lineUpAtNm` down the runway),
   * traffic on the same runway end already lineUpBehindM or more beyond that
   * point and moving away (landing aircraft slowing down, a departure rolling)
   * does not stop a line-up.
   *
   * Crossing strip: only matters if this aircraft will use the intersection
   * (a landing always does; a line-up only if it is on it; a takeoff unless it
   * starts beyond it). Then only traffic that is on the intersection, or still
   * to go through it, blocks (FAA JO 7110.65 3-9-8 and 3-10-4; ICAO Doc 4444 7.9-7.10).
   * An aircraft lined up and waiting short of the intersection, one that has
   * passed it, or one rejecting a takeoff that will stop short of it, does not.
   */
  private runwayBlocker(
    runway: RunwayEnd,
    self: Aircraft,
    use: { lineUpAtNm?: number; takeoffFromNm?: number } = {},
  ): string | null {
    const lineUpAtNm = use.lineUpAtNm ?? null;
    const s = this.state;
    const own = this.strips.get(runway.id);
    const strips = own?.blocking ?? [];
    const behindNm = this.tune.lineUpBehindM / 1852;
    for (const other of s.aircraft) {
      if (other === self || other.runway === null) continue;
      if (other.status !== 'lineup' && other.status !== 'rolling' && other.status !== 'rollout') continue;
      const strip = this.strips.get(other.runway)?.strip;
      if (strip === undefined || !strips.includes(strip)) continue;
      if (strip === own?.strip) {
        if (other.runway === runway.id) {
          const along = alongRunwayNm(runway, other.x, other.y);
          const waiting = other.status === 'lineup' && !other.aborting && !other.takeoffCleared;
          if (lineUpAtNm !== null) {
            // Well down the runway and moving away (landing aircraft slowing down, a departure rolling),
            // or lined up there to go first.
            if (along >= lineUpAtNm + behindNm && (other.status !== 'lineup' || !other.aborting)) continue;
            // Multiple line-ups: lined up and waiting well behind this point (it cannot go before us).
            if (waiting && along <= lineUpAtNm - behindNm) continue;
          }
          // A departure behind, lined up and waiting, does not stop a takeoff from further down.
          if (use.takeoffFromNm !== undefined && waiting && along < use.takeoffFromNm - this.tune.crossingClearM / 1852) continue;
        }
        return other.callsign;
      }
      if (!own) return other.callsign;
      const at = this.crossings.get(runway.id)?.get(strip);
      if (at !== undefined) {
        const margin = this.tune.crossingClearM / 1852;
        // Lining up away from the intersection, or departing from beyond it, does not use it.
        if (lineUpAtNm !== null && Math.abs(lineUpAtNm - at) > margin) continue;
        if (use.takeoffFromNm !== undefined && use.takeoffFromNm > at + margin) continue;
      }
      if (this.usesIntersection(other, own.strip)) return other.callsign;
    }
    return null;
  }

  /** Whether an aircraft on a runway is on, or will still go through, its intersection with `stripId`. */
  private usesIntersection(ac: Aircraft, crossingStrip: string): boolean {
    const end = ac.runway ? findRunway(this.scenario.airport, ac.runway) : undefined;
    const at = end ? this.crossings.get(end.id)?.get(crossingStrip) : undefined;
    if (!end || at === undefined) return true; // unknown geometry: be safe
    const along = alongRunwayNm(end, ac.x, ac.y);
    const margin = this.tune.crossingClearM / 1852;
    const onIt = Math.abs(along - at) <= margin;
    const notPast = along <= at + margin;
    if (ac.status === 'lineup') {
      // Taxiing to an exit: until it is past the intersection or has turned off before it.
      if (ac.aborting && ac.vacate) return notPast && ac.vacate.alongNm >= at - margin;
      // Lined up (or lining up, or backing off): stationary, so only if it sits on the intersection,
      // unless it is cleared for takeoff and about to roll through it.
      return ac.takeoffCleared && !ac.aborting ? notPast : onIt;
    }
    if (ac.status === 'rolling' && ac.aborting) {
      const decel = this.perf(ac).rolloutDecel * REJECT_BRAKING;
      const stopAt = along + (ac.speed * ac.speed) / (2 * decel * 3600);
      return notPast && stopAt >= at - margin;
    }
    // Rolling for takeoff or rolling out after landing: until it is past the intersection.
    return notPast;
  }

  /** ", traffic 4.2 nm final runway 27" for an arrival close in to this runway or one crossing it. */
  private arrivalTrafficInfo(runway: RunwayEnd, self: Aircraft): string {
    const { airport } = this.scenario;
    const strips = this.strips.get(runway.id)?.blocking ?? [];
    let best: { d: number; ac: Aircraft; rwy: string } | null = null;
    for (const other of this.state.aircraft) {
      if (other === self || other.status !== 'airborne' || !other.runway) continue;
      if (other.lateralMode !== 'approach' && other.lateralMode !== 'localizer') continue;
      const strip = this.strips.get(other.runway)?.strip;
      if (strip === undefined || !strips.includes(strip)) continue;
      const end = findRunway(airport, other.runway);
      if (!end) continue;
      const d = distance(other.x, other.y, end.thresholdX, end.thresholdY);
      if (d > this.tune.trafficInfoNm || alongRunwayNm(end, other.x, other.y) > 0) continue;
      if (!best || d < best.d) best = { d, ac: other, rwy: end.id };
    }
    return best ? `, traffic ${best.ac.type} ${best.d.toFixed(1)} nm final runway ${best.rwy}` : '';
  }

  /** ", traffic departing runway 14" for a departure or landing aircraft on this runway or one crossing it. */
  private runwayTrafficInfo(runway: RunwayEnd, self: Aircraft): string {
    const strips = this.strips.get(runway.id)?.blocking ?? [];
    for (const other of this.state.aircraft) {
      if (other === self || !other.runway) continue;
      if (other.status !== 'lineup' && other.status !== 'rolling' && other.status !== 'rollout') continue;
      const strip = this.strips.get(other.runway)?.strip;
      if (strip === undefined || !strips.includes(strip)) continue;
      const what =
        other.status === 'rollout' ? 'landing' : other.status === 'rolling' ? 'departing' : other.takeoffCleared ? 'departing' : 'lined up';
      return `, traffic ${other.type} ${what} runway ${other.runway}`;
    }
    return '';
  }

  // -------------------------------------------------------------------------
  // Commands

  private applyCommand(cmd: Command): CommandResult {
    const session = this.applySessionCommand(cmd);
    if (session) return session;
    const ac = this.state.aircraft.find((a) => a.callsign === cmd.callsign);
    if (!ac) return { ok: false, message: `${cmd.callsign}: no such aircraft` };
    const perf = this.perf(ac);
    const { airport } = this.scenario;
    const onGround = ac.status !== 'airborne';
    const after = onGround ? ' after departure' : '';

    switch (cmd.type) {
      case 'heading': {
        const h = cmd.heading;
        if (!Number.isFinite(h) || h < 0 || h > 360) {
          return { ok: false, message: `${ac.callsign}: invalid heading ${h}` };
        }
        const cancelled = this.cancelApproach(ac);
        const left = this.leaveProcedure(ac);
        ac.lateralMode = 'heading';
        ac.route = [];
        ac.hold = null;
        ac.targetHeading = normHeading(h);
        ac.turnDirection = cmd.turn ?? null;
        const turn = cmd.turn === 'L' ? 'left ' : cmd.turn === 'R' ? 'right ' : '';
        return {
          ok: true,
          message: `${ac.callsign} turn ${turn}heading ${fmt3(ac.targetHeading)}${after}${cancelled ? ', approach cancelled' : ''}${left}`,
        };
      }
      case 'altitude': {
        const alt = cmd.altitude;
        const minAlt = 1000 + altitudeBase(airport);
        if (!Number.isFinite(alt) || alt < minAlt || alt > perf.maxAltitude) {
          return { ok: false, message: `${ac.callsign}: altitude must be ${minAlt.toLocaleString('en-US')} to ${perf.maxAltitude.toLocaleString('en-US')} ft` };
        }
        const cancelled = ac.lateralMode === 'localizer' ? this.cancelApproach(ac) : false;
        if (ac.via) ac.via = ac.via.speed ? { altitude: false, speed: true } : null;
        ac.targetAltitude = alt;
        ac.expedite = cmd.expedite === true && alt !== ac.altitude;
        const verb = onGround ? 'climb' : alt > ac.altitude ? 'climb' : alt < ac.altitude ? 'descend' : 'maintain';
        return {
          ok: true,
          message: `${ac.callsign} ${verb} ${fmtAlt(alt)}${after}${ac.expedite ? ', expedite' : ''}${cancelled ? ', approach cancelled' : ''}`,
        };
      }
      case 'speed': {
        const spd = cmd.speed;
        const min = ac.lateralMode === 'localizer' ? perf.approachSpeed : perf.minSpeed;
        if (!Number.isFinite(spd) || spd < min || spd > perf.maxSpeed) {
          return { ok: false, message: `${ac.callsign}: speed must be ${min} to ${perf.maxSpeed} kt (${ac.type})` };
        }
        ac.targetSpeed = spd;
        if (ac.via) ac.via = ac.via.altitude ? { altitude: true, speed: false } : null;
        return { ok: true, message: `${ac.callsign} speed ${spd} kt${after}` };
      }
      case 'direct': {
        if (cmd.fixes.length === 0) return { ok: false, message: `${ac.callsign}: no fix given` };
        const unknown = cmd.fixes.filter((f) => !findFix(airport, f));
        if (unknown.length > 0) return { ok: false, message: `${ac.callsign}: unknown fix ${unknown.join(', ')}` };
        const cancelled = this.cancelApproach(ac);
        const fixes = cmd.fixes.map((f) => f.toUpperCase());
        // Direct to a fix of the procedure being flown: the procedure goes on after it ("direct EPICK, resume the arrival").
        const proc = findProcedure(airport, ac.procedure);
        const lastIdx = proc ? proc.legs.findIndex((l) => l.fix === fixes[fixes.length - 1]) : -1;
        let left = '';
        let resumed = '';
        if (proc && lastIdx >= 0) {
          fixes.push(...proc.legs.slice(lastIdx + 1).map((l) => l.fix));
          resumed = lastIdx + 1 < proc.legs.length ? `, then ${proc.name}` : '';
        } else {
          left = this.leaveProcedure(ac);
        }
        ac.lateralMode = 'direct';
        ac.hold = null;
        ac.route = fixes;
        ac.turnDirection = null;
        return {
          ok: true,
          message: `${ac.callsign} direct ${cmd.fixes.map((f) => f.toUpperCase()).join(' ')}${resumed}${after}${cancelled ? ', approach cancelled' : ''}${left}`,
        };
      }
      case 'procedure': {
        const j = joinProcedure(ac, airport, cmd.name, this.state.runwaysInUse, cmd.transition);
        if (!j.ok) return { ok: false, message: `${ac.callsign} unable: ${j.reason}` };
        if (j.route.length === 0) {
          // A vector SID: nothing to fly but runway heading and vectors.
          if (ac.status === 'airborne') return { ok: false, message: `${ac.callsign} unable: ${j.procedure.name} has no fix to fly to` };
        }
        const cancelled = this.cancelApproach(ac);
        ac.procedure = j.procedure.id;
        ac.route = j.route;
        ac.hold = null;
        ac.turnDirection = null;
        ac.routeEndHeading = j.procedure.endHeading ?? null;
        if (ac.via) ac.via = null;
        if (j.route.length > 0) ac.lateralMode = 'direct';
        if (j.procedure.kind === 'SID' && j.procedure.exitGate && !ac.isArrival) ac.exitFix = j.procedure.exitGate;
        const what = j.procedure.kind === 'APPROACH' ? `${j.procedure.label ?? j.procedure.name} transition` : j.procedure.kind === 'SID' ? 'departure' : 'arrival';
        const from = j.route.length > 0 && ac.status === 'airborne' ? ` from ${j.route[0]}` : '';
        return { ok: true, message: `${ac.callsign} ${j.procedure.name} ${what}${from}${after}${cancelled ? ', approach cancelled' : ''}` };
      }
      case 'via': {
        const proc = findProcedure(airport, ac.procedure);
        if (!proc || ac.route.length === 0) return { ok: false, message: `${ac.callsign} is not flying a published procedure` };
        if (!proc.legs.some((l) => l.alt || l.speed) && !(ac.isArrival && ac.runway)) {
          return { ok: false, message: `${ac.callsign}: ${proc.name} has no altitude or speed restrictions` };
        }
        ac.via = { altitude: true, speed: true };
        return { ok: true, message: `${ac.callsign} ${ac.isArrival ? 'descend' : 'climb'} via the ${proc.name} ${proc.kind === 'SID' ? 'departure' : proc.kind === 'STAR' ? 'arrival' : 'approach'}${after}` };
      }
      case 'land':
      case 'intercept': {
        if (!ac.isArrival) return { ok: false, message: `${ac.callsign} is a departure, not landing here` };
        // Unless the scenario requires a separate landing clearance, I lands by itself just like L.
        const separate = this.landingClearanceNm() !== null;
        const landing = cmd.type === 'land' || !separate;
        const want = findRunway(airport, cmd.runway)?.id ?? cmd.runway.toUpperCase();
        const onApproach = (ac.lateralMode === 'approach' || ac.lateralMode === 'localizer') && ac.runway === want;
        if (onApproach) {
          // Already cleared for this approach: only the landing clearance can be added.
          if (cmd.type === 'intercept') return { ok: false, message: `${ac.callsign} is already cleared for the approach to runway ${want}` };
          if (ac.landingCleared) return { ok: false, message: `${ac.callsign} is already cleared to land runway ${want}` };
          if (!this.state.runwaysInUse.includes(want)) {
            return { ok: false, message: `${ac.callsign} unable to land: runway ${want} not in use` };
          }
          ac.landingCleared = true;
          const rw = findRunway(airport, want);
          return { ok: true, message: `${ac.callsign} runway ${want}, cleared to land${rw ? this.runwayTrafficInfo(rw, ac) : ''}` };
        }
        // Flying published approach fixes for this runway (C I28L, or a STAR into them): cleared via them.
        const viaFixes = ac.lateralMode === 'direct' && ac.route.length > 0 && this.routeOnApproach(ac, want);
        const check = checkLandingClearance(ac, airport, cmd.runway, this.state.wind, this.state.runwaysInUse, viaFixes);
        if (!check.ok) {
          return { ok: false, message: `${ac.callsign} unable ${cmd.type === 'land' ? 'to land' : 'to intercept'}: ${check.reason}` };
        }
        ac.lateralMode = 'approach';
        if (!viaFixes) ac.route = [];
        ac.hold = null;
        ac.runway = check.runway.id;
        ac.landingCleared = landing;
        ac.lastCrossTrack = null;
        // Traffic on the runway (or one crossing it) goes with a landing clearance.
        const info = landing ? this.runwayTrafficInfo(check.runway, ac) : '';
        const via = viaFixes ? ` via ${ac.route[0]}` : '';
        const label = check.runway.approachLabel ?? 'ILS';
        if (check.runway.ils === false) {
          // No ILS: a visual approach; the pilot lines up with the runway himself.
          return {
            ok: true,
            message: landing
              ? `${ac.callsign} cleared visual approach${via} and to land runway ${check.runway.id}${info}`
              : `${ac.callsign} cleared visual approach${via} runway ${check.runway.id}`,
          };
        }
        return {
          ok: true,
          message:
            cmd.type === 'land'
              ? `${ac.callsign} cleared${viaFixes ? ` ${label} approach${via} and` : ''} to land runway ${check.runway.id}${info}`
              : landing
                ? `${ac.callsign} cleared to intercept${via} and land runway ${check.runway.id}${info}`
                : `${ac.callsign} cleared to intercept${via}, ${label} runway ${check.runway.id}`,
        };
      }
      case 'hold': {
        if (ac.status !== 'airborne') return { ok: false, message: `${ac.callsign} is not airborne` };
        let point = { x: ac.x, y: ac.y };
        let fixName: string | null = null;
        if (cmd.fix) {
          const fix = findFix(airport, cmd.fix);
          if (!fix) return { ok: false, message: `${ac.callsign}: unknown fix ${cmd.fix}` };
          point = fix;
          fixName = fix.name;
        }
        const cancelled = this.cancelApproach(ac);
        this.leaveProcedure(ac);
        // A published hold at the fix is flown as published unless a turn direction is given.
        const published = fixName && !cmd.turn ? findPublishedHold(airport, fixName) : undefined;
        if (published) {
          const legSec = published.legSec ?? (published.legNm ? Math.round((published.legNm / Math.max(120, ac.targetSpeed)) * 3600) : undefined);
          const hold = startHold(ac, point, fixName, published.turn, published.inbound, legSec);
          const leg = published.legSec ? `${published.legSec / 60}-minute legs` : published.legNm ? `${published.legNm} nm legs` : '';
          return {
            ok: true,
            message: `${ac.callsign} hold at ${fixName} as published, inbound ${fmt3(hold.inbound)}, ${published.turn === 'L' ? 'left' : 'right'} turns${leg ? `, ${leg}` : ''}${cancelled ? ', approach cancelled' : ''}`,
          };
        }
        const turn = cmd.turn ?? 'R';
        const hold = startHold(ac, point, fixName, turn);
        const where = fixName ? `at ${fixName}` : 'present position';
        return {
          ok: true,
          message: `${ac.callsign} hold ${where}, inbound ${fmt3(hold.inbound)}, ${turn === 'L' ? 'left' : 'right'} turns${cancelled ? ', approach cancelled' : ''}`,
        };
      }
      case 'goAround': {
        if (ac.status === 'rolling' || ac.status === 'lineup') return this.abortTakeoff(ac);
        if (ac.lateralMode === 'localizer' && ac.runway) {
          const runway = findRunway(airport, ac.runway);
          if (runway) this.missedApproach(ac, runway, 'instructed by ATC', this.state.tick);
          return { ok: true, message: `${ac.callsign} go around, fly runway heading, climb 3,000 ft` };
        }
        if (ac.lateralMode === 'approach') {
          this.cancelApproach(ac);
          return { ok: true, message: `${ac.callsign} approach clearance cancelled, continue heading ${fmt3(ac.heading)}` };
        }
        return { ok: false, message: `${ac.callsign} is not on approach` };
      }
      case 'lineUp':
      case 'takeoff': {
        const lineUpOnly = cmd.type === 'lineUp';
        const immediate = cmd.type === 'takeoff' && cmd.immediate === true;
        if (ac.status === 'rolling' || ac.status === 'airborne') {
          return { ok: false, message: `${ac.callsign} is already ${ac.status === 'rolling' ? 'rolling' : 'airborne'}` };
        }
        if (ac.aborting) return { ok: false, message: `${ac.callsign} is vacating the runway` };
        if (lineUpOnly && ac.status === 'lineup') {
          return { ok: false, message: `${ac.callsign} is already ${ac.groundSec > 0 ? 'lining up' : 'lined up'}` };
        }
        const wanted = cmd.runway ?? ac.runway ?? '';
        const runway = findRunway(airport, wanted);
        if (!runway) {
          const ids = airport.runways.map((r) => r.id).join(', ');
          return { ok: false, message: `${ac.callsign}: unknown runway ${wanted} (available: ${ids})` };
        }
        if (ac.status === 'lineup' && runway.id !== ac.runway) {
          return { ok: false, message: `${ac.callsign} is lined up on ${ac.runway}, cannot change runway` };
        }
        const tw = tailwind(runway, this.state.wind);
        if (!this.state.runwaysInUse.includes(runway.id)) {
          return { ok: false, message: `${ac.callsign} unable: runway ${runway.id} not in use, tailwind ${Math.round(tw)} kt` };
        }
        // Intersection: given now, or kept from the line-up or the holding point (same runway).
        const kept = ac.status === 'lineup' || runway.id === ac.runway ? ac.fromIntersection : null;
        const wantedInt = cmd.intersection?.toUpperCase() ?? kept;
        if (ac.status === 'lineup' && cmd.intersection && wantedInt !== ac.fromIntersection) {
          return { ok: false, message: `${ac.callsign} is lined up ${ac.fromIntersection ? `at ${ac.fromIntersection}` : 'at the threshold'}` };
        }
        const intersection = wantedInt ? runway.intersections?.find((i) => i.name === wantedInt) : undefined;
        if (wantedInt && !intersection) {
          const names = (runway.intersections ?? []).map((i) => i.name).join(', ') || 'none';
          return { ok: false, message: `${ac.callsign}: no intersection ${wantedInt} on runway ${runway.id} (available: ${names})` };
        }
        const lengthM = this.runwayLengthM(runway);
        const available = intersection ? intersection.remainingM : lengthM;
        const needed = takeoffRunNeeded(ac);
        if (needed > available) {
          return {
            ok: false,
            message: `${ac.callsign} unable: ${intersection ? `${intersection.name} leaves` : `runway ${runway.id} has`} ${fmtM(available)}, ${ac.type} needs ${fmtM(needed)}`,
          };
        }
        const where = intersection ? intersection.name : '';
        // Line up behind landing (or departing) traffic once it is well down the runway;
        // takeoff only with the runway clear.
        const offsetNm = intersection ? Math.max(0, lengthM - intersection.remainingM) / 1852 : 0;
        const blocker = this.runwayBlocker(runway, ac, lineUpOnly ? { lineUpAtNm: offsetNm } : { takeoffFromNm: offsetNm });
        if (blocker) {
          return { ok: false, message: `${ac.callsign} unable${lineUpOnly ? ' to line up' : ''}: runway ${runway.id} occupied by ${blocker}` };
        }
        if (!lineUpOnly) {
          const wake = this.wakeWait(ac, runway, intersection !== undefined);
          if (wake.sec > 0) {
            return { ok: false, message: `${ac.callsign} unable: wake turbulence behind ${wake.leader}, ${wake.sec} s to wait` };
          }
        }

        // Taxi to another runway instantly (no ground movement model yet); lining up takes time.
        if (ac.status !== 'lineup') {
          this.moveToRunway(ac, runway.id, offsetNm);
          ac.fromIntersection = intersection?.name ?? null;
          ac.status = 'lineup';
          // Cleared straight for takeoff, the crew lines up without stopping (a rolling start).
          ac.groundSec = Math.max(0, this.tune.lineUpSec - (lineUpOnly ? 0 : this.tune.rollingStartSavingSec));
          if (immediate) ac.groundSec = Math.min(ac.groundSec, this.tune.immediateLineUpSec);
        } else if (immediate) {
          ac.groundSec = Math.min(ac.groundSec, this.tune.immediateLineUpSec);
        }
        // Arrivals close in to this runway, or one crossing it, go with the clearance.
        const info = this.arrivalTrafficInfo(runway, ac);
        if (lineUpOnly) {
          return { ok: true, message: `${ac.callsign}${where ? ` via ${where},` : ''} line up and wait runway ${runway.id}${info}` };
        }
        ac.takeoffCleared = true;
        if (ac.groundSec <= 0) this.startRoll(ac);
        return {
          ok: true,
          message: `${ac.callsign}${where ? ` from ${where},` : ''} cleared for ${immediate ? 'immediate ' : ''}takeoff runway ${runway.id}${info}`,
        };
      }
      case 'holdShort': {
        if (ac.isArrival) return { ok: false, message: `${ac.callsign} is not a departure` };
        if (ac.status === 'lineup' || ac.status === 'rolling') {
          return { ok: false, message: `${ac.callsign} is on runway ${ac.runway}${ac.status === 'lineup' ? ' (A cancels the line-up)' : ''}` };
        }
        if (ac.status !== 'waiting') return { ok: false, message: `${ac.callsign} is airborne` };
        const wanted = cmd.runway ?? ac.runway ?? '';
        const runway = findRunway(airport, wanted);
        if (!runway) {
          const ids = airport.runways.map((r) => r.id).join(', ');
          return { ok: false, message: `${ac.callsign}: unknown runway ${wanted} (available: ${ids})` };
        }
        if (!this.state.runwaysInUse.includes(runway.id)) {
          return { ok: false, message: `${ac.callsign} unable: runway ${runway.id} not in use` };
        }
        const name = cmd.intersection?.toUpperCase();
        const intersection = name ? runway.intersections?.find((i) => i.name === name) : undefined;
        if (name && !intersection) {
          const names = (runway.intersections ?? []).map((i) => i.name).join(', ') || 'none';
          return { ok: false, message: `${ac.callsign}: no intersection ${name} on runway ${runway.id} (available: ${names})` };
        }
        const available = intersection ? intersection.remainingM : this.runwayLengthM(runway);
        const needed = takeoffRunNeeded(ac);
        if (needed > available) {
          return { ok: false, message: `${ac.callsign} unable: ${intersection?.name ?? runway.id} leaves ${fmtM(available)}, ${ac.type} needs ${fmtM(needed)}` };
        }
        // Taxiing is instant here (no ground model in this mode).
        ac.fromIntersection = intersection?.name ?? null;
        this.moveToRunway(ac, runway.id, this.holdingOffsetNm(runway.id, ac.fromIntersection));
        return {
          ok: true,
          message: intersection
            ? `${ac.callsign} taxi to holding point ${intersection.name}, hold short runway ${runway.id}, ${fmtM(intersection.remainingM)} available`
            : `${ac.callsign} taxi to holding point runway ${runway.id}, full length`,
        };
      }
      default:
        return { ok: false, message: `${ac.callsign}: unknown instruction ${(cmd as { type: string }).type}` };
    }
  }

  /** Wind, developer mode and other session controls; null for ATC instructions. */
  private applySessionCommand(cmd: Command): CommandResult | null {
    const s = this.state;
    const { airport } = this.scenario;
    switch (cmd.type) {
      case 'setWind': {
        if (!Number.isFinite(cmd.direction) || !Number.isFinite(cmd.speed) || cmd.speed < 0 || cmd.speed > 100) {
          return { ok: false, message: 'Wind: direction 0-360 and speed 0-100 kt' };
        }
        s.wind.direction = Math.round(normHeading(cmd.direction));
        s.wind.speed = Math.round(cmd.speed * 10) / 10;
        if (cmd.hold !== undefined) this.tune.windFrozen = cmd.hold;
        this.refreshRunways(s.tick);
        const dir = String(s.wind.direction).padStart(3, '0');
        const holding = this.scenario.weather.variable ? (this.tune.windFrozen ? ', held' : ', will keep shifting') : '';
        return { ok: true, message: `Wind set to ${dir}° ${s.wind.speed} kt${holding}; runways in use ${s.runwaysInUse.join(', ') || 'none'}` };
      }
      case 'devTune': {
        const changed = applyTuning(this.tune, cmd.tuning ?? {});
        if (changed.length === 0) return { ok: false, message: 'Developer mode: nothing to change' };
        this.retune();
        this.refreshRunways(s.tick);
        const shown = changed.map((k) => `${k} = ${JSON.stringify(this.tune[k])}`).join(', ');
        return { ok: true, message: `Developer mode: ${shown}` };
      }
      case 'setTraffic': {
        const t = cmd.traffic;
        const ok = (p: SpawnProfile | undefined) =>
          p !== undefined && Number.isFinite(p.minIntervalSec) && Number.isFinite(p.maxIntervalSec) && p.minIntervalSec > 0 && p.maxIntervalSec >= p.minIntervalSec;
        if (!t || !ok(t.arrivals) || !ok(t.departures)) return { ok: false, message: 'Traffic: spawn intervals must be positive, min no more than max' };
        this.traffic = { arrivals: { ...t.arrivals }, departures: { ...t.departures }, ...(t.mix ? { mix: { ...t.mix } } : {}) };
        // The next spawn comes no later than the new longest interval from now, so busier traffic starts at once.
        for (const [timer, p] of [
          [this.spawner.arrivals, this.traffic.arrivals],
          [this.spawner.departures, this.traffic.departures],
        ] as const) {
          timer.nextTick = Math.min(timer.nextTick, s.tick + Math.max(1, Math.round(this.spawnProfile(p).maxIntervalSec / DT)));
        }
        const every = (p: SpawnProfile) => `${Math.round(p.minIntervalSec)}-${Math.round(p.maxIntervalSec)} s`;
        const label = cmd.label ? `${cmd.label}: ` : '';
        return { ok: true, message: `Traffic set to ${label}arrivals every ${every(this.traffic.arrivals)}, departures every ${every(this.traffic.departures)}` };
      }
      case 'devScore': {
        if (!Number.isFinite(cmd.score)) return { ok: false, message: 'Developer mode: score must be a number' };
        s.stats.score = Math.round(cmd.score);
        return { ok: true, message: `Developer mode: score set to ${s.stats.score}` };
      }
      case 'devRemove': {
        const ac = s.aircraft.find((a) => a.callsign === cmd.callsign);
        if (!ac) return { ok: false, message: `${cmd.callsign}: no such aircraft` };
        s.aircraft = s.aircraft.filter((a) => a !== ac);
        return { ok: true, message: `Developer mode: ${ac.callsign} removed` };
      }
      case 'devEdit': {
        const ac = s.aircraft.find((a) => a.callsign === cmd.callsign);
        if (!ac) return { ok: false, message: `${cmd.callsign}: no such aircraft` };
        if (ac.status !== 'airborne') return { ok: false, message: `${ac.callsign} is on the ground; only airborne aircraft can be edited` };
        const num = (v: number | undefined) => v !== undefined && Number.isFinite(v);
        if (num(cmd.x)) ac.x = cmd.x as number;
        if (num(cmd.y)) ac.y = cmd.y as number;
        if (num(cmd.altitude)) {
          ac.altitude = Math.max(airport.elevation, cmd.altitude as number);
          ac.targetAltitude = ac.altitude;
          ac.verticalSpeed = 0;
        }
        if (num(cmd.speed)) {
          ac.speed = Math.max(0, cmd.speed as number);
          ac.targetSpeed = ac.speed;
        }
        if (num(cmd.heading)) {
          this.cancelApproach(ac);
          ac.lateralMode = 'heading';
          ac.route = [];
          ac.hold = null;
          ac.heading = normHeading(cmd.heading as number);
          ac.targetHeading = ac.heading;
          ac.turnDirection = null;
        }
        if (num(cmd.x) || num(cmd.y)) ac.lastCrossTrack = null;
        return { ok: true, message: `Developer mode: ${ac.callsign} moved to ${ac.x.toFixed(1)}, ${ac.y.toFixed(1)} nm, ${Math.round(ac.altitude)} ft, heading ${fmt3(ac.heading)}, ${Math.round(ac.speed)} kt` };
      }
      case 'devSpawn': {
        const callsign = cmd.callsign.trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9]{1,7}$/.test(callsign)) return { ok: false, message: `Developer mode: invalid callsign "${cmd.callsign}"` };
        if (s.aircraft.some((a) => a.callsign === callsign)) return { ok: false, message: `${callsign} already exists` };
        const data = TYPE_DATA.find((t) => t.type === cmd.aircraftType.toUpperCase());
        if (!data) return { ok: false, message: `Developer mode: unknown type ${cmd.aircraftType} (have: ${TYPE_DATA.map((t) => t.type).join(', ')})` };
        const id = this.nextId++;
        const base = performanceOf({ type: data.type, category: data.category });
        if (cmd.arrival) {
          const altitude = cmd.altitude ?? 6000 + altitudeBase(airport);
          const x = cmd.x ?? 0;
          const y = cmd.y ?? 0;
          const heading = normHeading(cmd.heading ?? Math.round(normHeading((Math.atan2(-x, -y) * 180) / Math.PI)));
          const speed = Math.min(cmd.speed ?? 250, base.maxSpeed);
          s.aircraft.push(this.newAircraft(id, callsign, data.type, data.category, { x, y, altitude, heading, speed }));
          s.stats.arrivalsSpawned++;
          this.events.push({ type: 'spawned', tick: s.tick, callsign, isArrival: true, where: 'developer mode' });
          return { ok: true, message: `Developer mode: ${callsign} (${data.type}) added at ${x.toFixed(1)}, ${y.toFixed(1)} nm, ${altitude} ft` };
        }
        const exits = airport.fixes.filter((f) => f.kind === 'exit');
        const runway = findRunway(airport, cmd.runway ?? s.runwaysInUse[0] ?? airport.preferredRunways[0] ?? '');
        if (!runway) return { ok: false, message: 'Developer mode: no runway for the departure' };
        const exit = cmd.exitFix ? findFix(airport, cmd.exitFix) : exits[0];
        if (!exit || exit.kind !== 'exit') return { ok: false, message: `Developer mode: ${cmd.exitFix ?? ''} is not an exit fix` };
        const ac = this.newAircraft(id, callsign, data.type, data.category, {
          x: runway.thresholdX,
          y: runway.thresholdY,
          altitude: airport.elevation,
          heading: runway.heading,
          speed: 0,
        });
        Object.assign(ac, {
          isArrival: false,
          status: 'waiting',
          targetAltitude: Math.max(5000, Math.ceil((airport.elevation + 2000) / 1000) * 1000),
          targetSpeed: Math.min(250, base.maxSpeed),
          runway: runway.id,
          exitFix: exit.name,
          exitAltitude: 10000 + altitudeBase(airport),
        } satisfies Partial<Aircraft>);
        s.aircraft.push(ac);
        s.stats.departuresSpawned++;
        this.events.push({ type: 'spawned', tick: s.tick, callsign, isArrival: false, where: runway.id });
        return { ok: true, message: `Developer mode: ${callsign} (${data.type}) holding short of runway ${runway.id}, exit ${exit.name}` };
      }
      default:
        return null;
    }
  }

  /** A fresh airborne aircraft (developer mode). */
  private newAircraft(
    id: number,
    callsign: string,
    type: string,
    category: Aircraft['category'],
    at: { x: number; y: number; altitude: number; heading: number; speed: number },
  ): Aircraft {
    return {
      id,
      callsign,
      type,
      category,
      isArrival: true,
      status: 'airborne',
      ...at,
      targetHeading: at.heading,
      turnDirection: null,
      targetAltitude: at.altitude,
      targetSpeed: at.speed,
      expedite: false,
      verticalSpeed: 0,
      groundSec: 0,
      takeoffCleared: false,
      aborting: false,
      lateralMode: 'heading',
      route: [],
      runway: null,
      lastCrossTrack: null,
      landingCleared: false,
      fromIntersection: null,
      turnAltitude: 0,
      hold: null,
      exitFix: null,
      exitAltitude: 0,
      inConflict: false,
      conflictWarning: false,
      spawnTick: this.state.tick,
    };
  }

  /**
   * A departure holding short of a runway that is no longer in use is sent to
   * the preferred runway in use (taxiing is instant; there is no ground model here).
   */
  private reassignIfClosed(ac: Aircraft): void {
    const { airport } = this.scenario;
    const inUse = this.state.runwaysInUse;
    if (ac.isArrival || ac.status !== 'waiting' || !ac.runway || inUse.includes(ac.runway)) return;
    const to = airport.preferredRunways.find((r) => inUse.includes(r)) ?? inUse[0];
    if (!to) return; // every runway closed: it waits
    const from = ac.runway;
    ac.fromIntersection = null;
    this.moveToRunway(ac, to);
    this.events.push({ type: 'runwayReassigned', tick: this.state.tick, callsign: ac.callsign, from, to });
  }

  /** A on a departure: reject a takeoff below V1 (refused above it), or withdraw a takeoff clearance given while lining up. */
  private abortTakeoff(ac: Aircraft): CommandResult {
    const runway = ac.runway ?? '';
    if (ac.aborting) return { ok: false, message: `${ac.callsign} is already vacating runway ${runway}` };
    if (ac.status === 'rolling') {
      const perf = this.perf(ac);
      if (ac.speed >= perf.rotateSpeed - this.tune.v1MarginKt) {
        return { ok: false, message: `${ac.callsign} unable, past V1, continuing the takeoff` };
      }
      ac.aborting = true;
      ac.takeoffCleared = false;
      // Its takeoff no longer counts for wake turbulence timing.
      const r = this.replacedTakeoff.get(ac.callsign);
      if (r) {
        if (r.last) this.lastTakeoff.set(r.strip, r.last);
        else this.lastTakeoff.delete(r.strip);
        this.replacedTakeoff.delete(ac.callsign);
      }
      this.events.push({ type: 'takeoffAborted', tick: this.state.tick, callsign: ac.callsign, runway, rolling: true });
      return { ok: true, message: `${ac.callsign} stop immediately, I say again, stop immediately, runway ${runway}` };
    }
    // Lining up or lined up. A takeoff clearance is withdrawn first; a second A cancels the line-up.
    if (ac.takeoffCleared) {
      ac.takeoffCleared = false;
      this.events.push({ type: 'takeoffAborted', tick: this.state.tick, callsign: ac.callsign, runway, rolling: false });
      return { ok: true, message: `${ac.callsign} takeoff clearance cancelled, hold position runway ${runway}` };
    }
    const at = ac.fromIntersection ? ` at ${ac.fromIntersection}` : '';
    if (ac.groundSec > 0) {
      // Still lining up: it stops and backs off to the holding point, taking as long as it has been at it.
      const spent = this.tune.lineUpSec - ac.groundSec;
      ac.aborting = true;
      ac.vacate = undefined;
      ac.groundSec = Math.max(2, Math.min(this.tune.lineUpSec, spent));
      this.events.push({ type: 'lineUpCancelled', tick: this.state.tick, callsign: ac.callsign, runway });
      return { ok: true, message: `${ac.callsign} cancel line-up, hold short runway ${runway}${at}` };
    }
    // Lined up: it cannot back up, so it vacates ahead at the nearest exit.
    const exit = this.startVacate(ac);
    const e: SimEvent = { type: 'lineUpCancelled', tick: this.state.tick, callsign: ac.callsign, runway };
    if (exit) e.exit = exit;
    this.events.push(e);
    return {
      ok: true,
      message: exit
        ? `${ac.callsign} line-up cancelled, vacate runway ${runway} via ${exit}, taxi back to the holding point`
        : `${ac.callsign} line-up cancelled, vacate runway ${runway}`,
    };
  }

  /** Off the published procedure (vectored, or sent elsewhere): stop following it. Returns text for the reply. */
  private leaveProcedure(ac: Aircraft): string {
    if (!ac.procedure) return '';
    const proc = findProcedure(this.scenario.airport, ac.procedure);
    const via = ac.via ? true : false;
    ac.procedure = null;
    ac.via = null;
    ac.routeEndHeading = null;
    if (!proc || ac.status !== 'airborne') return '';
    return via ? `, ${proc.name} and its restrictions cancelled` : '';
  }

  /** Does the route lead to a published approach fix of this runway? */
  private routeOnApproach(ac: Aircraft, runwayId: string): boolean {
    const procs = (this.scenario.airport.procedures ?? []).filter((p) => p.kind === 'APPROACH' && p.runways.includes(runwayId));
    const last = ac.route[ac.route.length - 1];
    return procs.some((p) => p.legs.some((l) => l.fix === last));
  }

  /** Leave approach mode; level off where the aircraft is. Returns true if an approach was cancelled. */
  private cancelApproach(ac: Aircraft): boolean {
    if (ac.lateralMode !== 'approach' && ac.lateralMode !== 'localizer') return false;
    const wasEstablished = ac.lateralMode === 'localizer';
    ac.lateralMode = 'heading';
    ac.runway = null;
    ac.landingCleared = false;
    ac.lastCrossTrack = null;
    ac.targetHeading = ac.heading;
    if (wasEstablished) ac.targetAltitude = Math.max(1000, Math.round(ac.altitude / 100) * 100);
    return true;
  }
}

/** Replay a command log against a scenario; returns the simulation after `ticks`. */
export function replay(scenario: Scenario, log: readonly LoggedCommand[], ticks: number): Simulation {
  const sim = new Simulation(scenario);
  let i = 0;
  for (let t = 0; t < ticks; t++) {
    while (i < log.length && log[i].tick === t) sim.command(log[i++].command);
    sim.step();
  }
  sim.drainEvents();
  return sim;
}

/** Landing aircraft brake to this, then keep it until they need to slow for their exit, kt. */
const RUNWAY_TAXI_KT = 30;
/** Knots to metres per second. */
const KT_MS = 1852 / 3600;

function exitPlan(e: { name: string; distM: number; rapid?: boolean }, speedKt: number): NonNullable<Aircraft['exit']> {
  return { name: e.name, alongNm: e.distM / 1852, speedKt, rapid: e.rapid === true };
}

function fmt3(h: number): string {
  return String(Math.round(h)).padStart(3, '0');
}

function fmtM(m: number): string {
  return `${Math.round(m).toLocaleString('en-US')} m`;
}

function fmtAlt(alt: number): string {
  return `${Math.round(alt).toLocaleString('en-US')} ft`;
}
