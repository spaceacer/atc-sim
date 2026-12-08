// Engine tuning: every number and switch developer mode can change.
//
// Defaults are the engine's normal values, so a scenario without `options.dev`
// behaves exactly as before. A scenario can start with a partial tuning
// (`options.dev`), and developer-mode commands change it during a session;
// those commands are logged like any other, so replays stay exact.

import { WAKE_DEPARTURE_SEC, WAKE_INTERSECTION_EXTRA_SEC } from './rules/wake.js';
import { MAX_TAILWIND_KT, REOPEN_TAILWIND_KT, SWITCH_TAILWIND_KT } from './airspace/airport.js';
import { SCORE } from './rules/scoring.js';
import { DEFAULT_MINIMA } from './rules/separation.js';
import { LOOKAHEAD_SEC } from './rules/prediction.js';
import { LANDING_CLEARANCE_NM } from './airspace/approach.js';
import type { ScenarioOptions } from './types.js';

export interface Tuning {
  // Separation and alerts
  separationNm: number;
  separationFt: number;
  conflictLookaheadSec: number;
  /** Independent parallel approaches: established aircraft on parallel finals this far apart (m) or more are not judged against each other. 0 turns it off. */
  parallelApproachMinM: number;

  // Runway
  requireLandingClearance: boolean;
  landingClearanceNm: number;
  lineUpSec: number;
  rollingStartSavingSec: number;
  immediateLineUpSec: number;
  touchdownZoneM: number;
  vacateTaxiKt: number;
  vacateSec: number;
  v1MarginKt: number;
  lineUpBehindM: number;
  /** A crossing runway is clear once traffic on it is this far past the intersection (m), or holds this far short. */
  crossingClearM: number;
  runwayAlertNm: number;
  runwayConflictNm: number;
  /** Landing aircraft turn off a rapid exit at this speed, kt... */
  rapidExitKt: number;
  /** ...and a right-angle exit at this one. */
  exitKt: number;
  /** Clearances mention arrivals within this distance of the threshold, nm. */
  trafficInfoNm: number;
  maxTailwindKt: number;
  reopenTailwindKt: number;
  /** A runway in use turns round to its other end once its tailwind exceeds this, kt. */
  runwaySwitchTailwindKt: number;
  /** Use both ends of a runway at once (the rule before 0.22.1). */
  bothDirections: boolean;
  /** Runway ends forced in use (ignores the wind), or null for the normal wind rule. */
  runwaysOverride: string[] | null;

  // Wake turbulence
  wakeDepartureSec: number;
  wakeIntersectionExtraSec: number;

  // Departures
  exitFixToleranceNm: number;

  // Scoring
  scoreLanded: number;
  scoreDeparted: number;
  scoreWrongExit: number;
  scoreSeparationLoss: number;
  scoreMissedApproach: number;
  scoreLeftAirspace: number;

  // Aircraft performance multipliers (1 = the type's own figures)
  turnRateScale: number;
  climbScale: number;
  descentScale: number;
  airSpeedChangeScale: number;
  takeoffAccelScale: number;
  brakingScale: number;

  // Traffic and weather
  arrivalsPaused: boolean;
  departuresPaused: boolean;
  /**
   * Flow control: no new arrival appears while this many are already airborne in the
   * airspace (0 = no limit). The next one appears as soon as there is room, as if it
   * had been held back outside. The autonomous controller sets it.
   */
  arrivalCap: number;
  /** Multiplies the time between new aircraft (0.5 = twice the traffic). */
  trafficIntervalScale: number;
  windFrozen: boolean;
}

export const DEFAULT_TUNING: Readonly<Tuning> = Object.freeze({
  separationNm: DEFAULT_MINIMA.lateralNm,
  separationFt: DEFAULT_MINIMA.verticalFt,
  conflictLookaheadSec: LOOKAHEAD_SEC,
  parallelApproachMinM: 1035,
  requireLandingClearance: false,
  landingClearanceNm: LANDING_CLEARANCE_NM,
  lineUpSec: 10,
  rollingStartSavingSec: 4,
  immediateLineUpSec: 3,
  touchdownZoneM: 300,
  vacateTaxiKt: 15,
  vacateSec: 40,
  v1MarginKt: 10,
  lineUpBehindM: 600,
  crossingClearM: 100,
  runwayAlertNm: 2.5,
  runwayConflictNm: 1,
  trafficInfoNm: 6,
  rapidExitKt: 40,
  exitKt: 15,
  maxTailwindKt: MAX_TAILWIND_KT,
  reopenTailwindKt: REOPEN_TAILWIND_KT,
  runwaySwitchTailwindKt: SWITCH_TAILWIND_KT,
  bothDirections: false,
  runwaysOverride: null,
  wakeDepartureSec: WAKE_DEPARTURE_SEC,
  wakeIntersectionExtraSec: WAKE_INTERSECTION_EXTRA_SEC,
  exitFixToleranceNm: 5,
  scoreLanded: SCORE.landed,
  scoreDeparted: SCORE.departed,
  scoreWrongExit: SCORE.wrongExit,
  scoreSeparationLoss: SCORE.separationLoss,
  scoreMissedApproach: SCORE.missedApproach,
  scoreLeftAirspace: SCORE.leftAirspace,
  turnRateScale: 1,
  climbScale: 1,
  descentScale: 1,
  airSpeedChangeScale: 1,
  takeoffAccelScale: 1,
  brakingScale: 1,
  arrivalsPaused: false,
  departuresPaused: false,
  arrivalCap: 0,
  trafficIntervalScale: 1,
  windFrozen: false,
});

