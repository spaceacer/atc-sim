// Core data contracts for the simulation engine.
//
// Everything here is plain, JSON-serialisable data. The engine never stores
// class instances, functions or DOM objects in state, so state can be hashed,
// snapshotted, replayed or sent to another process (e.g. Python) as-is.
//
import type { Tuning } from './tuning.js';

// Units and conventions (used everywhere in the engine):
//   position  x, y   nautical miles on a flat local plane, airport reference point at (0, 0)
//                    +x = east, +y = north
//   heading          degrees true, 0 = north, clockwise, range (0, 360]
//   altitude         feet MSL
//   speed            knots (ground speed; wind does not push aircraft yet)
//   wind direction   degrees true the wind blows FROM
//   time             one tick = DT seconds of simulated time

export type WeightCategory = 'light' | 'medium' | 'heavy';

/** Lateral guidance mode: what the aircraft is steering toward. */
export type LateralMode =
  | 'heading' // fly targetHeading
  | 'direct' // fly direct to route[0], then the next fix; heading mode after the last
  | 'hold' // racetrack hold at a fix or a point (see HoldState)
  | 'approach' // cleared to land: hold heading until the extended centreline is reached
  | 'localizer'; // established on the extended centreline, tracking it to the runway

/**
 * Where the aircraft is in its life cycle.
 *  waiting   departure holding short of its runway (not on the scope, no separation)
 *  lineup    departure lined up on the runway, waiting for takeoff clearance
 *  rolling   takeoff roll
 *  airborne  flying
 *  landed / exited   finished; removed at the end of the tick
 */
export type HoldPhase = 'entry' | 'turnOut' | 'outbound' | 'turnIn' | 'inbound';

/** Racetrack hold: inbound leg ends at (x, y); turns in `turn` direction; 1-minute legs. */
export interface HoldState {
  fix: string | null; // null = holding over a point (where the hold was given)
  x: number;
  y: number;
  inbound: number; // inbound course, degrees
  turn: 'L' | 'R';
  phase: HoldPhase;
  timer: number; // ticks left on the outbound leg
  /** Published outbound leg time, seconds (default 60). */
  legSec?: number;
}

/** rollout = landed and decelerating on the runway (still occupying it); landed = stopped, removed. */
export type FlightStatus = 'waiting' | 'lineup' | 'rolling' | 'airborne' | 'rollout' | 'landed' | 'exited';

export interface Aircraft {
  id: number;
  callsign: string;
  type: string; // ICAO aircraft type, display only
  category: WeightCategory;
  isArrival: boolean;
  status: FlightStatus;

  // Kinematic state
  x: number;
  y: number;
  altitude: number;
  heading: number;
  speed: number;

  // Targets set by ATC commands
  targetHeading: number;
  turnDirection: 'L' | 'R' | null; // forced turn direction, null = shortest
  targetAltitude: number;
  targetSpeed: number;
  expedite: boolean;
  /** Current vertical speed, ft/min (negative descending). Eases toward the target rate. */
  verticalSpeed: number;

  // Guidance
  lateralMode: LateralMode;
  route: string[]; // remaining fixes in 'direct' mode
  hold: HoldState | null; // set in 'hold' mode
  runway: string | null; // runway end cleared for the approach / to land on, or departure runway
  /** Cleared to land (L). False with an approach clearance only (I): it must be cleared by LANDING_CLEARANCE_NM. */
  landingCleared: boolean;
  lastCrossTrack: number | null; // nm, used to detect centreline crossing
  /** Lateral guidance is held (runway heading) until this altitude. 0 = no restriction. */
  turnAltitude: number;
  /**
   * Departure holding short at, lined up at or rolling from a mid-runway intersection (null = full length).
   * Set while waiting with H N4, or with W/T ... N4.
   */
  fromIntersection: string | null;
  /** Seconds left in a timed runway phase: lining up, or vacating after a cancelled line-up or rejected takeoff. */
  groundSec: number;
  /** Cleared for takeoff: starts rolling as soon as it is lined up. */
  takeoffCleared: boolean;
  /** Rejecting the takeoff (braking) or vacating the runway; back to holding short when done. */
  aborting: boolean;
  /** Vacating the runway by taxiing to this exit (a cancelled line-up or a stopped rejected takeoff). */
  vacate?: { name: string; alongNm: number };

