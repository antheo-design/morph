import { basename, dirname, relative } from 'node:path';
import prettier from 'prettier';
import type { AnalyzeResult, Diagnostic, EmittedFile, TargetResult, WebTarget } from '../types.js';
import type { Project } from '../analyzer/deps.js';
import { toPosix } from '../utils/fs-safe.js';
import { errorMessage } from '../utils/errors.js';
import { validateAngular, validateFiles } from '../validate.js';
import { typecheckWeb } from '../typecheck/index.js';
import { ambientDeclaration, bridgeComponents, bridgeProgram, classComponents, type BridgeComponent } from './props.js';
import { angularInputs, angularWrapper, svelteWrapper, vueWrapper } from './wrappers.js';

export type { BridgeComponent, BridgeProp, PropPlan } from './props.js';

/** The costs every bridged component carries, stated in its `bridged` diagnostic. */
export const BRIDGE_COSTS =
  "Costs: React's runtime (react, react-dom) is in the bundle; the wrapper adds one element (display: contents) around React's DOM, so the page is not DOM-identical to React's component rendered alone (child and sibling selectors such as :first-child see the wrapper); the bridged part does not render on the server; context the host framework provides does not reach React, and React context does not leave it.";

const BRIDGEABLE: readonly WebTarget[] = ['vue', 'svelte', 'angular'];

/**
 * How the wrapper imports the React original from where it lives: through the project's own path alias when one covers
 * the file (`@/components/card/Card`), else as a sibling (`./Card`: the wrapper is then placed beside the original).
 */
export function importSpecifier(entry: string, project: Project): string {
  const file = toPosix(entry).replace(/\.(tsx|ts|jsx|js)$/, '');
  for (const [alias, dir] of Object.entries(project.aliases)) {
    const base = toPosix(dir);
    const prefix = base.endsWith('/') ? base : `${base}/`;
    if (file.toLowerCase().startsWith(prefix.toLowerCase())) return `${alias}${file.slice(prefix.length)}`;
  }
  return `./${basename(file)}`;
}

/** One bridged entry's shared work (TypeScript's view of the React module), made once for every target. */
export interface BridgePlan {
  components: BridgeComponent[];
  specifier: string;
  declaration: string | null;
}

export function planBridge(entry: string, project: Project, analysis: AnalyzeResult): BridgePlan {
  const wanted = analysis.components.filter((c) => c.exported).map((c) => ({ name: c.name, isDefault: c.isDefault }));
  const specifier = importSpecifier(entry, project);
  // one program answers the type questions and emits the declaration
  const program = bridgeProgram(project, [entry], { declaration: true, emitDeclarationOnly: true, noEmit: false, outDir: undefined, declarationDir: undefined, sourceMap: false, declarationMap: false });
  // X6: class components too (the analysis lists function components only)
  for (const c of classComponents(program, entry)) if (!wanted.some((w) => w.name === c.name || (w.isDefault && c.isDefault))) wanted.push(c);
  const components = bridgeComponents(program, entry, wanted, project.root);
  return { components, specifier, declaration: ambientDeclaration(program, entry, specifier) };
}

/** Where a wrapper goes: where the target's emitter puts the component (Angular: `<file>.component.ts`, others beside it). */
function wrapperPath(target: WebTarget, sourceRel: string, name: string, index: number): string {
  const dir = dirname(sourceRel);
  const prefix = dir === '.' ? '' : `${toPosix(dir)}/`;
  if (target === 'vue') return `${prefix}${name}.vue`;
  if (target === 'svelte') return `${prefix}${name}.svelte`;
  // `.component.ts`: a sibling import of the original (`./card`) must not find the wrapper itself
  return `${prefix}${basename(sourceRel).replace(/\.(tsx|ts|jsx|js)$/, '')}${index === 0 ? '' : `.${name}`}.component.ts`;
}

/**
 * Bridge mode for one target the compiler refused: a thin wrapper per exported component mounts the React original,
 * unchanged, with react-dom's createRoot. Returns the refused result with the bridge's files and status `bridged`, or
 * the refused result with the reasons the bridge could not be made (still `unsupported`).
 */
