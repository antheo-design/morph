import * as t from '@babel/types';
import { allNames, copy, freshName } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { Report } from './report.js';
import { constant, id, isFunc, isStill, keyOf, standsAt } from '../../form/live/tree.js';
import { VUE_NAME } from './vue-names.js';

/**
 * Two packages hand out a pair of functions for one context: `createContext` of reka-ui (and radix-vue before it) and
 * `createInjectionState` of VueUse. A project calls them once at the top of a file:
 *
 *     export const [useSidebar, provideSidebar] = createContext<Sidebar>('Sidebar')
 *
 * What they do is documented and small, so the call is written out here as the key and the two functions it stands for,
 * and the rest of the reader finds an ordinary `provide` and `inject` in there.
 */
export function withoutMakers(statements: t.Statement[], texts: ReadonlyMap<string, string>, report?: Report): t.Statement[] {
  const makers = importedMakers(statements);
  if (!makers.size) return statements;
  const taken = new Set(statements.flatMap((s) => [...allNames(s)]));
  return statements.flatMap((s) => {
    const pair = pairOf(s, makers);
    const written = pair && WRITTEN[pair.maker]?.({ ...pair, name: (base) => fresh(base, taken), texts, statements });
    if (!pair || !written) return [s];
    report?.took(...pair.around);
    pair.call.arguments.filter((a) => !isFunc(a)).forEach((a) => report?.leftOut(a));
    report?.leftOut(pair.call.typeParameters);
    report?.trust('vue-package-maker', `${pair.maker} of ${makers.get(pair.maker)} is read as that package describes it: a key, a function that provides it and one that takes it.`, pair.call);
    return written.map((x) => placed(pair.exported && t.isFunctionDeclaration(x) && pair.names.includes(x.id!.name) ? t.exportNamedDeclaration(x) : x, s));
  });
}

interface Pair {
  maker: string;
  /** the names the two functions get, in the order the maker gives them; null for one that is not taken */
  names: (string | null)[];
  call: t.CallExpression;
  exported: boolean;
  around: t.Node[];
}

interface Writing extends Pair {
  name(base: string): string;
  texts: ReadonlyMap<string, string>;
  statements: t.Statement[];
}

/** The functions of packages this file writes out; an import of one is of no use once that is done. */
export const isMaker = (from: string, name: string): boolean => PACKAGES[name]?.test(from) === true;

const PACKAGES: Record<string, RegExp> = { createContext: /^(?:reka-ui|radix-vue)$/, createInjectionState: /^@vueuse\/(?:core|shared)$/ };

/** The makers a file imports, by their own names, with the package of each. One under another local name is left alone. */
function importedMakers(statements: t.Statement[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of statements) {
    if (!t.isImportDeclaration(s)) continue;
    for (const x of s.specifiers) {
      if (t.isImportSpecifier(x) && t.isIdentifier(x.imported, { name: x.local.name }) && isMaker(s.source.value, x.local.name)) out.set(x.local.name, s.source.value);
    }
  }
  return out;
}

/** `const [useMenu, provideMenu] = createContext(…)`, exported or not. */
function pairOf(s: t.Statement, makers: ReadonlyMap<string, string>): Pair | null {
  const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
  const [d, more] = t.isVariableDeclaration(inner, { kind: 'const' }) ? inner.declarations : [];
  const call = d?.init ? unwrap(d.init) : null;
  if (!d || more || !t.isArrayPattern(d.id) || !t.isCallExpression(call) || !t.isIdentifier(call.callee) || !makers.has(call.callee.name)) return null;
  const { elements } = d.id;
  if (elements.length > 2 || !elements.every((e) => e === null || t.isIdentifier(e))) return null;
  const names = elements.map((e) => (t.isIdentifier(e) ? e.name : null));
  return { maker: call.callee.name, names, call, exported: s !== inner, around: [s, inner!, d, d.id, d.init!, call, call.callee, ...elements.filter((e) => e !== null)] };
}

