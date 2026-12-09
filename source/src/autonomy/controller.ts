// Autonomous controller (approach radar): hands the whole airspace to a planner that
// issues exactly the commands a player could type. It is an add-on: it only reads the
// simulation state and returns commands, so the engine, the rules and the saved-session
// replay (commands are logged like any other) are untouched.
//
// Pure and deterministic: the same state always gives the same commands. No DOM, no wall
// clock, no randomness.
//
// Method (Phase 1, "stack and release"):
//  - Arrivals fly to a gate on the extended centreline, GATE_NM out, each at its own level
//    from a stack of levels 1,000 ft apart (so any two are always vertically separated).
//    They hold there, and the bottom aircraft is released onto final when the aircraft ahead
//    on final is far enough down it. The stack moves down one level at a time, each aircraft
//    only once the one below has settled.
//  - Departures are cleared for takeoff when the runway is clear, wake spacing is over and no
//    arrival will be too close; the next release is spaced wider when a departure waits, so
//    gaps are made for departures.
//  - A safety layer looks 90 s ahead for every pair and stops or turns whichever aircraft it can.
//  - Aircraft the player has taken over (manual) are left alone and treated as fixed traffic.
// Everything it does is limited by the engine's own rules and each type's performance.

import { altitudeBase, bearing, departureWakeSec, distance, findRunway, headingDiff, headingVector, normHeading, performanceOf, tailwind, takeoffRunNeeded } from '../engine/index.js';
import type { Aircraft, Airport, Command, RunwayEnd, SimState } from '../engine/index.js';

/** One command with the reason the controller gives for it (shown in the message log). */
export interface Planned {
  command: Command;
  reason: string;
}

/** What the controller is doing now, for display. */
export interface AutoStatus {
  runway: string | null;
  /** Arrivals in the stack, bottom (next to be released) first. */
  stack: { callsign: string; levelFt: number }[];
  /** Arrivals released onto final, nearest the runway first. */
  final: { callsign: string; distNm: number }[];
  departuresWaiting: number;
  manual: string[];
}

/** Seconds between controller runs (the runners call it this often). */
export const CONTROL_SEC = 5;

export const GATE_NM = 19;
const HOLD_CROSS_NM = 5;
const INTERCEPT_NM = 10;
/** Most arrivals the airspace holds at once; more wait outside (flow control). */
export const ARRIVAL_CAP = 3;
const STACK_STEP_FT = 1000;
const STACK_BASE_FT = 4000;
const FINAL_FT = 3000;
const GATE_SPEED = 210;
const RELEASE_SPEED = 190;
/** Spacing on release: the new arrival's distance behind the one ahead on final, nm. */
const SPACING_NM = 6.5;
const SPACING_DEPARTURE_NM = 10;
/** Another aircraft closer than this laterally blocks a level change through its altitude, nm. */
const LEVEL_CLEAR_NM = 6;
/** Takeoff is cleared when no arrival is closer than this to the threshold in time, s. */
const TAKEOFF_ETA_SEC = 150;
const TAKEOFF_ETA_IMMEDIATE_SEC = 130;
/** A departure turns toward its exit fix once this far from the runway and this high above the field. */
const ROUTE_MIN_NM = 6;
const ROUTE_MIN_AGL_FT = 2500;
/** Least time between two takeoffs from the runway, s. */
const MIN_TAKEOFF_GAP_SEC = 80;
/** Safety look-ahead and the separation it plans to (a little above the 3 nm rule), nm. */
const LOOKAHEAD_SEC = 90;
const RESUME_NM = 5;
const VIA_REACHED_NM = 2.5;
const VIA_MAX_DETOUR_NM = 6;
const SAFETY_NM = 3.4;
const SAFETY_VERTICAL_FT = 960;

interface Mem {
  /** Was on final at some point (so leaving it again means a go-around). */
  wasFinal?: boolean;
  /** Went around: goes back in the stack ahead of everyone who is still waiting. */
  priority?: boolean;
  /** The published waypoint this arrival is routed through on the way to the gate (chosen once). */
  via?: string | null;
  /** The stack level this arrival is held to (ft), once it has one. */
  level?: number;
  released?: boolean;
  releasedTick?: number;
  /** A departure's one-off set-up has been issued. */
  setup?: boolean;
  /** A departure has been sent direct to its exit fix. */
  routed?: boolean;
  /** Safety layer is holding this aircraft's altitude until this tick. */
  avoidUntil?: number;
}

const KT = 1 / 3600; // nm per second per kt

/** Distance out along the approach to a runway end (positive on the approach side) and offset right of the centreline, nm. */
function runwayRel(p: { x: number; y: number }, rwy: RunwayEnd): { along: number; cross: number } {
  const { dx, dy } = headingVector(rwy.heading);
  const rx = p.x - rwy.thresholdX;
  const ry = p.y - rwy.thresholdY;
  return { along: -(rx * dx + ry * dy), cross: rx * dy - ry * dx };
}


