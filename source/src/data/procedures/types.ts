// Published terminal procedures (SIDs, STARs, instrument approaches, holds),
// as coded by the issuing authority.
//
// Two layers:
//  - CifpAirport: one airport's data exactly as the source codes it (ARINC 424
//    records: runways, localizers, the points the procedures use, and each
//    procedure segment with its legs in published order). Written by
//    tools/cifp-extract.ts into src/data/procedures/faa/<icao>.ts; never edited
//    by hand, so a new AIRAC cycle is one command.
//  - build.ts turns that into the simulator's Airport: runways in the flat nm
//    plane, the real fixes inside the airspace, procedure variants joined up
//    (transition + common route + runway transition) and where each one
//    crosses the airspace boundary, and the published holds.
//
// Everything in a CifpAirport is published data. Points the simulator makes up
// (exit gates on the boundary, placeholder runway exits) are created by
// build.ts and are marked 'generated' on the Airport, never stored here.

/** Where the data comes from and its currency. */
export interface ProcedureSource {
  authority: string;
  title: string;
  url: string;
  /** AIRAC cycle, e.g. "2612". */
  cycle: string;
  /** First and last day the cycle is effective, ISO yyyy-mm-dd. */
  effective: string;
  expires: string;
  /** When the file was downloaded and read. */
  retrieved: string;
  notes?: string;
}

export type PointKind = 'waypoint' | 'vor' | 'ndb' | 'dme';

/** A published point a procedure uses: terminal or en-route waypoint, VOR, NDB. */
export interface CifpPoint {
  ident: string;
  kind: PointKind;
  /** Coordinates exactly as coded, e.g. "N37363403 W122225483" (DDMMSSss, DDDMMSSss). */
  coord: string;
  lat: number;
  lon: number;
  /** ARINC 424 section of the record (PC terminal waypoint, EA en-route waypoint, D VHF navaid, DB NDB, PN terminal NDB). */
  section: string;
  /** ICAO region code, e.g. "K2". */
  region: string;
}

export interface CifpRunway {
  id: string; // "28L"
  /** Landing threshold (ARINC 424 runway record), as coded. */
  coord: string;
  lat: number;
  lon: number;
  lengthFt: number;
  widthFt: number;
  /** Magnetic bearing, degrees. */
  magBearing: number;
  thresholdElevationFt: number;
  /** Landing threshold displaced this far from the runway end, ft. */
  displacedFt: number;
  /** Localizer / GLS serving the runway, if any. */
  ils?: { ident: string; category: string; locMagBearing: number; gsAngle?: number };
}

export type AltitudeDescriptor = 'at' | 'atOrAbove' | 'atOrBelow' | 'between';

/** One leg of a procedure, in published order. */
export interface CifpLeg {
  /** ARINC 424 path and terminator, e.g. "IF", "TF", "CF", "DF", "VA", "VM", "HM". */
  pt: string;
  /** Fix the leg ends at (or starts from, for FA/FM legs). Runway thresholds appear as "RW28L". */
  fix?: string;
  /** Role of the fix in an approach, from the waypoint description code. */
  role?: 'IAF' | 'IF' | 'FAF' | 'FACF' | 'MAP' | 'HOLD';
  /** Fly-over (not fly-by) fix. */
  flyover?: boolean;
  /** Published turn direction for the leg (or the hold). */
  turn?: 'L' | 'R';
  /** Magnetic course or heading of the leg, degrees. */
  courseMag?: number;
  /** Leg length, nm, or hold leg length. */
  distNm?: number;
  /** Hold leg time, minutes. */
  holdMin?: number;
  /** Altitude restriction: ft (ft2 the lower limit of 'between'), as published. */
  alt?: { kind: AltitudeDescriptor; ft: number; ft2?: number; code: string };
  /** Speed restriction, kt. */
  speed?: { kind: 'at' | 'atOrBelow' | 'atOrAbove'; kt: number };
  /** First leg of the missed approach. */
  missedStart?: boolean;
}

/** A procedure segment exactly as coded: an en-route transition, a common route or a runway transition (or an approach transition / final). */
export interface CifpSegment {
  kind: 'SID' | 'STAR' | 'APPROACH';
  ident: string; // "SERFR4", "I28L"
  /** ARINC 424 route type code (e.g. STAR 1/4 en-route transition, 2/5 common, 3/6 runway transition). */
  routeType: string;
  /** Transition identifier: an en-route fix, "RW28B", "ALL", or blank for the common route / final approach. */
  transition: string;
  legs: CifpLeg[];
}

export interface CifpAirport {
  icao: string;
  name: string;
  source: ProcedureSource;
  arp: { coord: string; lat: number; lon: number };
  elevationFt: number;
  /** Magnetic variation, degrees, east positive. */
  magVar: number;
  transitionAltitudeFt?: number;
  runways: CifpRunway[];
  /** Every point the procedures use, by ident. */
  points: Record<string, CifpPoint>;
  segments: CifpSegment[];
}