  /** Published procedure being flown (AirportProcedure.id): STAR, SID or approach transition. */
  procedure?: string | null;
  /** Airports with published procedures: the STAR or SID (by name) it expects, flown only once cleared for it. */
  expectedProcedure?: string;
  /** Following the procedure's published altitude ("descend/climb via") and speed restrictions. */
  via?: { altitude: boolean; speed: boolean } | null;
  /** Heading to fly after the last fix of the route (a published heading leg), degrees true. */
  routeEndHeading?: number | null;

  // Departures
  exitFix: string | null;
  exitAltitude: number; // ft, minimum altitude when leaving through exitFix

  // Flags refreshed by the rules, for display, rules and observations
  inConflict: boolean; // separation lost now
  conflictWarning: boolean; // predicted to lose separation within the look-ahead

  /** Landing rollout: the exit it will turn off at, chosen at touchdown (absent before 0.20.0 and on airports without exits). */
  exit?: { name: string; alongNm: number; speedKt: number; rapid: boolean } | null;

  spawnTick: number;
}

export interface RunwayEnd {
  id: string; // e.g. "27"
  heading: number; // landing / takeoff direction, degrees true
  thresholdX: number;
  thresholdY: number;
  oppositeId: string; // the other end of the same strip of concrete
  /** Has an ILS (default true). Without one, landings are visual approaches and no centreline is drawn. */
  ils?: boolean;
  /** Mid-runway departure points, with the runway length left ahead from each. */
  intersections?: RunwayIntersection[];
  /** Taxiways a landing aircraft can turn off at, by distance from this threshold. None: it stops on the runway and disappears. */
  exits?: RunwayExit[];
  /**
   * Landing threshold displaced this far from the runway end (thresholdX/Y), m: the glidepath
   * and touchdown are measured from it, takeoffs still start at the runway end. Default 0.
   */
  displacedM?: number;
  /** Name of the straight-in instrument approach for messages, e.g. "ILS", "RNAV (GPS)" (default "ILS"). */
  approachLabel?: string;
}

export interface RunwayExit {
  name: string; // the exit taxiway, e.g. "N8"
  distM: number; // from the threshold, along the landing direction, m
  /** Rapid exit taxiway (high-speed turn-off, leaves at about 30 degrees): taken much faster than a right-angle exit. */
  rapid?: boolean;
}

export interface RunwayIntersection {
  name: string; // the entry taxiway, e.g. "N4"
  remainingM: number; // take-off run available from here, m
  /** Name and length not confirmed from official data yet. */
  placeholder?: boolean;
}

/** 'fix' a waypoint, 'vor' a VOR or DVOR (usually with DME), 'ndb' an NDB, 'exit' a departure gate on the boundary. */
export type FixKind = 'fix' | 'vor' | 'ndb' | 'exit';

export interface Fix {
  name: string;
  x: number;
  y: number;
  kind: FixKind;
  /**
   * Where the point comes from: 'real' is published navigation data (the
   * airport's navigation database names the source and its currency);
   * 'generated' was made up for the game (a visual reference point, or an
   * exit gate placed on the boundary). Absent means generated (data before 0.21.0).
   */
  source?: 'real' | 'generated';
  /** Exit gate: the real fix outside the airspace it leads toward; the gate sits where the track to it crosses the boundary. */
  toward?: { name: string; distNm: number; bearing: number };
  /** A real point at the same place as another fix (e.g. a waypoint on a VOR): accepted in commands, not drawn twice. */
  sameAs?: string;
}

/** A published altitude restriction at a fix (ft MSL). 'between': at or below ft, at or above ft2. */
export interface AltitudeRestriction {
  kind: 'at' | 'atOrAbove' | 'atOrBelow' | 'between';
  ft: number;
  ft2?: number;
}