/** The numbers the controller works with. `npm run tune` searches for better ones. */
export interface AutoParams {
  /** Most arrivals in the airspace at once (flow control). */
  arrivalCap: number;
  /** The holding stack sits this far out along the approach and this far to one side of the centreline (clear of final), nm. */
  gateNm: number;
  holdCrossNm: number;
  /** A released aircraft joins the centreline at this distance out, nm. */
  interceptNm: number;
  /** Spacing behind the aircraft ahead before the next is released, nm (and when a departure waits). */
  spacingNm: number;
  spacingDepartureNm: number;
  /** An arrival must be at least this many seconds out for a takeoff (immediate takeoff). */
  takeoffEtaSec: number;
  takeoffEtaImmediateSec: number;
  /** Least time between two takeoffs, s. */
  minTakeoffGapSec: number;
  /** Safety layer: predicted closest approach and vertical margin that trigger action, and the look-ahead. */
  safetyNm: number;
  safetyVerticalFt: number;
  lookaheadSec: number;
  /** Margin before a held-back departure resumes its climb, nm. */
  resumeNm: number;
  /** Other aircraft closer than this block a level change through their altitude, nm. */
  levelClearNm: number;
  gateSpeed: number;
  releaseSpeed: number;
}

/** How each setting is shown (developer panel) and how far the tuner may move it. */
export interface AutoField {
  key: keyof AutoParams;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

export const AUTO_FIELDS: AutoField[] = [
  { key: 'arrivalCap', label: 'Most arrivals in the airspace (flow control)', min: 2, max: 6, step: 1 },
  { key: 'gateNm', label: 'Holding point: distance out along the approach', min: 16, max: 26, step: 1, unit: 'nm' },
  { key: 'holdCrossNm', label: 'Holding point: distance to the side of final', min: 4, max: 10, step: 0.5, unit: 'nm' },
  { key: 'interceptNm', label: 'Join the centreline this far out', min: 8, max: 13, step: 1, unit: 'nm' },
  { key: 'spacingNm', label: 'Gap behind the aircraft ahead before release', min: 5, max: 9, step: 0.5, unit: 'nm' },
  { key: 'spacingDepartureNm', label: 'Same, when a departure is waiting', min: 7, max: 14, step: 0.5, unit: 'nm' },
  { key: 'takeoffEtaSec', label: 'Takeoff only if the next arrival is at least', min: 110, max: 200, step: 10, unit: 's' },
  { key: 'takeoffEtaImmediateSec', label: 'Immediate takeoff only if the next arrival is at least', min: 90, max: 180, step: 10, unit: 's' },
  { key: 'minTakeoffGapSec', label: 'Least time between takeoffs', min: 60, max: 120, step: 5, unit: 's' },
  { key: 'safetyNm', label: 'Safety layer: act if closer than', min: 3.2, max: 5, step: 0.2, unit: 'nm' },
  { key: 'safetyVerticalFt', label: 'Safety layer: vertical margin', min: 900, max: 1200, step: 20, unit: 'ft' },
  { key: 'lookaheadSec', label: 'Safety layer: look ahead', min: 60, max: 150, step: 10, unit: 's' },
  { key: 'resumeNm', label: 'Held-back departure resumes when clear by', min: 4, max: 8, step: 0.5, unit: 'nm' },
  { key: 'levelClearNm', label: 'Keep clear of others when changing level', min: 4, max: 9, step: 1, unit: 'nm' },
  { key: 'gateSpeed', label: 'Speed while holding and approaching the hold', min: 190, max: 240, step: 10, unit: 'kt' },
  { key: 'releaseSpeed', label: 'Speed after release', min: 170, max: 210, step: 10, unit: 'kt' },
];

export const DEFAULT_PARAMS: AutoParams = {
  arrivalCap: ARRIVAL_CAP,
  gateNm: GATE_NM,
  holdCrossNm: HOLD_CROSS_NM,
  interceptNm: INTERCEPT_NM,
  spacingNm: SPACING_NM,
  spacingDepartureNm: SPACING_DEPARTURE_NM,
  takeoffEtaSec: TAKEOFF_ETA_SEC,
  takeoffEtaImmediateSec: TAKEOFF_ETA_IMMEDIATE_SEC,
  minTakeoffGapSec: MIN_TAKEOFF_GAP_SEC,
  safetyNm: SAFETY_NM,
  safetyVerticalFt: SAFETY_VERTICAL_FT,
  lookaheadSec: LOOKAHEAD_SEC,
  resumeNm: RESUME_NM,
  levelClearNm: LEVEL_CLEAR_NM,
  gateSpeed: GATE_SPEED,
  releaseSpeed: RELEASE_SPEED,
};

export class AutonomousController {
  /** Aircraft the player took over: left alone, treated as fixed traffic. */
  readonly manual = new Set<number>();
  private mem = new Map<number, Mem>();
  private runwayId: string | null = null;
  private capSent = false;
  /** Which side of the approach the stack is on (+1 right, -1 left), chosen by the first arrival after the stack empties. */
  private holdSide: 1 | -1 = 1;
  private holdRunway: string | null = null;
  private readonly p: AutoParams;

