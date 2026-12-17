// General Edward Lawrence Logan Intl (KBOS), Boston. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/kbos.ts and procedures/build.ts); nothing
// here is navigation data. A common south-west configuration: arrivals 27 and 22L, departures 22R. Runways 15L/33R (2,557 ft) are left out.
// Fleet and airline shares are indicative, not published data.

import { KBOS_CIFP } from '../procedures/faa/kbos.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const KBOS_BUILD = buildProcedureAirport({
  data: KBOS_CIFP,
  name: 'General Edward Lawrence Logan Intl',
  city: 'Boston',
  boundary: { halfWidth: 36, halfHeight: 26 },
  preferredRunways: ['22R', '27', '22L', '04R', '04L', '09', '33L', '15R', '32', '14'],
  fleet: { A320: 12, A20N: 8, A321: 10, A21N: 6, B739: 8, B738: 6, E75L: 16, CRJ9: 8, B77W: 4, B789: 4, B788: 4, A333: 6, A359: 4 },
  airlines: ['JBU', 'JBU', 'JBU', 'JBU', 'DAL', 'DAL', 'AAL', 'AAL', 'UAL', 'SWA', 'ASA', 'BAW', 'VIR', 'AER', 'DLH', 'AFR', 'KLM'],
});

export const KBOS = KBOS_BUILD.airport;
