// Daniel K Inouye Intl (PHNL), Honolulu. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/phnl.ts and procedures/build.ts); nothing
// here is navigation data. Trade winds: departures 08R (the reef runway) and arrivals 04R or 08L.
// Fleet and airline shares are indicative, not published data.

import { PHNL_CIFP } from '../procedures/faa/phnl.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const PHNL_BUILD = buildProcedureAirport({
  data: PHNL_CIFP,
  name: 'Daniel K Inouye Intl',
  city: 'Honolulu',
  boundary: { halfWidth: 34, halfHeight: 23 },
  preferredRunways: ['08R', '08L', '04R', '04L', '26L', '26R', '22L', '22R'],
  fleet: { A21N: 18, A333: 10, B789: 6, B788: 4, B739: 10, B738: 8, A320: 6, A20N: 6, B77W: 4, A359: 2, DH8D: 2 },
  airlines: ['HAL', 'HAL', 'HAL', 'HAL', 'HAL', 'HAL', 'UAL', 'UAL', 'ASA', 'ASA', 'AAL', 'DAL', 'SWA', 'JAL', 'ANA', 'KAL', 'QFA', 'ACA', 'WJA'],
});

export const PHNL = PHNL_BUILD.airport;
