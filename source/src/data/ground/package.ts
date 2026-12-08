// The standard airport package for the ground mode. Each airport is described in five
// parts kept apart, and assembled here into the engine's GroundAirport:
//
//   1. geometry    reference point, map extent, runway pavement and markings, buildings
//   2. network     taxi graph: nodes and named edges (taxiways, taxilanes, connectors)
//   3. runways     runway ends: thresholds, full-length holding points, line-up nodes
//   4. stands      parking stands, their push-back points, and who parks where
//   5. procedures  runway modes, declared distances, preferred exits, hot spots, taxi routes
//
// plus the traffic mix and the sources every value came from. The simulation reads only
// the assembled GroundAirport, so a new airport is new data, never new engine code.
// See docs/ADDING_AN_AIRPORT.md.

import type { GEdge, GNode, GroundAirport, GroundProcedures, GroundRunwayEnd, RunwayDrawing, Stand } from '../../engine/ground/types.js';
import type { LatLon } from '../geo.js';

export interface SourceRef {
  /** Short id used in notes, e.g. "AIP-AD2". */
  id: string;
  title: string;
  /** Amendment / AIRAC cycle and effective date, as printed. */
  edition?: string;
  url?: string;
  /** What was taken from it. */
  used: string;
}

export interface AirportGeometry {
  /** Geographic origin of the ground metres (x east, y north). */
  ref: LatLon;
  elevationFt: number;
  halfWidth: number;
  halfHeight: number;
  centerX?: number;
  centerY?: number;
  /** Runway width drawn, m. */
  runwayWidth: number;
  runwayMarks?: RunwayDrawing[];
  buildings?: { name?: string; pts: number[] }[];
}

export interface TaxiNetwork {
  nodes: GNode[];
  edges: GEdge[];
}

export interface StandData {
  stands: Stand[];
  /** Types that use particular stands (instead of the airport fleet). */
  standFleets?: Record<string, Record<string, number>>;
}

export interface TrafficMix {
  airlines: string[];
  cargoAirlines: string[];
  fleet: Record<string, number>;
  cargoFleet: Record<string, number>;
}

export interface GroundAirportPackage {
  icao: string;
  name: string;
  sources: SourceRef[];
  /** What is uncertain, inferred or missing, in plain words. Shown in the docs and tests. */
  notes: string[];
  geometry: AirportGeometry;
  network: TaxiNetwork;
  runways: GroundRunwayEnd[];
  stands: StandData;
  procedures: GroundProcedures;
  traffic: TrafficMix;
}

/** The engine's view of a package. */
export function assembleGroundAirport(pkg: GroundAirportPackage): GroundAirport {
  const g = pkg.geometry;
  return {
    icao: pkg.icao,
    name: pkg.name,
    elevation: g.elevationFt,
    halfWidth: g.halfWidth,
    halfHeight: g.halfHeight,
    centerX: g.centerX,
    centerY: g.centerY,
    runwayWidth: g.runwayWidth,
    geoRef: g.ref,
    nodes: pkg.network.nodes,
    edges: pkg.network.edges,
    stands: pkg.stands.stands,
    standFleets: pkg.stands.standFleets,
    runways: pkg.runways,
    airlines: pkg.traffic.airlines,
    cargoAirlines: pkg.traffic.cargoAirlines,
    fleet: pkg.traffic.fleet,
    cargoFleet: pkg.traffic.cargoFleet,
    runwayMarks: g.runwayMarks,
    buildings: g.buildings,
    procedures: pkg.procedures,
  };
}
