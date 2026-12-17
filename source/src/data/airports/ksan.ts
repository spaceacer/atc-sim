// San Diego Intl (KSAN), San Diego. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/ksan.ts and procedures/build.ts); nothing
// here is navigation data. Runway 27 is used most of the time. No heavies: at 9,401 ft the runway is shorter than the simulator's widebodies need at maximum weight.
// Fleet and airline shares are indicative, not published data.

import { KSAN_CIFP } from '../procedures/faa/ksan.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KSAN_BUILD = buildProcedureAirport({
  data: KSAN_CIFP,
  name: 'San Diego Intl',
  city: 'San Diego',
  boundary: { halfWidth: 32, halfHeight: 21 },
  preferredRunways: ['27', '09'],
  fleet: { B738: 34, B739: 8, A320: 12, A20N: 8, A321: 8, A21N: 4, E75L: 14, CRJ9: 2 },
  airlines: ['SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'SWA', 'ASA', 'ASA', 'AAL', 'DAL', 'UAL', 'JBU', 'SKW', 'ACA'],
});

export const KSAN = KSAN_BUILD.airport;