  constructor(params: Partial<AutoParams> = {}) {
    this.p = { ...DEFAULT_PARAMS, ...params };
  }

  /** Change settings while running (the developer panel). A new flow-control limit is sent at the next step. */
  setParams(params: Partial<AutoParams>): void {
    if (params.arrivalCap !== undefined && params.arrivalCap !== this.p.arrivalCap) this.capSent = false;
    Object.assign(this.p, params);
  }
  private last: { tick: number; category: Aircraft['category'] } | null = null;
  private seenRolling = new Set<number>();
  private status: AutoStatus = { runway: null, stack: [], final: [], departuresWaiting: 0, manual: [] };

  getStatus(): AutoStatus {
    return this.status;
  }

  /** The player takes an aircraft: the controller stops instructing it. */
  take(id: number): void {
    this.manual.add(id);
  }

  /** The player hands an aircraft back. */
  giveBack(id: number): void {
    this.manual.delete(id);
    const m = this.mem.get(id);
    if (m) {
      m.released = false;
      m.setup = false;
      delete m.level;
    }
  }

  /** Command that lifts flow control (send it when the controller is switched off). */
  static release(): Planned {
    return { command: { type: 'devTune', callsign: '', tuning: { arrivalCap: 0 } }, reason: 'Autonomous controller off: arrivals are no longer metered' };
  }

  update(state: SimState, airport: Airport): Planned[] {
    const out: Planned[] = [];
    const live = new Set(state.aircraft.map((a) => a.id));
    for (const id of [...this.mem.keys()]) if (!live.has(id)) this.mem.delete(id);
    for (const id of [...this.manual]) if (!live.has(id)) this.manual.delete(id);

    this.observeTakeoffs(state);
    const rwy = this.pickRunway(state, airport);
    this.status = { runway: rwy?.id ?? null, stack: [], final: [], departuresWaiting: 0, manual: [] };
    if (!this.capSent) {
      this.capSent = true;
      out.push({ command: { type: 'devTune', callsign: '', tuning: { arrivalCap: this.p.arrivalCap } }, reason: `Flow control: at most ${this.p.arrivalCap} arrivals in the airspace, the rest wait outside` });
    }
    if (!rwy) return out;
    this.arrivals(state, airport, rwy, out);
    this.departures(state, airport, rwy, out);
    this.safety(state, airport, out);
    this.status.manual = state.aircraft.filter((a) => this.manual.has(a.id)).map((a) => a.callsign);
    return out;
  }

  // -------------------------------------------------------------------------

  private m(ac: Aircraft): Mem {
    let m = this.mem.get(ac.id);
    if (!m) this.mem.set(ac.id, (m = {}));
    return m;
  }

  private observeTakeoffs(state: SimState): void {
    for (const ac of state.aircraft) {
      if (!ac.isArrival && (ac.status === 'rolling' || ac.status === 'airborne') && !this.seenRolling.has(ac.id)) {
        this.seenRolling.add(ac.id);
        this.last = { tick: state.tick, category: ac.category };
      }
    }
  }

  private pickRunway(state: SimState, airport: Airport): RunwayEnd | null {
    const inUse = airport.runways.filter((r) => state.runwaysInUse.includes(r.id));
    if (inUse.length === 0) return (this.runwayId = null);
    const keep = inUse.find((r) => r.id === this.runwayId);
    if (keep) return keep;
    // Best headwind, an ILS preferred.
    const best = [...inUse].sort((a, b) => Number(b.ils !== false) - Number(a.ils !== false) || tailwind(a, state.wind) - tailwind(b, state.wind))[0];
    this.runwayId = best.id;
    return best;
  }

  private onFinal(a: Aircraft): boolean {
    return a.lateralMode === 'approach' || a.lateralMode === 'localizer';
  }

  /** Position relative to the runway: distance out along the approach and offset from the centreline, nm. */
  private along(a: { x: number; y: number }, rwy: RunwayEnd): number {
    return runwayRel(a, rwy).along;
  }

  /** A point in the runway frame: `along` out on the approach, `cross` to the right of the centreline. */
  private point(rwy: RunwayEnd, along: number, cross: number): { x: number; y: number } {
    const { dx, dy } = headingVector(rwy.heading);
    return { x: rwy.thresholdX - along * dx + cross * dy, y: rwy.thresholdY - along * dy - cross * dx };
  }

