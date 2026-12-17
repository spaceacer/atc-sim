// Seeded traffic generation.
//  Arrivals: near an entry gate on the airspace edge (where the airport has
//  them: tracks in from real fixes), otherwise anywhere on the edge;
//  4,000-8,000 ft, heading roughly at the airport.
//  Departures: appear holding short of the preferred runway in use, with an
//  assigned exit fix and the minimum altitude to leave at.

import type { Aircraft, Airport, AirportProcedure, FleetMix, RunwayEnd, SpawnProfile } from '../types.js';
import { TYPE_DATA, performanceOf, type TypeData } from '../aircraft/performance.js';
import { bearing, distance, normHeading } from '../geometry.js';
import { nextFloat, nextInt, pick, type RngState } from '../rng.js';
import { findFix, findRunway } from '../airspace/airport.js';

const ARRIVAL_ALTITUDES = [4000, 5000, 6000, 7000, 8000] as const;
const EXIT_ALTITUDES = [9000, 10000, 11000, 12000] as const;
const ARRIVAL_SPEED = 250;
const DEPARTURE_SPEED = 250;
const DEPARTURE_INITIAL_ALTITUDE = 5000;
/** A normal climb, feet gained per nm flown (about 2,000 ft/min at 250 kt, less a margin). */
const CLIMB_FT_PER_NM = 400;
/** Lowest exit altitude given to a departure on a short SID, above the field's base. */
const MIN_SID_EXIT_FT = 5000;
/** Departures fly runway heading until this height above the field, ft. */
export const DEPARTURE_TURN_HEIGHT = 500;
/** Keep spawns this far from existing traffic (unless 1,000 ft apart). */
const SPAWN_CLEARANCE_NM = 8;
/** Arrivals do not appear this close to a corner of the airspace, nm. */
const CORNER_INSET_NM = 4;
/** Arrivals point at the airport give or take this much, degrees. */
const HEADING_SPREAD = 20;
const SPAWN_ATTEMPTS = 12;
/** Arrivals at an entry gate appear up to this far either side of it along the edge, nm. */
const GATE_SPREAD_NM = 3;
/** ...pointed at the airport give or take this much, degrees (they come in on a track, not from anywhere). */
const GATE_HEADING_SPREAD = 10;
const MAX_WAITING_DEPARTURES = 4;
/** Retry delay when there is no room, seconds. */
const RETRY_SEC = 20;

export interface SpawnTimer {
  nextTick: number;
  spawned: number;
}

export interface SpawnerState {
  arrivals: SpawnTimer;
  departures: SpawnTimer;
  usedCallsigns: string[];
}

export function createSpawner(arr: SpawnProfile, dep: SpawnProfile, dt: number): SpawnerState {
  return {
    arrivals: { nextTick: Math.round(arr.firstSec / dt), spawned: 0 },
    departures: { nextTick: Math.round(dep.firstSec / dt), spawned: 0 },
    usedCallsigns: [],
  };
}

function due(timer: SpawnTimer, profile: SpawnProfile, tick: number): boolean {
  if (tick < timer.nextTick) return false;
  return profile.max === undefined || timer.spawned < profile.max;
}

function schedule(timer: SpawnTimer, profile: SpawnProfile, rng: RngState, tick: number, dt: number): void {
  const interval = profile.minIntervalSec + nextFloat(rng) * (profile.maxIntervalSec - profile.minIntervalSec);
  timer.nextTick = tick + Math.max(1, Math.round(interval / dt));
}

