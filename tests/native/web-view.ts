import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { posix } from 'node:path';
import { build, type Plugin } from 'esbuild';
import type * as ReactTypes from 'react';
import type * as ReactDom from 'react-dom/client';
import { makeProject } from '../../src/analyzer/deps.js';
import { TypeOracle } from '../../src/ir/oracle.js';
import { buildGraph, lowerGraph } from '../../src/pipeline.js';
import { emitNative } from '../../src/targets/native/emit.js';
import { chooseWebParts, partDiagnostics } from '../../src/targets/native/web/index.js';
import type { Diagnostic, EmittedFile } from '../../src/types.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

export interface InWebView {
  files: EmittedFile[];
  text: (path: string) => string;
  packages: Map<string, string>;
  said: string[];
  /** why there is no web view, when there is none */
  refused: string | null;
}

/** Converts files with one of them unable to be native. The first file is the entry. */
export async function inWebView(files: Record<string, string>, cannot = Object.keys(files)[0] ?? ''): Promise<InWebView> {
  const dir = tempProject(files);
  try {
    const entry = resolve(dir.file(Object.keys(files)[0] ?? ''));
    const project = makeProject(entry, {});
    const { nodes } = buildGraph(entry, project);
    const modules = lowerGraph(nodes, project, 'react-native');
    const choice = chooseWebParts({ nodes, modules, project }, new Map([[resolve(dir.file(cannot)), 'a phone has no such thing.']]));
    if ('refused' in choice) return { files: [], text: () => '', packages: new Map(), said: [], refused: choice.refused };
    const web = [...choice.parts.values()];
    const diagnostics: Diagnostic[] = [];
    const made = await emitNative({ nodes, modules, project, oracle: new TypeOracle(project, nodes.map((n) => n.file)), diagnostics, web, passes: [] });
    return {
      ...made,
      refused: null,
      said: [...diagnostics, ...web.flatMap(partDiagnostics)].map((d) => `${d.code} ${d.file}: ${d.message}`),
      text: (path) => {
        const found = made.files.find((f) => f.path === path);
        if (!found) throw new Error(`no ${path} (${made.files.map((f) => f.path).join(', ')})`);
        return found.contents;
      },
    };
  } finally {
    dir.remove();
  }
}

const KIT_FILE = join(process.env.MORPH_DOM_KIT ?? '', 'package.json');
/** Why a page cannot be made here, or false when it can: the option node:test takes as `skip`. */
export const NO_PAGE: string | false = process.env.MORPH_DOM_KIT && existsSync(KIT_FILE) ? false : 'set MORPH_DOM_KIT to a folder that has happy-dom installed';

const own = createRequire(join(PACKAGE_ROOT, 'package.json'));

/** Runs an output file with everything it imports from the output. `answers` stands in for packages and for other files. */
async function run(files: readonly EmittedFile[], entry: string, answers: Record<string, unknown>): Promise<Record<string, unknown>> {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const output: Plugin = {
    name: 'output',
    setup(b) {
      b.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (kind === 'entry-point') return { path, namespace: 'output' };
        if (path in answers) return { path, external: true };
        if (!path.startsWith('.')) return { path, external: true };
        const at = posix.join(posix.dirname(importer), path);
        const found = [at, `${at}.tsx`, `${at}.ts`, `${at}/index.tsx`, `${at}/index.ts`].find((p) => byPath.has(p));
        if (!found) return { errors: [{ text: `${importer} imports ${path}, which is not in the output` }] };
        return Object.keys(answers).includes(found) ? { path: found, external: true } : { path: found, namespace: 'output' };
      });
      b.onLoad({ filter: /.*/, namespace: 'output' }, ({ path }) => ({ contents: path.endsWith('.css') ? '' : (byPath.get(path)?.contents ?? ''), loader: path.endsWith('.json') ? 'json' : path.endsWith('.css') ? 'js' : path.endsWith('.ts') ? 'ts' : 'tsx' }));
    },
  };
  const made = await build({ entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'neutral', jsx: 'automatic', logLevel: 'silent', plugins: [output] });
  const module = { exports: {} as Record<string, unknown> };
  const load = (name: string): unknown => (name in answers ? answers[name] : own(name));
  new Function('module', 'exports', 'require', made.outputFiles[0]?.text ?? '')(module, module.exports, load);
  return module.exports;
}

