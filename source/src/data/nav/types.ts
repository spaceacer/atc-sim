// Navigation database: the data contracts.
//
// Real-world navigation data is kept in country datasets (one file per
// country, e.g. india.ts), each naming its sources and their currency. The
// simulator never hardcodes which points an airport uses: buildAirspaceNav()
// (airspace.ts) picks them from every registered dataset by geography, so an
// airport added anywhere a dataset covers gets its navigation environment
// automatically. Points made up for the game are never stored here; they stay
// in the airport files, marked 'generated'.

/** Published source of a dataset or a record. */
export interface NavSource {
  id: string; // short key records refer to, e.g. "IN-ENR4.4"
  /** Issuing authority, e.g. "Airports Authority of India (AAI), AIM India". */
  authority: string;
  /** Document and section, e.g. "AIP India, ENR 4.4 Name-code designators for significant points". */
  title: string;
  url: string;
  /** Amendment the data was taken from, e.g. "AIRAC AMDT 11-26". */
  amendment: string;
  /** Effective date of that amendment, ISO yyyy-mm-dd. */
  effective: string;
  /** When the data was read from the source, ISO yyyy-mm-dd. */
  retrieved: string;
  /** How the data was extracted and checked, and any known gaps. */
  notes?: string;
}

export type NavaidType = 'VOR' | 'VOR/DME' | 'DVOR/DME' | 'DME' | 'NDB' | 'TACAN' | 'VORTAC';

export interface Navaid {
  ident: string; // 2-3 letters, e.g. "BBB"
  name: string; // station name, e.g. "MUMBAI"
  type: NavaidType;
  /** Frequency as published: MHz for VOR/DME, kHz for NDB. */
  freq: string;
  /** DME/TACAN channel, e.g. "113X". */
  channel?: string;
  /** Coordinates exactly as printed in the source, e.g. "190511.19N 0725227.12E". */
  coord: string;
  source: string; // NavSource id
  /** Independent sources that agree with the position within 0.5 nm. */
  checkedAgainst?: string[];
}

export type WaypointUsage = 'enroute' | 'terminal' | 'both';

export interface Waypoint {
  ident: string; // five-letter name-code designator (ICAO Annex 11, App 2), e.g. "MUBKU"
  /** Coordinates exactly as printed in the source, e.g. "185502N 0732525E". */
  coord: string;
  /** ATS routes the point is on, as published (withdrawn routes left out). */
  airways: string[];
  usage: WaypointUsage;
  /** Compulsory or on-request reporting point, where the source says so. */
  reporting?: 'compulsory' | 'on-request';
  source: string; // NavSource id
}

/** A published instrument procedure, as the ordered fixes it uses. */
export interface Procedure {
  airport: string; // ICAO, e.g. "VABB"
  kind: 'SID' | 'STAR';
  ident: string; // e.g. "GUDO1A"
  runways: string[]; // runway ends it serves
  /** Fixes in flying order: a SID ends at its en-route fix, a STAR starts at its entry fix. */
  fixes: string[];
  source: string; // NavSource id
}

/** A box where the dataset's extraction is complete (latitude and longitude in degrees, south-west and north-east corners). */
export interface Coverage {
  label: string;
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface NavDataset {
  /** ISO 3166 country code, e.g. "IN". */
  country: string;
  /** Flight information regions covered, e.g. ["VABF", "VOMF"]. */
  firs: string[];
  sources: NavSource[];
  /** Where the data is complete; outside these boxes the dataset may lack points. */
  coverage: Coverage[];
  navaids: Navaid[];
  waypoints: Waypoint[];
  procedures: Procedure[];
  /** Airports whose procedures (SIDs and STARs) are not in the dataset yet, with the reason. */
  pendingProcedures?: { airport: string; reason: string }[];
}

/** One real point from any dataset, with decimal coordinates. */
export interface NavPoint {
  ident: string;
  kind: 'waypoint' | 'vor' | 'ndb' | 'dme';
  lat: number;
  lon: number;
  airways: string[];
  usage: WaypointUsage;
  country: string;
  source: NavSource;
  /** The record, for display and checks. */
  record: Navaid | Waypoint;
}
