// Building blocks for ground layouts from geographic data (the standard airport workflow,
// see docs/ADDING_AN_AIRPORT.md). An airport's files describe its taxi network, holding
// positions, runways and stands in latitude and longitude as published; this turns them
// into the engine's flat metres (x east, y north, origin at the airport's reference point).
//
// Nothing here knows about a particular airport.

import type { EdgeKind, GEdge, GNode, Stand } from '../../engine/ground/types.js';
import type { LatLon } from '../geo.js';

/** Metres per degree on the WGS 84 ellipsoid at a latitude (accurate to well under 1 m over an airport). */
export function metresPerDegree(lat: number): { lat: number; lon: number } {
  const r = (lat * Math.PI) / 180;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * r) + 1.175 * Math.cos(4 * r),
    lon: 111412.84 * Math.cos(r) - 93.5 * Math.cos(3 * r),
  };
}

/** "131125.41N" / "0774336.36E" (AIP coordinate tables) or "13°11'25.41\"N" to decimal degrees. */
export function parseDms(text: string): number {
  const t = text.trim().toUpperCase();
  const hemi = t.slice(-1);
  const sign = hemi === 'S' || hemi === 'W' ? -1 : 1;
  const nums = t.match(/[\d.]+/g) ?? [];
  let d: number, m: number, s: number;
  if (nums.length >= 3) [d, m, s] = nums.slice(0, 3).map(Number);
  else {
    const body = nums[0] ?? '0';
    const deg = /[NS]$/.test(t) ? 2 : 3;
    d = Number(body.slice(0, deg));
    m = Number(body.slice(deg, deg + 2));
    s = Number(body.slice(deg + 2));
  }
  return sign * (d + m / 60 + s / 3600);
}

export function latLon(lat: string, lon: string): LatLon {
  return { lat: parseDms(lat), lon: parseDms(lon) };
}

interface BNode extends GNode {
  lat: number;
  lon: number;
}

interface BEdge extends GEdge {
  oneWay?: boolean;
}

/** Distance from p to segment ab, the foot point and its fraction along ab. */
function foot(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const x = ax + dx * t;
  const y = ay + dy * t;
  return { t, x, y, d: Math.hypot(px - x, py - y) };
}

export class GroundBuilder {
  readonly ref: LatLon;
  private readonly k: { lat: number; lon: number };
  readonly nodes = new Map<string, BNode>();
  edges: BEdge[] = [];
  readonly stands: Stand[] = [];
  /** What the builder had to do to fit the data together, for the airport's notes and tests. */
  readonly log: string[] = [];

  constructor(ref: LatLon) {
    this.ref = ref;
    this.k = metresPerDegree(ref.lat);
  }

  xy(p: LatLon): { x: number; y: number } {
    return { x: round2((p.lon - this.ref.lon) * this.k.lon), y: round2((p.lat - this.ref.lat) * this.k.lat) };
  }

  toLatLon(x: number, y: number): LatLon {
    return { lat: this.ref.lat + y / this.k.lat, lon: this.ref.lon + x / this.k.lon };
  }

  node(id: string, p: LatLon, extra: Partial<GNode> = {}): string {
    const existing = this.nodes.get(id);
    if (existing) {
      Object.assign(existing, extra);
      return id;
    }
    this.nodes.set(id, { id, ...this.xy(p), lat: p.lat, lon: p.lon, ...extra });
    return id;
  }

  nodeAt(id: string, x: number, y: number, extra: Partial<GNode> = {}): string {
    return this.node(id, this.toLatLon(x, y), extra);
  }

