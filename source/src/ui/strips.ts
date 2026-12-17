// Flight progress strips. Each aircraft keeps the same DOM element for its
// whole life, and only changed text is written, so hovering and clicking a
// strip never flickers or misses while the simulation runs.

import type { Aircraft, SimState } from '../engine/index.js';

interface StripEl {
  li: HTMLLIElement;
  fields: Record<Field, HTMLSpanElement>;
  last: Record<Field, string>;
  cls: string;
}

const FIELDS = ['cs', 'type', 'alt', 'nav', 'spd', 'state', 'exit'] as const;
type Field = (typeof FIELDS)[number];

export class Strips {
  private readonly items = new Map<number, StripEl>();

  constructor(
    private readonly arrivalsEl: HTMLElement,
    private readonly departuresEl: HTMLElement,
    private readonly arrCount: HTMLElement,
    private readonly depCount: HTMLElement,
    onSelect: (id: number) => void,
  ) {
    for (const list of [arrivalsEl, departuresEl]) {
      list.addEventListener('pointerdown', (ev) => {
        const li = (ev.target as HTMLElement).closest<HTMLElement>('li[data-id]');
        if (!li) return;
        ev.preventDefault(); // keep focus in the command line
        onSelect(Number(li.dataset.id));
      });
    }
    this.clear();
  }

  clear(): void {
    this.items.clear();
    this.arrivalsEl.replaceChildren(empty('No arrivals yet. They enter from any edge.'));
    this.departuresEl.replaceChildren(empty('No departures waiting.'));
    this.arrCount.textContent = '';
    this.depCount.textContent = '';
  }

  update(state: SimState, selectedId: number | null): void {
    const alive = new Set<number>();
    let arrivals = 0;
    let departures = 0;
    for (const ac of state.aircraft) {
      alive.add(ac.id);
      if (ac.isArrival) arrivals++;
      else departures++;
      let item = this.items.get(ac.id);
      if (!item) {
        item = this.create(ac);
        this.items.set(ac.id, item);
        const list = ac.isArrival ? this.arrivalsEl : this.departuresEl;
        list.querySelector('.empty')?.remove();
        list.prepend(item.li); // newest on top
      }
      this.fill(item, ac, selectedId, state.runwaysInUse);
    }
    for (const [id, item] of this.items) {
      if (alive.has(id)) continue;
      item.li.remove();
      this.items.delete(id);
    }
    if (arrivals === 0 && !this.arrivalsEl.querySelector('.empty')) {
      this.arrivalsEl.append(empty('No arrivals right now.'));
    }
    if (departures === 0 && !this.departuresEl.querySelector('.empty')) {
      this.departuresEl.append(empty('No departures waiting.'));
    }
    setText(this.arrCount, arrivals ? String(arrivals) : '');
    setText(this.depCount, departures ? String(departures) : '');
  }

  private create(ac: Aircraft): StripEl {
    const li = document.createElement('li');
    li.dataset.id = String(ac.id);
    li.title = `Select ${ac.callsign}`;
    const fields = {} as Record<Field, HTMLSpanElement>;
    const last = {} as Record<Field, string>;
    for (const f of FIELDS) {
      if (f === 'exit' && ac.isArrival) continue;
      const span = document.createElement('span');
      span.className = `s-${f}`;
      li.append(span);
      fields[f] = span;
      last[f] = '';
    }
    return { li, fields, last, cls: '' };
  }