/** A new arrival on the airspace edge, if one is due and there is room. */
export function trySpawnArrival(
  spawner: SpawnerState,
  rng: RngState,
  profile: SpawnProfile,
  airport: Airport,
  traffic: readonly Aircraft[],
  tick: number,
  dt: number,
  nextId: number,
  mix?: FleetMix,
  runwaysInUse?: readonly string[],
): { aircraft: Aircraft; where: string } | null {
  const timer = spawner.arrivals;
  if (!due(timer, profile, tick)) return null;
  const stars = (airport.procedures ?? []).filter(
    (p) => p.kind === 'STAR' && p.entry && p.legs.length > 0 && (!runwaysInUse || p.runways.some((r) => runwaysInUse.includes(r))),
  );
  if (stars.length > 0) return spawnOnStar(spawner, rng, profile, airport, traffic, tick, dt, nextId, stars, mix);

  const { halfWidth: hw, halfHeight: hh } = airport.boundary;
  const gates = airport.entryGates ?? [];
  let chosen: { x: number; y: number; altitude: number; gate?: string } | null = null;
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS && !chosen && gates.length > 0; attempt++) {
    // Near an entry gate: on the track in from a real fix, slid a little along the edge.
    const gate = pick(rng, gates);
    const { x, y } = slideAlongEdge(gate.x, gate.y, (nextFloat(rng) * 2 - 1) * GATE_SPREAD_NM, airport);
    const altitude = pick(rng, ARRIVAL_ALTITUDES) + altitudeBase(airport);
    if (isClear(x, y, altitude, traffic)) chosen = { x, y, altitude, gate: gate.name };
  }
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS && !chosen && gates.length === 0; attempt++) {
    // Pick a point on the perimeter, uniformly by length, away from the corners.
    const w = 2 * (hw - CORNER_INSET_NM);
    const h = 2 * (hh - CORNER_INSET_NM);
    let t = nextFloat(rng) * 2 * (w + h);
    let x: number;
    let y: number;
    if (t < w) {
      x = -hw + CORNER_INSET_NM + t;
      y = hh; // north edge
    } else if ((t -= w) < h) {
      x = hw; // east edge
      y = hh - CORNER_INSET_NM - t;
    } else if ((t -= h) < w) {
      x = hw - CORNER_INSET_NM - t;
      y = -hh; // south edge
    } else {
      t -= w;
      x = -hw; // west edge
      y = -hh + CORNER_INSET_NM + t;
    }
    const altitude = pick(rng, ARRIVAL_ALTITUDES) + altitudeBase(airport);
    if (isClear(x, y, altitude, traffic)) chosen = { x, y, altitude };
  }
  if (!chosen) {
    timer.nextTick = tick + Math.round(RETRY_SEC / dt);
    return null;
  }

  const typeInfo = pickType(rng, airport, mix);
  const callsign = newCallsign(rng, airport, spawner.usedCallsigns);
  const spread = (nextFloat(rng) * 2 - 1) * (chosen.gate ? GATE_HEADING_SPREAD : HEADING_SPREAD);
  const heading = Math.round(normHeading(bearing(chosen.x, chosen.y, 0, 0) + spread)) || 360;
  timer.spawned++;
  schedule(timer, profile, rng, tick, dt);

  const aircraft = baseAircraft(nextId, callsign, typeInfo.type, typeInfo.category, tick);
  Object.assign(aircraft, {
    isArrival: true,
    status: 'airborne',
    x: chosen.x,
    y: chosen.y,
    altitude: chosen.altitude,
    targetAltitude: chosen.altitude,
    heading,
    targetHeading: heading,
    speed: Math.min(ARRIVAL_SPEED, performanceOf(aircraft).maxSpeed),
    targetSpeed: Math.min(ARRIVAL_SPEED, performanceOf(aircraft).maxSpeed),
  } satisfies Partial<Aircraft>);
  const from = compassName(chosen.x, chosen.y);
  return { aircraft, where: chosen.gate ? `${from} via ${chosen.gate}` : from };
}

/**
 * An arrival on a published STAR: it appears where the STAR's path enters the
 * airspace, heading along it, at the altitude published
 * for its first fix inside the airspace. Each entry point is equally likely,
 * whatever the number of transitions through it.
 */
function spawnOnStar(
  spawner: SpawnerState,
  rng: RngState,
  profile: SpawnProfile,
  airport: Airport,
  traffic: readonly Aircraft[],
  tick: number,
  dt: number,
  nextId: number,
  stars: readonly AirportProcedure[],
  mix?: FleetMix,
): { aircraft: Aircraft; where: string } | null {
  const timer = spawner.arrivals;
  const groups = new Map<string, AirportProcedure[]>();
  for (const p of stars) {
    const key = `${p.entry!.from ?? p.name}|${p.entry!.x}|${p.entry!.y}`;
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  }
  const entries = [...groups.values()];
  let chosen: { star: AirportProcedure; altitude: number } | null = null;
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS && !chosen; attempt++) {
    const star = pick(rng, pick(rng, entries));
    const altitude = starEntryAltitude(star, airport, rng);
    if (isClear(star.entry!.x, star.entry!.y, altitude, traffic)) chosen = { star, altitude };
  }
  if (!chosen) {
    timer.nextTick = tick + Math.round(RETRY_SEC / dt);
    return null;
  }
  const { star, altitude } = chosen;
  const typeInfo = pickType(rng, airport, mix);
  const callsign = newCallsign(rng, airport, spawner.usedCallsigns);
  timer.spawned++;
  schedule(timer, profile, rng, tick, dt);
  const aircraft = baseAircraft(nextId, callsign, typeInfo.type, typeInfo.category, tick);
  const perf = performanceOf(aircraft);
  const first = star.legs[0];
  let speed = Math.min(ARRIVAL_SPEED, perf.maxSpeed);
  if (first.speed && first.speed.kind !== 'atOrAbove') speed = Math.min(speed, first.speed.kt);
  const heading = Math.round(star.entry!.heading) || 360;
  Object.assign(aircraft, {
    isArrival: true,
    status: 'airborne',
    x: star.entry!.x,
    y: star.entry!.y,
    altitude,
    targetAltitude: altitude,
    heading,
    targetHeading: heading,
    speed,
    targetSpeed: speed,
    expectedProcedure: star.name,
  } satisfies Partial<Aircraft>);
  // It holds that heading until the controller says otherwise: nothing flies a route
  // unless cleared for it (C <STAR>, C <fix>). The message names the STAR to expect.
  const from = compassName(star.entry!.x, star.entry!.y);
  return { aircraft, where: `${from}, expecting the ${star.name} arrival` };
}

