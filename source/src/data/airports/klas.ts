// Harry Reid Intl (KLAS), Las Vegas. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/klas.ts and procedures/build.ts); nothing
// here is navigation data. Typical west flow: arrivals 26L and 26R, departures 01R and 26R. Mixed configurations are common.
// Fleet and airline shares are indicative, not published data.

import { KLAS_CIFP } from '../procedures/faa/klas.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KLAS_BUILD = buildProcedureAirport({
  data: KLAS_CIFP,
  name: 'Harry Reid Intl',
  city: 'Las Vegas',
  boundary: { halfWidth: 36, halfHeight: 26 },
  preferredRunways: ['01R', '26L', '01L', '26R', '19L', '19R', '08L', '08R'],
  fleet: { B738: 28, B739: 4, A320: 10, A20N: 12, A321: 8, A21N: 6, E75L: 6, CRJ9: 2, B789: 2, A333: 1, B77W: 1 },
  airlines: ['SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'NKS', 'NKS', 'FFT', 'FFT', 'AAL', 'DAL', 'UAL', 'ASA', 'ACA', 'BAW', 'VIR'],
});

export const KLAS = KLAS_BUILD.airport;
