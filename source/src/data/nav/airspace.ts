// The navigation environment of one airport's airspace, built from the
// datasets by geography. Nothing here is specific to an airport: give it the
// airport reference point and the airspace box, and it returns
//  - the real fixes inside the airspace (waypoints, VORs, NDBs), and
//  - exit gates (departures) and entry gates (arrivals): where the tracks to
//    and from real fixes outside the airspace cross its boundary.
// Gates come from the airport's published SIDs and STARs when a dataset has
// them; otherwise from the en-route network around the airport (airway
// junctions and VORs), spread around the compass.

import type { Boundary, EntryGate, Fix } from '../../engine/types.js';
import { project, type LatLon } from '../geo.js';
import { bearingDeg, distanceNm } from './coords.js';
import { DATASETS, allPoints, datasetsCovering } from './registry.js';
import type { NavDataset, NavPoint } from './types.js';

export interface AirspaceNavOptions {
  /** ICAO code, to find the airport's procedures. */
  icao: string;
  /** Points made up for the game (visual reference points). Marked 'generated'; a name that clashes with a real point is dropped and reported. */
  generated?: Fix[];
  /** Gates are made from real fixes up to this far from the airport, nm (default 150). */
  gateRangeNm?: number;
  /** At most this many gates (default 10). */
  maxGates?: number;
  /** Gates at least this many degrees apart, seen from the airport (default 25). */
  gateSpacingDeg?: number;
  /** Use these real fixes as gates instead of choosing (idents; for both exits and entries). */
  gates?: string[];
  /** Datasets to use (default: all registered). */
  datasets?: readonly NavDataset[];
}

export interface AirspaceNav {
  /** Real fixes inside the airspace, then the generated ones, then the exit gates. */
  fixes: Fix[];
  entryGates: EntryGate[];
  /** One line per source used, for display. */
  sources: string[];
  /** How the gates were chosen. */
  gateBasis: 'procedures' | 'en-route network' | 'listed' | 'none';
  /** Things a maintainer should know (dropped names, missing coverage, pending procedures). */
  notes: string[];
}

/** Fixes closer than this to the boundary are left out (their symbol and name would sit on the edge), nm. */
const EDGE_MARGIN_NM = 0.5;
/** A waypoint this close to a navaid is the same place (e.g. an RNAV point defined on a VOR), nm. */
const SAME_PLACE_NM = 0.3;

