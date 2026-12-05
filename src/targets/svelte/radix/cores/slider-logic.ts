/**
 * Radix Slider's behaviour (`@radix-ui/react-slider`, read from its installed source) as plain TypeScript with no
 * framework, written into the output by the Svelte and the Angular slider cores (once per conversion that uses the
 * package). It holds what Radix's Slider root holds: the values (controlled while `value` is given, else its own from
 * `defaultValue`, read once), the thumb a key or a drag moves, the keys (Arrow ±step, PageUp / PageDown and Shift+Arrow
 * ±10 steps, Home min, End max, the back keys flipped for right to left and `inverted`), the pointer (a press on the
 * track moves the nearest thumb there and focuses it, a drag follows the pointer under capture, the release commits),
 * and the geometry each part renders (the range's edges, each thumb's place kept inside the track by its size).
 */
export const SLIDER_LOGIC_SOURCE = `export type SliderOrientation = 'horizontal' | 'vertical';
export type SliderDirection = 'ltr' | 'rtl';

/** The root's props as Radix reads them (its defaults applied). */
export interface SliderSettings {
  value: number[] | undefined;
  min: number;
  max: number;
  step: number;
  orientation: SliderOrientation;
  disabled: boolean;
  minStepsBetweenThumbs: number;
  inverted: boolean;
  /** the direction (the root's dir, else a DirectionProvider's, else ltr) */
  dir: SliderDirection;
}

/** Where a part's place is measured from, as Radix's orientation context gives it. */
export interface SliderEdges {
  startEdge: 'left' | 'right' | 'bottom' | 'top';
  endEdge: 'left' | 'right' | 'bottom' | 'top';
  size: 'width' | 'height';
  direction: 1 | -1;
}

/** What the framework gives the slider: its settings, its own values, and the callbacks. */
export interface SliderHost {
  settings(): SliderSettings;
  own(): number[];
  setOwn(values: number[]): void;
  valueChange(values: number[]): void;
  valueCommit(values: number[]): void;
  root(): HTMLElement | null;
}

const PAGE_KEYS = ['PageUp', 'PageDown'];
const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const BACK_KEYS: Record<string, string[]> = {
  'from-left': ['Home', 'PageDown', 'ArrowDown', 'ArrowLeft'],
  'from-right': ['Home', 'PageDown', 'ArrowDown', 'ArrowRight'],
  'from-bottom': ['Home', 'PageDown', 'ArrowDown', 'ArrowLeft'],
  'from-top': ['Home', 'PageDown', 'ArrowUp', 'ArrowLeft'],
};

export class RadixSliderCore {
  /** the thumb a key or a drag moves (the focused one, or the one nearest a press) */
  valueIndexToChange = 0;
  private keyboard = false;
  private before: number[] = [];
  private rect: DOMRect | undefined = undefined;
  /** the thumbs' elements, in the page's order */
  private thumbs: HTMLElement[] = [];

  constructor(private readonly host: SliderHost) {}

  get values(): number[] {
    const given = this.host.settings().value;
    return given !== undefined ? given : this.host.own();
  }

  /** A thumb's element mounted (Radix's collection): its index is its place in the page. */
  addThumb(thumb: HTMLElement): void {
    if (!this.thumbs.includes(thumb)) this.thumbs = [...this.thumbs, thumb].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  }

  removeThumb(thumb: HTMLElement): void {
    this.thumbs = this.thumbs.filter((t) => t !== thumb);
  }

  indexOf(thumb: HTMLElement | null): number {
    return thumb ? this.thumbs.indexOf(thumb) : -1;
  }

  edges(): SliderEdges {
    const s = this.host.settings();
    if (s.orientation === 'vertical') {
      const fromBottom = !s.inverted;
      return { startEdge: fromBottom ? 'bottom' : 'top', endEdge: fromBottom ? 'top' : 'bottom', size: 'height', direction: fromBottom ? 1 : -1 };
    }
    const ltr = s.dir === 'ltr';
    const fromLeft = (ltr && !s.inverted) || (!ltr && s.inverted);
    return { startEdge: fromLeft ? 'left' : 'right', endEdge: fromLeft ? 'right' : 'left', size: 'width', direction: fromLeft ? 1 : -1 };
  }

  percent(value: number): number {
    const s = this.host.settings();
    return clamp((100 / (s.max - s.min)) * (value - s.min), 0, 100);
  }

  /** The range's start and end offsets, in percent of the track. */
  range(): { start: number; end: number } {
    const values = this.values;
    const percentages = values.map((v) => this.percent(v));
    return { start: values.length > 1 ? Math.min(...percentages) : 0, end: 100 - Math.max(...percentages) };
  }

  /** How far a thumb of this size is moved so it stays inside the track (Radix's getThumbInBoundsOffset). */
  thumbOffset(size: number | undefined, percent: number): number {
    if (!size) return 0;
    const direction = this.edges().direction;
    const half = size / 2;
    const offset = linear([0, 50], [0, half]);
    return (half - offset(percent) * direction) * direction;
  }

  label(index: number): string | undefined {
    const count = this.values.length;
    if (count > 2) return 'Value ' + (index + 1) + ' of ' + count;
    if (count === 2) return ['Minimum', 'Maximum'][index];
    return undefined;
  }

  private setValues(next: (prev: number[]) => number[]): void {
    const given = this.host.settings().value;
    if (given !== undefined) {
      const value = next(given);
      if (value !== given) this.changed(value);
      return;
    }
    const prev = this.host.own();
    const value = next(prev);
    if (value === prev) return;
    this.host.setOwn(value);
    this.changed(value);
  }

  /** Radix's onChange: the changed thumb takes focus (shown as keyboard focus after a key), then the callback. */
  private changed(values: number[]): void {
    this.thumbs[this.valueIndexToChange]?.focus({ preventScroll: true, focusVisible: this.keyboard } as FocusOptions);
    this.keyboard = false;
    this.host.valueChange(values);
  }

  private update(value: number, atIndex: number, commit: boolean): void {
    const s = this.host.settings();
    const decimals = decimalCount(s.step);
    const snapped = round(Math.round((value - s.min) / s.step) * s.step + s.min, decimals);
    const nextValue = clamp(snapped, s.min, s.max);
    const distance = s.minStepsBetweenThumbs * s.step;
    this.setValues((prev) => {
      const nextValues = [...prev];
      nextValues[atIndex] = nextValue;
      nextValues.sort((a, b) => a - b);
      if (!hasMinSteps(nextValues, distance)) return prev;
      this.valueIndexToChange = nextValues.indexOf(nextValue);
      const changed = String(nextValues) !== String(prev);
      if (changed && commit) this.host.valueCommit(nextValues);
      return changed ? nextValues : prev;
    });
  }

  private fromPointer(event: PointerEvent): number {
    const s = this.host.settings();
    const root = this.host.root();
    const rect = this.rect ?? root?.getBoundingClientRect();
    if (!rect) return s.min;
    this.rect = rect;
    if (s.orientation === 'vertical') {
      const output: [number, number] = !s.inverted ? [s.max, s.min] : [s.min, s.max];
      return linear([0, rect.height], output)(event.clientY - rect.top);
    }
    const fromLeft = this.edges().startEdge === 'left';
    return linear([0, rect.width], fromLeft ? [s.min, s.max] : [s.max, s.min])(event.clientX - rect.left);
  }

  /** The root's keydown, after the caller's own handler. */
  keydown(event: KeyboardEvent): void {
    const s = this.host.settings();
    if (event.key === 'Home') {
      if (!s.disabled) {
        this.keyboard = true;
        this.update(s.min, 0, true);
      }
      event.preventDefault();
    } else if (event.key === 'End') {
      if (!s.disabled) {
        this.keyboard = true;
        this.update(s.max, this.values.length - 1, true);
      }
      event.preventDefault();
    } else if (PAGE_KEYS.concat(ARROW_KEYS).includes(event.key)) {
      if (!s.disabled) {
        const edges = this.edges();
        const slide = s.orientation === 'vertical' ? (edges.direction === 1 ? 'from-bottom' : 'from-top') : edges.direction === 1 ? 'from-left' : 'from-right';
        const back = (BACK_KEYS[slide] ?? []).includes(event.key);
        this.keyboard = true;
        const skip = PAGE_KEYS.includes(event.key) || (event.shiftKey && ARROW_KEYS.includes(event.key));
        const atIndex = this.valueIndexToChange;
        const current = this.values[atIndex] ?? s.min;
        this.update(nextStep(current, s.min, s.step, back ? -1 : 1, skip ? 10 : 1), atIndex, true);
      }
      event.preventDefault();
    }
  }

  /** The root's pointerdown, after the caller's own handler. */
  pointerdown(event: PointerEvent): void {
    const s = this.host.settings();
    if (!s.disabled) {
      this.before = this.values;
      this.keyboard = false;
    }
    if (event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof HTMLElement || target instanceof SVGElement)) return;
    target.setPointerCapture(event.pointerId);
    event.preventDefault();
    if (target instanceof HTMLElement && this.thumbs.includes(target)) target.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    else if (!s.disabled) {
      const value = this.fromPointer(event);
      const values = this.values;
      let closest = 0;
      if (values.length > 1) {
        const distances = values.map((v) => Math.abs(v - value));
        closest = distances.indexOf(Math.min(...distances));
      }
      this.update(value, closest, false);
    }
  }

  pointermove(event: PointerEvent): void {
    const target = event.target;
    if ((target instanceof HTMLElement || target instanceof SVGElement) && target.hasPointerCapture(event.pointerId) && !this.host.settings().disabled) this.update(this.fromPointer(event), this.valueIndexToChange, false);
  }

  pointerup(event: PointerEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement || target instanceof SVGElement) || !target.hasPointerCapture(event.pointerId)) return;
    target.releasePointerCapture(event.pointerId);
    if (this.host.settings().disabled) return;
    this.rect = undefined;
    const values = this.values;
    if (String(values) !== String(this.before)) this.host.valueCommit(values);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function linear(input: [number, number], output: [number, number]): (value: number) => number {
  return (value) => {
    if (input[0] === input[1] || output[0] === output[1]) return output[0];
    const ratio = (output[1] - output[0]) / (input[1] - input[0]);
    return output[0] + ratio * (value - input[0]);
  };
}

function decimalCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const text = value.toString();
  if (text.includes('e')) {
    const [coefficient = '', exponent = '0'] = text.split('e');
    return Math.max(0, (coefficient.split('.')[1] ?? '').length - Number(exponent));
  }
  return (text.split('.')[1] ?? '').length;
}

function round(value: number, decimals: number): number {
  const rounder = Math.pow(10, decimals);
  return Math.round(value * rounder) / rounder;
}

function hasMinSteps(values: number[], distance: number): boolean {
  if (distance <= 0) return true;
  const steps = values.slice(0, -1).map((v, i) => (values[i + 1] ?? v) - v);
  return Math.min(...steps) >= distance;
}

function nextStep(value: number, min: number, step: number, direction: 1 | -1, multiplier: number): number {
  const decimals = decimalCount(step);
  const fromMin = (value - min) / step;
  const nearest = Math.round(fromMin);
  const aligned = round(nearest * step + min, decimals) === round(value, decimals);
  const steps = aligned ? nearest + multiplier * direction : direction > 0 ? Math.ceil(fromMin) : Math.floor(fromMin);
  return round(steps * step + min, decimals);
}
`;
