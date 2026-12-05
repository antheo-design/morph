import type { EmittedFile } from '../../../../types.js';
import { importPath } from '../../../shared/layout.js';
import { SLIDER_LOGIC_SOURCE } from '../../../svelte/radix/cores/slider-logic.js';
import { NG_SLIDER_SOURCE } from './slider.js';
import { NG_ALERT_DIALOG_SOURCE } from './alert-dialog.js';
import { PRESENCE_SOURCE } from '../../../svelte/radix/cores/presence.js';
import { MODAL_LAYER_SOURCE } from '../../../svelte/radix/cores/modal-layer.js';

/**
 * M3: Radix packages morph writes itself for Angular (headless cores): standalone directives with Radix's props as
 * inputs and its callbacks as outputs, strictly typed, importing nothing but Angular, mapped through the same part
 * tables as radix-ng's (packages.ts), with a directive's `from` naming the core (`morph:slider`). The files are written
 * into the output once per conversion, only when a converted file uses the package (its directives are imported).
 */
export const NG_CORE_PREFIX = 'morph:';

/** Each core's files, by path in the output (under `radix-cores/`), the first the one its directives come from. */
export const NG_CORES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  slider: { 'radix-cores/slider.ts': NG_SLIDER_SOURCE, 'radix-cores/slider-logic.ts': SLIDER_LOGIC_SOURCE },
  'alert-dialog': { 'radix-cores/alert-dialog.ts': NG_ALERT_DIALOG_SOURCE, 'radix-cores/presence.ts': PRESENCE_SOURCE, 'radix-cores/modal-layer.ts': MODAL_LAYER_SOURCE },
};

/** Per conversion (keyed by its diagnostics list): the cores its files import. */
const used = new WeakMap<object, Set<string>>();

/**
 * Where a directive of a map is imported from in a file written at `outPath`: a core's file (recorded as used), or the
 * package entry point the map names.
 */
export function angularRadixSource(from: string, outPath: string, conversion: object, helperPath: ((name: string) => string) | undefined): string {
  if (!from.startsWith(NG_CORE_PREFIX)) return from;
  const pkg = from.slice(NG_CORE_PREFIX.length);
  const files = NG_CORES[pkg];
  const main = files ? Object.keys(files)[0] : undefined;
  if (!main) return from;
  const set = used.get(conversion) ?? new Set<string>();
  set.add(pkg);
  used.set(conversion, set);
  return importPath(outPath, helperPath?.(main) ?? main);
}

/** The files of the cores the conversion's files import; nothing when none does. */
export function angularCoreFiles(conversion: object, helperPath: (name: string) => string): EmittedFile[] {
  const pkgs = used.get(conversion);
  if (!pkgs?.size) return [];
  const out: EmittedFile[] = [];
  for (const pkg of [...pkgs].sort()) {
    for (const [path, contents] of Object.entries(NG_CORES[pkg] ?? {})) {
      out.push({ path: helperPath(path), contents, kind: 'module' });
    }
  }
  return out;
}
