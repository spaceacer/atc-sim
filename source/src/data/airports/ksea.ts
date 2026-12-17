// Seattle-Tacoma Intl (KSEA), Seattle. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/ksea.ts and procedures/build.ts); nothing
// here is navigation data. South flow is the usual configuration: departures 16L and 16C, arrivals 16C and 16R.
// Fleet and airline shares are indicative, not published data.

import { KSEA_CIFP } from '../procedures/faa/ksea.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KSEA_BUILD = buildProcedureAirport({
  data: KSEA_CIFP,
  name: 'Seattle-Tacoma Intl',
  city: 'Seattle',
  boundary: { halfWidth: 34, halfHeight: 26 },
  preferredRunways: ['16L', '16C', '16R', '34R', '34C', '34L'],
  fleet: { B739: 20, B738: 10, A320: 6, A321: 8, A21N: 4, E75L: 18, CRJ9: 4, B789: 4, B788: 2, A359: 4, A333: 3, B77W: 2 },
  airlines: ['ASA', 'ASA', 'ASA', 'ASA', 'ASA', 'ASA', 'DAL', 'DAL', 'DAL', 'QXE', 'QXE', 'UAL', 'AAL', 'SWA', 'BAW', 'DLH', 'KAL', 'EVA'],
});

export const KSEA = KSEA_BUILD.airport;
