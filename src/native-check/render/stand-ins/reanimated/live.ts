import type { Phone } from '../../phone.js';
import { RenderError } from '../../errors.js';

type Values = Record<string, unknown>;

/** What useAnimatedStyle and useAnimatedProps return. */
export interface Handle {
  initial: { value: Values; updater: () => Values };
  viewDescriptors: {
    /** the shared list of views that play it, which also names the handle when values arrive */
    shareableViewDescriptors: object;
    add(view: { tag: object }, updater: unknown): void;
    remove(tag: object): void;
    has(tag: object): boolean;
  };
  styleUpdaterContainer: unknown;
}

export const isHandle = (value: unknown): value is Handle => typeof value === 'object' && value !== null && 'viewDescriptors' in value;

/**
 * The values animated styles have now. On a phone they go from the UI thread to the views and React never hears of
 * them; here they are kept by the handle they came from, for the tree to read.
 */
export class LiveValues {
  private readonly now = new WeakMap<object, Values>();

  constructor(private readonly phone: Phone) {}

  /** Stands where the library sends new values to native. */
  readonly receive = (views: object, values: Values, areProps?: boolean): void => {
    if (areProps) {
      for (const [name, value] of Object.entries(values)) if (typeof value === 'number' && !Number.isFinite(value)) throw new RenderError('prop', `An animated prop, ${name}, becomes ${value}.`);
    } else this.phone.checkStyle('an animated style', values);
    this.now.set(views, { ...this.now.get(views), ...values });
  };

  of(handle: Handle): Values {
    return { ...handle.initial.value, ...this.now.get(handle.viewDescriptors.shareableViewDescriptors) };
  }
}
