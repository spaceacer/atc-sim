// Reader for the FAA Coded Instrument Flight Procedures file (FAACIFP18,
// ARINC 424-18 fixed-width records). Only what the simulator needs: airport
// reference points, runways, localizers, terminal and en-route waypoints,
// VHF navaids, NDBs, and SID/STAR/approach legs.
// Column numbers below are 1-based, as in the ARINC 424 specification.

import type { AltitudeDescriptor, CifpLeg, CifpPoint, CifpRunway, CifpSegment, PointKind } from '../../src/data/procedures/types.js';

/** Columns from..to (1-based, inclusive). */
function col(line: string, from: number, to: number): string {
  return line.slice(from - 1, to);
}

/** "N37363403" / "W122225483" (DDMMSSss / DDDMMSSss) to decimal degrees. */
export function parseCifpLatLon(lat: string, lon: string): { lat: number; lon: number } | null {
  const la = /^([NS])(\d{2})(\d{2})(\d{4})$/.exec(lat);
  const lo = /^([EW])(\d{3})(\d{2})(\d{4})$/.exec(lon);
  if (!la || !lo) return null;
  const d = (deg: string, min: string, cs: string) => +deg + +min / 60 + +cs / 100 / 3600;
  return {
    lat: d(la[2], la[3], la[4]) * (la[1] === 'S' ? -1 : 1),
    lon: d(lo[2], lo[3], lo[4]) * (lo[1] === 'W' ? -1 : 1),
  };
}

/** "E0140" -> 14.0, "W0094" -> -9.4. */
export function parseMagVar(s: string): number {
  const m = /^([EWT])(\d{4})$/.exec(s);
  if (!m || m[1] === 'T') return 0;
  return (+m[2] / 10) * (m[1] === 'W' ? -1 : 1);
}

/** "FL270" -> 27000, "18000" -> 18000, blank -> undefined. */
export function parseAltitude(s: string): number | undefined {
  const t = s.trim();
  if (!t) return undefined;
  if (/^FL\d{3}$/.test(t)) return +t.slice(2) * 100;
  if (/^-?\d{1,5}$/.test(t)) return +t;
  return undefined;
}

export interface AirportRecord {
  icao: string;
  region: string;
  name: string;
  coord: string;
  lat: number;
  lon: number;
  magVar: number;
  elevationFt: number;
  transitionAltitudeFt?: number;
  longestRunwayFt: number;
  ifr: boolean;
}

export interface CifpIndex {
  header: { cycle: string; created: string };
  airports: Map<string, AirportRecord>;
  runways: Map<string, CifpRunway[]>;
  localizers: Map<string, { ident: string; category: string; runway: string; locMagBearing: number; gsAngle?: number }[]>;
  /** Terminal waypoints and NDBs by airport, then ident. */
  terminalPoints: Map<string, Map<string, CifpPoint>>;
  /** En-route waypoints, VHF navaids and NDBs: ident|region -> point. */
  points: Map<string, CifpPoint>;
  /** Procedure segments by airport, in file order. */
  segments: Map<string, CifpSegment[]>;
  /** Raw leg records by airport, to resolve the section of each leg's fix. */
  legFixRefs: Map<string, { fix: string; region: string; section: string }[]>;
}

const SID_TYPES = '0123456FMSTV';

