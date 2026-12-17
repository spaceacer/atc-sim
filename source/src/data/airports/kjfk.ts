// John F Kennedy Intl (KJFK), New York. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/kjfk.ts and procedures/build.ts); nothing
// here is navigation data. Departures on 31L with arrivals on 31R is a common configuration.
// Fleet and airline shares are indicative, not published data.

import { KJFK_CIFP } from '../procedures/faa/kjfk.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KJFK_BUILD = buildProcedureAirport({
  data: KJFK_CIFP,
  name: 'John F Kennedy Intl',
  city: 'New York',
  boundary: { halfWidth: 36, halfHeight: 26 },
  preferredRunways: ['31L', '22R', '31R', '22L', '04L', '04R', '13L', '13R'],
  fleet: { A320: 10, A20N: 8, A321: 10, A21N: 6, B739: 6, B738: 4, E75L: 10, CRJ9: 6, B77W: 12, B789: 6, B788: 4, A333: 6, A359: 8 },
  airlines: ['JBU', 'JBU', 'JBU', 'JBU', 'DAL', 'DAL', 'DAL', 'AAL', 'AAL', 'BAW', 'VIR', 'AFR', 'DLH', 'UAE', 'QTR', 'SIA', 'JAL', 'KAL', 'ELY'],
});

export const KJFK = KJFK_BUILD.airport;
