import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { context, stop, transform, type BuildOptions, type OutputFile, type Plugin } from 'esbuild';
import { compileScript, compileStyle, compileTemplate } from '@vue/compiler-sfc';
import { compile as compileSvelte, compileModule as compileSvelteModule } from 'svelte/compiler';
import { compile as compileTailwind } from 'tailwindcss';
import { applyAlias, resolveLocal, type Project } from '../analyzer/deps.js';
import { nextFontObject } from '../targets/shared/module.js';
import type { Carried } from '../fonts/local.js';
import { googleFontShim, localFontShim } from '../fonts/shim.js';
import { isDomEventProp } from '../ir/dom.js';
import { VUE_PROP_RENAMES } from '../targets/vue/emit.js';
import { fileStamp } from '../utils/freshness.js';
import { parseSfc } from '../utils/vue-sfc.js';

/** The package's own folder: every npm import in a sandbox bundle resolves from its node_modules, offline. */
const MORPH_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(MORPH_ROOT, 'package.json'));

export type Framework = 'react' | 'vue' | 'svelte' | 'angular';

export interface BundleRequest {
  framework: Framework;
  /** the component file: the React source, or the emitted .vue / .svelte file */
  file: string;
  /** React: the named export to render ('default' for the default export) */
  exportName: string;
  props: Record<string, unknown>;
  /** text children, passed the way each framework passes children */
  children: string | null;
  outDir: string;
  project: Project;
  /** next/font loader names the graph imports (they get a shim) */
  nextFonts: string[];
  probe?: string;
  /** also define `window.__morphUnmount()`, which unmounts the component the framework's own way */
  unmount?: boolean;
  /**
   * Told when this build starts and ends waiting on work done once per process (the Angular linker's first link of a
   * library: over 30 s for `@lucide/angular` on a cold start), so a caller's clock can leave the wait out.
   */
  oneTimeWork?: (phase: 'start' | 'end') => void;
  /** X6 (the fonts option): what the conversion's next/font/google calls carry, given to React's page too */
  fonts?: Map<string, Carried>;
}

/**
 * The frameworks' own packages (and the runtimes their output imports): one copy, morph's, for every bundle. UI SDK's
 * packages too: its core keeps page-wide state (the agent bridge's registry, the layer stack), so the component's own
 * `@ui-sdk/core` and the one its adapter imports must be one module, as one install makes them in a project.
 */
const FRAMEWORK_PACKAGES = /^(react|react-dom|scheduler|framer-motion|motion|motion-v|vue|@vue\/[^/]+|svelte|@angular\/[^/]+|@ui-sdk\/[^/]+|rxjs|tslib|zone\.js)(\/|$)/;

/**
 * Bare package imports. The frameworks' own resolve from morph's node_modules, so React, Vue, Svelte and Angular bundles
 * share exact versions. Any other package (`class-variance-authority`, a project's own `cn`) resolves from the source
 * project first, as its code does there: a target's files are written to a temporary folder, away from the project's
 * node_modules. Then from morph's copy (the icon packages a conversion maps to). Only the build reads these files.
 */
function packagesPlugin(projectRoot: string): Plugin {
  return {
    name: 'morph-packages',
    setup(b) {
      b.onResolve({ filter: /^[^./\0][^:]*$/ }, async (args) => {
        if (args.namespace === 'morph-virtual' || args.pluginData === 'morph-packages') return undefined;
        // a package's own imports resolve beside that package, as Node resolves them (framer-motion must load the
        // motion-dom it was installed with); only a framework package is still morph's one copy from anywhere, so a
        // project's library and the page share one React
        if (/[\\/]node_modules[\\/]/.test(args.importer) && !FRAMEWORK_PACKAGES.test(args.path)) return undefined;
        const roots = FRAMEWORK_PACKAGES.test(args.path) ? [MORPH_ROOT] : [projectRoot, MORPH_ROOT];
        for (const resolveDir of roots) {
          // esbuild's own resolver (browser export conditions), rooted at that folder's node_modules chain
          const result = await b.resolve(args.path, { resolveDir, kind: args.kind, pluginData: 'morph-packages' });
          if (!result.errors.length) return { path: result.path, ...(result.external ? { external: true } : {}) };
        }
        return undefined;
      });
    },
  };
}

