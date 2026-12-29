import * as t from '@babel/types';
import type { FormNode, FormUnit } from '../../form/types.js';
import { samePath } from '../libraries.js';
import { helperFile } from './parts.js';

/** A component that runs in a web view: its file on the phone, and the page's own file that runs inside. */
export interface InWebView {
  component: string;
  /** the phone's file and the page around the component, which only pass on what they are given */
  shells: ReadonlySet<FormUnit>;
  /** the page's own code, under the path of the phone's file */
  own: FormUnit;
}

/** `components/chart.page` seen from `components/chart.tsx`. */
function resolve(from: string, path: string, units: readonly FormUnit[]): FormUnit | null {
  if (!path.startsWith('.')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const s of path.split('/')) {
    if (s === '..') parts.pop();
    else if (s !== '.') parts.push(s);
  }
  const at = parts.join('/');
  return units.find((u) => u.file.replace(/\.[jt]sx?$/, '') === at) ?? null;
}

const shown = (n: FormNode): Extract<FormNode, { kind: 'component' }> | null => (n.kind === 'component' ? n : n.kind === 'group' && n.children.length === 1 ? shown(n.children[0]!) : null);

/**
 * The last step of the ladder runs the page's own code in a web view. Nothing of it was rewritten for a phone, so it is
 * compared with the original as it is, like any two React files, and not in the few words a page and a phone share.
 */
export function inWebViews(output: readonly FormUnit[]): InWebView[] {
  return output.flatMap((unit) =>
    unit.components.flatMap((c): InWebView[] => {
      const part = shown(c.view);
      const made = part && unit.imports.find((i) => i.local === part.name);
      if (!part || !made || helperFile(made.from) !== 'web-part') return [];
      const page = part.props.find((p) => p.name === 'page')?.value;
      const from = t.isIdentifier(page as t.Node) ? unit.imports.find((i) => i.local === (page as t.Identifier).name) : null;
      const shell = from ? resolve(unit.file, from.from, output) : null;
      const inner = shell?.components.map((x) => shown(x.view)).find(Boolean);
      const source = inner && shell!.imports.find((i) => i.local === inner.name);
      const own = source ? resolve(shell!.file, source.from, output) : null;
      return own?.components.some((x) => x.name === c.name) ? [{ component: c.name, shells: new Set([unit, shell!]), own: { ...own, file: unit.file, source: unit.source } }] : [];
    }),
  );
}

export const isShownInWebView = (views: readonly InWebView[], react: FormUnit): boolean => views.some((v) => samePath(v.own.file, react.file));
