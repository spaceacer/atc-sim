// Kempegowda International Airport, Bengaluru (VOBL): values transcribed from the AIP India
// (Airports Authority of India), kept exactly as printed. Everything here is official; the
// other VOBL files say where they had to use anything else.
//
// AIP-AD2: eAIP AD 2 VOBL (archive issue effective 06 Aug 2026), AD 2.9, AD 2.12, AD 2.13,
//          AD 2.20 and AD 2.23 (holding positions, intersections, preferred exits, TORA).
// AIP-ADC: Aerodrome chart AD 2 VOBL 1-101, AMDT 06/2025 (27 Nov 2025): runway table.
// AIP-PDC: Aircraft parking/docking chart AD 2 VOBL 1-301, AMDT 06/2024: apron and stand ranges.

/** Aerodrome reference point (AIP-ADC). */
export const ARP = { lat: "13°11'56\"N", lon: "077°42'20\"E" };
export const ELEVATION_FT = 3003;

/** Runway thresholds (AIP-ADC runway table): designator, true bearing, lat, lon, THR elevation ft. */
export const THRESHOLDS: Record<string, { bearing: number; lat: string; lon: string; elevFt: number }> = {
  '09L': { bearing: 92, lat: "13°12'25.79\"N", lon: "077°41'09.86\"E", elevFt: 3003 },
  '27R': { bearing: 272, lat: "13°12'24.65\"N", lon: "077°43'22.69\"E", elevFt: 2919 },
  '09R': { bearing: 92, lat: "13°11'23.04\"N", lon: "077°41'23.92\"E", elevFt: 2973 },
  '27L': { bearing: 272, lat: "13°11'21.89\"N", lon: "077°43'36.74\"E", elevFt: 2964 },
};

/** Both runways 4,000 m x 45 m; TORA, TODA, ASDA and LDA 4,000 m on every end (AIP-AD2 2.12, 2.13). */
export const RUNWAY_LENGTH_M = 4000;
export const RUNWAY_WIDTH_M = 45;

/** Runway holding positions (AIP-AD2 2.23): name -> [lat, lon]. A3 does not exist. */
export const HOLDING_POSITIONS: Record<string, { runway: '09L/27R' | '09R/27L'; lat: string; lon: string }> = {
  A1: { runway: '09L/27R', lat: '131221.08N', lon: '0774322.22E' },
  A2: { runway: '09L/27R', lat: '131221.11N', lon: '0774319.20E' },
  A4: { runway: '09L/27R', lat: '131221.50N', lon: '0774242.44E' },
  A5: { runway: '09L/27R', lat: '131221.20N', lon: '0774238.78E' },
  A6: { runway: '09L/27R', lat: '131221.31N', lon: '0774222.63E' },
  A7: { runway: '09L/27R', lat: '131221.42N', lon: '0774209.86E' },
  A8: { runway: '09L/27R', lat: '131221.52N', lon: '0774157.91E' },
  A9: { runway: '09L/27R', lat: '131221.68N', lon: '0774139.66E' },
  A10: { runway: '09L/27R', lat: '131222.04N', lon: '0774131.41E' },
  A11: { runway: '09L/27R', lat: '131222.22N', lon: '0774110.24E' },
  H1: { runway: '09R/27L', lat: '131125.41N', lon: '0774336.36E' },
  H2: { runway: '09R/27L', lat: '131125.42N', lon: '0774333.33E' },
  H3: { runway: '09R/27L', lat: '131125.60N', lon: '0774312.58E' },
  H4: { runway: '09R/27L', lat: '131126.13N', lon: '0774253.71E' },
  H5: { runway: '09R/27L', lat: '131126.27N', lon: '0774236.78E' },
  H6: { runway: '09R/27L', lat: '131126.39N', lon: '0774223.95E' },
  H7: { runway: '09R/27L', lat: '131126.54N', lon: '0774207.00E' },
  H8: { runway: '09R/27L', lat: '131126.35N', lon: '0774145.53E' },
  H9: { runway: '09R/27L', lat: '131126.50N', lon: '0774127.39E' },
  H10: { runway: '09R/27L', lat: '131126.53N', lon: '0774124.37E' },
};