/** Path aliases of the project (tsconfig paths), and the Next.js modules a component may import. */
function projectPlugin(project: Project, nextFonts: string[], google?: Map<string, Carried>): Plugin {
  return {
    name: 'morph-project',
    setup(b) {
      const escape = (p: string): string => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // prefix keys match the start of an import, exact keys the whole of it
      const patterns = [...Object.keys(project.aliases).map(escape), ...Object.keys(project.exact).map((p) => `${escape(p)}$`)];
      if (patterns.length) {
        b.onResolve({ filter: new RegExp(`^(${patterns.join('|')})`) }, (args) => {
          if (!applyAlias(args.path, project)) return undefined;
          const resolved = resolveLocal(args.importer || join(project.root, 'index.ts'), args.path, project);
          return resolved ? { path: resolved } : undefined;
        });
      }
      // F5 (src/fonts): next/font/local answers for the file that imports it, so the React page loads the very font file
      // (same bytes, faces and class) the converted output carries, as Next.js serves it; a call not carried gets the
      // same fallback object the converted output then has
      b.onResolve({ filter: /^next\/font\/local$/ }, (args) => (args.importer ? { path: `next/font/local?${args.importer}`, namespace: 'morph-font', pluginData: args.importer } : undefined));
      b.onLoad({ filter: /.*/, namespace: 'morph-font' }, (args) => {
        const local = nextFontObject('');
        const fallback = { className: local.className, style: { fontFamily: local.family }, variable: '' };
        return { contents: typeof args.pluginData === 'string' ? localFontShim(args.pluginData, project.root, fallback) : `export default () => (${JSON.stringify(fallback)});`, loader: 'js' };
      });
      // X6 (src/fonts/google.ts): only under the fonts option, next/font/google answers for the file that imports it
      // with the very Google files the conversion downloaded and carries; any call not carried gets the same fallback
      // object the converted output then has. Without the option this is not registered: nothing changes.
      if (google) {
        b.onResolve({ filter: /^next\/font\/google$/ }, (args) => (args.importer ? { path: `next/font/google?${args.importer}`, namespace: 'morph-google-font', pluginData: args.importer } : undefined));
        b.onLoad({ filter: /.*/, namespace: 'morph-google-font' }, (args) => {
          const fallbackOf = (loader: string): Record<string, unknown> => {
            const font = nextFontObject(loader);
            return { className: font.className, style: { fontFamily: font.family }, variable: '' };
          };
          return { contents: googleFontShim(typeof args.pluginData === 'string' ? args.pluginData : '', google, fallbackOf), loader: 'js' };
        });
      }
      b.onResolve({ filter: /^next\/(font\/(google|local)|image|link)$/ }, (args) => ({ path: args.path, namespace: 'morph-virtual' }));
      b.onLoad({ filter: /.*/, namespace: 'morph-virtual' }, (args) => {
        if (args.path.startsWith('next/font/')) {
          const exports = nextFonts.map((name) => {
            const font = nextFontObject(name);
            return `export const ${name} = () => (${JSON.stringify({ className: font.className, style: { fontFamily: font.family }, variable: '' })});`;
          });
          const local = nextFontObject('');
          return { contents: `${exports.join('\n')}\nexport default () => (${JSON.stringify({ className: local.className, style: { fontFamily: local.family }, variable: '' })});`, loader: 'js' };
        }
        if (args.path === 'next/image') {
          return {
            contents: `import { createElement } from 'react';\nexport default function Image({ src, alt, width, height, priority, quality, placeholder, blurDataURL, loader, unoptimized, fill, sizes, ...rest }) { return createElement('img', { src: typeof src === 'string' ? src : src && src.src, alt, width, height, ...rest }); }`,
            loader: 'js',
            resolveDir: MORPH_ROOT,
          };
        }
        return {
          contents: `import { createElement } from 'react';\nexport default function Link({ href, prefetch, replace, scroll, shallow, passHref, legacyBehavior, ...rest }) { return createElement('a', { href: typeof href === 'string' ? href : href && href.pathname, ...rest }); }`,
          loader: 'js',
          resolveDir: MORPH_ROOT,
        };
      });
    },
  };
}

/** The Angular linker and Babel are optional dependencies: a missing install says what to add. */
const MISSING_ANGULAR_TOOLING = 'verify of Angular output needs the optional dependencies @babel/core and @angular/compiler-cli (npm install them).';