export type TuningKey = keyof Tuning;
export type NumberKey = { [K in TuningKey]: Tuning[K] extends number ? K : never }[TuningKey];
export type BoolKey = { [K in TuningKey]: Tuning[K] extends boolean ? K : never }[TuningKey];

export interface TuningField {
  key: NumberKey | BoolKey;
  group: string;
  label: string;
  /** Number fields only. */
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

/** Every tunable shown in developer mode, in display order. */
export const TUNING_FIELDS: readonly TuningField[] = [
  { group: 'Separation', key: 'separationNm', label: 'Lateral minimum', min: 0, max: 20, step: 0.5, unit: 'nm' },
  { group: 'Separation', key: 'separationFt', label: 'Vertical minimum', min: 0, max: 5000, step: 100, unit: 'ft' },
  { group: 'Separation', key: 'conflictLookaheadSec', label: 'Conflict alert look-ahead (0 = off)', min: 0, max: 600, step: 10, unit: 's' },
  { group: 'Separation', key: 'parallelApproachMinM', label: 'Independent parallel approaches from (0 = off)', min: 0, max: 5000, step: 5, unit: 'm' },

  { group: 'Runways', key: 'requireLandingClearance', label: 'Separate landing clearance' },
  { group: 'Runways', key: 'landingClearanceNm', label: 'Landing clearance needed by', min: 0.5, max: 15, step: 0.5, unit: 'nm' },
  { group: 'Runways', key: 'lineUpSec', label: 'Time to line up', min: 0, max: 120, step: 1, unit: 's' },
  { group: 'Runways', key: 'rollingStartSavingSec', label: 'Rolling start saves', min: 0, max: 60, step: 1, unit: 's' },
  { group: 'Runways', key: 'touchdownZoneM', label: 'Touchdown point past the threshold', min: 0, max: 900, step: 50, unit: 'm' },
  { group: 'Runways', key: 'immediateLineUpSec', label: 'Line-up time, immediate takeoff', min: 0, max: 60, step: 1, unit: 's' },
  { group: 'Runways', key: 'vacateSec', label: 'Time to vacate with no exit ahead', min: 0, max: 300, step: 5, unit: 's' },
  { group: 'Runways', key: 'vacateTaxiKt', label: 'Taxi speed to the exit when vacating', min: 2, max: 40, step: 1, unit: 'kt' },
  { group: 'Runways', key: 'v1MarginKt', label: 'V1 below lift-off speed', min: 0, max: 60, step: 1, unit: 'kt' },
  { group: 'Runways', key: 'lineUpBehindM', label: 'Line up behind traffic once it is', min: 0, max: 4000, step: 50, unit: 'm' },
  { group: 'Runways', key: 'crossingClearM', label: 'Crossing runway clear at', min: 0, max: 1000, step: 10, unit: 'm' },
  { group: 'Runways', key: 'runwayAlertNm', label: 'Runway alert from', min: 0, max: 10, step: 0.5, unit: 'nm' },
  { group: 'Runways', key: 'runwayConflictNm', label: 'Runway conflict from', min: 0, max: 10, step: 0.25, unit: 'nm' },
  { group: 'Runways', key: 'rapidExitKt', label: 'Rapid exit turn-off speed', min: 5, max: 80, step: 1, unit: 'kt' },
  { group: 'Runways', key: 'exitKt', label: 'Right-angle exit turn-off speed', min: 1, max: 40, step: 1, unit: 'kt' },
  { group: 'Runways', key: 'trafficInfoNm', label: 'Traffic information within', min: 0, max: 20, step: 0.5, unit: 'nm' },
  { group: 'Runways', key: 'maxTailwindKt', label: 'Runway closes above tailwind', min: 0, max: 50, step: 1, unit: 'kt' },
  { group: 'Runways', key: 'reopenTailwindKt', label: 'Runway reopens at tailwind', min: 0, max: 50, step: 1, unit: 'kt' },
  { group: 'Runways', key: 'runwaySwitchTailwindKt', label: 'Runway turns round above tailwind', min: 0, max: 50, step: 1, unit: 'kt' },
  { group: 'Runways', key: 'bothDirections', label: 'Use both ends of a runway' },

  { group: 'Wake turbulence', key: 'wakeDepartureSec', label: 'Behind a heavier departure', min: 0, max: 600, step: 10, unit: 's' },
  { group: 'Wake turbulence', key: 'wakeIntersectionExtraSec', label: 'Extra from an intersection', min: 0, max: 600, step: 10, unit: 's' },

  { group: 'Scoring', key: 'scoreLanded', label: 'Landing', min: -1000, max: 1000, step: 1 },
  { group: 'Scoring', key: 'scoreDeparted', label: 'Good departure', min: -1000, max: 1000, step: 1 },
  { group: 'Scoring', key: 'scoreWrongExit', label: 'Departure leaving wrongly', min: -1000, max: 1000, step: 1 },
  { group: 'Scoring', key: 'scoreSeparationLoss', label: 'Separation loss / runway conflict', min: -1000, max: 1000, step: 1 },
  { group: 'Scoring', key: 'scoreMissedApproach', label: 'Go-around (runway occupied)', min: -1000, max: 1000, step: 1 },
  { group: 'Scoring', key: 'scoreLeftAirspace', label: 'Arrival leaving the airspace', min: -1000, max: 1000, step: 1 },
  { group: 'Scoring', key: 'exitFixToleranceNm', label: 'Exit fix tolerance', min: 0, max: 50, step: 1, unit: 'nm' },

  { group: 'Aircraft', key: 'turnRateScale', label: 'Turn rate ×', min: 0.1, max: 10, step: 0.1 },
  { group: 'Aircraft', key: 'climbScale', label: 'Climb rate ×', min: 0.1, max: 10, step: 0.1 },
  { group: 'Aircraft', key: 'descentScale', label: 'Descent rate ×', min: 0.1, max: 10, step: 0.1 },
  { group: 'Aircraft', key: 'airSpeedChangeScale', label: 'Airborne acceleration ×', min: 0.1, max: 10, step: 0.1 },
  { group: 'Aircraft', key: 'takeoffAccelScale', label: 'Takeoff acceleration ×', min: 0.1, max: 10, step: 0.1 },
  { group: 'Aircraft', key: 'brakingScale', label: 'Landing braking ×', min: 0.1, max: 10, step: 0.1 },

  { group: 'Traffic and weather', key: 'arrivalsPaused', label: 'Pause new arrivals' },
  { group: 'Traffic and weather', key: 'departuresPaused', label: 'Pause new departures' },
  { group: 'Traffic and weather', key: 'arrivalCap', label: 'Most arrivals in the airspace at once (0 = no limit)', min: 0, max: 60, step: 1 },
  { group: 'Traffic and weather', key: 'trafficIntervalScale', label: 'Time between new aircraft ×', min: 0.05, max: 20, step: 0.05 },
  { group: 'Traffic and weather', key: 'windFrozen', label: 'Freeze the wind' },
];

/** The tuning a scenario starts with: defaults, then the rule options, then `options.dev`. */
export function resolveTuning(options: ScenarioOptions | undefined): Tuning {
  const t: Tuning = { ...DEFAULT_TUNING, runwaysOverride: null };
  if (options?.separation) {
    t.separationNm = options.separation.lateralNm;
    t.separationFt = options.separation.verticalFt;
  }
  if (options?.requireLandingClearance !== undefined) t.requireLandingClearance = options.requireLandingClearance;
  if (options?.landingClearanceNm !== undefined) t.landingClearanceNm = options.landingClearanceNm;
  if (options?.conflictLookaheadSec !== undefined) t.conflictLookaheadSec = options.conflictLookaheadSec;
  if (options?.dev) applyTuning(t, options.dev);
  return t;
}

/**
 * Apply a partial tuning in place. Unknown keys and values of the wrong kind
 * are ignored; numbers are clamped to the field's range. Returns the keys changed.
 */
export function applyTuning(t: Tuning, patch: Partial<Tuning>): TuningKey[] {
  const changed: TuningKey[] = [];
  for (const [k, v] of Object.entries(patch) as [TuningKey, unknown][]) {
    if (!(k in DEFAULT_TUNING)) continue;
    if (k === 'runwaysOverride') {
      if (v === null || (Array.isArray(v) && v.every((x) => typeof x === 'string'))) {
        t.runwaysOverride = v === null ? null : [...(v as string[])];
        changed.push(k);
      }
      continue;
    }
    const def = DEFAULT_TUNING[k];
    if (typeof def === 'boolean' && typeof v === 'boolean') {
      (t as unknown as Record<string, boolean>)[k] = v;
      changed.push(k);
    } else if (typeof def === 'number' && typeof v === 'number' && Number.isFinite(v)) {
      const field = TUNING_FIELDS.find((f) => f.key === k);
      const lo = field?.min ?? -Infinity;
      const hi = field?.max ?? Infinity;
      (t as unknown as Record<string, number>)[k] = Math.min(hi, Math.max(lo, v));
      changed.push(k);
    }
  }
  return changed;
}
