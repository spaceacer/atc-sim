// Bengaluru, Kempegowda International Airport (VOBL / BLR). Approach radar only.
//
// Runway geometry is real: threshold coordinates from airportguide.com (the
// same source as Mumbai), cross-checked with SkyVector: two parallel runways,
// 09L/27R (north) and 09R/27L (south), each 4,000 m x 45 m, about 1.9 km
// apart. Field elevation 3,000 ft. ILS on all four ends (CAT III on both runways).
// Displaced thresholds are ignored; runway ends are used as thresholds.
//
// The runways are far enough apart for independent parallel approaches
// (ICAO Doc 4444 6.7.3, at least 1,035 m), so two aircraft established on
// the two localizers need no separation from each other.
//
// Fixes are NOT real navigation data. Interior fixes sit over real towns
// (Doddaballapur, Chikkaballapur, Hoskote, Yelahanka, Nelamangala, Kolar);
// exit fixes are invented names in the real directions of the main routes.
// Runway exits are PLACEHOLDERS (names and positions estimated) until the
// AIP aerodrome chart (AD 2 VOBL) is available.

import type { Airport, RunwayExit } from '../../engine/types.js';
import { fixAt, runwayPair, type LatLon } from '../geo.js';

const ARP: LatLon = { lat: 13.1979, lon: 77.706299 };

const [r09L, r27R] = runwayPair(ARP, '09L', { lat: 13.207164, lon: 77.686073 }, '27R', { lat: 13.206847, lon: 77.722969 });
const [r09R, r27L] = runwayPair(ARP, '09R', { lat: 13.189734, lon: 77.68998 }, '27L', { lat: 13.189414, lon: 77.726875 });

/** Placeholder exits for a 4,000 m runway: right-angle exits early and at the end, rapid exits in the middle. */
function exits(prefix: string): RunwayExit[] {
  return [
    { name: `${prefix}2`, distM: 1300 },
    { name: `${prefix}3`, distM: 1900, rapid: true },
    { name: `${prefix}4`, distM: 2400, rapid: true },
    { name: `${prefix}5`, distM: 2900, rapid: true },
    { name: `${prefix}6`, distM: 3400 },
    { name: `${prefix}7`, distM: 3950 },
  ];
}
r09L.exits = exits('A');
r27R.exits = exits('B');
r09R.exits = exits('C');
r27L.exits = exits('D');

const HALF_WIDTH = 32;
const HALF_HEIGHT = 21;

export const VOBL: Airport = {
  icao: 'VOBL',
  name: 'Kempegowda Intl',
  city: 'Bengaluru',
  elevation: 3000,
  boundary: { halfWidth: HALF_WIDTH, halfHeight: HALF_HEIGHT },
  displayRunwayWidth: 0.28,
  runways: [r09L, r27R, r09R, r27L],
  // Departures from the south runway, as in segregated operations (arrivals on the north one).
  preferredRunways: ['27L', '09R', '27R', '09L'],
  // Indicative share of movements (IndiGo and Air India groups dominate; Akasa 737 MAX
  // flown as the 737-800 here; ATR 72s on regional routes; some Gulf and long-haul widebodies).
  fleet: {
    A20N: 34, A21N: 12, A320: 6, A321: 3, B738: 14, B739: 1, AT76: 12, DH8D: 2, E75L: 1, CRJ9: 1,
    B77W: 3, B788: 4, B789: 3, A333: 1, A359: 3,
  },
  airlines: ['IGO', 'IGO', 'IGO', 'IGO', 'AIC', 'AIC', 'AXB', 'AKJ', 'AKJ', 'SEJ', 'UAE', 'QTR', 'ETD', 'SIA', 'BAW', 'DLH', 'AFR'],
  fixes: [
    // Interior fixes over real towns.
    fixAt(ARP, 'DODBL', { lat: 13.2924, lon: 77.5385 }), // Doddaballapur
    fixAt(ARP, 'CHKBL', { lat: 13.4355, lon: 77.7315 }), // Chikkaballapur
    fixAt(ARP, 'HOSKT', { lat: 13.0707, lon: 77.7982 }), // Hoskote
    fixAt(ARP, 'YLHKA', { lat: 13.1007, lon: 77.5963 }), // Yelahanka
    fixAt(ARP, 'NLMGL', { lat: 13.0977, lon: 77.3934 }), // Nelamangala
    fixAt(ARP, 'KOLAR', { lat: 13.1362, lon: 78.1292 }), // Kolar
    // Exit fixes on the boundary (invented names, real directions).
    { name: 'HYDRA', x: 6, y: HALF_HEIGHT, kind: 'exit' }, // north: Hyderabad, Delhi
    { name: 'PUTAP', x: 26, y: HALF_HEIGHT, kind: 'exit' }, // northeast: Kolkata
    { name: 'CHENA', x: HALF_WIDTH, y: -6, kind: 'exit' }, // east: Chennai, Southeast Asia
    { name: 'HOSUR', x: 10, y: -HALF_HEIGHT, kind: 'exit' }, // south: Kochi, Sri Lanka
    { name: 'MYSRU', x: -18, y: -HALF_HEIGHT, kind: 'exit' }, // southwest: Mysuru
    { name: 'MANGL', x: -HALF_WIDTH, y: -2, kind: 'exit' }, // west: Mangaluru, the Gulf
    { name: 'TUMKR', x: -HALF_WIDTH, y: 14, kind: 'exit' }, // northwest: Mumbai, Europe
  ],
};
