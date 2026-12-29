import { parse, parseExpression, type ParserOptions } from '@babel/parser';
import * as t from '@babel/types';
import { MorphError } from '../utils/errors.js';
import { markupValue } from './names.js';
import { childrenOf } from './scope.js';
import { isTag } from './text.js';
import type { At, FormAttr, FormEvent, FormMotion, FormNode } from './types.js';
import { walkCode } from './walk.js';

/**
 * Reads the text of a form (text.ts) back: code to the nodes it was printed from, a view to its nodes. Nothing is run, and
 * what the text has no place for is an error: it was not printed by us, or it is damaged.
 */
export class TextParser {
  private readonly options: ParserOptions;

  /** `file` is the file the form is of. TypeScript without JSX can hold `<T>x`, which JSX cannot. */
  constructor(private readonly file: string) {
    this.options = { sourceType: 'module', sourceFilename: file, plugins: /\.(?:ts|mts|js|mjs)$/.test(file) ? ['typescript'] : ['typescript', 'jsx'] };
  }

  /** A place that nothing is known of. */
  nowhere(): At {
    return { file: this.file, line: 1, column: 0, endLine: 1, endColumn: 0 };
  }

  expression(text: string): t.Expression {
    return this.neutral(read(text, () => parseExpression(text, this.options)));
  }

  statement(text: string): t.Statement {
    const { body, directives } = read(text, () => parse(text, { ...this.options, allowUndeclaredExports: true })).program;
    if (body.length !== 1 || directives.length) throw wrong(text, 'is not one statement');
    return this.neutral(body[0]!);
  }

  type(text: string): t.TSType {
    const s = this.around('type T = ', text, ';');
    if (!t.isTSTypeAliasDeclaration(s)) throw wrong(text, 'is not a type');
    return s.typeAnnotation;
  }

  typeParameters(text: string): t.TSTypeParameterDeclaration {
    const s = this.around('function f', text, '() {}');
    if (!t.isFunctionDeclaration(s) || !t.isTSTypeParameterDeclaration(s.typeParameters)) throw wrong(text, 'is not a list of type parameters');
    return s.typeParameters;
  }

  /** A parameter, or the left side of a declaration. */
  pattern(text: string): t.Function['params'][number] {
    const fn = this.around('(', text, ') => 0');
    const params = t.isExpressionStatement(fn) && t.isArrowFunctionExpression(fn.expression) ? fn.expression.params : [];
    if (params.length !== 1) throw wrong(text, 'is not one parameter');
    return this.neutral(params[0]!);
  }

  block(text: string): t.BlockStatement {
    const s = this.around('async () => ', text, '');
    if (!t.isExpressionStatement(s) || !t.isArrowFunctionExpression(s.expression) || !t.isBlockStatement(s.expression.body)) throw wrong(text, 'is not a block of statements');
    return this.neutral(s.expression.body);
  }

  view(text: string): FormNode {
    const s = this.around('<>', text, '</>');
    const nodes = t.isExpressionStatement(s) && t.isJSXFragment(s.expression) ? this.nodes(s.expression.children) : [];
    if (nodes.length !== 1) throw wrong(text, 'is not one node of a view');
    return nodes[0]!;
  }

  /** The one statement that a piece makes with something around it, which must not become a part of the piece. */
  private around(before: string, text: string, after: string): t.Statement {
    const { body, directives } = read(text, () => parse(`${before}${text}${after}`, this.options)).program;
    if (body.length !== 1 || directives.length) throw wrong(text, 'is more than one piece of code');
    return body[0]!;
  }

  /** `$markup(<b/>)` becomes the call that carries its nodes. */
  private neutral<N extends t.Node>(code: N): N {
    return walkCode(code, {
      enter: (n, place) => {
        if (t.isCallExpression(n) && t.isIdentifier(n.callee, { name: '$markup' })) {
          const [given] = n.arguments;
          if (n.arguments.length !== 1 || !(t.isJSXElement(given) || t.isJSXFragment(given))) throw new MorphError('form-text', '$markup takes one piece of markup.');
          place.replace(markupValue(t.isJSXFragment(given) ? this.nodes(given.children) : [this.node(given)]));
        } else if (t.isJSX(n)) throw new MorphError('form-text', 'Markup inside code stands in a $markup(…) call.');
      },
    });
  }

