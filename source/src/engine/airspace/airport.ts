// Airport geometry helpers: runway lookup, strips, intersections, wind limits.

import type { Airport, Boundary, Fix, RunwayEnd, Wind } from '../types.js';
import { headingDiff } from '../geometry.js';

const DEG = Math.PI / 180;

/** A runway in use closes when its tailwind exceeds this, kt. */
export const MAX_TAILWIND_KT = 5;
/** A closed runway reopens only when its tailwind is at most this (hysteresis, so gusts do not flip runways), kt. */
export const REOPEN_TAILWIND_KT = 3;
/** A runway in use keeps its direction until its tailwind exceeds this, then turns round to the other end, kt. */
export const SWITCH_TAILWIND_KT = 2;

export function findRunway(airport: Airport, id: string): RunwayEnd | undefined {
  const want = id.toUpperCase();
  return airport.runways.find((r) => r.id === want);
}

export function findFix(airport: Airport, name: string): Fix | undefined {
  const want = name.toUpperCase();
  return airport.fixes.find((f) => f.name === want);
}

/** Id of the physical strip a runway end belongs to, e.g. "09/27". */
export function stripId(end: RunwayEnd): string {
  return end.id < end.oppositeId ? `${end.id}/${end.oppositeId}` : `${end.oppositeId}/${end.id}`;
}

/** Strip ids of every strip that shares concrete with this one (itself, and any it crosses). */
export function blockingStrips(airport: Airport, end: RunwayEnd): string[] {
  const out = [stripId(end)];
  const a = segment(airport, end);
  for (const other of airport.runways) {
    const id = stripId(other);
    if (out.includes(id)) continue;
    if (segmentsIntersect(a, segment(airport, other))) out.push(id);
  }
  return out;
}

/** Tailwind component on a runway end, kt (negative = headwind). */
export function tailwind(end: RunwayEnd, wind: Wind): number {
  return -wind.speed * Math.cos(headingDiff(end.heading, wind.direction) * DEG);
}

export interface RunwayLimits {
  maxTailwindKt: number;
  reopenTailwindKt: number;
  /** Keep a runway's direction until its tailwind exceeds this, kt. */
  runwaySwitchTailwindKt?: number;
  /** Both ends of one strip in use at once (the old rule); normally only one direction. */
  bothDirections?: boolean;
}

/**
 * Runway ends in use with this wind, in airport order.
 *
 * Each strip is used in one direction only: the end with more headwind, or in
 * calm or a pure crosswind the one listed first in `preferredRunways`. With
 * `previous` (the runways in use until now) the direction in use is kept until
 * its tailwind exceeds runwaySwitchTailwindKt, so a light wind shift does not
 * turn the runway round. A runway stays open up to maxTailwindKt, and a closed
 * one reopens only at reopenTailwindKt or less (hysteresis, so gusts do not
 * flip runways).
 */
export function runwaysInUse(
  airport: Airport,
  wind: Wind,
  previous?: readonly string[],
  limits: RunwayLimits = { maxTailwindKt: MAX_TAILWIND_KT, reopenTailwindKt: REOPEN_TAILWIND_KT },
): string[] {
  const usable = airport.runways.filter((r) => {
    const tw = tailwind(r, wind);
    const wasOpen = previous === undefined || previous.includes(r.id);
    return tw <= (wasOpen ? limits.maxTailwindKt : limits.reopenTailwindKt);
  });
  if (limits.bothDirections) return usable.map((r) => r.id);
  const switchKt = limits.runwaySwitchTailwindKt ?? SWITCH_TAILWIND_KT;
  const rank = (r: RunwayEnd): number => {
    const i = airport.preferredRunways.indexOf(r.id);
    return i < 0 ? airport.preferredRunways.length : i;
  };
  return usable
    .filter((r) => {
      const opp = usable.find((o) => o.id === r.oppositeId);
      if (!opp) return true;
      const was = previous?.includes(r.id) ?? false;
      const oppWas = previous?.includes(opp.id) ?? false;
      if (was && !oppWas) return tailwind(r, wind) <= switchKt;
      if (oppWas && !was) return tailwind(opp, wind) > switchKt;
      // A fresh choice: more headwind wins; near enough equal, the preferred end.
      const d = tailwind(r, wind) - tailwind(opp, wind);
      if (Math.abs(d) > 0.5) return d < 0;
      return rank(r) < rank(opp);
    })
    .map((r) => r.id);
}

/**
 * Where the strip of `other` crosses runway end `end`: distance from `end`'s
 * threshold along its landing direction, nm. Null if the strips do not cross
 * (parallel runways, or the same strip).
 */
export function crossingAlongNm(airport: Airport, end: RunwayEnd, other: RunwayEnd): number | null {
  if (stripId(end) === stripId(other)) return null;
  const a = segment(airport, end);
  const b = segment(airport, other);
  if (!segmentsIntersect(a, b)) return null;
  const d = (a.x2 - a.x1) * (b.y2 - b.y1) - (a.y2 - a.y1) * (b.x2 - b.x1);
  const t = ((b.x1 - a.x1) * (b.y2 - b.y1) - (b.y1 - a.y1) * (b.x2 - b.x1)) / d;
  return t * Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
}

/** Distance along a runway end's landing direction from its threshold to (x, y), nm (negative = before the threshold). */
export function alongRunwayNm(end: RunwayEnd, x: number, y: number): number {
  const h = end.heading * DEG;
  return (x - end.thresholdX) * Math.sin(h) + (y - end.thresholdY) * Math.cos(h);
}

/**
 * Pairs of runway ends ("27L|27R", sorted) on parallel strips at least `minM`
 * apart: established approaches to them are independent (ICAO Doc 4444 6.7.3.2,
 * mode 1, needs 1,035 m between centrelines), so they need no separation from
 * each other while both are on their localizers.
 */
export function independentParallelPairs(airport: Airport, minM: number): Set<string> {
  const out = new Set<string>();
  if (!(minM > 0)) return out;
  for (const a of airport.runways) {
    for (const b of airport.runways) {
      if (a.id >= b.id || stripId(a) === stripId(b)) continue;
      if (Math.abs(headingDiff(a.heading, b.heading)) > 5) continue; // same landing direction only
      const h = a.heading * DEG;
      const offsetNm = Math.abs((b.thresholdX - a.thresholdX) * Math.cos(h) - (b.thresholdY - a.thresholdY) * Math.sin(h));
      if (offsetNm * 1852 >= minM) out.add(`${a.id}|${b.id}`);
    }
  }
  return out;
}

export function insideBoundary(b: Boundary, x: number, y: number, margin = 0): boolean {
  return Math.abs(x) <= b.halfWidth + margin && Math.abs(y) <= b.halfHeight + margin;
}

type Seg = { x1: number; y1: number; x2: number; y2: number };

function segment(airport: Airport, end: RunwayEnd): Seg {
  const opp = findRunway(airport, end.oppositeId) ?? end;
  return { x1: end.thresholdX, y1: end.thresholdY, x2: opp.thresholdX, y2: opp.thresholdY };
}

function segmentsIntersect(a: Seg, b: Seg): boolean {
  const d = (a.x2 - a.x1) * (b.y2 - b.y1) - (a.y2 - a.y1) * (b.x2 - b.x1);
  if (d === 0) return false;
  const t = ((b.x1 - a.x1) * (b.y2 - b.y1) - (b.y1 - a.y1) * (b.x2 - b.x1)) / d;
  const u = ((b.x1 - a.x1) * (a.y2 - a.y1) - (b.y1 - a.y1) * (a.x2 - a.x1)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}
