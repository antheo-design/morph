import ts from 'typescript';
import { bare, calleeName, constantOf, declarationOf, eachNode, functionOf, memberName, returnsOf } from './bindings.js';
import { takesChildren, type TakesChildren } from './components.js';
import type { NativeFinding } from './finding.js';
import { nextOf, propRead, propsSpread } from './follow.js';
import { once } from './once.js';
import { lineOf, pathOf, type NativeProgram } from './program.js';
import { reaches } from './reads.js';
import { HOLE } from './style-table.js';
import { componentFunctions, drawnByDeclaration, elementsDrawnBy, givenTo, packageComponents, tagExpression, type JsxOpening } from './uses.js';
import { literalValues } from './values.js';

/** JSX's own rule for the text between tags: a run of white space with a line break in it renders nothing. */
function renders(text: string): boolean {
  return /[^\s]/.test(text) || (text.length > 0 && !/[\r\n]/.test(text));
}

/**
 * How a value can be text a native view refuses:
 *   always      every value of the type is text: a string, a number, the `0` that `count && …` leaves behind
 *   sometimes   the type also allows elements, as React.ReactNode does, so the caller decides
 *   listed      plain text is excluded, and a list may still hold some: `<Button>Save {n}</Button>` passes ['Save ', n]
 * An empty string renders nothing, and neither does a boolean, so both are let through.
 */
type TextKind = 'always' | 'sometimes' | 'listed';

function textIn(checker: ts.TypeChecker, type: ts.Type, depth = 0): TextKind | null {
  if (depth > 4 || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return null;
  if (type.flags & ts.TypeFlags.StringLiteral) return (type as ts.StringLiteralType).value === '' ? null : 'always';
  if (type.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike)) return 'always';
  if (type.isUnion()) {
    const elements = type.types.some((t) => t.flags & ts.TypeFlags.Object && checker.getPropertyOfType(t, 'props') && checker.getPropertyOfType(t, 'type'));
    // ReactNode names bigint too; nobody passes one as a child, and `typeof x === 'string' || 'number'` is the usual test
    const kinds = type.types.filter((t) => !(elements && t.flags & ts.TypeFlags.BigIntLike)).map((t) => textIn(checker, t, depth + 1));
    if (elements && type.types.some((t) => t.flags & (ts.TypeFlags.String | ts.TypeFlags.Number))) return 'sometimes';
    if (kinds.includes('always')) return 'always';
    return kinds.includes('sometimes') ? 'sometimes' : kinds.includes('listed') ? 'listed' : null;
  }
  const element = type.flags & ts.TypeFlags.Object ? listElement(checker, type) : null;
  const held = element ? textIn(checker, element, depth + 1) : null;
  return held === 'sometimes' ? 'listed' : held;
}

/** Whether a value of the type can be the number 0, which `&&` hands on instead of its right side. */
function zeroIn(type: ts.Type): boolean {
  if (type.isUnion()) return type.types.some(zeroIn);
  if (type.flags & ts.TypeFlags.NumberLiteral) return (type as ts.NumberLiteralType).value === 0;
  return !!(type.flags & ts.TypeFlags.Number);
}

