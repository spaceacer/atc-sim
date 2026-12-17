// Maps (airports) and traffic presets. Add a map by writing an Airport file
// under airports/ and listing it in MAPS. An airport with published procedure
// data needs only a short configuration: see airports/ksfo.ts and procedures/build.ts.

import type { Airport, Scenario, ScenarioOptions, TrafficProfile, WeatherProfile } from '../engine/types.js';
import { VABB } from './airports/vabb.js';
import { VOBL } from './airports/vobl.js';
import { XDEM } from './airports/xdem.js';
// Airports built from published procedure data (FAA CIFP), approach radar only.
import { KATL } from './airports/katl.js';
import { KDEN } from './airports/kden.js';
import { KJFK } from './airports/kjfk.js';
import { KSFO } from './airports/ksfo.js';
import { KLAX } from './airports/klax.js';
import { KBOS } from './airports/kbos.js';
import { KSEA } from './airports/ksea.js';
import { KLAS } from './airports/klas.js';
import { KLGA } from './airports/klga.js';
import { KDCA } from './airports/kdca.js';
import { PHNL } from './airports/phnl.js';
import { KSAN } from './airports/ksan.js';
import { KEGE } from './airports/kege.js';
import { TJSJ } from './airports/tjsj.js';
import { PANC } from './airports/panc.js';

export type Mode = 'approach' | 'ground';

export interface MapInfo {
  id: string;
  label: string;
  airport: Airport;
  /** Code shown on the main menu (the practice field is XGND in both modes). */
  code: string;
  /** One line for the main menu. */
  blurb: string;
  /** Modes this airport offers; the ground mode needs a ground layout. */
  modes: readonly Mode[];
  /** Group heading on the main menu. */
  region?: string;
}

