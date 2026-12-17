// LaGuardia (KLGA), New York. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/klga.ts and procedures/build.ts); nothing
// here is navigation data. Arrivals on 22 with departures on 13 is a common configuration. The runways are short for the simulator's 737 and A321 at maximum weight, so the fleet is A320s and regional jets.
// Fleet and airline shares are indicative, not published data.

import { KLGA_CIFP } from '../procedures/faa/klga.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KLGA_BUILD = buildProcedureAirport({
  data: KLGA_CIFP,
  name: 'LaGuardia',
  city: 'New York',
  boundary: { halfWidth: 36, halfHeight: 26 },
  preferredRunways: ['13', '31', '22', '04'],
  fleet: { A320: 20, A20N: 10, E75L: 26, CRJ9: 24, DH8D: 2 },
  airlines: ['DAL', 'DAL', 'DAL', 'DAL', 'DAL', 'AAL', 'AAL', 'AAL', 'AAL', 'UAL', 'JBU', 'SWA', 'ACA', 'NKS'],
});

export const KLGA = KLGA_BUILD.airport;
