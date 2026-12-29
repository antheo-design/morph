import { join, resolve } from 'node:path';
import ts from 'typescript';
import type { EmittedFile } from '../types.js';
import { resetTemplateParser } from '../utils/vue-sfc.js';
import { AMBIENT, baseOptions, createVirtualHost, key, MORPH_ROOT, messageOf, resolveWithProject } from './host.js';
import type { TypeProblem } from './index.js';

type Core = typeof import('@vue/language-core');
type Volar = typeof import('@volar/typescript');
let engine: { core: Core; volar: Volar; vueOptions: ReturnType<Core['createParsedCommandLineByJson']>['vueOptions'] } | null = null;

async function load(): Promise<NonNullable<typeof engine>> {
  if (engine) return engine;
  const coreModule = (await import('@vue/language-core')) as Core & { default?: Core };
  const volarModule = (await import('@volar/typescript')) as Volar & { default?: Volar };
  const core = coreModule.default ?? coreModule;
  const volar = volarModule.default ?? volarModule;
  // vue-tsc's defaults for a project with no vueCompilerOptions; the Vue version is read from the package's own vue
  const vueOptions = core.createParsedCommandLineByJson(ts, ts.sys, MORPH_ROOT.replace(/\\/g, '/'), {}).vueOptions;
  engine = { core, volar, vueOptions };
  return engine;
}

/**
 * Vue 3: the program vue-tsc builds. @vue/language-core turns each SFC (script, script setup and template) into
 * virtual TypeScript, @volar/typescript wraps ts.createProgram to use it and maps every error back to its place in
 * the .vue file (errors in code it wrote for itself are dropped, as vue-tsc drops them).
 */
export async function typecheckVue(files: EmittedFile[], root: string, projectRoot: string | null = null): Promise<TypeProblem[]> {
  const { core, volar, vueOptions } = await load();
  const virtual = new Map<string, string>();
  for (const f of files) virtual.set(key(resolve(root, f.path)), f.contents);
  const ambient = key(join(root, '__ambient.d.ts'));
  virtual.set(ambient, AMBIENT);
  const options: ts.CompilerOptions = { ...baseOptions(projectRoot), jsx: ts.JsxEmit.Preserve, jsxImportSource: 'vue', allowNonTsExtensions: true } as ts.CompilerOptions;
  const host = createVirtualHost(options, root, virtual, undefined, projectRoot);
  // packages the output imports from the compiled project (`class-variance-authority`) resolve where its code finds them
  if (projectRoot) resolveWithProject(host, options, root, projectRoot);
  // @vue/language-core keeps every SFC's virtual code in a registry that lives as long as the process (a language
  // server updates them in place). Every check here has its own folder, so nothing is ever updated: each one is
  // disposed after its check, or a batch keeps all of them (about 25 MB a component) until it runs out of memory.
  const disposals: (() => void)[] = [];
  const createProgram = volar.proxyCreateProgram(ts, ts.createProgram, (tsModule, createOptions) => {
    const plugin = core.createVueLanguagePlugin<string>(tsModule, createOptions.options, vueOptions, (id) => id);
    const { createVirtualCode, disposeVirtualCode } = plugin;
    if (!createVirtualCode || !disposeVirtualCode) return [plugin];
    return [
      {
        ...plugin,
        createVirtualCode(scriptId, languageId, snapshot, ctx) {
          const code = createVirtualCode.call(plugin, scriptId, languageId, snapshot, ctx);
          if (code) disposals.push(() => disposeVirtualCode.call(plugin, scriptId, code));
          return code;
        },
      },
    ];
  });
  const rootNames = [...virtual.keys()].filter((f) => f.endsWith('.vue') || f.endsWith('.ts'));
  let diagnostics: readonly ts.Diagnostic[];
  try {
    const program = createProgram({ rootNames, options, host });
    diagnostics = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  } finally {
    for (const dispose of disposals.splice(0)) dispose();
    resetTemplateParser();
  }
  const rootKey = key(root);
  const problems: TypeProblem[] = [];
  for (const d of diagnostics) {
    if (d.category !== ts.DiagnosticCategory.Error) continue;
    const file = d.file ? key(d.file.fileName) : '';
    if (file === ambient) continue;
    const inside = file.startsWith(rootKey + '/');
    const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : null;
    problems.push({ path: inside ? file.slice(rootKey.length + 1) : file || '(project)', line: inside ? line : null, message: messageOf(d) });
  }
  return problems;
}
