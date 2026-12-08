// Runway view: a small zoomed-in map of the runways floating over a corner of
// the approach radar, with aircraft holding short, lined up, rolling, landing
// and turning off. Where the airport has a ground-mode layout (Mumbai) it is
// drawn with the ground mode's own map (runways, markings, taxiways,
// buildings); elsewhere the runways and exits are drawn from the radar data.
//
// Display only: it reads the simulation state and never changes it.

import { findRunway, type Aircraft, type Airport, type SimState } from '../engine/index.js';
import type { GroundAirport } from '../engine/ground/types.js';
import { TaxiGraph } from '../engine/ground/graph.js';
import { GroundView, groundPalette, type InsetPlane } from './ground/view.js';

export type InsetCorner = 'br' | 'bl' | 'tr' | 'tl';
export type InsetSize = 'small' | 'medium' | 'large';

export const INSET_SIZES: Record<InsetSize, { w: number; h: number }> = {
  small: { w: 280, h: 170 },
  medium: { w: 360, h: 220 },
  large: { w: 480, h: 290 },
};

export interface InsetOptions {
  visible: boolean;
  corner: InsetCorner;
  size: InsetSize;
  opacity: number; // 0.3 .. 1
}

/** Airborne aircraft show in the view this close to a threshold and this low. */
const SHOW_NM = 3;
const SHOW_FT = 1500;
/** Waiting departures queue this far apart behind the threshold, m. */
const QUEUE_M = 80;

interface Renderer {
  resize(): void;
  renderPlanes(planes: readonly InsetPlane[], selectedId: number | null): void;
  pickAircraft(clientX: number, clientY: number): number | null;
  zoomAt(clientX: number, clientY: number, factor: number): void;
  panBy(dx: number, dy: number): void;
  fit(): void;
  setRunway(id: string): void;
}

/** Back to the default view: the runways, filling the width. */
type Home = () => void;

export class RunwayInset {
  readonly el: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly title: HTMLSpanElement;
  private readonly slider: HTMLInputElement;
  private renderer: Renderer;
  private home: Home = () => {};
  private toMap: (x: number, y: number) => { x: number; y: number };
  private airport: Airport;
  private opts: InsetOptions;
  private lastRender = 0;