  /** The holding point: off to one side of the approach, so the stack never sits on the final. */
  private gate(rwy: RunwayEnd): { x: number; y: number } {
    return this.point(rwy, this.p.gateNm, this.holdSide * this.p.holdCrossNm);
  }

  /** No other aircraft near enough to be hit while this one moves between two altitudes. */
  private bandClear(state: SimState, ac: Aircraft, from: number, to: number): boolean {
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    for (const o of state.aircraft) {
      if (o === ac || o.status !== 'airborne') continue;
      if (distance(o.x, o.y, ac.x, ac.y) >= this.p.levelClearNm) continue;
      if (o.altitude <= lo - STACK_STEP_FT + 5 || o.altitude >= hi + STACK_STEP_FT - 5) continue;
      return false;
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // Arrivals

  private arrivals(state: SimState, airport: Airport, rwy: RunwayEnd, out: Planned[]): void {
    const base = altitudeBase(airport);
    const all = state.aircraft.filter((a) => a.isArrival && a.status === 'airborne' && !this.manual.has(a.id));

    // On final: farthest-first for the spacing rule.
    const onFinal = all.filter((a) => this.onFinal(a) && a.runway === rwy.id);
    for (const a of onFinal) {
      this.m(a).released = true;
      this.m(a).wasFinal = true;
    }
    this.status.final = onFinal
      .map((a) => ({ callsign: a.callsign, distNm: this.along(a, rwy) }))
      .filter((f) => f.distNm > 0)
      .sort((a, b) => a.distNm - b.distNm);
    // The aircraft farthest from the runway among those released (on final or still turning onto it).
    const trailing = all.filter((a) => this.m(a).released || (this.onFinal(a) && a.runway === rwy.id)).map((a) => this.along(a, rwy)).filter((d) => d > 0).reduce((mx, d) => Math.max(mx, d), -Infinity);

    // Released but not yet established: step them onto final.
    for (const a of all) {
      const m = this.m(a);
      if (!m.released || this.onFinal(a)) continue;
      if (m.wasFinal) {
        // It left the final (a go-around): back to the front of the queue, not the back.
        m.released = false;
        m.wasFinal = false;
        m.priority = true;
        delete m.level;
        continue;
      }
      if (state.tick - (m.releasedTick ?? state.tick) > 300 * 2) {
        m.released = false; // never made it onto final: back into the queue
        delete m.level;
        continue;
      }
      this.stepOntoFinal(state, a, rwy, base, out);
    }

    // The queue: not released, not on final, in order of their level.
    const queue = all.filter((a) => !this.m(a).released && !this.onFinal(a));
    // The stack goes on the side of the approach the first arrival comes from; it stays there until the stack is empty.
    if (this.holdRunway !== rwy.id || !queue.some((a) => this.m(a).level !== undefined)) {
      this.holdRunway = rwy.id;
      if (queue.length > 0) this.holdSide = runwayRel(queue[0], rwy).cross >= 0 ? 1 : -1;
    }
    const g = this.gate(rwy);
    const used = new Set(queue.map((o) => this.m(o).level).filter((l): l is number => l !== undefined));
    // First come, first served: a new arrival joins at the top of the stack, whatever its own altitude,
    // so nobody is overtaken by an aircraft that arrived later. (The stack closes up from the bottom.)
    for (const a of [...queue].sort((x, y) => x.id - y.id)) {
      const m = this.m(a);
      if (m.level === undefined && !m.priority) {
        let level = base + STACK_BASE_FT;
        for (const l of used) level = Math.max(level, l + STACK_STEP_FT);
        m.level = level;
        used.add(level);
      }
    }
    // An aircraft that went around takes the bottom level; the others move up one level each.
    for (const a of queue.filter((q) => this.m(q).priority && this.m(q).level === undefined)) {
      for (const o of queue) {
        const lv = this.m(o).level;
        if (o !== a && lv !== undefined) this.m(o).level = lv + STACK_STEP_FT;
      }
      this.m(a).level = base + STACK_BASE_FT;
    }
    queue.sort((a, b) => this.m(a).level! - this.m(b).level! || a.id - b.id);

    // Compress the stack downwards, one aircraft at a time (the one below must have settled),
    // never to a level at or below the aircraft beneath it.
    queue.forEach((a, i) => {
      const m = this.m(a);
      const prev = i > 0 ? queue[i - 1] : null;
      const want = prev ? this.m(prev).level! + STACK_STEP_FT : base + STACK_BASE_FT;
      const prevSettled = !prev || prev.altitude === this.m(prev).level!;
      // The bottom level also waits for any released aircraft near it to be down at its final level.
      const releasedBelow = !prev && all.some((o) => this.m(o).released && o.altitude > base + FINAL_FT + 1 && distance(o.x, o.y, a.x, a.y) < 8);
      if (want < m.level! && prevSettled && !releasedBelow) m.level = want;
    });
    this.status.stack = queue.map((a) => ({ callsign: a.callsign, levelFt: this.m(a).level! - base }));

    queue.forEach((a, i) => {
      const m = this.m(a);
      const level = m.level!;
      const toGate = distance(a.x, a.y, g.x, g.y);

      // Level: only when the way is clear of other aircraft.
      if (Math.round(a.targetAltitude) !== level && a.altitude !== level) {
        if (this.bandClear(state, a, a.altitude, level)) {
          out.push({ command: { type: 'altitude', callsign: a.callsign, altitude: level }, reason: `${a.callsign} ${level > a.altitude ? 'climb' : 'descend'} ${level} ft: stack position ${i + 1}` });
        }
      }
      // Speed.
      if (a.targetSpeed > this.p.gateSpeed && a.speed > this.p.gateSpeed) {
        const s = Math.min(this.p.gateSpeed, performanceOf(a).maxSpeed);
        out.push({ command: { type: 'speed', callsign: a.callsign, speed: s }, reason: `${a.callsign} speed ${s}: approaching the gate` });
      }

      // The bottom aircraft goes when it is near the gate, settled at the bottom level, and the spacing is right.
      if (i === 0 && a.lateralMode === 'hold' && toGate <= 4 && Math.abs(a.altitude - (base + STACK_BASE_FT)) < 1) {
        const need = this.departureWaiting(state) ? this.p.spacingDepartureNm : this.p.spacingNm;
        const behind = this.along(a, rwy) - trailing;
        if (trailing === -Infinity || behind >= need) {
          m.released = true;
          m.priority = false;
          m.releasedTick = state.tick;
          this.stepOntoFinal(state, a, rwy, base, out, `released from the stack, ${trailing === -Infinity ? 'nobody ahead' : `${behind.toFixed(1)} nm behind the one ahead`}`);
          return;
        }
      }

      // Otherwise fly to the gate (through a published waypoint on the way, if one lies conveniently) and hold there.
      if (a.lateralMode === 'hold') return;
      if (m.via === undefined) m.via = this.pickVia(airport, a, g);
      const via = m.via ? airport.fixes.find((f) => f.name === m.via) : undefined;
      if (via && distance(a.x, a.y, via.x, via.y) < VIA_REACHED_NM) m.via = null;
      if (via && m.via) {
        if (a.lateralMode !== 'direct' || a.route[0] !== via.name) {
          out.push({ command: { type: 'direct', callsign: a.callsign, fixes: [via.name] }, reason: `${a.callsign} direct ${via.name}: routed via the waypoint towards the gate on runway ${rwy.id} final` });
        }
        return;
      }
      if (toGate > 2) {
                const hdg = Math.round(normHeading(bearing(a.x, a.y, g.x, g.y))) || 360;
        if (Math.abs(headingDiff(a.targetHeading, hdg)) >= 3 || a.lateralMode !== 'heading') {
          out.push({ command: { type: 'heading', callsign: a.callsign, heading: hdg }, reason: `${a.callsign} heading ${String(hdg).padStart(3, '0')}: to the gate on runway ${rwy.id} final` });
        }
      } else {
        // Hold with turns towards the outer side, so the pattern lies away from final.
        const outward = normHeading(rwy.heading + 90 * this.holdSide);
        const turn: 'L' | 'R' = Math.cos(((normHeading(a.heading + 90) - outward) * Math.PI) / 180) >= 0 ? 'R' : 'L';
                out.push({ command: { type: 'hold', callsign: a.callsign, turn }, reason: `${a.callsign} hold at the gate (${turn === 'R' ? 'right' : 'left'} turns, away from final): ${i === 0 ? 'next in line' : `position ${i + 1}`}` });
      }
    });
  }

  /** A published waypoint that sits on the way from the aircraft to the gate (a small detour at most), or null. */
  private pickVia(airport: Airport, a: Aircraft, g: { x: number; y: number }): string | null {
    const direct = distance(a.x, a.y, g.x, g.y);
    let best: { name: string; cost: number } | null = null;
    for (const f of airport.fixes) {
      if (f.kind === 'exit') continue;
      const d1 = distance(a.x, a.y, f.x, f.y);
      const d2 = distance(f.x, f.y, g.x, g.y);
      // Far enough ahead to be worth it, and clear of the gate itself and the runway area.
      if (d1 < 6 || d2 < 6 || distance(f.x, f.y, 0, 0) < 3) continue;
      const cost = d1 + d2 - direct;
      if (cost > VIA_MAX_DETOUR_NM) continue;
      if (!best || cost < best.cost) best = { name: f.name, cost };
    }
    return best ? best.name : null;
  }

  private stepOntoFinal(_state: SimState, a: Aircraft, rwy: RunwayEnd, base: number, out: Planned[], why = 'onto final'): void {
    const finalAlt = base + FINAL_FT;
    const turn = Math.abs(headingDiff(a.heading, rwy.heading));
    const rel0 = runwayRel(a, rwy);
    // Cleared to land once down to the final altitude and at the intercept point (or already near the centreline).
    if (a.altitude <= finalAlt + 1 && turn <= 40 && (Math.abs(rel0.cross) <= 1.5 || rel0.along <= this.p.interceptNm + 1)) {
      out.push({ command: { type: 'land', callsign: a.callsign, runway: rwy.id }, reason: `${a.callsign} cleared to land ${rwy.id}: ${why}` });
      return;
    }
    // Fly to the intercept point on the centreline, joining at no more than 30 degrees; once near it, along the runway heading.
    const rel = runwayRel(a, rwy);
    let h = rwy.heading;
    if (Math.abs(rel.cross) > 1 && rel.along > this.p.interceptNm + 1) {
      const i = this.point(rwy, this.p.interceptNm, 0);
      const toI = normHeading(bearing(a.x, a.y, i.x, i.y));
      const d = Math.max(-28, Math.min(28, headingDiff(rwy.heading, toI)));
      h = normHeading(rwy.heading + d);
    }
    const hdg = Math.round(h) || 360;
    if (Math.abs(headingDiff(a.targetHeading, hdg)) >= 2 || a.lateralMode !== 'heading') {
      out.push({ command: { type: 'heading', callsign: a.callsign, heading: hdg }, reason: `${a.callsign} heading ${String(hdg).padStart(3, '0')}: ${why}` });
    }
    if (Math.round(a.targetAltitude) !== finalAlt) {
      out.push({ command: { type: 'altitude', callsign: a.callsign, altitude: finalAlt }, reason: `${a.callsign} descend ${finalAlt} ft: ${why}` });
    }
    const s = Math.min(this.p.releaseSpeed, performanceOf(a).maxSpeed);
    if (Math.round(a.targetSpeed) !== s) {
      out.push({ command: { type: 'speed', callsign: a.callsign, speed: s }, reason: `${a.callsign} speed ${s}: ${why}` });
    }
  }

  // -------------------------------------------------------------------------
  // Departures

  private departureWaiting(state: SimState): boolean {
    return state.aircraft.some((a) => !a.isArrival && a.status === 'waiting' && !this.manual.has(a.id));
  }

  private departures(state: SimState, airport: Airport, rwy: RunwayEnd, out: Planned[]): void {
    const base = altitudeBase(airport);
    void base;
    const deps = state.aircraft.filter((a) => !a.isArrival && !this.manual.has(a.id));
    this.status.departuresWaiting = deps.filter((a) => a.status === 'waiting').length;

    // One-off set-up while holding short: the climb level (flown after takeoff). The route to the
    // exit fix is only given once the aircraft is well clear of the runway, so it never turns back
    // across the final approach.
    for (const a of deps) {
      const m = this.m(a);
      if ((a.status === 'waiting' || a.status === 'lineup') && !m.setup) {
        m.setup = true;
        out.push({ command: { type: 'altitude', callsign: a.callsign, altitude: a.exitAltitude }, reason: `${a.callsign} after takeoff climb ${a.exitAltitude} ft` });
      }
      if (a.status === 'airborne' && !m.routed && a.exitFix && a.turnAltitude === 0 && a.altitude >= airport.elevation + ROUTE_MIN_AGL_FT && distance(a.x, a.y, rwy.thresholdX, rwy.thresholdY) >= ROUTE_MIN_NM && this.routeOk(state, a, airport, rwy)) {
        m.routed = true;
        out.push({ command: { type: 'direct', callsign: a.callsign, fixes: [a.exitFix] }, reason: `${a.callsign} clear of the airport, direct ${a.exitFix}` });
      }
    }

    // Takeoff clearance: one at a time, and the next one lines up while the runway is still in use.
    const onRunway = (a: Aircraft): boolean => a.runway === rwy.id || a.runway === rwy.oppositeId;
    const busy = state.aircraft.some(
      (a) => onRunway(a) && (a.status === 'rolling' || a.status === 'rollout' || a.aborting || a.vacate !== undefined || (a.status === 'lineup' && a.takeoffCleared)),
    );
    const opp = findRunway(airport, rwy.oppositeId);
    const lengthM = opp ? distance(rwy.thresholdX, rwy.thresholdY, opp.thresholdX, opp.thresholdY) * 1852 : 3000;
    // An aircraft that needs more runway than there is cannot go from here: leave it to the player.
    const fits = (a: Aircraft): boolean => takeoffRunNeeded(a) <= lengthM;
    const lined = deps.filter((a) => a.status === 'lineup' && !a.takeoffCleared && !a.aborting && onRunway(a));
    const waiting = deps.filter((a) => a.status === 'waiting' && fits(a));
    if (lined.length === 0 && waiting.length === 0) return;
    const eta = this.nearestArrivalSec(state, rwy, airport.elevation);
    const wait = (a: Aircraft): number => {
      if (!this.last) return 0;
      const sec = departureWakeSec(this.last.category, a.category, false) - (state.tick - this.last.tick) * 0.5;
      return Math.max(0, sec);
    };
    // A lined-up aircraft that cannot safely go (wrong runway after a change, or an arrival too close) leaves the runway.
    const cancel = lined.find((a) => a.runway !== rwy.id || (eta < this.p.takeoffEtaImmediateSec && wait(a) <= 0));
    if (cancel) {
      out.push({ command: { type: 'goAround', callsign: cancel.callsign }, reason: `${cancel.callsign} cancel the line-up and vacate: ${cancel.runway !== rwy.id ? `runway ${rwy.id} is now in use` : `arrival ${Math.round(eta)} s out`}` });
      return;
    }
    const pool = lined.length > 0 ? lined : waiting;
    const ready = [...pool].sort((a, b) => Number(wait(a) > 0) - Number(wait(b) > 0) || a.spawnTick - b.spawnTick)[0];
    const gapWait = this.last ? Math.max(0, this.p.minTakeoffGapSec - (state.tick - this.last.tick) * 0.5) : 0;
    const remaining = Math.max(wait(ready), gapWait);
    // The engine lets a departure line up once the traffic on the runway is well down it.
    const wellDown = state.aircraft.every((a) => !onRunway(a) || !(a.status === 'rolling' || a.status === 'rollout' || a.status === 'lineup') || -this.along(a, rwy) >= 0.35);
    if (busy) {
      if (!wellDown) return;
      // Line up behind the departure rolling or the arrival rolling out, when there is time before the next arrival.
      if (lined.length === 0 && eta >= this.p.takeoffEtaSec + remaining + 80) {
        out.push({ command: { type: 'lineUp', callsign: ready.callsign, runway: rwy.id }, reason: `${ready.callsign} line up and wait ${rwy.id}: next after the aircraft on the runway` });
      }
      return;
    }
    if (remaining > 0) {
      if (lined.length === 0 && eta >= this.p.takeoffEtaSec + remaining + 20) {
        out.push({ command: { type: 'lineUp', callsign: ready.callsign, runway: rwy.id }, reason: `${ready.callsign} line up and wait ${rwy.id}: waiting ${Math.round(remaining)} s for wake spacing` });
      }
      return;
    }
    if (eta < this.p.takeoffEtaImmediateSec) return;
    const immediate = eta < this.p.takeoffEtaSec;
    out.push({
      command: { type: 'takeoff', callsign: ready.callsign, runway: rwy.id, ...(immediate ? { immediate: true } : {}) },
      reason: `${ready.callsign} cleared for ${immediate ? 'immediate ' : ''}takeoff ${rwy.id}: runway clear, next arrival ${eta === Infinity ? 'not in sight' : `${Math.round(eta)} s out`}`,
    });
  }

  /** A departure may turn for its exit fix once it is heading away from the arrival stack, or is above every arrival. */
  private routeOk(state: SimState, a: Aircraft, airport: Airport, rwy: RunwayEnd): boolean {
    const fix = airport.fixes?.find((f) => f.name === a.exitFix);
    if (fix) {
      const toFix = normHeading(bearing(a.x, a.y, fix.x, fix.y));
      if (Math.abs(headingDiff(toFix, rwy.heading)) <= 100) return true;
    }
    const top = state.aircraft.reduce((mx, o) => (o.isArrival && o.status === 'airborne' && !this.onFinal(o) ? Math.max(mx, o.altitude, o.targetAltitude) : mx), 0);
    return a.altitude >= top + 1000;
  }

  /** Seconds until the nearest arrival on final reaches the threshold (Infinity if none). */
  private nearestArrivalSec(state: SimState, rwy: RunwayEnd, field: number): number {
    let best = Infinity;
    for (const a of state.aircraft) {
      if (!a.isArrival || a.status !== 'airborne') continue;
      if (!(this.onFinal(a) || this.m(a).released)) continue;
      const d = this.along(a, rwy);
      // Over the runway but not yet down counts as 0 s away.
      if (d <= 0) {
        if (a.runway === rwy.id && a.altitude < field + 600) best = 0;
        continue;
      }
      best = Math.min(best, d / (Math.max(a.speed, 100) * KT));
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Safety layer

  private safety(state: SimState, airport: Airport, out: Planned[]): void {
    const air = state.aircraft.filter((a) => a.status === 'airborne');
    const field = airport.elevation;
    const claimed = new Set<number>();
    for (let i = 0; i < air.length; i++) {
      for (let j = i + 1; j < air.length; j++) {
        const a = air[i];
        const b = air[j];
        if (a.altitude < field + 1000 && b.altitude < field + 1000) continue;
        if (this.onFinal(a) && this.onFinal(b) && a.runway === b.runway) continue;
        if (!this.closing(a, b, field)) continue;
        // Who can move: not on final, not holding, not taken by the player, one change per aircraft.
        const movable = (x: Aircraft): boolean => !this.manual.has(x.id) && !this.onFinal(x) && x.lateralMode !== 'hold' && !claimed.has(x.id) && !this.m(x).released;
        const pick = [b, a].filter(movable).sort((p, q) => Number(p.isArrival) - Number(q.isArrival) || q.id - p.id)[0];
        if (!pick) continue;
        const other = pick === a ? b : a;
        claimed.add(pick.id);
        this.avoid(state, airport, pick, other, out);
      }
    }
    // Departures that were held back resume once the climb to their level and the route would be clear.
    for (const a of air) {
      const m = this.m(a);
      if (a.isArrival || this.manual.has(a.id) || claimed.has(a.id) || m.avoidUntil === undefined || state.tick < m.avoidUntil) continue;
      const free = air.every((o) => o === a || !this.closing(a, o, field, a.exitAltitude, this.p.resumeNm));
      if (!free) continue;
      delete m.avoidUntil;
      if (a.exitFix && m.routed) out.push({ command: { type: 'direct', callsign: a.callsign, fixes: [a.exitFix] }, reason: `${a.callsign} clear of traffic, direct ${a.exitFix}` });
      out.push({ command: { type: 'altitude', callsign: a.callsign, altitude: a.exitAltitude }, reason: `${a.callsign} clear of traffic, climb ${a.exitAltitude} ft` });
    }
  }

  /** Predicted loss of the planning separation within the look-ahead, on straight tracks. */
  private closing(a: Aircraft, b: Aircraft, field: number, aTarget?: number, nm = this.p.safetyNm): boolean {
    for (let t = 5; t <= this.p.lookaheadSec; t += 5) {
      const pa = this.project(a, t, aTarget);
      const pb = this.project(b, t);
      if (Math.hypot(pa.x - pb.x, pa.y - pb.y) < nm && Math.abs(pa.alt - pb.alt) < this.p.safetyVerticalFt) return pa.alt >= field + 1000 || pb.alt >= field + 1000;
    }
    return false;
  }

  private project(a: Aircraft, t: number, target = a.targetAltitude): { x: number; y: number; alt: number } {
    const { dx, dy } = headingVector(a.heading);
    const perf = performanceOf(a);
    const rate = (target >= a.altitude ? perf.climbRate : perf.descentRate) / 60;
    const dz = Math.sign(target - a.altitude) * Math.min(Math.abs(target - a.altitude), rate * t);
    return { x: a.x + dx * a.speed * KT * t, y: a.y + dy * a.speed * KT * t, alt: a.altitude + dz };
  }

  private avoid(state: SimState, airport: Airport, a: Aircraft, other: Aircraft, out: Planned[]): void {
    const field = airport.elevation;
    const m = this.m(a);
    if (a.isArrival) {
      // An arrival in the queue keeps its level; it slows down and lets the other pass.
      const s = Math.max(performanceOf(a).minSpeed, 180);
      if (a.targetSpeed > s) out.push({ command: { type: 'speed', callsign: a.callsign, speed: s }, reason: `${a.callsign} speed ${s}: traffic ${other.callsign} ahead` });
      return;
    }
    // A departure stops its climb 1,000 ft clear of the other, above or below.
    const below = a.altitude < other.altitude;
    const alt = below ? other.altitude - STACK_STEP_FT : other.altitude + STACK_STEP_FT;
    const target = Math.round(alt / 100) * 100;
    if (target >= field + 1500 && (!below || target >= a.altitude - 600)) {
      m.avoidUntil = state.tick + 60 * 2;
      out.push({ command: { type: 'altitude', callsign: a.callsign, altitude: Math.max(target, Math.round(a.altitude / 100) * 100 > target && below ? target : target) }, reason: `${a.callsign} ${below ? 'level at' : 'climb'} ${target} ft: traffic ${other.callsign}` });
      return;
    }
    const away = normHeading(bearing(other.x, other.y, a.x, a.y));
    const side = headingDiff(a.heading, away) >= 0 ? 1 : -1;
    const hdg = Math.round(normHeading(a.heading + side * 40)) || 360;
    m.avoidUntil = state.tick + 60 * 2;
    out.push({ command: { type: 'heading', callsign: a.callsign, heading: hdg }, reason: `${a.callsign} heading ${String(hdg).padStart(3, '0')}: traffic ${other.callsign}` });
  }
}

export { findRunway };
