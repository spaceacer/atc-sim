// Build a simulator Airport from an airport's published procedure data
// (CifpAirport, see types.ts). Generic: an airport is added with its data file
// and a short configuration (airspace size, preferred runways, traffic mix).
//
// What is real and what is made up here:
//  - Runways: threshold positions, displaced thresholds and approach aids as
//    coded. Runway ends are the coded landing thresholds moved back by the
//    displaced threshold distance (takeoffs start there; the glidepath aims
//    past the landing threshold).
//  - Fixes inside the airspace: published points only, under their published
//    names (Fix.source 'real').
//  - Procedures: each published SID and STAR is joined up from its coded
//    segments (en-route transition + common route + runway transition, or the
//    reverse for a SID) in published order, with the published altitude and
//    speed restrictions. Approaches: each approach transition joined to the
//    final approach segment, down to the missed approach point.
//  - Holds: the published holding patterns of the procedures (HA, HF and HM
//    legs), with their inbound course (magnetic + variation = true), turn
//    direction and leg length.
//  - Generated (marked so): exit gates on the boundary where a SID's path
//    leaves the airspace, named after the published fix it leads to (or, for a
//    SID that ends inside the airspace, where its last leg continued straight
//    on meets the boundary, named after the SID itself, e.g. "GLDMN5"); the
//    point where a STAR's path enters the airspace (where arrivals appear).
//
// Simplifications: heading and course legs (VA, VM, CA, VI, FM...) are not
// flown as such: the aircraft flies fix to fix (the controller vectors where
// the procedure says "expect vectors"); a heading leg after a STAR's last fix
// is kept as the heading to fly after it. Arcs (AF, RF) are flown as straight
// lines between their fixes.

import type {
  AirportProcedure,
  Airport,
  AltitudeRestriction,
  Boundary,
  EntryGate,
  Fix,
  ProcedureLeg,
  PublishedHold,
  RunwayEnd,
  SpeedRestriction,
} from '../../engine/types.js';
import { bearingDeg, distanceNm } from '../nav/coords.js';
import { gateOnBoundary } from '../nav/airspace.js';
import type { CifpAirport, CifpLeg, CifpRunway, CifpSegment } from './types.js';

export interface ProcedureAirportConfig {
  data: CifpAirport;
  /** Display name and city for the menu. */
  name: string;
  city: string;
  boundary: Boundary;
  /** Runway ends in order of preference (departures use the first in use; calm wind picks these ends). */
  preferredRunways: string[];
  fleet: Record<string, number>;
  airlines: string[];
  displayRunwayWidth?: number;
  /** Runways shorter than this are left out (default 4,500 ft). Water runways (W) always are. */
  minRunwayFt?: number;
  /** Runway ends to leave out (e.g. one closed or used only by light aircraft). */
  excludeRunways?: string[];
  land?: number[][];
}

/** A fix this close to the airspace boundary is treated as outside (its symbol would sit on the edge), nm. */
const EDGE_MARGIN_NM = 0.5;
/** Final approach course within this many degrees of the runway: a straight-in approach. */
const STRAIGHT_IN_DEG = 3;

const STAR_ORDER: Record<string, number> = { '1': 0, '4': 0, '7': 0, F: 0, '2': 1, '5': 1, '8': 1, M: 1, '3': 2, '6': 2, '9': 2, S: 2 };
const SID_ORDER: Record<string, number> = { '1': 0, '4': 0, F: 0, T: 0, '2': 1, '5': 1, M: 1, '3': 2, '6': 2, S: 2, V: 2 };
const APPROACH_LABEL: Record<string, string> = {
  I: 'ILS', L: 'LOC', R: 'RNAV (GPS)', H: 'RNAV (RNP)', P: 'GPS', J: 'GLS', X: 'LDA', D: 'VOR/DME', V: 'VOR', N: 'NDB', Q: 'NDB/DME', B: 'LOC BC', U: 'SDF', S: 'VOR', T: 'TACAN',
};
/** Preference among straight-in approaches for a runway's label. */
const APPROACH_RANK = 'IJLRHPXDVSNQTU';

