// San Francisco Intl (KSFO), San Francisco. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/ksfo.ts and procedures/build.ts); nothing
// here is navigation data. West plan: arrivals 28L and 28R, departures 01L and 01R.
// Fleet and airline shares are indicative, not published data.

import { KSFO_CIFP } from '../procedures/faa/ksfo.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KSFO_BUILD = buildProcedureAirport({
  data: KSFO_CIFP,
  name: 'San Francisco Intl',
  city: 'San Francisco',
  boundary: { halfWidth: 36, halfHeight: 26 },
  preferredRunways: ['01R', '01L', '28L', '28R', '10L', '10R', '19L', '19R'],
  fleet: { A320: 12, A20N: 6, A321: 8, A21N: 6, B739: 10, B738: 8, E75L: 14, CRJ9: 2, B77W: 8, B789: 8, B788: 4, A359: 6, A333: 4 },
  airlines: ['UAL', 'UAL', 'UAL', 'UAL', 'UAL', 'UAL', 'ASA', 'ASA', 'AAL', 'DAL', 'SWA', 'JBU', 'BAW', 'DLH', 'AFR', 'JAL', 'ANA', 'SIA', 'EVA', 'CPA'],
});

export const KSFO = KSFO_BUILD.airport;