/**
 * Altitude an arrival enters at: the restriction of the first fix ahead that
 * has one (the upper limit of a window, the floor of "at or above"), rounded up
 * to a thousand feet, between 4,000 ft and 17,000 ft above the field's base.
 */
function starEntryAltitude(star: AirportProcedure, airport: Airport, rng: RngState): number {
  const base = altitudeBase(airport);
  const leg = star.legs.find((l) => l.alt);
  let alt: number;
  if (leg?.alt) alt = Math.ceil(leg.alt.ft / 1000) * 1000;
  else alt = pick(rng, ARRIVAL_ALTITUDES) + base;
  return Math.max(base + 4000, Math.min(base + 17000, alt));
}

/** Move a point on the boundary by `d` nm along its edge, staying CORNER_INSET_NM from the corners. */
function slideAlongEdge(x: number, y: number, d: number, airport: Airport): { x: number; y: number } {
  const { halfWidth: hw, halfHeight: hh } = airport.boundary;
  const clamp = (v: number, lim: number) => Math.max(-lim + CORNER_INSET_NM, Math.min(lim - CORNER_INSET_NM, v));
  if (Math.abs(Math.abs(y) - hh) < 1e-6) return { x: clamp(x + d, hw), y };
  return { x, y: clamp(y + d, hh) };
}

/** A new departure holding short of its runway, if one is due and the queue has room. */
export function trySpawnDeparture(
  spawner: SpawnerState,
  rng: RngState,
  profile: SpawnProfile,
  airport: Airport,
  traffic: readonly Aircraft[],
  runwaysInUse: readonly string[],
  tick: number,
  dt: number,
  nextId: number,
  mix?: FleetMix,
): { aircraft: Aircraft; where: string } | null {
  const timer = spawner.departures;
  if (!due(timer, profile, tick)) return null;

  const exits = airport.fixes.filter((f) => f.kind === 'exit');
  const runwayId = airport.preferredRunways.find((r) => runwaysInUse.includes(r)) ?? runwaysInUse[0];
  const runway = runwayId ? findRunway(airport, runwayId) : undefined;
  const waiting = traffic.filter((a) => a.status === 'waiting' || a.status === 'lineup').length;
  if (!runway || exits.length === 0 || waiting >= MAX_WAITING_DEPARTURES) {
    timer.nextTick = tick + Math.round(RETRY_SEC / dt);
    return null;
  }

  const typeInfo = pickType(rng, airport, mix);
  const callsign = newCallsign(rng, airport, spawner.usedCallsigns);
  // A published SID for the runway, if the airport has them: each exit gate equally likely.
  const sid = pickSid(rng, airport, runway.id);
  const exit = sid?.exitGate ? findFix(airport, sid.exitGate) ?? pick(rng, exits) : pick(rng, exits);
  let exitAltitude = pick(rng, EXIT_ALTITUDES) + altitudeBase(airport);
  if (airport.procedures) {
    // An exit reached quickly (a short SID, or a gate close to the field): no higher than a normal climb gets on the way.
    const len = sid?.exitGate === exit.name ? sidLengthNm(airport, runway, sid) : distance(runway.thresholdX, runway.thresholdY, exit.x, exit.y);
    const reach = altitudeBase(airport) + Math.floor((len * CLIMB_FT_PER_NM) / 1000) * 1000;
    exitAltitude = Math.max(altitudeBase(airport) + MIN_SID_EXIT_FT, Math.min(exitAltitude, reach));
  }
  timer.spawned++;
  schedule(timer, profile, rng, tick, dt);

  const aircraft = baseAircraft(nextId, callsign, typeInfo.type, typeInfo.category, tick);
  Object.assign(aircraft, {
    isArrival: false,
    status: 'waiting',
    x: runway.thresholdX,
    y: runway.thresholdY,
    altitude: airport.elevation,
    targetAltitude: Math.max(DEPARTURE_INITIAL_ALTITUDE, roundUp(airport.elevation + 2000)),
    heading: runway.heading,
    targetHeading: runway.heading,
    speed: 0,
    targetSpeed: Math.min(DEPARTURE_SPEED, performanceOf(aircraft).maxSpeed),
    runway: runway.id,
    exitFix: exit.name,
    exitAltitude,
  } satisfies Partial<Aircraft>);
  // No route is loaded: after takeoff it holds runway heading until the controller clears
  // it onto its SID (C <SID>) or direct to a fix. The SID it expects is noted.
  if (sid) aircraft.expectedProcedure = sid.name;
  return { aircraft, where: runway.id };
}

