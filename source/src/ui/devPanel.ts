// Developer mode panel (approach radar). A floating, non-modal panel: the game
// keeps running while it is open. Everything it changes goes through
// sim.command() as a logged session command (devTune, devSpawn, devEdit,
// devRemove, devScore, setWind), so saved sessions replay exactly.

import {
  DEFAULT_TUNING,
  TUNING_FIELDS,
  TYPE_DATA,
  altitudeBase,
  type Aircraft,
  type Command,
  type Simulation,
  type Tuning,
  type TuningField,
} from '../engine/index.js';
import { AUTO_FIELDS, DEFAULT_PARAMS, type AutoParams } from '../autonomy/controller.js';

export interface DevHost {
  sim: () => Simulation;
  selected: () => Aircraft | undefined;
  /** Issue a session command and report the result in Messages. */
  command: (cmd: Command) => void;
  /** Speed control beyond the slider (x real time; 0 = pause). */
  setSpeed: (x: number | 'max') => void;
  /** Next click on the scope goes to `cb` (scope nm) instead of selecting; null cancels. */
  /** Autonomous controller settings (kept in the browser, applied at once). */
  auto: { params: () => AutoParams; set: (p: Partial<AutoParams>) => void; reset: () => void };
  armPick: (cb: ((p: { x: number; y: number }) => void) | null) => void;
}

export class DevPanel {
  readonly el: HTMLDialogElement;
  private readonly body: HTMLDivElement;
  private tuningInputs = new Map<string, HTMLInputElement>();
  private autoInputs = new Map<string, HTMLInputElement>();
  private selBox!: HTMLDivElement;
  private selJson!: HTMLPreElement;
  private selFields = new Map<string, HTMLInputElement>();
  private selFor: number | null = null;
  private runwayBoxes!: HTMLDivElement;
  private spawnCount = 0;
  private lastRefresh = 0;

  constructor(private readonly host: DevHost) {
    this.el = document.createElement('dialog');
    this.el.className = 'dev-panel';
    this.el.setAttribute('aria-label', 'Developer mode');
    const head = document.createElement('div');
    head.className = 'dev-head';
    const h = document.createElement('h2');
    h.textContent = 'Developer mode';
    const close = btn('Close', 'ghost', () => this.close());
    head.append(h, close);
    const note = document.createElement('p');
    note.className = 'dev-note';
    note.textContent = 'Changes apply at once and are saved with the session (replays stay exact). The game keeps running; drag the title to move the panel.';
    this.body = document.createElement('div');
    this.body.className = 'dev-body';
    this.el.append(head, note, this.body);
    document.body.append(this.el);
    makeDraggable(this.el, head);
    this.build();
  }

  get open(): boolean {
    return this.el.open;
  }

  toggle(): void {
    if (this.el.open) this.close();
    else {
      this.el.show();
      this.refresh(true);
    }
  }

  close(): void {
    this.host.armPick(null);
    this.el.close();
  }

  /** Called every frame while a session runs; refreshes at most a few times a second. */
  update(now: number): void {
    if (!this.el.open || now - this.lastRefresh < 400) return;
    this.lastRefresh = now;
    this.refresh(false);
  }

  /** Rebuild after a new session (another airport has other runways and fixes). */
  reset(): void {
    this.body.replaceChildren();
    this.tuningInputs.clear();
    this.autoInputs.clear();
    this.selFields.clear();
    this.selFor = null;
    this.build();
    if (this.el.open) this.refresh(true);
  }

  // -------------------------------------------------------------------------

  private build(): void {
    this.body.append(this.sessionSection(), this.selectedSection(), this.spawnSection());
    const groups = new Map<string, TuningField[]>();
    for (const f of TUNING_FIELDS) {
      const g = groups.get(f.group) ?? [];
      g.push(f);
      groups.set(f.group, g);
    }
    for (const [title, fields] of groups) this.body.append(this.tuningSection(title, fields));
    this.body.append(this.autoSection());
    const reset = btn('Reset all rules to normal', 'link', () => {
      const all: Partial<Tuning> = { ...DEFAULT_TUNING, runwaysOverride: null };
      this.host.command({ type: 'devTune', callsign: '', tuning: all });
      this.refresh(true);
    });
    this.body.append(reset);
  }

