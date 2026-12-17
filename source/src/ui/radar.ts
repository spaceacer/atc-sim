// Canvas 2D radar scope. Reads engine state only; never mutates it.
// The scope is the rectangular airspace boundary, fitted to the canvas.

import type { Aircraft, Airport, Fix, RunwayEnd, SimState } from '../engine/index.js';
import type { GroundAirport } from '../engine/ground/types.js';
import { HOLD_LEG_SEC, MIN_LATERAL_NM, describeAltitude, findFix, findRunway, headingVector, legFor } from '../engine/index.js';

export type Palette = Record<
  | 'outside' | 'scope' | 'boundary' | 'grid' | 'runway' | 'runwayIdle' | 'centreline' | 'fix' | 'exit' | 'blip'
  | 'dataBlock' | 'departure' | 'cleared' | 'selected' | 'conflict' | 'warning' | 'trail' | 'scale'
  | 'labelBack' | 'labelBackDim' | 'water' | 'land' | 'coast' | 'groundLine' | 'groundFill',
  string
>;

/** Live palette; theme.ts swaps its values in place (see applyTheme). */
export const COLORS: Palette = {
  outside: '#0F191F',
  scope: '#17242C',
  boundary: '#3A5262',
  grid: '#1D2D37',
  runway: '#C9D4DA',
  runwayIdle: '#6F8A99',
  centreline: '#4A6B7D',
  fix: '#7F98A6',
  exit: '#9DB3C0',
  blip: '#E6EEF0',
  dataBlock: '#A8E6C1',
  departure: '#F2C46D',
  cleared: '#7FD3FF',
  selected: '#FFC857',
  conflict: '#FF5A4E',
  warning: '#FF9F1C',
  trail: '#6F8A99',
  scale: '#7F98A6',
  labelBack: 'rgba(15, 25, 31, 0.85)',
  labelBackDim: 'rgba(23, 36, 44, 0.7)',
  water: '#17242C',
  land: '#17242C',
  coast: '#3A5262',
  groundLine: 'rgba(127, 152, 166, 0.28)',
  groundFill: 'rgba(127, 152, 166, 0.16)',
};

export function setRadarPalette(p: Palette): void {
  Object.assign(COLORS, p);
}

const FONT = '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const MARGIN_PX = 14;
const CENTRELINE_NM = 15;
/** Fix names: small, so more of them fit without touching. */
const FIX_LABEL_PX = 9;

/** Scope display options (Settings > Scope display and Assistance). */
export interface RadarDisplay {
  labelPx: number; // data block font size
  leaderSec: number; // leader line length in seconds of flight; 0 = none
  rangeRings: boolean; // every 10 nm around the airport
  fixNames: boolean;
  conflictAlerts: boolean; // show predicted conflicts in orange
  trailColours: boolean; // trails coloured by altitude, with a legend
  trailsSelectedOnly: boolean; // draw the trail of the selected aircraft only
}

export const DEFAULT_DISPLAY: RadarDisplay = { labelPx: 11, leaderSec: 10, rangeRings: false, fixNames: true, conflictAlerts: true, trailColours: true, trailsSelectedOnly: false };
const BLIP_HIT_PX = 14;

export interface Prev {
  x: number;
  y: number;
}

export interface Trail {
  points: { x: number; y: number; alt: number }[];
  /** The whole flight so far (the Path button): always coloured by altitude, no fading. */
  full?: boolean;
}

/** Altitude colour scale for trails, in the spirit of Flightradar24: warm low, cool high. */
const ALT_STOPS: readonly [ft: number, rgb: readonly [number, number, number]][] = [
  [0, [255, 138, 0]],
  [2000, [255, 212, 0]],
  [4000, [140, 224, 0]],
  [6000, [0, 214, 143]],
  [9000, [0, 184, 255]],
  [12000, [61, 107, 255]],
  [15000, [176, 77, 255]],
];

export function altitudeColour(ft: number): string {
  if (ft <= ALT_STOPS[0][0]) return rgb(ALT_STOPS[0][1]);
  for (let i = 1; i < ALT_STOPS.length; i++) {
    const [f1, c1] = ALT_STOPS[i];
    if (ft <= f1) {
      const [f0, c0] = ALT_STOPS[i - 1];
      const t = (ft - f0) / (f1 - f0);
      return rgb([c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t]);
    }
  }
  return rgb(ALT_STOPS[ALT_STOPS.length - 1][1]);
}

