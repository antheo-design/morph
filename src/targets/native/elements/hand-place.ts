import * as t from '@babel/types';
import type { NativeContext } from '../plan.js';
import { handsOf, type GivenHand } from './hand.js';

/**
 * Where a hand stands once every pass has written its styles. The markup that hangs on it is put in a part of its own
 * (`Handed`), so that a write draws that markup and neither the component nor its effects, and so that a row of a list has a
 * hand of its own. When something outside the markup hangs on it (a transition of the component), the component holds it
 * with a hook, which is said, and only a component can.
 */
export function placeHands(ctx: NativeContext): void {
  // one that a function inside the component makes comes first: its hook goes into the markup
  const depth = new Map(handsOf(ctx).map((hand) => [hand, declared(ctx, hand.id)?.holder.length ?? 0]));
  for (const hand of [...handsOf(ctx)].sort((a, b) => (depth.get(b) ?? 0) - (depth.get(a) ?? 0))) {
    const found = declared(ctx, hand.id);
    if (found) new Place(ctx, hand, found).put();
  }
}

/** The way down to a node, itself last. */
type Way = readonly t.Node[];

interface Found {
  /** the function it stands in, and how that is held: `const Card = memo(() => …)` */
  holder: Way;
  fn: t.Function & { body: t.BlockStatement };
  statement: t.VariableDeclaration;
  call: t.CallExpression;
}

function declared(ctx: NativeContext, id: string): Found | null {
  let found: Found | null = null;
  const start = handsOf(ctx).find((hand) => hand.id === id)?.element.start ?? -1;
  walk(ctx.ast.program, [], (node, way) => {
    if (!t.isVariableDeclaration(node) || node.start !== null && node.start !== undefined) return;
    const [one] = node.declarations;
    const fn = way[way.length - 2];
    if (!one || !t.isIdentifier(one.id, { name: id }) || !t.isCallExpression(one.init) || !fn || !t.isFunction(fn) || !t.isBlockStatement(fn.body)) return;
    if ((fn.start ?? 0) <= start && start <= (fn.end ?? 0)) found = { holder: way.slice(0, -1), fn: fn as Found['fn'], statement: node, call: one.init };
  });
  return found;
}

/** What only shows its children, so that a part between the two changes nothing. */
const SHOWS = /^(?:Native)?(?:View|Pressable|ScrollView|Text)$/;
const PASSES_ON = (node: t.Node): boolean => t.isJSXExpressionContainer(node) || t.isConditionalExpression(node) || t.isLogicalExpression(node) || t.isParenthesizedExpression(node);

class Place {
  private readonly ref: string | null;

  constructor(private readonly ctx: NativeContext, private readonly hand: GivenHand, private readonly at: Found) {
    const [of] = at.call.arguments;
    this.ref = t.isIdentifier(of) ? of.name : null;
  }

  put(): void {
    const { ctx, hand, at } = this;
    const around = this.around();
    if (around) return this.wrap(around.way, around.first);
    const whole = this.whole();
    if (whole) return this.wrap(whole.way, whole.first);
    const own = this.own();
    const remove = (value: t.Expression): void => {
      const [one] = at.statement.declarations;
      if (one) one.init = value;
    };
    if (this.isRepeated()) {
      ctx.report('native-node', 'error', 'What code writes to this element does not show on a phone: a loop makes many of it, and what it is made in cannot hold what is written to each. Make it a component of its own (`<Row />`).', hand.element);
      return remove(t.identifier(ctx.helper('element-hand', 'NO_HAND')));
    }
    if (!isComponent(at.holder)) {
      ctx.report('native-node', 'error', 'What code writes to this element does not show on a phone: it moves with a hook, and the function that makes it is not a component. Make it one (`<Row />` in place of `row()`).', hand.element);
      return remove(t.identifier(ctx.helper('element-hand', 'NO_HAND')));
    }
    if (this.writesInEveryRender()) {
      ctx.report('native-node', 'error', 'What code writes to this element does not show on a phone: an effect without a list of dependencies writes it, and each write would run that effect again. Give the effect a list.', hand.element);
      return remove(t.identifier(ctx.helper('element-hand', 'NO_HAND')));
    }
    ctx.report('native-node', 'warning', 'Each time code writes to this element its component is drawn again, and its effects without a list of dependencies run again. In a browser they do not.', hand.element);
    if (!own) return;
    if (this.isKnownThere(own)) at.call.arguments = [this.ref ? t.identifier(this.ref) : t.nullLiteral(), own];
    else ctx.report('native-node', 'warning', 'What code wrote to this element stays when its component gives the same style or attribute a new value. In a browser the new value wins.', hand.element);
  }

