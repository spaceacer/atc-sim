// Navigation database: real-world navigation data by country, and the
// airspace builder that gives each airport its fixes and gates.

export * from './types.js';
export { parseAipCoord, distanceNm, bearingDeg } from './coords.js';
export { DATASETS, allPoints, airwayIndex, datasetsCovering } from './registry.js';
export { validateDataset, DUPLICATE_NM, type Issue } from './validate.js';
export { buildAirspaceNav, gateOnBoundary, type AirspaceNav, type AirspaceNavOptions } from './airspace.js';
