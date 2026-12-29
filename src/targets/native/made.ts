import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';
import { attributeName, bare } from './elements/file.js';
import { memberName, outOfTypes } from './elements/nodes.js';
import { markupAt } from './libraries/markup.js';
import type { NativeContext } from './plan.js';

/**
 * Elements that code makes for itself: a spark, a ripple, a ghost of what leaves. `document.createElement('span')`, a few
 * writes to it, `box.current.appendChild(el)`, `el.animate(…)`, `el.remove()`. A phone shows only what React renders, so
 * the markup it comes to is written in the box, where the styles around it count for it too, and is there for as long as
 * the code has it there (native-runtime/element-made.tsx). This is done in the source, before any pass reads it: to those
 * it is markup like any other. An element of which something else is asked is left as it is, and reported by the passes.
 *
 * A copy, `card.cloneNode(true)`, is made of what the element shows at that moment, and stands in a box that has the
 * classes and the styles the copy is given.
 */

const HTML = /^(?:div|span|i|b|em|strong|small|p)$/;
const SHAPE = /^(?:path|rect|circle|ellipse|line|polygon|polyline|g)$/;
/** What an element that holds others is; a list or a table is not given a stray child. */
const HOLDS = /^(?:div|span|section|article|main|header|footer|aside|nav|figure|button|a|label|p|form|body|h[1-6])$/;

/** What code says about an element it made, by the prop the markup has for it. */
interface Said {
  node: t.CallExpression | t.AssignmentExpression;
  /** what it is called among what the element holds, and how the markup says it */
  name: string;
  at: 'attribute' | 'style' | 'class' | 'words';
  value: t.Expression;
  statement: NodePath<t.ExpressionStatement>;
}

interface Made {
  name: string;
  binding: Binding;
  path: NodePath<t.VariableDeclarator>;
  tag: string;
  /** the element it is a copy of */
  of: t.Expression | null;
  said: Said[];
  /** where it is put into another: the statement, and what it is put into */
  puts: { statement: NodePath<t.ExpressionStatement>; into: t.Expression }[];
  /** where it is taken out by its parent */
  removals: NodePath[];
  /** what it is told of */
  hears: Set<string>;
  /** lists that it is only kept in to be taken out later */
  lists: Binding[];
}

type Holder = { kind: 'element'; path: NodePath<t.JSXElement> } | { kind: 'page'; path: NodePath<t.JSXElement | t.JSXFragment> } | { kind: 'made'; made: Made };

const isCall = (node: t.Node | null | undefined): node is t.CallExpression | t.OptionalCallExpression => t.isCallExpression(node) || t.isOptionalCallExpression(node);
const isMember = (node: t.Node | null | undefined): node is t.MemberExpression | t.OptionalMemberExpression => t.isMemberExpression(node) || t.isOptionalMemberExpression(node);
const isGlobal = (node: t.Node | null | undefined, name: string, scope: Scope): boolean => t.isIdentifier(node, { name }) && !scope.hasBinding(name, true);
const textOf = (node: t.Node | null | undefined): string | null => (t.isStringLiteral(node) ? node.value : t.isTemplateLiteral(node) && !node.expressions.length ? (node.quasis[0]?.value.cooked ?? '') : null);
const camel = (name: string): string => (name.startsWith('--') ? name : name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()));

