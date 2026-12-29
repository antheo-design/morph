import * as t from '@babel/types';
import { TextParser } from '../form/parse.js';
import { placesOf, putPlaces } from '../form/places.js';
import { writtenCode, writtenView } from '../form/text.js';
import type { At, FormComponent, FormContext, FormHook, FormImport, FormNode, FormProp, FormStep, FormUnit, NameKind, Unread } from '../form/types.js';
import { walkNode } from '../form/walk.js';
import { dictionary, flag, lines, list, maybe, named, objectAt, oneOf, optional, record, some, text, variable, word, type Codec } from './codec.js';
import { damaged, type Json, type JsonObject } from './json.js';

/** `Theme`, `ui.Theme`: a value, and a member of it. */
const isPath = (v: string): boolean => v.split('.').every((part, i) => t.isValidIdentifier(part, i === 0));
/** What an attribute, prop or event can be called on a page: `aria-label`, `on:click`. */
const isAttribute = (v: string): boolean => /^[^\s"'<>/={}()\u0000-\u001F\u007F]+$/.test(v);
const isTagName = (v: string): boolean => /^[A-Za-z][\w.:-]*$/.test(v);

const path = named('a name, or a name and its members', isPath);
const attribute = named('a name a prop can have', isAttribute);
/** Other files import by it, so words of the language (`default`) are allowed. */
const exportedName = named('a name other files can import', (v) => t.isValidIdentifier(v, false));

/** The names a view has as plain text. They are written into code as they are, so each has to be a name of its kind. */
function checkNames(view: FormNode): void {
  const check = (is: (name: string) => boolean, ...names: string[]): void => {
    for (const n of names) if (!is(n)) throw new Error(`${JSON.stringify(n.slice(0, 60))} is not a name that can stand there`);
  };
  walkNode(view, {
    node(n) {
      if (n.kind === 'element') check(isTagName, n.tag);
      if (n.kind === 'component') {
        check(isPath, n.name);
        check(isAttribute, ...n.props.map((p) => p.name), ...n.slots.map((s) => s.name));
        check((v) => t.isValidIdentifier(v), ...n.slots.flatMap((s) => s.args));
      }
      if (n.kind === 'element' || n.kind === 'presence') check(isAttribute, ...n.attrs.map((a) => a.name));
      if (n.kind === 'element' || n.kind === 'component') check(isAttribute, ...n.events.map((e) => e.name), ...(n.motion?.props ?? []).map((p) => p.name));
      if (n.kind === 'slot') check(isAttribute, n.name);
      if (n.kind === 'each' && n.index) check((v) => t.isValidIdentifier(v), n.index);
    },
  });
}

/**
 * The form of one file as JSON. The fields have the names they have in form/types.ts; code is text in the form's own
 * vocabulary (form/text.ts), and every place is in `places` (form/places.ts), so moving a component down a line in its
 * source changes one line of a .morph file for each of its parts and no other.
 */
export function unitCodec(file: string): Codec<FormUnit> {
  const parser = new TextParser(file);

  const code = <N extends t.Node>(parse: (text: string) => t.Node, is: (n: t.Node) => n is N, what: string): Codec<N> =>
    text(writtenCode, (given) => {
      const node = parse(given);
      if (!is(node)) throw new Error(`this is not ${what}`);
      return node;
    });
  const anExpression = (n: t.Node): n is t.Expression => t.isExpression(n);
  const expression = code((s) => parser.expression(s), anExpression, 'an expression');
  const type = code((s) => parser.type(s), (n): n is t.TSType => t.isTSType(n), 'a type');
  const statement = code((s) => parser.statement(s), (n): n is t.Statement => t.isStatement(n), 'a statement');
  const block = code((s) => parser.block(s), (n): n is t.BlockStatement => t.isBlockStatement(n), 'a block of statements');
  const call = code((s) => parser.expression(s), (n): n is t.CallExpression => t.isCallExpression(n), 'a call');
  const object = code((s) => parser.expression(s), (n): n is t.ObjectExpression => t.isObjectExpression(n), 'an object');
  const fn = code((s) => parser.expression(s), (n): n is t.FunctionExpression | t.ArrowFunctionExpression => t.isFunctionExpression(n) || t.isArrowFunctionExpression(n), 'a function');
  const pattern = code((s) => parser.pattern(s), (n): n is t.LVal => t.isLVal(n), 'a name or pattern');
  const parameter = code((s) => parser.pattern(s), (n): n is t.Function['params'][number] => t.isLVal(n), 'a parameter');
  const typeParameters = code((s) => parser.typeParameters(s), (n): n is t.TSTypeParameterDeclaration => t.isTSTypeParameterDeclaration(n), 'a list of type parameters');
  const view: Codec<FormNode> = text(writtenView, (given) => {
    const read = parser.view(given);
    checkNames(read);
    return read;
  });

  /** Not a field of its own: `places` has it. */
  const at: Codec<At> = { write: () => undefined, read: () => parser.nowhere() };

  const only: Codec<true | undefined> = { write: (v) => v, read: (json, path) => flag.read(json, path) || undefined };

  /** What makes something run again: the words of `Extra`, or a list of values. */
  const deps = <W extends string>(...words: W[]): Codec<t.Expression[] | W> => ({
    write: (v) => (typeof v === 'string' ? v : list(expression).write(v)),
    read: (json, path) => (typeof json === 'string' ? oneOf(...words).read(json, path) : list(expression).read(json, path)),
  });
  const memo = optional(deps('mount'));
  const given = optional(expression);

  const steps: { [K in FormStep['kind']]: Codec<Omit<Extract<FormStep, { kind: K }>, 'kind'>> } = {
    cell: record({ name: variable, type: maybe(type), init: maybe(expression), lazy: flag, wraps: only, at }),
    reducer: record({ name: variable, dispatch: variable, reduce: expression, init: expression, at }),
    derived: record({ name: variable, type: maybe(type), value: expression, memo: flag, deps: memo, given, at }),
    taken: record({ pattern, names: list(variable), value: expression, given, at }),
    element: record({ name: variable, type: maybe(type), at }),
    box: record({ name: variable, type: maybe(type), init: maybe(expression), at }),
    function: record({ name: variable, node: fn, deps: memo, at }),
    effect: record({ when: oneOf('before-paint', 'after-paint', 'render', 'before-update'), deps: deps('mount', 'every', 'tracked'), body: block, given, at }),
    id: record({ name: variable, at }),
    context: record({ name: variable, context: path, at }),
    provide: record({ context: path, value: expression, given, at }),
    hook: record({ names: list(variable), pattern: maybe(pattern), call, at }),
    expose: record({ members: object, deps: memo, at }),
    run: record({ statements: list(statement), at }),
  };
  const kinds = oneOf(...(Object.keys(steps) as FormStep['kind'][]));
  const step: Codec<FormStep> = {
    write: (s) => ({ kind: s.kind, ...((steps[s.kind] as Codec<FormStep>).write(s) as JsonObject) }),
    read(json, path) {
      const { kind: said, ...rest } = asObject(json, path);
      const kind = kinds.read(said, `${path}.kind`);
      return { kind, ...(steps[kind] as Codec<object>).read(rest, path) } as FormStep;
    },
  };

  const names: Codec<Map<string, NameKind>> = dictionary(oneOf('prop', 'rest', 'cell', 'derived', 'element', 'box', 'function', 'id', 'context', 'hook'), variable);

  const component: Codec<FormComponent> = placed(
    record<FormComponent>({
      name: variable,
      exported: flag,
      isDefault: flag,
      defaultOnly: only,
      exportedAs: optional(exportedName),
      typeParams: maybe(typeParameters),
      propsType: optional(type),
      props: some(record<FormProp>({ name: attribute, type: maybe(type), optional: flag, fallback: maybe(expression), markup: flag, args: optional(list(variable)), listener: only, asked: only, at })),
      rest: maybe(variable),
      attributesOf: maybe(named('a tag', isTagName)),
      fallthrough: only,
      forwards: maybe(variable),
      refType: optional(type),
      names,
      steps: some(step),
      view,
      at,
    }),
    file,
  );

  const hook: Codec<FormHook> = placed(
    record<FormHook>({ name: variable, exported: flag, exportedAs: optional(exportedName), typeParams: optional(typeParameters), params: some(parameter), returnType: optional(type), names, steps: some(step), returns: maybe(expression), at }),
    file,
  );

  const note = record<Unread>({ code: word, message: word, at });

  return placed(
    record<FormUnit>({
      file: { write: () => undefined, read: () => file },
      source: oneOf('react', 'react-native', 'vue', 'svelte', 'angular'),
      reads: oneOf('snapshot', 'live'),
      imports: some(text(importText, (s) => importFrom(parser.statement(s)))),
      types: some(statement),
      module: some(statement),
      contexts: some(record<FormContext>({ name: variable, exported: flag, type: maybe(type), fallback: maybe(expression), at })),
      styles: some(record({ css: lines, scoped: flag, at })),
      hooks: some(hook),
      components: some(component),
      trusted: optional(list(note)),
      // a form that was not read whole is never saved
      unread: { write: () => undefined, read: () => [] },
    }),
    file,
  );
}

/** Adds the places of a part to it, after everything else. */
function placed<P extends FormUnit | FormComponent | FormHook>(of: Codec<P>, file: string): Codec<P> {
  return {
    write(v) {
      const places = placesOf(v, file);
      return { ...(of.write(v) as JsonObject), ...(places ? { places } : {}) };
    },
    read(json, path) {
      const { places, ...rest } = asObject(json, path);
      const part = of.read(rest, path);
      const problem = putPlaces(part, places === undefined ? '' : word.read(places, `${path}.places`), file);
      if (problem) throw damaged(`${path}.places: ${problem}.`);
      return part;
    },
  };
}

const asObject = (json: Json | undefined, path: string): JsonObject => objectAt(json, path, json !== null && typeof json === 'object' ? Object.keys(json) : []);

/** One name of an import, as an import of its own. */
function importText(i: FormImport): string {
  const from = JSON.stringify(i.from);
  if (i.imported === '') return `import ${i.typeOnly ? 'type {} from ' : ''}${from};`;
  const imported = t.isValidIdentifier(i.imported, false) ? i.imported : JSON.stringify(i.imported);
  const name = i.imported === 'default' ? i.local : i.imported === '*' ? `* as ${i.local}` : `{ ${i.imported === i.local ? i.local : `${imported} as ${i.local}`} }`;
  return `import ${i.typeOnly ? 'type ' : ''}${name} from ${from};`;
}

function importFrom(s: t.Statement): FormImport {
  if (!t.isImportDeclaration(s) || s.specifiers.length > 1) throw new Error('this is not the import of one name');
  const [one] = s.specifiers;
  const from = s.source.value;
  if (!one) return { from, imported: '', local: '', typeOnly: s.importKind === 'type' };
  const imported = t.isImportDefaultSpecifier(one) ? 'default' : t.isImportNamespaceSpecifier(one) ? '*' : t.isIdentifier(one.imported) ? one.imported.name : one.imported.value;
  return { from, imported, local: one.local.name, typeOnly: s.importKind === 'type' };
}

