import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { messageOfThrown, RenderError } from './errors.js';

interface Babel {
  transformSync(code: string, options: object): { code?: string | null } | null;
}

const found = new Map<string, { babel: Babel; need: NodeJS.Require } | null>();

/** The Babel an app has (Expo's own build runs on it), and `require` as the app's folder sees it. Null without one. */
function babelIn(root: string): { babel: Babel; need: NodeJS.Require } | null {
  let known = found.get(root);
  if (known !== undefined) return known;
  const from = join(root, 'package.json');
  const need = createRequire(existsSync(from) ? from : join(root, 'node_modules', 'react-native', 'package.json'));
  try {
    known = { babel: need('@babel/core') as Babel, need };
  } catch {
    known = null;
  }
  found.set(root, known);
  return known;
}

const done = new Map<string, string>();

/** The code after one Babel plugin of the app, or null when the app does not have it. The same code is worked on once. */
export function throughPlugin(code: string, path: string, root: string, plugin: string, options: { syntax: readonly string[]; map: boolean }): string | null {
  const key = `${plugin}\n${code}`;
  const known = done.get(key);
  if (known !== undefined) return known;
  const app = babelIn(root);
  if (!app) return null;
  let made: unknown;
  try {
    made = app.need(plugin);
  } catch {
    return null;
  }
  let out: string;
  try {
    out = app.babel.transformSync(code, { filename: path, babelrc: false, configFile: false, highlightCode: false, sourceMaps: options.map ? 'inline' : false, parserOpts: { plugins: [...options.syntax] }, plugins: [made] })?.code ?? code;
  } catch (error) {
    const line = /\((\d+):\d+\)|^\s*>\s*(\d+) \|/m.exec(messageOfThrown(error));
    throw new RenderError('load', messageOfThrown(error).split('\n')[0]?.replace(`${path}: `, '').replace(/^.*?\.[jt]sx?: /, '') ?? '', line ? `${path}:${line[1] ?? line[2]}` : path);
  }
  done.set(key, out);
  return out;
}
