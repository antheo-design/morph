/**
 * `node:module` for the browser build. A project in the playground is a handful of sources with no packages, so what the
 * React Native writer asks a project for (Tailwind's style sheets, tailwind-merge) is what Morph carries itself, and
 * everything else is not installed, as it would be in a folder without node_modules.
 */
import * as tailwindMerge from 'tailwind-merge';
import index from 'morph-text:tailwindcss/index.css';
import preflight from 'morph-text:tailwindcss/preflight.css';
import theme from 'morph-text:tailwindcss/theme.css';
import utilities from 'morph-text:tailwindcss/utilities.css';
import { carry } from '../vfs.js';

const SHEETS: Readonly<Record<string, string>> = { index, preflight, theme, utilities };
const MODULES: Readonly<Record<string, unknown>> = { 'tailwind-merge': tailwindMerge };
const HOME = '/morph/packages';

for (const [name, code] of Object.entries(SHEETS)) carry(`${HOME}/tailwindcss/${name}.css`, code);

function missing(id: string): Error {
  const error = new Error(`Cannot find module '${id}'`) as Error & { code: string };
  error.code = 'MODULE_NOT_FOUND';
  return error;
}

export interface BrowserRequire {
  (id: string): unknown;
  resolve(id: string): string;
}

/** Like Node's, for the few packages of Morph's own. Where it is asked from makes no difference. */
export function createRequire(_from: string | URL): BrowserRequire {
  return Object.assign(
    (id: string): unknown => {
      if (!Object.hasOwn(MODULES, id)) throw missing(id);
      return MODULES[id];
    },
    {
      resolve: (id: string): string => {
        const sheet = /^tailwindcss\/(\w+)\.css$/.exec(id)?.[1];
        if (!sheet || !Object.hasOwn(SHEETS, sheet)) throw missing(id);
        return `${HOME}/${id}`;
      },
    },
  );
}

const BUILTIN = new Set(['assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2', 'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'timers', 'tls', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib']);

/** Whether Node brings a module itself: by its name, a part of it (`fs/promises`), or with `node:`. */
export function isBuiltin(id: string): boolean {
  return id.startsWith('node:') || BUILTIN.has(id.split('/')[0] ?? id);
}

export default { createRequire, isBuiltin };
