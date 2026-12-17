// Published procedures (SIDs, STARs, approach transitions) as flown in the
// simulator: lookups, joining a procedure from where the aircraft is, and
// "descend via" / "climb via" (following the published altitude and speed
// restrictions of the fixes still ahead).
//
// Lateral guidance is the ordinary route ('direct' mode, fix to fix). These
// functions only choose the route and, with via, the target altitude and speed.

import type { Aircraft, Airport, AirportProcedure, ProcedureLeg, PublishedHold } from '../types.js';
import { bearing, distance, headingDiff } from '../geometry.js';
import { findFix } from './airport.js';

export function findProcedure(airport: Airport, id: string | null | undefined): AirportProcedure | undefined {
  if (!id) return undefined;
  return airport.procedures?.find((p) => p.id === id);
}

export function findPublishedHold(airport: Airport, fix: string): PublishedHold | undefined {
  const want = fix.toUpperCase();
  return airport.holds?.find((h) => h.fix === want);
}

/** Does the airport publish a procedure by this name (e.g. "SERFR4", "I28L")? */
export function hasProcedure(airport: Airport, name: string): boolean {
  const want = name.toUpperCase();
  return airport.procedures?.some((p) => p.name === want) ?? false;
}

/**
 * Join a procedure by name: the variant that serves the aircraft's runway (a
 * departure's) or a runway in use (an arrival's), joined at the nearest of its
 * fixes that is not behind the aircraft. Returns the procedure and the route
 * from that fix on, or a reason it cannot be flown.
 */
export function joinProcedure(
  ac: Aircraft,
  airport: Airport,
  name: string,
  runwaysInUse: readonly string[],
  transition?: string,
): { ok: true; procedure: AirportProcedure; route: string[] } | { ok: false; reason: string } {
  const want = name.toUpperCase();
  const all = (airport.procedures ?? []).filter((p) => p.name === want && (!transition || p.transition === transition.toUpperCase()));
  if (all.length === 0) return { ok: false, reason: `no procedure ${want} at ${airport.icao}` };
  const departing = !ac.isArrival && ac.status !== 'airborne';
  let cands = all.filter((p) => (ac.isArrival ? p.kind !== 'SID' : p.kind === 'SID'));
  if (cands.length === 0) return { ok: false, reason: `${want} is ${all[0].kind === 'SID' ? 'a departure' : 'an arrival'} procedure` };
  if (departing && ac.runway) {
    cands = cands.filter((p) => p.runways.includes(ac.runway!));
    if (cands.length === 0) return { ok: false, reason: `${want} is not published for runway ${ac.runway}` };
  } else if (ac.isArrival) {
    const inUse = cands.filter((p) => p.runways.some((r) => runwaysInUse.includes(r)));
    if (inUse.length > 0) cands = inUse;
  }
  if (departing) {
    // Before takeoff: the whole procedure, keeping the exit the departure was given when one fits.
    const same = cands.find((p) => p.exitGate && p.exitGate === ac.exitFix) ?? cands[0];
    return { ok: true, procedure: same, route: same.legs.map((l) => l.fix) };
  }
  let best: { p: AirportProcedure; i: number; d: number } | null = null;
  for (const p of cands) {
    for (let i = 0; i < p.legs.length; i++) {
      const fix = findFix(airport, p.legs[i].fix);
      if (!fix) continue;
      const d = distance(ac.x, ac.y, fix.x, fix.y);
      // A fix behind the aircraft (and the procedure going on past it) is skipped for the next one.
      const behind = Math.abs(headingDiff(ac.heading, bearing(ac.x, ac.y, fix.x, fix.y))) > 90 && i + 1 < p.legs.length;
      const score = behind ? d + 1000 : d;
      if (!best || score < best.d) best = { p, i, d: score };
    }
  }
  if (!best) return { ok: false, reason: `${want} has no fix inside the airspace` };
  const start = best.d >= 1000 ? Math.min(best.i + 1, best.p.legs.length - 1) : best.i;
  return { ok: true, procedure: best.p, route: best.p.legs.slice(start).map((l) => l.fix) };
}

/** The published leg for a fix: on the aircraft's procedure, else on an approach to its runway. */
export function legFor(airport: Airport, ac: Aircraft, fix: string): ProcedureLeg | undefined {
  const proc = findProcedure(airport, ac.procedure);
  const leg = proc?.legs.find((l) => l.fix === fix);
  if (leg) return leg;
  if (ac.isArrival && ac.runway) {
    for (const p of airport.procedures ?? []) {
      if (p.kind !== 'APPROACH' || !p.runways.includes(ac.runway)) continue;
      const l = p.legs.find((x) => x.fix === fix);
      if (l && (l.alt || l.speed)) return l;
    }
  }
  return undefined;
}

/**
 * Descend via / climb via: set the target altitude and speed from the
 * restrictions of the fixes still on the route. Arrivals only ever descend and
 * slow down (to the lower limit of the next altitude restriction, so a floor is
 * never broken before its fix); departures climb to the lowest ceiling still
 * ahead, else to their exit altitude, and keep speed limits until passed.
 */
export function updateViaGuidance(ac: Aircraft, airport: Airport, maxAltitude: number, departureSpeed: number): void {
  const via = ac.via;
  if (!via || ac.status !== 'airborne' || ac.route.length === 0) return;
  if (ac.lateralMode === 'localizer') return; // the glidepath rules
  const legs = ac.route.map((f) => legFor(airport, ac, f)).filter((l): l is ProcedureLeg => l !== undefined);
  if (via.altitude) {
    if (ac.isArrival) {
      const next = legs.find((l) => l.alt);
      if (next?.alt) {
        const a = next.alt;
        const want = a.kind === 'between' ? (a.ft2 ?? a.ft) : a.ft;
        if (want < ac.targetAltitude) ac.targetAltitude = want;
      }
    } else {
      let cap = Math.min(maxAltitude, ac.exitAltitude > 0 ? ac.exitAltitude : maxAltitude);
      for (const l of legs) {
        const a = l.alt;
        if (!a) continue;
        if (a.kind === 'at' || a.kind === 'atOrBelow' || a.kind === 'between') {
          cap = Math.min(cap, a.ft);
          break;
        }
      }
      if (cap > ac.targetAltitude) ac.targetAltitude = cap;
    }
  }
  if (via.speed) {
    const next = legs.find((l) => l.speed && l.speed.kind !== 'atOrAbove');
    if (ac.isArrival) {
      if (next?.speed && next.speed.kt < ac.targetSpeed) ac.targetSpeed = next.speed.kt;
    } else {
      ac.targetSpeed = next?.speed ? Math.min(next.speed.kt, departureSpeed) : departureSpeed;
    }
  }
}

/** A short text for a restriction, as on a chart: "A110" style is avoided; e.g. "11,000", "at or above 8,000", "10,000-15,000". */
export function describeAltitude(leg: ProcedureLeg): string {
  const a = leg.alt;
  if (!a) return '';
  const f = (n: number) => n.toLocaleString('en-US');
  if (a.kind === 'between') return `${f(a.ft2 ?? a.ft)}-${f(a.ft)}`;
  return a.kind === 'at' ? f(a.ft) : a.kind === 'atOrAbove' ? `${f(a.ft)}+` : `${f(a.ft)}-`;
}