const WRITTEN: Record<string, (w: Writing) => t.Statement[] | null> = {
  createContext(w) {
    const [first, second] = w.call.arguments;
    const names = t.isStringLiteral(first) ? [first.value] : t.isArrayExpression(first) && first.elements.every((e) => t.isStringLiteral(e)) ? (first.elements as t.StringLiteral[]).map((e) => e.value) : null;
    if (!names || (second && !t.isStringLiteral(second)) || w.call.arguments.length > 2) return null;
    const text = t.isStringLiteral(second) ? second.value : names.length === 1 && t.isStringLiteral(first) ? `${names[0]}Context` : names.join('/');
    const [take, provide] = w.names;
    const key = w.name(contextName(text));
    const holds = typeGiven(w.call);
    const within = t.isStringLiteral(first) ? `\`${names[0]}\`` : `one of the following components: ${names.join(', ')}`;
    const context = id('context');
    const fallback = take && givenSomewhere(take, w.texts) ? typed(id('fallback'), holds, true) : null;
    return [
      keyOfContext(key, text, holds),
      ...(take
        ? [
            func(take, fallback ? [fallback] : [], [
              constant('context', t.callExpression(id(`${VUE_NAME}inject`), [id(key), ...(fallback ? [id('fallback')] : [])])),
              t.ifStatement(
                t.logicalExpression('&&', t.unaryExpression('!', context), t.binaryExpression('!==', context, t.nullLiteral())),
                t.blockStatement([t.throwStatement(t.newExpression(id('Error'), [t.stringLiteral(`Injection \`Symbol(${text})\` not found. Component must be used within ${within}`)]))]),
              ),
              t.returnStatement(context),
            ]),
          ]
        : []),
      ...(provide ? [func(provide, [typed(id('contextValue'), holds)], [provided(key, id('contextValue')), t.returnStatement(id('contextValue'))])] : []),
    ];
  },

  createInjectionState(w) {
    const [first, second] = w.call.arguments;
    const options = second && unwrap(second as t.Expression);
    if (!first || w.call.arguments.length > 2 || (options && !t.isObjectExpression(options))) return null;
    const given = new Map(options ? options.properties.map((p): [string | null, t.Node] => (t.isObjectProperty(p) ? [keyOf(p), p.value] : [null, p])) : []);
    if ([...given].some(([key, value]) => (key !== 'injectionKey' && key !== 'defaultValue') || !isStill(value))) return null;
    const [provide, take] = w.names;
    if (provide && take && takesItsOwn(provide, take, w)) return null;
    const source = unwrap(first as t.Expression);
    const made = isFunc(source) ? source : t.isIdentifier(source) ? functionNamed(source.name, w.statements) : null;
    const params = made ? forwarded(made) : null;
    if (!made || !params) return null;
    const base = ((provide ?? take)!.match(/^(?:use)?(?:Provide|Inject|provide|inject)?(.*?)(?:Context|State|Store)?$/)?.[1] || 'Injection').replace(/^./, (c) => c.toUpperCase());
    const own = given.get('injectionKey') as t.Expression | undefined;
    const key = own ? null : w.name(`${base}Context`);
    const by = (): t.Expression => (own ? copy(own) : id(key!));
    const state = t.isIdentifier(source) ? source.name : w.name(`use${base}State`);
    const fallback = given.get('defaultValue') as t.Expression | undefined;
    return [
      ...(key ? [keyOfContext(key, t.isIdentifier(source) ? source.name : 'InjectionState', null)] : []),
      ...(isFunc(source) ? [constant(state, source)] : []),
      ...(provide
        ? [func(provide, params, [constant('state', t.callExpression(id(state), params.map((p) => id(p.name)))), t.expressionStatement(t.callExpression(id(`${VUE_NAME}provide`), [by(), id('state')])), t.returnStatement(id('state'))])]
        : []),
      ...(take ? [func(take, [], [t.returnStatement(t.callExpression(id(`${VUE_NAME}inject`), [by(), ...(fallback ? [copy(fallback)] : [])]))])] : []),
    ];
  },
};