export function placeMade(ctx: NativeContext): void {
  if (!/\bdocument\.createElement(?:NS)?\(|\.cloneNode\(true\)/.test(ctx.code) || !/\b(?:appendChild|append)\(/.test(ctx.code)) return;
  const found = new Map<Binding, Made>();
  let program: NodePath<t.Program> | null = null;
  traverse(ctx.ast, {
    Program: (path) => void (program = path),
    VariableDeclarator(path) {
      const made = madeBy(path);
      if (made) found.set(made.binding, made);
    },
  });
  // one that is put into another can only be done together with that
  const holders = new Map<Made, Holder>();
  const holderOf = (made: Made, asked: ReadonlySet<Made>): Holder | null => {
    const known = holders.get(made);
    if (known) return known;
    if (asked.has(made)) return null;
    const all = made.puts.map(({ statement, into }) => holderIn(statement, into, found));
    const [first] = all;
    if (!first || !all.every((one) => one && one.kind === first.kind && (one.kind === 'made' ? one.made === (first as { made: Made }).made : one.path === (first as { path: NodePath }).path))) return null;
    if (first.kind === 'made' ? !holderOf(first.made, new Set([...asked, made])) || SHAPE.test(first.made.tag) !== SHAPE.test(made.tag) : !fits(first, made)) return null;
    holders.set(made, first);
    return first;
  };
  for (const made of found.values()) holderOf(made, new Set());
  if (!holders.size) return;
  const count = { made: 0 };
  // what holds others is written first, so that those have a place in it
  const written = new Map<Made, t.JSXElement>();
  const write = (made: Made): void => {
    const holder = holders.get(made);
    if (written.has(made) || !holder) return;
    if (holder.kind === 'made') write(holder.made);
    written.set(made, placeOne(ctx, made, holder, holder.kind === 'made' ? written.get(holder.made) : undefined, count));
  };
  for (const made of holders.keys()) write(made);
  (program as NodePath<t.Program> | null)?.scope.crawl();
}

/** An element that code makes, when everything done with it is something its markup can do. */
function madeBy(path: NodePath<t.VariableDeclarator>): Made | null {
  const { id, init } = path.node;
  const call = init ? bare(init) : null;
  if (!t.isIdentifier(id) || !t.isCallExpression(call) || !t.isMemberExpression(call.callee)) return null;
  const isDrawn = memberName(call.callee) === 'createElementNS';
  const of = memberName(call.callee) === 'cloneNode' && t.isBooleanLiteral(call.arguments[0], { value: true }) ? (call.callee.object as t.Expression) : null;
  if (!of && (!isGlobal(call.callee.object, 'document', path.scope) || (!isDrawn && memberName(call.callee) !== 'createElement'))) return null;
  const tag = of ? 'div' : textOf(call.arguments[isDrawn ? 1 : 0]);
  if (!tag || !(isDrawn ? SHAPE : HTML).test(tag)) return null;
  const binding = path.scope.getBinding(id.name);
  if (!binding?.constant) return null;
  const made: Made = { name: id.name, binding, path, tag, of, said: [], puts: [], removals: [], hears: new Set(), lists: [] };
  if (!binding.referencePaths.every((use) => takeUse(made, use)) || !made.puts.length) return null;
  // a copy has classes and words already, and what holds others is markup of its own
  if (of && (made.said.some((one) => one.at === 'words' || (one.at === 'class' && one.node.type === 'AssignmentExpression') || (one.at === 'attribute' && !/^(?:aria|data)-/.test(one.name))) || binding.referencePaths.some((use) => use.parentPath?.isMemberExpression() && /^append/.test(memberName(use.parentPath.node) ?? '')))) return null;
  // a class that is another each time has no styles that could be read here
  const classes = made.said.filter((one) => one.at === 'class');
  if (classes.some((one) => textOf(one.value) === null || !isAlways(made, one))) return null;
  return made;
}

/** Whether a write is done to every such element, right where it is made. */
const isAlways = (made: Made, { statement }: Said): boolean => statement.parentPath === made.path.parentPath?.parentPath;

function takeUse(made: Made, use: NodePath): boolean {
  const { path: whole, parent } = outOfTypes(use);
  if (!parent) return false;
  if (isMember(parent.node) && whole.key === 'object') return takeMember(made, parent as NodePath<t.MemberExpression>);
  if (!isCall(parent.node) || whole.listKey !== 'arguments') return false;
  const { callee } = parent.node;
  const method = memberName(callee);
  const statement = parent.parentPath;
  if (!isMember(callee) || !t.isExpression(callee.object)) return false;
  if (method === 'removeChild') return made.removals.push(parent), true;
  if (method === 'push' && t.isIdentifier(callee.object)) return keepsInList(made, parent.scope.getBinding(callee.object.name));
  if (!/^append(?:Child)?$/.test(method ?? '') || !statement?.isExpressionStatement() || parent.node.arguments.length !== 1) return false;
  return made.puts.push({ statement, into: callee.object }), true;
}

/** `const ghosts = []`, of which code asks nothing but to take out all that are in it. */
function keepsInList(made: Made, list: Binding | undefined): boolean {
  const { path } = list ?? {};
  if (!list?.constant || !path?.isVariableDeclarator() || !t.isArrayExpression(path.node.init) || path.node.init.elements.length) return false;
  const isKept = list.referencePaths.every((use) => {
    const member = use.parentPath;
    const call = member?.parentPath;
    if (!member?.isMemberExpression() || use.key !== 'object') return use.key === 'right' && !!member?.isForOfStatement() && takesOut(member.node.left, member.node.body);
    if (memberName(member.node) === 'length') return true;
    if (!call?.isCallExpression() || member.key !== 'callee') return false;
    const [first] = call.node.arguments;
    if (memberName(member.node) === 'push') return t.isIdentifier(first) && call.scope.getBinding(first.name) === made.binding;
    return memberName(member.node) === 'forEach' && t.isArrowFunctionExpression(first) && takesOut(first.params[0], first.body);
  });
  if (isKept && !made.lists.includes(list)) made.lists.push(list);
  return isKept;
}

/** `(el) => el.remove()` */
function takesOut(element: t.Node | undefined, body: t.Node): boolean {
  const name = t.isVariableDeclaration(element) ? element.declarations[0]?.id : element;
  const only = t.isBlockStatement(body) ? (body.body.length === 1 ? body.body[0] : null) : body;
  const call = t.isExpressionStatement(only) ? only.expression : only;
  return t.isIdentifier(name) && isCall(call) && memberName(call.callee) === 'remove' && t.isIdentifier((call.callee as t.MemberExpression).object, { name: name.name });
}

/** `el.style.left = …`, `el.setAttribute(…)`, `el.animate(…)`: false for what no markup can do. */
function takeMember(made: Made, member: NodePath<t.MemberExpression>): boolean {
  const name = memberName(member.node);
  const { path: whole, parent } = outOfTypes(member);
  if (!parent || name === null) return false;
  const isCalled = parent.isCallExpression() && whole.key === 'callee';
  const [first, second] = isCalled ? parent.node.arguments : [];
  const statement = parent.parentPath?.isExpressionStatement() ? parent.parentPath : null;
  const say = (at: Said['at'], as: string, value: t.Node | null | undefined): boolean => {
    if (!statement || !t.isExpression(value) || (!parent.isCallExpression() && !parent.isAssignmentExpression({ operator: '=' }))) return false;
    made.said.push({ node: parent.node as Said['node'], name: as, at, value: bare(value), statement });
    return true;
  };
  const isSet = parent.isAssignmentExpression({ operator: '=' }) && whole.key === 'left';
  if (isCalled) {
    if (/^(?:animate|getAnimations|remove)$/.test(name)) return true;
    const word = textOf(first);
    if (name === 'setAttribute' && word) return word === 'class' ? say('class', 'className', second) : word !== 'style' && !/^on/.test(word) && say('attribute', /^(?:aria|data)-/.test(word) ? word : camel(word), second);
    if (name === 'addEventListener' && word && /^(?:animation|transition)(?:end|start|cancel)$/.test(word) && t.isFunction(second) && !second.params.length) return !!made.hears.add(word);
    // what is put into it: whether that can be done is up to the other
    return /^append(?:Child)?$/.test(name) && t.isIdentifier(first) && !!parent.parentPath?.isExpressionStatement();
  }
  if (isSet) {
    const { right } = parent.node as t.AssignmentExpression;
    if (name === 'className') return say('class', 'className', right);
    if (name === 'textContent' || name === 'innerText') return say('words', 'words', right);
    if (name === 'id' || name === 'title') return say('attribute', name, right);
    return false;
  }
  // `el.parentNode?.removeChild(el)`
  if (/^parent(?:Node|Element)$/.test(name)) return isMember(parent.node) && memberName(parent.node) === 'removeChild';
  if (!/^(?:style|classList|dataset)$/.test(name)) return false;
  if (name === 'style' && parent.isCallExpression() && whole.key === 0 && memberName(parent.node.callee) === 'assign' && parent.node.arguments.length === 2) {
    const [, styles] = parent.node.arguments;
    if (!t.isObjectExpression(styles)) return false;
    return styles.properties.every((p) => t.isObjectProperty(p) && !p.computed && say('style', t.isIdentifier(p.key) ? p.key.name : (textOf(p.key) ?? ''), p.value));
  }
  if (!isMember(parent.node) || whole.key !== 'object') return false;
  const inner = memberName(parent.node);
  const { path: deeper, parent: around } = outOfTypes(parent);
  const does = around?.parentPath?.isExpressionStatement() ? around.parentPath : null;
  if (!inner || !around || !does) return false;
  const tell = (at: Said['at'], as: string, value: t.Node | null | undefined): boolean => t.isExpression(value) && !!made.said.push({ node: around.node as Said['node'], name: as, at, value: bare(value), statement: does });
  if (around.isCallExpression() && deeper.key === 'callee') {
    const given = around.node.arguments;
    if (name === 'classList' && inner === 'add') return given.every((one) => tell('class', 'className', one));
    const property = textOf(given[0]);
    return name === 'style' && inner === 'setProperty' && !!property && tell('style', camel(property), given[1]);
  }
  if (!around.isAssignmentExpression({ operator: '=' }) || deeper.key !== 'left') return false;
  const { right } = around.node;
  if (name === 'dataset') return tell('attribute', `data-${inner.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, right);
  if (name !== 'style') return false;
  return inner === 'cssText' ? (declarationsIn(right) ?? [['', null] as const]).every(([property, value]) => tell('style', property, value)) : tell('style', inner, right);
}

/** `position:absolute;left:${x}px` as its declarations; null when a hole is more than a value or a part of one. */
function declarationsIn(value: t.Expression): [name: string, value: t.Expression][] | null {
  const text = bare(value);
  const [quasis, holes] = t.isTemplateLiteral(text) ? [text.quasis.map((q) => q.value.cooked ?? ''), text.expressions] : t.isStringLiteral(text) ? [[text.value], []] : [[], []];
  if (!quasis.length) return null;
  const found: [string, t.Expression][] = [];
  let at = 0;
  // a hole is a letter no style sheet has, and stands where it stood
  for (const one of quasis.join('\uE000').split(';')) {
    if (!one.trim()) continue;
    const [, name = '', said = ''] = /^\s*(--[\w-]+|-?[a-zA-Z][a-zA-Z-]*)\s*:\s*([^]*?)\s*$/.exec(one) ?? [];
    if (!name || name.includes('\uE000')) return null;
    const parts = said.replace(/\s*!important$/, '').split('\uE000');
    const own = parts.slice(1).map(() => holes[at++]);
    if (own.some((hole) => !t.isExpression(hole))) return null;
    found.push([camel(name), parts.length === 1 ? t.stringLiteral(parts[0] ?? '') : textAt(value, parts.map((raw, i) => t.templateElement({ raw, cooked: raw }, i === parts.length - 1)), own as t.Expression[])]);
  }
  return found;
}

/** A text put together here, with the type of the one it is from. */
const textAt = ({ loc }: t.Expression, quasis: t.TemplateElement[], holes: t.Expression[]): t.TemplateLiteral => ({ ...t.templateLiteral(quasis, holes), loc });

const COMPONENT = /^(?:forwardRef|memo|observer)$/;

/** Whether a function is a component or a hook, which can keep something of its own. */
function isComponent(fn: NodePath | null | undefined): fn is NodePath<t.Function> {
  if (!fn?.isFunction() || fn.node.async || fn.node.generator) return false;
  const { parentPath: parent } = fn;
  const name = fn.isFunctionDeclaration() || fn.isFunctionExpression() ? fn.node.id?.name : undefined;
  if (name) return /^(?:[A-Z]|use[A-Z])/.test(name);
  if (parent?.isVariableDeclarator()) return t.isIdentifier(parent.node.id) && /^(?:[A-Z]|use[A-Z])/.test(parent.node.id.name);
  if (parent?.isExportDefaultDeclaration()) return true;
  return !!parent?.isCallExpression() && fn.key === 0 && COMPONENT.test(t.isIdentifier(parent.node.callee) ? parent.node.callee.name : (memberName(parent.node.callee) ?? ''));
}

const isWithin = (path: NodePath, outer: NodePath): boolean => path.findParent((p) => p === outer) !== null;

/** What an element is put into, when that is one element of the same component, or the page. */
function holderIn(path: NodePath, into: t.Expression, found: ReadonlyMap<Binding, Made>, depth = 0): Holder | null {
  const node = bare(into);
  if (depth > 4) return null;
  if (t.isIdentifier(node)) {
    const binding = path.scope.getBinding(node.name);
    const made = binding ? found.get(binding) : undefined;
    if (made) return { kind: 'made', made };
    const held = binding?.constant && binding.path.isVariableDeclarator() && t.isIdentifier(binding.path.node.id) ? binding.path.node.init : null;
    return held && binding ? holderIn(binding.path, held, found, depth + 1) : null;
  }
  if (!isMember(node)) return null;
  const name = memberName(node);
  const of = bare(node.object as t.Expression);
  if (name === 'body' && isGlobal(of, 'document', path.scope)) return pageOf(path);
  const elements = !t.isIdentifier(of) ? [] : name === 'current' ? withRef(path.scope.getBinding(of.name)) : name === 'currentTarget' ? handledBy(path.scope.getBinding(of.name)) : [];
  const [only] = elements;
  const owner = only?.getFunctionParent();
  return only && elements.length === 1 && isComponent(owner) && isWithin(path, owner) ? { kind: 'element', path: only } : null;
}

/** The elements that are given a ref. */
function withRef(ref: Binding | undefined): NodePath<t.JSXElement>[] {
  const elements: NodePath<t.JSXElement>[] = [];
  for (const use of ref?.referencePaths ?? []) {
    const attribute = use.parentPath?.isJSXExpressionContainer() ? use.parentPath.parentPath : null;
    const element = attribute?.isJSXAttribute() && attributeName(attribute.node) === 'ref' ? attribute.parentPath.parentPath : null;
    if (element?.isJSXElement()) elements.push(element);
  }
  return elements;
}

/** The elements whose handler is given an event. */
function handledBy(event: Binding | undefined): NodePath<t.JSXElement>[] {
  const fn = event?.kind === 'param' ? event.path.getFunctionParent() ?? event.path : null;
  if (!fn?.isFunction() || fn.node.params[0] !== event?.identifier) return [];
  const isKept = fn.parentPath?.isVariableDeclarator() && t.isIdentifier(fn.parentPath.node.id);
  const name = isKept ? ((fn.parentPath as NodePath<t.VariableDeclarator>).node.id as t.Identifier).name : fn.isFunctionDeclaration() ? fn.node.id?.name : undefined;
  const uses = name ? (fn.parentPath?.scope.getBinding(name)?.referencePaths ?? []) : [fn as NodePath];
  const elements = uses.map((use) => {
    const attribute = use.parentPath?.isJSXExpressionContainer() ? use.parentPath.parentPath : null;
    const element = attribute?.isJSXAttribute() && /^on[A-Z]/.test(attributeName(attribute.node) ?? '') ? attribute.parentPath.parentPath : null;
    return element?.isJSXElement() ? element : null;
  });
  return elements.every((one) => one !== null) ? [...new Set(elements)] : [];
}

/** For what is put into the page itself: the root of what the component shows. */
function pageOf(path: NodePath): Holder | null {
  const owner = path.findParent((p) => p.isFunction() && isComponent(p));
  if (!owner?.isFunction()) return null;
  const roots: NodePath[] = [];
  const body = owner.get('body') as NodePath;
  if (body.isBlockStatement()) for (const statement of body.get('body')) {
    const shown = statement.isReturnStatement() ? statement.get('argument') : null;
    if (shown?.node) roots.push(outOfParentheses(shown as NodePath));
  }
  const [root] = roots.length === 1 ? roots : [];
  if (!root?.isJSXElement() && !root?.isJSXFragment()) return null;
  if (root.isJSXFragment() || HOLDS.test(tagOf(root.node) ?? '')) return { kind: 'page', path: root };
  // beside a component, which may put what it is given anywhere
  const [both] = root.replaceWith(t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), [root.node])) as unknown as NodePath<t.JSXFragment>[];
  return both ? { kind: 'page', path: both } : null;
}

const outOfParentheses = (path: NodePath): NodePath => (path.isParenthesizedExpression() ? outOfParentheses(path.get('expression') as NodePath) : path);
const tagOf = ({ openingElement: { name } }: t.JSXElement): string | null => (t.isJSXIdentifier(name) && /^[a-z]/.test(name.name) ? name.name : null);

function fits(holder: Exclude<Holder, { kind: 'made' }>, { tag }: Made): boolean {
  if (holder.kind === 'page') return HTML.test(tag);
  const around = tagOf(holder.path.node) ?? '';
  const { attributes } = holder.path.node.openingElement;
  if (attributes.some((one) => t.isJSXAttribute(one) && attributeName(one) === 'dangerouslySetInnerHTML')) return false;
  return HTML.test(tag) ? HOLDS.test(around) : around === 'svg' || around === 'g';
}

/** `${size}px` as `size`, which React and a phone read alike. */
function plain(ctx: NativeContext, value: t.Expression): t.Expression {
  if (!t.isTemplateLiteral(value) || value.expressions.length !== 1) return value;
  const [before, after] = value.quasis.map((q) => q.value.cooked);
  const [number] = value.expressions;
  return before === '' && after === 'px' && t.isExpression(number) && isNumber(ctx, number) ? number : value;
}

const isNumber = (ctx: NativeContext, value: t.Expression): boolean => ctx.oracle.numberKind(ctx.file, value.loc) === 'number';

/** Writes the markup of one, and what code does with it as what the helper does. */
function placeOne(ctx: NativeContext, made: Made, holder: Holder, around: t.JSXElement | undefined, count: { made: number }): t.JSXElement {
  const isShape = SHAPE.test(made.tag);
  const { name } = made;
  // what stands there from the start, and what is only known when the code runs
  const pieces: Record<string, t.Expression> = {};
  const keys = new Map<string, string>();
  const parts = { attribute: [] as string[], style: [] as string[], words: '' };
  const kinds = new Map<string, Said[]>();
  // what hides the element is not on what is seen of its copy
  const isShown = made.of !== null && made.said.some((one) => one.at === 'style' && one.name === 'visibility' && textOf(one.value) === 'visible');
  for (const one of made.said) if (one.at !== 'class' && !(isShown && one.name === 'visibility')) kinds.set(`${one.at} ${one.name}`, [...(kinds.get(`${one.at} ${one.name}`) ?? []), one]);
  for (const [kind, all] of kinds) {
    const [first] = all;
    if (!first) continue;
    let value: string;
    // the page is as large as the screen here, and does not scroll under what stands in it
    if (holder.kind === 'page' && first.at === 'style' && first.name === 'position' && textOf(first.value) === 'absolute') first.value = t.stringLiteral('fixed');
    if (all.length === 1 && isAlways(made, first) && (textOf(first.value) !== null || t.isNumericLiteral(first.value))) pieces[(value = `$v${Object.keys(pieces).length}`).slice(1)] = t.isNumericLiteral(first.value) ? first.value : t.stringLiteral(textOf(first.value) ?? '');
    else {
      const wanted = camel(first.name.replace(/^--/, ''));
      const key = [...keys.values()].includes(wanted) ? `${wanted}Of${first.at === 'style' ? 'Style' : 'Markup'}` : wanted;
      keys.set(kind, key);
      // its type is that of what the code says there
      const told = all.map((one) => (one.at === 'style' ? plain(ctx, one.value) : one.value));
      const now = t.memberExpression(t.memberExpression(t.identifier(name), t.identifier('now')), t.identifier(key));
      now.loc = (told.find((one) => !isNumber(ctx, one)) ?? told[0])?.loc ?? null;
      pieces[(value = `$v${Object.keys(pieces).length}`).slice(1)] = now;
    }
    if (first.at === 'words') parts.words = `{${value}}`;
    else if (first.at === 'style') parts.style.push(`${JSON.stringify(first.name)}: ${value}`);
    else parts.attribute.push(`${first.name}={${value}}`);
  }
  const classes = made.said.filter((one) => one.at === 'class').map((one) => textOf(one.value) ?? '').join(' ');
  const heard = [...made.hears].map((type) => ` on${type.charAt(0).toUpperCase()}${type.slice(1).replace(/(end|start|cancel)$/, (way) => way.charAt(0).toUpperCase() + way.slice(1))}={() => ${name}.tell('${type}')}`).join('');
  const isAlone = holder.kind === 'page' && !standsFixed(ctx, made, classes);
  const markup = `<${made.tag} ref={${name}.hold}${classes ? ` className=${JSON.stringify(classes)}` : ''}${parts.attribute.map((one) => ` ${one}`).join('')}${parts.style.length ? ` style={{ ${parts.style.join(', ')} }}` : ''}${heard}>${made.of ? `{${name}.copy(${isShown ? 'true' : ''})}` : parts.words}</${made.tag}>`;

  const owner = holder.kind === 'made' ? null : (holder.path as NodePath).getFunctionParent();
  const list = owner ? listName(owner, name) : '';
  const at = holder.kind === 'made' ? `${holder.made.name}.at('${name}')` : list;
  const target = holder.kind === 'made' ? around : holder.path.node;
  const drawn = `${at}.map((${name}) => ${markup})`;
  const shown = markupAt(target ?? made.path.node, count)(`<g>{${isAlone ? `createPortal(${drawn}, document.body)` : drawn}}</g>`, pieces).children;
  if (target) {
    target.children = [...target.children, ...shown];
    if (t.isJSXElement(target) && target.openingElement.selfClosing) {
      target.openingElement.selfClosing = false;
      target.closingElement = t.jsxClosingElement(t.cloneNode(target.openingElement.name));
    }
  }
  if (isAlone && !holder.path.scope.hasBinding('createPortal', true)) {
    const program = holder.path.scope.getProgramParent().path.node as t.Program;
    program.body.unshift(t.importDeclaration([t.importSpecifier(t.identifier('createPortal'), t.identifier('createPortal'))], t.stringLiteral('react-dom')));
    holder.path.scope.getProgramParent().crawl();
  }
  if (owner?.isFunction()) {
    const { body } = owner.node;
    const keeps = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(list), t.callExpression(t.identifier(ctx.helper('element-made', 'useMade')), []))]);
    if (t.isBlockStatement(body)) body.body.unshift(keeps);
    else owner.node.body = t.blockStatement([keeps, t.returnStatement(body)]);
  }

  rewrite(ctx, made, isShape, keys, holder.kind === 'made' ? t.callExpression(t.memberExpression(t.identifier(holder.made.name), t.identifier('at')), [t.stringLiteral(name)]) : t.identifier(list));
  let element: t.JSXElement | null = null;
  for (const one of shown) t.traverseFast(one, (n) => void (element ??= t.isJSXElement(n) ? n : null));
  if (!element) throw new Error('an element that code makes has markup');
  return element;
}

/** Whether an element stands over the page wherever it is written, by what code says or a class has. */
function standsFixed({ conversion, code }: NativeContext, { said }: Made, classes: string): boolean {
  const own = said.find((one) => one.at === 'style' && one.name === 'position');
  if (own) return /^(?:fixed|absolute)$/.test(textOf(own.value) ?? '');
  const styles = [...conversion.css.map((one) => one.code), code].join('\n');
  return classes.split(/\s+/).filter(Boolean).some((name) => name === 'fixed' || new RegExp(`\\.${name.replace(/[^\w-]/g, '\\$&')}(?![\\w-])[^{}]*\\{[^}]*position:\\s*fixed`).test(styles));
}

/** A name for the place of some elements that the component does not use yet: `sparks` for `spark`. */
function listName(owner: NodePath, name: string): string {
  const taken = new Set<string>();
  t.traverseFast(owner.scope.getProgramParent().path.node, (n) => void (t.isIdentifier(n) && taken.add(n.name)));
  const wanted = name.length > 1 ? (/s$/.test(name) ? `${name}Made` : `${name}s`) : `${name}Made`;
  let free = wanted;
  for (let i = 2; taken.has(free); i++) free = `${wanted}${i}`;
  return free;
}

function rewrite(ctx: NativeContext, made: Made, isShape: boolean, keys: ReadonlyMap<string, string>, list: t.Expression): void {
  const { binding, path } = made;
  path.node.id = t.identifier(made.name);
  path.node.init = made.of ? t.callExpression(t.identifier(ctx.helper('element-copy', 'makeCopy')), [made.of]) : t.callExpression(t.identifier(ctx.helper('element-made', isShape ? 'makeShape' : 'makeElement')), []);
  // by its place in the source the name would still have the type of an element of a page
  const forget = (use: NodePath): void => void (use.node.loc = null);
  binding.referencePaths.forEach(forget);
  for (const kept of made.lists) {
    const { id } = kept.path.node as t.VariableDeclarator;
    if (t.isIdentifier(id)) id.typeAnnotation = /\.tsx?$/.test(ctx.file) ? t.tsTypeAnnotation(t.tsArrayType(t.tsTypeReference(t.identifier(ctx.helper('element-made', 'MadeElement', { type: true }))))) : null;
    for (const use of kept.referencePaths) {
      const each = use.key === 'right' ? use.parentPath : (use.parentPath?.parentPath?.get('arguments.0') as NodePath | undefined);
      each?.traverse({ Identifier: (inner: NodePath<t.Identifier>) => void (inner.node.loc = null) });
      forget(use);
    }
  }
  const bySaid = new Map<NodePath<t.ExpressionStatement>, Said[]>();
  for (const one of made.said) bySaid.set(one.statement, [...(bySaid.get(one.statement) ?? []), one]);
  for (const [statement, all] of bySaid) {
    const said = all.flatMap((one) => {
      const key = keys.get(`${one.at} ${one.name}`);
      return key ? [t.objectProperty(t.identifier(key), one.at === 'style' ? plain(ctx, one.value) : one.value)] : [];
    });
    if (!said.length) statement.remove();
    else {
      const before = statement.getPrevSibling();
      const last = before.isExpressionStatement() ? before.node.expression : null;
      const set = t.isCallExpression(last) && memberName(last.callee) === 'set' && t.isIdentifier((last.callee as t.MemberExpression).object, { name: made.name }) ? last.arguments[0] : null;
      if (t.isObjectExpression(set)) {
        set.properties.push(...said);
        statement.remove();
      } else statement.replaceWith(t.expressionStatement(t.callExpression(t.memberExpression(t.identifier(made.name), t.identifier('set')), [t.objectExpression(said)])));
    }
  }
  for (const { statement, into } of made.puts) {
    const shows = t.expressionStatement(t.callExpression(t.memberExpression(t.cloneNode(list), t.identifier('show')), [t.identifier(made.name)]));
    const isLoose = t.isOptionalCallExpression(statement.node.expression);
    statement.replaceWith(isLoose ? t.ifStatement(t.cloneNode(into), shows) : shows);
  }
  for (const call of made.removals) call.replaceWith(t.callExpression(t.memberExpression(t.identifier(made.name), t.identifier('remove')), []));
}