  private nodes(children: readonly t.JSXElement['children'][number][]): FormNode[] {
    return children.flatMap((c): FormNode[] => {
      if (t.isJSXText(c)) {
        if (c.value.trim()) throw new MorphError('form-text', `Text a page shows stands in quotes: ${JSON.stringify(c.value.trim().slice(0, 60))}.`);
        return [];
      }
      if (t.isJSXElement(c)) return [this.node(c)];
      if (!t.isJSXExpressionContainer(c) || t.isJSXEmptyExpression(c.expression)) throw new MorphError('form-text', 'A view holds tags and values, and nothing else.');
      const e = c.expression;
      if (t.isStringLiteral(e)) return [{ kind: 'text', value: e.value, at: this.nowhere() }];
      const [value] = callOf(e, '$value') ?? [];
      return [{ kind: 'value', expr: value ? expressionOf(value) : this.neutral(e), at: this.nowhere() }];
    });
  }

  private node(e: t.JSXElement): FormNode {
    const name = nameOf(e.openingElement.name);
    const attributes = e.openingElement.attributes;
    const at = this.nowhere();
    const children = (): FormNode[] => this.nodes(e.children);
    if (!name.startsWith('$')) {
      return isTag(name) ? { kind: 'element', tag: name, ...this.given(attributes), children: children(), at } : { kind: 'component', name, picks: null, ...this.propsOf(attributes), slots: this.slots(e), at };
    }
    if (name === '$presence') {
      const { attrs, events, motion, ref } = this.given(attributes);
      if (events.length || motion || ref) throw new MorphError('form-text', 'A $presence has no events, ref or animation props.');
      return { kind: 'presence', attrs, children: children(), at };
    }
    const words = Object.hasOwn(WORDS, name) ? WORDS[name] : undefined;
    if (!words) throw new MorphError('form-text', `The form has no <${name}> here.`);
    // what tells an element or component apart comes first, and what it is given after that
    const lead = name === '$element' || name === '$component' ? 1 : name === '$pick' ? 2 : 0;
    const own = new Own(lead ? attributes.slice(0, lead) : attributes, name, words);
    switch (name) {
      case '$element':
        return { kind: 'element', tag: own.text('tag'), ...this.given(attributes.slice(lead)), children: children(), at };
      case '$component':
        return { kind: 'component', name: own.text('name'), picks: null, ...this.propsOf(attributes.slice(lead)), slots: this.slots(e), at };
      case '$pick':
        return { kind: 'component', name: own.text('name'), picks: this.neutral(own.code('is')), ...this.propsOf(attributes.slice(lead)), slots: this.slots(e), at };
      case '$when':
        return { kind: 'when', branches: tagsIn(e).map((b) => this.branch(b)), at };
      case '$each': {
        const { item, index, locals } = this.row(own.code('item'));
        const key = own.maybe('key');
        return { kind: 'each', list: this.neutral(own.code('list')), item, index, key: key && this.neutral(key), locals, children: children(), at };
      }
      case '$slot': {
        const args = own.maybe('args');
        if (args && !t.isArrayExpression(args)) throw new MorphError('form-text', 'The args of a $slot are a list.');
        return { kind: 'slot', name: own.text('name'), args: (args?.elements ?? []).map((a) => this.neutral(expressionOf(a))), ...(own.flag('called') ? { called: true as const } : {}), fallback: children(), at };
      }
      case '$group': {
        const locals = own.maybe('locals');
        return { kind: 'group', ...(locals ? { locals: this.localsOf(locals) } : {}), children: children(), at };
      }
      case '$keyed':
        return { kind: 'keyed', key: this.neutral(own.code('key')), children: children(), at };
      case '$portal': {
        const to = own.maybe('to');
        return { kind: 'portal', to: to && this.neutral(to), children: children(), at };
      }
      case '$html':
        if (this.nodes(e.children).length) throw new MorphError('form-text', 'An $html has its value and nothing in it.');
        return { kind: 'html', value: this.neutral(own.code('value')), at };
      default:
        throw new MorphError('form-text', `The form has no <${name}>.`);
    }
  }