function rgb(c: readonly number[]): string {
  return `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Where a data block sits, as the top-left corner relative to the blip, in px. */
interface Offset {
  dx: number;
  dy: number;
}

interface HitBox {
  id: number;
  sx: number;
  sy: number;
  // Data block rectangle
  bx: number;
  by: number;
  bw: number;
  bh: number;
}

export class Radar {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly staticLayer: HTMLCanvasElement;
  readonly airport: Airport;
  private inUse: string[] = [];
  private w = 0;
  private h = 0;
  private dpr = 1;
  private scale = 1; // px per nm
  private cx = 0;
  private cy = 0;
  /** Screen positions from the last frame, for click hit-testing. */
  private hitTargets: HitBox[] = [];
  private display: RadarDisplay = DEFAULT_DISPLAY;
  /** Static things labels should avoid: runway ends, fixes and their names (px). */
  private staticRects: Rect[] = [];
  private runwaySegments: Segment[] = [];
  /** Data block position chosen last frame (index into the candidates), to avoid jitter. */
  private lastSlot = new Map<number, number>();
  /** Positions the controller dragged a data block to. */
  private manual = new Map<number, Offset>();
  /** Data block rectangles from the last frame, for dragging. */
  private labelRects = new Map<number, Rect & { px: number; py: number }>();

  constructor(canvas: HTMLCanvasElement, airport: Airport, display: RadarDisplay = DEFAULT_DISPLAY) {
    this.display = display;
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not available');
    this.ctx = ctx;
    this.staticLayer = document.createElement('canvas');
    this.airport = airport;
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    for (const c of [this.canvas, this.staticLayer]) {
      c.width = Math.round(this.w * this.dpr);
      c.height = Math.round(this.h * this.dpr);
    }
    const { halfWidth, halfHeight } = this.airport.boundary;
    // A hidden canvas measures about 0 px; never let the scale go negative (canvas arcs throw on a negative radius).
    this.scale = Math.max(0.01, Math.min((this.w - 2 * MARGIN_PX) / (2 * halfWidth), (this.h - 2 * MARGIN_PX) / (2 * halfHeight)));
    this.cx = this.w / 2;
    this.cy = this.h / 2;
    this.drawStatic();
  }

  setDisplay(display: RadarDisplay): void {
    this.display = display;
    this.drawStatic();
  }

  /** Redraw centrelines when the runways in use change. */
  setRunwaysInUse(inUse: readonly string[]): void {
    if (inUse.join() === this.inUse.join()) return;
    this.inUse = [...inUse];
    this.drawStatic();
  }

  /** Aircraft under a click: its blip, or its data block. Null if none. */
  pick(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let best: number | null = null;
    let bestD = BLIP_HIT_PX;
    for (const t of this.hitTargets) {
      const d = Math.hypot(t.sx - px, t.sy - py);
      if (d < bestD) {
        bestD = d;
        best = t.id;
      }
    }
    if (best !== null) return best;
    // Data blocks: last drawn is on top.
    for (let i = this.hitTargets.length - 1; i >= 0; i--) {
      const t = this.hitTargets[i];
      if (px >= t.bx - 3 && px <= t.bx + t.bw + 3 && py >= t.by - 3 && py <= t.by + t.bh + 3) return t.id;
    }
    return null;
  }

  /** The aircraft whose data block is under the point, or null. */
  labelAt(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let found: number | null = null;
    for (const [id, r] of this.labelRects) {
      if (px >= r.x - 3 && px <= r.x + r.w + 3 && py >= r.y - 3 && py <= r.y + r.h + 3) found = id;
    }
    return found;
  }

  /** Move a data block by (dx, dy) px from where it was drawn last; it stays there until reset. */
  moveLabel(id: number, dx: number, dy: number): void {
    const r = this.labelRects.get(id);
    if (!r) return;
    this.manual.set(id, { dx: r.x - r.px + dx, dy: r.y - r.py + dy });
  }

  /** Back to automatic placement. */
  resetLabel(id: number): void {
    this.manual.delete(id);
  }

  /** Scope position (nm) under a screen point. */
  toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (clientX - rect.left - this.cx) / this.scale, y: -(clientY - rect.top - this.cy) / this.scale };
  }

  /** True if the point is over an aircraft (for the hover cursor). */
  isOverAircraft(clientX: number, clientY: number): boolean {
    return this.pick(clientX, clientY) !== null;
  }

  render(state: SimState, prev: Map<number, Prev>, alpha: number, selectedId: number | null, trails: Map<number, Trail>): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.staticLayer, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.hitTargets = [];
    this.labelRects.clear();

    const selected = state.aircraft.find((a) => a.id === selectedId);
    if (selected) this.drawSelectionAids(selected);

    // Screen positions first, so every data block can be placed clear of the others.
    const shown: { ac: Aircraft; x: number; y: number; px: number; py: number; lines: string[]; w: number; h: number }[] = [];
    const fs = this.display.labelPx;
    const lh = Math.round(fs * 1.2);
    ctx.font = `${fs}px ${FONT}`;
    for (const ac of state.aircraft) {
      // Holding short, or still taxiing onto the runway: shown on the strips only until lined up.
      if (ac.status === 'waiting' || (ac.status === 'lineup' && ac.groundSec > 0 && !ac.aborting)) continue;
      const p = prev.get(ac.id);
      const x = p ? p.x + (ac.x - p.x) * alpha : ac.x;
      const y = p ? p.y + (ac.y - p.y) * alpha : ac.y;
      const lines = [ac.callsign, altitudeLine(ac)];
      if (ac.id === selectedId) lines.push(`${ac.type} ${modeLine(ac)}`);
      let w = 0;
      for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
      shown.push({ ac, x, y, px: this.sx(x), py: this.sy(y), lines, w, h: lines.length * lh });
    }
    const offsets = this.placeLabels(shown, selectedId);

    // Draw the selected aircraft last so its block sits on top.
    const trailOf = (id: number) => {
      const t = trails.get(id);
      return this.display.trailsSelectedOnly && id !== selectedId && !t?.full ? undefined : t;
    };
    let trailShown = false;
    let colouredShown = false;
    for (const s of shown) {
      if (s.ac.id === selectedId) continue;
      const t = trailOf(s.ac.id);
      if (t && t.points.length > 0) trailShown = true;
      if (t?.full && t.points.length > 0) colouredShown = true;
      this.drawAircraft(s.ac, s.x, s.y, false, t, s.lines, offsets.get(s.ac.id));
    }
    const sel = shown.find((s) => s.ac.id === selectedId);
    if (sel) {
      const t = trailOf(sel.ac.id);
      if (t && t.points.length > 0) trailShown = true;
      if (t?.full && t.points.length > 0) colouredShown = true;
      this.drawAircraft(sel.ac, sel.x, sel.y, true, t, sel.lines, offsets.get(sel.ac.id));
    }
    // The altitude legend appears only while a coloured trail is on the scope.
    if ((trailShown && this.display.trailColours) || colouredShown) this.drawAltitudeLegend();
  }

  /** Altitude colour key, top left under the airport name. */
  private drawAltitudeLegend(): void {
    const ctx = this.ctx;
    const { halfWidth: hw, halfHeight: hh } = this.airport.boundary;
    const lw = 120;
    const lx = this.sx(-hw) + 12;
    const ly = this.sy(hh) + 28;
    for (let i = 0; i < lw; i++) {
      ctx.fillStyle = altitudeColour((i / (lw - 1)) * 15000);
      ctx.fillRect(lx + i, ly, 1, 4);
    }
    ctx.font = `10px ${FONT}`;
    ctx.fillStyle = COLORS.scale;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    [0, 5, 10, 15].forEach((k) => ctx.fillText(String(k), lx + (k / 15) * lw, ly + 15));
    ctx.textAlign = 'left';
    ctx.fillText('thousand ft', lx + lw + 8, ly + 6);
  }

  /**
   * Data block placement: each block tries eight spots around its blip and
   * takes the one that overlaps least with other blocks, blips, runways and
   * fixes. The spot used last frame gets a bonus so blocks do not flicker,
   * and a block the controller dragged stays where it was put.
   */
  private placeLabels(
    shown: readonly { ac: Aircraft; px: number; py: number; w: number; h: number }[],
    selectedId: number | null,
  ): Map<number, Offset> {
    const out = new Map<number, Offset>();
    const placed: Rect[] = [];
    const blips: Rect[] = shown.map((s) => ({ x: s.px - 5, y: s.py - 5, w: 10, h: 10 }));
    const fs = this.display.labelPx;
    const ids = new Set(shown.map((s) => s.ac.id));
    for (const id of [...this.manual.keys()]) if (!ids.has(id)) this.manual.delete(id);
    for (const id of [...this.lastSlot.keys()]) if (!ids.has(id)) this.lastSlot.delete(id);

    // Dragged blocks first (they are fixed), then the selected one, then the rest.
    const rank = (s: { ac: Aircraft }) => (this.manual.has(s.ac.id) ? 0 : s.ac.id === selectedId ? 1 : 2);
    const order = [...shown].sort((a, b) => rank(a) - rank(b));
    for (const s of order) {
      const m = this.manual.get(s.ac.id);
      if (m) {
        out.set(s.ac.id, m);
        placed.push({ x: s.px + m.dx, y: s.py + m.dy, w: s.w, h: s.h });
        continue;
      }
      const { w, h } = s;
      const cands: Offset[] = [
        { dx: 10, dy: -12 - fs + 1 }, // right, above (the classic spot)
        { dx: 10, dy: 7 }, // right, below
        { dx: -10 - w, dy: -12 - fs + 1 }, // left, above
        { dx: -10 - w, dy: 7 }, // left, below
        { dx: -w / 2, dy: -16 - h }, // above
        { dx: -w / 2, dy: 12 }, // below
        { dx: 26, dy: -h / 2 }, // further right
        { dx: -26 - w, dy: -h / 2 }, // further left
      ];
      const last = this.lastSlot.get(s.ac.id);
      let best = 0;
      let bestScore = Infinity;
      cands.forEach((c, i) => {
        const r = { x: s.px + c.dx, y: s.py + c.dy, w, h };
        let score = i * 4; // mild preference for the classic spots
        if (i === last) score -= 40; // stickiness
        for (const o of placed) score += overlap(r, o) * 3;
        shown.forEach((o, k) => {
          if (o.ac.id !== s.ac.id) score += overlap(r, blips[k]) * 3;
        });
        for (const o of this.staticRects) score += overlap(r, o);
        for (const seg of this.runwaySegments) if (segmentHitsRect(seg, r)) score += (w * h) / 3;
        if (r.x < 0 || r.y < 0 || r.x + w > this.w || r.y + h > this.h) score += w * h;
        if (score < bestScore) {
          bestScore = score;
          best = i;
        }
      });
      this.lastSlot.set(s.ac.id, best);
      out.set(s.ac.id, cands[best]);
      placed.push({ x: s.px + cands[best].dx, y: s.py + cands[best].dy, w, h });
    }
    return out;
  }

  private sx(x: number): number {
    return this.cx + x * this.scale;
  }

  private sy(y: number): number {
    return this.cy - y * this.scale;
  }


  /** The airport's own taxiways and buildings, faint, under the enlarged runways. */
  setGroundOverlay(g: GroundAirport | null): void {
    this.groundOverlay = g;
    this.overlayXf = null;
    this.drawStatic();
  }
  private groundOverlay: GroundAirport | null = null;
  private overlayXf: { cos: number; sin: number; ox: number; oy: number } | null = null;

  /** Ground metres to scope nm: the ground chart's 09/27 axis is laid on the scope's. */
  private groundToNm(x: number, y: number): { x: number; y: number } {
    if (!this.overlayXf) {
      const a = findRunway(this.airport, '09');
      const b = findRunway(this.airport, '27');
      let rot = 0;
      let ox = 0;
      let oy = 0;
      if (a && b) {
        rot = (a.heading - 90) * (Math.PI / 180);
        ox = (a.thresholdX + b.thresholdX) / 2;
        oy = (a.thresholdY + b.thresholdY) / 2;
      }
      // Compass rotation by `rot` (clockwise): x' = x cos + y sin, y' = -x sin + y cos.
      this.overlayXf = { cos: Math.cos(rot), sin: Math.sin(rot), ox, oy };
    }
    const t = this.overlayXf;
    const nx = (x * t.cos + y * t.sin) / 1852;
    const ny = (-x * t.sin + y * t.cos) / 1852;
    return { x: t.ox + nx, y: t.oy + ny };
  }

  private drawGroundOverlay(ctx: CanvasRenderingContext2D): void {
    const g = this.groundOverlay;
    if (!g) return;
    const node = new Map(g.nodes.map((n) => [n.id, n]));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const b of g.buildings ?? []) {
      const k = b.pts.length / 2;
      if (k < 3) continue;
      ctx.beginPath();
      for (let i = 0; i < k; i++) {
        const p = this.groundToNm(b.pts[i * 2]!, b.pts[i * 2 + 1]!);
        if (i === 0) ctx.moveTo(this.sx(p.x), this.sy(p.y));
        else ctx.lineTo(this.sx(p.x), this.sy(p.y));
      }
      ctx.closePath();
      ctx.fillStyle = COLORS.groundFill;
      ctx.fill();
    }
    ctx.strokeStyle = COLORS.groundLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const e of g.edges) {
      if (e.kind === 'runway' || e.kind === 'stand') continue;
      const p = node.get(e.a);
      const q = node.get(e.b);
      if (!p || !q) continue;
      const a = this.groundToNm(p.x, p.y);
      const c = this.groundToNm(q.x, q.y);
      ctx.moveTo(this.sx(a.x), this.sy(a.y));
      ctx.lineTo(this.sx(c.x), this.sy(c.y));
    }
    ctx.stroke();
  }

  /** Land (tinted) and coastline, clipped to the airspace; the rest is water. */
  private drawLand(ctx: CanvasRenderingContext2D, left: number, top: number, width: number, height: number): void {
    const land = this.airport.land;
    if (!land) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width, height);
    ctx.clip();
    ctx.lineJoin = 'round';
    for (const poly of land) {
      ctx.beginPath();
      for (let i = 0; i < poly.length; i += 2) {
        const x = this.sx(poly[i]!);
        const y = this.sy(poly[i + 1]!);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = COLORS.land;
      ctx.fill();
      ctx.strokeStyle = COLORS.coast;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Static layer: boundary, grid, runways, fixes

  private drawStatic(): void {
    const ctx = this.staticLayer.getContext('2d');
    if (!ctx) return;
    this.staticRects = [];
    this.runwaySegments = [];
    const { halfWidth: hw, halfHeight: hh } = this.airport.boundary;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COLORS.outside;
    ctx.fillRect(0, 0, this.w, this.h);

    // Airspace rectangle.
    const left = this.sx(-hw);
    const top = this.sy(hh);
    const width = 2 * hw * this.scale;
    const height = 2 * hh * this.scale;
    ctx.fillStyle = this.airport.land ? COLORS.water : COLORS.scope;
    ctx.fillRect(left, top, width, height);
    this.drawLand(ctx, left, top, width, height);

    // Extended centrelines for runways in use, 1 nm ticks, longer every 5 nm: faint, and under everything else.
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1;
    for (const rwy of this.airport.runways) {
      if (!this.inUse.includes(rwy.id) || rwy.ils === false) continue; // no ILS: no centreline (visual approach)
      const { dx, dy } = headingVector(rwy.heading);
      const ax = -dx;
      const ay = -dy;
      ctx.strokeStyle = COLORS.centreline;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(this.sx(rwy.thresholdX), this.sy(rwy.thresholdY));
      ctx.lineTo(this.sx(rwy.thresholdX + ax * CENTRELINE_NM), this.sy(rwy.thresholdY + ay * CENTRELINE_NM));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      for (let d = 1; d <= CENTRELINE_NM; d++) {
        const px = rwy.thresholdX + ax * d;
        const py = rwy.thresholdY + ay * d;
        const len = d % 5 === 0 ? 0.6 : 0.25;
        ctx.moveTo(this.sx(px - ay * len), this.sy(py + ax * len));
        ctx.lineTo(this.sx(px + ay * len), this.sy(py - ax * len));
      }
      ctx.stroke();
    }
    ctx.restore();

    // 10 nm grid, faint.
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = -Math.floor(hw / 10) * 10; gx <= hw; gx += 10) {
      ctx.moveTo(Math.round(this.sx(gx)) + 0.5, top);
      ctx.lineTo(Math.round(this.sx(gx)) + 0.5, top + height);
    }
    for (let gy = -Math.floor(hh / 10) * 10; gy <= hh; gy += 10) {
      ctx.moveTo(left, Math.round(this.sy(gy)) + 0.5);
      ctx.lineTo(left + width, Math.round(this.sy(gy)) + 0.5);
    }
    ctx.stroke();

    ctx.strokeStyle = COLORS.boundary;
    ctx.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, Math.round(width), Math.round(height));

    if (this.display.rangeRings && this.scale > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, width, height);
      ctx.clip();
      ctx.strokeStyle = COLORS.boundary;
      ctx.setLineDash([2, 5]);
      for (let r = 10; r <= Math.hypot(hw, hh); r += 10) {
        ctx.beginPath();
        ctx.arc(this.sx(0), this.sy(0), r * this.scale, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    this.drawGroundOverlay(ctx);

    // Where the runways, their numbers, the scale bar and the airport name go: fix names keep clear of them.
    const drawn = new Set<string>();
    const half = this.airport.displayRunwayWidth / 2;
    const strips: { a: RunwayEnd; b: RunwayEnd; active: boolean }[] = [];
    for (const a of this.airport.runways) {
      if (drawn.has(a.id)) continue;
      const b = findRunway(this.airport, a.oppositeId);
      if (!b) continue;
      drawn.add(a.id).add(b.id);
      strips.push({ a, b, active: this.inUse.includes(a.id) || this.inUse.includes(b.id) });
      this.runwaySegments.push({ x1: this.sx(a.thresholdX), y1: this.sy(a.thresholdY), x2: this.sx(b.thresholdX), y2: this.sy(b.thresholdY) });
    }
    const runwayLabels: { id: string; x: number; y: number; active: boolean }[] = [];
    ctx.font = `600 11px ${FONT}`;
    // Runway numbers just beyond the threshold, on the approach side. Parallel runway ends share one
    // column, in the same order as the runways and at least a line apart, so close parallels stay readable.
    const groups: RunwayEnd[][] = [];
    for (const rwy of this.airport.runways) {
      const g = groups.find((x) => Math.abs(((x[0].heading - rwy.heading + 540) % 360) - 180) < 5);
      if (g) g.push(rwy);
      else groups.push([rwy]);
    }
    const LINE = 15;
    for (const g of groups) {
      const { dx, dy } = headingVector(g[0].heading);
      // Screen axes: u along the approach (away from the runway), v across it.
      const ux = -dx, uy = dy, vx = dy, vy = dx;
      const pts = g.map((r) => ({ r, x: this.sx(r.thresholdX), y: this.sy(r.thresholdY) }));
      const along = Math.max(...pts.map((q) => q.x * ux + q.y * uy)) + 16;
      const across = pts.map((q) => ({ r: q.r, v: q.x * vx + q.y * vy })).sort((a, b) => a.v - b.v);
      // How much room each number takes across the runways: its height when they run left-right, its width when they run up-down.
      const ext = across.map((q) => Math.abs(vx) * (ctx.measureText(q.r.id).width + 6) + Math.abs(vy) * LINE);
      const placed = across.map((q) => q.v);
      for (let i = 1; i < placed.length; i++) placed[i] = Math.max(placed[i], placed[i - 1] + (ext[i] + ext[i - 1]) / 2 + 1);
      const shift = (across.reduce((t, q) => t + q.v, 0) - placed.reduce((t, v) => t + v, 0)) / placed.length;
      across.forEach((q, i) => {
        const v = placed[i] + shift;
        const x = along * ux + v * vx;
        const y = along * uy + v * vy;
        const w = ctx.measureText(q.r.id).width + 6;
        runwayLabels.push({ id: q.r.id, x, y, active: this.inUse.includes(q.r.id) });
        this.staticRects.push({ x: x - w / 2, y: y - 8, w, h: 16 });
      });
    }
    const barNm = 5;
    const bx = left + 12;
    const by = top + height - 14;
    this.staticRects.push({ x: bx - 2, y: by - 12, w: barNm * this.scale + 50, h: 16 });
    const title = `${this.airport.icao}  ${this.airport.city.toUpperCase()}`;
    ctx.font = `600 11px ${FONT}`;
    this.staticRects.push({ x: left + 10, y: top + 8, w: ctx.measureText(title).width + 4, h: 16 });
    // The altitude colour legend under it (drawn on the moving layer when trails are coloured).
    if (this.display.trailColours) this.staticRects.push({ x: left + 4, y: top + 22, w: 210, h: 26 });

    // Fixes. At airports with published procedures, the fixes of procedures not in use are drawn small and unnamed.
    const procs = this.airport.procedures ?? [];
    const shownFixes = procs.length > 0 ? this.procedureFixesInUse() : null;
    const named: { f: Fix; color: string }[] = [];
    for (const f of this.airport.fixes) {
      if (f.sameAs) continue; // drawn as the navaid it sits on
      if (shownFixes && f.kind !== 'exit' && !shownFixes.has(f.name)) {
        ctx.fillStyle = COLORS.fix;
        ctx.globalAlpha = 0.45;
        ctx.fillRect(this.sx(f.x) - 1, this.sy(f.y) - 1, 2, 2);
        ctx.globalAlpha = 1;
        continue;
      }
      const color = f.kind === 'exit' ? COLORS.exit : COLORS.fix;
      this.drawFixSymbol(ctx, f, color);
      this.staticRects.push({ x: this.sx(f.x) - 6, y: this.sy(f.y) - 6, w: 12, h: 12 });
      named.push({ f, color });
    }
    // Names in order of importance (gates, approach and hold fixes, then the rest), each where it
    // overlaps nothing already placed: no name, runway, runway number or other fix. A name with no
    // free spot is left out (the fix still shows, and hovering the scope is not needed to use it).
    ctx.font = `${FIX_LABEL_PX}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const ownSymbol = (f: Fix): Rect => ({ x: this.sx(f.x) - 6, y: this.sy(f.y) - 6, w: 12, h: 12 });
    for (const { f, color } of named) {
      if (!this.display.fixNames && f.kind !== 'exit') continue;
      const w = ctx.measureText(f.name).width;
      const spot = this.freeLabelSpot(f, w, ownSymbol(f), { left, top, width, height });
      if (!spot) continue;
      ctx.fillStyle = color;
      const faint = f.kind !== 'exit' && f.source !== 'real';
      if (faint) ctx.globalAlpha = 0.65;
      ctx.fillText(f.name, spot.x, spot.y + spot.h / 2);
      if (faint) ctx.globalAlpha = 1;
      this.staticRects.push(spot);
    }

    // Runways last, so nothing covers them or their numbers.
    for (const { a, b, active } of strips) {
      const { dx, dy } = headingVector(a.heading);
      const nx = dy;
      const ny = -dx;
      ctx.fillStyle = active ? COLORS.runway : COLORS.runwayIdle;
      ctx.beginPath();
      ctx.moveTo(this.sx(a.thresholdX + nx * half), this.sy(a.thresholdY + ny * half));
      ctx.lineTo(this.sx(b.thresholdX + nx * half), this.sy(b.thresholdY + ny * half));
      ctx.lineTo(this.sx(b.thresholdX - nx * half), this.sy(b.thresholdY - ny * half));
      ctx.lineTo(this.sx(a.thresholdX - nx * half), this.sy(a.thresholdY - ny * half));
      ctx.closePath();
      ctx.fill();
    }
    ctx.font = `600 11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const l of runwayLabels) {
      // A dark halo keeps the number readable over a line or another runway.
      ctx.lineWidth = 3;
      ctx.strokeStyle = this.airport.land ? COLORS.water : COLORS.scope;
      ctx.strokeText(l.id, l.x, l.y);
      ctx.fillStyle = l.active ? COLORS.runway : COLORS.runwayIdle;
      ctx.fillText(l.id, l.x, l.y);
    }
    ctx.lineWidth = 1;

    // Scale bar, bottom left inside the boundary.
    ctx.font = `10px ${FONT}`;
    ctx.strokeStyle = COLORS.scale;
    ctx.beginPath();
    ctx.moveTo(bx, by - 4);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + barNm * this.scale, by);
    ctx.lineTo(bx + barNm * this.scale, by - 4);
    ctx.stroke();
    ctx.fillStyle = COLORS.scale;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${barNm} nm`, bx + barNm * this.scale + 6, by + 1);

    // Airport name, top left.
    ctx.font = `600 11px ${FONT}`;
    ctx.fillText(title, left + 12, top + 18);
  }

  /** The first spot around a fix where a name w px wide overlaps nothing placed yet, or null. */
  private freeLabelSpot(f: Fix, w: number, own: Rect, box: { left: number; top: number; width: number; height: number }): Rect | null {
    const { halfWidth: hw, halfHeight: hh } = this.airport.boundary;
    const x = this.sx(f.x);
    const y = this.sy(f.y);
    const h = FIX_LABEL_PX + 3;
    const gap = 8;
    let cands: { x: number; y: number }[];
    if (f.y >= hh - 0.01) cands = [{ x: x - w / 2, y: y + gap }, { x: x + 4, y: y + gap }, { x: x - w - 4, y: y + gap }, { x: x - w / 2, y: y + gap + h }];
    else if (f.y <= -hh + 0.01) cands = [{ x: x - w / 2, y: y - gap - h }, { x: x + 4, y: y - gap - h }, { x: x - w - 4, y: y - gap - h }, { x: x - w / 2, y: y - gap - 2 * h }];
    else if (f.x >= hw - 0.01) cands = [{ x: x - gap - w, y: y - h / 2 }, { x: x - gap - w, y: y - h - 2 }, { x: x - gap - w, y: y + 2 }];
    else if (f.x <= -hw + 0.01) cands = [{ x: x + gap, y: y - h / 2 }, { x: x + gap, y: y - h - 2 }, { x: x + gap, y: y + 2 }];
    else
      cands = [
        { x: x + gap, y: y - h / 2 }, // right
        { x: x - gap - w, y: y - h / 2 }, // left
        { x: x + 4, y: y - gap - h + 2 }, // above right
        { x: x + 4, y: y + gap - 2 }, // below right
        { x: x - w - 4, y: y - gap - h + 2 }, // above left
        { x: x - w - 4, y: y + gap - 2 }, // below left
        { x: x - w / 2, y: y - gap - h }, // above
        { x: x - w / 2, y: y + gap }, // below
      ];
    for (const c of cands) {
      const r = { x: c.x, y: c.y, w, h };
      if (r.x < box.left + 1 || r.y < box.top + 1 || r.x + w > box.left + box.width - 1 || r.y + h > box.top + box.height - 1) continue;
      if (this.staticRects.some((o) => o !== own && overlap(r, o) > 0 && !sameRect(o, own))) continue;
      if (this.runwaySegments.some((seg) => segmentHitsRect(seg, r))) continue;
      return r;
    }
    return null;
  }

  /** Fixes on the procedures that serve the runways in use (arrivals and approaches to any, SIDs from the departure runway), and published holds. */
  private procedureFixesInUse(): Set<string> {
    const out = new Set<string>();
    const depRunway = this.airport.preferredRunways.find((r) => this.inUse.includes(r));
    for (const p of this.airport.procedures ?? []) {
      const used = p.kind === 'SID' ? depRunway !== undefined && p.runways.includes(depRunway) : p.runways.some((r) => this.inUse.includes(r));
      if (used) for (const l of p.legs) out.add(l.fix);
    }
    for (const h of this.airport.holds ?? []) out.add(h.fix);
    return out;
  }

  private drawFixSymbol(ctx: CanvasRenderingContext2D, f: Fix, color: string): void {
    const x = this.sx(f.x);
    const y = this.sy(f.y);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (f.kind === 'exit') {
      // Triangle, label pushed inside the scope.
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x + 5, y + 4);
      ctx.lineTo(x - 5, y + 4);
      ctx.closePath();
      ctx.stroke();
    } else if (f.kind === 'vor') {
      // VOR: hexagon with a centre dot, as on charts.
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = x + 5.5 * Math.cos(a);
        const py = y + 5.5 * Math.sin(a);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fillRect(x - 1, y - 1, 2, 2);
    } else if (f.kind === 'ndb') {
      // NDB: circle with a centre dot.
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillRect(x - 1, y - 1, 2, 2);
    } else if (f.source !== 'real') {
      // Generated visual reference point (not published): a small open circle, so it never passes for a real fix.
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // Real waypoint: four-point star, like ATC-SIM.
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x + 1.5, y - 1.5);
      ctx.lineTo(x + 5, y);
      ctx.lineTo(x + 1.5, y + 1.5);
      ctx.lineTo(x, y + 5);
      ctx.lineTo(x - 1.5, y + 1.5);
      ctx.lineTo(x - 5, y);
      ctx.lineTo(x - 1.5, y - 1.5);
      ctx.closePath();
      ctx.stroke();
    }
  }

  /** A fix highlighted on the dynamic layer (the selected departure's exit), with its name beside it. */
  private drawFix(ctx: CanvasRenderingContext2D, f: Fix, color: string): void {
    this.drawFixSymbol(ctx, f, color);
    const { halfWidth: hw, halfHeight: hh } = this.airport.boundary;
    const x = this.sx(f.x);
    const y = this.sy(f.y);
    ctx.font = `${FIX_LABEL_PX}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const w = ctx.measureText(f.name).width;
    let lx = x + 10;
    let ly = y;
    if (f.x >= hw - 0.01 || lx + w > this.sx(hw) - 2) lx = x - 10 - w;
    if (f.y >= hh - 0.01) [lx, ly] = [x - w / 2, y + 14];
    if (f.y <= -hh + 0.01) [lx, ly] = [x - w / 2, y - 13];
    ctx.fillText(f.name, lx, ly);
  }

  // -------------------------------------------------------------------------
  // Dynamic layer

  /** For the selected aircraft: line to the next fix, highlighted exit fix. */
  private drawSelectionAids(ac: Aircraft): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = COLORS.selected;
    ctx.fillStyle = COLORS.selected;
    ctx.font = `10px ${FONT}`;
    ctx.textBaseline = 'middle';
    const flyingRoute = (ac.lateralMode === 'direct' || ac.lateralMode === 'approach') && ac.route.length > 0;
    if (flyingRoute && ac.status === 'airborne') {
      ctx.setLineDash([4, 5]);
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.moveTo(this.sx(ac.x), this.sy(ac.y));
      for (const name of ac.route) {
        const f = findFix(this.airport, name);
        if (f) ctx.lineTo(this.sx(f.x), this.sy(f.y));
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    // On a published procedure: its restrictions next to the fixes still ahead (a departure's before takeoff too).
    if (flyingRoute && ac.procedure) {
      ctx.textAlign = 'left';
      for (const name of ac.route) {
        const leg = legFor(this.airport, ac, name);
        const f = findFix(this.airport, name);
        if (!leg || !f) continue;
        const text = [describeAltitude(leg), leg.speed ? `${leg.speed.kt}${leg.speed.kind === 'atOrBelow' ? '-' : leg.speed.kind === 'atOrAbove' ? '+' : ''}kt` : ''].filter((t) => t).join(' ');
        if (text) ctx.fillText(text, this.sx(f.x) + 8, this.sy(f.y) + 11);
      }
    }
    if (ac.lateralMode === 'hold' && ac.hold) this.drawHold(ac);
    const exit = ac.exitFix ? findFix(this.airport, ac.exitFix) : undefined;
    if (exit) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.sx(exit.x), this.sy(exit.y), 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1;
      this.drawFix(ctx, exit, COLORS.selected);
    }
    ctx.restore();
  }

  /** Racetrack outline for a holding aircraft, at its current speed. */
  private drawHold(ac: Aircraft): void {
    const h = ac.hold;
    if (!h) return;
    const ctx = this.ctx;
    const { dx: ux, dy: uy } = headingVector(h.inbound);
    const side = h.turn === 'R' ? 1 : -1;
    const sx = uy * side; // unit vector toward the hold side
    const sy = -ux * side;
    const r = Math.max(ac.speed, 150) / 3600 / ((3 * Math.PI) / 180); // turn radius, nm
    const leg = (Math.max(ac.speed, 150) / 3600) * (h.legSec ?? HOLD_LEG_SEC);
    const pts: { x: number; y: number }[] = [];
    const arc = (cx: number, cy: number, startX: number, startY: number) => {
      // Half circle from start around (cx, cy), turning in the hold direction.
      const a0 = Math.atan2(startY - cy, startX - cx);
      for (let k = 0; k <= 12; k++) {
        const a = a0 - side * (Math.PI * k) / 12;
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    };
    const fx = h.x;
    const fy = h.y;
    arc(fx + sx * r, fy + sy * r, fx, fy); // turn at the fix
    const bx = fx + sx * 2 * r - ux * leg;
    const by = fy + sy * 2 * r - uy * leg;
    arc(fx - ux * leg + sx * r, fy - uy * leg + sy * r, bx, by); // turn at the far end
    ctx.save();
    ctx.strokeStyle = COLORS.selected;
    ctx.globalAlpha = 0.6;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(this.sx(p.x), this.sy(p.y)) : ctx.lineTo(this.sx(p.x), this.sy(p.y))));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  private drawAircraft(
    ac: Aircraft,
    x: number,
    y: number,
    selected: boolean,
    trail: Trail | undefined,
    lines: string[],
    offset: Offset | undefined,
  ): void {
    const ctx = this.ctx;
    const px = this.sx(x);
    const py = this.sy(y);

    const cleared = ac.lateralMode === 'approach' || ac.lateralMode === 'localizer';
    const base = cleared ? COLORS.cleared : ac.isArrival ? COLORS.dataBlock : COLORS.departure;
    const warn = ac.conflictWarning && this.display.conflictAlerts;
    const color = ac.inConflict
      ? COLORS.conflict
      : warn
        ? COLORS.warning
        : selected
          ? COLORS.selected
          : base;

    // History trail: a line coloured by altitude, or the classic grey dots.
    if (trail && trail.points.length > 0) {
      const n = trail.points.length;
      if (this.display.trailColours || trail.full) {
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        for (let i = 0; i < n; i++) {
          const a = trail.points[i];
          const b = i + 1 < n ? trail.points[i + 1] : { x, y, alt: ac.altitude };
          ctx.globalAlpha = trail.full ? 0.9 : 0.3 + (0.6 * (i + 1)) / n; // older is fainter
          ctx.strokeStyle = altitudeColour((a.alt + b.alt) / 2);
          ctx.beginPath();
          ctx.moveTo(this.sx(a.x), this.sy(a.y));
          ctx.lineTo(this.sx(b.x), this.sy(b.y));
          ctx.stroke();
        }
        ctx.lineCap = 'butt';
        ctx.lineWidth = 1;
      } else {
        ctx.fillStyle = COLORS.trail;
        trail.points.forEach((pt, i) => {
          ctx.globalAlpha = 0.25 + (0.6 * (i + 1)) / n;
          ctx.fillRect(this.sx(pt.x) - 1, this.sy(pt.y) - 1, 2, 2);
        });
      }
      ctx.globalAlpha = 1;
    }

    // Heading line: where it will be after leaderSec on the current heading.
    if (this.display.leaderSec > 0 && (ac.status === 'airborne' || ac.status === 'rolling' || ac.status === 'rollout')) {
      const { dx, dy } = headingVector(ac.heading);
      const lead = (Math.max(ac.speed, 60) / 3600) * this.display.leaderSec;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(this.sx(x + dx * lead), this.sy(y + dy * lead));
      ctx.stroke();
    }

    // Separation circle when in conflict.
    if (ac.inConflict) {
      ctx.strokeStyle = COLORS.conflict;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(px, py, (MIN_LATERAL_NM / 2) * this.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Blip.
    ctx.fillStyle = selected || ac.inConflict || warn ? color : COLORS.blip;
    ctx.fillRect(px - 3, py - 3, 6, 6);
    if (selected) {
      ctx.strokeStyle = COLORS.selected;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px - 7, py - 7, 14, 14);
      ctx.lineWidth = 1;
    }

    // Data block, where placeLabels put it.
    const fs = this.display.labelPx;
    const lh = Math.round(fs * 1.2);
    ctx.font = `${fs}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    let bw = 0;
    for (const l of lines) bw = Math.max(bw, ctx.measureText(l).width);
    const bh = lines.length * lh;
    const classic = { dx: 10, dy: -12 - fs + 1 };
    const off = offset ?? classic;
    const rx = px + off.dx;
    const ry = py + off.dy;
    // Away from the classic spot, a thin line ties the block to its blip.
    if (off.dx !== classic.dx || off.dy !== classic.dy) {
      const cx = Math.max(rx, Math.min(px, rx + bw));
      const cy = Math.max(ry, Math.min(py, ry + bh));
      if (Math.hypot(cx - px, cy - py) > 8) {
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    // A dark backing keeps the block readable over runways, fixes and other traffic.
    ctx.fillStyle = selected ? COLORS.labelBack : COLORS.labelBackDim;
    ctx.fillRect(rx - 3, ry - 1, bw + 6, bh + 3);
    ctx.fillStyle = color;
    lines.forEach((l, i) => ctx.fillText(l, rx, ry + fs - 1 + i * lh));
    this.labelRects.set(ac.id, { x: rx, y: ry, w: bw, h: bh, px, py });
    this.hitTargets.push({ id: ac.id, sx: px, sy: py, bx: rx, by: ry, bw, bh });
  }
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Does the segment pass through the rectangle (grown by 2 px)? Liang-Barsky clipping. */
function segmentHitsRect(s: Segment, r: Rect): boolean {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const edges: [number, number][] = [
    [-dx, s.x1 - (r.x - 2)],
    [dx, r.x + r.w + 2 - s.x1],
    [-dy, s.y1 - (r.y - 2)],
    [dy, r.y + r.h + 2 - s.y1],
  ];
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

function altitudeLine(ac: Aircraft): string {
  const alt = pad3(Math.round(ac.altitude / 100));
  const diff = ac.targetAltitude - ac.altitude;
  const spd = String(Math.round(ac.speed / 10)).padStart(2, '0');
  if (ac.status === 'lineup') return `${alt} ${ac.aborting ? 'VACATE' : 'LUAW'}`;
  if (ac.status === 'rolling' && ac.aborting) return `${alt} STOP`;
  if (ac.status === 'rollout') return `${alt} ${String(Math.round(ac.speed / 10)).padStart(2, '0')}`;
  if (Math.abs(diff) < 50) return `${alt} ${spd}`;
  return `${alt}${diff > 0 ? '↑' : '↓'}${pad3(Math.round(ac.targetAltitude / 100))} ${spd}`;
}

function modeLine(ac: Aircraft): string {
  if (ac.lateralMode === 'localizer') return ac.landingCleared ? `FINAL ${ac.runway}` : `ILS ${ac.runway}`;
  if (ac.lateralMode === 'approach') return ac.landingCleared ? `CLR ${ac.runway}` : `INT ${ac.runway}`;
  // (visual approaches show the same codes; the scope draws no centreline for them)
  if (ac.lateralMode === 'direct' && ac.route.length > 0) return `→${ac.route[0]}`;
  if (ac.lateralMode === 'hold' && ac.hold) return `HOLD ${ac.hold.fix ?? ''}`.trim();
  if (ac.status === 'rolling') return `ROLL ${ac.runway}`;
  if (ac.status === 'rollout') return `SLOWING ${ac.runway}`;
  return `H${pad3(ac.targetHeading)}`;
}

function pad3(n: number): string {
  return String(Math.round(n)).padStart(3, '0');
}
