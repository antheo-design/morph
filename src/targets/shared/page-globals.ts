import * as t from '@babel/types';
import type { ModuleIR } from '../../ir/model.js';
import { renameFree } from '../../ir/rewrite.js';

/** Objects and classes a page has under a name of its own, that Node's global object may not have. */
const PAGE_OBJECTS = new Set(['window', 'document', 'navigator', 'location', 'history', 'screen', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'performance', 'crypto', 'visualViewport', 'speechSynthesis', 'customElements', 'CSS', 'Image', 'Audio', 'Option', 'Node', 'NodeList', 'Element', 'DocumentFragment', 'Range', 'Selection', 'DataTransfer', 'File', 'FileList', 'FileReader', 'XMLHttpRequest', 'DOMParser', 'XMLSerializer', 'DOMRect', 'DOMRectReadOnly', 'DOMMatrix', 'DOMPoint', 'Path2D', 'OffscreenCanvas', 'ImageData', 'MediaRecorder', 'MediaStream', 'AudioContext', 'Notification', 'SpeechSynthesisUtterance', 'EventSource', 'Worker', 'SharedWorker', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'PerformanceObserver']);

/** The window's own functions, which run only as the window's, and values of it that change by themselves. */
const WINDOW_MEMBERS = [
  ...['alert', 'confirm', 'prompt', 'print', 'fetch', 'atob', 'btoa', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'structuredClone', 'createImageBitmap', 'reportError'],
  ...['getComputedStyle', 'getSelection', 'matchMedia', 'scrollTo', 'scrollBy', 'postMessage', 'addEventListener', 'removeEventListener', 'dispatchEvent'],
  ...['innerWidth', 'innerHeight', 'outerWidth', 'outerHeight', 'scrollX', 'scrollY', 'devicePixelRatio'],
];

/** Node's own globals a page does not have. */
const NODE_ONLY = new Set(['process', 'Buffer', 'global', 'require', 'module', 'exports', '__dirname', '__filename']);

/** Whether a name that nothing declares is one of the page's. */
export function isPageGlobal(name: string): boolean {
  return PAGE_OBJECTS.has(name) || WINDOW_MEMBERS.includes(name) || /^(?:HTML|SVG)\w*Element$|[a-z]Event$/.test(name) || (name in globalThis && !NODE_ONLY.has(name));
}

/** The names a module declares or imports. */
export function moduleNames(mod: ModuleIR): Set<string> {
  return new Set([...mod.moduleJsx.moduleNames, ...mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name)), ...mod.moduleBody.flatMap((s) => Object.keys(t.getOuterBindingIdentifiers(s))), ...mod.components.map((c) => c.name), ...mod.hooks.map((h) => h.name)]);
}

const ON_WINDOW = WINDOW_MEMBERS.map((name) => [name, t.memberExpression(t.identifier('window'), t.identifier(name))] as const);

/**
 * `setTimeout(close, 300)` of a template as `window.setTimeout(close, 300)`: a template reads names of its component, and
 * what the component holds under the name `setTimeout` runs as the component's, which a browser refuses ("Illegal
 * invocation"), as `innerWidth` held by it would stay what it was. `isOwn`: the names that something here declares.
 */
export function throughWindow<T extends t.Node>(e: T, isOwn: (name: string) => boolean): T {
  return renameFree(e, new Map(ON_WINDOW.filter(([name]) => !isOwn(name))));
}