export interface BuiltProcedureAirport {
  airport: Airport;
  /** Things a maintainer should know (dropped legs, SIDs without a gate). */
  notes: string[];
}

export function buildProcedureAirport(cfg: ProcedureAirportConfig): BuiltProcedureAirport {
  const d = cfg.data;
  const notes: string[] = [];
  const arp = { lat: d.arp.lat, lon: d.arp.lon };
  const proj = (p: { lat: number; lon: number }) => projectAzimuthal(arp, p);
  const b = cfg.boundary;
  const inside = (p: { x: number; y: number }) => Math.abs(p.x) <= b.halfWidth - EDGE_MARGIN_NM && Math.abs(p.y) <= b.halfHeight - EDGE_MARGIN_NM;

  // ---- Runways --------------------------------------------------------------
  const minFt = cfg.minRunwayFt ?? 4500;
  const coded = d.runways.filter((r) => !r.id.endsWith('W') && r.lengthFt >= minFt && !(cfg.excludeRunways ?? []).includes(r.id));
  const runways: RunwayEnd[] = [];
  for (const r of coded) {
    const opp = coded.find((o) => o.id === oppositeId(r.id));
    if (!opp) {
      notes.push(`runway ${r.id}: no opposite end coded, left out`);
      continue;
    }
    const a = proj(r);
    const o = proj(opp);
    const len = Math.hypot(o.x - a.x, o.y - a.y);
    const ux = (o.x - a.x) / len;
    const uy = (o.y - a.y) / len;
    const dispNm = (r.displacedFt * 0.3048) / 1852;
    const end: RunwayEnd = {
      id: r.id,
      heading: round1(normDeg((Math.atan2(ux, uy) * 180) / Math.PI)),
      thresholdX: round3(a.x - ux * dispNm),
      thresholdY: round3(a.y - uy * dispNm),
      oppositeId: opp.id,
    };
    if (r.displacedFt > 0) end.displacedM = Math.round(r.displacedFt * 0.3048);
    const app = straightInApproach(d, r);
    if (app) end.approachLabel = app;
    else end.ils = false;
    runways.push(end);
  }
  const runwayIds = runways.map((r) => r.id);
  const threshold = (id: string) => {
    const r = d.runways.find((x) => x.id === id);
    return r ? proj(r) : undefined;
  };

  // ---- Procedures -------------------------------------------------------------
  const pos = (fix: string): { x: number; y: number } | undefined => {
    if (fix.startsWith('RW')) return threshold(fix.slice(2));
    const p = d.points[fix];
    return p ? proj(p) : undefined;
  };
  const usedFixes = new Set<string>();
  const procedures: AirportProcedure[] = [];
  const seen = new Set<string>();
  const exitCrossings = new Map<string, { xs: number[]; ys: number[]; toward: string }>();
  const pendingSids: { proc: AirportProcedure; gate: string }[] = [];

  const byIdent = new Map<string, CifpSegment[]>();
  for (const s of d.segments) {
    const key = `${s.kind}|${s.ident}`;
    const list = byIdent.get(key);
    if (list) list.push(s);
    else byIdent.set(key, [s]);
  }

  for (const [key, segs] of byIdent) {
    const [kind, ident] = key.split('|') as [AirportProcedure['kind'], string];
    if (kind === 'APPROACH') continue;
    const order = kind === 'STAR' ? STAR_ORDER : SID_ORDER;
    const groups: CifpSegment[][] = [[], [], []];
    for (const s of segs) {
      const o = order[s.routeType];
      if (o === undefined) continue; // engine-out SIDs and the like
      groups[o].push(s);
    }
    const [g0, g1, g2] = groups.map((g) => (g.length > 0 ? g : [null]));
    for (const s0 of g0) {
      for (const s1 of g1) {
        for (const s2 of g2) {
          const parts = [s0, s1, s2].filter((s): s is CifpSegment => s !== null);
          if (parts.length === 0) continue;
          let rws = runwayIds;
          for (const p of parts) {
            const set = runwaysOf(p.transition, runwayIds);
            if (set) rws = rws.filter((r) => set.includes(r));
          }
          if (rws.length === 0) continue;
          const legs = joinLegs(parts);
          const enroute = parts.find((p) => !runwaysOf(p.transition, runwayIds) && p.transition !== '');
          const rwyPart = parts.find((p) => runwaysOf(p.transition, runwayIds) && p.transition !== 'ALL');
          const proc = kind === 'STAR'
            ? buildStar(ident, enroute?.transition, rwyPart?.transition, rws, legs)
            : buildSid(ident, enroute?.transition, rwyPart?.transition, rws, legs);
          if (!proc) continue;
          const dedupe = `${proc.kind}|${proc.name}|${proc.runways.join(',')}|${proc.entry?.from ?? ''}|${proc.legs.map((l) => l.fix).join(' ')}|${proc.exitGate ?? ''}`;
          if (seen.has(dedupe)) continue;
          seen.add(dedupe);
          procedures.push(proc);
        }
      }
    }
  }

  function track(legs: CifpLeg[], startAt?: { x: number; y: number }): { names: string[]; pts: { x: number; y: number }[] } {
    const names: string[] = [];
    const pts: { x: number; y: number }[] = startAt ? [startAt] : [];
    for (const l of legs) {
      if (!l.fix) continue;
      const p = pos(l.fix);
      if (!p) continue;
      if (names[names.length - 1] === l.fix) continue;
      names.push(l.fix);
      pts.push(p);
    }
    return { names, pts };
  }

  function restrictions(l: CifpLeg): Pick<ProcedureLeg, 'alt' | 'speed' | 'role'> {
    const out: Pick<ProcedureLeg, 'alt' | 'speed' | 'role'> = {};
    if (l.alt) {
      const a: AltitudeRestriction = { kind: l.alt.kind, ft: l.alt.ft };
      if (l.alt.ft2 !== undefined) a.ft2 = l.alt.ft2;
      out.alt = a;
    }
    if (l.speed) out.speed = { kind: l.speed.kind, kt: l.speed.kt } satisfies SpeedRestriction;
    if (l.role) out.role = l.role;
    return out;
  }

  /** Legs at real fixes inside the airspace, from index `from` on, merged where a fix repeats. */
  function insideLegs(legs: CifpLeg[], from = 0): ProcedureLeg[] {
    const out: ProcedureLeg[] = [];
    for (const l of legs.slice(from)) {
      if (!l.fix || l.fix.startsWith('RW') || !d.points[l.fix]) continue;
      const p = pos(l.fix)!;
      if (!inside(p)) continue;
      const leg: ProcedureLeg = { fix: l.fix, ...restrictions(l) };
      const last = out[out.length - 1];
      if (last && last.fix === l.fix) {
        // The same fix twice in a row (e.g. a hold at it): keep the first restrictions found.
        last.alt ??= leg.alt;
        last.speed ??= leg.speed;
        last.role ??= leg.role;
        for (const k of ['alt', 'speed', 'role'] as const) if (last[k] === undefined) delete last[k];
      } else out.push(leg);
      usedFixes.add(l.fix);
    }
    return out;
  }

  function idOf(name: string, rwy?: string, trans?: string): string {
    return [name, rwy, trans].filter((s) => s).join('.');
  }

  function buildStar(name: string, trans: string | undefined, rwy: string | undefined, rws: string[], legs: CifpLeg[]): AirportProcedure | null {
    const fixLegs = legs.filter((l) => l.fix && pos(l.fix));
    if (fixLegs.length === 0) return null;
    // Last place the path comes in from outside: everything after it stays inside.
    let lastOutside = -1;
    fixLegs.forEach((l, i) => {
      if (!inside(pos(l.fix!)!)) lastOutside = i;
    });
    const after = fixLegs.slice(lastOutside + 1);
    if (after.length === 0) return null; // ends outside the airspace
    const first = pos(after[0].fix!)!;
    let entry: AirportProcedure['entry'];
    if (lastOutside >= 0) {
      const from = pos(fixLegs[lastOutside].fix!)!;
      const c = boundaryCrossing(from, first, b);
      entry = { ...c, heading: round1(bearingXY(c, first)), from: fixLegs[lastOutside].fix };
    } else {
      // The whole STAR is inside: arrivals come in on the course to its first fix.
      const next = after[1] ? pos(after[1].fix!)! : { x: 0, y: 0 };
      const back = { x: first.x + (first.x - next.x) * 1000, y: first.y + (first.y - next.y) * 1000 };
      const c = gateOnBoundary(back.x, back.y, b);
      entry = { ...c, heading: round1(bearingXY(c, first)) };
    }
    const lastFixIdx = legs.lastIndexOf(fixLegs[fixLegs.length - 1]);
    const tail = legs.slice(lastFixIdx + 1).find((l) => (l.pt === 'FM' || l.pt === 'VM' || l.pt === 'FA') && l.courseMag !== undefined);
    const t = track(legs);
    const proc: AirportProcedure = {
      id: idOf(name, rwy, trans),
      kind: 'STAR',
      name,
      runways: rws,
      legs: insideLegs(legs, legs.indexOf(after[0])),
      entry: { x: round3(entry.x), y: round3(entry.y), heading: entry.heading, ...(entry.from ? { from: entry.from } : {}) },
      path: t.names,
      track: t.pts,
    };
    if (trans) proc.transition = trans;
    if (tail?.courseMag !== undefined) proc.endHeading = round1(normDeg(tail.courseMag + d.magVar));
    return proc.legs.length > 0 ? proc : null;
  }

  function buildSid(name: string, trans: string | undefined, rwy: string | undefined, rws: string[], legs: CifpLeg[]): AirportProcedure | null {
    const fixLegs = legs.filter((l) => l.fix && !l.fix.startsWith('RW') && pos(l.fix));
    // Start of the drawn path: the departure end of the (first) runway.
    const dep = runways.find((r) => r.id === rws[0]);
    const oppEnd = dep ? runways.find((r) => r.id === dep.oppositeId) : undefined;
    const start = oppEnd ? { x: oppEnd.thresholdX, y: oppEnd.thresholdY } : undefined;
    const t = track(legs, start);
    const proc: AirportProcedure = {
      id: idOf(name, rwy, trans),
      kind: 'SID',
      name,
      runways: rws,
      legs: [],
      path: t.names,
      track: t.pts,
    };
    if (trans) proc.transition = trans;
    if (fixLegs.length === 0) return proc; // a vector SID: runway heading, then radar vectors
    // Fixes up to where the path first leaves the airspace.
    const firstOut = fixLegs.findIndex((l) => !inside(pos(l.fix!)!));
    const inLegs = firstOut < 0 ? fixLegs : fixLegs.slice(0, firstOut);
    proc.legs = insideLegs(inLegs);
    const lastName = fixLegs[fixLegs.length - 1].fix!;
    if (firstOut >= 0) {
      const from = firstOut > 0 ? pos(fixLegs[firstOut - 1].fix!)! : (start ?? { x: 0, y: 0 });
      const c = boundaryCrossing(from, pos(fixLegs[firstOut].fix!)!, b);
      const gate = lastName;
      const e = exitCrossings.get(gate) ?? { xs: [], ys: [], toward: lastName };
      e.xs.push(c.x);
      e.ys.push(c.y);
      exitCrossings.set(gate, e);
      pendingSids.push({ proc, gate });
    } else {
      // The published SID ends inside the airspace: the gate is where its last leg, continued
      // straight on, meets the boundary. Named after the SID (not a fix name), leading toward its last fix.
      const last = pos(lastName)!;
      const prev = fixLegs.length > 1 ? pos(fixLegs[fixLegs.length - 2].fix!)! : (start ?? { x: 0, y: 0 });
      const dx = last.x - prev.x;
      const dy = last.y - prev.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.1) {
        notes.push(`SID ${proc.id} ends inside the airspace at ${lastName} with no direction to continue: no exit gate of its own`);
        return proc;
      }
      const far = { x: last.x + (dx / len) * 500, y: last.y + (dy / len) * 500 };
      const c = boundaryCrossing(last, far, b);
      const gate = name;
      const e = exitCrossings.get(gate) ?? { xs: [], ys: [], toward: lastName };
      e.xs.push(c.x);
      e.ys.push(c.y);
      exitCrossings.set(gate, e);
      pendingSids.push({ proc, gate });
    }
    return proc;
  }

  // Approaches: each transition joined to the final segment, down to the missed approach point.
  const holds: PublishedHold[] = [];
  for (const [key, segs] of byIdent) {
    const [kind, ident] = key.split('|');
    if (kind !== 'APPROACH') continue;
    const rwy = approachRunway(ident);
    if (!rwy || !runwayIds.includes(rwy)) continue;
    const final = segs.find((s) => s.routeType !== 'A' && s.routeType !== 'Z');
    if (!final) continue;
    const mapIdx = final.legs.findIndex((l) => l.role === 'MAP' || l.missedStart);
    const finalLegs = final.legs.slice(0, mapIdx < 0 ? final.legs.length : final.legs[mapIdx].role === 'MAP' ? mapIdx + 1 : mapIdx);
    const missed = mapIdx < 0 ? [] : final.legs.slice(finalLegs.length);
    const label = `${APPROACH_LABEL[final.routeType] ?? 'Approach'}${approachSuffix(ident)} RWY ${rwy}`;
    const transitions = segs.filter((s) => s.routeType === 'A');
    for (const tr of [null, ...transitions]) {
      const legs = tr ? joinLegs([tr, { ...final, legs: finalLegs }]) : finalLegs;
      const t = track(legs);
      const proc: AirportProcedure = {
        id: idOf(ident, undefined, tr?.transition),
        kind: 'APPROACH',
        name: ident,
        label,
        runways: [rwy],
        legs: insideLegs(legs),
        path: t.names,
        track: t.pts,
      };
      if (tr) proc.transition = tr.transition;
      if (proc.legs.length > 0) procedures.push(proc);
    }
    for (const tr of transitions) for (const l of tr.legs) collectHold(l, `${label} (${tr.transition})`);
    for (const l of missed) collectHold(l, `${label} missed approach`);
  }
  for (const s of d.segments) if (s.kind !== 'APPROACH') for (const l of s.legs) collectHold(l, `${s.ident}${s.transition ? ` (${s.transition})` : ''}`);

  function collectHold(l: CifpLeg, procedure: string): void {
    if (!['HA', 'HF', 'HM'].includes(l.pt) || !l.fix || l.courseMag === undefined || !l.turn) return;
    const p = pos(l.fix);
    if (!p || !inside(p) || holds.some((h) => h.fix === l.fix)) return;
    const h: PublishedHold = { fix: l.fix, inbound: round1(normDeg(l.courseMag + d.magVar)), turn: l.turn, procedure };
    if (l.holdMin !== undefined) h.legSec = Math.round(l.holdMin * 60);
    if (l.distNm !== undefined) h.legNm = l.distNm;
    if (l.alt) h.alt = { kind: l.alt.kind, ft: l.alt.ft, ...(l.alt.ft2 !== undefined ? { ft2: l.alt.ft2 } : {}) };
    holds.push(h);
    usedFixes.add(l.fix);
  }

  // ---- Fixes and gates ----------------------------------------------------------
  const fixes: Fix[] = [];
  for (const name of [...usedFixes].sort()) {
    const p = d.points[name];
    const xy = proj(p);
    fixes.push({ name, x: xy.x, y: xy.y, kind: p.kind === 'vor' || p.kind === 'dme' ? 'vor' : p.kind === 'ndb' ? 'ndb' : 'fix', source: 'real' });
  }
  const realNames = new Set(fixes.map((f) => f.name));
  for (const [gate, e] of exitCrossings) {
    if (realNames.has(gate)) {
      // The path leaves the airspace and the fix it leads to is also inside (it came back in): no gate.
      for (const s of pendingSids.filter((p) => p.gate === gate)) notes.push(`SID ${s.proc.id}: path re-enters the airspace, no exit gate`);
      continue;
    }
    const mean = { x: avg(e.xs), y: avg(e.ys) };
    const g = snapToBoundary(mean, b);
    const p = d.points[e.toward];
    fixes.push({
      name: gate,
      ...g,
      kind: 'exit',
      source: 'generated',
      toward: { name: e.toward, distNm: round1(distanceNm(arp, p)), bearing: Math.round(bearingDeg(arp, p)) },
    });
    for (const s of pendingSids.filter((x) => x.gate === gate)) {
      s.proc.exitGate = gate;
      s.proc.legs.push({ fix: gate });
    }
  }

  // Order: exit gates, then approach and holding fixes, then the rest. The AI interface's
  // direct-to action reaches the first PARAM_SIZE (36) fixes, so the useful ones come first.
  const keyFixes = new Set<string>(holds.map((h) => h.fix));
  for (const p of procedures) if (p.kind === 'APPROACH') for (const l of p.legs) if (l.role) keyFixes.add(l.fix);
  const rank = (f: Fix) => (f.kind === 'exit' ? 0 : keyFixes.has(f.name) ? 1 : 2);
  fixes.sort((a, c) => rank(a) - rank(c) || (a.name < c.name ? -1 : a.name > c.name ? 1 : 0));

  const entryGates: EntryGate[] = [];
  for (const p of procedures) {
    if (p.kind !== 'STAR' || !p.entry) continue;
    const name = p.entry.from ?? p.name;
    if (!entryGates.some((g) => g.name === name)) entryGates.push({ name, x: p.entry.x, y: p.entry.y });
  }

  const airport: Airport = {
    icao: d.icao,
    name: cfg.name,
    city: cfg.city,
    elevation: d.elevationFt,
    boundary: b,
    displayRunwayWidth: cfg.displayRunwayWidth ?? 0.28,
    runways,
    preferredRunways: cfg.preferredRunways.filter((r) => runwayIds.includes(r)),
    fleet: cfg.fleet,
    airlines: cfg.airlines,
    fixes,
    entryGates,
    navDataSources: [`${d.source.authority}, ${d.source.title}, cycle ${d.source.cycle}, effective ${d.source.effective}`],
    procedures,
    holds,
  };
  if (cfg.land) airport.land = cfg.land;
  return { airport, notes };
}