export const MAPS: readonly MapInfo[] = [
  {
    id: 'vabb',
    label: 'Mumbai CSMIA',
    airport: VABB,
    code: 'VABB',
    blurb: 'Two crossing runways, 09/27 and 14/32. Busy mixed traffic.',
    modes: ['approach', 'ground'],
    region: 'India',
  },
  {
    id: 'vobl',
    label: 'Bengaluru Kempegowda',
    airport: VOBL,
    code: 'VOBL',
    blurb: 'Two parallel runways, 09L/27R and 09R/27L. High field, 3,000 ft.',
    modes: ['approach'],
    region: 'India',
  },
  {
    id: 'xdem',
    label: 'Practice field',
    airport: XDEM,
    code: 'XGND',
    blurb: 'One runway, 09/27. Quiet airspace to learn the controls.',
    modes: ['approach', 'ground'],
    region: 'Practice',
  },
  {
    id: 'katl',
    label: 'Atlanta Hartsfield-Jackson',
    airport: KATL,
    code: 'KATL',
    blurb: "Five parallel runways. The world's busiest airport, RNAV arrivals and departures.",
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'kden',
    label: 'Denver Intl',
    airport: KDEN,
    code: 'KDEN',
    blurb: 'Six runways in a pinwheel at 5,434 ft. Arrivals from every corner.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'kjfk',
    label: 'New York JFK',
    airport: KJFK,
    code: 'KJFK',
    blurb: 'Two pairs of parallels crossing each other. Long-haul heavies, vector departures.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'ksfo',
    label: 'San Francisco Intl',
    airport: KSFO,
    code: 'KSFO',
    blurb: 'Close parallels 28L/28R crossed by 01/19. Over-water approaches.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'klax',
    label: 'Los Angeles Intl',
    airport: KLAX,
    code: 'KLAX',
    blurb: 'Four parallel runways in two pairs. Westerly flow, dense RNAV procedures.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'kbos',
    label: 'Boston Logan',
    airport: KBOS,
    code: 'KBOS',
    blurb: 'Six runways at many angles, surrounded by water.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'ksea',
    label: 'Seattle-Tacoma Intl',
    airport: KSEA,
    code: 'KSEA',
    blurb: 'Three close parallel runways, north or south flow.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'klas',
    label: 'Las Vegas Harry Reid Intl',
    airport: KLAS,
    code: 'KLAS',
    blurb: 'Two pairs of parallels that cross. Desert field at 2,183 ft.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'klga',
    label: 'New York LaGuardia',
    airport: KLGA,
    code: 'KLGA',
    blurb: 'Two crossing 7,000 ft runways. Tight airspace, short-haul traffic.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'kdca',
    label: 'Washington Reagan National',
    airport: KDCA,
    code: 'KDCA',
    blurb: 'Short crossing runways beside the Potomac.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'phnl',
    label: 'Honolulu Daniel K. Inouye',
    airport: PHNL,
    code: 'PHNL',
    blurb: 'Reef runway 08R/26L, parallels and a crossing pair. Mid-Pacific.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'ksan',
    label: 'San Diego Intl',
    airport: KSAN,
    code: 'KSAN',
    blurb: 'One runway, 09/27: the busiest single runway in the US.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'kege',
    label: 'Eagle County (Vail)',
    airport: KEGE,
    code: 'KEGE',
    blurb: 'One runway in a mountain valley at 6,547 ft. Ski traffic, one ILS.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'tjsj',
    label: 'San Juan Luis Munoz Marin',
    airport: TJSJ,
    code: 'TJSJ',
    blurb: 'Caribbean gateway: runway 08/26 and a short parallel 10/28.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
  {
    id: 'panc',
    label: 'Anchorage Ted Stevens',
    airport: PANC,
    code: 'PANC',
    blurb: 'Cargo hub: two parallel pairs and a crossing runway 15/33.',
    modes: ['approach'],
    region: 'United States · FAA published procedures',
  },
];

export const DEFAULT_MAP = 'vabb';

export function findMap(id: string | null | undefined): MapInfo {
  return MAPS.find((m) => m.id === id?.toLowerCase()) ?? MAPS.find((m) => m.id === DEFAULT_MAP) ?? MAPS[0];
}

export interface TrafficLevel {
  id: string;
  label: string;
  profile: TrafficProfile;
}

/** Default playable traffic: an arrival every 60-120 s and a departure every 90-180 s. */
export const TRAFFIC_NORMAL: TrafficProfile = {
  arrivals: { minIntervalSec: 60, maxIntervalSec: 120, firstSec: 2 },
  departures: { minIntervalSec: 90, maxIntervalSec: 180, firstSec: 20 },
};

export const TRAFFIC_LEVELS: readonly TrafficLevel[] = [
  {
    id: 'light',
    label: 'Light',
    profile: {
      arrivals: { minIntervalSec: 120, maxIntervalSec: 200, firstSec: 2 },
      departures: { minIntervalSec: 150, maxIntervalSec: 260, firstSec: 30 },
    },
  },
  { id: 'normal', label: 'Normal', profile: TRAFFIC_NORMAL },
  {
    id: 'busy',
    label: 'Busy',
    profile: {
      arrivals: { minIntervalSec: 40, maxIntervalSec: 75, firstSec: 2 },
      departures: { minIntervalSec: 60, maxIntervalSec: 110, firstSec: 15 },
    },
  },
];

export const DEFAULT_TRAFFIC = 'normal';

export function findTraffic(id: string | null | undefined): TrafficLevel {
  return (
    TRAFFIC_LEVELS.find((t) => t.id === id?.toLowerCase()) ??
    TRAFFIC_LEVELS.find((t) => t.id === DEFAULT_TRAFFIC) ??
    TRAFFIC_LEVELS[0]
  );
}

export const WEATHER_VARIABLE: WeatherProfile = { variable: true };

export function makeScenario(
  seed: number,
  mapId: string = DEFAULT_MAP,
  traffic: TrafficProfile = TRAFFIC_NORMAL,
  weather: WeatherProfile = WEATHER_VARIABLE,
  options?: ScenarioOptions,
): Scenario {
  const scenario: Scenario = { seed, airport: findMap(mapId).airport, traffic, weather };
  if (options) scenario.options = options;
  return scenario;
}