  get(id: string): BNode {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`no node ${id}`);
    return n;
  }

  edge(a: string, b: string, name: string, kind: EdgeKind, extra: Partial<BEdge> = {}): void {
    if (a === b) return;
    this.get(a);
    this.get(b);
    this.edges.push({ a, b, name, kind, ...extra });
  }

  edgesOf(id: string): BEdge[] {
    return this.edges.filter((e) => e.a === id || e.b === id);
  }

  /** Nearest edge (passing `filter`) to a point, with the foot point. */
  nearestEdge(x: number, y: number, filter: (e: BEdge) => boolean): { e: BEdge; t: number; x: number; y: number; d: number } | null {
    let best: { e: BEdge; t: number; x: number; y: number; d: number } | null = null;
    for (const e of this.edges) {
      if (!filter(e)) continue;
      const a = this.get(e.a);
      const b = this.get(e.b);
      const f = foot(x, y, a.x, a.y, b.x, b.y);
      if (!best || f.d < best.d) best = { e, ...f };
    }
    return best;
  }

  /**
   * The node on an edge (passing `filter`) nearest a point: an end within `snap` metres of the
   * foot point, otherwise a new node `id` splitting the edge there. Throws if no edge is within
   * `maxDist`, so data that does not fit together is caught when the airport loads.
   */
  splitAt(id: string, x: number, y: number, filter: (e: BEdge) => boolean, opts: { maxDist?: number; snap?: number; extra?: Partial<GNode> } = {}): string {
    const hit = this.nearestEdge(x, y, filter);
    const maxDist = opts.maxDist ?? 25;
    if (!hit || hit.d > maxDist) throw new Error(`${id}: no matching edge within ${maxDist} m (nearest ${hit ? hit.d.toFixed(0) : '-'} m)`);
    const snap = opts.snap ?? 3;
    for (const end of [hit.e.a, hit.e.b]) {
      const n = this.get(end);
      if (Math.hypot(n.x - hit.x, n.y - hit.y) <= snap) {
        if (opts.extra) Object.assign(n, opts.extra);
        return end;
      }
    }
    const nid = this.nodeAt(id, hit.x, hit.y, opts.extra);
    const { e } = hit;
    this.edges = this.edges.filter((x) => x !== e);
    this.edges.push({ ...e, b: nid }, { ...e, a: nid });
    return nid;
  }

  /** Remove a node of degree two, joining its two edges into one (the first edge's name and kind). */
  contract(id: string): void {
    const es = this.edgesOf(id);
    if (es.length !== 2) throw new Error(`contract ${id}: degree ${es.length}`);
    const [p, q] = es;
    const a = p.a === id ? p.b : p.a;
    const b = q.a === id ? q.b : q.a;
    this.edges = this.edges.filter((e) => e !== p && e !== q);
    this.edges.push({ ...p, a, b });
    this.nodes.delete(id);
  }

  /**
   * A runway holding position from its published coordinates, on the named connector between
   * `runway` and the taxiway system. Nodes between the runway and the hold are removed so the
   * hold sits next to its runway node (the engine's rule), and a stop point `clearM` past it
   * is added where an aircraft vacating the runway waits for instructions.
   * Returns [runway node, hold node, clear node].
   */
  holdingPosition(id: string, at: LatLon, runway: string, connector: string, opts: { clearM?: number; maxDist?: number } = {}): [string, string, string] {
    const p = this.xy(at);
    const hold = this.splitAt(`${id}h`, p.x, p.y, (e) => e.name === connector && e.kind !== 'runway', {
      maxDist: opts.maxDist ?? 25,
      extra: { holdShort: true, holdFor: runway },
    });
    if (hold !== `${id}h`) {
      // Snapped onto an existing node: rename it so the hold has its published name.
      this.rename(hold, `${id}h`);
    }
    const h = `${id}h`;
    // Walk from the hold toward the runway along the connector, collapsing nodes on the way.
    const runwayNode = this.walkToRunway(h, runway, connector);
    // The clear node: along the connector away from the runway.
    const away = this.edgesOf(h).find((e) => !(e.a === runwayNode || e.b === runwayNode));
    if (!away) throw new Error(`${id}: hold is a dead end`);
    const far = this.get(away.a === h ? away.b : away.a);
    const hn = this.get(h);
    const len = Math.hypot(far.x - hn.x, far.y - hn.y);
    const clearM = opts.clearM ?? 30;
    let clear = far.id;
    if (len > clearM + 15) {
      const f = clearM / len;
      clear = this.nodeAt(`${id}c`, hn.x + (far.x - hn.x) * f, hn.y + (far.y - hn.y) * f);
      this.edges = this.edges.filter((e) => e !== away);
      this.edges.push({ ...away, a: h, b: clear }, { ...away, a: clear, b: far.id });
    }
    return [runwayNode, h, clear];
  }

  private walkToRunway(hold: string, runway: string, connector: string): string {
    for (let guard = 0; guard < 20; guard++) {
      const nbs = this.edgesOf(hold).map((e) => ({ e, to: e.a === hold ? e.b : e.a }));
      const direct = nbs.find((nb) => this.get(nb.to).rwys?.includes(runway));
      if (direct) return direct.to;
      // The neighbour on the runway side: the one whose own neighbours lead to the runway soonest.
      const toward = nbs
        .filter((nb) => nb.e.name === connector)
        .map((nb) => ({ nb, d: this.hopsToRunway(nb.to, hold, runway) }))
        .filter((x) => x.d !== null)
        .sort((a, b) => a.d! - b.d!)[0];
      if (!toward) throw new Error(`${hold}: connector does not reach runway ${runway}`);
      const x = toward.nb.to;
      if (this.edgesOf(x).length === 2) {
        this.contract(x);
        this.log.push(`${hold}: removed ${x} between the holding position and the runway`);
        continue;
      }
      // A junction inside the runway strip (two exits crossing): bypass it on this connector.
      const onward = this.edgesOf(x)
        .filter((e) => e !== toward.nb.e && e.name === connector)
        .map((e) => (e.a === x ? e.b : e.a))
        .find((to) => this.hopsToRunway(to, x, runway) !== null);
      if (!onward) throw new Error(`${hold}: cannot pass junction ${x}`);
      this.edges = this.edges.filter((e) => e !== toward.nb.e && !((e.a === x && e.b === onward) || (e.b === x && e.a === onward)));
      this.edges.push({ ...toward.nb.e, a: hold, b: onward });
      this.log.push(`${hold}: bypassed junction ${x} inside the runway strip`);
      // A node left joined only to runway nodes is no longer a way anywhere.
      if (this.edgesOf(x).every((e) => this.get(e.a === x ? e.b : e.a).rwys !== undefined)) {
        this.edges = this.edges.filter((e) => e.a !== x && e.b !== x);
        this.nodes.delete(x);
        this.log.push(`${hold}: removed ${x}, left joined only to the runway`);
      }
    }
    throw new Error(`${hold}: runway not found`);
  }

  private hopsToRunway(start: string, from: string, runway: string): number | null {
    const seen = new Set([from, start]);
    let frontier = [start];
    for (let d = 0; d < 6; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        if (this.get(id).rwys?.includes(runway)) return d;
        for (const e of this.edgesOf(id)) {
          const to = e.a === id ? e.b : e.a;
          if (!seen.has(to)) {
            seen.add(to);
            next.push(to);
          }
        }
      }
      frontier = next;
    }
    return null;
  }

  rename(from: string, to: string): void {
    if (from === to) return;
    const n = this.get(from);
    this.nodes.delete(from);
    n.id = to;
    this.nodes.set(to, n);
    for (const e of this.edges) {
      if (e.a === from) e.a = to;
      if (e.b === from) e.b = to;
    }
  }

  /**
   * A stand at its published position: its push node is the nearest point on a lane passing
   * `lane` (split there if needed), its heading nose-in from that point.
   */
  stand(id: string, at: LatLon, lane: (e: BEdge) => boolean, opts: { cargo?: boolean; maxDist?: number; minOffset?: number } = {}): void {
    const p = this.xy(at);
    const push = this.splitAt(`${id}p`, p.x, p.y, lane, { maxDist: opts.maxDist ?? 160, snap: 8 });
    const pn = this.get(push);
    let sx = p.x;
    let sy = p.y;
    const d = Math.hypot(sx - pn.x, sy - pn.y);
    const min = opts.minOffset ?? 20;
    if (d < min) {
      const ux = d > 0.5 ? (sx - pn.x) / d : 0;
      const uy = d > 0.5 ? (sy - pn.y) / d : 1;
      sx = pn.x + ux * min;
      sy = pn.y + uy * min;
    }
    this.nodeAt(id, sx, sy);
    const heading = Math.round(((Math.atan2(sx - pn.x, sy - pn.y) * 180) / Math.PI + 360) % 360);
    this.edge(push, id, id, 'stand');
    this.stands.push({ id, pushNode: push, heading, cargo: opts.cargo ?? false });
  }

  /** Nodes and edges for the engine (geographic fields dropped). */
  build(): { nodes: GNode[]; edges: GEdge[]; stands: Stand[] } {
    const nodes = [...this.nodes.values()].map(({ lat: _lat, lon: _lon, ...n }) => n);
    const edges = this.edges.map(({ oneWay: _o, ...e }) => e);
    return { nodes, edges, stands: this.stands };
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
