// Los Angeles Intl (KLAX), Los Angeles. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/klax.ts and procedures/build.ts); nothing
// here is navigation data. West flow: departures 25R and 24L (outboard), arrivals 24R and 25L (inboard).
// Fleet and airline shares are indicative, not published data.

import { KLAX_CIFP } from '../procedures/faa/klax.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KLAX_BUILD = buildProcedureAirport({
  data: KLAX_CIFP,
  name: 'Los Angeles Intl',
  city: 'Los Angeles',
  boundary: { halfWidth: 32, halfHeight: 21 },
  preferredRunways: ['25R', '24L', '24R', '25L', '06L', '07R', '06R', '07L'],
  fleet: { A320: 10, A20N: 6, A321: 12, A21N: 8, B739: 10, B738: 12, E75L: 10, CRJ9: 4, B77W: 8, B789: 6, B788: 4, A359: 6, A333: 4 },
  airlines: ['AAL', 'AAL', 'AAL', 'DAL', 'DAL', 'DAL', 'UAL', 'UAL', 'UAL', 'SWA', 'SWA', 'ASA', 'JBU', 'QFA', 'BAW', 'AFR', 'DLH', 'KAL', 'JAL', 'ANA', 'UAE'],
});

export const KLAX = KLAX_BUILD.airport;