// ---------------------------------------------------------------------------

/** Azimuthal equidistant projection about the reference point: exact distance and bearing from it. nm east (x) and north (y). */
export function projectAzimuthal(ref: { lat: number; lon: number }, p: { lat: number; lon: number }): { x: number; y: number } {
  const dist = distanceNm(ref, p);
  const brg = (bearingDeg(ref, p) * Math.PI) / 180;
  return { x: round3(dist * Math.sin(brg)), y: round3(dist * Math.cos(brg)) };
}

/** "28L" -> "10R", "09" -> "27", "18C" -> "36C". */
export function oppositeId(id: string): string {
  const m = /^(\d{2})([LRC]?)$/.exec(id);
  if (!m) return id;
  const n = ((+m[1] + 18 - 1) % 36) + 1;
  const side = m[2] === 'L' ? 'R' : m[2] === 'R' ? 'L' : m[2];
  return `${String(n).padStart(2, '0')}${side}`;
}

/** Runway ends a transition identifier applies to: "RW28B" -> 28L, 28R (and 28C); "RW10" -> 10; "ALL" -> all; null for an en-route transition. */
export function runwaysOf(transition: string, ids: readonly string[]): string[] | null {
  if (transition === 'ALL') return [...ids];
  const m = /^RW(\d{2})([LRCB]?)$/.exec(transition);
  if (!m) return null;
  if (m[2] === 'B') return ids.filter((id) => id.startsWith(m[1]));
  const want = m[1] + m[2];
  return ids.filter((id) => id === want || (m[2] === '' && id.startsWith(m[1]) && ids.filter((x) => x.startsWith(m[1])).length === 1));
}