/** A published speed restriction at a fix, kt. */
export interface SpeedRestriction {
  kind: 'at' | 'atOrBelow' | 'atOrAbove';
  kt: number;
}

/** One fix of a procedure as the simulator flies it. */
export interface ProcedureLeg {
  /** A fix in Airport.fixes (a real fix inside the airspace, or a SID's exit gate as the last leg). */
  fix: string;
  alt?: AltitudeRestriction;
  speed?: SpeedRestriction;
  /** Role of the fix in an approach (initial, intermediate, final approach fix, ...). */
  role?: 'IAF' | 'IF' | 'FAF' | 'FACF' | 'MAP' | 'HOLD';
}

/**
 * A published procedure as the simulator uses it: one full path (en-route
 * transition + common route + runway transition), cut to the airspace.
 * Built from the published data by src/data/procedures/build.ts.
 */
export interface AirportProcedure {
  /** Unique within the airport, e.g. "SERFR4.RW28B" or "TRUKN2.RW28B.ORRCA". */
  id: string;
  kind: 'SID' | 'STAR' | 'APPROACH';
  /** Published identifier, e.g. "SERFR4", "TRUKN2", "I28L". */
  name: string;
  /** Long name, e.g. "ILS RWY 28L". */
  label?: string;
  /** En-route transition (SID, STAR) or approach transition (IAF), if any. */
  transition?: string;
  /** Runway ends it serves. */
  runways: string[];
  /** The fixes flown inside the airspace, in published order, with their restrictions. */
  legs: ProcedureLeg[];
  /** STAR: where the published path enters the airspace, and the published fix before it (outside). */
  entry?: { x: number; y: number; heading: number; from?: string };
  /** SID: the exit gate (a fix of kind 'exit') the path leaves through, when it leaves the airspace. */
  exitGate?: string;
  /** Heading flown after the last fix (a published heading leg, e.g. "expect radar vectors"), degrees true. */
  endHeading?: number;
  /** The whole published path, fix by fix (including points outside the airspace), for reference. */
  path: string[];
  /** The path in the flat plane for drawing (nm; may extend beyond the airspace). */
  track: { x: number; y: number }[];
}

/** A published holding pattern. */
export interface PublishedHold {
  fix: string;
  /** Inbound course, degrees true. */
  inbound: number;
  turn: 'L' | 'R';
  /** Leg length: minutes (as seconds) or nm, as published. */
  legSec?: number;
  legNm?: number;
  alt?: AltitudeRestriction;
  /** The procedure it is published on, e.g. "I28L missed approach". */
  procedure: string;
}

/** Where arrivals come from: a point on the boundary on the track from a real fix outside the airspace. */
export interface EntryGate {
  name: string; // the real fix it comes from
  x: number;
  y: number;
}

/** Rectangular airspace centred on the airport reference point. */
export interface Boundary {
  halfWidth: number; // nm east/west of the airport
  halfHeight: number; // nm north/south of the airport
}

export interface Airport {
  icao: string;
  name: string;
  city: string;
  elevation: number; // feet MSL
  boundary: Boundary;
  runways: RunwayEnd[];
  fixes: Fix[]; // includes exit fixes (kind 'exit') on the boundary
  displayRunwayWidth: number; // nm, drawn enlarged like ATC-SIM
  /** Airline ICAO codes the spawner draws callsigns from. */
  airlines: string[];
  /** Departure runway preference; the first one in use is assigned. */
  preferredRunways: string[];
  /** Relative weights of aircraft types (ICAO designators) in traffic; every type equally if absent. */
  fleet?: Record<string, number>;
  /** Land polygons (flat x, y in nm), drawn on the scope; everything else is water. */
  land?: number[][];
  /**
   * Arrival entry gates. Arrivals appear on the boundary near one of these
   * (picked at random), pointed at the airport. Absent or empty: anywhere on the boundary.
   */
  entryGates?: EntryGate[];
  /** Where the real navigation data comes from, for display (e.g. "AIP India, AIRAC AMDT 11-26, effective 26 Nov 2026"). */
  navDataSources?: string[];
  /**
   * Published SIDs, STARs and approaches (from 0.27.0). With STARs, arrivals enter
   * on a STAR and fly it; with SIDs, departures are given one for their runway.
   */
  procedures?: AirportProcedure[];
  /** Published holding patterns: "H FIX" without a turn direction flies the published hold. */
  holds?: PublishedHold[];
}