  private own(): t.ObjectExpression | null {
    const { own } = this.hand;
    return own.size ? t.objectExpression([...own].map(([name, value]) => t.objectProperty(t.isValidIdentifier(name) ? t.identifier(name) : t.stringLiteral(name), t.cloneNode(value)))) : null;
  }

  /** The smallest element that holds everything that hangs on the hand, with the element itself; null when more does. */
  private around(): { way: Way; first: t.VariableDeclaration[] } | null {
    const { ctx, hand, at } = this;
    const { id } = hand;
    for (const statements of ctx.prelude.component.values()) if (statements.some((s) => names(s, id))) return null;
    let shared: Way | null = null;
    let isOutside = false;
    let isHeld = this.ref === null;
    walk(at.fn.body, [], (node, way) => {
      const isUse = t.isIdentifier(node, { name: id }) && way[way.length - 2] !== at.statement;
      const isRef = this.ref !== null && t.isJSXAttribute(node) && node.name.name === 'ref' && names(node, this.ref);
      if (!isUse && !isRef) return;
      isHeld ||= isRef;
      if (!way.some((one) => t.isJSXElement(one))) isOutside = true;
      else shared = shared ? common(shared, [...way, node]) : [...way, node];
    });
    if (isOutside || !isHeld || !shared) return null;
    let way: Way = upToElement(shared);
    // what looks at the element it is given has to find the element
    while (way.length && !this.canStand(way)) way = upToElement(way.slice(0, -1));
    const element = way[way.length - 1];
    if (!element) return null;
    let hasHook = false;
    walk(element, [], (node) => void (hasHook ||= t.isCallExpression(node) && t.isIdentifier(node.callee) && /^use[A-Z]/.test(node.callee.name)));
    const first = hasHook || !t.isJSXElement(element) ? null : this.counters(element);
    return first && { way, first };
  }

  /**
   * What the markup itself counts on (`let index = -1; … rows.map(() => { index++; … })`), which goes with it, so that each
   * time it is drawn it counts from the start. Null where something else of the component asks for the count as well.
   */
  private counters(element: t.JSXElement): t.VariableDeclaration[] | null {
    const { body } = this.at.fn.body;
    const inside = new Set<string>();
    walk(element, [], (node) => void (t.isVariableDeclaration(node) && namesOf(node).forEach((name) => inside.add(name))));
    const first: t.VariableDeclaration[] = [];
    for (const name of assigned(element)) {
      if (inside.has(name)) continue;
      const at = body.find((one): one is t.VariableDeclaration => t.isVariableDeclaration(one) && namesOf(one).includes(name));
      if (!at || at.declarations.length !== 1 || !this.isForShow(at)) return null;
      let isElsewhere = false;
      walk(this.at.fn.body, [], (node, way) => void (isElsewhere ||= t.isIdentifier(node, { name }) && !way.includes(element) && !way.includes(at)));
      if (isElsewhere) return null;
      first.push(at);
    }
    return first;
  }

  /** Whether a loop in the function makes the element, each of which then has what is written to it alone. */
  private isRepeated(): boolean {
    let is = false;
    walk(this.at.fn.body, [], (node, way) => void (is ||= node.start === this.hand.element.start && t.isJSXElement(node) && way.some((one) => t.isLoop(one))));
    return is;
  }

  /**
   * Values the markup reads that go on to change while the component is drawn: `let top = 0; for (…) { rows.push(<li style={{ top }} />); top += 20; }`.
   * The part that holds what is written draws its markup later, and has to have them as they were.
   */
  private passing(element: t.JSXElement): string[] {
    const { fn } = this.at;
    const own = new Set<string>();
    const counted = assigned(fn.body);
    walk(fn.body, [], (node) => void (t.isVariableDeclaration(node) && Object.keys(t.getBindingIdentifiers(node)).forEach((name) => own.add(name))));
    const isInside = new Set<string>();
    let loop: Way = [];
    walk(fn.body, [], (node, way) => void (node === element && (loop = way.slice(0, -1).filter((one) => t.isLoop(one)))));
    const [outermost] = loop;
    // `for (let i = 0; …)` gives every round an `i` of its own
    if (outermost) walk(outermost, [], (node) => void (t.isVariableDeclaration(node) && Object.keys(t.getBindingIdentifiers(node)).forEach((name) => isInside.add(name))));
    const inLoop = outermost ? assigned(outermost) : new Set<string>();
    return [...counted].filter((name) => names(element, name) && (own.has(name) ? inLoop.has(name) && !isInside.has(name) : true));
  }

