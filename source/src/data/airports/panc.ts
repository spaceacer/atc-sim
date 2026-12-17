// Ted Stevens Anchorage Intl (PANC), Anchorage. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/panc.ts and procedures/build.ts); nothing
// here is navigation data. Departures on 07R and 15, arrivals on 07L and 15. Many cargo widebodies (flown as the 777-300ER).
// Fleet and airline shares are indicative, not published data.

import { PANC_CIFP } from '../procedures/faa/panc.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const PANC_BUILD = buildProcedureAirport({
  data: PANC_CIFP,
  name: 'Ted Stevens Anchorage Intl',
  city: 'Anchorage',
  boundary: { halfWidth: 36, halfHeight: 27 },
  preferredRunways: ['07R', '15', '07L', '33', '25L', '25R'],
  fleet: { B77W: 24, B789: 4, A359: 4, A333: 4, B739: 18, B738: 12, A320: 4, E75L: 8, DH8D: 6 },
  airlines: ['FDX', 'FDX', 'UPS', 'UPS', 'CKS', 'ABX', 'KAL', 'CAL', 'EVA', 'CPA', 'ASA', 'ASA', 'ASA', 'DAL', 'UAL'],
});

export const PANC = PANC_BUILD.airport;