export interface Wind {
  direction: number; // degrees true the wind blows from
  speed: number; // kt
}

export interface WeatherProfile {
  /** Starting wind; random if omitted. */
  initialWind?: Wind;
  /** Starting wind direction or speed alone (the other stays random). `initialWind` wins if set. */
  initialDirection?: number;
  initialSpeed?: number;
  /** If false the wind never changes (tests, set pieces). */
  variable: boolean;
  /** Typical strength of a random wind; 'moderate' if absent. */
  strength?: WindStrength;
}

export type WindStrength = 'calm' | 'light' | 'moderate' | 'strong';

export interface SpawnProfile {
  /** Seconds between spawns, chosen uniformly in [min, max]. */
  minIntervalSec: number;
  maxIntervalSec: number;
  /** Delay before the first spawn, seconds. */
  firstSec: number;
  /** Stop after this many (undefined = unlimited). */
  max?: number;
}

/** Multipliers on the airport's fleet weights (1 = as published). */
export interface FleetMix {
  turboprop?: number;
  heavy?: number;
}

export interface TrafficProfile {
  arrivals: SpawnProfile;
  departures: SpawnProfile;
  mix?: FleetMix;
}

/** Per-scenario rule switches (Settings > Rules). Nothing here acts on behalf of the controller. */
export interface ScenarioOptions {
  /** Separation minima: lateral nm (default 3) and vertical ft (default 1,000). */
  separation?: { lateralNm: number; verticalFt: number };
  /**
   * Require a separate landing clearance: I (intercept) no longer lands by itself;
   * L must follow by `landingClearanceNm` from the threshold or the aircraft goes around.
   */
  requireLandingClearance?: boolean;
  landingClearanceNm?: number;
  /** Conflict prediction look-ahead, seconds (default 60; 0 turns alerts off). */
  conflictLookaheadSec?: number;
  /** Developer-mode tuning the session starts with (see tuning.ts); defaults for anything left out. */
  dev?: Partial<Tuning>;
}

export interface Scenario {
  seed: number;
  airport: Airport;
  traffic: TrafficProfile;
  weather: WeatherProfile;
  options?: ScenarioOptions;
}

// ---------------------------------------------------------------------------
// Commands: exactly what a human (or an AI agent) can issue.

export type Command =
  | { type: 'heading'; callsign: string; heading: number; turn?: 'L' | 'R' }
  | { type: 'altitude'; callsign: string; altitude: number; expedite?: boolean }
  | { type: 'speed'; callsign: string; speed: number }
  | { type: 'land'; callsign: string; runway: string }
  | { type: 'intercept'; callsign: string; runway: string }
  | { type: 'direct'; callsign: string; fixes: string[] }
  | { type: 'lineUp'; callsign: string; runway?: string; intersection?: string }
  | { type: 'takeoff'; callsign: string; runway?: string; intersection?: string; immediate?: boolean }
  /** A waiting departure: hold short of the runway at an intersection (or full length without one). */
  | { type: 'holdShort'; callsign: string; runway?: string; intersection?: string }
  | { type: 'hold'; callsign: string; fix?: string; turn?: 'L' | 'R' }
  /** Fly a published procedure (STAR, SID or approach transition) from the next of its fixes ahead. */
  | { type: 'procedure'; callsign: string; name: string; transition?: string }
  /** Descend (or climb) via: follow the published altitude and speed restrictions of the procedure being flown. */
  | { type: 'via'; callsign: string }
  | { type: 'goAround'; callsign: string }
  // Session controls, not ATC instructions: logged for replay, not counted as commands issued.
  // `callsign` is '' for the ones that act on the whole session.
  | { type: 'setWind'; callsign: string; direction: number; speed: number; hold?: boolean }
  | { type: 'devTune'; callsign: string; tuning: Partial<Tuning> }
  | { type: 'devScore'; callsign: string; score: number }
  /** Change the traffic during a session (Settings > Traffic now). `label` only names it in the reply. */
  | { type: 'setTraffic'; callsign: string; traffic: TrafficProfile; label?: string }
  | {
      type: 'devSpawn';
      callsign: string;
      aircraftType: string;
      arrival: boolean;
      /** Arrivals: position, altitude, heading, speed. Departures wait holding short of `runway`. */
      x?: number;
      y?: number;
      altitude?: number;
      heading?: number;
      speed?: number;
      runway?: string;
      exitFix?: string;
    }
  | { type: 'devRemove'; callsign: string }
  | { type: 'devEdit'; callsign: string; x?: number; y?: number; altitude?: number; heading?: number; speed?: number };