  constructor(
    host: HTMLElement,
    airport: Airport,
    ground: GroundAirport | null,
    opts: InsetOptions,
    private readonly cb: { select: (id: number) => void; changed: (o: InsetOptions) => void },
  ) {
    this.airport = airport;
    this.opts = { ...opts };
    this.el = document.createElement('div');
    this.el.className = 'runway-inset';
    this.el.setAttribute('aria-label', 'Runway view');
    const head = document.createElement('div');
    head.className = 'inset-head';
    this.title = document.createElement('span');
    this.title.className = 'inset-title';
    const op = document.createElement('label');
    op.className = 'inset-opacity';
    op.title = 'Opacity of the runway view';
    op.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>';
    this.slider = document.createElement('input');
    this.slider.type = 'range';
    this.slider.min = '0.3';
    this.slider.max = '1';
    this.slider.step = '0.1';
    this.slider.setAttribute('aria-label', 'Runway view opacity');
    op.append(this.slider);
    const fit = iconButton('Fit the whole airport', '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>');
    const size = iconButton('Change size', '<rect x="4" y="8" width="12" height="12"/><path d="M12 4h8v8"/>');
    const close = iconButton('Hide the runway view (Settings brings it back)', '<path d="M6 6l12 12M18 6L6 18"/>');
    head.append(this.title, op, fit, size, close);
    this.canvas = document.createElement('canvas');
    this.el.append(head, this.canvas);
    host.append(this.el);

    this.slider.addEventListener('input', () => {
      this.opts.opacity = Math.round(Number(this.slider.value) * 10) / 10;
      this.applyLayout();
      this.cb.changed({ ...this.opts });
    });
    fit.addEventListener('click', () => this.home());
    size.addEventListener('click', () => {
      const order: InsetSize[] = ['small', 'medium', 'large'];
      this.opts.size = order[(order.indexOf(this.opts.size) + 1) % order.length];
      this.applyLayout();
      this.cb.changed({ ...this.opts });
    });
    close.addEventListener('click', () => {
      this.opts.visible = false;
      this.applyLayout();
      this.cb.changed({ ...this.opts });
    });

    // Wheel zooms, drag pans, click selects, double-click fits.
    this.canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      this.renderer.zoomAt(ev.clientX, ev.clientY, ev.deltaY < 0 ? 1.25 : 0.8);
    }, { passive: false });
    let drag: { x: number; y: number; moved: boolean } | null = null;
    this.canvas.addEventListener('pointerdown', (ev) => {
      drag = { x: ev.clientX, y: ev.clientY, moved: false };
      this.canvas.setPointerCapture(ev.pointerId);
      ev.stopPropagation();
    });
    this.canvas.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const dx = ev.clientX - drag.x;
      const dy = ev.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      this.renderer.panBy(dx, dy);
      drag.x = ev.clientX;
      drag.y = ev.clientY;
    });
    this.canvas.addEventListener('pointerup', (ev) => {
      if (drag && !drag.moved) {
        const id = this.renderer.pickAircraft(ev.clientX, ev.clientY);
        if (id !== null) this.cb.select(id);
      }
      drag = null;
    });
    this.canvas.addEventListener('dblclick', () => this.home());

    const built = makeRenderer(this.canvas, airport, ground);
    this.renderer = built.renderer;
    this.toMap = built.toMap;
    this.home = built.home;
    new ResizeObserver(() => {
      this.renderer.resize();
      this.home();
    }).observe(this.canvas);
    this.applyLayout();
    this.home();
  }

  setOptions(o: InsetOptions): void {
    this.opts = { ...o };
    this.applyLayout();
  }

  /** Swap to another airport (a new session). */
  setAirport(airport: Airport, ground: GroundAirport | null): void {
    this.airport = airport;
    const built = makeRenderer(this.canvas, airport, ground);
    this.renderer = built.renderer;
    this.toMap = built.toMap;
    this.home = built.home;
    this.renderer.resize();
    this.home();
  }

  private applyLayout(): void {
    const { w, h } = INSET_SIZES[this.opts.size];
    this.el.hidden = !this.opts.visible;
    this.el.dataset.corner = this.opts.corner;
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    this.el.style.opacity = String(this.opts.opacity);
    this.slider.value = String(this.opts.opacity);
    this.renderer?.resize();
  }

  render(state: SimState, selectedId: number | null, now: number): void {
    if (!this.opts.visible) return;
    if (now - this.lastRender < 50) return; // 20 frames a second is plenty for ground speeds
    this.lastRender = now;
    const inUse = state.runwaysInUse;
    this.title.textContent = `Runways ${inUse.join(' ') || 'closed'}`;
    if (inUse[0]) this.renderer.setRunway(inUse[0]);
    this.renderer.renderPlanes(this.planes(state), selectedId);
  }

  private planes(state: SimState): InsetPlane[] {
    const out: InsetPlane[] = [];
    const queue = new Map<string, number>();
    const elev = this.airport.elevation;
    for (const ac of state.aircraft) {
      let x = ac.x;
      let y = ac.y;
      if (ac.status === 'waiting') {
        // Holding short: queue behind the threshold.
        const r = ac.runway ? findRunway(this.airport, ac.runway) : undefined;
        if (!r) continue;
        const key = `${r.id}/${ac.fromIntersection ?? ''}`;
        const k = queue.get(key) ?? 0;
        queue.set(key, k + 1);
        const h = (r.heading * Math.PI) / 180;
        if (ac.fromIntersection) {
          // Holding short at an intersection: beside the runway at that point, queued sideways.
          const along = Math.hypot(ac.x - r.thresholdX, ac.y - r.thresholdY);
          const side = (QUEUE_M * (k + 1.5)) / 1852;
          x = r.thresholdX + Math.sin(h) * along - Math.cos(h) * side;
          y = r.thresholdY + Math.cos(h) * along + Math.sin(h) * side;
        } else {
          const back = (QUEUE_M * (k + 1)) / 1852;
          x = r.thresholdX - Math.sin(h) * back;
          y = r.thresholdY - Math.cos(h) * back;
        }
      } else if (ac.status === 'airborne') {
        if (ac.altitude > elev + SHOW_FT || !this.nearRunway(ac)) continue;
      } else if (ac.status !== 'lineup' && ac.status !== 'rolling' && ac.status !== 'rollout') {
        continue;
      }
      const p = this.toMap(x, y);
      out.push({
        id: ac.id,
        x: p.x,
        y: p.y,
        heading: ac.heading + this.rotationDeg,
        type: ac.type,
        callsign: ac.callsign,
        tag: tagFor(ac, this.airport),
        isArrival: ac.isArrival,
        conflict: ac.inConflict || ac.conflictWarning,
      });
    }
    return out;
  }

  /** Heading offset between the radar and the map (the ground chart is laid along runway 09/27). */
  private get rotationDeg(): number {
    return (this.toMap as { rotDeg?: number }).rotDeg ?? 0;
  }

  private nearRunway(ac: Aircraft): boolean {
    for (const r of this.airport.runways) {
      if (Math.hypot(ac.x - r.thresholdX, ac.y - r.thresholdY) <= SHOW_NM) return true;
    }
    return false;
  }
}

