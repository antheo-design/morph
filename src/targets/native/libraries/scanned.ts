import { parse } from '@babel/parser';
import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { buildSync } from 'esbuild';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { traverse } from '../../../analyzer/parse.js';

/**
 * Reads the code of an installed package no table knows. When what a file takes of it, with all that this runs, asks for
 * nothing but the language and what Expo gives an app, it works on a phone as it does on the web.
 */

/** What an app made with Expo has besides the names of the language. `window` is there and has none of a page, so it is not one. */
const GIVEN: ReadonlySet<string> = new Set([
  ...['undefined', 'NaN', 'Infinity', 'Object', 'Function', 'Boolean', 'Symbol', 'Number', 'BigInt', 'Math', 'Date', 'String', 'RegExp', 'Array', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'JSON', 'Promise', 'Reflect', 'Proxy', 'ArrayBuffer', 'DataView'],
  ...['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'],
  ...['Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'escape', 'unescape', 'arguments'],
  ...['console', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'performance'],
  ...['fetch', 'Headers', 'Request', 'Response', 'FormData', 'XMLHttpRequest', 'WebSocket', 'Blob', 'File', 'FileReader', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder', 'structuredClone', 'atob', 'btoa'],
  // a package reads these to see whether it is being built, which the bundler of the app fills in
  'process', 'module', 'exports', 'require', '__DEV__',
]);
const LANGUAGE: ReadonlySet<string> = new Set(['DateTimeFormat', 'NumberFormat', 'Collator']);
const GLOBAL = /^(?:globalThis|global|self|window)$/;
/** What a package looks for before it uses it, and does well without. */
const ASKED = /^(?:Iterator|SharedArrayBuffer|define)$/;

const found = new Map<string, boolean>();

/** Whether what a file takes of an installed package runs on a phone; false when it is not installed or cannot be told. */
export function runsAnywhere(file: string, from: string, names: readonly string[]): boolean {
  const home = homeOf(dirname(file), from);
  if (home === null) return false;
  const key = [home, from, ...[...names].sort()].join('\0');
  let is = found.get(key);
  if (is === undefined) found.set(key, (is = scan(home, from, names)));
  return is;
}

/** The folder a package is installed in, for a file of a folder; null when it is in none. */
function homeOf(dir: string, from: string): string | null {
  const name = from.split('/').slice(0, from.startsWith('@') ? 2 : 1).join('/');
  if (existsSync(join(dir, 'node_modules', name))) return dir;
  return dirname(dir) === dir ? null : homeOf(dirname(dir), from);
}

function scan(dir: string, from: string, names: readonly string[]): boolean {
  const source = JSON.stringify(from);
  const contents = names.length ? `import * as all from ${source};\nkeep(${names.map((name) => (name === '*' ? 'all' : `all[${JSON.stringify(name)}]`)).join(', ')});` : `import ${source};`;
  try {
    const { outputFiles } = buildSync({
      stdin: { contents, resolveDir: dir, loader: 'js' },
      bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent', target: 'esnext',
      mainFields: ['react-native', 'browser', 'module', 'main'], conditions: ['react-native'],
      // what a package says it does without is there all the same in the app, where nothing is shaken out
      ignoreAnnotations: true, minifySyntax: true, define: { 'process.env.NODE_ENV': '"production"' },
      external: ['react', 'react/*', 'react-native', 'react-dom', 'react-dom/*'],
    });
    const code = outputFiles[0]?.text ?? '';
    return code.length < LARGE && !asksForPage(code);
  } catch {
    // not installed, or it needs a file of Node or of another language
    return false;
  }
}

/** A package this large draws or runs something of its own: a person has to look. */
const LARGE = 600_000;

/** Whether some code uses a name only a browser has, draws an element of a page, or makes code as it runs, which a phone does not. */
export function asksForPage(code: string): boolean {
  const ast = parse(code, { sourceType: 'module', errorRecovery: true });
  let asks = false;
  // a package keeps a value of its own there: `globalThis.counter ||= 0`
  const own = new Set<string>();
  t.traverseFast(ast, (node) => {
    if (t.isAssignmentExpression(node) && t.isMemberExpression(node.left) && t.isIdentifier(node.left.object) && GLOBAL.test(node.left.object.name) && t.isIdentifier(node.left.property)) own.add(node.left.property.name);
  });
  const stop = (path: NodePath): void => {
    asks = true;
    path.stop();
  };
  traverse(ast, {
    'ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration'(path: NodePath) {
      const from = 'source' in path.node && t.isStringLiteral(path.node.source) ? path.node.source.value : '';
      if (from.startsWith('react-dom')) stop(path);
    },
    ReferencedIdentifier(path: NodePath<t.Identifier | t.JSXIdentifier>) {
      const { node, parent } = path;
      const { name } = node;
      if (name === 'keep' || path.scope.hasBinding(name, true)) return;
      if (t.isUnaryExpression(parent, { operator: 'typeof' })) return;
      const member = (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === node ? (t.isIdentifier(parent.property) && !parent.computed ? parent.property.name : t.isStringLiteral(parent.property) ? parent.property.value : '') : null;
      if (GLOBAL.test(name)) {
        // handed on whole, what is read of it is seen by its name
        if (member !== null && !GIVEN.has(member) && !own.has(member) && !/^__/.test(member)) stop(path);
      } else if (name === 'Intl') {
        if (!member || !LANGUAGE.has(member)) stop(path);
      } else if (!GIVEN.has(name)) {
        if (!ASKED.test(name)) stop(path);
      } else if (name === 'Function' && (t.isNewExpression(parent) || t.isCallExpression(parent)) && parent.callee === node) stop(path);
      else if (name === 'require' && t.isCallExpression(parent)) stop(path);
      else if (name === 'process' && member !== 'env') stop(path);
    },
    'MemberExpression|OptionalMemberExpression|ObjectProperty'(path: NodePath) {
      const { node } = path;
      const name = t.isObjectProperty(node) ? node.key : t.isMemberExpression(node) || t.isOptionalMemberExpression(node) ? node.property : null;
      if (OF_PAGE.test(t.isIdentifier(name) ? name.name : t.isStringLiteral(name) ? name.value : '')) stop(path);
    },
    MetaProperty(path) {
      if (path.node.meta.name === 'import') stop(path);
    },
    JSXOpeningElement: stop,
    CallExpression(path) {
      const { callee, arguments: given } = path.node;
      const last = t.isSequenceExpression(callee) ? callee.expressions.at(-1) : callee;
      const called = t.isIdentifier(last) ? last.name : t.isMemberExpression(last) && t.isIdentifier(last.property) ? last.property.name : '';
      const [first] = given;
      if (t.isStringLiteral(first) && (DRAWS.test(called) || first.value.startsWith('react-dom'))) stop(path);
    },
  });
  return asks;
}

/** What only an element of a page has, or an event of one: a package may be handed the element and ask for no name of the browser. */
const OF_PAGE = /^(?:getBoundingClientRect|getClientRects|(?:offset|client)(?:Width|Height|Top|Left|Parent|X|Y)|scroll(?:Top|Left|Width|Height|IntoView)|classList|querySelector(?:All)?|innerHTML|textContent|ownerDocument|defaultView|parentElement|parentNode|childNodes|nodeType|nodeName|tagName|appendChild|removeChild|setAttribute|getAttribute|removeAttribute|contentWindow|currentTarget|relatedTarget|addEventListener|dataTransfer|document|documentElement|localStorage|sessionStorage|navigator|on(?:Mouse|Drag|Drop|Wheel|Key)[A-Z]?\w*)$/;

/** `createElement('div')`, `jsx("div")` */
const DRAWS = /^(?:createElement|cloneElement|_?jsxs?|jsxDEV|createElementNS)\d*$/;