  private branch(e: t.JSXElement): { test: t.Expression | null; children: FormNode[] } {
    const name = nameOf(e.openingElement.name);
    if (name !== '$case' && name !== '$else') throw new MorphError('form-text', `A $when holds $case and $else, not <${name}>.`);
    const own = new Own(e.openingElement.attributes, name, name === '$case' ? ['test'] : []);
    return { test: name === '$case' ? this.neutral(own.code('test')) : null, children: this.nodes(e.children) };
  }

  /** `(item, index) => { const local = …; }`; `$none` for rows that do not use the item. */
  private row(e: t.Expression): { item: t.LVal | null; index: string | null; locals: t.VariableDeclaration[] } {
    if (!t.isArrowFunctionExpression(e) || e.params.length > 2) throw new MorphError('form-text', 'The item of an $each is written (item, index) => {}.');
    const [item, index] = e.params;
    if (index && !t.isIdentifier(index)) throw new MorphError('form-text', 'The index of an $each is a name.');
    const none = !item || t.isIdentifier(item, { name: '$none' });
    return { item: none ? null : (this.neutral(item) as t.LVal), index: index?.name ?? null, locals: this.localsOf(e) };
  }

  private localsOf(e: t.Expression): t.VariableDeclaration[] {
    const body = t.isArrowFunctionExpression(e) && t.isBlockStatement(e.body) ? e.body.body : null;
    return (body ?? [null]).map((s) => {
      if (!t.isVariableDeclaration(s)) throw new MorphError('form-text', 'Constants of a view are declarations in a block.');
      return this.neutral(s);
    });
  }

  /** What stands between the tags is the slot `children`; every other one is a `<$give>`. */
  private slots(e: t.JSXElement): Extract<FormNode, { kind: 'component' }>['slots'] {
    type Slot = Extract<FormNode, { kind: 'component' }>['slots'][number];
    const slots: Slot[] = [];
    let content: Slot | null = null;
    for (const c of e.children) {
      if (t.isJSXElement(c) && nameOf(c.openingElement.name) === '$give') {
        const own = new Own(c.openingElement.attributes, '$give', ['name', 'args', 'called', 'after']);
        const args = own.maybe('args');
        const after = own.maybe('after');
        if (args && !(t.isArrayExpression(args) && args.elements.every((a) => t.isStringLiteral(a)))) throw new MorphError('form-text', 'The args of a $give are names in quotes.');
        if (after && !(t.isNumericLiteral(after) && Number.isInteger(after.value))) throw new MorphError('form-text', 'The after of a $give is a whole number.');
        slots.push({
          name: own.text('name'),
          args: t.isArrayExpression(args) ? args.elements.map((a) => (a as t.StringLiteral).value) : [],
          ...(own.flag('called') ? { called: true as const } : {}),
          ...(t.isNumericLiteral(after) ? { after: after.value } : {}),
          children: this.nodes(c.children),
        });
        continue;
      }
      const nodes = this.nodes([c]);
      if (!nodes.length) continue;
      if (!content) slots.push((content = { name: 'children', args: [], children: [] }));
      content.children.push(...nodes);
    }
    return slots;
  }

  private propsOf(attributes: readonly Attribute[]): { props: FormAttr[]; events: FormEvent[]; ref: t.Expression | null; motion?: FormMotion } {
    const { attrs, events, motion, ref } = this.given(attributes);
    return { props: attrs, events, ref, ...(motion ? { motion } : {}) };
  }