export interface Both {
  /** what the page shows */
  page: () => string;
  /** renders the native component again with other props */
  show: (props: Record<string, unknown>) => Promise<void>;
  /** clicks what this selector finds on the page */
  click: (selector: string) => Promise<void>;
  /** the props the web view was last given, and how often it was given any */
  given: () => { dom: Record<string, unknown>; times: number };
  /** the style of the view around the web view */
  around: () => unknown;
  /** the page's own document */
  document: Document;
  close: () => Promise<void>;
}

/**
 * Both ends at once: the native component in a tree of its own, and its page in another. Between them stands what Expo's
 * `WebView` does (expo/src/dom): the props go over as JSON, functions by name, and every call and result as JSON too.
 */
export async function bothEnds(files: readonly EmittedFile[], native: string, component: string, props: Record<string, unknown>, phone: { dark?: boolean } = {}): Promise<Both> {
  const { Window } = createRequire(KIT_FILE)('happy-dom') as { Window: new () => Window & typeof globalThis };
  const window = new Window();
  Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, HTMLIFrameElement: window.HTMLIFrameElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const React = own('react') as typeof ReactTypes;
  const { createRoot } = own('react-dom/client') as typeof ReactDom;
  const { act, createElement } = React;

  const place = (id: string): Element => {
    const div = window.document.createElement('div');
    div.id = id;
    window.document.body.append(div);
    return div;
  };
  const app = createRoot(place('app'));
  const page = createRoot(place('root'));

  const pagePath = files.find((f) => f.path.endsWith('.page.tsx') && f.contents.includes(`function ${component}Page(`))?.path ?? '';
  const Page = (await run(files, pagePath, {}))['default'] as React.ComponentType<Record<string, unknown>>;
  let actions: Record<string, unknown> = {};
  let dom: Record<string, unknown> = {};
  let times = 0;
  // keys of a function's arguments and results are JSON on the way, as they are in Expo's bridge
  const json = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  const WebView = ({ dom: settings, ...given }: Record<string, unknown>): null => {
    React.useEffect(() => {
      times++;
      dom = settings as Record<string, unknown>;
      actions = Object.fromEntries(Object.entries(given).filter(([, v]) => typeof v === 'function'));
      const crossed = json(Object.fromEntries(Object.entries(given).filter(([, v]) => typeof v !== 'function'))) as object;
      const asked = Object.fromEntries(Object.keys(actions).map((name) => [name, async (...args: unknown[]) => json(await (actions[name] as (...a: unknown[]) => unknown)(...(json(args) as unknown[])))]));
      page.render(createElement(Page, { ...crossed, ...asked }));
    });
    return null;
  };

  let around: unknown;
  const reactNative = {
    View: ({ style, children }: { style?: unknown; children?: React.ReactNode }) => {
      around = style;
      return children;
    },
    StyleSheet: { create: (styles: object) => styles, absoluteFill: { position: 'absolute', inset: 0 } },
    useColorScheme: () => (phone.dark ? 'dark' : 'light'),
    useWindowDimensions: () => ({ width: 390, height: 844 }),
  };
  const Native = (await run(files, native, { 'react-native': reactNative, [pagePath]: { __esModule: true, default: WebView } }))[component] as React.ComponentType<Record<string, unknown>>;
  const show = (next: Record<string, unknown>): Promise<void> => act(async () => app.render(createElement(Native, next)));
  await show(props);
  return {
    page: () => window.document.querySelector('#root')?.innerHTML ?? '',
    show,
    click: (selector) =>
      act(async () => {
        const found = window.document.querySelector<HTMLElement>(`#root ${selector}`);
        if (!found) throw new Error(`the page has no ${selector}`);
        found.click();
      }),
    given: () => ({ dom, times }),
    around: () => around,
    document: window.document,
    close: () =>
      act(async () => {
        app.unmount();
        page.unmount();
      }),
  };
}
