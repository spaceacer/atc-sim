// Coordinates as printed in an AIP: DDMMSS[.ss]N DDDMMSS[.ss]E.

const RE = /^(\d{2})(\d{2})(\d{2}(?:\.\d+)?)([NS])\s+(\d{3})(\d{2})(\d{2}(?:\.\d+)?)([EW])$/;

/** Parse "185502N 0732525E" or "190511.19N 0725227.12E" to decimal degrees; null if malformed. */
export function parseAipCoord(text: string): { lat: number; lon: number } | null {
  const m = RE.exec(text.trim());
  if (!m) return null;
  const [, la, lam, las, ns, lo, lom, los, ew] = m;
  if (+lam >= 60 || +las >= 60 || +lom >= 60 || +los >= 60) return null;
  const lat = (+la + +lam / 60 + +las / 3600) * (ns === 'S' ? -1 : 1);
  const lon = (+lo + +lom / 60 + +los / 3600) * (ew === 'W' ? -1 : 1);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

/** Great-circle distance, nm. */
export function distanceNm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial great-circle bearing from a to b, degrees true (0-360). */
export function bearingDeg(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}
