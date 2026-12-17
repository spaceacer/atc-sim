// Hartsfield-Jackson Atlanta Intl (KATL), Atlanta. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/katl.ts and procedures/build.ts); nothing
// here is navigation data. West flow is the usual configuration: departures 26L and 27R, arrivals 26R, 27L and 28.
// Fleet and airline shares are indicative, not published data.

import { KATL_CIFP } from '../procedures/faa/katl.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KATL_BUILD = buildProcedureAirport({
  data: KATL_CIFP,
  name: 'Hartsfield-Jackson Atlanta Intl',
  city: 'Atlanta',
  boundary: { halfWidth: 32, halfHeight: 21 },
  preferredRunways: ['26L', '27R', '26R', '27L', '28', '08R', '09L', '08L', '09R', '10'],
  fleet: { A321: 14, A21N: 8, B739: 14, B738: 10, A320: 8, A20N: 4, E75L: 12, CRJ9: 10, A333: 4, A359: 4, B77W: 2, B788: 2, B789: 2 },
  airlines: ['DAL', 'DAL', 'DAL', 'DAL', 'DAL', 'DAL', 'DAL', 'SWA', 'AAL', 'UAL', 'NKS', 'FFT', 'KLM', 'AFR', 'BAW', 'DLH', 'KAL'],
});

export const KATL = KATL_BUILD.airport;
