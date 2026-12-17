// Denver Intl (KDEN), Denver. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/kden.ts and procedures/build.ts); nothing
// here is navigation data. North flow is common: departures 34L and 25, arrivals 34R, 35L, 35R and 26.
// Fleet and airline shares are indicative, not published data.

import { KDEN_CIFP } from '../procedures/faa/kden.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KDEN_BUILD = buildProcedureAirport({
  data: KDEN_CIFP,
  name: 'Denver Intl',
  city: 'Denver',
  boundary: { halfWidth: 40, halfHeight: 32 },
  preferredRunways: ['34L', '25', '34R', '35L', '35R', '16L', '16R', '17L', '17R', '07', '08', '26'],
  fleet: { B738: 22, B739: 10, A320: 10, A20N: 8, A321: 6, A21N: 4, E75L: 14, CRJ9: 10, B789: 2, B788: 2, B77W: 1, A359: 1 },
  airlines: ['UAL', 'UAL', 'UAL', 'UAL', 'UAL', 'SWA', 'SWA', 'SWA', 'SWA', 'FFT', 'FFT', 'AAL', 'DAL', 'ASA', 'DLH', 'BAW', 'AFR'],
});

export const KDEN = KDEN_BUILD.airport;
