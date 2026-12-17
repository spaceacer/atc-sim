// Luis Munoz Marin Intl (TJSJ), San Juan. Approach radar only.
//
// Runways, fixes, SIDs, STARs, approaches and holds are the FAA's published
// data (CIFP, see procedures/faa/tjsj.ts and procedures/build.ts); nothing
// here is navigation data. Easterly trade winds: runway 08 almost always.
// Fleet and airline shares are indicative, not published data.

import { TJSJ_CIFP } from '../procedures/faa/tjsj.js';
import { buildProcedureAirport } from '../procedures/build.js';

export const TJSJ_BUILD = buildProcedureAirport({
  data: TJSJ_CIFP,
  name: 'Luis Munoz Marin Intl',
  city: 'San Juan',
  boundary: { halfWidth: 32, halfHeight: 21 },
  preferredRunways: ['08', '10', '26', '28'],
  fleet: { A320: 16, A20N: 10, A321: 14, A21N: 10, B738: 22, B739: 6, E75L: 6, AT76: 6, A333: 2 },
  airlines: ['JBU', 'JBU', 'JBU', 'JBU', 'SWA', 'SWA', 'SWA', 'AAL', 'AAL', 'UAL', 'DAL', 'NKS', 'FFT', 'IBE'],
});

export const TJSJ = TJSJ_BUILD.airport;
