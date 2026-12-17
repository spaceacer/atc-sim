// Ronald Reagan Washington National (KDCA), Washington. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/kdca.ts and procedures/build.ts); nothing
// here is navigation data. Runway 01/19 carries almost all traffic. The fleet is A320s and regional jets (the simulator's 737 and A321 need more runway at maximum weight).
// Fleet and airline shares are indicative, not published data.

import { KDCA_CIFP } from '../procedures/faa/kdca.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KDCA_BUILD = buildProcedureAirport({
  data: KDCA_CIFP,
  name: 'Ronald Reagan Washington National',
  city: 'Washington',
  boundary: { halfWidth: 32, halfHeight: 28 },
  preferredRunways: ['01', '19', '33', '15', '04', '22'],
  fleet: { A320: 24, A20N: 6, E75L: 30, CRJ9: 24 },
  airlines: ['AAL', 'AAL', 'AAL', 'AAL', 'AAL', 'AAL', 'DAL', 'DAL', 'UAL', 'JBU', 'SWA', 'ASA'],
});

export const KDCA = KDCA_BUILD.airport;
