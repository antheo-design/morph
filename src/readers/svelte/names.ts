import * as t from '@babel/types';
import { capitalize, componentProp } from '../../form/live/attributes.js';
import { isMember, memberKey } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';
import { eventOf, publicEvent } from './events.js';

/** What the packages of Svelte itself export, by the package. `svelte/store` is not among them: a store is an object like any other. */
const SVELTE = new Set(['svelte', 'svelte/legacy', 'svelte/events', 'svelte/reactivity', 'svelte/reactivity/window', 'svelte/motion', 'svelte/transition', 'svelte/animate', 'svelte/easing', 'svelte/attachments', 'svelte/internal', 'svelte/action', 'svelte/elements']);

export const isSveltePackage = (from: string): boolean => SVELTE.has(from);

/** The functions the compiler knows without an import. */
const RUNES = new Set(['$state', '$derived', '$props', '$bindable', '$effect', '$inspect', '$host']);

/** What the names of a file stand for, where Svelte is what they come from. */
export class SvelteNames {
  /** the local name of each import from a package of Svelte, with the package */
  private readonly imported = new Map<string, { from: string; name: string }>();
  readonly declared = new Set<string>();

  constructor(statements: readonly t.Statement[], names: Iterable<string> = []) {
    for (const name of names) this.declared.add(name);
    for (const s of statements) {
      if (!t.isImportDeclaration(s)) continue;
      for (const x of s.specifiers) {
        if (!SVELTE.has(s.source.value)) this.declared.add(x.local.name);
        else if (t.isImportSpecifier(x)) this.imported.set(x.local.name, { from: s.source.value, name: t.isIdentifier(x.imported) ? x.imported.name : x.imported.value });
        else this.imported.set(x.local.name, { from: s.source.value, name: '*' });
      }
    }
  }

  /** `$state`, `$derived.by`: the rune a callee is, or null. A store called `state` would make `$state` something else. */
  rune(callee: t.Node): string | null {
    const n = unwrap(callee);
    if (t.isIdentifier(n)) return RUNES.has(n.name) && !this.declared.has(n.name.slice(1)) ? n.name : null;
    if (!isMember(n) || !t.isIdentifier(n.object) || !this.rune(n.object)) return null;
    return `${n.object.name}.${memberKey(n)}`;
  }

  /** `onMount`, `tick`: what a name imports from `svelte`, or null. */
  api(callee: t.Node): string | null {
    const n = unwrap(callee);
    const found = t.isIdentifier(n) ? this.imported.get(n.name) : undefined;
    return found ? found.name : null;
  }

  /** The same with its package, for what is not in `svelte` itself. */
  from(name: string): { from: string; name: string } | null {
    return this.imported.get(name) ?? null;
  }
}

/** Whether code calls a rune, which puts its whole file into runes mode. */
export function usesRunes(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (n) => void (found ||= t.isIdentifier(n) && RUNES.has(n.name)));
  return found;
}

/**
 * The React name of a prop. Svelte's listeners are props in lower case (`onclick`), React's have capitals; which ones an
 * event of the page has is known, and any other name gets the first.
 */
export function publicName(name: string): string {
  if (!/^on[a-z]/.test(name)) return componentProp(name);
  const { event, capture } = eventOf(name);
  return `${publicEvent(event)}${capture ? 'Capture' : ''}`;
}

/** The prop that tells a parent who writes `bind:value` of a new value. */
export function bindProp(name: string): string {
  return `on${capitalize(publicName(name))}Change`;
}

/** What a context found by a text is called: `'tabs'` is `TabsContext`. */
export function contextName(key: string): string {
  const words = key.split(/[^A-Za-z0-9]+/).filter(Boolean).map(capitalize).join('');
  const name = /context$/i.test(words) ? words : `${words}Context`;
  return /^[A-Za-z]/.test(name) ? name : `Svelte${name}`;
}