function tagFor(ac: Aircraft, airport: Airport): string {
  const kt = `${Math.round(ac.speed)}KT`;
  switch (ac.status) {
    case 'waiting':
      return `HOLD ${ac.runway ?? ''}${ac.fromIntersection ? ` ${ac.fromIntersection}` : ''}`;
    case 'lineup':
      if (ac.aborting) return ac.vacate ? `VACATE ${ac.vacate.name}` : 'VACATING';
      if (ac.groundSec > 0) return ac.takeoffCleared ? 'ROLLING START' : 'LINING UP';
      return ac.takeoffCleared ? 'T/O CLR' : `LINE UP ${ac.runway ?? ''}`;
    case 'rolling':
      return ac.aborting ? `STOP ${kt}` : `T/O ${kt}`;
    case 'rollout':
      return ac.exit ? `${kt} > ${ac.exit.name}${ac.exit.rapid ? ' RET' : ''}` : `SLOWING ${kt}`;
    default: {
      if (ac.isArrival && ac.runway) {
        const r = findRunway(airport, ac.runway);
        const d = r ? Math.hypot(ac.x - r.thresholdX, ac.y - r.thresholdY) : 0;
        return `${ac.landingCleared ? 'LDG' : 'FINAL'} ${ac.runway} ${d.toFixed(1)}NM`;
      }
      return `${Math.round(ac.altitude - airport.elevation)}FT ${kt}`;
    }
  }
}

function iconButton(title: string, path: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'inset-btn';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
  return b;
}

type ToMap = ((x: number, y: number) => { x: number; y: number }) & { rotDeg?: number };