  private fill(item: StripEl, ac: Aircraft, selectedId: number | null, inUse: readonly string[]): void {
    const values: Partial<Record<Field, string>> = {
      cs: ac.callsign,
      type: `${ac.type} ${ac.category[0].toUpperCase()}`,
      state: stateText(ac, inUse),
      alt: altText(ac),
      // Departures still on the ground show their exit fix and level where the route goes later.
      nav: !ac.isArrival && (ac.status === 'waiting' || ac.status === 'lineup' || ac.status === 'rolling')
        ? `${procName(ac)}${ac.exitFix ?? ''} ≥${pad3(ac.exitAltitude / 100)}`
        : navText(ac),
      spd: ac.status === 'waiting' || ac.status === 'lineup' ? '' : String(Math.round(ac.speed)),
    };
    if (!ac.isArrival) values.exit = `Exit ${ac.exitFix} at or above ${ac.exitAltitude.toLocaleString('en-US')} ft`;
    if (ac.procedure) values.exit = [values.exit, `${ac.isArrival ? 'Arrival' : 'Departure'} ${ac.procedure}${ac.via ? (ac.isArrival ? ', descending via' : ', climbing via') : ''}`].filter(Boolean).join(' · ');
    else if (ac.expectedProcedure) values.exit = [values.exit, `Expects the ${ac.expectedProcedure} ${ac.isArrival ? 'arrival' : 'departure'}: C ${ac.expectedProcedure} to clear it`].filter(Boolean).join(' · ');
    // The full text in the tooltip, since the line can cut the state short.
    const title = [ac.callsign, ac.type, values.state, values.exit].filter(Boolean).join(' · ');
    if (item.li.title !== title) item.li.title = title;
    for (const f of FIELDS) {
      const span = item.fields[f];
      const v = values[f];
      if (!span || v === undefined || item.last[f] === v) continue;
      span.textContent = v;
      item.last[f] = v;
    }
    const cls = [
      'strip',
      ac.isArrival ? 'arr' : 'dep',
      ac.id === selectedId ? 'sel' : '',
      ac.inConflict ? 'conf' : ac.conflictWarning ? 'warn' : '',
      ac.status === 'waiting' ? 'ground' : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (cls !== item.cls) {
      item.li.className = cls;
      item.cls = cls;
      if (ac.id === selectedId) item.li.scrollIntoView({ block: 'nearest' });
    }
  }
}

function stateText(ac: Aircraft, inUse: readonly string[]): string {
  switch (ac.status) {
    // Short: the state shares the line with level, route and speed (the full story is in Messages).
    case 'waiting':
      return ac.runway && !inUse.includes(ac.runway) ? `${ac.runway} closed` : `Hold ${ac.fromIntersection ?? ac.runway}`;
    case 'lineup': {
      const at = ac.fromIntersection ?? ac.runway;
      if (ac.aborting && ac.vacate) return `Vac ${ac.vacate.name}`;
      if (ac.aborting) return `Vac ${Math.ceil(ac.groundSec)}s`;
      if (ac.groundSec > 0) return `${ac.takeoffCleared ? 'T/O' : 'LU'} ${Math.ceil(ac.groundSec)}s`;
      return `${ac.takeoffCleared ? 'T/O' : 'LUAW'} ${at}`;
    }
    case 'rolling':
      return ac.aborting ? `RTO ${ac.runway}` : `Roll ${ac.runway}`;
    case 'rollout':
      return ac.exit ? `Landed ${ac.runway} > ${ac.exit.name}` : `Landed, slowing ${ac.runway}`;
    default:
      if (ac.lateralMode === 'localizer') return ac.landingCleared ? `Final ${ac.runway} ✓` : `Final ${ac.runway} land?`;
      if (ac.lateralMode === 'approach') return ac.landingCleared ? `Cleared ${ac.runway}` : `Intercept ${ac.runway}`;
      return ac.isArrival ? 'Inbound' : 'Climbing out';
  }
}

function altText(ac: Aircraft): string {
  const cur = pad3(ac.altitude / 100);
  const tgt = pad3(ac.targetAltitude / 100);
  if (ac.status === 'waiting' || ac.status === 'lineup') return `→${tgt}`;
  if (Math.abs(ac.targetAltitude - ac.altitude) < 50) return cur;
  return `${cur}${ac.targetAltitude > ac.altitude ? '↑' : '↓'}${tgt}`;
}

/** "SERFR4 " for an aircraft on a published procedure ("SERFR4 DV " when descending via), "exp SERFR4 " when it expects one but is not cleared for it yet, else "". */
function procName(ac: Aircraft): string {
  if (!ac.procedure) return ac.expectedProcedure ? `exp ${ac.expectedProcedure} ` : '';
  return `${ac.procedure.split('.')[0]}${ac.via ? (ac.isArrival ? ' DV' : ' CV') : ''} `;
}

function navText(ac: Aircraft): string {
  if (ac.lateralMode === 'direct' && ac.route.length > 0) return `${procName(ac)}→${ac.route.join(' ')}`;
  if (ac.lateralMode === 'hold' && ac.hold) return `Hold ${ac.hold.fix ?? 'here'}`;
  if (ac.lateralMode === 'approach' || ac.lateralMode === 'localizer') return `LOC ${ac.runway}`;
  return `${procName(ac)}H${pad3(ac.targetHeading)}`;
}

function pad3(n: number): string {
  return String(Math.round(n)).padStart(3, '0');
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function empty(text: string): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return li;
}
