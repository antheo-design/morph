import ts from 'typescript';

/**
 * The global names a phone has besides the JavaScript language itself, with a type for each: what React Native 0.88
 * installs (Libraries/Core/setUp*.js, src/private/setup), what its engine Hermes brings, and what Expo adds
 * (expo/src/winter). `window`, `self` and `global` all are the global object, so `window.setTimeout` works and
 * `window.innerWidth` is undefined.
 *
 * The names React Native's own types declare (src/types/globals.d.ts) keep those types when they are installed.
 */
export const PHONE_GLOBALS: Readonly<Record<string, string>> = {
  window: 'typeof globalThis',
  self: 'typeof globalThis',
  global: 'typeof globalThis',
  navigator: "{ readonly product: 'ReactNative' }",
  process: '{ readonly env: { readonly [name: string]: string | undefined } }',
  __DEV__: 'boolean',
  HermesInternal: 'object | null',
  console: '{ [method in "log" | "info" | "warn" | "error" | "debug" | "trace" | "table" | "group" | "groupCollapsed" | "groupEnd" | "assert" | "time" | "timeEnd"]: (...args: unknown[]) => void }',
  require: '(id: string) => any',
  module: '{ exports: any }',
  alert: '(message?: unknown) => void',
  setTimeout: '(handler: (...args: any[]) => void, timeout?: number, ...args: any[]) => number',
  clearTimeout: '(handle: number | null | undefined) => void',
  setInterval: '(handler: (...args: any[]) => void, timeout?: number, ...args: any[]) => number',
  clearInterval: '(handle: number | null | undefined) => void',
  setImmediate: '(handler: (...args: any[]) => void, ...args: any[]) => number',
  clearImmediate: '(handle: number | null | undefined) => void',
  requestAnimationFrame: '(callback: (time: number) => void) => number',
  cancelAnimationFrame: '(handle: number | null | undefined) => void',
  requestIdleCallback: '(callback: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void, options?: { timeout: number }) => number',
  cancelIdleCallback: '(handle: number | null | undefined) => void',
  queueMicrotask: '(callback: () => void) => void',
  structuredClone: '<T>(value: T) => T',
  performance: '{ now(): number; readonly timeOrigin: number; mark(name: string): unknown; measure(name: string, ...rest: unknown[]): unknown }',
  atob: '(data: string) => string',
  btoa: '(data: string) => string',
  fetch: '(input: any, init?: any) => Promise<any>',
  Headers: 'any',
  Request: 'any',
  Response: 'any',
  FormData: 'any',
  XMLHttpRequest: 'any',
  WebSocket: 'any',
  Blob: 'any',
  File: 'any',
  FileReader: 'any',
  URL: 'any',
  URLSearchParams: 'any',
  AbortController: 'any',
  AbortSignal: 'any',
  TextEncoder: '{ new (): { encode(text?: string): Uint8Array } }',
  TextDecoder: '{ new (label?: string): { decode(data?: ArrayBuffer | ArrayBufferView): string } }',
  ReadableStream: 'any',
  TextDecoderStream: 'any',
  TextEncoderStream: 'any',
  // Expo installs one (expo/src/winter): a class, so that `error instanceof DOMException` says what the error is
  DOMException: '{ new (message?: string, name?: string): DOMException; readonly prototype: DOMException }',
  Event: 'any',
  EventTarget: 'any',
  CustomEvent: 'any',
  DOMRect: 'any',
  DOMRectReadOnly: 'any',
  Node: 'any',
  Element: 'any',
  HTMLElement: 'any',
  Performance: 'any',
  PerformanceObserver: 'any',
};

/** The names that are the global object itself. */
export const GLOBAL_OBJECT: ReadonlySet<string> = new Set(['window', 'self', 'globalThis', 'global']);

/** Every value name a script declares for the whole program: `declare var x`, `declare global { function y… }`. */
export function declaredGlobals(source: string): Set<string> {
  const names = new Set<string>();
  const add = (statement: ts.Statement): void => {
    if (ts.isModuleDeclaration(statement) && statement.body && ts.isModuleBlock(statement.body)) statement.body.statements.forEach(add);
    else if (ts.isVariableStatement(statement)) for (const d of statement.declarationList.declarations) if (ts.isIdentifier(d.name)) names.add(d.name.text);
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) names.add(statement.name.text);
  };
  ts.createSourceFile('globals.d.ts', source, ts.ScriptTarget.Latest, false).statements.forEach(add);
  return names;
}

/** The declaration file for the phone's globals, without the names React Native's own types already declare. */
export function phoneDeclarations(declared: ReadonlySet<string>): string {
  const lines = Object.entries(PHONE_GLOBALS).filter(([name]) => !declared.has(name)).map(([name, type]) => `declare var ${name}: ${type};`);
  // pictures and fonts a bundler turns into an asset number, and a stylesheet some class libraries import
  for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ttf', 'otf', 'mp3', 'mp4', 'wav', 'lottie']) lines.push(`declare module '*.${ext}' { const asset: number; export default asset; }`);
  lines.push("declare module '*.css';");
  if (!declared.has('DOMException')) lines.push('interface DOMException extends Error { readonly code: number }');
  return `${lines.join('\n')}\n`;
}