/** What an array, a tuple or an iterable holds; null for anything else. */
function listElement(checker: ts.TypeChecker, type: ts.Type): ts.Type | null {
  if (checker.isArrayType(type) || checker.isTupleType(type)) return checker.getIndexTypeOfType(type, ts.IndexKind.Number) ?? null;
  const reference = (type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference;
  if (!reference || !/^(?:Iterable|ReadonlySet|Set|IterableIterator)$/.test(type.symbol?.name ?? '')) return null;
  return checker.getTypeArguments(type as ts.TypeReference)[0] ?? null;
}

/** What the native element around a text does with it. */
interface Host {
  /** the element as the output calls it; null for a component nothing in the output draws */
  element: ts.Node | null;
  name: string;
  /** `sometimes`: the tag is a choice between an element that draws text and one that does not */
  refuses: 'always' | 'sometimes' | 'unknown';
  /** the place has been warned about as a slot that may get text: only text that is certain says more */
  warned?: boolean;
}

/** One element that draws a component of the output, and the one around it: where the component's props come from. */
interface Site {
  component: ts.Node;
  element: JsxOpening;
  outer: Site | null;
}

/** The way the walk came to a place: a function that calls itself leads back to where it was. */
interface Trail {
  node: ts.Node;
  site: Site | null;
  up: Trail | null;
}

/** Far more than any screen needs. Beyond it the walk stops, and says so. */
const MOST_STEPS = 200_000;

const isText = (type: ts.Type): boolean => (type.flags & ts.TypeFlags.StringLike) !== 0;
/** Whether a type has a member of a kind: strings, numbers. */
const holds = (type: ts.Type, flags: ts.TypeFlags): boolean => (type.isUnion() ? type.types.some((t) => holds(t, flags)) : (type.flags & flags) !== 0);
const isAny = (type: ts.Type): boolean => (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;

/** The names of HTML tags an expression in the place of a tag can be: a `…` stands for what is worked out. */
const tagNames = once<ts.Expression, string>((program, expression): string[] => {
  const node = bare(expression);
  const written = literalValues(program, node).flatMap(({ value }) => (typeof value === 'string' && value !== '' ? [value.replaceAll(HOLE, '…')] : []));
  if (written.length) return written;
  // React.ElementType names every HTML tag and any component as well: only a type that is all text decides
  const type = program.checker.getTypeAtLocation(node);
  const kinds = type.isUnion() ? type.types : [type];
  if (kinds.every(isText)) return [kinds[0]?.isStringLiteral() ? kinds[0].value : '…'];
  return nextOf(program, node).flatMap((e) => tagNames(program, e));
});

/** Whether a test asks React Native if there is a Text around this place. What stands there only then is drawn in that Text. */
function asksForText(program: NativeProgram, test: ts.Expression): boolean {
  const at = bare(test);
  const value = ts.isIdentifier(at) ? constantOf(program, at) : at;
  const call = value && bare(value);
  if (!call || !ts.isCallExpression(call) || !/^use(?:Context)?$/.test(calleeName(call) ?? '') || !call.arguments[0]) return false;
  return packageComponents(program, call.arguments[0]).some((c) => c.module === 'react-native' && c.name === 'unstable_TextAncestorContext');
}

/** The parameter a component is made of: `Host`, for the `Animated` of `const Animated = createAnimatedComponent(Host)`. */
function madeFrom(program: NativeProgram, tag: ts.Expression, depth = 0): ts.ParameterDeclaration | null {
  const at = bare(tag);
  if (depth > 4) return null;
  if (ts.isCallExpression(at)) return calleeName(at) === 'createAnimatedComponent' && at.arguments[0] ? madeFrom(program, at.arguments[0], depth + 1) : null;
  if (!ts.isIdentifier(at)) return null;
  const declaration = declarationOf(program, at);
  if (declaration && ts.isParameter(declaration)) return declaration;
  const held = constantOf(program, at);
  return held && madeFrom(program, held, depth + 1);
}

const childrenOf = (element: ts.Node): readonly ts.JsxChild[] => (ts.isJsxElement(element) || ts.isJsxFragment(element) ? element.children.filter((c) => (ts.isJsxText(c) ? renders(c.text) : !ts.isJsxExpression(c) || !!c.expression)) : []);

/** What an element gives a prop, its children included. */
function given(program: NativeProgram, element: JsxOpening, prop: string): readonly ts.Node[] {
  const between = prop === 'children' && ts.isJsxOpeningElement(element) ? childrenOf(element.parent) : [];
  return between.length ? between : givenTo(program, element, prop);
}

/** Lists, and the props through which they take what they draw. */
const LISTS = new Set(['FlatList', 'SectionList', 'VirtualizedList']);
const LIST_SLOT = /^(?:render[A-Z]\w*|List\w+Component|\w*SeparatorComponent)$/;

/**
 * React Native's text rules over the output. Text (a string, a number, a template) stands only inside Text: anywhere
 * else it is not drawn. In development the screen shows "Text strings must be rendered within a <Text> component"; a
 * release leaves the text out without a word. The value's type decides, so a prop typed `string` and a list of strings
 * count, and `typeof children === 'string' ? <Text>…` is understood. HTML tags have no native element at all, and
 * rendering one throws.
 *
 * What stands in a view is followed into the components of the output: the text one of them returns, or hands on from
 * its children and slots, is as bare as text written there. `sources` are the files that parse.
 */
export function textFindings(program: NativeProgram, sources: readonly ts.SourceFile[]): NativeFinding[] {
  const { checker } = program;
  const out: NativeFinding[] = [];
  const said = new Set<ts.Node>();
  const add = (code: string, severity: NativeFinding['severity'], node: ts.Node, message: string): void => {
    if (said.has(node)) return;
    said.add(node);
    out.push({ check: 'text', code, severity, path: pathOf(program, node), line: lineOf(node), message });
  };
  const short = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 50);
  const shown = (node: ts.Node): string => `{${short(node.getText())}}`;

  const judge = (kind: TextKind | null, node: ts.Node, written: string, host: Host, is = 'is'): void => {
    if (kind === null || (host.warned && kind !== 'always')) return;
    const { element } = host;
    if (host.refuses === 'unknown') {
      // a slot that may be text is the caller's to fill; text the component writes itself is its own to wrap
      if (kind === 'always') add('rn-text-maybe', 'warning', node, `${written} ${is} bare text that <${host.name}> returns: React Native draws it only when <${host.name}> is used inside <Text>, and leaves it out anywhere else. Return it inside <Text>.`);
      return;
    }
    const around = element && ts.findAncestor(node, (n) => n === element);
    const inside = element && !around ? `<${host.name}> (line ${lineOf(element)}${pathOf(program, element) === pathOf(program, node) ? '' : ` of ${pathOf(program, element)}`})` : `<${host.name}>`;
    if (kind === 'always' && host.refuses === 'sometimes') {
      add('rn-text-maybe', 'warning', node, `${written} ${is} bare text inside ${inside}, which is not a <Text> every time, and React Native draws text nowhere else. Put it inside <Text>.`);
    } else if (kind === 'always') {
      add('rn-text', 'error', node, `${written} ${is} bare text ${around ? '' : 'that ends up '}inside ${inside}, which React Native does not draw. Put it inside <Text>.`);
    } else if (kind === 'sometimes') {
      add('rn-text-maybe', 'warning', node, `${written} can be text, and React Native does not draw bare text inside ${inside}. Wrap it in <Text> when it is a string or a number, and type it without them otherwise.`);
    } else {
      add('rn-text-maybe', 'warning', node, `${written} can be a list with text in it (<Button>Save {count}</Button> passes one), and React Native does not draw bare text inside ${inside}. Wrap the text of a list as well.`);
    }
  };

  let steps = 0;
  /** What stands in the place `host` gives it: markup is walked, anything else is judged by its type, then by what it can be. */
  const walk = (node: ts.Node, host: Host, site: Site | null, up: Trail | null = null): void => {
    for (let at = up; at; at = at.up) if (at.node === node && at.site === site) return;
    if (++steps > MOST_STEPS) {
      add('rn-text-maybe', 'warning', host.element ?? node, `What ends up inside <${host.name}> goes through more components than morph follows, so text in it may stand outside <Text>. Check it by hand.`);
      return;
    }
    const trail: Trail = { node, site, up };
    const on = (next: ts.Node, at = site): void => walk(next, host, at, trail);
    if (ts.isJsxText(node)) {
      if (renders(node.text)) judge('always', node, `"${short(node.text)}"`, host);
      return;
    }
    if (ts.isJsxExpression(node)) return node.expression && on(node.expression);
    if (ts.isJsxFragment(node)) return node.children.forEach((c) => on(c));
    if (ts.isJsxElement(node)) return drawnElement(node.openingElement, node.children, host, trail);
    if (ts.isJsxSelfClosingElement(node)) return drawnElement(node, [], host, trail);
    const at = bare(node as ts.Expression);
    if (at !== node) return on(at);
    if (ts.isConditionalExpression(at)) return (asksForText(program, at.condition) ? [at.whenFalse] : [at.whenTrue, at.whenFalse]).forEach((e) => on(e));
    if (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) return returnsOf(at).forEach((e) => on(e));
    if (ts.isBinaryExpression(at) && at.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      // `count && <View/>` is 0 when the count is: a number between the tags
      const left = checker.getTypeAtLocation(at.left);
      if (zeroIn(left) && host.refuses !== 'unknown') {
        // a slot typed React.ReactNode is a number only when the caller passes one, and nobody passes a slot 0
        const slot = textIn(checker, left) === 'sometimes';
        add(slot ? 'rn-text-maybe' : 'rn-text', slot ? 'info' : 'error', at.left, `${shown(at)} leaves 0 behind when ${short(at.left.getText())} is 0, a number directly inside <${host.name}>, which React Native reports as an error. Test it with a comparison.`);
      }
      return on(at.right);
    }
    // TypeScript gives the text of `children="a"` no type
    const type = checker.getTypeAtLocation(at);
    const kind = ts.isStringLiteralLike(at) ? (at.text ? 'always' : null) : textIn(checker, type);
    if (kind === 'always') return judge(kind, at, shown(at), host);
    // a name for something else, or one of two values: each is judged where it is written
    const same = ts.isIdentifier(at) ? constantOf(program, at) : null;
    if (same) return on(same);
    if (ts.isBinaryExpression(at) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(at.operatorToken.kind)) return [at.left, at.right].forEach((e) => on(e));

    const read = propRead(program, at);
    if (read) return drawnProp(at, read, type, kind, host, trail);
    // `{statusCell(row)}` is what that function gives back, whatever its type would let through
    const made = kind && ts.isCallExpression(at) ? functionOf(program, at.expression) : null;
    const results = made ? returnsOf(made) : [];
    if (results.length) return results.forEach((e) => on(e));
    judge(kind, at, shown(at), host);
    if (ts.isArrayLiteralExpression(at)) return at.elements.forEach((e) => on(ts.isSpreadElement(e) ? e.expression : e));
    const each = ts.isCallExpression(at) && /^(?:map|flatMap)$/.test(memberName(bare(at.expression)) ?? '') && at.arguments[0] ? functionOf(program, at.arguments[0]) : null;
    for (const next of each ? returnsOf(each) : nextOf(program, at).filter((e) => each || arrives(type, e))) walk(next, kind ? { ...host, warned: true } : host, site, trail);
  };

  /**
   * A prop in the place of text is what the elements of the component give it: the one the walk came through, else every
   * one in the output, and then a caller outside the output may still give anything its type allows.
   */
  const drawnProp = (at: ts.Expression, { component, prop }: { component: ts.Node; prop: string }, type: ts.Type, kind: TextKind | null, host: Host, trail: Trail): void => {
    const through = trail.site?.component === component ? trail.site : null;
    if (!isAny(type) || reaches(program, at, 'given')) {
      const sites = through ? [through] : elementsDrawnBy(program, component).map((element): Site => ({ component, element, outer: null }));
      for (const { element, outer } of sites) {
        const values = given(program, element, prop);
        const into = through ? host : hostOfGiven(hostOfMade(host, element), component, element);
        if (!into) continue;
        for (const value of values) if (values.length > 1 || arrives(type, value)) walk(value, through || !kind ? into : { ...into, warned: true }, outer, trail);
        if (through && values.length === 0) spread(element, prop, host, trail);
      }
    }
    if (!through) judge(kind, at, shown(at), host);
  };

  /**
   * Whether a value gets as far as a place of that type. In `typeof children === 'string' ? <Text>{children}</Text> :
   * children` the last `children` has a type without strings, so a string never comes there; a list with one does.
   */
  const arrives = (type: ts.Type, node: ts.Node): boolean => {
    if (isAny(type)) return true;
    const value = ts.isJsxExpression(node) ? node.expression : node;
    const text = !!value && (ts.isJsxText(value) || ts.isStringLiteralLike(value));
    const own = !value || text || ts.isJsxElement(value) || ts.isJsxFragment(value) || ts.isJsxSelfClosingElement(value) ? null : checker.getTypeAtLocation(value);
    const kinds = own ? (own.isUnion() ? own.types : [own]) : [];
    const only = (flags: ts.TypeFlags): boolean => kinds.length > 0 && kinds.every((t) => (t.flags & flags) !== 0);
    if (text || only(ts.TypeFlags.StringLike)) return holds(type, ts.TypeFlags.StringLike);
    return only(ts.TypeFlags.NumberLike) ? holds(type, ts.TypeFlags.NumberLike) : true;
  };

  /** An element in the place of text: one that adds no view of its own leaves its children there, and so may a component. */
  const drawnElement = (opening: JsxOpening, children: readonly ts.JsxChild[], host: Host, trail: Trail): void => {
    const tag = tagExpression(opening.tagName);
    if (!tag) return;
    const { site } = trail;
    const on = (next: ts.Node, at = site): void => walk(next, host, at, trail);
    const context = ts.isIdentifier(tag) ? constantOf(program, tag) : null;
    if ((ts.isPropertyAccessExpression(tag) && tag.name.text === 'Provider') || (context && ts.isCallExpression(context) && calleeName(context) === 'createContext')) return children.forEach((c) => on(c));
    const components = packageComponents(program, tag);
    if (components.some((c) => takesChildren(c) === 'pass')) {
      children.forEach((c) => on(c));
      givenTo(program, opening, 'fallback').forEach((e) => on(e));
    }
    if (components.length) return;
    // a component that draws itself, a tree for one, has been looked at already
    for (let at = site; at; at = at.outer) if (at.element === opening) return;
    for (const component of componentFunctions(program, tag)) for (const returned of returnsOf(component)) on(returned, { component, element: opening, outer: site });
  };

  /** The place inside a native element, when it refuses text. */
  const hostOf = (element: ts.Node, tag: ts.Expression): Host | null => {
    const takes = packageComponents(program, tag).map(takesChildren);
    return takes.includes('view') ? { element, name: tag.getText(), refuses: takes.includes('text') ? 'sometimes' : 'always' } : null;
  };

  /**
   * The place inside a component that a factory made, for one of its elements: `createMotion(Text)` and `createMotion(View)`
   * draw with the same code, and only the call says which of them takes text. Null for one that does: a view the same code
   * puts inside is for the others.
   */
  const hostOfMade = (host: Host, element: JsxOpening): Host | null => {
    const outside = tagExpression(element.tagName);
    const held = outside && ts.isIdentifier(outside) ? constantOf(program, outside) : null;
    const call = held && bare(held);
    const factory = call && ts.isCallExpression(call) ? functionOf(program, call.expression) : null;
    if (!factory || !call || !ts.isCallExpression(call)) return host;
    const takesHere = (at: ts.Node): (TakesChildren | null)[] => {
      const drawn = ts.isJsxElement(at) ? at.openingElement : ts.isJsxSelfClosingElement(at) ? at : null;
      const tag = drawn && tagExpression(drawn.tagName);
      const parameter = tag && madeFrom(program, tag);
      const argument = parameter?.parent === factory ? call.arguments[factory.parameters.indexOf(parameter)] : undefined;
      return argument ? packageComponents(program, argument).map(takesChildren) : [];
    };
    for (let at: ts.Node | null = host.element; at && at !== factory; at = at.parent) {
      const takes = takesHere(at);
      if (takes.length && takes.every((one) => one === 'text')) return null;
      if (at === host.element && takes.length && takes.every((one) => one === 'view')) return { ...host, refuses: 'always' };
    }
    return host;
  };

  /** The same where the component is told what it draws: `<Skin of={Text}>` stands around words, and `<Skin of={View}>` does not. */
  const hostOfGiven = (host: Host | null, component: ts.Node, element: JsxOpening): Host | null => {
    const drawn = host?.element && (ts.isJsxElement(host.element) ? host.element.openingElement : ts.isJsxOpeningElement(host.element) || ts.isJsxSelfClosingElement(host.element) ? host.element : null);
    const tag = drawn && tagExpression(drawn.tagName);
    const read = tag && propRead(program, tag);
    if (!host || !read || read.component !== component) return host;
    const values = given(program, element, read.prop).filter(ts.isExpression);
    // a component of the output puts its children somewhere itself, and is judged there
    if (values.length && values.every((value) => !packageComponents(program, value).length && componentFunctions(program, value).length)) return null;
    const takes = values.flatMap((value) => packageComponents(program, value).map(takesChildren));
    if (!takes.length || takes.includes(null)) return host;
    return takes.every((one) => one === 'text') ? null : takes.every((one) => one === 'view') ? { ...host, refuses: 'always' } : host;
  };

  /** What `{...props}` hands an element that does not write the prop itself: `<View {...props} />` renders the children in it. */
  const spread = (opening: JsxOpening, prop: string, host: Host, trail: Trail | null = null): void => {
    if (prop === 'children' && ts.isJsxOpeningElement(opening) && childrenOf(opening.parent).length) return;
    for (const attribute of [...opening.attributes.properties].reverse()) {
      if (!ts.isJsxSpreadAttribute(attribute)) {
        if (ts.isIdentifier(attribute.name) && attribute.name.text === prop) return;
        continue;
      }
      const held = checker.getPropertyOfType(checker.getTypeAtLocation(attribute.expression), prop);
      if (!held) continue;
      // `({ ...props }) => <Dialog {...props} />`, come to from an element of it: that one says what is in them
      const component = propsSpread(program, attribute.expression, prop);
      let from = component ? (trail?.site ?? null) : null;
      while (from && from.component !== component) from = from.outer;
      if (from) {
        const values = given(program, from.element, prop);
        for (const value of values) walk(value, host, from.outer, trail);
        if (!values.length) spread(from.element, prop, host, trail && { ...trail, site: from.outer });
        return;
      }
      judge(textIn(checker, checker.getTypeOfSymbolAtLocation(held, attribute)), attribute, prop === 'children' ? `The children in ${short(attribute.getText())}` : `The ${prop} in ${short(attribute.getText())}`, host, prop === 'children' ? 'are' : 'is');
      return;
    }
  };

  /** Whether a tag is, or can be, the name of an HTML element. */
  const webTag = (node: ts.Node, tag: ts.Expression): void => {
    const [name] = tagNames(program, tag);
    if (name !== undefined) {
      const written = ts.isStringLiteralLike(bare(tag));
      add('rn-web-tag', 'error', node, `${written ? `'${name}'` : `<${name}>`} is an HTML tag, which React Native does not have, so rendering it throws. ${written ? '' : `${short(tag.getText())} can be it here. `}Use a native element.`);
      return;
    }
    const type = checker.getTypeAtLocation(tag);
    if (type.isUnion() && type.types.some(isText) && !packageComponents(program, tag).length && !componentFunctions(program, tag).length) {
      add('rn-web-tag', 'warning', node, `${short(tag.getText())} is typed so that a caller may give it the name of an HTML tag, which React Native does not have: rendering one throws. Type it as a component (React.ComponentType).`);
    }
  };

  /** What a list draws a row, a header or a gap with: an element, a function or a component. */
  const inSlot = (slot: ts.Expression, host: Host): void => {
    const drawn = functionOf(program, slot);
    const functions = drawn ? [drawn] : componentFunctions(program, slot);
    if (functions.length) for (const fn of functions) returnsOf(fn).forEach((e) => walk(e, host, null));
    else walk(slot, host, null);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments[0] && packageComponents(program, node.expression).some((c) => c.module === 'react' && c.name === 'createElement')) {
      const [tag, , ...children] = node.arguments;
      webTag(tag, tag);
      const host = hostOf(node, tag);
      if (host) children.forEach((c) => walk(c, host, null));
      return;
    }
    if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
    const tag = tagExpression(node.tagName);
    if (!tag) {
      add('rn-web-tag', 'error', node, `<${node.tagName.getText()}> is an HTML tag, which React Native does not have, so rendering it throws. Use a native element.`);
      return;
    }
    webTag(node, tag);
    const host = hostOf(ts.isJsxOpeningElement(node) ? node.parent : node, tag);
    if (!host) return;
    const slots = packageComponents(program, tag).some((c) => LISTS.has(c.name)) ? node.attributes.properties.flatMap((a) => (ts.isJsxAttribute(a) && LIST_SLOT.test(a.name.getText()) ? [a.name.getText()] : [])) : [];
    for (const slot of slots) givenTo(program, node, slot).forEach((e) => inSlot(e, host));
    // between the tags, or <View children="text" />, or in a spread
    given(program, node, 'children').forEach((c) => walk(c, host, null));
    spread(node, 'children', host);
  };

  for (const source of sources) eachNode(source, visit);
  for (const { name, component } of exportedComponents(program, sources)) {
    // where the output itself uses the component, that use has decided
    if (elementsDrawnBy(program, component).length === 0) returnsOf(component).forEach((e) => walk(e, { element: null, name, refuses: 'unknown' }, null));
  }
  return out;
}