/** Command types that control the session rather than instruct an aircraft. */
export const SESSION_COMMANDS: readonly Command['type'][] = ['setWind', 'setTraffic', 'devTune', 'devScore', 'devSpawn', 'devRemove', 'devEdit'];

export interface CommandResult {
  ok: boolean;
  message: string;
}

export interface LoggedCommand {
  tick: number;
  command: Command;
}

// ---------------------------------------------------------------------------
// Events: what happened during a tick. Drained by the caller.

export type SimEvent =
  | { type: 'spawned'; tick: number; callsign: string; isArrival: boolean; where: string }
  | { type: 'tookOff'; tick: number; callsign: string; runway: string }
  | { type: 'linedUp'; tick: number; callsign: string; runway: string }
  | { type: 'takeoffAborted'; tick: number; callsign: string; runway: string; rolling: boolean }
  | { type: 'lineUpCancelled'; tick: number; callsign: string; runway: string; exit?: string }
  | { type: 'vacated'; tick: number; callsign: string; runway: string; exit?: string }
  | { type: 'runwayReassigned'; tick: number; callsign: string; from: string; to: string }
  | { type: 'touchdown'; tick: number; callsign: string; runway: string; exit?: string }
  | { type: 'landed'; tick: number; callsign: string; runway: string; exit?: string; speedKt?: number }
  /** `penalised`: it cost points (only a go-around for a separation issue: the runway still occupied). */
  | { type: 'missedApproach'; tick: number; callsign: string; runway: string; reason: string; penalised: boolean }
  | { type: 'departed'; tick: number; callsign: string; fix: string }
  | { type: 'wrongExit'; tick: number; callsign: string; reason: string }
  | { type: 'leftAirspace'; tick: number; callsign: string }
  | { type: 'separationLoss'; tick: number; a: string; b: string; distance: number; verticalFt: number }
  | { type: 'runwayConflict'; tick: number; arrival: string; blocker: string; runway: string; distanceNm: number }
  | { type: 'commandAccepted'; tick: number; callsign: string; message: string }
  | { type: 'commandRejected'; tick: number; callsign: string; message: string }
  | { type: 'localizerCaptured'; tick: number; callsign: string; runway: string }
  | { type: 'runwaysChanged'; tick: number; inUse: string[] }
  | { type: 'conflictWarning'; tick: number; a: string; b: string; inSeconds: number };

export interface Stats {
  score: number;
  arrivalsSpawned: number;
  departuresSpawned: number;
  landed: number;
  departed: number;
  wrongExits: number;
  separationLosses: number;
  conflictWarnings: number; // predicted conflicts (no score effect)
  missedApproaches: number;
  leftAirspace: number;
  commandsIssued: number;
}

export interface SimState {
  tick: number;
  time: number; // seconds of simulated time
  /** All live aircraft, ground and airborne, in stable spawn order. */
  aircraft: Aircraft[];
  wind: Wind;
  /** Runway ends usable with the current wind (tailwind within limits). */
  runwaysInUse: string[];
  /** Unused since 0.6.0 (landing rollouts occupy runways as aircraft); kept empty for file and API compatibility. */
  runwayBusyUntil: Record<string, number>;
  stats: Stats;
}
