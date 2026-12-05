import { posix } from 'node:path';
import type { EmittedFile } from '../../../../types.js';
import { PRESENCE_SOURCE } from './presence.js';
import { SLIDER_LOGIC_SOURCE } from './slider-logic.js';
import { MODAL_LAYER_SOURCE } from './modal-layer.js';

/**
 * A Radix package morph writes for Svelte itself (M3, headless cores): Svelte 5 components with Radix's own props
 * (`value` / `defaultValue` / `onValueChange`, `asChild` as bits-ui's `child` snippet, `ref` bindable), strictly typed,
 * importing nothing but Svelte. They are written into the output once per conversion, only when a converted file uses
 * the package: a barrel (`radix-cores.ts`, exporting one namespace per package, as bits-ui exports its parts) and, beside
 * it, a folder of the same name holding each package's files.
 */
export interface SvelteCore {
  /** the namespace the barrel exports (`Collapsible`): the emitter imports it as it imports bits-ui's */
  ns: string;
  /** the parts the namespace has (`Root`, `Trigger`), each a component and a `<Part>Props` type */
  parts: readonly string[];
  /** the package's files, by path inside its folder (`Root.svelte`, `index.ts`) */
  files: Readonly<Record<string, string>>;
  /** the package uses the shared Presence (`../presence.ts`) */
  presence?: boolean;
  /** the package uses a framework-free logic file beside the folders (`../slider-logic.ts`) */
  logic?: 'slider' | 'modal-layer';
  /** other cores whose files the package's files import (the slider reads the direction core's context) */
  requires?: readonly string[];
  /** the package's parts take the props of a Slot they are the child of (`slotProps`, merged by ../slot.ts) */
  slot?: boolean;
  /** the CSS custom properties Radix sets on its parts, which the core sets under the same names */
  cssVariables?: readonly string[];
}

/**
 * Radix's Slot merge (`mergeProps` of `@radix-ui/react-slot`, read from its installed source), for a part rendered as the
 * one child of a component's Slot (`<Button asChild><AlertDialog.Cancel /></Button>`): the part's own props win, class
 * names are joined (the Slot's first), styles joined (the part's last), a handler both give runs the part's first,
 * then the Slot's, and aria-describedby lists both.
 */
const SLOT_SOURCE = `type Handler = (...args: unknown[]) => unknown;

function isHandler(value: unknown): value is Handler {
  return typeof value === 'function';
}

/** The props of a Slot (a component's asChild) merged with those of the part it renders as. */
export function mergeSlot(slot: Record<string, unknown> | undefined, child: Record<string, unknown>): Record<string, unknown> {
  if (!slot) return child;
  const out: Record<string, unknown> = { ...child };
  for (const key of Object.keys(child)) {
    const theirs = slot[key];
    const own = child[key];
    if (/^on/.test(key)) {
      if (isHandler(theirs) && isHandler(own)) {
        out[key] = (...args: unknown[]) => {
          const result = own(...args);
          theirs(...args);
          return result;
        };
      } else if (theirs) out[key] = theirs;
    } else if (key === 'style') out[key] = [theirs, own].filter(Boolean).join('; ');
    else if (key === 'class') out[key] = [theirs, own].filter(Boolean).join(' ');
    else if (key === 'aria-describedby') {
      const ids = new Set([own, theirs].flatMap((v) => (typeof v === 'string' ? v.trim().split(/\\s+/) : [])).filter(Boolean));
      out[key] = ids.size ? [...ids].join(' ') : undefined;
    }
  }
  return { ...slot, ...out };
}
`;

/** The barrel the Svelte cores are imported from (its folder takes its name without `.ts`). */
export const SVELTE_CORES_FILE = 'radix-cores.ts';

/** Per conversion (keyed by its diagnostics list, as the motion helper is): the packages its files use. */
const used = new WeakMap<object, Map<string, SvelteCore>>();

/** Records that a converted file uses this package's core. */
export function useSvelteCore(conversion: object, pkg: string, core: SvelteCore): void {
  const set = used.get(conversion) ?? new Map<string, SvelteCore>();
  set.set(pkg, core);
  used.set(conversion, set);
}

/** The barrel and the used packages' files; nothing when no converted file uses a core. */
export function svelteCoreFiles(conversion: object, barrel: string): EmittedFile[] {
  const cores = used.get(conversion);
  if (!cores?.size) return [];
  const folder = barrel.replace(/\.ts$/, '');
  const name = posix.basename(folder);
  const sorted = [...cores].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const out: EmittedFile[] = [
    {
      path: barrel,
      contents: `// Radix's headless parts, written by morph for Svelte 5 (no dependency but Svelte)\n${sorted.map(([pkg, core]) => `export * as ${core.ns} from './${name}/${pkg}/index.js';`).join('\n')}\n`,
      kind: 'module',
    },
  ];
  if (sorted.some(([, core]) => core.presence)) out.push({ path: `${folder}/presence.ts`, contents: PRESENCE_SOURCE, kind: 'module' });
  if (sorted.some(([, core]) => core.logic === 'slider')) out.push({ path: `${folder}/slider-logic.ts`, contents: SLIDER_LOGIC_SOURCE, kind: 'module' });
  if (sorted.some(([, core]) => core.slot)) out.push({ path: `${folder}/slot.ts`, contents: SLOT_SOURCE, kind: 'module' });
  if (sorted.some(([, core]) => core.logic === 'modal-layer')) out.push({ path: `${folder}/modal-layer.ts`, contents: MODAL_LAYER_SOURCE, kind: 'module' });
  for (const [pkg, core] of sorted) {
    for (const [file, contents] of Object.entries(core.files)) out.push({ path: `${folder}/${pkg}/${file}`, contents, kind: file.endsWith('.svelte') ? 'component' : 'module' });
  }
  return out;
}