  private sessionSection(): HTMLElement {
    const fs = section('Session');
    // Score
    const score = num('Score', -100000, 100000, 1);
    const setScore = btn('Set', 'small', () => this.host.command({ type: 'devScore', callsign: '', score: Number(score.input.value) }));
    fs.append(row(score.label, setScore));
    // Wind
    const dir = num('Wind from °', 0, 360, 10);
    const spd = num('kt', 0, 100, 1);
    const hold = check('Hold');
    const setWind = btn('Set wind', 'small', () =>
      this.host.command({ type: 'setWind', callsign: '', direction: Number(dir.input.value) || 360, speed: Number(spd.input.value), hold: hold.input.checked }),
    );
    fs.append(row(dir.label, spd.label, hold.label, setWind));
    // Runways in use
    this.runwayBoxes = document.createElement('div');
    this.runwayBoxes.className = 'dev-row';
    const useWind = btn('By wind', 'small', () => this.host.command({ type: 'devTune', callsign: '', tuning: { runwaysOverride: null } }));
    fs.append(rowTitled('Runways in use', this.runwayBoxes, useWind));
    // Speed
    const speeds = document.createElement('div');
    speeds.className = 'dev-row';
    for (const x of [0, 0.25, 0.5, 1, 4, 16, 32, 64, 128, 'max'] as const) {
      speeds.append(btn(x === 0 ? 'Pause' : x === 'max' ? 'Max' : `${x}×`, 'small', () => this.host.setSpeed(x)));
    }
    fs.append(rowTitled('Sim speed', speeds));
    (fs as unknown as { fill: () => void }).fill = () => {
      const s = this.host.sim().getState();
      if (document.activeElement !== score.input) score.input.value = String(s.stats.score);
      if (document.activeElement !== dir.input) dir.input.value = String(Math.round(s.wind.direction));
      if (document.activeElement !== spd.input) spd.input.value = String(Math.round(s.wind.speed));
      hold.input.checked = this.host.sim().getTuning().windFrozen;
    };
    this.fillers.push((fs as unknown as { fill: () => void }).fill);
    return fs;
  }

  private fillers: (() => void)[] = [];