export function readCifp(text: string): CifpIndex {
  const idx: CifpIndex = {
    header: { cycle: '', created: '' },
    airports: new Map(),
    runways: new Map(),
    localizers: new Map(),
    terminalPoints: new Map(),
    points: new Map(),
    segments: new Map(),
    legFixRefs: new Map(),
  };
  let current: CifpSegment | null = null;
  let currentKey = '';
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('HDR01')) {
      // "HDR01FAACIFP18      001P013203974092612  05-NOV-2026..." cycle at 36-39, creation date at 42-52.
      idx.header = { cycle: col(line, 36, 39), created: col(line, 42, 52).trim() };
      continue;
    }
    if (line.length < 100 || line[0] !== 'S') continue;
    const section = line[4];
    if (section === 'P') {
      const icao = col(line, 7, 10).trim();
      const sub = line[12];
      if (sub === 'A') {
        if (col(line, 22, 22) !== '0' && col(line, 22, 22) !== '1') continue;
        const c = parseCifpLatLon(col(line, 33, 41), col(line, 42, 51));
        if (!c) continue;
        const ta = parseAltitude(col(line, 71, 75));
        idx.airports.set(icao, {
          icao,
          region: col(line, 11, 12),
          name: col(line, 94, 123).trim(),
          coord: `${col(line, 33, 41)} ${col(line, 42, 51)}`,
          ...c,
          magVar: parseMagVar(col(line, 52, 56)),
          elevationFt: +col(line, 57, 61),
          ...(ta !== undefined ? { transitionAltitudeFt: ta } : {}),
          longestRunwayFt: +col(line, 28, 30) * 100,
          ifr: col(line, 31, 31) === 'Y',
        });
      } else if (sub === 'G') {
        if (col(line, 22, 22) !== '0' && col(line, 22, 22) !== '1') continue;
        const c = parseCifpLatLon(col(line, 33, 41), col(line, 42, 51));
        if (!c) continue;
        const rw: CifpRunway = {
          id: col(line, 14, 18).trim().replace(/^RW/, ''),
          coord: `${col(line, 33, 41)} ${col(line, 42, 51)}`,
          ...c,
          lengthFt: +col(line, 23, 27),
          widthFt: +col(line, 78, 80),
          magBearing: +col(line, 28, 31) / 10,
          thresholdElevationFt: +col(line, 67, 71),
          displacedFt: +col(line, 72, 75) || 0,
        };
        const ils = col(line, 82, 85).trim();
        if (ils) (rw as CifpRunway & { ilsIdent?: string }).ilsIdent = ils;
        push(idx.runways, icao, rw);
      } else if (sub === 'I') {
        if (col(line, 22, 22) !== '0' && col(line, 22, 22) !== '1') continue;
        const gs = col(line, 103, 105).trim();
        push(idx.localizers, icao, {
          ident: col(line, 14, 17).trim(),
          category: col(line, 18, 18),
          runway: col(line, 28, 32).trim().replace(/^RW/, ''),
          locMagBearing: +col(line, 52, 55) / 10,
          ...(gs && +gs > 0 ? { gsAngle: +gs / 100 } : {}),
        });
      } else if (sub === 'C' || sub === 'N') {
        // Terminal waypoint (PC) or terminal NDB (PN).
        const ident = col(line, 14, 18).trim();
        if (col(line, 22, 22) !== '0' && col(line, 22, 22) !== '1') continue;
        const c = parseCifpLatLon(col(line, 33, 41), col(line, 42, 51));
        if (!c || !ident) continue;
        const pts = idx.terminalPoints.get(icao) ?? new Map<string, CifpPoint>();
        pts.set(ident, {
          ident,
          kind: sub === 'C' ? 'waypoint' : 'ndb',
          coord: `${col(line, 33, 41)} ${col(line, 42, 51)}`,
          ...c,
          section: sub === 'C' ? 'PC' : 'PN',
          region: col(line, 20, 21),
        });
        idx.terminalPoints.set(icao, pts);
      } else if (sub === 'D' || sub === 'E' || sub === 'F') {
        const cont = col(line, 39, 39);
        if (cont !== '0' && cont !== '1') continue; // continuation records carry no leg data we use
        const kind = sub === 'D' ? 'SID' : sub === 'E' ? 'STAR' : 'APPROACH';
        const ident = col(line, 14, 19).trim();
        const routeType = col(line, 20, 20);
        const transition = col(line, 21, 25).trim();
        const key = `${icao}|${kind}|${ident}|${routeType}|${transition}`;
        if (key !== currentKey || current === null) {
          current = { kind, ident, routeType, transition, legs: [] };
          currentKey = key;
          push(idx.segments, icao, current);
        }
        if (kind === 'SID' && !SID_TYPES.includes(routeType)) continue;
        const leg = parseLeg(line);
        current.legs.push(leg);
        const fix = col(line, 30, 34).trim();
        if (fix) push(idx.legFixRefs, icao, { fix, region: col(line, 35, 36), section: col(line, 37, 38) });
      }
      continue;
    }
    if (section === 'E' && line[5] === 'A') {
      // En-route waypoint.
      const ident = col(line, 14, 18).trim();
      const c = parseCifpLatLon(col(line, 33, 41), col(line, 42, 51));
      if (!c || !ident) continue;
      setPoint(idx, { ident, kind: 'waypoint', coord: `${col(line, 33, 41)} ${col(line, 42, 51)}`, ...c, section: 'EA', region: col(line, 20, 21) });
    } else if (section === 'D') {
      const ident = col(line, 14, 17).trim();
      const region = col(line, 20, 21);
      if (line[5] === 'B') {
        const c = parseCifpLatLon(col(line, 33, 41), col(line, 42, 51));
        if (!c || !ident) continue;
        setPoint(idx, { ident, kind: 'ndb', coord: `${col(line, 33, 41)} ${col(line, 42, 51)}`, ...c, section: 'DB', region });
      } else if (line[5] === ' ') {
        // VHF navaid: VOR position at 33-51, or DME position at 56-74 for a DME without a VOR.
        let c = parseCifpLatLon(col(line, 33, 41), col(line, 42, 51));
        let coord = `${col(line, 33, 41)} ${col(line, 42, 51)}`;
        let kind: PointKind = 'vor';
        if (!c) {
          c = parseCifpLatLon(col(line, 56, 64), col(line, 65, 74));
          coord = `${col(line, 56, 64)} ${col(line, 65, 74)}`;
          kind = 'dme';
        }
        if (!c || !ident) continue;
        setPoint(idx, { ident, kind, coord, ...c, section: 'D', region });
      }
    }
  }
  return idx;
}

