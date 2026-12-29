import * as t from '@babel/types';
import { capitalize, componentProp, REACT_EVENTS } from '../../form/live/attributes.js';
import { inScope, NO_SCOPE, type Scope } from '../../form/scope.js';

/** What a name of a file is in a package of Angular: `signal` of `@angular/core`, whatever the file calls it. */
export interface Api {
  from: string;
  name: string;
}

/** The names a file has from Angular, and every name it declares or imports. */
export class AngularNames {
  private readonly apis = new Map<string, Api>();
  /** `import * as ng from '@angular/core'` */
  private readonly spaces = new Map<string, string>();
  readonly declared = new Set<string>();

  constructor(statements: readonly t.Statement[]) {
    for (const s of statements) {
      if (t.isImportDeclaration(s)) {
        for (const x of s.specifiers) {
          this.declared.add(x.local.name);
          if (!isAngularPackage(s.source.value)) continue;
          if (t.isImportSpecifier(x)) this.apis.set(x.local.name, { from: s.source.value, name: t.isIdentifier(x.imported) ? x.imported.name : x.imported.value });
          else if (t.isImportNamespaceSpecifier(x)) this.spaces.set(x.local.name, s.source.value);
        }
        continue;
      }
      const inner = (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) && s.declaration ? s.declaration : s;
      if (t.isVariableDeclaration(inner)) for (const d of inner.declarations) for (const n of Object.keys(t.getBindingIdentifiers(d.id))) this.declared.add(n);
      else if ('id' in inner && t.isIdentifier(inner.id as t.Node | null)) this.declared.add((inner.id as t.Identifier).name);
    }
  }

  /** The function of Angular an expression names: `signal`, `input.required`, `ng.computed`; null for anything else. */
  api(node: t.Node, scope: Scope = NO_SCOPE): string | null {
    if (t.isIdentifier(node)) return inScope(scope, node.name) ? null : (this.apis.get(node.name)?.name ?? null);
    if (!t.isMemberExpression(node) || node.computed || !t.isIdentifier(node.property) || !t.isIdentifier(node.object) || inScope(scope, node.object.name)) return null;
    if (this.spaces.has(node.object.name)) return node.property.name;
    const of = this.apis.get(node.object.name);
    return of ? `${of.name}.${node.property.name}` : null;
  }

  from(name: string): Api | null {
    return this.apis.get(name) ?? null;
  }
}

export const isAngularPackage = (from: string): boolean => /^@angular\/(?:core|common|forms|platform-browser)(?:\/|$)/.test(from);

/**
 * The React prop a parent listens to an output with. Angular's own advice is a name without `on`, so `confirm` is what React
 * calls `onConfirm`; one that is called `onSelect` in the class is that already.
 */
export function outputProp(name: string): string {
  return /^on[A-Z]/.test(name) ? name : `on${capitalize(name)}`;
}

/** The React prop an input is. */
export function inputProp(name: string): string {
  return name === 'class' ? 'className' : name === 'for' ? 'htmlFor' : /-/.test(name) ? componentProp(name) : name;
}

/** The React prop for an event of the page on a component: `keydown` is `onKeyDown`. */
export function domEventProp(event: string): string {
  return REACT_EVENTS.get(event) ?? `on${capitalize(event)}`;
}