  /**
   * All that is shown, with what the component works out for it alone (`const row = (i) => <li … />`, `const title = <h2 … />`),
   * when that is where everything stands that hangs on the hand.
   */
  private whole(): { way: Way; first: t.VariableDeclaration[] } | null {
    const { hand, at } = this;
    const { body } = at.fn.body;
    const shown = body[body.length - 1];
    if (!t.isReturnStatement(shown) || !t.isJSXElement(shown.argument)) return null;
    for (const statements of this.ctx.prelude.component.values()) if (statements.some((s) => names(s, hand.id))) return null;
    const first = new Set<t.VariableDeclaration>();
    for (let found = true; found; ) {
      found = false;
      for (const one of body) {
        if (one === at.statement || one === shown || first.has(one as t.VariableDeclaration)) continue;
        if (![hand.id, ...[...first].flatMap(namesOf)].some((name) => names(one, name))) continue;
        if (!t.isVariableDeclaration(one, { kind: 'const' }) || !this.isForShow(one)) return null;
        first.add(one);
        found = true;
      }
    }
    if (!first.size || (this.ref !== null && ![shown, ...first].some((one) => refsOf(one).some((ref) => names(ref, this.ref as string))))) return null;
    let hasHook = false;
    for (const one of [shown, ...first]) walk(one, [], (node) => void (hasHook ||= t.isCallExpression(node) && /^use[A-Z]/.test(calleeName(node))));
    // in the order they stand in
    return hasHook ? null : { way: [...at.holder, at.fn.body, shown, shown.argument], first: body.filter((one): one is t.VariableDeclaration => first.has(one as t.VariableDeclaration)) };
  }

  /** Whether working it out a little later, and again for each write, is the same: a function, markup, a value without a call. */
  private isForShow({ declarations }: t.VariableDeclaration): boolean {
    return declarations.every(({ init }) => {
      if (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) return true;
      let does = !init;
      if (init) walk(init, [], (node, way) => void (does ||= !way.some((one) => t.isFunction(one)) && (t.isCallExpression(node) || t.isNewExpression(node) || t.isAssignmentExpression(node) || t.isUpdateExpression(node)) && !(t.isCallExpression(node) && t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.object, { name: this.hand.id }))));
      return !does;
    });
  }

  private canStand(way: Way): boolean {
    let i = way.length - 2;
    while (i >= 0 && PASSES_ON(way[i] as t.Node)) i--;
    const parent = way[i];
    if (!parent || t.isReturnStatement(parent) || t.isVariableDeclarator(parent) || t.isJSXFragment(parent) || t.isArrayExpression(parent)) return true;
    // `rows.push(<li … />)`
    if (t.isCallExpression(parent)) return /^(?:push|unshift)$/.test(calleeName(parent)) && t.isMemberExpression(parent.callee);
    if (!t.isJSXElement(parent)) return false;
    const { name } = parent.openingElement;
    // `<Animated.View>` of Reanimated is one as well
    return t.isJSXMemberExpression(name) ? t.isJSXIdentifier(name.object, { name: this.ctx.use('react-native-reanimated', 'default', { as: 'Animated' }) }) && SHOWS.test(name.property.name) : t.isJSXIdentifier(name) && SHOWS.test(name.name);
  }

  private wrap(way: Way, first: readonly t.VariableDeclaration[] = []): void {
    const { ctx, hand, at } = this;
    const element = way[way.length - 1] as t.JSXElement;
    const passing = this.passing(element);
    const inside = t.jsxElement(element.openingElement, element.closingElement, element.children, element.selfClosing);
    const { attributes } = element.openingElement;
    const key = attributes.find((a) => t.isJSXAttribute(a) && a.name.name === 'key');
    const given: t.JSXAttribute[] = [];
    if (t.isJSXAttribute(key)) given.push(key);
    if (this.ref) given.push(t.jsxAttribute(t.jsxIdentifier('of'), t.jsxExpressionContainer(t.identifier(this.ref))));
    const own = this.own();
    if (own) given.push(t.jsxAttribute(t.jsxIdentifier('own'), t.jsxExpressionContainer(own)));
    const name = t.jsxIdentifier(ctx.helper('element-hand', 'Handed'));
    inside.openingElement = { ...element.openingElement, attributes: attributes.filter((a) => a !== key) };
    // the node stays where it is, as others hold it
    element.openingElement = t.jsxOpeningElement(name, given);
    element.closingElement = t.jsxClosingElement(t.cloneNode(name));
    element.selfClosing = false;
    const shows = t.arrowFunctionExpression([t.identifier(hand.id)], first.length ? t.blockStatement([...first, t.returnStatement(inside)]) : inside);
    element.children = [t.jsxExpressionContainer(passing.length ? t.callExpression(t.arrowFunctionExpression(passing.map((one) => t.identifier(one)), shows), passing.map((one) => t.identifier(one))) : shows)];
    at.fn.body.body = at.fn.body.body.filter((s) => s !== at.statement && !first.includes(s as t.VariableDeclaration));
  }

  /** Whether all a value reads is there where the hook stands. */
  private isKnownThere(value: t.Expression): boolean {
    const { body } = this.at.fn.body;
    const later = body.slice(body.indexOf(this.at.statement));
    let isKnown = true;
    for (const statement of later) if (t.isDeclaration(statement)) for (const name of Object.keys(t.getBindingIdentifiers(statement))) isKnown &&= !names(value, name);
    return isKnown;
  }

  /** Whether an effect that runs with every render writes, itself or through a function of the component. */
  private writesInEveryRender(): boolean {
    const writes = this.ctx.helper('element-hand', 'write');
    const functions = new Map<string, t.Node>();
    const effects: t.Node[] = [];
    walk(this.at.fn.body, [], (node) => {
      if (t.isVariableDeclarator(node) && t.isIdentifier(node.id) && node.init) functions.set(node.id.name, node.init);
      if (t.isFunctionDeclaration(node) && node.id) functions.set(node.id.name, node.body);
      if (t.isCallExpression(node) && node.arguments.length === 1 && /^use(?:Layout|Insertion)?Effect$/.test(calleeName(node))) effects.push(node);
    });
    const seen = new Set<string>();
    const writesIn = (node: t.Node): boolean => {
      let does = false;
      t.traverseFast(node, (n) => {
        if (does || !t.isIdentifier(n)) return;
        if (n.name === writes) does = true;
        const next = seen.has(n.name) ? undefined : functions.get(n.name);
        seen.add(n.name);
        if (next) does = writesIn(next);
      });
      return does;
    };
    return effects.some(writesIn);
  }
}

