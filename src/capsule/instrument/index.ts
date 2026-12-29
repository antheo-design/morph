import type { FormSource, FormUnit } from '../../form/types.js';
import { instrumentAngular } from './angular.js';
import { planOutput, planReact, type InstrumentPlan, type SpotOwner } from './plan.js';
import { instrumentReact } from './react.js';
import { resetsOf } from './resets.js';
import { instrumentSvelte } from './svelte.js';
import { instrumentVue } from './vue.js';

/**
 * A copy of a component's files that can be packed and opened. The copy does what the original does; it only also tells
 * the capsule's runtime (../runtime) what its state is called, how to read it, and what to start it with.
 */
export interface Instrumented {
  code: string;
  /** state that will not travel, because the way it is written is not followed: said, never silent */
  skipped: { owner: string; name: string; why: string }[];
}

export type InstrumentTarget = Exclude<FormSource, 'react-native'>;

const WRITERS: Record<InstrumentTarget, (code: string, file: string, owners: readonly SpotOwner[]) => Instrumented> = {
  react: instrumentReact,
  vue: instrumentVue,
  svelte: instrumentSvelte,
  angular: instrumentAngular,
};

export interface InstrumentedFiles {
  files: Map<string, string>;
  skipped: Instrumented['skipped'];
  /** what opening a capsule has to know about the component (runtime/store.ts, `opened`) */
  resets: string[];
  boxes: string[];
}

/** `files`: every code file of the target by path. `output`: their forms; for React itself, the same as `react`. */
export function instrument(target: InstrumentTarget, files: ReadonlyMap<string, string>, react: readonly FormUnit[], output: readonly FormUnit[]): InstrumentedFiles {
  const plan: InstrumentPlan = target === 'react' ? planReact(react) : planOutput(react, output);
  const out = new Map(files);
  const skipped: Instrumented['skipped'] = [];
  for (const [file, owners] of plan.files) {
    const code = files.get(file);
    if (code === undefined) continue;
    const done = WRITERS[target](code, file, owners);
    out.set(file, done.code);
    skipped.push(...done.skipped);
    for (const owner of owners) for (const stays of owner.staying) skipped.push({ owner: owner.as, ...stays });
  }
  const owners = [...plan.files.values()].flat();
  const boxes = owners.flatMap((o) => o.spots.filter((s) => s.kind === 'box').map((s) => `${o.as}/${s.as}`));
  return { files: out, skipped, boxes, resets: react.flatMap((unit) => [...unit.components, ...unit.hooks].flatMap((of) => [...resetsOf(of)].map((cell) => `${of.name}/${cell}`))) };
}
