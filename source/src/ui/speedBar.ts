/**
 * The speed bar under the side panel: a Pause/Play button on the left, a slider with ruler
 * labels for the normal speeds in the middle and, optionally, a separate button for the fast
 * speed on the right. The fast speed is kept off the slider so that dragging to 8x can never
 * overshoot into it.
 */

export type Speed = number | 'max';

export interface SpeedBarOptions {
  /** Prefix for element ids, e.g. 'speed' or 'g-speed'. */
  id: string;
  /** Slider stops, slowest first. */
  steps: readonly number[];
  /** Speed of the separate fast button, or null for no button. */
  fast: number | null;
  onChange: (speed: Speed) => void;
  /** Where focus goes after a click (the command line). */
  refocus?: () => void;
}

const PAUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14"/><path d="M16 5v14"/></svg>';
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';

export class SpeedBar {
  private readonly pauseBtn: HTMLButtonElement;
  private readonly slider: HTMLInputElement;
  private readonly fastBtn: HTMLButtonElement | null;
  private readonly ruler: HTMLElement;
  private current: Speed = 0;
  /** The last running speed, which Play resumes. */
  private resumeTo: Speed = 1;
  /** The last slider speed, which the fast button returns to. */
  private sliderSpeed: number;

  constructor(
    root: HTMLElement,
    private readonly opts: SpeedBarOptions,
  ) {
    root.replaceChildren();
    root.classList.add('speed-bar');
    root.setAttribute('aria-label', 'Simulation speed');
    this.sliderSpeed = opts.steps[0];

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.id = `${opts.id}-pause`;
    this.pauseBtn.className = 'speed-btn speed-pause';
    this.pauseBtn.addEventListener('click', () => {
      this.change(this.current === 0 ? this.resumeTo : 0);
    });

    const wrap = document.createElement('div');
    wrap.className = 'speed-track';
    this.slider = document.createElement('input');
    this.slider.type = 'range';
    this.slider.id = opts.id;
    this.slider.min = '0';
    this.slider.max = String(opts.steps.length - 1);
    this.slider.step = '1';
    this.slider.value = '0';
    this.slider.setAttribute('aria-label', 'Speed');
    this.slider.addEventListener('input', () => this.change(opts.steps[Number(this.slider.value)] ?? opts.steps[0]));
    this.slider.addEventListener('change', () => opts.refocus?.());
    // Clicking the slider while paused or fast picks the speed under the pointer, even if it equals
    // the remembered slider value (no input event fires then).
    this.slider.addEventListener('pointerup', () => {
      const v = opts.steps[Number(this.slider.value)];
      if (v !== undefined && v !== this.current) this.change(v);
    });
    this.ruler = document.createElement('div');
    this.ruler.className = 'speed-ruler';
    this.ruler.setAttribute('aria-hidden', 'true');
    opts.steps.forEach((s, i) => {
      const mark = document.createElement('span');
      mark.className = 'speed-mark';
      mark.style.setProperty('--at', String(opts.steps.length > 1 ? i / (opts.steps.length - 1) : 0));
      mark.textContent = `${s}×`;
      mark.dataset.speed = String(s);
      mark.addEventListener('click', () => this.change(s));
      this.ruler.append(mark);
    });
    wrap.append(this.slider, this.ruler);

    root.append(this.pauseBtn, wrap);
    if (opts.fast !== null) {
      const fast = opts.fast;
      this.fastBtn = document.createElement('button');
      this.fastBtn.type = 'button';
      this.fastBtn.id = `${opts.id}-fast`;
      this.fastBtn.className = 'speed-btn speed-fast';
      this.fastBtn.textContent = `${fast}×`;
      this.fastBtn.title = `Fast forward at ${fast}× (press again to go back to ${this.sliderSpeed}×)`;
      this.fastBtn.addEventListener('click', () => {
        this.change(this.current === fast ? this.sliderSpeed : fast);
      });
      root.append(this.fastBtn);
    } else {
      this.fastBtn = null;
    }
    this.show();
  }

  get speed(): Speed {
    return this.current;
  }

  /** Set the speed from code (no callback). */
  set(v: Speed): void {
    this.current = v;
    if (v !== 0) this.resumeTo = v;
    if (typeof v === 'number' && this.opts.steps.includes(v)) this.sliderSpeed = v;
    this.show();
  }

  private change(v: Speed): void {
    this.set(v);
    this.opts.onChange(v);
    this.opts.refocus?.();
  }

  private show(): void {
    const v = this.current;
    const onSlider = typeof v === 'number' && this.opts.steps.includes(v);
    this.slider.value = String(Math.max(0, this.opts.steps.indexOf(this.sliderSpeed)));
    this.slider.classList.toggle('idle', !onSlider);
    for (const m of this.ruler.children) {
      (m as HTMLElement).classList.toggle('on', onSlider && (m as HTMLElement).dataset.speed === String(v));
    }
    const paused = v === 0;
    this.pauseBtn.innerHTML = paused ? PLAY_ICON : PAUSE_ICON;
    this.pauseBtn.setAttribute('aria-pressed', String(paused));
    const resume = this.resumeTo === 'max' ? 'max speed' : `${this.resumeTo}×`;
    this.pauseBtn.title = paused ? `Resume at ${resume}` : 'Pause';
    this.pauseBtn.setAttribute('aria-label', paused ? `Resume at ${resume}` : 'Pause');
    if (this.fastBtn) {
      const on = v === this.opts.fast;
      this.fastBtn.setAttribute('aria-pressed', String(on));
      this.fastBtn.title = on
        ? `Back to ${this.sliderSpeed}×`
        : `Fast forward at ${this.opts.fast}×`;
    }
  }
}