const calleeName = ({ callee }: t.CallExpression): string => (t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? callee.property.name : '');

/** Whether React calls a function itself, so that it may use hooks: by its name, or by what it is given to. */
function isComponent(holder: Way): boolean {
  const fn = holder[holder.length - 1];
  const parent = holder[holder.length - 2];
  if (!fn || t.isClassMethod(fn) || t.isObjectMethod(fn)) return false;
  if (t.isExportDefaultDeclaration(parent)) return true;
  if (t.isFunctionDeclaration(fn)) return /^(?:[A-Z]|use[A-Z])/.test(fn.id?.name ?? '');
  if (t.isCallExpression(parent)) return /^(?:memo|forwardRef)$/.test(calleeName(parent));
  return t.isVariableDeclarator(parent) && t.isIdentifier(parent.id) && /^(?:[A-Z]|use[A-Z])/.test(parent.id.name);
}

/** The names that code gives another value, but for what only runs later: a handler, an effect. */
function assigned(node: t.Node): Set<string> {
  const out = new Set<string>();
  walk(node, [], (one, way) => {
    if (way.slice(0, -1).some((n) => n !== node && t.isFunction(n) && !isCalledThere(n, way))) return;
    if (t.isAssignmentExpression(one)) for (const name of Object.keys(t.getBindingIdentifiers(one.left))) out.add(name);
    if (t.isUpdateExpression(one) && t.isIdentifier(one.argument)) out.add(one.argument.name);
  });
  return out;
}

/** `rows.map((row) => …)`, whose function runs right there. */
function isCalledThere(fn: t.Node, way: Way): boolean {
  const call = way[way.indexOf(fn) - 1];
  return t.isCallExpression(call) && (call.callee === fn || /^(?:map|forEach|flatMap|reduce|filter|from)$/.test(calleeName(call)));
}

const namesOf = (node: t.Declaration): string[] => Object.keys(t.getBindingIdentifiers(node));

function refsOf(node: t.Node): t.JSXAttribute[] {
  const out: t.JSXAttribute[] = [];
  t.traverseFast(node, (n) => void (t.isJSXAttribute(n) && n.name.name === 'ref' && out.push(n)));
  return out;
}

function names(node: t.Node, name: string): boolean {
  let does = false;
  t.traverseFast(node, (n) => void (does ||= t.isIdentifier(n, { name })));
  return does;
}

function common(a: Way, b: Way): Way {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

const upToElement = (way: Way): Way => way.slice(0, way.findLastIndex((node) => t.isJSXElement(node)) + 1);

/** Every node with the way down to it. */
function walk(node: t.Node, way: t.Node[], visit: (node: t.Node, way: Way) => void): void {
  visit(node, way);
  way.push(node);
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
    for (const one of Array.isArray(child) ? child : [child]) if (one) walk(one, way, visit);
  }
  way.pop();
}