function makeRenderer(canvas: HTMLCanvasElement, airport: Airport, ground: GroundAirport | null): { renderer: Renderer; toMap: ToMap; home: Home } {
  if (ground) {
    // The ground chart's 09/27 axis is laid on the radar's (as the radar's airport overlay does),
    // so radar nm map to chart metres by the inverse of that.
    const a = findRunway(airport, '09');
    const b = findRunway(airport, '27');
    const rot = a ? ((a.heading - 90) * Math.PI) / 180 : 0;
    const ox = a && b ? (a.thresholdX + b.thresholdX) / 2 : 0;
    const oy = a && b ? (a.thresholdY + b.thresholdY) / 2 : 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const toMap: ToMap = (x, y) => {
      const nx = (x - ox) * 1852;
      const ny = (y - oy) * 1852;
      return { x: nx * cos - ny * sin, y: nx * sin + ny * cos };
    };
    toMap.rotDeg = -(rot * 180) / Math.PI;
    const view = new GroundView(canvas, ground, new TaxiGraph(ground));
    view.compact = true;
    // Home: the runways' extent (all ends), a little margin.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const r of ground.runways) {
      for (const [x, y] of [[r.thresholdX, r.thresholdY], [r.endX ?? r.thresholdX, r.endY ?? r.thresholdY]] as const) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
    const home = () => view.focus((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * 1.3);
    return { renderer: view, toMap, home };
  }
  const simple = new SimpleRunwayView(canvas, airport);
  return { renderer: simple, toMap: (x, y) => ({ x: x * 1852, y: y * 1852 }), home: () => simple.fit() };
}

/**
 * Runway view for airports without a ground layout: runways, centrelines,
 * designators and exits drawn from the radar data, in metres.
 */
class SimpleRunwayView implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private scale = 1;
  private fitScale = 1;
  private cx = 0;
  private cy = 0;
  private fitX = 0;
  private fitY = 0;
  private hits: { id: number; x: number; y: number }[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly airport: Airport,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not available');
    this.ctx = ctx;
    this.resize();
    this.fit();
  }

  private bounds(): { x0: number; x1: number; y0: number; y1: number } {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const r of this.airport.runways) {
      x0 = Math.min(x0, r.thresholdX * 1852);
      x1 = Math.max(x1, r.thresholdX * 1852);
      y0 = Math.min(y0, r.thresholdY * 1852);
      y1 = Math.max(y1, r.thresholdY * 1852);
    }
    // Room for the holding queue and labels beyond the runway ends.
    const m = 900;
    return { x0: x0 - m, x1: x1 + m, y0: y0 - m * 0.6, y1: y1 + m * 0.6 };
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    const rel = this.scale / this.fitScale;
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    const b = this.bounds();
    this.fitScale = Math.max(1e-4, Math.min(this.w / (b.x1 - b.x0), this.h / (b.y1 - b.y0)));
    this.fitX = (b.x0 + b.x1) / 2;
    this.fitY = (b.y0 + b.y1) / 2;
    this.scale = this.fitScale * (Number.isFinite(rel) && rel > 0 ? rel : 1);
  }

  fit(): void {
    this.scale = this.fitScale;
    this.cx = this.fitX;
    this.cy = this.fitY;
  }

  setRunway(): void {}

  zoomAt(clientX: number, clientY: number, factor: number): void {
    const r = this.canvas.getBoundingClientRect();
    const px = clientX - r.left;
    const py = clientY - r.top;
    const wx = this.cx + (px - this.w / 2) / this.scale;
    const wy = this.cy - (py - this.h / 2) / this.scale;
    this.scale = Math.max(this.fitScale * 0.8, Math.min(this.fitScale * 12, this.scale * factor));
    this.cx = wx - (px - this.w / 2) / this.scale;
    this.cy = wy + (py - this.h / 2) / this.scale;
  }

  panBy(dx: number, dy: number): void {
    this.cx -= dx / this.scale;
    this.cy += dy / this.scale;
  }

  pickAircraft(clientX: number, clientY: number): number | null {
    const r = this.canvas.getBoundingClientRect();
    let best: number | null = null;
    let bestD = 16;
    for (const t of this.hits) {
      const d = Math.hypot(t.x - (clientX - r.left), t.y - (clientY - r.top));
      if (d < bestD) {
        bestD = d;
        best = t.id;
      }
    }
    return best;
  }

  private sx(x: number): number {
    return this.w / 2 + (x - this.cx) * this.scale;
  }

  private sy(y: number): number {
    return this.h / 2 - (y - this.cy) * this.scale;
  }

  renderPlanes(planes: readonly InsetPlane[], selectedId: number | null): void {
    const C = groundPalette();
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = C.grass;
    ctx.fillRect(0, 0, this.w, this.h);
    const done = new Set<string>();
    for (const r of this.airport.runways) {
      const opp = findRunway(this.airport, r.oppositeId);
      if (!opp) continue;
      const ax = this.sx(r.thresholdX * 1852);
      const ay = this.sy(r.thresholdY * 1852);
      const bx = this.sx(opp.thresholdX * 1852);
      const by = this.sy(opp.thresholdY * 1852);
      const len = Math.hypot(bx - ax, by - ay);
      const ux = (bx - ax) / len;
      const uy = (by - ay) / len;
      // Exits: short stubs to the right of the landing direction, angled for rapid exits.
      ctx.strokeStyle = C.pavement;
      ctx.lineWidth = Math.max(2, 23 * this.scale);
      ctx.lineCap = 'round';
      for (const e of r.exits ?? []) {
        const d = e.distM * this.scale;
        const px = ax + ux * d;
        const py = ay + uy * d;
        const ang = e.rapid ? (30 * Math.PI) / 180 : Math.PI / 2;
        // Right of travel on screen (y down): rotate (ux, uy) clockwise by ang, pointing back for a rapid exit's start.
        const rx = ux * Math.cos(ang) - uy * Math.sin(ang);
        const ry = ux * Math.sin(ang) + uy * Math.cos(ang);
        const L = Math.max(8, 220 * this.scale);
        ctx.beginPath();
        ctx.moveTo(px - (e.rapid ? ux * L * 0.9 : 0), py - (e.rapid ? uy * L * 0.9 : 0));
        ctx.lineTo(px + rx * L, py + ry * L);
        ctx.stroke();
        if (this.scale * 1852 > 0.25 * 1852 * this.fitScale * 1.6) {
          ctx.fillStyle = C.label;
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.fillText(e.name, px + rx * L + 2, py + ry * L + 3);
        }
      }
      const key = [r.id, r.oppositeId].sort().join('/');
      if (done.has(key)) continue;
      done.add(key);
      ctx.strokeStyle = C.runway;
      ctx.lineWidth = Math.max(4, 45 * this.scale);
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.strokeStyle = C.centre;
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(ax + ux * 10, ay + uy * 10);
      ctx.lineTo(bx - ux * 10, by - uy * 10);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Designators at each landing threshold.
    ctx.fillStyle = C.label;
    ctx.font = 'bold 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const r of this.airport.runways) {
      const h = (r.heading * Math.PI) / 180;
      const x = this.sx((r.thresholdX - Math.sin(h) * 0.12) * 1852);
      const y = this.sy((r.thresholdY - Math.cos(h) * 0.12) * 1852);
      ctx.fillText(r.id, x, y);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    this.hits = [];
    for (const p of planes) {
      const x = this.sx(p.x);
      const y = this.sy(p.y);
      const color = p.conflict ? C.conflict : p.id === selectedId ? C.selected : p.isArrival ? C.arrival : C.departure;
      const size = Math.max(8, 40 * this.scale);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((p.heading * Math.PI) / 180);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, -size / 2);
      ctx.lineTo(size / 2, size / 3);
      ctx.lineTo(0, size / 6);
      ctx.lineTo(-size / 2, size / 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = C.veilStrong;
      const bw = Math.max(ctx.measureText(p.callsign).width, ctx.measureText(p.tag).width);
      ctx.fillRect(x + size / 2 + 3, y - 12, bw + 6, 25);
      ctx.fillStyle = color;
      ctx.fillText(p.callsign, x + size / 2 + 6, y - 2);
      ctx.fillText(p.tag, x + size / 2 + 6, y + 10);
      this.hits.push({ id: p.id, x, y });
    }
  }
}
