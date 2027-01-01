import * as t from '@babel/types';
import { parseScript } from '../../readers/angular/script.js';
import { calledFrom, declarationAt, Edits, functionIn, plainExpression } from './edits.js';
import type { Instrumented } from './index.js';
import type { Spot, SpotOwner } from './plan.js';
import { plainVariable } from './vue.js';

const FROM = 'morph:capsule/angular';
const IMPORT = `import { around as around__, component as component__, hook as hook__, held as held__ } from ${JSON.stringify(FROM)};\n`;

/** What the Angular compiler has to know of the import above; the bundler finds the file itself. */
export const ANGULAR_RUNTIME = {
  path: 'morph-capsule.d.ts',
  kind: 'module' as const,
  contents: `declare module ${JSON.stringify(FROM)} {
  import type { FactoryProvider, WritableSignal } from '@angular/core';
  export interface Scope {
    first<T>(cell: string, start: () => T): T;
    later<F>(cell: string, compute: F): F;
    cell(cell: string, read: () => unknown, write?: ((value: unknown) => void) | null): void;
  }
  export function around(): FactoryProvider;
  export function component(name: string, cells?: (scope: Scope) => void): Scope;
  export function hook(name: string): Scope;
  export function held<T>(scope: Scope, cell: string, signal: WritableSignal<T>): WritableSignal<T>;
}
`,
};

/**
 * Angular: `open = signal(false)` becomes `open = held__(this.capsule__, 'open', signal(this.capsule__.first('open', () => (false))))`.
 * A file can hold several components, and functions with signals of their own.
 */
export function instrumentAngular(code: string, file: string, owners: readonly SpotOwner[]): Instrumented {
  const edits = new Edits(code);
  const skipped: Instrumented['skipped'] = [];
  const ast = t.file(t.program(parseScript(code, file)));
  const classes = new Map<string, t.ClassDeclaration>();
  for (const s of ast.program.body) {
    const node = t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s) ? s.declaration : s;
    if (t.isClassDeclaration(node) && node.id) classes.set(node.id.name, node);
  }
  for (const owner of owners) {
    const of = classes.get(owner.name);
    if (owner.kind === 'component' && of) {
      component(edits, ast, of, owner, skipped);
      continue;
    }
    const fn = functionIn(ast, edits.offset(owner.at), edits.offset({ line: owner.at.endLine, column: owner.at.endColumn }));
    if (!fn || !t.isBlockStatement(fn.body)) {
      if (owner.spots.length) skipped.push({ owner: owner.as, name: '', why: owner.kind === 'component' ? 'its class was not found' : 'its function was not found' });
      continue;
    }
    const from = (fn.body.start as number) + 1;
    edits.insert(from, ` const capsule__ = hook__(${JSON.stringify(owner.as)});`);
    for (const spot of owner.spots) {
      const found = declarationAt(ast, edits.offset(spot.at));
      if (!signal(edits, ast, spot, found?.of.init, 'capsule__') && !plainVariable(edits, spot, found, from)) skipped.push(notFollowed(owner, spot));
    }
  }
  edits.insert(0, IMPORT);
  return { code: edits.toString(), skipped };
}

const notFollowed = (owner: SpotOwner, spot: Spot): Instrumented['skipped'][number] => ({ owner: owner.as, name: spot.as, why: 'it is declared in a way that is not followed' });

function component(edits: Edits, ast: t.File, of: t.ClassDeclaration, owner: SpotOwner, skipped: Instrumented['skipped']): void {
  const object = (of.decorators ?? []).map((d) => d.expression).find((d): d is t.CallExpression => t.isCallExpression(d) && calledFrom(d, ast, '@angular/core') === 'Component')?.arguments[0];
  if (t.isObjectExpression(object)) {
    const providers = object.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'providers' }));
    if (!providers) edits.insert((object.start as number) + 1, ' providers: [around__()],');
    else edits.around(providers.value, '[around__(), ', ']');
  }
  const cells: string[] = [];
  for (const spot of owner.spots) {
    const at = edits.offset(spot.at);
    const field = of.body.body.find((m): m is t.ClassProperty => t.isClassProperty(m) && (m.start as number) <= at && at < (m.end as number));
    if (signal(edits, ast, spot, field?.value, 'this.capsule__')) continue;
    const place = field && plainField(field);
    if (place) cells.push(` scope__.cell(${JSON.stringify(spot.as)}, () => ${place}, (given__) => { ${place} = given__ as never; });`);
    else skipped.push(notFollowed(owner, spot));
  }
  // first in the class, since the fields below use it
  edits.insert((of.body.start as number) + 1, ` readonly capsule__ = component__(${JSON.stringify(owner.as)}${cells.length ? `, (scope__) => {${cells.join('')} }` : ''});`);
}

/** `signal(x)` and `linkedSignal(() => x)`: whether it is one, and was tied to the capsule. */
function signal(edits: Edits, ast: t.File, spot: Spot, value: t.Expression | null | undefined, scope: string): boolean {
  const init = plainExpression(value);
  const maker = calledFrom(init, ast, '@angular/core');
  if (!t.isCallExpression(init) || (maker !== 'signal' && maker !== 'linkedSignal')) return false;
  const [arg] = init.arguments;
  const name = JSON.stringify(spot.as);
  if (maker === 'linkedSignal') {
    // `linkedSignal({ source, computation })` has two functions, and neither alone gives the value
    if (!t.isArrowFunctionExpression(arg) && !t.isFunctionExpression(arg)) return false;
    if (spot.kind !== 'box') edits.around(arg, `${scope}.later(${name}, `, ')');
  } else if (spot.kind !== 'box') {
    if (arg) edits.around(arg, `${scope}.first(${name}, () => (`, '))');
    else edits.insert((init.end as number) - 1, `${scope}.first(${name}, () => undefined)`);
  }
  edits.around(init, `held__(${scope}, ${name}, `, ')');
  return true;
}

/** Where a plain field keeps its value: `last = 0` in itself, `last = { current: 0 }` in its box. */
function plainField(field: t.ClassProperty): string | null {
  if (!t.isIdentifier(field.key) || field.computed) return null;
  const init = plainExpression(field.value);
  if (t.isObjectExpression(init) && init.properties.some((p) => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'current' }))) return `this.${field.key.name}.current`;
  return field.readonly ? null : `this.${field.key.name}`;
}
