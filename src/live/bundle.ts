import { writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { context, type BuildContext, type Loader, type Plugin } from 'esbuild';
import type { Project } from '../analyzer/deps.js';
import type { InstrumentTarget } from '../capsule/instrument/index.js';
import { buildVendor, covers, onShelf, together, type Needs, type Vendor } from './vendor.js';
import { outputName } from '../targets/angular/emit.js';
import { COMPONENT_DEFINES, COMPONENT_LOADERS, componentPlugins, propsFor } from '../verify/bundle.js';

/** Where the capsule's runtime is, beside this file as it was built. */
const RUNTIME = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'capsule', 'runtime');

export interface FrameSource {
  framework: InstrumentTarget;
  /** the component's file, absolute: for React the project's own, else the converted one in a folder of ours */
  file: string;
  exportName: string;
  /** files that are bundled with another text than they have on the disk, by absolute path (React's, which are the person's) */
  instead: ReadonlyMap<string, string>;
  props: Readonly<Record<string, unknown>>;
  /** props that are functions: each call of one is told to the page (`onCall(name, args)`) */
  calls: readonly string[];
  children: string | null;
  resets: readonly string[];
  boxes: readonly string[];
  project: Project;
  nextFonts: string[];
}

export interface FrameBundle {
  /** the framework and the packages the component uses; runs first, and stays the same over most edits */
  vendor: Vendor;
  /** a script that leaves `morphFrame(container, capsule, onCall)` on the page */
  js: string;
  /** the component's own styles and those of the packages */
  css: string;
}

/**
 * The page script of a component that can be packed and opened. One builder per framework and component stays warm: a
 * second build after an edit reads only what changed, and the packages are built again only when the component asks for
 * something it had not asked for before.
 */
export class FrameBuilder {
  private building: { key: string; context: BuildContext } | null = null;
  private source: FrameSource | null = null;
  private vendor: { needs: Needs; made: Vendor } | null = null;

  async build(source: FrameSource): Promise<FrameBundle> {
    this.source = source;
    if (source.framework === 'svelte' && source.children !== null) writeFileSync(svelteRoot(source.file), svelteParent(source));
    const key = `${source.framework} ${source.file} ${source.nextFonts.join()}`;
    if (this.building?.key !== key) {
      await this.dispose();
      this.building = { key, context: await this.open(source) };
    }
    const { outputFiles = [] } = await this.building.context.rebuild();
    const text = (end: string): string => outputFiles.find((f) => f.path.endsWith(end))?.text ?? '';
    const { js, needs } = onShelf(text('.js'));
    if (!this.vendor || !covers(this.vendor.needs, needs)) {
      const all = this.vendor ? together(this.vendor.needs, needs) : needs;
      this.vendor = { needs: all, made: await buildVendor(all, source.project.root, componentPlugins(source.framework, source.project, source.nextFonts)) };
    }
    const { made } = this.vendor;
    return { vendor: made, js, css: made.css + text('.css') };
  }

  async dispose(): Promise<void> {
    const old = this.building;
    this.building = null;
    this.vendor = null;
    await old?.context.dispose();
  }

  private open({ framework, file, project, nextFonts }: FrameSource): Promise<BuildContext> {
    const files: Plugin = {
      name: 'morph-live-files',
      setup: (b) => {
        b.onResolve({ filter: /^morph:/ }, ({ path }) => {
          if (path === 'morph:entry') return { path, namespace: 'morph-live' };
          return { path: join(RUNTIME, `${path.slice('morph:capsule/'.length)}.js`) };
        });
        b.onLoad({ filter: /.*/, namespace: 'morph-live' }, () => ({ contents: entryOf(this.source as FrameSource), loader: 'js', resolveDir: dirname(file) }));
        b.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, ({ path }) => {
          const contents = this.source?.instead.get(path);
          return contents === undefined ? undefined : { contents, loader: extname(path).replace(/^\.[cm]?/, '') as Loader, resolveDir: dirname(path) };
        });
      },
    };
    const packages: Plugin = {
      name: 'morph-live-packages',
      setup: (b) => {
        // what the component's own code imports from a package stays outside; a package's file is never read here
        b.onResolve({ filter: /^[^./\0][^:]*$/ }, ({ path: name }) => ({ path: name, external: true }));
      },
    };
    const [project_, ...compilers] = componentPlugins(framework, project, nextFonts).filter((plugin) => plugin.name !== 'morph-packages');
    return context({
      entryPoints: ['morph:entry'],
      outfile: 'frame.js',
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      jsx: 'automatic',
      jsxImportSource: 'react',
      logLevel: 'silent',
      define: COMPONENT_DEFINES,
      loader: COMPONENT_LOADERS,
      plugins: [files, project_ as Plugin, packages, ...compilers],
    });
  }
}

