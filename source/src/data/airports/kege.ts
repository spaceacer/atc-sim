// Eagle County Regional (KEGE), Eagle, Colorado. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/kege.ts and procedures/build.ts); nothing
// here is navigation data. Landings on 25 (ILS/DME) and departures on 07 are typical. Terrain is not modelled.
// Fleet and airline shares are indicative, not published data.

import { KEGE_CIFP } from '../procedures/faa/kege.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KEGE_BUILD = buildProcedureAirport({
  data: KEGE_CIFP,
  name: 'Eagle County Regional',
  city: 'Eagle, Colorado',
  boundary: { halfWidth: 32, halfHeight: 28 },
  preferredRunways: ['25', '07'],
  fleet: { A320: 20, A321: 10, B738: 14, E75L: 26, CRJ9: 20 },
  airlines: ['UAL', 'UAL', 'AAL', 'AAL', 'DAL', 'SKW', 'SKW', 'JBU', 'SWA'],
});

export const KEGE = KEGE_BUILD.airport;
