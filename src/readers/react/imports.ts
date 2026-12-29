import * as t from '@babel/types';
import { unwrap } from '../../form/scope.js';
import type { FormImport } from '../../form/types.js';

/** Where a name in the file comes from. `path` is what is read from the package: ['motion', 'div'], ['useState']. */
export interface Origin {
  from: string;
  path: string[];
}

const REACT = new Set(['react', 'react-dom', 'react-dom/client']);
const MOTION = /^(framer-motion|motion)(\/|$)/;
/** entry points that export the elements themselves (`import * as motion from 'motion/react-client'`, then `motion.div`) */
const MOTION_ELEMENTS = /^(framer-motion\/(m|client)|motion\/(react-m|react-client))$/;

/** Effects of a phone's file that wait until the canvases in their first argument can be drawn on, and are React's otherwise. */
const DRAWING = /(^|\/)morph-native\/canvas-effect$/;
const WAITING: ReadonlyMap<string, string> = new Map([
  ['useCanvasEffect', 'useEffect'],
  ['useCanvasLayoutEffect', 'useLayoutEffect'],
]);

/** The imports of a file, and what a name or `a.b` that starts at one of them stands for. */
/**
 * A phone reads what was saved before the first component that asks for it is shown, and leaves a screen by itself: the
 * component is put in a helper for that, and is the same one.
 */
const GATES = /(?:^|\/)morph-native\/(?:browser-storage\/afterStorage|lib-next-redirect\/leaves)$/;

export class Imports {
  readonly list: FormImport[] = [];
  private readonly byLocal = new Map<string, FormImport>();

  add(node: t.ImportDeclaration): void {
    const from = node.source.value;
    const typeOnly = node.importKind === 'type' || node.importKind === 'typeof';
    if (node.specifiers.length === 0) this.list.push({ from, imported: '', local: '', typeOnly });
    for (const s of node.specifiers) {
      const imported = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportNamespaceSpecifier(s) ? '*' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const one: FormImport = { from, imported, local: s.local.name, typeOnly: typeOnly || (t.isImportSpecifier(s) && s.importKind === 'type') };
      this.list.push(one);
      this.byLocal.set(one.local, one);
    }
  }

  get(local: string): FormImport | undefined {
    return this.byLocal.get(local);
  }

  /** `useState`, `React.useState`, `motion.div`: the package and the path read from it. Null for anything else. */
  origin(node: t.Node | null | undefined): Origin | null {
    const path = node ? pathOf(node) : null;
    const root = path && this.byLocal.get(path[0] ?? '');
    if (!path || !root) return null;
    const rest = path.slice(1);
    // a namespace and React's default export are both "everything the package exports"
    const whole = root.imported === '*' || (root.imported === 'default' && REACT.has(root.from));
    return { from: root.from, path: whole ? rest : [root.imported, ...rest] };
  }

  /** The React export a node names (`useEffect`, `memo`, `Fragment`), or null. */
  react(node: t.Node | null | undefined): string | null {
    const origin = this.origin(node);
    if (!origin || origin.path.length !== 1) return null;
    return REACT.has(origin.from) ? origin.path[0]! : this.waits(node);
  }

  /** What a call wraps a component in that changes when it is drawn, not what it does: `memo`, `forwardRef`, or `gate` for a helper of a phone. */
  wrapper(node: t.Node | null | undefined): 'memo' | 'forwardRef' | 'gate' | null {
    const react = this.react(node);
    if (react === 'memo' || react === 'forwardRef') return react;
    const origin = this.origin(node);
    return origin && GATES.test(`${origin.from}/${origin.path.join('.')}`) ? 'gate' : null;
  }

  /** The effect of React that `useCanvasEffect` and the like are once their canvases are there, or null. */
  waits(node: t.Node | null | undefined): string | null {
    const origin = this.origin(node);
    return origin && DRAWING.test(origin.from) ? (WAITING.get(origin.path[0] ?? '') ?? null) : null;
  }

  /** What a node names in Framer Motion: ['motion', 'div'], ['AnimatePresence'], ['motion', 'create']. `m` reads as `motion`. */
  motion(node: t.Node | null | undefined): string[] | null {
    const origin = this.origin(node);
    if (!origin || !MOTION.test(origin.from)) return null;
    if (MOTION_ELEMENTS.test(origin.from)) return ['motion', ...origin.path];
    return origin.path[0] === 'm' ? ['motion', ...origin.path.slice(1)] : origin.path;
  }
}

/** `a.b.c` in code or as a JSX name: ['a', 'b', 'c']. */
export function pathOf(node: t.Node): string[] | null {
  const n = unwrap(node);
  if (t.isIdentifier(n) || t.isJSXIdentifier(n)) return [n.name];
  if (t.isJSXMemberExpression(n)) {
    const object = pathOf(n.object);
    return object && [...object, n.property.name];
  }
  if (t.isMemberExpression(n)) {
    const object = pathOf(n.object);
    if (!object) return null;
    if (!n.computed && t.isIdentifier(n.property)) return [...object, n.property.name];
    return n.computed && t.isStringLiteral(n.property) ? [...object, n.property.value] : null;
  }
  return null;
}