/** Runway of an approach identifier: "I28L" -> "28L", "R19RY" -> "19R", "H10RZ" -> "10R"; null for a circling approach. */
export function approachRunway(ident: string): string | null {
  const m = /^[A-Z](\d{2})([LRC]?)(-?[A-Z])?$/.exec(ident);
  return m ? m[1] + m[2] : null;
}

function approachSuffix(ident: string): string {
  const m = /^[A-Z]\d{2}[LRC]?-?([WXYZ])$/.exec(ident);
  return m ? ` ${m[1]}` : '';
}

/** The best straight-in instrument approach to a runway end, or null. */
function straightInApproach(d: CifpAirport, r: CifpRunway): string | null {
  const types = new Set<string>();
  for (const s of d.segments) {
    if (s.kind !== 'APPROACH' || s.routeType === 'A' || s.routeType === 'Z') continue;
    if (approachRunway(s.ident) !== r.id) continue;
    // Final approach course: the leg into the runway (or the missed approach point).
    const fin = s.legs.find((l) => l.role === 'MAP' || l.fix === `RW${r.id}`);
    const course = fin?.courseMag;
    if (course !== undefined && angleDiff(course, r.magBearing) > STRAIGHT_IN_DEG) continue;
    if (s.routeType === 'I' || s.routeType === 'L') {
      if (!r.ils || angleDiff(r.ils.locMagBearing, r.magBearing) > STRAIGHT_IN_DEG) continue;
      if (s.routeType === 'I' && r.ils.gsAngle === undefined && r.ils.category === '0') continue;
    }
    types.add(s.routeType);
  }
  for (const t of APPROACH_RANK) if (types.has(t)) return APPROACH_LABEL[t];
  return null;
}