/**
 * Angular libraries after the Angular linker, by path: linking @angular/core takes a few seconds, once. `stamp` tells a
 * file that was replaced since (a package upgraded while the process lives); `done`: a bundle that reads it waits for nothing.
 */
const linked = new Map<string, { stamp: string | null; code: Promise<string>; done: boolean }>();

/** The thread the Angular linker runs on (link-worker.ts), started on the first link, and the links it owes. */
let linkThread: Worker | null = null;
const linkJobs = new Map<number, { path: string; resolve: (code: string) => void; reject: (error: Error) => void }>();
let nextLinkJob = 0;

/**
 * Links one Angular library file on the linker's own thread. Babel and the linker are synchronous: linking a large
 * library (`@lucide/angular`, one 10 MB file) on this thread held it for over 30 s on a cold start, and with it the
 * sandbox's file server and the page clocks of any verify run sharing the process, whose pages then timed out. The
 * thread is held open only while links are owed, so it never keeps the process alive.
 */
function linkOffThread(path: string, source: string): Promise<string> {
  if (!linkThread) {
    const thread = new Worker(new URL('./link-worker.js', import.meta.url));
    thread.on('message', (reply: { id: number; code?: string; error?: string; missing?: boolean }) => {
      const job = linkJobs.get(reply.id);
      if (!job) return;
      linkJobs.delete(reply.id);
      if (!linkJobs.size) thread.unref();
      if (reply.code !== undefined) job.resolve(reply.code);
      else job.reject(new Error(reply.missing ? MISSING_ANGULAR_TOOLING : `the Angular linker failed on ${job.path}: ${reply.error ?? 'no reason given'}`));
    });
    // a thread that dies fails every link it owes; the next link starts a new one
    const fail = (error: Error): void => {
      if (linkThread === thread) linkThread = null;
      for (const job of linkJobs.values()) job.reject(error);
      linkJobs.clear();
    };
    thread.on('error', fail);
    thread.on('exit', (code) => fail(new Error(`the Angular linker's thread stopped (exit code ${code})`)));
    linkThread = thread;
  }
  const thread = linkThread;
  const id = nextLinkJob++;
  return new Promise<string>((resolve, reject) => {
    linkJobs.set(id, { path, resolve, reject });
    thread.ref();
    thread.postMessage({ id, path, source });
  });
}

/** Whether a package folder holds an Angular library, by package folder: `@angular/*`, or one that names `@angular/core`. */
const angularPackages = new Map<string, boolean>();

/**
 * Whether the file at `path` (inside `node_modules`) belongs to an Angular library: a package named `@angular/…`, or
 * one whose own package.json names `@angular/core` as a peer or a dependency (the libraries the Angular linker must
 * finish: `@lucide/angular`, `@radix-ng/primitives`, …). Read once per package.
 */
function inAngularPackage(path: string): boolean {
  const parts = path.split(/[\\/]/);
  const at = parts.lastIndexOf('node_modules');
  if (at < 0 || at + 1 >= parts.length) return false;
  const depth = parts[at + 1]?.startsWith('@') ? 2 : 1;
  const root = parts.slice(0, at + 1 + depth).join('/');
  let known = angularPackages.get(root);
  if (known === undefined) {
    known = false;
    const manifest = join(root, 'package.json');
    if (existsSync(manifest)) {
      const pkg: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
      if (typeof pkg === 'object' && pkg !== null) {
        const name = 'name' in pkg ? pkg.name : undefined;
        const lists = ['peerDependencies' in pkg ? pkg.peerDependencies : undefined, 'dependencies' in pkg ? pkg.dependencies : undefined];
        known = (typeof name === 'string' && name.startsWith('@angular/')) || lists.some((l) => typeof l === 'object' && l !== null && '@angular/core' in l);
      }
    }
    angularPackages.set(root, known);
  }
  return known;
}

/**
 * Angular libraries ship partially compiled (`ɵɵngDeclare…`); the Angular CLI finishes them with the Angular linker at
 * build time, and so does this bundle, with the linker's own Babel plugin, for every package that is an Angular
 * library (see inAngularPackage) and whose file declares something.
 */