  private selectedSection(): HTMLElement {
    const fs = section('Selected aircraft');
    this.selBox = document.createElement('div');
    this.selBox.className = 'dev-sel';
    const fields: [string, string, number, number, number][] = [
      ['x', 'x nm', -60, 60, 0.1],
      ['y', 'y nm', -60, 60, 0.1],
      ['altitude', 'Alt ft', 0, 50000, 100],
      ['heading', 'Hdg', 1, 360, 1],
      ['speed', 'Spd kt', 0, 600, 5],
    ];
    const inputs = document.createElement('div');
    inputs.className = 'dev-row';
    for (const [key, label, min, max, step] of fields) {
      const n = num(label, min, max, step);
      this.selFields.set(key, n.input);
      inputs.append(n.label);
    }
    const apply = btn('Apply', 'small', () => {
      const ac = this.host.selected();
      if (!ac) return;
      const cmd: Command = { type: 'devEdit', callsign: ac.callsign };
      for (const [k, input] of this.selFields) {
        const v = Number(input.value);
        const cur = (ac as unknown as Record<string, number>)[k];
        if (input.value !== '' && Number.isFinite(v) && Math.abs(v - cur) > 1e-6) (cmd as Record<string, unknown>)[k] = v;
      }
      this.host.command(cmd);
      this.selFor = null; // reload the fields
    });
    const place = btn('Move by click', 'small', () => {
      const ac = this.host.selected();
      if (!ac) return;
      this.host.armPick((p) => this.host.command({ type: 'devEdit', callsign: ac.callsign, x: round1(p.x), y: round1(p.y) }));
    });
    const remove = btn('Remove', 'small danger', () => {
      const ac = this.host.selected();
      if (ac) this.host.command({ type: 'devRemove', callsign: ac.callsign });
    });
    this.selJson = document.createElement('pre');
    this.selJson.className = 'dev-json';
    fs.append(this.selBox, inputs, row(apply, place, remove), this.selJson);
    this.fillers.push(() => {
      const ac = this.host.selected();
      this.selBox.textContent = ac
        ? `${ac.callsign} · ${ac.type} · ${ac.status}${ac.status !== 'airborne' ? ' (only airborne aircraft can be moved)' : ''}`
        : 'Click an aircraft on the scope or its strip.';
      if (!ac) {
        this.selJson.textContent = '';
        this.selFor = null;
        return;
      }
      if (this.selFor !== ac.id) {
        this.selFor = ac.id;
        for (const [k, input] of this.selFields) {
          const v = (ac as unknown as Record<string, number>)[k];
          input.value = k === 'x' || k === 'y' ? v.toFixed(1) : String(Math.round(v));
        }
      }
      this.selJson.textContent = JSON.stringify(ac, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v), 1);
    });
    return fs;
  }

  private spawnSection(): HTMLElement {
    const fs = section('Add aircraft');
    const type = document.createElement('select');
    for (const t of TYPE_DATA) type.add(new Option(`${t.type} ${t.name}`, t.type));
    const kind = document.createElement('select');
    kind.add(new Option('Arrival', 'arr'));
    kind.add(new Option('Departure', 'dep'));
    const callsign = document.createElement('input');
    callsign.placeholder = 'Callsign (auto)';
    callsign.size = 9;
    const alt = num('Alt ft', 1000, 45000, 500);
    const hdg = num('Hdg', 1, 360, 5);
    const spd = num('Spd kt', 100, 400, 10);
    const runway = document.createElement('select');
    const exit = document.createElement('select');
    const next = () => (callsign.value.trim() || `DEV${++this.spawnCount}`).toUpperCase();
    const add = btn('Add by click on the scope', 'small', () => {
      if (kind.value === 'dep') {
        this.host.command({ type: 'devSpawn', callsign: next(), aircraftType: type.value, arrival: false, runway: runway.value, exitFix: exit.value });
        return;
      }
      this.host.armPick((p) =>
        this.host.command({
          type: 'devSpawn',
          callsign: next(),
          aircraftType: type.value,
          arrival: true,
          x: round1(p.x),
          y: round1(p.y),
          altitude: Number(alt.input.value),
          heading: hdg.input.value ? Number(hdg.input.value) : undefined,
          speed: Number(spd.input.value),
        }),
      );
    });
    const depRow = row(labelled('Runway', runway), labelled('Exit', exit));
    const arrRow = row(alt.label, hdg.label, spd.label);
    const sync = () => {
      const dep = kind.value === 'dep';
      depRow.hidden = !dep;
      arrRow.hidden = dep;
      add.textContent = dep ? 'Add holding short' : 'Add by click on the scope';
    };
    kind.addEventListener('change', sync);
    fs.append(row(kind, type, callsign), arrRow, depRow, add);
    let filledFor = '';
    this.fillers.push(() => {
      const airport = this.host.sim().scenario.airport;
      if (filledFor === airport.icao) return;
      filledFor = airport.icao;
      runway.replaceChildren(...airport.runways.map((r) => new Option(r.id, r.id)));
      exit.replaceChildren(...airport.fixes.filter((f) => f.kind === 'exit').map((f) => new Option(f.name, f.name)));
      alt.input.value = String(6000 + altitudeBase(airport));
      spd.input.value = '250';
      hdg.input.value = '';
      hdg.input.placeholder = 'to field';
      sync();
    });
    return fs;
  }

  private tuningSection(title: string, fields: TuningField[]): HTMLElement {
    const fs = section(title);
    fs.classList.add('dev-tuning');
    for (const f of fields) {
      const def = DEFAULT_TUNING[f.key];
      let input: HTMLInputElement;
      let label: HTMLElement;
      if (typeof def === 'boolean') {
        const c = check(f.label);
        input = c.input;
        label = c.label;
        input.addEventListener('change', () => this.host.command({ type: 'devTune', callsign: '', tuning: { [f.key]: input.checked } }));
      } else {
        const n = num(f.label + (f.unit ? ` (${f.unit})` : ''), f.min ?? -1e9, f.max ?? 1e9, f.step ?? 1);
        input = n.input;
        label = n.label;
        label.classList.add('dev-num');
        input.title = `Normal: ${String(def)}`;
        input.addEventListener('change', () => {
          const v = Number(input.value);
          if (input.value === '' || !Number.isFinite(v)) return;
          this.host.command({ type: 'devTune', callsign: '', tuning: { [f.key]: v } });
        });
      }
      this.tuningInputs.set(f.key, input);
      fs.append(label);
    }
    return fs;
  }

  /** The autonomous controller's own settings (the Auto button): spacing, departure gaps, flow control, holding point. */
  private autoSection(): HTMLElement {
    const fs = section('Autonomous controller (Auto)');
    fs.classList.add('dev-tuning');
    for (const f of AUTO_FIELDS) {
      const n = num(f.label + (f.unit ? ` (${f.unit})` : ''), f.min, f.max, f.step);
      n.label.classList.add('dev-num');
      n.input.title = `Tuned default: ${DEFAULT_PARAMS[f.key]}`;
      n.input.addEventListener('change', () => {
        const v = Number(n.input.value);
        if (n.input.value === '' || !Number.isFinite(v)) return;
        this.host.auto.set({ [f.key]: Math.min(f.max, Math.max(f.min, v)) });
        this.refresh(true);
      });
      this.autoInputs.set(f.key, n.input);
      fs.append(n.label);
    }
    const note = document.createElement('p');
    note.className = 'dev-note';
    note.textContent = 'Applies at the controller\'s next step. The commands it sends are saved with the session, so replays stay exact. Safe limits only: the safety layer cannot be switched off.';
    fs.append(note, btn('Reset to tuned defaults', 'link', () => { this.host.auto.reset(); this.refresh(true); }));
    return fs;
  }

  private refresh(full: boolean): void {
    const sim = this.host.sim();
    const ap = this.host.auto.params();
    for (const [k, input] of this.autoInputs) {
      if (!full && document.activeElement === input) continue;
      const v = ap[k as keyof AutoParams];
      input.value = String(v);
      input.closest('label')?.classList.toggle('changed', v !== DEFAULT_PARAMS[k as keyof AutoParams]);
    }
    const t = sim.getTuning();
    for (const [k, input] of this.tuningInputs) {
      if (!full && document.activeElement === input) continue;
      const v = t[k as keyof Tuning];
      if (input.type === 'checkbox') input.checked = Boolean(v);
      else input.value = String(v);
      const def = DEFAULT_TUNING[k as keyof Tuning];
      input.closest('label')?.classList.toggle('changed', v !== def);
    }
    for (const fill of this.fillers) fill();
    // Runway checkboxes: forced set, or the wind's choice greyed.
    const airport = sim.scenario.airport;
    const inUse = sim.getState().runwaysInUse;
    if (this.runwayBoxes.childElementCount !== airport.runways.length) {
      this.runwayBoxes.replaceChildren(
        ...airport.runways.map((r) => {
          const c = check(r.id);
          c.input.dataset.rwy = r.id;
          c.input.addEventListener('change', () => {
            const ids = [...this.runwayBoxes.querySelectorAll<HTMLInputElement>('input[data-rwy]')].filter((i) => i.checked).map((i) => i.dataset.rwy!);
            this.host.command({ type: 'devTune', callsign: '', tuning: { runwaysOverride: ids } });
          });
          return c.label;
        }),
      );
    }
    for (const i of this.runwayBoxes.querySelectorAll<HTMLInputElement>('input[data-rwy]')) i.checked = inUse.includes(i.dataset.rwy!);
    this.runwayBoxes.classList.toggle('forced', t.runwaysOverride !== null);
  }
}