export function buildAirspaceNav(arp: LatLon, boundary: Boundary, opts: AirspaceNavOptions): AirspaceNav {
  const datasets = opts.datasets ?? DATASETS;
  const notes: string[] = [];
  const covering = datasetsCovering(arp.lat, arp.lon, datasets);
  if (covering.length === 0) notes.push(`no navigation dataset covers ${opts.icao}: real fixes and gates may be missing`);
  for (const ds of covering) {
    const pending = ds.pendingProcedures?.find((p) => p.airport === opts.icao);
    if (pending) notes.push(`${opts.icao} procedures pending: ${pending.reason}`);
  }

  const { halfWidth: hw, halfHeight: hh } = boundary;
  const range = opts.gateRangeNm ?? 150;
  const near = allPoints(datasets)
    .map((p) => ({ p, d: distanceNm(arp, p), ...project(arp, p) }))
    .filter((e) => e.d <= Math.max(range, Math.hypot(hw, hh)));
  // One point per ident: the nearest (2-3 letter navaid idents repeat across the world).
  const byIdent = new Map<string, (typeof near)[number]>();
  for (const e of [...near].sort((a, b) => a.d - b.d || cmp(a.p.ident, b.p.ident))) {
    if (!byIdent.has(e.p.ident)) byIdent.set(e.p.ident, e);
  }
  const points = [...byIdent.values()];

  // Real fixes inside the airspace.
  const inside = points
    .filter((e) => Math.abs(e.x) <= hw - EDGE_MARGIN_NM && Math.abs(e.y) <= hh - EDGE_MARGIN_NM)
    .sort((a, b) => kindOrder(a.p) - kindOrder(b.p) || cmp(a.p.ident, b.p.ident));
  const fixes: Fix[] = [];
  for (const e of inside) {
    const fix: Fix = { name: e.p.ident, x: e.x, y: e.y, kind: fixKind(e.p), source: 'real' };
    if (e.p.kind === 'waypoint') {
      const at = inside.find((o) => o.p.kind !== 'waypoint' && distanceNm(o.p, e.p) < SAME_PLACE_NM);
      if (at) fix.sameAs = at.p.ident;
    }
    fixes.push(fix);
  }

  // Generated points: never under a real name.
  const realNames = new Set(points.map((e) => e.p.ident));
  for (const g of opts.generated ?? []) {
    if (realNames.has(g.name)) {
      notes.push(`generated fix ${g.name} dropped: a real point has that name`);
      continue;
    }
    fixes.push({ ...g, source: 'generated' });
  }

  // Gates.
  const outside = points.filter((e) => Math.abs(e.x) > hw || Math.abs(e.y) > hh);
  let gateBasis: AirspaceNav['gateBasis'] = 'none';
  let exitFrom: typeof outside = [];
  let entryFrom: typeof outside = [];
  const procs = covering.flatMap((ds) => ds.procedures.filter((p) => p.airport === opts.icao));
  const pickNamed = (names: string[]) =>
    unique(names)
      .map((n) => outside.find((e) => e.p.ident === n))
      .filter((e): e is (typeof outside)[number] => e !== undefined);
  if (opts.gates && opts.gates.length > 0) {
    gateBasis = 'listed';
    exitFrom = entryFrom = pickNamed(opts.gates);
    for (const n of opts.gates) if (!exitFrom.some((e) => e.p.ident === n)) notes.push(`listed gate ${n} is not a real fix outside the airspace`);
  } else if (procs.length > 0) {
    gateBasis = 'procedures';
    exitFrom = pickNamed(procs.filter((p) => p.kind === 'SID').map((p) => p.fixes[p.fixes.length - 1]));
    entryFrom = pickNamed(procs.filter((p) => p.kind === 'STAR').map((p) => p.fixes[0]));
  }
  if (exitFrom.length === 0 && entryFrom.length === 0) {
    const chosen = spreadGates(
      outside.filter((e) => e.d <= range && e.p.kind !== 'ndb' && e.p.kind !== 'dme' && (e.p.kind !== 'waypoint' || e.p.airways.length > 0)),
      arp,
      opts.maxGates ?? 10,
      opts.gateSpacingDeg ?? 25,
    );
    if (chosen.length > 0) gateBasis = 'en-route network';
    exitFrom = entryFrom = chosen;
  }
  for (const e of exitFrom) {
    const g = gateOnBoundary(e.x, e.y, boundary);
    fixes.push({
      name: e.p.ident,
      ...g,
      kind: 'exit',
      source: 'generated',
      toward: { name: e.p.ident, distNm: round1(e.d), bearing: Math.round(bearingDeg(arp, e.p)) },
    });
  }
  const entryGates: EntryGate[] = entryFrom.map((e) => ({ name: e.p.ident, ...gateOnBoundary(e.x, e.y, boundary) }));

  const used = new Set<string>();
  for (const e of [...inside, ...exitFrom, ...entryFrom]) used.add(e.p.source.id);
  const sources = covering
    .flatMap((ds) => ds.sources)
    .filter((s) => used.has(s.id))
    .map((s) => `${s.title}, ${s.amendment}, effective ${s.effective}`);
  return { fixes, entryGates, sources, gateBasis, notes };
}

/**
 * Greedy choice of gates: the best-connected fixes first (a VOR counts as
 * three routes, fewer points for distance), each at least `spacing` degrees
 * from the ones already chosen, so the gates spread around the compass.
 */
function spreadGates<T extends { p: NavPoint; d: number }>(cands: T[], arp: LatLon, max: number, spacing: number): T[] {
  const score = (e: T) => (e.p.kind === 'vor' ? 3 : e.p.airways.length) - e.d / 60;
  const sorted = [...cands].sort((a, b) => score(b) - score(a) || cmp(a.p.ident, b.p.ident));
  const chosen: { e: T; brg: number }[] = [];
  for (const e of sorted) {
    if (chosen.length >= max) break;
    const brg = bearingDeg(arp, e.p);
    if (chosen.some((c) => angleBetween(c.brg, brg) < spacing)) continue;
    chosen.push({ e, brg });
  }
  return chosen.sort((a, b) => a.brg - b.brg).map((c) => c.e);
}

/** Where the line from the airport to (x, y) leaves the airspace box. */
export function gateOnBoundary(x: number, y: number, b: Boundary): { x: number; y: number } {
  const t = Math.min(x !== 0 ? b.halfWidth / Math.abs(x) : Infinity, y !== 0 ? b.halfHeight / Math.abs(y) : Infinity);
  return { x: round3(x * t), y: round3(y * t) };
}

function fixKind(p: NavPoint): Fix['kind'] {
  return p.kind === 'vor' ? 'vor' : p.kind === 'ndb' ? 'ndb' : 'fix';
}

function kindOrder(p: NavPoint): number {
  return p.kind === 'vor' ? 0 : p.kind === 'ndb' ? 1 : p.kind === 'dme' ? 2 : 3;
}

function angleBetween(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function unique(xs: string[]): string[] {
  return [...new Set(xs)];
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