function angularLinkerPlugin(oneTimeWork?: (phase: 'start' | 'end') => void): Plugin {
  // the loads of this build waiting on links not yet done (overlapping waits are one wait)
  let waiting = 0;
  return {
    name: 'morph-angular-linker',
    setup(b) {
      b.onLoad({ filter: /[\\/]node_modules[\\/].*\.m?js$/ }, async (args) => {
        if (!inAngularPackage(args.path)) return undefined;
        const source = readFileSync(args.path, 'utf8');
        if (!source.includes('ɵɵngDeclare')) return undefined;
        const stamp = fileStamp(args.path);
        let job = linked.get(args.path);
        if (!job || job.stamp !== stamp) {
          const started = { stamp, code: linkOffThread(args.path, source), done: false };
          started.code.then(
            () => (started.done = true),
            // a failed link is not kept: the next bundle tries again
            () => linked.get(args.path) === started && linked.delete(args.path),
          );
          linked.set(args.path, started);
          job = started;
        }
        if (job.done) return { contents: await job.code, loader: 'js', resolveDir: dirname(args.path) };
        if (waiting++ === 0) oneTimeWork?.('start');
        try {
          return { contents: await job.code, loader: 'js', resolveDir: dirname(args.path) };
        } finally {
          if (--waiting === 0) oneTimeWork?.('end');
        }
      });
    },
  };
}

