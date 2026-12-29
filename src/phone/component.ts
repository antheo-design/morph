import { posix, resolve } from 'node:path';
import { makeProject } from '../analyzer/deps.js';
import { instrument } from '../capsule/instrument/index.js';
import { stayingLine } from '../capsule/instrument/outside.js';
import type { FormUnit } from '../form/types.js';
import { brokenBy } from '../live/broken.js';
import { outsideIn, ownForms } from '../live/component.js';
import { compileFile } from '../pipeline.js';
import { readReact } from '../readers/react/index.js';
import type { Diagnostic, ProjectOptions, Status } from '../types.js';
import { MorphError } from '../utils/errors.js';

/** A component as the phone app holds it: converted to React Native, with its state ready to be packed. */
export interface PhoneComponent {
  name: string;
  status: Status;
  diagnostics: Diagnostic[];
  /** the files of `src/component/` in the app, and `src/shown.ts`; empty when the component could not be converted */
  files: Map<string, string>;
  /** state that will not travel, one sentence each */
  staying: string[];
}

export interface PhoneComponentOptions extends ProjectOptions {
  /** the component by the name its file exports it under */
  name: string;
  props: Readonly<Record<string, unknown>>;
  /** props that are functions: nobody on the phone listens to them, but the component may call them */
  calls: readonly string[];
  children: string | null;
  signal?: AbortSignal;
}

const FOLDER = 'src/component';
const CODE = /\.[cm]?[jt]sx?$/;

export async function phoneComponent(file: string, { name, props, calls, children, ...options }: PhoneComponentOptions): Promise<PhoneComponent> {
  const { file: entry, targets, analysis } = await compileFile(file, { ...options, targets: ['react-native'], typecheck: false });
  const result = targets[0];
  if (!result) throw new Error('the compiler gave no React Native result');
  // a file of it is missing or half written: the app keeps the component as it was
  const project = makeProject(resolve(file), options);
  const broken = brokenBy(analysis, project);
  if (broken !== null) throw new MorphError('unread-file', broken);
  const written = new Map(result.files.filter((f) => f.kind !== 'report').map((f) => [f.path, f.contents]));
  const out: PhoneComponent = { name, status: result.status, diagnostics: result.diagnostics, files: new Map(), staying: [] };
  if (!result.validated || !written.has(entry)) return out;

  // the native file is React still, so its own forms say what its state is called: the names are those of the React file
  const units = [...written].filter(([path]) => CODE.test(path) && !path.startsWith('morph-native/')).map(([path, code]) => readReact({ file: path, code, files: written }));
  const exported = exportOf(units, entry, name);
  const { files, skipped, resets, boxes } = instrument('react', written, units, units);
  for (const [path, code] of files) out.files.set(`${FOLDER}/${path}`, code.replace(/(?<=\bfrom\s*['"])morph:capsule\//g, `${up(path)}capsule/runtime/`));
  out.files.set('src/shown.ts', shownFile({ name, exported, from: `./component/${entry.replace(CODE, '')}`, props: children === null ? props : { ...props, children }, calls, resets, boxes }));
  // what a package or a file keeps is found in the person's own files: the native ones have other packages
  const outside = outsideIn(ownForms(analysis, project).react, project);
  out.staying = [...[...skipped, ...outside].map(stayingLine), ...units.flatMap((unit) => unit.unread.map((u) => `${u.message} (${u.at.file}, line ${u.at.line})`))];
  return out;
}

/** from a file under `src/component/` to `src/` */
const up = (path: string): string => '../'.repeat(posix.normalize(path).split('/').length);

/** `default` when the file gives the component no other name. */
function exportOf(units: readonly FormUnit[], entry: string, name: string): string {
  const component = units.find((unit) => unit.file === entry)?.components.find((c) => c.name === name || c.exportedAs === name);
  return component?.isDefault ? 'default' : (component?.exportedAs ?? name);
}

interface ShownText {
  name: string;
  exported: string;
  from: string;
  props: Readonly<Record<string, unknown>>;
  calls: readonly string[];
  resets: readonly string[];
  boxes: readonly string[];
}

/** What stands in `src/shown.ts` of the app (phone-app/src/shown.ts is the empty one it is typed by). */
export function shownFile({ name, exported, from, props, calls, resets, boxes }: ShownText): string {
  const named = exported === 'default' ? 'default as Component' : exported === 'Component' ? 'Component' : `${exported} as Component`;
  const given = [...Object.entries(props).map(([prop, value]) => `    ${JSON.stringify(prop)}: ${JSON.stringify(value)},`), ...calls.map((prop) => `    ${JSON.stringify(prop)}: () => {},`)];
  return `import type { ComponentType } from 'react';
import { ${named} } from '${from}';

/** The component this app shows, and what opening a state in it has to know. Morph writes this file. */
export interface Shown {
  name: string;
  Component: ComponentType<Record<string, unknown>>;
  props: Record<string, unknown>;
  /** state that an effect sets as the component starts, and values kept in refs, as \`Component/name\` */
  resets: readonly string[];
  boxes: readonly string[];
}

export const shown: Shown = {
  name: ${JSON.stringify(name)},
  Component: Component as unknown as ComponentType<Record<string, unknown>>,
  props: {${given.length ? `\n${given.join('\n')}\n  ` : ''}},
  resets: ${JSON.stringify(resets)},
  boxes: ${JSON.stringify(boxes)},
};
`;
}