/** The components the output exports, by the name a caller uses. */
function exportedComponents(program: NativeProgram, sources: readonly ts.SourceFile[]): { name: string; component: ts.FunctionLikeDeclaration }[] {
  const { checker } = program;
  const out: { name: string; component: ts.FunctionLikeDeclaration }[] = [];
  const seen = new Set<ts.Node>();
  for (const source of sources) {
    const module = checker.getSymbolAtLocation(source);
    if (!module || !source.fileName.endsWith('.tsx')) continue;
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      const [declaration] = symbol.declarations ?? [];
      if (!declaration || !program.paths.has(declaration.getSourceFile())) continue;
      const own = ts.getNameOfDeclaration(declaration)?.getText();
      const name = exported.name === 'default' ? (own ?? 'the default export') : exported.name;
      for (const component of drawnByDeclaration(program, declaration)) {
        // `Percent(value: number)` is a function with a capital, not a component
        const props = component.parameters[0];
        const takesProps = !props || (checker.getTypeAtLocation(props).flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike)) === 0;
        // a function with a small letter is called, also when it is the default export of its file
        if (seen.has(component) || !takesProps || !/^(?:[A-Z]|the default export$)/.test(name)) continue;
        seen.add(component);
        out.push({ name, component });
      }
    }
  }
  return out;
}