function setPoint(idx: CifpIndex, p: CifpPoint): void {
  idx.points.set(`${p.ident}|${p.region}|${p.section}`, p);
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

const ROLE: Record<string, CifpLeg['role']> = { A: 'IAF', B: 'IF', C: 'IAF', D: 'IAF', F: 'FAF', H: 'HOLD', I: 'FACF', M: 'MAP' };

/** ARINC 424 altitude description code to what the restriction means (ft is the value to honour; ft2 the lower limit of 'between'). */
const ALT_KIND: Record<string, AltitudeDescriptor> = {
  ' ': 'at', '+': 'atOrAbove', '-': 'atOrBelow', B: 'between',
  // Approach codes carrying a glide slope or vertical angle altitude in the second field.
  G: 'at', H: 'atOrAbove', I: 'at', J: 'atOrAbove', V: 'atOrAbove', X: 'at', Y: 'atOrBelow',
};

export function parseLeg(line: string): CifpLeg {
  const leg: CifpLeg = { pt: col(line, 48, 49) };
  const fix = col(line, 30, 34).trim();
  if (fix) leg.fix = fix;
  const desc = col(line, 40, 43);
  const role = ROLE[desc[3]];
  if (role) leg.role = role;
  if (desc[1] === 'Y' || desc[1] === 'B') leg.flyover = true;
  if (desc[2] === 'M') leg.missedStart = true;
  const turn = col(line, 44, 44);
  if (turn === 'L' || turn === 'R') leg.turn = turn;
  const crs = col(line, 71, 74).trim();
  if (/^\d{4}$/.test(crs)) leg.courseMag = +crs / 10;
  const dist = col(line, 75, 78).trim();
  if (/^T\d{3}$/.test(dist)) leg.holdMin = +dist.slice(1) / 10;
  else if (/^\d{4}$/.test(dist) && +dist > 0) leg.distNm = +dist / 10;
  const code = col(line, 83, 83);
  const a1 = parseAltitude(col(line, 85, 89));
  const a2 = parseAltitude(col(line, 90, 94));
  if (a1 !== undefined) {
    if (code === 'B' && a2 !== undefined) leg.alt = { kind: 'between', ft: a1, ft2: a2, code };
    else if (code === 'C' && a2 !== undefined) leg.alt = { kind: 'atOrAbove', ft: a2, code };
    else leg.alt = { kind: ALT_KIND[code] ?? 'at', ft: a1, code };
  }
  const spd = col(line, 100, 102).trim();
  if (/^\d{3}$/.test(spd) && +spd > 0) {
    const sd = col(line, 118, 118);
    leg.speed = { kind: sd === '+' ? 'atOrAbove' : sd === '-' ? 'atOrBelow' : 'at', kt: +spd };
  }
  return leg;
}