/** Runway / taxiway intersections of 09R/27L (AIP-AD2 2.23; the table as available ends at H5). */
export const INTERSECTIONS: Record<string, { lat: string; lon: string }> = {
  H1: { lat: '131121.89N', lon: '0774336.33E' },
  H2: { lat: '131121.92N', lon: '0774333.30E' },
  H3: { lat: '131122.10N', lon: '0774312.55E' },
  H4: { lat: '131122.32N', lon: '0774246.85E' },
  H5: { lat: '131122.47N', lon: '0774229.91E' },
};

/** Taxiways of AD 2.23 (43; all 23 m wide except B3, 15 m). */
export const TAXIWAYS = [
  'A', 'A1', 'A2', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11',
  'B', 'B1', 'B2', 'B3', 'B4', 'B6', 'D', 'F', 'G', 'G1', 'G4',
  'H', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10',
  'K', 'M', 'N', 'N1', 'N2', 'P', 'P1', 'Q', 'R', 'S',
];

/** Apron taxilanes (AIP-PDC wingspan notes and AIP-AD2 2.9 taxilane lighting). */
export const TAXILANES = ['L1', 'L2', 'L3', 'L4', 'L5', 'B1', 'B2', 'C', 'D', 'M', 'N', 'N1'];

/** Take-off run available from taxiways, m (AIP-AD2 2.23 table 5.4). */
export const TORA_FROM: Record<string, Record<string, number>> = {
  '09L': { A11: 4000, A10: 3350 },
  '27R': { A1: 4000, A2: 3896, A4: 2700 },
  '09R': { H10: 4000, H9: 3896, H8: 3364 },
  '27L': { H1: 4000, H2: 3896, H3: 3287 },
};

/**
 * Preferred rapid exits by aerodrome code (AIP-AD2 2.23 tables 5.3.1 and 5.3.2), with the
 * distance from the threshold to the start of the turn-off curve, m.
 */
export const PREFERRED_EXITS: Record<string, { codes: string; exit: string; distM: number }[]> = {
  '09R': [{ codes: 'ABC', exit: 'H5', distM: 1840 }, { codes: 'DEF', exit: 'H4', distM: 2350 }],
  '27L': [{ codes: 'ABC', exit: 'H6', distM: 1840 }, { codes: 'DEF', exit: 'H7', distM: 2350 }],
  '09L': [{ codes: 'ABC', exit: 'A6', distM: 1840 }, { codes: 'DEF', exit: 'A5', distM: 2475 }],
  '27R': [{ codes: 'ABC', exit: 'A7', distM: 1840 }, { codes: 'DEF', exit: 'A8', distM: 2346 }],
};

/**
 * Runway modes (AIP-AD2 2.20): 27 segregated, 27L arrivals and 27R departures; 09 segregated,
 * 09L arrivals and 09R departures; 09 dependent, 09R arrivals and 09L departures; single
 * runway 09R/27L or 09L/27R, arrivals and departures on one runway.
 */
export const RUNWAY_MODES = [
  { id: '27SEG', label: '27 segregated', arrival: '27L', departure: '27R' },
  { id: '09SEG', label: '09 segregated', arrival: '09L', departure: '09R' },
  { id: '09DEP', label: '09 dependent', arrival: '09R', departure: '09L' },
  { id: '27L', label: 'Single runway 27L', arrival: '27L', departure: '27L' },
  { id: '09R', label: 'Single runway 09R', arrival: '09R', departure: '09R' },
  { id: '27R', label: 'Single runway 27R', arrival: '27R', departure: '27R' },
  { id: '09L', label: 'Single runway 09L', arrival: '09L', departure: '09L' },
];

/** Stand ranges per apron (AIP-PDC). */
export const APRONS: Record<string, string> = {
  'Apron 1': '33A-49, 501-510, 51W-65',
  'Apron 2': 'V68-32, 66-93, 69A-86A',
  'Apron 3': '94-106, V55-V63',
  'Apron 4': '107-123, V36-V54',
};
