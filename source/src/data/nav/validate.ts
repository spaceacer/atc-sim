// Checks on a navigation dataset: identifiers, coordinates, sources, duplicates.
// Run by the tests and by `npm run nav:check`.

import type { NavDataset } from './types.js';
import { distanceNm, parseAipCoord } from './coords.js';

const NAVAID_IDENT = /^[A-Z]{2,3}$/;
/** ICAO Annex 11 Appendix 2: five-letter pronounceable name-code designators. */
const WAYPOINT_IDENT = /^[A-Z]{5}$/;
const AIRWAY = /^[A-Z]{1,2}\d{1,4}[A-Z]?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Two records with the same ident closer than this are one point entered twice, nm. */
export const DUPLICATE_NM = 1;

export interface Issue {
  level: 'error' | 'warning';
  message: string;
}

export function validateDataset(ds: NavDataset): Issue[] {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ level: 'error', message: `${ds.country}: ${message}` });
  const warn = (message: string) => issues.push({ level: 'warning', message: `${ds.country}: ${message}` });

  const sourceIds = new Set<string>();
  for (const s of ds.sources) {
    if (sourceIds.has(s.id)) err(`source ${s.id} listed twice`);
    sourceIds.add(s.id);
    if (!ISO_DATE.test(s.effective)) err(`source ${s.id}: effective date "${s.effective}" is not yyyy-mm-dd`);
    if (!ISO_DATE.test(s.retrieved)) err(`source ${s.id}: retrieved date "${s.retrieved}" is not yyyy-mm-dd`);
    if (!/^https:\/\//.test(s.url)) err(`source ${s.id}: no https URL`);
    if (!s.authority || !s.amendment) err(`source ${s.id}: authority and amendment are required`);
  }

  const inCoverage = (lat: number, lon: number) => ds.coverage.some((c) => lat >= c.south && lat <= c.north && lon >= c.west && lon <= c.east);
  const seen = new Map<string, { lat: number; lon: number; what: string }[]>();
  const check = (ident: string, coord: string, source: string, what: string, identRe: RegExp) => {
    if (!identRe.test(ident)) err(`${what} ${ident}: malformed identifier`);
    if (!sourceIds.has(source)) err(`${what} ${ident}: unknown source ${source}`);
    const c = parseAipCoord(coord);
    if (!c) {
      err(`${what} ${ident}: malformed coordinates "${coord}"`);
      return;
    }
    if (!inCoverage(c.lat, c.lon)) warn(`${what} ${ident} lies outside the dataset's coverage boxes`);
    const list = seen.get(ident) ?? [];
    for (const o of list) {
      if (distanceNm(o, c) < DUPLICATE_NM) err(`${what} ${ident} duplicates ${o.what} ${ident}`);
    }
    list.push({ ...c, what });
    seen.set(ident, list);
  };
  for (const n of ds.navaids) check(n.ident, n.coord, n.source, `navaid (${n.type})`, NAVAID_IDENT);
  for (const w of ds.waypoints) {
    check(w.ident, w.coord, w.source, 'waypoint', WAYPOINT_IDENT);
    for (const a of w.airways) if (!AIRWAY.test(a)) err(`waypoint ${w.ident}: malformed route designator "${a}"`);
    if (new Set(w.airways).size !== w.airways.length) err(`waypoint ${w.ident}: a route listed twice`);
  }
  // A five-letter designator must be unique (Annex 11 App 2); a 2-3 letter navaid ident may repeat far apart.
  for (const [ident, list] of seen) {
    if (ident.length === 5 && list.length > 1) err(`waypoint ${ident} appears ${list.length} times`);
  }
  const fixNames = new Set([...ds.waypoints.map((w) => w.ident), ...ds.navaids.map((n) => n.ident)]);
  for (const p of ds.procedures) {
    if (!sourceIds.has(p.source)) err(`${p.kind} ${p.ident}: unknown source ${p.source}`);
    for (const f of p.fixes) if (!fixNames.has(f)) warn(`${p.kind} ${p.ident} (${p.airport}): fix ${f} is not in the dataset`);
  }
  return issues;
}