// ---------------------------------------------------------------------------

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function section(title: string): HTMLFieldSetElement {
  const fs = document.createElement('fieldset');
  const l = document.createElement('legend');
  l.textContent = title;
  fs.append(l);
  return fs;
}

function btn(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function num(text: string, min: number, max: number, step: number): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement('label');
  const span = document.createElement('span');
  span.textContent = text;
  const input = document.createElement('input');
  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  label.append(span, input);
  return { label, input };
}

function check(text: string): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement('label');
  label.className = 'check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  label.append(input, ` ${text}`);
  return { label, input };
}

function labelled(text: string, el: HTMLElement): HTMLLabelElement {
  const label = document.createElement('label');
  const span = document.createElement('span');
  span.textContent = text;
  label.append(span, el);
  return label;
}

function row(...els: HTMLElement[]): HTMLDivElement {
  const d = document.createElement('div');
  d.className = 'dev-row';
  d.append(...els);
  return d;
}

function rowTitled(title: string, ...els: HTMLElement[]): HTMLDivElement {
  const d = row(...els);
  const t = document.createElement('span');
  t.className = 'dev-row-title';
  t.textContent = title;
  d.prepend(t);
  return d;
}

/** Drag the panel by its title bar. */
function makeDraggable(panel: HTMLElement, handle: HTMLElement): void {
  let start: { x: number; y: number; left: number; top: number } | null = null;
  handle.addEventListener('pointerdown', (ev) => {
    if ((ev.target as HTMLElement).closest('button')) return;
    const r = panel.getBoundingClientRect();
    start = { x: ev.clientX, y: ev.clientY, left: r.left, top: r.top };
    handle.setPointerCapture(ev.pointerId);
  });
  handle.addEventListener('pointermove', (ev) => {
    if (!start) return;
    panel.style.left = `${Math.max(0, start.left + ev.clientX - start.x)}px`;
    panel.style.top = `${Math.max(0, start.top + ev.clientY - start.y)}px`;
    panel.style.right = 'auto';
    panel.style.margin = '0';
  });
  handle.addEventListener('pointerup', () => {
    start = null;
  });
}
