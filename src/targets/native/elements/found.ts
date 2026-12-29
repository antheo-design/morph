import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeConversion } from '../plan.js';
import { isAlwaysTag } from './dynamic.js';
import { attributeName, viewOf, type FileView, type SourceElement } from './file.js';
import { memberName } from './nodes.js';
import { isAsking, textsOf } from './selectors.js';

/** A question about the page, `strip.current.querySelectorAll('.time')`, with where its names are known. */
export interface Asked {
  call: t.CallExpression | t.OptionalCallExpression;
  scope: Scope;
}

/**
 * The elements of a file that a question can find, when its text settles that: one class or one `data-` attribute, which no
 * other file and nothing but the elements themselves speak of. Null when anything else could be found as well.
 */
export const foundBy = (view: FileView, asked: Asked): readonly SourceElement[] | null => found(view, asked, true);

/** The same among the elements of every file, where a tag is enough: `table.rows` asks for every `tr`. */
export const foundIn = (view: FileView, asked: Asked): readonly SourceElement[] | null => found(view, asked, false);

function found(view: FileView, { call, scope }: Asked, isHere: boolean): readonly SourceElement[] | null {
  if (!/^(?:closest|querySelector|querySelectorAll)$/.test(memberName(call.callee) ?? '')) return null;
  const selectors = textsOf(view, call.arguments[0], { scope } as NodePath);
  if (!selectors?.length) return null;
  const all = new Set<SourceElement>();
  for (const selector of selectors.flatMap(alternatives)) {
    const [, name] = /^\s*\.([\w-]+)\s*$/.exec(selector) ?? [];
    const [, data] = /^\s*\[\s*(data-[\w-]+)\s*\]\s*$/.exec(selector) ?? [];
    const [, tag] = isHere ? [] : (/^\s*([a-z][a-z\d]*)\s*$/.exec(selector) ?? []);
    const elements = name ? wearing(view, name, isHere) : data ? withAttribute(view, data, isHere) : tag ? withTag(view, tag) : null;
    if (!elements) return null;
    for (const element of elements) all.add(element);
  }
  return [...all];
}

/**
 * What each selector of a list says of the element itself. What it stands in (`[data-id="7"] .face`) and a value of its
 * attribute only leave some of those out, and which they are is found out when the app runs.
 */
function alternatives(text: string): string[] {
  // a hole and what stands in quotes hold no selector
  const plain = text.replace(/\[\s*([\w-]+)\s*[~|^$*]?=\s*(?:"[^"]*"|'[^']*'|[^\]]*)\]/g, '[$1]');
  return plain.split(',').map((selector) => {
    const own = selector.trim().split(/\s*[>+~]\s*|\s+/).at(-1) ?? '';
    // `.row[data-on]`: the class says enough
    return /^(\.[\w-]+)(?:\[[\w-]+\])+$/.exec(own)?.[1] ?? own;
  });
}

/** The words in the texts of a conversion and the attributes of its elements, each with where they stand. */
interface Said {
  words: Map<string, { view: FileView; path: NodePath }[]>;
  attributes: Map<string, { view: FileView; path: NodePath<t.JSXAttribute> }[]>;
}

const said = new WeakMap<NativeConversion, Said>();

/** The source has changed: what is said in it is read again when somebody asks. */
export const forgetSaid = (conversion: NativeConversion): void => void said.delete(conversion);

function saidIn(conversion: NativeConversion): Said {
  const known = said.get(conversion);
  if (known) return known;
  const all: Said = { words: new Map(), attributes: new Map() };
  const put = <One>(into: Map<string, One[]>, name: string, one: One): void => {
    const list = into.get(name);
    if (list) list.push(one);
    else into.set(name, [one]);
  };
  for (const file of conversion.files.values()) {
    const view = viewOf(file);
    view.program.traverse({
      'StringLiteral|TemplateElement': (path: NodePath): void => {
        const { node } = path;
        const text = t.isStringLiteral(node) ? node.value : t.isTemplateElement(node) ? (node.value.cooked ?? '') : '';
        for (const word of new Set(text.split(/\s+/))) if (word) put(all.words, word, { view, path });
      },
      JSXAttribute: (path) => put(all.attributes, attributeName(path.node), { view, path }),
    });
  }
  said.set(conversion, all);
  return all;
}

function wearing(view: FileView, name: string, isHere: boolean): SourceElement[] | null {
  const found: SourceElement[] = [];
  for (const { view: here, path } of saidIn(view.ctx.conversion).words.get(name) ?? []) {
    const at = path.findParent((p) => p.isJSXAttribute());
    // a test id or a label of the same word gives nothing a class
    if (at?.isJSXAttribute() && /^(?:(?:data|aria)-.+|id|key|name|role|type|title|alt|placeholder)$/.test(attributeName(at.node) ?? '')) continue;
    const element = at?.isJSXAttribute() && attributeName(at.node) === 'className' ? here.element(at.parentPath.parent) : null;
    if ((isHere && here !== view) || !element || element.tag === null) return null;
    found.push(element);
  }
  return found.length ? found : null;
}

/** Null where a component may be any tag. */
function withTag(view: FileView, tag: string): SourceElement[] | null {
  const all = [...view.ctx.conversion.files.values()].flatMap((file) => viewOf(file).elements.map((element) => ({ element, view: viewOf(file) })));
  if (all.some((one) => one.element.tag === null && isAlwaysTag(one.view, one.element))) return null;
  const found = all.flatMap(({ element }) => (element.tag === tag ? [element] : []));
  return found.length ? found : null;
}

function withAttribute(view: FileView, name: string, isHere: boolean): SourceElement[] | null {
  const { words, attributes } = saidIn(view.ctx.conversion);
  // `{...{ 'data-row': '' }}`, or a name handed on: it can reach any element
  const isHanded = (words.get(name) ?? []).some(({ path: { node, parentPath: call } }) => {
    if (!t.isStringLiteral(node, { value: name })) return false;
    const asked = call?.isCallExpression() ? memberName(call.node.callee) : null;
    return !(asked !== null && (isAsking(asked) || asked.endsWith('Attribute')));
  });
  if (isHanded) return null;
  const found: SourceElement[] = [];
  for (const { view: here, path } of attributes.get(name) ?? []) {
    const element = here.element(path.parentPath.parent);
    if ((isHere && here !== view) || !element || element.tag === null) return null;
    found.push(element);
  }
  return found.length ? found : null;
}