function keyOfContext(name: string, text: string, holds: t.TSType | null): t.Statement {
  const key = constant(name, t.callExpression(id('Symbol'), [t.stringLiteral(text)]));
  const type = t.tsTypeReference(id('InjectionKey'), holds ? t.tsTypeParameterInstantiation([copy(holds)]) : null);
  key.declarations[0]!.init = t.tsAsExpression(key.declarations[0]!.init!, type);
  return key;
}

const provided = (key: string, value: t.Expression): t.Statement => t.expressionStatement(t.callExpression(id(`${VUE_NAME}provide`), [id(key), value]));

const func = (name: string, params: t.Identifier[], body: t.Statement[]): t.FunctionDeclaration => t.functionDeclaration(id(name), params, t.blockStatement(body));

function typed(name: t.Identifier, type: t.TSType | null, optional = false): t.Identifier {
  if (type) name.typeAnnotation = t.tsTypeAnnotation(copy(type));
  if (optional) name.optional = true;
  return name;
}

function typeGiven(call: t.CallExpression): t.TSType | null {
  return t.isTSTypeParameterInstantiation(call.typeParameters) ? (call.typeParameters.params[0] ?? null) : null;
}

/** `SidebarContext` for `'Sidebar'`, `'SidebarContext'` and `'Tabs/List'` */
function contextName(text: string): string {
  const words = text.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  return `${words.replace(/Context$/, '') || 'Shared'}Context`;
}

function fresh(base: string, taken: Set<string>): string {
  const name = freshName(base, taken);
  taken.add(name);
  return name;
}

/** Whether some file calls this function with an argument; one that nobody gives is not there. */
function givenSomewhere(name: string, texts: ReadonlyMap<string, string>): boolean {
  const call = new RegExp(`\\b${name}\\s*(?:<[^()]*>\\s*)?\\(\\s*[^)\\s]`);
  return [...texts.values()].some((text) => call.test(text));
}

/** VueUse lets the component that provides take the value itself, which `inject` does not. */
function takesItsOwn(provide: string, take: string, { texts, statements }: Writing): boolean {
  const calls = (name: string): RegExp => new RegExp(`\\b${name}\\s*(?:<[^()]*>\\s*)?\\(`);
  const takers = [take, ...statements.flatMap((s) => (s.type === 'ExportNamedDeclaration' && s.declaration ? [s.declaration] : [s])).flatMap((s) => (t.isFunctionDeclaration(s) && s.id && allNames(s).has(take) ? [s.id.name] : []))];
  return [...texts].some(([file, text]) => file.endsWith('.vue') && calls(provide).test(text) && takers.some((x) => calls(x).test(text)));
}

function functionNamed(name: string, statements: t.Statement[]): t.Function | null {
  for (const s of statements) {
    const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isFunctionDeclaration(inner) && inner.id?.name === name) return inner;
    const d = t.isVariableDeclaration(inner) ? inner.declarations.find((x) => t.isIdentifier(x.id, { name })) : null;
    if (d) return isFunc(d.init) ? d.init : null;
  }
  return null;
}

/** The parameters of a function that hands each of its arguments on to this one; null when one takes any number. */
function forwarded(fn: t.Function): t.Identifier[] | null {
  const out: t.Identifier[] = [];
  for (const [i, p] of fn.params.entries()) {
    const target = t.isAssignmentPattern(p) ? p.left : p;
    if (!t.isIdentifier(target) && !t.isObjectPattern(target) && !t.isArrayPattern(target)) return null;
    const name = id(t.isIdentifier(target) ? target.name : `given${i + 1}`);
    if (t.isTSTypeAnnotation(target.typeAnnotation)) name.typeAnnotation = copy(target.typeAnnotation);
    if (t.isAssignmentPattern(p) || (t.isIdentifier(target) && target.optional)) name.optional = true;
    out.push(name);
  }
  return out;
}

/** Gives what was written here the place of the call it comes from; code of the file keeps its own. */
function placed<N extends t.Node>(node: N, at: t.Node): N {
  t.traverseFast(node, (n) => {
    if (!n.loc) standsAt(n, at);
  });
  return node;
}