/** .vue files through the real @vue/compiler-sfc (script setup with the template inlined, <style> blocks as CSS). */
function vuePlugin(): Plugin {
  return {
    name: 'morph-vue',
    setup(b) {
      b.onResolve({ filter: /\?vue-style$/ }, (args) => ({ path: args.path, namespace: 'morph-vue-style' }));
      b.onLoad({ filter: /.*/, namespace: 'morph-vue-style' }, (args) => {
        const file = args.path.replace(/\?vue-style$/, '');
        const { descriptor } = parseSfc(readFileSync(file, 'utf8'), { filename: file });
        const css = descriptor.styles.map((s) => compileStyle({ source: s.content, filename: file, id: 'data-v-morph', scoped: false }).code).join('\n');
        return { contents: css, loader: 'css', resolveDir: dirname(file) };
      });
      b.onLoad({ filter: /\.vue$/ }, (args) => {
        const source = readFileSync(args.path, 'utf8');
        const { descriptor, errors } = parseSfc(source, { filename: args.path });
        if (errors.length) return { errors: errors.map((e) => ({ text: e.message })) };
        const id = 'm' + Math.abs([...args.path].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(16);
        const style = descriptor.styles.length ? `import ${JSON.stringify(`${args.path}?vue-style`)};\n` : '';
        if (!descriptor.script && !descriptor.scriptSetup) {
          // a file with only a <template>: compileScript needs a script, so the template is compiled to its render
          // function and the component is that function alone
          if (!descriptor.template) return { errors: [{ text: `${args.path}: the file has neither a script nor a template` }] };
          const template = compileTemplate({ source: descriptor.template.content, filename: args.path, id });
          if (template.errors.length) return { errors: template.errors.map((e) => ({ text: typeof e === 'string' ? e : e.message })) };
          return { contents: `${style}${template.code}\nexport default { render };\n`, loader: 'js', resolveDir: dirname(args.path) };
        }
        const script = compileScript(descriptor, {
          id,
          inlineTemplate: true,
          fs: { fileExists: (f: string) => existsSync(f), readFile: (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : undefined) },
        });
        return { contents: style + script.content, loader: 'ts', resolveDir: dirname(args.path) };
      });
    },
  };
}

/**
 * A turn of the event loop before a file's synchronous work. esbuild hands a plugin its loads in batches, and a library
 * of many .svelte files (`@lucide/svelte`, one file per icon) read and compiled back to back held this thread for over
 * 10 s on a cold start: the sandbox's file server, which runs on it, then answered no page of a verify run sharing the
 * process, and that page timed out. One file per turn lets the server and the page clocks run between files: the turns
 * are queued, as immediates queued together would all run in the same turn.
 */
let turns: Promise<void> = Promise.resolve();
const turn = (): Promise<void> => (turns = turns.then(() => new Promise<void>((resolve) => setImmediate(resolve))));

/** .svelte files and .svelte.ts rune modules through the real svelte/compiler (runes mode). */
function sveltePlugin(): Plugin {
  return {
    name: 'morph-svelte',
    setup(b) {
      b.onResolve({ filter: /\.svelte\.js$/ }, (args) => {
        const ts = resolve(args.resolveDir, args.path.replace(/\.js$/, '.ts'));
        return existsSync(ts) ? { path: ts } : undefined;
      });
      b.onLoad({ filter: /\.svelte$/ }, async (args) => {
        await turn();
        const source = readFileSync(args.path, 'utf8');
        const result = compileSvelte(source, { filename: args.path, runes: true, generate: 'client', css: 'injected', dev: false });
        return { contents: result.js.code, loader: 'js', resolveDir: dirname(args.path) };
      });
      b.onLoad({ filter: /\.svelte\.ts$/ }, async (args) => {
        const ts = await transform(readFileSync(args.path, 'utf8'), { loader: 'ts', format: 'esm', target: 'es2022' });
        const result = compileSvelteModule(ts.code, { filename: args.path.replace(/\.ts$/, '.js'), generate: 'client', dev: false });
        return { contents: result.js.code, loader: 'js', resolveDir: dirname(args.path) };
      });
      // a library's rune module shipped as JavaScript (bits-ui, runed, svelte-toolbelt: `$derived` in a `.svelte.js`),
      // compiled as Svelte's own build compiles it
      b.onLoad({ filter: /\.svelte\.js$/ }, async (args) => {
        await turn();
        const result = compileSvelteModule(readFileSync(args.path, 'utf8'), { filename: args.path, generate: 'client', dev: false });
        return { contents: result.js.code, loader: 'js', resolveDir: dirname(args.path) };
      });
    },
  };
}

/**
 * The props as the framework's component declares them. The emitters rename a few React props to the target's own
 * spelling, and a prop passed under React's name would miss: Vue declares `className` as `class` (the Vue emitter's
 * VUE_PROP_RENAMES), Svelte declares `className` as `class` and DOM event props in lower case (`onClick` as `onclick`,
 * the Svelte emitter's props keys). React keeps its own names, and so does Angular, whose inputs keep React's names.
 */
export function propsFor(framework: Framework, props: Record<string, unknown>): Record<string, unknown> {
  if (framework === 'react' || framework === 'angular') return props;
  const rename = (key: string): string => {
    if (framework === 'vue') return VUE_PROP_RENAMES.get(key) ?? key;
    return key === 'className' ? 'class' : isDomEventProp(key) ? key.toLowerCase() : key;
  };
  return Object.fromEntries(Object.entries(props).map(([key, value]) => [rename(key), value]));
}

/**
 * The Angular page script: a host element inside #root, as React renders inside it, inputs set by their React prop
 * names. Text children reach the component the way a parent template would write them: bound to the `children` input
 * when the component declares one (`<x [children]="'…'">`, read from Angular's own metadata), projected as content
 * otherwise (`<x>…</x>`).
 *
 * After the first `detectChanges()` the page runs the application's tick, as a real bootstrap's first tick does:
 * `detectChanges()` runs no after-render hooks, so a component's `afterNextRender` code (the converted `useEffect`)
 * would wait for the scheduler's next tick, one frame later, while the React page's flushSync runs its effects at once.
 * Measured on beams.tsx (a WebGL animation whose clock starts at mount): React's first draw at virtual t=0.0,
 * Angular's at t=16.0 before this tick and t=0.0 with it. The tick re-checks only views still dirty and runs each
 * after-render callback once.
 */
export function angularEntry(req: BundleRequest): string {
  const props = JSON.stringify(propsFor(req.framework, req.props));
  const children = req.children === null ? null : JSON.stringify(req.children);
  const probe = req.probe ? `${req.probe}\n` : '';
  const file = JSON.stringify(req.file);
  // Angular's own unmount: destroy the component, then the application (its injector and everything registered on it)
  const unmount = req.unmount ? `  window.__morphUnmount = () => { ref.destroy(); app.destroy(); };\n` : '';
  // (M5: a component selected on its root element (`button[uiSegment]`, the Angular host form) is mounted on an element
  // of that tag, as its callers write it; any other on a div, as before)
  const core = 'createComponent, provideZonelessChangeDetection, reflectComponentType';
  const text = children
    ? `  const children = ${children};\n  const takesChildren = reflectComponentType(C)?.inputs.some((input) => input.templateName === 'children') ?? false;\n`
    : '';
  const projected = children ? `takesChildren ? [] : [[document.createTextNode(children)]]` : '[]';
  const inputs = children ? `{ ...${props}, ...(takesChildren ? { children } : {}) }` : props;
  return `${probe}import { ${core} } from '@angular/core';\nimport { createApplication } from '@angular/platform-browser';\nimport * as M from ${file};\nconst C = M[${JSON.stringify(req.exportName)}] ?? M.default;\n(async () => {\n  const app = await createApplication({ providers: [provideZonelessChangeDetection()] });\n  const host = document.createElement(/^([a-z][a-z0-9]*)\\[/.exec(reflectComponentType(C)?.selector ?? '')?.[1] ?? 'div');\n  document.getElementById('root').appendChild(host);\n${text}  ${RESEED}  const ref = createComponent(C, { environmentInjector: app.injector, hostElement: host, projectableNodes: ${projected} });\n  for (const [key, value] of Object.entries(${inputs})) {\n    // a prop the component does not take as an input: reported (verify collects console errors as page errors), and the render goes on\n    try { ref.setInput(key, value); } catch (error) { console.error('morph: the ' + key + ' input could not be set: ' + (error instanceof Error ? error.message : String(error))); }\n  }\n  app.attachView(ref.hostView);\n  ref.changeDetectorRef.detectChanges();\n  app.tick();\n${unmount}  window.__morphReady = true;\n})();\n`;
}

/**
 * X6: every entry reseeds the page's random numbers (sandbox.ts's clock script) right before it mounts the component,
 * after the page's imports have run: a framework runtime that draws random numbers when it loads (react-dom's
 * internal keys) no longer shifts the sequence the component's own code draws from, and every page's component starts
 * from the same value. A framework that draws during mount or render would still shift its page.
 */
const RESEED = 'window.__morphReseed?.();\n';

function entrySource(req: BundleRequest): { contents: string; loader: 'js' | 'ts' } {
  const props = JSON.stringify(propsFor(req.framework, req.props));
  const children = req.children === null ? null : JSON.stringify(req.children);
  const probe = req.probe ? `${req.probe}\n` : '';
  const file = JSON.stringify(req.file);
  const ready = `window.__morphReady = true;`;
  // each framework's own unmount: React root.unmount(), Vue app.unmount(), Svelte unmount(), Angular destroys the
  // component and then the application (its injector and everything registered on it)
  const unmount = (body: string): string => (req.unmount ? `window.__morphUnmount = ${body};\n` : '');
  const reseed = RESEED;
  if (req.framework === 'react') {
    return {
      contents: `${probe}import { createElement } from 'react';\nimport { createRoot } from 'react-dom/client';\nimport { flushSync } from 'react-dom';\nimport * as M from ${file};\nconst C = M[${JSON.stringify(req.exportName)}] ?? M.default;\nconst root = createRoot(document.getElementById('root'));\n${reseed}flushSync(() => root.render(${children ? `createElement(C, ${props}, ${children})` : `createElement(C, ${props})`}));\n${unmount('() => { root.unmount(); }')}${ready}`,
      loader: 'js',
    };
  }
  if (req.framework === 'angular') return { contents: angularEntry(req), loader: 'js' };
  if (req.framework === 'vue') {
    const app = `createApp({ render: () => h(C, ${props}${children ? `, { default: () => ${children} }` : ''}) })`;
    return {
      contents: req.unmount
        ? `${probe}import { createApp, h } from 'vue';\nimport C from ${file};\nconst app = ${app};\n${reseed}app.mount('#root');\n${unmount('() => { app.unmount(); }')}${ready}`
        : `${probe}import { createApp, h } from 'vue';\nimport C from ${file};\n${reseed}${app}.mount('#root');\n${ready}`,
      loader: 'js',
    };
  }
  if (req.unmount) {
    return { contents: `${probe}import { mount, unmount, flushSync } from 'svelte';\nimport Root from './__root.svelte';\n${RESEED}const app = mount(Root, { target: document.getElementById('root') });\nflushSync();\n${unmount('async () => { await unmount(app); flushSync(); }')}${ready}`, loader: 'js' };
  }
  return { contents: `${probe}import { mount, flushSync } from 'svelte';\nimport Root from './__root.svelte';\n${RESEED}mount(Root, { target: document.getElementById('root') });\nflushSync();\n${ready}`, loader: 'js' };
}

/** Svelte children are a snippet: a tiny root component passes the text the way a Svelte parent would. */
function svelteRoot(req: BundleRequest): string {
  const escaped = (req.children ?? '').replace(/[&<>{}]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<script>\n  import C from ${JSON.stringify(req.file)};\n  const props = ${JSON.stringify(propsFor(req.framework, req.props))};\n</script>\n${req.children === null ? '<C {...props} />' : `<C {...props}>${escaped}</C>`}\n`;
}

/**
 * Bundles one framework's page script (and the CSS its files import) into `outDir`. With a `signal`, an abort cancels
 * the build in flight and nothing is written after it: a stopped verify's folder is never recreated by a late build.
 * Each bundle is its own esbuild context in the process's one esbuild service, so cancelling it touches no other run.
 */
export async function bundleEntry(req: BundleRequest, signal?: AbortSignal): Promise<{ js: string; css: string | null }> {
  signal?.throwIfAborted();
  const entry = entrySource(req);
  const outfile = join(req.outDir, `${req.framework}.js`);
  if (req.framework === 'svelte') writeFileSync(join(req.outDir, '__root.svelte'), svelteRoot(req));
  const ctx = await withService(() => context(bundleOptions(req, entry, outfile)));
  const cancel = (): void => void ctx.cancel().catch(() => undefined);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    let outputs: OutputFile[];
    try {
      outputs = (await ctx.rebuild()).outputFiles ?? [];
    } catch (error) {
      // a build cancelled by the abort fails with esbuild's own message: the abort is the reason
      signal?.throwIfAborted();
      throw error;
    }
    // checked and written with no await between: a stop cannot slip in after the check
    signal?.throwIfAborted();
    for (const f of outputs) writeFileSync(f.path, f.contents);
  } finally {
    signal?.removeEventListener('abort', cancel);
    await ctx.dispose();
  }
  const css = outfile.replace(/\.js$/, '.css');
  if (!existsSync(css)) return { js: outfile, css: null };
  // a stylesheet that extends Tailwind's theme (`@theme inline { --color-primary: var(--primary) }`, as shadcn's does) is
  // run through Tailwind with the bundle's class names: `bg-primary` then paints the theme's colour
  const sheet = readFileSync(css, 'utf8');
  if (/@theme\b/.test(sheet)) writeFileSync(css, await buildThemed(sheet, readFileSync(outfile, 'utf8')));
  return { js: outfile, css };
}

/** A stylesheet with `@theme` blocks, compiled by Tailwind (its theme and utilities, no preflight) for a bundle's classes. */
async function buildThemed(sheet: string, code: string): Promise<string> {
  const compiler = await compileTailwind(`@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n${sheet.replace(/@import\s+["']tailwindcss[^;]*;/g, '')}`, {
    base: MORPH_ROOT,
    loadStylesheet: async (id: string, base: string) => {
      const pkg = id.startsWith('tailwindcss/') ? require.resolve(id, { paths: [MORPH_ROOT] }) : resolve(base, id);
      return { path: pkg, base: dirname(pkg), content: readFileSync(pkg, 'utf8') };
    },
  });
  return compiler.build(candidates(code));
}

/**
 * The stylesheets an Angular bundle's components name (`styleUrl`), as the other frameworks' bundles get theirs: the
 * Angular compiler inlines each one as it is written into its component, so a `@theme` block in it (Tailwind's, which
 * an Angular CLI build with Tailwind compiles) never meets Tailwind. Given their text in order, joined as esbuild joins
 * the CSS a bundle imports, and the bundle's own code: the same Tailwind build the esbuild CSS gets (buildThemed), or
 * null when no stylesheet holds `@theme` (then nothing changes).
 */
export async function themedAngularStyles(sheets: string[], code: string): Promise<string | null> {
  const sheet = sheets.join('\n');
  return /@theme\b/.test(sheet) ? buildThemed(sheet, code) : null;
}

/**
 * esbuild runs one service process for the whole Node process, and if that process dies (killed, or out of memory when
 * the machine runs out) every later call fails with "The service is no longer running": the service is never started
 * again on its own. The first call that finds it dead stops the stale handle (`stop()` only resets it then: the child is
 * already gone, so no other build is lost) and the call is made once more on a fresh service. A generation counter keeps
 * two runs that find it dead at once from stopping each other's fresh service.
 */
let serviceGeneration = 0;

async function withService<T>(call: () => Promise<T>): Promise<T> {
  const generation = serviceGeneration;
  try {
    return await call();
  } catch (error) {
    if (!/The service (is no longer running|was stopped)/.test(error instanceof Error ? error.message : String(error))) throw error;
    if (generation === serviceGeneration) {
      serviceGeneration++;
      await stop();
    }
    return call();
  }
}

/**
 * What every bundle of a component needs: the project's aliases and Next.js stand-ins, packages from the right place, and
 * the frameworks' own compilers. Live (src/live) builds its pages with the same ones, so it shows what verify measures.
 */
export function componentPlugins(framework: Framework, project: Project, nextFonts: string[], fonts?: Map<string, Carried>, oneTimeWork?: BundleRequest['oneTimeWork']): Plugin[] {
  return [projectPlugin(project, nextFonts, fonts), packagesPlugin(project.root), vuePlugin(), sveltePlugin(), ...(framework === 'angular' ? [angularLinkerPlugin(oneTimeWork)] : [])];
}

/** Constants the frameworks' packages expect their bundler to fill in. */
export const COMPONENT_DEFINES = { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' };
export const COMPONENT_LOADERS: NonNullable<BuildOptions['loader']> = { '.png': 'dataurl', '.jpg': 'dataurl', '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl' };

function bundleOptions(req: BundleRequest, entry: { contents: string; loader: 'js' | 'ts' }, outfile: string): BuildOptions {
  return {
    stdin: { contents: entry.contents, loader: entry.loader, resolveDir: req.outDir, sourcefile: `${req.framework}-entry.js` },
    bundle: true,
    outfile,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'react',
    minify: false,
    sourcemap: false,
    logLevel: 'silent',
    // written by bundleEntry once it knows the run was not stopped
    write: false,
    define: COMPONENT_DEFINES,
    loader: COMPONENT_LOADERS,
    plugins: componentPlugins(req.framework, req.project, req.nextFonts, req.fonts, req.oneTimeWork),
  };
}

/** Class-name candidates in built code: Tailwind keeps the ones that are real utilities. */
export function candidates(code: string): string[] {
  const out = new Set<string>();
  for (const m of code.matchAll(/[^\s"'`<>{}=\\]+/g)) {
    const c = m[0];
    if (c.length < 200 && /[a-z]/.test(c)) out.add(c.replace(/[,;]+$/, ''));
  }
  // a class whose `=` (and quotes) sit inside an arbitrary value or variant (`data-[state=open]:animate-in`,
  // `data-[state="open"]:…`, `[&[data-state=open]>svg]:rotate-180`, `has-[[data-x=y]]:…`): the split above cuts it at
  // the `=`, so it is also taken whole, brackets nested two deep, a quote escaped inside a string literal unescaped
  for (const m of code.matchAll(BRACKETED)) {
    const c = m[0].replace(/\\(["'`])/g, '$1');
    if (c.includes('=') && c.length < 200 && /[a-z]/.test(c)) out.add(c.replace(/[,;]+$/, ''));
  }
  return [...out];
}

/** A token of plain class characters and `[...]` groups (one more group may nest inside), inside which `=` and quotes may stand. */
const BRACKETED = /(?:[^\s"'`<>{}=\\[\]]|\[(?:[^\s[\]]|\[[^\s[\]]*\])*\])+/g;

/** One Tailwind v4 stylesheet (preflight, theme, utilities) for the classes found in every bundle. */
export async function buildTailwind(sources: string[]): Promise<string> {
  const compiler = await compileTailwind('@import "tailwindcss";', {
    base: MORPH_ROOT,
    loadStylesheet: async (id: string, base: string) => {
      const pkg = id === 'tailwindcss' ? require.resolve('tailwindcss/index.css', { paths: [MORPH_ROOT] }) : resolve(base, id);
      return { path: pkg, base: dirname(pkg), content: readFileSync(pkg, 'utf8') };
    },
  });
  const all = new Set<string>();
  for (const s of sources) for (const c of candidates(s)) all.add(c);
  return compiler.build([...all]);
}