  /** Attributes, events and animation props in their own lists. Beside a spread each knows how many attributes are before it. */
  private given(attributes: readonly Attribute[]): { attrs: FormAttr[]; events: FormEvent[]; motion: FormMotion | null; ref: t.Expression | null } {
    const attrs: FormAttr[] = [];
    const events: FormEvent[] = [];
    let motion: FormMotion | null = null;
    let ref: t.Expression | null = null;
    const spread = attributes.some((a) => t.isJSXSpreadAttribute(a) && !WRITTEN_OUT.some((word) => callOf(a.argument, word)));
    const after = (): { after?: number } => (spread ? { after: attrs.length } : {});
    const event = (name: string, given: readonly (t.Node | null)[]): void => {
      const [handler, options] = given;
      events.push({ name, handler: this.neutral(expressionOf(handler)), ...eventOptions(options), ...after(), at: this.nowhere() });
    };
    const move = (name: string, value: t.Expression): void => void (motion ??= { props: [] }).props.push({ name, value: this.neutral(value), ...after(), at: this.nowhere() });
    for (const a of attributes) {
      if (t.isJSXSpreadAttribute(a)) {
        const word = WRITTEN_OUT.find((w) => callOf(a.argument, w));
        if (!word) {
          attrs.push({ name: '...', value: this.neutral(a.argument), at: this.nowhere() });
          continue;
        }
        const [name, ...given] = callOf(a.argument, word)!;
        if (!t.isStringLiteral(name)) throw new MorphError('form-text', `${word} takes a name in quotes first.`);
        if (word === '$on') event(name.value, given);
        else if (word === '$motion') move(name.value, expressionOf(given[0]));
        else attrs.push({ name: name.value, value: given.length ? this.neutral(expressionOf(given[0])) : true, at: this.nowhere() });
        continue;
      }
      const name = nameOf(a.name);
      const value = valueOf(a);
      if (name === 'ref' && value !== true) ref = this.neutral(value);
      else if (name === 'motion' && value === true) motion = { props: [] };
      else if (name.startsWith('on:') && value !== true) event(name.slice(3), callOf(value, '$event') ?? [value]);
      else if (name.startsWith('motion:') && value !== true) move(name.slice(7), value);
      else attrs.push({ name, value: value === true ? true : this.neutral(value), at: this.nowhere() });
    }
    return { attrs, events, motion, ref };
  }
}

type Attribute = t.JSXOpeningElement['attributes'][number];

/** `{...$attr("a.b", x)}` and the others that stand for one thing with a name JSX cannot write. */
const WRITTEN_OUT = ['$attr', '$on', '$motion'] as const;

/** What is written on the form's own tags. A `$presence` is not here: it is given attributes as an element is. */
const WORDS: Record<string, readonly string[]> = {
  $element: ['tag'],
  $component: ['name'],
  $pick: ['name', 'is'],
  $when: [],
  $each: ['list', 'item', 'key'],
  $slot: ['name', 'args', 'called'],
  $group: ['locals'],
  $keyed: ['key'],
  $portal: ['to'],
  $html: ['value'],
};

/** The attributes of one of the form's own tags, by name. */
class Own {
  constructor(
    private readonly attributes: readonly Attribute[],
    private readonly tag: string,
    words: readonly string[],
  ) {
    const seen = new Set<string>();
    for (const a of attributes) {
      const name = t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) ? a.name.name : null;
      if (name === null || !words.includes(name) || seen.has(name)) throw new MorphError('form-text', `A <${tag}> has ${words.length ? `${words.join(', ')}, each once at most` : 'nothing written on it'}.`);
      seen.add(name);
    }
  }

  private find(name: string): t.Expression | true | null {
    const a = this.attributes.find((x): x is t.JSXAttribute => t.isJSXAttribute(x) && t.isJSXIdentifier(x.name, { name }));
    return a ? valueOf(a) : null;
  }

  maybe(name: string): t.Expression | null {
    const value = this.find(name);
    return value === true ? null : value;
  }

  code(name: string): t.Expression {
    const value = this.maybe(name);
    if (!value) throw new MorphError('form-text', `A <${this.tag}> needs ${name}.`);
    return value;
  }

  text(name: string): string {
    const value = this.code(name);
    if (!t.isStringLiteral(value)) throw new MorphError('form-text', `The ${name} of a <${this.tag}> is a name in quotes.`);
    return value.value;
  }

  flag(name: string): boolean {
    return this.find(name) === true;
  }
}

