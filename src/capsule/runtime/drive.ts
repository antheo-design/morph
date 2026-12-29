import { openPage, packPage } from '../page.js';
import type { Capsule, CapsuleLeft } from '../types.js';
import type { PackOptions } from '../values.js';
import { follow, opened, openState, packState, reset, type Instance, type Packing } from './store.js';

/**
 * One component on a page that can be packed, closed and opened again. The page script of each framework (src/live/entry.ts)
 * makes one with its own way to mount; nothing here knows which framework it is.
 */
export interface Mounted {
  /** Runs `write`, then resolves when all that is set shows on the page and the effects it causes have run. */
  flush: (write?: () => void) => void | Promise<void>;
  unmount: () => void | Promise<void>;
  /** The first error the component threw that its framework kept to itself (React and Vue show nothing, or half, then). */
  failed?: () => { error: unknown } | null;
  order?: (a: Instance, b: Instance) => number;
  controlled?: (field: Element) => boolean;
}

export interface Drive {
  root: string;
  resets: readonly string[];
  boxes: readonly string[];
  mount: (container: Element) => Mounted | Promise<Mounted>;
  unwrap?: PackOptions['unwrap'];
}

export interface RunningComponent {
  /** Packs the state as it is now. The component goes on. */
  pack: () => Capsule;
  /** What the capsule held that found no place here. */
  left: CapsuleLeft[];
  /**
   * Takes the state of a capsule without starting again, for two versions that go side by side. The answer names what it
   * could not take; when that is a reducer's state, only a new start with the capsule brings it.
   */
  follow: (capsule: Capsule) => Promise<CapsuleLeft[]>;
  close: () => Promise<void>;
}

/** Shows the component in an empty container, going on from a capsule when there is one (checked by `readCapsule`). */
export async function start(container: Element, drive: Drive, capsule: Capsule | null): Promise<RunningComponent> {
  const page = container.ownerDocument;
  // what a component shows outside its container (a dialog in a portal) is put on the body after this moment
  const before = new Set<Element>(page.body.children);
  const roots = (): Element[] => [container, ...[...page.body.children].filter((e) => !before.has(e) && !e.contains(container))];

  reset();
  if (capsule) openState(capsule);
  const left: CapsuleLeft[] = [];
  const giveBack = (): void => void left.push(...opened(new Set(drive.resets), new Set(drive.boxes)));
  let mounted: Mounted | null = null;
  try {
    mounted = await drive.mount(container);
    await mounted.flush();
    await mounted.flush(giveBack);
    const failure = mounted.failed?.();
    if (failure) throw failure.error;
  } catch (e) {
    giveBack(); // the next start must not take values from this capsule
    await Promise.resolve(mounted?.unmount()).catch(() => undefined);
    reset();
    throw e;
  }
  if (capsule) left.push(...openPage(roots(), capsule.elements, { controlled: mounted.controlled }));

  const packing = (): Packing => ({ root: drive.root, time: Date.now(), unwrap: drive.unwrap, order: mounted.order });
  return {
    left,
    pack: () => {
      const state = packState(packing());
      const { elements, left: stayed } = packPage(roots());
      return { ...state, elements, left: [...state.left, ...stayed] };
    },
    follow: async (next) => {
      let stuck: CapsuleLeft[] = [];
      for (let round = 0; round < ROUNDS; round++) {
        let set = false;
        await mounted.flush(() => void ({ set, stuck } = follow(next, packing())));
        if (!set) break;
      }
      return [...stuck, ...openPage(roots(), next.elements, { controlled: mounted.controlled, beside: true })];
    },
    close: async () => {
      await mounted.unmount();
      reset();
    },
  };
}

/** Enough for components inside components; two effects that undo each other must not go on for ever. */
const ROUNDS = 12;