/** Concatenate segments, dropping the repeated fix where one ends and the next begins. */
function joinLegs(parts: CifpSegment[]): CifpLeg[] {
  const out: CifpLeg[] = [];
  for (const p of parts) {
    for (const l of p.legs) {
      const last = out[out.length - 1];
      if (last && l.pt === 'IF' && last.fix === l.fix) {
        // Keep the stricter of the two codings: the later one's restrictions if the earlier has none.
        if (!last.alt && l.alt) last.alt = l.alt;
        if (!last.speed && l.speed) last.speed = l.speed;
        if (!last.role && l.role) last.role = l.role;
        continue;
      }
      out.push({ ...l });
    }
  }
  return out;
}

/** Where the segment a -> b crosses the box boundary (a outside or b outside). */
function boundaryCrossing(a: { x: number; y: number }, b: { x: number; y: number }, box: Boundary): { x: number; y: number } {
  // Parametric search: the boundary point between a and b (one inside, one outside).
  const inBox = (p: { x: number; y: number }) => Math.abs(p.x) <= box.halfWidth && Math.abs(p.y) <= box.halfHeight;
  const aIn = inBox(a);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    const p = { x: a.x + (b.x - a.x) * m, y: a.y + (b.y - a.y) * m };
    if (inBox(p) === aIn) lo = m;
    else hi = m;
  }
  const p = { x: a.x + (b.x - a.x) * hi, y: a.y + (b.y - a.y) * hi };
  return snapToBoundary(p, box);
}

/** Nearest point on the box edge. */
function snapToBoundary(p: { x: number; y: number }, box: Boundary): { x: number; y: number } {
  const dx = box.halfWidth - Math.abs(p.x);
  const dy = box.halfHeight - Math.abs(p.y);
  if (dx < dy) return { x: round3(Math.sign(p.x || 1) * box.halfWidth), y: round3(Math.max(-box.halfHeight, Math.min(box.halfHeight, p.y))) };
  return { x: round3(Math.max(-box.halfWidth, Math.min(box.halfWidth, p.x))), y: round3(Math.sign(p.y || 1) * box.halfHeight) };
}

function bearingXY(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return normDeg((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI);
}

function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function normDeg(h: number): number {
  const n = ((h % 360) + 360) % 360;
  return n === 0 ? 360 : n;
}

function avg(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