function eventOptions(options: t.Node | null | undefined): Pick<FormEvent, 'capture' | 'passive' | 'first'> {
  const out: Pick<FormEvent, 'capture' | 'passive' | 'first'> = { capture: false, passive: false, first: [] };
  if (!options) return out;
  for (const p of t.isObjectExpression(options) ? options.properties : [null]) {
    if (!t.isObjectProperty(p) || !t.isIdentifier(p.key)) throw new MorphError('form-text', 'The options of an event are { capture, passive, first }.');
    if ((p.key.name === 'capture' || p.key.name === 'passive') && t.isBooleanLiteral(p.value)) out[p.key.name] = p.value.value;
    else if (p.key.name === 'first' && t.isArrayExpression(p.value)) out.first = p.value.elements.map(modifier);
    else throw new MorphError('form-text', 'The options of an event are { capture, passive, first }.');
  }
  return out;
}

const MODIFIERS = ['stop', 'prevent', 'self', 'once'] as const;

function modifier(node: t.Node | null): FormEvent['first'][number] {
  const found = MODIFIERS.find((m) => t.isStringLiteral(node, { value: m }));
  if (!found) throw new MorphError('form-text', `What an event does first is one of ${MODIFIERS.join(', ')}.`);
  return found;
}

/** The arguments of a call of one of the form's own words. */
function callOf(node: t.Node, word: string): t.CallExpression['arguments'] | null {
  return t.isCallExpression(node) && t.isIdentifier(node.callee, { name: word }) ? node.arguments : null;
}

function expressionOf(node: t.Node | null | undefined): t.Expression {
  if (!t.isExpression(node)) throw new MorphError('form-text', 'A value is missing where the form needs one.');
  return node;
}

function valueOf(a: t.JSXAttribute): t.Expression | true {
  if (!a.value) return true;
  if (t.isJSXExpressionContainer(a.value)) return expressionOf(a.value.expression);
  if (t.isStringLiteral(a.value)) return t.stringLiteral(a.value.value);
  throw new MorphError('form-text', 'Markup inside code stands in a $markup(…) call.');
}

function tagsIn(e: t.JSXElement): t.JSXElement[] {
  return e.children.flatMap((c) => {
    if (t.isJSXText(c) && !c.value.trim()) return [];
    if (!t.isJSXElement(c)) throw new MorphError('form-text', `A <${nameOf(e.openingElement.name)}> holds only tags.`);
    return [c];
  });
}

function nameOf(name: t.JSXOpeningElement['name'] | t.JSXAttribute['name']): string {
  if (t.isJSXIdentifier(name)) return name.name;
  if (t.isJSXNamespacedName(name)) return `${name.namespace.name}:${name.name.name}`;
  return `${nameOf(name.object)}.${name.property.name}`;
}

/** Deeper than any code a person writes, and well within what the functions that walk a form can take. */
const MAX_DEPTH = 400;

/** Parses, with an error a person can read, and refuses code nested so deeply that walking it would end the process. */
function read<N extends t.Node>(text: string, parsed: () => N): N {
  let node: N;
  try {
    node = parsed();
  } catch (error) {
    if (error instanceof RangeError) throw wrong(text, `is nested more than ${MAX_DEPTH} levels deep`);
    throw wrong(text, `does not parse (${error instanceof Error ? error.message : String(error)})`);
  }
  let level: t.Node[] = [node];
  for (let depth = 0; level.length; depth++) {
    if (depth > MAX_DEPTH) throw wrong(text, `is nested more than ${MAX_DEPTH} levels deep`);
    level = level.flatMap(childrenOf);
  }
  return node;
}

function wrong(text: string, what: string): MorphError {
  const start = text.trimStart().split('\n')[0] ?? '';
  return new MorphError('form-text', `The code ${JSON.stringify(start.length > 60 ? `${start.slice(0, 60)}…` : start)} ${what}.`);
}