/** Length of a SID's route from the runway to its exit gate, nm. */
function sidLengthNm(airport: Airport, runway: RunwayEnd, sid: AirportProcedure): number {
  let x = runway.thresholdX;
  let y = runway.thresholdY;
  let len = 0;
  for (const l of sid.legs) {
    const f = findFix(airport, l.fix);
    if (!f) continue;
    len += distance(x, y, f.x, f.y);
    x = f.x;
    y = f.y;
  }
  return len;
}

/** A SID published for this runway (null if the airport has none): exit gates equally likely, then the variants through each. */
function pickSid(rng: RngState, airport: Airport, runwayId: string): AirportProcedure | null {
  const sids = (airport.procedures ?? []).filter((p) => p.kind === 'SID' && p.runways.includes(runwayId));
  if (sids.length === 0) return null;
  const groups = new Map<string, AirportProcedure[]>();
  for (const p of sids) {
    const key = p.exitGate ?? '';
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  }
  return pick(rng, pick(rng, [...groups.values()]));
}

function baseAircraft(
  id: number,
  callsign: string,
  type: string,
  category: Aircraft['category'],
  tick: number,
): Aircraft {
  return {
    id,
    callsign,
    type,
    category,
    isArrival: true,
    status: 'airborne',
    x: 0,
    y: 0,
    altitude: 0,
    heading: 360,
    speed: 0,
    targetHeading: 360,
    turnDirection: null,
    targetAltitude: 0,
    targetSpeed: 0,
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
    spawnTick: tick,
  };
}

/**
 * Pick an aircraft type by the airport's fleet weights (every type equally if it
 * has none), scaled by the scenario's turboprop and heavy shares.
 */
export function pickType(rng: RngState, airport: Airport, mix?: FleetMix): TypeData {
  const weights = TYPE_DATA.map((d) => {
    let w = airport.fleet ? (airport.fleet[d.type] ?? 0) : 1;
    if (d.engines === 'turboprop') w *= mix?.turboprop ?? 1;
    if (d.category === 'heavy') w *= mix?.heavy ?? 1;
    return Math.max(0, w);
  });
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return pick(rng, TYPE_DATA);
  let r = nextFloat(rng) * total;
  for (let i = 0; i < TYPE_DATA.length; i++) {
    r -= weights[i];
    if (r < 0) return TYPE_DATA[i];
  }
  return TYPE_DATA[TYPE_DATA.length - 1];
}

/**
 * Arrival and exit altitudes are set for a field near sea level; a high field
 * (Bengaluru, 3,000 ft) shifts them up by its elevation in whole thousands.
 * 0 for Mumbai (39 ft) and the practice field, so their traffic is unchanged.
 */
export function altitudeBase(airport: Airport): number {
  return Math.round(airport.elevation / 1000) * 1000;
}

function roundUp(alt: number): number {
  return Math.ceil(alt / 1000) * 1000;
}

function isClear(x: number, y: number, altitude: number, traffic: readonly Aircraft[]): boolean {
  for (const ac of traffic) {
    if (ac.status !== 'airborne') continue;
    if (distance(x, y, ac.x, ac.y) < SPAWN_CLEARANCE_NM && Math.abs(ac.altitude - altitude) < 1000) return false;
  }
  return true;
}

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

function compassName(x: number, y: number): string {
  const b = bearing(0, 0, x, y);
  return COMPASS[Math.round(b / 45) % 8];
}

function newCallsign(rng: RngState, airport: Airport, used: string[]): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    const cs = pick(rng, airport.airlines) + String(nextInt(rng, 10, 999));
    if (!used.includes(cs)) {
      used.push(cs);
      return cs;
    }
  }
  const cs = 'XXX' + String(used.length + 1000);
  used.push(cs);
  return cs;
}