export async function bridgeResult(refused: TargetResult, plan: BridgePlan, sourceRel: string, project: Project, validate: boolean, typecheck: boolean): Promise<TargetResult> {
  const target = refused.target;
  if (target === 'react-native' || !BRIDGEABLE.includes(target)) return refused;
  const errors = refused.diagnostics.filter((d) => d.severity === 'error');
  const blocked: Diagnostic[] = [];
  const notes: Diagnostic[] = [];
  if (!plan.components.length) blocked.push({ code: 'bridge-boundary', severity: 'error', message: 'Bridge mode: the file exports no component TypeScript can see the props of, so there is nothing to mount.', file: sourceRel, target });
  if (!plan.declaration) blocked.push({ code: 'bridge-boundary', severity: 'error', message: 'Bridge mode: TypeScript emits no declaration for this file, so the wrapper has no types to import.', file: sourceRel, target });
  for (const c of plan.components) {
    const at = { file: sourceRel, target, ...(c.line ? { line: c.line } : {}) };
    for (const p of c.props) {
      if (p.plan === 'refuse') blocked.push({ code: 'bridge-boundary', severity: 'error', message: `Bridge mode: ${c.name}'s required prop ${p.name} cannot cross from ${target} into React (${p.reason}), so ${c.name} is not bridged.`, ...at });
      else if (p.plan === 'drop') notes.push({ code: 'bridge-prop-dropped', severity: 'warning', message: `Bridge mode: ${c.name}'s optional prop ${p.name} is left out of the wrapper (${p.reason}); React renders as if it was not passed.`, ...at });
      else if (p.plan === 'text') notes.push({ code: 'bridge-prop-text', severity: 'warning', message: `Bridge mode: ${c.name}'s prop ${p.name} takes text only through the wrapper (${p.reason}).`, ...at });
    }
    if (target === 'angular') {
      const inputs = new Set(angularInputs(c).map((p) => p.name));
      const missing = c.props.filter((p) => (p.plan === 'cross' || p.plan === 'text') && !inputs.has(p.name));
      const required = missing.filter((p) => !p.optional);
      if (required.length) blocked.push({ code: 'bridge-boundary', severity: 'error', message: `Bridge mode: ${c.name}'s required props ${required.map((p) => p.name).join(', ')} come from a library's types (or are not identifiers), and the Angular wrapper takes only the props the project declares as inputs.`, ...at });
      else if (missing.length) notes.push({ code: 'bridge-prop-dropped', severity: 'warning', message: `Bridge mode: the Angular wrapper takes as inputs only the props ${c.name} declares itself; ${missing.length} prop${missing.length === 1 ? '' : 's'} from a library's types (${missing.slice(0, 6).map((p) => p.name).join(', ')}${missing.length > 6 ? ', …' : ''}) are not passed.`, ...at });
      // inputs are separate values: they cannot keep a union's pairing of props (`as: 'button'` with `onPress`)
      const paired = angularInputs(c).filter((p) => p.partial);
      if (paired.length) blocked.push({ code: 'bridge-boundary', severity: 'error', message: `Bridge mode: ${c.name}'s props type is a union whose members take different props (${paired.map((p) => p.name).join(', ')}); Angular inputs are separate values and cannot keep that pairing, so ${c.name} is not bridged for Angular.`, ...at });
    }
  }
  if (blocked.length) return { ...refused, diagnostics: [...refused.diagnostics, ...blocked] };
  const made: EmittedFile[] = [];
  for (const [index, c] of plan.components.entries()) {
    const input = { component: c, specifier: plan.specifier };
    made.push({ path: wrapperPath(target, sourceRel, c.name, index), contents: target === 'vue' ? vueWrapper(input) : target === 'svelte' ? svelteWrapper(input) : angularWrapper(input), kind: 'component' });
  }
  // an ambient module for an alias import; for a sibling import, the declaration file the import finds beside the wrapper
  const declarationPath = `${dirname(sourceRel) === '.' ? '' : `${toPosix(dirname(sourceRel))}/`}${basename(sourceRel).replace(/\.(tsx|ts|jsx|js)$/, '')}${plan.specifier.startsWith('.') ? '' : '.react'}.d.ts`;
  if (plan.declaration) made.push({ path: declarationPath, contents: plan.declaration, kind: 'module' });
  // printed as the emitters' output is (Prettier); the Svelte wrapper is written already formatted
  const files = await Promise.all(
    made.map(async (f): Promise<EmittedFile> => {
      const parser = f.path.endsWith('.vue') ? 'vue' : f.path.endsWith('.ts') && !f.path.endsWith('.d.ts') ? 'typescript' : null;
      return parser ? { ...f, contents: await prettier.format(f.contents, { parser, singleQuote: true, printWidth: 120, trailingComma: 'all', vueIndentScriptAndStyle: false }) } : f;
    }),
  );
  // the wrappers pass the target's real compiler, and Vue's and Svelte's strict type check
  let problems: Diagnostic[] = [];
  try {
    if (validate) problems = target === 'angular' ? await validateAngular(files) : validateFiles(files.filter((f) => !f.path.endsWith('.d.ts')), target);
    if (validate && typecheck && !problems.length && (target === 'vue' || target === 'svelte')) {
      for (const p of await typecheckWeb(files, target, project.root)) problems.push({ code: 'type-error', severity: 'error', message: `${p.path}${p.line ? `: line ${p.line}` : ''}: ${p.message.split('\n')[0]}`, file: p.path, target });
    }
  } catch (error) {
    problems = [{ code: 'bridge-invalid', severity: 'error', message: `Bridge mode: the wrapper could not be checked: ${errorMessage(error)}`, file: sourceRel, target }];
  }
  if (problems.length) {
    const invalid = problems.map((d) => ({ ...d, code: 'bridge-invalid', severity: 'error' as const, message: `Bridge mode: the generated wrapper fails its check: ${d.message}`, target }));
    return { ...refused, diagnostics: [...refused.diagnostics, ...invalid] };
  }
  const why = errors.length ? errors.map((d) => `${d.code}${d.file ? ` ${d.file}${d.line ? `:${d.line}` : ''}` : ''}: ${d.message}`).join(' | ') : 'no error was recorded';
  const names = plan.components.map((c) => c.name).join(', ');
  const bridged: Diagnostic = {
    code: 'bridged',
    severity: 'warning',
    message: `${names} is bridged, not converted: the React original runs unchanged inside a ${target} wrapper that mounts it with react-dom's createRoot. The ${target} project must install react and react-dom, and build the original file (imported as '${plan.specifier}') with React's JSX. ${BRIDGE_COSTS} The native conversion was refused because: ${why}`,
    file: sourceRel,
    target,
  };
  // the refusal's own errors stay, as errors: the native conversion still does not exist; its warnings and notes were
  // about the refused output, which the bridge replaces, so they go with it
  return { target, status: 'bridged', files, diagnostics: [...errors, bridged, ...notes], validated: validate };
}

/** The relative path of an entry in a project, as diagnostics name it. */
export function sourceRelOf(entry: string, project: Project): string {
  return toPosix(relative(project.root, entry));
}
