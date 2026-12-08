// Every country dataset, and lookups across all of them.
// To add a country: write its dataset (see india.ts) and list it in DATASETS.

import type { NavDataset, NavPoint, Navaid } from './types.js';
import { parseAipCoord } from './coords.js';
import { INDIA } from './india.js';

export const DATASETS: readonly NavDataset[] = [INDIA];

function navaidKind(n: Navaid): NavPoint['kind'] {
  if (n.type === 'NDB') return 'ndb';
  if (n.type === 'DME') return 'dme';
  return 'vor';
}

/** Every real point of the given datasets, decimal coordinates added. Malformed records are skipped (validate() reports them). */
export function allPoints(datasets: readonly NavDataset[] = DATASETS): NavPoint[] {
  const out: NavPoint[] = [];
  for (const ds of datasets) {
    const src = new Map(ds.sources.map((s) => [s.id, s]));
    for (const n of ds.navaids) {
      const c = parseAipCoord(n.coord);
      const source = src.get(n.source);
      if (!c || !source) continue;
      out.push({ ident: n.ident, kind: navaidKind(n), ...c, airways: [], usage: 'both', country: ds.country, source, record: n });
    }
    for (const w of ds.waypoints) {
      const c = parseAipCoord(w.coord);
      const source = src.get(w.source);
      if (!c || !source) continue;
      out.push({ ident: w.ident, kind: 'waypoint', ...c, airways: w.airways, usage: w.usage, country: ds.country, source, record: w });
    }
  }
  return out;
}

/** Datasets whose coverage includes this position. */
export function datasetsCovering(lat: number, lon: number, datasets: readonly NavDataset[] = DATASETS): NavDataset[] {
  return datasets.filter((d) => d.coverage.some((c) => lat >= c.south && lat <= c.north && lon >= c.west && lon <= c.east));
}

/** Airway -> its points (unordered: the order along the route is in AIP ENR 3, not transcribed yet). */
export function airwayIndex(points: readonly NavPoint[]): Map<string, string[]> {
  const idx = new Map<string, string[]>();
  for (const p of points) {
    for (const a of p.airways) {
      const list = idx.get(a) ?? [];
      if (!list.includes(p.ident)) list.push(p.ident);
      idx.set(a, list);
    }
  }
  return idx;
}