/** The script that ties a framework's way to mount to the capsule's driver (src/capsule/runtime/drive.ts). */
export function entryOf(source: FrameSource): string {
  const { framework, exportName, calls, children, resets, boxes } = source;
  const file = JSON.stringify(source.file);
  // the page's own functions stand in for the ones a parent would give
  const names = Object.entries(propsFor(framework, Object.fromEntries(calls.map((name) => [name, name]))));
  const props = `{ ...${JSON.stringify(propsFor(framework, source.props))}, ${names.map(([name, call]) => `${JSON.stringify(name)}: (...args) => onCall(${JSON.stringify(call)}, args)`).join(', ')} }`;
  const text = JSON.stringify(children);
  const drive = (body: string, more = ''): string => `globalThis.morphFrame = (container, capsule = null, onCall = () => {}) => start(container, {
  root: ${JSON.stringify(exportName)}, resets: ${JSON.stringify(resets)}, boxes: ${JSON.stringify(boxes)}, ${more}
  mount: async (container) => {
    const props = ${props};
${body}
  },
}, capsule);
`;
  const pick = `const C = M[${JSON.stringify(exportName)}] ?? M.default;\n`;
  switch (framework) {
    case 'react':
      return `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { start } from 'morph:capsule/drive';
import { controlled, treeOrder } from 'morph:capsule/react';
import * as M from ${file};
${pick}${drive(`    let failed = null;
    // React keeps an error of a component to itself, and shows nothing
    const root = createRoot(container, { onUncaughtError: (error) => { failed ??= { error }; reportError(error); } });
    flushSync(() => root.render(createElement(C, props${children === null ? '' : `, ${text}`})));
    return { flush: (write = () => {}) => flushSync(write), unmount: () => root.unmount(), failed: () => failed, get order() { return treeOrder(container); }, controlled };`)}`;
    case 'vue':
      return `import { createApp, h, nextTick } from 'vue';
import { start } from 'morph:capsule/drive';
import { unwrap } from 'morph:capsule/vue';
import * as M from ${file};
${pick}${drive(`    const app = createApp({ render: () => h(C, props${children === null ? '' : `, { default: () => ${text} }`}) });
    let failed = null;
    // Vue only logs an error of a component, and goes on with what it has
    app.config.errorHandler = (error) => { failed ??= { error }; reportError(error); };
    app.mount(container);
    return { flush: (write) => { write?.(); return nextTick(); }, unmount: () => app.unmount(), failed: () => failed };`, 'unwrap,')}`;
    case 'angular':
      return `import { createComponent, ErrorHandler, provideZonelessChangeDetection, reflectComponentType } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { start } from 'morph:capsule/drive';
import * as M from ${file};
${pick}${drive(`    let failed = null;
    // Angular only logs an error of a component, and goes on with what it has
    const handleError = (error) => { failed ??= { error }; reportError(error); };
    const app = await createApplication({ providers: [provideZonelessChangeDetection(), { provide: ErrorHandler, useValue: { handleError } }] });
    const { selector, inputs, outputs } = reflectComponentType(C);
    // the element its callers write: \`<ui-switch>\`, or \`<button uiSegment>\` for a component that is its own root element
    const host = container.appendChild(document.createElement(/^[a-z][\\w-]*/.exec(selector)?.[0] ?? 'div'));
    const takes = (name) => inputs.some((input) => input.templateName === name);
    const text = ${text};
    const projectableNodes = text === null || takes('children') ? [] : [[document.createTextNode(text)]];
    const ref = createComponent(C, { environmentInjector: app.injector, hostElement: host, projectableNodes });
    const named = ${JSON.stringify(Object.fromEntries(calls.map((name) => [name, outputName(name)])))};
    for (const [name, value] of Object.entries(text === null ? props : { ...props, children: text })) {
      const output = outputs.find((o) => o.templateName === named[name]);
      if (takes(name)) ref.setInput(name, value);
      else if (output) ref.instance[output.propName].subscribe((given) => given === undefined ? value() : value(given));
    }
    app.attachView(ref.hostView);
    const settle = async (write) => { write?.(); ref.changeDetectorRef.detectChanges(); app.tick(); await app.whenStable(); };
    await settle();
    return { flush: settle, unmount: () => { ref.destroy(); app.destroy(); host.remove(); }, failed: () => failed };`)}`;
    case 'svelte':
      return `import { mount, unmount, flushSync } from 'svelte';
import { start } from 'morph:capsule/drive';
import * as M from ${children === null ? file : JSON.stringify(svelteRoot(source.file))};
${pick}${drive(`    const app = mount(C, { target: container, props });
    return { flush: (write) => flushSync(write), unmount: async () => { await unmount(app); flushSync(); } };`)}`;
  }
}

/** Text between a component's tags is a snippet in Svelte, which only markup can write: a parent of one line. */
const svelteRoot = (file: string): string => join(dirname(file), '__morph-parent.svelte');
function svelteParent({ file, children }: FrameSource): string {
  const text = (children ?? '').replace(/[&<>{}]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<script>\n  import C from ${JSON.stringify(file)};\n  const props = $props();\n</script>\n<C {...props}>${text}</C>\n`;
}
