import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { noFile, siteAddress } from '../addresses.js';
import type { NativeContext } from '../plan.js';
import { ARIA, ariaValue, nativeRole } from './access.js';
import { growsTo } from './autosize.js';
import { arrow, call, not, object } from './build.js';
import { INPUT_BUTTONS, plainFieldProps } from './controls.js';
import { attributeName, attributeOf, bare, hasSpread, textOfAttribute, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import { describedWords, isNamed, labelWords, svgTitle } from './describe.js';
import { handlerFacts, withoutStops } from './handlers.js';
import { questionsOf } from './known.js';
import type { Host } from './hosts.js';
import { cssEventOf, reportLost } from './lost.js';
import { nestedPresses } from './nested.js';
import { shownIn, isNothing } from './shows.js';
import { boxesToLeave } from './leaving.js';
import { isMeasured } from './lines.js';
import { sketchOf } from './sketches.js';
import { reportSvg, svgAttribute } from './svg.js';
import { tagRule } from './tags.js';
import { takes } from './takes.js';

/** What the attributes of one element become. */
export interface NativeAttributes {
  /** the props its component gets, in order; `className` and `style` stay for the look pass, `key` and `ref` where they are */
  props: Map<string, t.Expression | true>;
  /** calls that give several props at once: `textProps({ … })` for attributes only known when it runs, `pressArea(open)` */
  spreads: t.Expression[];
  hidden: t.Expression | true | null;
  /** attributes that go by another name, by where they are written */
  renamed: Map<t.Node, string>;
  /** its ref is given to one of the spreads or props */
  takesRef: boolean;
  /** words the element shows without having them as children: the value of `<input type="submit">` */
  words: t.Expression | null;
}

/**
 * What an element's attributes are on its host. Asked while applying, when the libraries pass has already rewritten what
 * it knows inside them.
 */
export function translate(view: FileView, element: SourceElement, host: Host): NativeAttributes {
  const { node } = element;
  const out: NativeAttributes = { props: new Map(), spreads: [], renamed: new Map(), hidden: null, takesRef: false, words: null };
  reportSvg(view, element);
  if (host.from === 'react-native-svg') return svgAttributes(view, element, out);
  const sketch = host.name === 'Sketch' ? sketchOf(view, element) : null;
  if (sketch) {
    const { props } = svgAttributes(view, element, out);
    // the rest is in its text
    out.props = new Map([['svg', sketch], ...[...props].filter(([name]) => /^(?:width|height|role|testID|accessib.*|aria-.*)$/.test(name))]);
    return out;
  }
  if (host.name === 'TextInput') {
    out.props = plainFieldProps(element);
    const order = attributeOf(node, 'tabIndex');
    if (order) reportLost(view, element, order);
    return out;
  }
  if (host.web) webAttributes(view, element, host, out);
  else if (hasSpread(node)) spreadAttributes(view, element, host, out);
  else new Translator(view, element, host, out).run();
  if (element.tag === 'img' || element.tag === 'video' || element.tag === 'audio') onWebsite(view, element, out);
  return out;
}

/** The props of Framer Motion, which are the motion pass's. */
const MOTION = /^(?:initial|animate|exit|transition|variants|custom|inherit|style|while[A-Z]\w*|viewport|layout\w*|drag\w*|on(?:Animation(?:Start|Complete)|LayoutAnimation\w+|Update|Hover(?:Start|End)|Tap\w*|Pan\w*|Drag\w*|DirectionLock|ViewportEnter|ViewportLeave)|transformTemplate|transformValues|propagate|dragListener|root)$/;

/** Whether an attribute is an animation on `motion.div`: not an attribute of the element, and nothing to report here. */
const isAnimation = (element: SourceElement, name: string): boolean => element.name !== element.tag && (MOTION.test(name) || (/\.(?:Group|Item)$/.test(element.name) && /^(?:as|axis|values|value|onReorder)$/.test(name)));

/** Two names for one thing where only a finger points. */
const SAME = new Map([['onMouseOver', 'onMouseEnter'], ['onMouseOut', 'onMouseLeave'], ['onPointerOver', 'onPointerEnter'], ['onPointerOut', 'onPointerLeave']]);

/** What a `<label htmlFor>` names. */
const CONTROLS: ReadonlySet<string> = new Set(['input', 'select', 'textarea']);

/** A component that takes the web's attributes gets them as they are written, spreads in their place. */
function webAttributes(view: FileView, element: SourceElement, host: Host, out: NativeAttributes): void {
  const { node, tag } = element;
  const type = textOfAttribute(node, 'type');
  for (const attribute of node.openingElement.attributes) {
    if (!t.isJSXAttribute(attribute)) continue;
    const written = attributeName(attribute);
    const name = SAME.get(written) ?? written;
    const value = valueOfAttribute(attribute);
    if (KEPT.has(name) || isAnimation(element, name)) continue;
    if (name === 'dangerouslySetInnerHTML') {
      out.props.set('html', htmlOf(value));
      view.ctx.report('native-html', 'warning', `The HTML of this <${tag}> is only known when it runs, so a web view shows it: it does not take part in the app's text size or selection, and text from users in it must be cleaned first.`, attribute);
    } else if (name === 'aria-labelledby') named(view, element, value, out.props);
    else if (takes(host, name)) out.props.set(name, value);
    else if (name === 'hidden') out.hidden = hiddenBy(value);
    else if (isDescription(name)) describe(view, element, name, value, 'aria-description', out);
    // the words on the button, set below
    else if (host.name === 'Button' && name === 'alt') continue;
    else reportLost(view, element, attribute);
  }
  if (CONTROLS.has(tag ?? '') && !isNamed(element)) {
    const words = labelWords(view, element);
    if (words) out.props.set('aria-label', words);
  }
  if (host.name === 'Button' && tag === 'input') {
    const text = attributeOf(node, 'value') ?? attributeOf(node, 'alt');
    const own = t.stringLiteral(INPUT_BUTTONS.get(type ?? 'submit') ?? '');
    // `<input type="submit" {...props} />`: its words may come with the rest
    const spread = node.openingElement.attributes.findLast((one) => t.isJSXSpreadAttribute(one));
    const given = spread && t.isIdentifier(spread.argument) ? t.memberExpression(t.cloneNode(spread.argument), t.identifier('value')) : null;
    out.words = text ? valueOfAttribute(text) : given ? t.logicalExpression('??', given, own) : own;
  }
  // the component is one kind of field: its type is its name
  if (tag === 'input' && ['Checkbox', 'Radio', 'Range', 'FileField', 'Hidden'].includes(host.name)) out.props.delete('type');
  if (tag === 'textarea') {
    out.props.set('multiline', true);
    const most = growsTo(view.ctx.plan(node));
    if (most) out.props.set('grows', most);
    const rows = attributeOf(node, 'data-morph-most-rows');
    if (rows) out.props.set('mostRows', valueOfAttribute(rows));
  }
  if (host.name === 'FileField') {
    const accept = textOfAttribute(node, 'accept');
    const photos = accept !== null && accept !== '' && accept.split(',').every((part) => /^\s*(?:image|video)\//.test(part));
    out.props.set('pick', t.identifier(photos ? view.ctx.helper('form-file-photos', 'pickPhotos') : view.ctx.helper('form-file-documents', 'pickDocuments')));
  }
  const role = tagRule(tag ?? '')?.role;
  if (role && host.name === 'Box' && !attributeOf(node, 'role')) out.props = new Map([['role', t.stringLiteral(role)], ...out.props]);
  if (host.name === 'Element') out.props.set('as', t.identifier(element.name));
  if (host.name === 'List') {
    const { marker } = shownIn(view).factsOf(element);
    out.props.set('marker', t.stringLiteral(marker === 'decimal' ? 'decimal' : 'disc'));
  }
  if (host.name === 'TextField') {
    keysFromAround(view, element, out);
    if (out.props.has('onPaste')) view.ctx.report('native-paste', 'info', 'A phone does not say what is pasted: onPaste runs when several characters come into the field at once, also for a word or a code that is picked over the keyboard.', node);
  }
  if (tag === 'video' || tag === 'audio') sourceOf(element, out);
  if (tag === 'meter') out.props.set('role', t.stringLiteral('meter'));
  if (tag === 'summary' && hasMarker(view, element)) out.props.set('marker', true);
  if (type === 'color') view.ctx.report('native-color-field', 'warning', 'A phone has no colour picker of its own: this field takes the colour as text, such as #2563eb.', node);
}

/**
 * Keys and what is pasted bubble in a browser: `<div onKeyDown={…}><input/></div>` hears what is typed in the field. On a phone a field
 * tells nobody else, so it runs the handlers of the elements around it too.
 */
function keysFromAround(view: FileView, element: SourceElement, out: NativeAttributes): void {
  for (const name of ['onKeyDown', 'onKeyUp', 'onPaste']) {
    const handlers: t.Expression[] = [];
    for (let around: SourceElement | null = element; around; around = view.parentOf(around)) {
      const attribute = around.tag === null ? undefined : attributeOf(around.node, name);
      if (attribute) handlers.push(valueOfAttribute(attribute));
    }
    const [own] = handlers;
    if (own) out.props.set(name, handlers.length === 1 ? own : call(view.ctx.helper('element-events', 'upward'), ...handlers));
  }
}

/** `<video><source src="a.webm" type="video/webm"/><source src="a.mp4"/></video>`: the first file a phone plays. */
function sourceOf(element: SourceElement, out: NativeAttributes): void {
  if (out.props.has('src')) return;
  const sources = element.node.children.filter((c): c is t.JSXElement => t.isJSXElement(c) && t.isJSXIdentifier(c.openingElement.name, { name: 'source' }) && !!attributeOf(c, 'src'));
  // iOS has no WebM and no Ogg
  const plays = (source: t.JSXElement): boolean => !/webm|ogg|ogv/i.test(`${textOfAttribute(source, 'type') ?? ''} ${textOfAttribute(source, 'src') ?? ''}`);
  const src = attributeOf(sources.find(plays) ?? sources[0] ?? element.node, 'src');
  if (src) out.props.set('src', valueOfAttribute(src));
}

/** Says when a picture, a film or a sound is a file of the website itself. */
function onWebsite(view: FileView, element: SourceElement, out: NativeAttributes): void {
  const src = out.props.get('src');
  const site = src && src !== true ? siteAddress(src, view, element.scope) : null;
  if (site) view.ctx.report('native-image', site.always ? 'error' : 'warning', noFile(element.tag === 'img' ? 'picture' : 'file', site.text), attributeOf(element.node, 'src') ?? element.node);
}

/** Whether a name in an expression is given another value somewhere, so that it says another thing when it is read later. */
function changesLater(value: t.Expression, scope: Scope): boolean {
  let does = false;
  t.traverseFast(value, (node) => void (does ||= t.isIdentifier(node) && scope.getBinding(node.name)?.constant === false));
  return does;
}

const isDescription = (name: string): boolean => name === 'aria-describedby' || name === 'aria-errormessage';

/** The words `aria-describedby` names, as the hint a phone reads out after the element's name. */
function describe(view: FileView, element: SourceElement, name: string, value: t.Expression, prop: string, out: NativeAttributes): void {
  if (name === 'aria-errormessage' && attributeOf(element.node, 'aria-describedby')) return;
  const words = describedWords(view, element, value);
  if (words) out.props.set(prop, words);
  else view.ctx.report('native-describedby', 'info', `${name} is left out: a phone reads no description from another element, and what this one says could not be found in this file. Give the words as title, which is read out as a hint.`, value);
}

/**
 * `aria-labelledby` as the name itself: Android can take a name from another element, iOS cannot. An id whose words are
 * not in this file stays, for Android.
 */
function named(view: FileView, element: SourceElement, value: t.Expression, props: Map<string, t.Expression | true>): void {
  const words = describedWords(view, element, value);
  if (words) {
    props.delete('aria-label');
    props.set('aria-label', words);
    return;
  }
  props.set('aria-labelledby', value);
  view.ctx.report('native-labelledby', 'info', 'aria-labelledby names this element on Android only: iOS takes no name from another element, and what that one says could not be found in this file. Give the words as aria-label.', value);
}

const KEPT = new Set(['className', 'class', 'style', 'key', 'ref', 'children']);

function hasMarker(view: FileView, element: SourceElement): boolean {
  const facts = shownIn(view).factsOf(element);
  // a summary that is laid out as a flex box or told so has no triangle
  return facts.marker !== 'none' && facts.inner !== 'items';
}

/** A Text or a Pressable that is handed a spread: the attributes go through a function of the helper when it runs. */
function spreadAttributes(view: FileView, element: SourceElement, host: Host, out: NativeAttributes): void {
  const { node, tag } = element;
  const entries: ([string, t.Expression] | t.SpreadElement)[] = [];
  let described: t.Expression | null = null;
  const role = tagRule(tag ?? '')?.role;
  if (role) entries.push(['role', t.stringLiteral(role)]);
  for (const attribute of node.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(attribute)) entries.push(t.spreadElement(attribute.argument));
    else {
      const name = attributeName(attribute);
      if (KEPT.has(name) || isAnimation(element, name)) continue;
      const value = valueOfAttribute(attribute);
      if (name === 'aria-labelledby') {
        const name = new Map<string, t.Expression | true>();
        named(view, element, value, name);
        for (const [prop, words] of name) if (words !== true) entries.push([prop, words]);
      } else if (takes(host, name)) entries.push([name, value]);
      else if (name === 'hidden') out.hidden = hiddenBy(value);
      else if (isDescription(name)) described = describedWords(view, element, value) ?? described;
      else reportLost(view, element, attribute);
    }
  }
  if (described) entries.push(['aria-description', described]);
  const translator = tag === 'a' ? 'linkProps' : host.name === 'Pressable' ? 'pressableProps' : host.isText ? 'textProps' : host.name === 'ScrollView' ? 'scrollProps' : 'viewProps';
  const [only] = entries;
  const given = entries.length === 1 && only && !Array.isArray(only) ? only.argument : object(entries);
  out.spreads.push(call(view.ctx.helper(tag === 'a' ? 'element-link' : 'element-props', translator), given));
}

/** The lines letters stand on that react-native-svg has by the same names. */
const LINES = /^(?:alphabetic|ideographic|middle|central|mathematical|hanging|text-(?:top|bottom|before-edge|after-edge))$/;

function svgAttributes(view: FileView, element: SourceElement, out: NativeAttributes): NativeAttributes {
  const { node, tag, scope } = element;
  const { ctx } = view;
  const read: Partial<Record<'aria-label' | 'aria-hidden' | 'role', t.Expression>> = {};
  let unseen: t.Expression | null = null;
  for (const attribute of node.openingElement.attributes) {
    if (!t.isJSXAttribute(attribute)) continue;
    const name = attributeName(attribute);
    const value = valueOfAttribute(attribute);
    const set = (as: string, to: t.Expression | true): void => {
      out.props.set(as, to);
      if (as !== name) out.renamed.set(attribute, as);
    };
    if (tag === 'svg' && name === 'data-testid') set('testID', value);
    if (KEPT.has(name) || /^data-/.test(name)) continue;
    if (name === 'onClick') {
      if (attributeOf(node, 'onDoubleClick')) continue;
      set('onPress', handlerFacts(view, value, scope).plain ? value : call(ctx.helper('element-events', 'press'), value));
      continue;
    }
    if (TOUCHED.has(name) || HOVER.has(name)) {
      if (tag === 'svg') continue;
      const press = SHAPE_PRESSES.get(name);
      if (press) set(press, handlerFacts(view, value, scope).plain ? value : call(ctx.helper('element-pointer', 'pointer'), t.stringLiteral(name.slice(2).toLowerCase()), value));
      else ctx.report('native-event', 'warning', `${name} on <${tag}> does not run: a shape hears a finger come down and go up, not move. Listen on the <svg> around it.`, attribute);
      continue;
    }
    if (name === 'onContextMenu') {
      set('onLongPress', call(ctx.helper('element-events', 'holdPress'), value));
      continue;
    }
    if (name === 'onDoubleClick') {
      // one press counts for both, so the click is told by the same function
      const click = attributeOf(node, 'onClick');
      set('onPress', call(ctx.helper('element-events', 'doublePress'), value, ...(click ? [valueOfAttribute(click)] : [])));
      continue;
    }
    if (/^on[A-Z]/.test(name)) {
      if (cssEventOf(name)) reportLost(view, element, attribute);
      else ctx.report('native-event', 'warning', `${name} on <${tag}> does not run: shapes of an SVG hear only presses on a phone.`, attribute);
      continue;
    }
    if (name === 'hidden') {
      out.hidden = hiddenBy(value);
      continue;
    }
    if (tag === 'svg' && (name === 'aria-label' || name === 'aria-hidden' || name === 'role' || name === 'title')) {
      read[name === 'title' ? 'aria-label' : name] ??= value;
      continue;
    }
    if (tag === 'svg' && name === 'aria-labelledby') {
      const words = describedWords(view, element, value);
      if (words) read['aria-label'] = words;
    }
    if (/^aria-/.test(name)) continue;
    if (/^(?:flood|lighting)Color$/.test(name) && t.isStringLiteral(value, { value: 'currentColor' })) ctx.report('native-svg', 'warning', `${name}="currentColor" is not drawn: react-native-svg follows the text colour only in fill and stroke. Give the colour itself.`, attribute);
    // the light of a filter step it does not draw, which is told where that step stands
    if (name === 'lightingColor') continue;
    if (name === 'pathLength' && !isMeasured(ctx, tag ?? '', node)) continue;
    if (name === 'visibility' && tag !== 'svg') {
      unseen = value;
      continue;
    }
    if (name === 'paintOrder' && t.isStringLiteral(value) && !attributeOf(node, 'ref') && /^(?:path|rect|circle|ellipse|line|polygon|polyline|text)$/.test(tag ?? '')) {
      const [fill, stroke] = [attributeOf(node, 'fill'), attributeOf(node, 'stroke')];
      // in one colour nobody sees which is over the other
      const isOneColour = fill && stroke && t.isStringLiteral(valueOfAttribute(fill)) && t.isNodesEquivalent(valueOfAttribute(fill), valueOfAttribute(stroke));
      if (/^\s*(?:stroke|markers\s+stroke)/.test(value.value) && !isOneColour) ctx.plan(node).wraps.push({ by: 'elements', name: 'StrokeFirst', from: 'helper:element-stroke', props: new Map() });
      continue;
    }
    if (name === 'spreadMethod' && (tag === 'linearGradient' || tag === 'radialGradient')) {
      if (t.isStringLiteral(value, { value: 'pad' })) continue;
      ctx.plan(node).host = { name: tag === 'linearGradient' ? 'LinearSpread' : 'RadialSpread', from: 'helper:element-gradient', form: 'module' };
    }
    if (name === 'dominantBaseline' && /^(?:text|tspan|textPath)$/.test(tag ?? '')) {
      const line = t.isStringLiteral(value) ? value.value : null;
      if (line === 'auto') continue;
      if (line !== null && LINES.test(line)) {
        set('alignmentBaseline', value);
        continue;
      }
    }
    const made = svgAttribute(tag ?? '', name);
    if ('name' in made) set(made.name, PAINTS.test(name) ? paintOf(view, value, scope) : sizeOf(name, value));
    else if (made.lost) ctx.report('native-svg', 'warning', `${name} is not read by react-native-svg: ${made.lost}.`, attribute);
  }
  if (unseen) {
    const own = out.props.get('opacity');
    const opacity = seenAs(unseen, own && own !== true ? own : null);
    if (opacity) out.props.set('opacity', opacity);
  }
  // code gives it one later; a browser draws nothing until then
  if (tag === 'path' && !attributeOf(node, 'd') && !hasSpread(node)) out.props.set('d', t.stringLiteral(''));
  if (tag !== 'svg') return out;
  new Translator(view, element, { name: 'Svg', from: 'react-native-svg', web: false, isText: false }, out).fingers();
  svgIsRead(view, element, read, out);
  return out;
}

/**
 * React Native's own View turns `aria-label` into what the phone reads; react-native-svg's does not, so an SVG gets the
 * phone's names. One without a name says nothing to a screen reader, as with `aria-hidden`.
 */
function svgIsRead(view: FileView, element: SourceElement, read: Partial<Record<'aria-label' | 'aria-hidden' | 'role', t.Expression>>, out: NativeAttributes): void {
  const label = read['aria-label'] ?? svgTitle(view, element);
  const rule = ARIA.get('aria-hidden');
  const hidden = read['aria-hidden'] && rule ? ariaValue(rule, read['aria-hidden'], isBoolean(view, read['aria-hidden'], element.scope) ? 'boolean' : 'maybe') : null;
  const isDecoration = t.isStringLiteral(read.role) && ['none', 'presentation'].includes(read.role.value);
  if (!label || isDecoration || t.isBooleanLiteral(hidden, { value: true })) return;
  const conditions: t.Expression[] = hidden && !t.isBooleanLiteral(hidden) ? [not(hidden)] : [];
  // a name that may be missing: nothing to stop at without it
  if (!t.isStringLiteral(label) && shownIn(view).of(label, element.scope).empty) conditions.push(not(not(t.cloneNode(t.isLogicalExpression(label, { operator: '||' }) ? label.left : label))));
  const [first, second] = conditions;
  out.props.set('accessible', !first ? true : second && !t.isNodesEquivalent(first, second) ? t.logicalExpression('&&', first, second) : first);
  access(view.ctx, element, 'role', read.role ?? t.stringLiteral('img'), out.props, element.node);
  out.props.set('accessibilityLabel', label);
  // how far a ring is drawn round, which is what it says: `aria-valuenow={progress}`
  const values = ['min', 'max', 'now', 'text'].flatMap((part) => {
    const attribute = attributeOf(element.node, `aria-value${part}`);
    const own = ARIA.get(`aria-value${part}`);
    return attribute && own ? [t.objectProperty(t.identifier(part), ariaValue(own, valueOfAttribute(attribute), 'maybe'))] : [];
  });
  if (values.length) out.props.set('accessibilityValue', t.objectExpression(values));
}

/** `visibility` of a shape as its opacity, which is what react-native-svg has for it; null where it stays what it is. */
function seenAs(value: t.Expression, opacity: t.Expression | null): t.Expression | null {
  const node = bare(value);
  const own = (): t.Expression => (opacity ? t.cloneNode(opacity) : t.identifier('undefined'));
  if (t.isStringLiteral(node)) return /^(?:hidden|collapse)$/.test(node.value) ? t.numericLiteral(0) : null;
  if (!t.isConditionalExpression(node)) return t.conditionalExpression(t.binaryExpression('===', value, t.stringLiteral('hidden')), t.numericLiteral(0), own());
  const [yes, no] = [seenAs(node.consequent, opacity), seenAs(node.alternate, opacity)];
  return yes || no ? t.conditionalExpression(node.test, yes ?? own(), no ?? own()) : null;
}

const PAINTS = /^(?:fill|stroke|color|(?:stop|flood)Color)$/;
/** A colour that only CSS knows. One that says `currentcolor` inside hangs on the text around it, which a shape is not told. */
const ONLY_CSS = /^\s*(?:(?:color-mix|okl(?:ab|ch)|lab|lch|color)\(|(?:rgb|hsl)a?\(\s*[\w.%-]+\s+[^\s,])(?!.*currentcolor)/i;

/** A colour as react-native-svg reads it: `stroke={lit ? `color-mix(in srgb, ${color} 55%, white)` : color}`. */
function paintOf(view: FileView, value: t.Expression, scope: Scope): t.Expression {
  const node = bare(value);
  if (t.isConditionalExpression(node)) return t.conditionalExpression(node.test, paintOf(view, node.consequent, scope), paintOf(view, node.alternate, scope));
  if (t.isLogicalExpression(node)) return t.logicalExpression(node.operator, node.operator === '&&' ? node.left : paintOf(view, node.left, scope), paintOf(view, node.right, scope));
  const said = t.isIdentifier(node) ? view.valueOf(node.name, scope) : node;
  const text = t.isStringLiteral(said) ? said.value : t.isTemplateLiteral(said) ? said.quasis.map((q) => q.value.cooked ?? '').join('0') : '';
  return ONLY_CSS.test(text) ? call(view.ctx.helper('look-css', 'cssColor'), value) : value;
}

/** `width="24"` stays; `1em` is the size of the text around, which is 16 unless the look pass knows better. */
function sizeOf(name: string, value: t.Expression): t.Expression {
  if (name !== 'width' && name !== 'height') return value;
  const em = t.isStringLiteral(value) ? /^(\d*\.?\d+)r?em$/.exec(value.value) : null;
  return em ? t.numericLiteral(Number(em[1]) * 16) : value;
}

function hiddenBy(value: t.Expression): t.Expression | true | null {
  if (t.isBooleanLiteral(value)) return value.value ? true : null;
  return t.isStringLiteral(value) ? true : value;
}

/** `{{ __html: markup }}` as the markup. */
function htmlOf(value: t.Expression): t.Expression {
  const node = bare(value);
  if (t.isObjectExpression(node)) {
    const held = node.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: '__html' }));
    if (held && t.isExpression(held.value)) return held.value;
  }
  return t.memberExpression(value, t.identifier('__html'));
}

/** A role as React Native has it, also on both sides of a condition; null when it is only known when it runs. */
function roleOf(value: t.Expression): t.Expression | null {
  const node = bare(value);
  if (t.isStringLiteral(node)) {
    const role = nativeRole(node.value);
    return role ? t.stringLiteral(role) : t.identifier('undefined');
  }
  if (t.isIdentifier(node, { name: 'undefined' })) return node;
  if (!t.isConditionalExpression(node)) return null;
  const [yes, no] = [roleOf(node.consequent), roleOf(node.alternate)];
  return yes && no ? t.conditionalExpression(node.test, yes, no) : null;
}

/** Names, roles and states: one web attribute as the prop a phone's screen readers take. */
function access(ctx: NativeContext, { view, scope }: Pick<SourceElement, 'view' | 'scope'>, name: string, value: t.Expression, props: Map<string, t.Expression | true>, at: t.Node): void {
  if (name === 'role') {
    if (!t.isStringLiteral(value)) return void props.set('role', roleOf(value) ?? call(ctx.helper('element-props', 'roleOf'), value));
    const role = nativeRole(value.value);
    if (role) props.set('role', t.stringLiteral(role));
    else ctx.report('native-role', 'info', `React Native has no role "${value.value}": a screen reader reads what is inside without it.`, at);
    return;
  }
  if (name === 'title') return void props.set('accessibilityHint', value);
  const rule = ARIA.get(name);
  if (rule) props.set(rule.prop, ariaValue(rule, value, isBoolean(view, value, scope) ? 'boolean' : 'maybe'));
}

function isBoolean(view: FileView, value: t.Expression, scope: Scope): boolean {
  const only = (type: t.TSType): boolean => (t.isTSUnionType(type) ? type.types.every(only) : t.isTSBooleanKeyword(type) || t.isTSUndefinedKeyword(type) || (t.isTSLiteralType(type) && t.isBooleanLiteral(type.literal)));
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, value.loc);
  return type ? only(type) : startsAsBoolean(value, scope);
}

/**
 * The same without a type checker, for what the code says by itself: `true`, `!open`, a comparison, a constant or a state that
 * starts as one of those (`useState(false)`), and a prop with such a default, unless its written type allows more.
 */
function startsAsBoolean(value: t.Node | null | undefined, scope: Scope): boolean {
  if (t.isBooleanLiteral(value) || t.isUnaryExpression(value, { operator: '!' })) return true;
  if (t.isBinaryExpression(value)) return /^(?:[<>]=?|[!=]==?)$/.test(value.operator);
  if (!t.isIdentifier(value)) return false;
  const bound = scope.getBinding(value.name);
  if (!bound) return false;
  const made = bound.path.node;
  if (t.isVariableDeclarator(made)) {
    const { id, init } = made;
    if (t.isIdentifier(id)) return bound.kind === 'const' && !id.typeAnnotation && startsAsBoolean(init, bound.scope);
    if (!t.isArrayPattern(id) || !t.isIdentifier(id.elements[0], { name: value.name }) || !t.isCallExpression(init)) return false;
    const isState = t.isIdentifier(init.callee, { name: 'useState' }) || (t.isMemberExpression(init.callee) && t.isIdentifier(init.callee.property, { name: 'useState' }));
    const [said] = init.typeParameters?.params ?? [];
    return isState && (said ? t.isTSBooleanKeyword(said) : startsAsBoolean(init.arguments[0], bound.scope));
  }
  const props = t.isAssignmentPattern(made) ? made.left : made;
  if (bound.kind !== 'param' || !t.isObjectPattern(props) || bound.constantViolations.length) return false;
  const prop = props.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && (p.value === bound.identifier || (t.isAssignmentPattern(p.value) && p.value.left === bound.identifier)));
  if (!prop || !t.isIdentifier(prop.key)) return false;
  if (t.isTSTypeAnnotation(props.typeAnnotation)) return t.isTSBooleanKeyword(writtenType(props.typeAnnotation.typeAnnotation, prop.key.name, bound.scope));
  return t.isAssignmentPattern(prop.value) && t.isBooleanLiteral(prop.value.right);
}

/** The type written for a prop, in the parameter itself or in a type of the same file. */
function writtenType(type: t.TSType, name: string, scope: Scope): t.TSType | null {
  const named = t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && !type.typeParameters ? type.typeName.name : null;
  const program = scope.getProgramParent().block;
  const all = named && t.isProgram(program) ? program.body.map((s) => (t.isExportNamedDeclaration(s) ? s.declaration : s)) : [];
  const found = all.find((s): s is t.TSInterfaceDeclaration | t.TSTypeAliasDeclaration => (t.isTSInterfaceDeclaration(s) || t.isTSTypeAliasDeclaration(s)) && s.id.name === named);
  const own = found ? (t.isTSInterfaceDeclaration(found) ? found.body.body : found.typeAnnotation) : type;
  const members = Array.isArray(own) ? own : t.isTSTypeLiteral(own) ? own.members : [];
  const member = members.find((m): m is t.TSPropertySignature => t.isTSPropertySignature(m) && t.isIdentifier(m.key, { name }));
  return member?.typeAnnotation?.typeAnnotation ?? null;
}

const HOVER = new Map([['onMouseEnter', 'enter'], ['onPointerEnter', 'enter'], ['onMouseOver', 'enter'], ['onPointerOver', 'enter'], ['onMouseLeave', 'leave'], ['onPointerLeave', 'leave'], ['onMouseOut', 'leave'], ['onPointerOut', 'leave']]);
/** Handlers of a finger, in the order a browser on a touch screen runs them, by the native event they come from. */
const TOUCHES: readonly [string, readonly [string, string, 'pointer' | 'touch'][]][] = [
  ['onTouchStart', [['onPointerDown', 'pointerdown', 'pointer'], ['onTouchStart', 'touchstart', 'touch'], ['onMouseDown', 'mousedown', 'pointer']]],
  ['onTouchMove', [['onPointerMove', 'pointermove', 'pointer'], ['onTouchMove', 'touchmove', 'touch'], ['onMouseMove', 'mousemove', 'pointer']]],
  ['onTouchEnd', [['onPointerUp', 'pointerup', 'pointer'], ['onTouchEnd', 'touchend', 'touch'], ['onMouseUp', 'mouseup', 'pointer']]],
  ['onTouchCancel', [['onPointerCancel', 'pointercancel', 'pointer'], ['onTouchCancel', 'touchcancel', 'touch']]],
];
const TOUCHED = new Set(TOUCHES.flatMap(([, from]) => from.map(([name]) => name)));
/** What a shape of an SVG has for them: it is pressed while a finger is on it. */
/** `#caf%C3%A9` */
function decoded(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

const SHAPE_PRESSES = new Map([
  ...['onPointerDown', 'onMouseDown', 'onTouchStart', 'onMouseEnter', 'onPointerEnter', 'onMouseOver', 'onPointerOver'].map((name): [string, string] => [name, 'onPressIn']),
  ...['onPointerUp', 'onMouseUp', 'onTouchEnd', 'onMouseLeave', 'onPointerLeave', 'onMouseOut', 'onPointerOut'].map((name): [string, string] => [name, 'onPressOut']),
]);

/** Roles of a box that a screen reader stops at as a whole: what is inside says nothing of its own. */
const ONE_THING = new Set(['button', 'checkbox', 'img', 'meter', 'option', 'progressbar', 'radio', 'scrollbar', 'slider', 'switch', 'tab']);
/** Roles whose words a browser reads out when they change, and how eagerly. */
const LIVE = new Map([['alert', 'assertive'], ['status', 'polite'], ['log', 'polite']]);

/** Turns the attributes of an element whose attributes are all written there into props of a React Native component. */
class Translator {
  private readonly node: t.JSXElement;
  private readonly scope: Scope;
  private readonly ctx: NativeContext;
  private readonly props: Map<string, t.Expression | true>;
  /** hover handlers that share their touches with other handlers */
  private hover: { enter: t.Expression | null; leave: t.Expression | null } = { enter: null, leave: null };

  constructor(
    private readonly view: FileView,
    private readonly element: SourceElement,
    private readonly host: Host,
    private readonly out: NativeAttributes,
  ) {
    this.node = element.node;
    this.scope = element.scope;
    this.ctx = view.ctx;
    this.props = out.props;
  }

  run(): void {
    this.ownRole();
    for (const attribute of this.node.openingElement.attributes) {
      if (!t.isJSXAttribute(attribute)) continue;
      const name = attributeName(attribute);
      if (!isAnimation(this.element, name)) this.one(name, valueOfAttribute(attribute), attribute);
    }
    this.presses();
    this.fingers();
    this.target();
    this.reading();
  }

  /** The handlers of a finger and of a mouse that stands for one. */
  fingers(): void {
    this.hovers();
    this.touches();
  }

  private value(name: string): t.Expression | null {
    const attribute = attributeOf(this.node, name);
    return attribute ? valueOfAttribute(attribute) : null;
  }

  /** What the element is by itself, unless it says otherwise. */
  private ownRole(): void {
    const { tag } = this.element;
    const role = tagRule(tag ?? '')?.role;
    if (role && !attributeOf(this.node, 'role')) this.props.set('role', t.stringLiteral(role));
    if (tag === 'section' && (attributeOf(this.node, 'aria-label') || attributeOf(this.node, 'aria-labelledby'))) this.props.set('role', t.stringLiteral('region'));
    if (tag === 'th' && textOfAttribute(this.node, 'scope') === 'row') this.props.set('role', t.stringLiteral('rowheader'));
  }

  private one(name: string, value: t.Expression, at: t.JSXAttribute): void {
    const { ctx, props } = this;
    if (name === 'onClickCapture' && this.isInnermost()) return;
    if (KEPT.has(name) || HOVER.has(name) || TOUCHED.has(name) || ['onClick', 'onDoubleClick', 'onContextMenu', 'href'].includes(name)) return;
    if (name === 'hidden') this.out.hidden = hiddenBy(value);
    else if (name === 'title' && !attributeOf(this.node, 'aria-label') && isNothing(this.words())) props.set('aria-label', value);
    else if (isDescription(name)) describe(this.view, this.element, name, value, 'accessibilityHint', this.out);
    else if (name === 'aria-labelledby') named(this.view, this.element, value, props);
    else if (name === 'aria-label' && attributeOf(this.node, 'aria-labelledby')) props.set(name, props.get(name) ?? value);
    else if (name === 'role' || name === 'title' || ARIA.has(name)) access(ctx, this.element, name, value, props, at);
    else if (name === 'disabled') this.disabled(value);
    else if (name === 'data-testid') props.set('testID', value);
    else if (name === 'lang') props.set('accessibilityLanguage', value);
    else if (name === 'id') props.set('id', value);
    else if (name === 'inert') this.inert(value);
    else if (name === 'onFocus' || name === 'onBlur') this.focus(name, value);
    else if (name === 'onScroll' && this.host.name === 'ScrollView') this.scroll(value);
    else if (this.host.name === 'Image' && ['src', 'srcSet', 'alt', 'width', 'height', 'crossOrigin', 'referrerPolicy', 'onLoad', 'onError'].includes(name)) this.image(name, value);
    else reportLost(this.view, this.element, at);
  }

  private words(): ReturnType<ReturnType<typeof shownIn>['children']> {
    const inside = shownIn(this.view).children(this.node, this.scope);
    return { ...inside, atom: false };
  }

  private disabled(value: t.Expression): void {
    if (this.host.name === 'Pressable' || this.host.isText) this.props.set('disabled', value);
    else this.props.set('aria-disabled', value);
  }

  private inert(value: t.Expression): void {
    const off = t.isBooleanLiteral(value, { value: true });
    this.props.set('aria-hidden', value);
    this.props.set('pointerEvents', off ? t.stringLiteral('none') : t.conditionalExpression(value, t.stringLiteral('none'), t.stringLiteral('auto')));
  }

  private focus(name: 'onFocus' | 'onBlur', value: t.Expression): void {
    const { plain } = handlerFacts(this.view, value, this.scope);
    this.props.set(name, plain ? value : call(this.ctx.helper('element-events', 'focus'), t.stringLiteral(name === 'onFocus' ? 'focus' : 'blur'), value));
  }

  private scroll(value: t.Expression): void {
    const { plain } = handlerFacts(this.view, value, this.scope);
    this.props.set('onScroll', plain ? value : call(this.ctx.helper('element-events', 'whenScrolled'), value)).set('scrollEventThrottle', t.numericLiteral(16));
  }

  private image(name: string, value: t.Expression): void {
    const size = (name === 'width' || name === 'height') && t.isStringLiteral(value) && /^\d+$/.test(value.value) ? t.numericLiteral(Number(value.value)) : value;
    this.props.set(name, size);
  }

  /** onClick, onDoubleClick and onContextMenu, and what the element does by itself when pressed. */
  private presses(): void {
    const { ctx, view, node, props } = this;
    const first = this.isInnermost() ? this.value('onClickCapture') : null;
    const own = this.value('onClick');
    const written = first && own ? call(ctx.helper('element-events', 'inTurn'), first, own) : (first ?? own);
    const double = this.value('onDoubleClick');
    const menu = this.value('onContextMenu');
    const nested = nestedPresses(ctx.conversion);
    const passesOn = nested.passOn.has(node);
    const hears = nested.hear.has(node);
    const helper = (name: string): string => ctx.helper('element-events', name);
    const does = this.default();
    const click = written && !passesOn && !hears ? withoutStops(written, !!does) : written;
    if (click && hears) {
      const ref = this.value('ref');
      this.out.takesRef = !!ref;
      this.out.spreads.push(call(helper('pressArea'), click, ref));
    } else if (double) props.set('onPress', call(helper('doublePress'), double, click));
    else if (does) props.set('onPress', click || passesOn ? call(helper('press'), click ?? t.nullLiteral(), does) : does);
    else if (click) props.set('onPress', handlerFacts(view, click, this.scope).plain && !passesOn ? click : call(helper('press'), click));
    else if (passesOn && this.host.name === 'Pressable') props.set('onPress', call(helper('press'), t.nullLiteral()));
    if (menu) props.set('onLongPress', call(helper('holdPress'), menu));
    // one element for a screen reader would hide the controls inside it
    if (this.host.name === 'Pressable' && nested.hold.has(node) && !hears && !['button', 'a'].includes(this.element.tag ?? '')) props.set('accessible', t.booleanLiteral(false));
  }

  /** Whether no press can be made on something inside: a handler that captures clicks then only runs before the element's own. */
  private isInnermost(): boolean {
    return /^(?:button|a)$/.test(this.element.tag ?? '');
  }

  /** What a link or a label does when nothing prevents it, as a function. */
  private default(): t.Expression | null {
    const { tag } = this.element;
    if (tag === 'a') {
      const href = this.value('href');
      if (!href) return null;
      this.props.set('role', t.stringLiteral('link'));
      const nowhere = t.isStringLiteral(href) && /^(?:#|javascript:|$)/.test(href.value);
      if (t.isStringLiteral(href) && /^#./.test(href.value)) return call(this.ctx.helper('element-jump', 'jumpTo'), t.stringLiteral(decoded(href.value.slice(1))));
      if (nowhere) return null;
      // `let match; while (match = next()) list.push(<a href={match[1]}>)`: by the time of a press the name holds something else
      return changesLater(href, this.scope) ? call(this.ctx.helper('element-link', 'opens'), href) : arrow(call(this.ctx.helper('element-link', 'openLink'), href));
    }
    if (tag !== 'label') return null;
    const target = this.value('htmlFor');
    return target ? call(this.ctx.helper('form-scope', 'pressLabel'), target) : null;
  }

  /** A finger has no hover. What an element does while the mouse is on it, it does while a finger is. */
  private hovers(): void {
    const found: Partial<Record<'enter' | 'leave', t.Expression>> = {};
    let at: t.Node | null = null;
    for (const [name, when] of HOVER) {
      const value = this.value(name);
      if (!value) continue;
      at ??= value;
      found[when as 'enter' | 'leave'] ??= value;
    }
    if (!at) return;
    this.ctx.report('native-hover', 'info', 'A phone has no hover: this runs while a finger is on the element.', at);
    const { enter = null, leave = null } = found;
    if (this.node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && TOUCHED.has(attributeName(a)))) this.hover = { enter, leave };
    else this.out.spreads.push(call(this.ctx.helper('element-pointer', 'whileTouched'), enter ?? t.nullLiteral(), leave));
  }

  private touches(): void {
    const { ctx, view, props, scope } = this;
    let captures = false;
    for (const [native, from] of TOUCHES) {
      const handlers = from.flatMap(([name, type, by]) => {
        const value = this.value(name);
        if (!value) return [];
        captures ||= /Down$|Move$|Start$/.test(name);
        return [handlerFacts(view, value, scope).plain ? value : call(ctx.helper('element-pointer', by), t.stringLiteral(type), value)];
      });
      const { enter, leave } = this.hover;
      // an element that asks whether a finger is on it has the two write that down
      const isAsked = questionsOf(ctx.conversion).touched.has(this.node);
      const hovered = (type: string, value: t.Expression): t.Expression => (!isAsked && handlerFacts(view, value, scope).plain ? value : call(ctx.helper('element-pointer', 'pointer'), t.stringLiteral(type), value));
      if (enter && native === 'onTouchStart') handlers.unshift(hovered('pointerenter', enter));
      if (leave && (native === 'onTouchEnd' || native === 'onTouchCancel')) handlers.push(hovered('pointerleave', leave));
      if (native === 'onTouchStart' && (this.host.name === 'View' || this.host.name === 'ScrollView' || this.host.name === 'Pressable') && boxesToLeave(ctx.conversion).has(this.node)) handlers.push(t.identifier(ctx.helper('form-leave', 'leaveField')));
      const [first] = handlers;
      if (first) props.set(native, handlers.length === 1 ? first : call(ctx.helper('element-pointer', 'each'), ...handlers));
    }
    // `touch-action: none` on an element that follows the finger, or one that captures the pointer: no scroll view around may
    // take the finger from it. On Android only the `true` of the grant says so.
    if (!captures || !(shownIn(view).factsOf(this.element).noTouchAction || (this.value('onPointerDown') && this.value('onPointerMove') && /\bsetPointerCapture\b/.test(ctx.code)))) return;
    if (this.host.name === 'Pressable') props.set('cancelable', t.booleanLiteral(false)).set('blockNativeResponder', true);
    else props.set('onStartShouldSetResponder', arrow(t.booleanLiteral(true))).set('onResponderGrant', arrow(t.booleanLiteral(true))).set('onResponderTerminationRequest', arrow(t.booleanLiteral(false)));
  }

  /** What a screen reader needs to be told on a phone: which box is one thing to stop at, and which has news to read out. */
  private reading(): void {
    const { props, ctx } = this;
    const role = props.get('role');
    const word = role !== true && t.isStringLiteral(role) ? role.value : '';
    if (this.host.name === 'View' && ONE_THING.has(word) && (word !== 'img' || props.has('aria-label'))) props.set('accessible', true);
    const implied = LIVE.get(word);
    if (implied && !props.has('aria-live')) props.set('aria-live', t.stringLiteral(implied));
    const live = props.get('aria-live');
    if (live === undefined || live === true || t.isStringLiteral(live, { value: 'off' }) || (this.host.name !== 'View' && !this.host.isText) || this.out.takesRef) return;
    const ref = this.value('ref');
    this.out.takesRef = !!ref;
    props.set('ref', call(ctx.helper('element-live', 'readOut'), live, ref));
  }

  /** A small icon button is hard to hit with a finger: its touch area grows to 44 points where nothing else is in the way. */
  private target(): void {
    if (this.host.name !== 'Pressable' || this.element.tag !== 'button') return;
    const { width, height } = shownIn(this.view).factsOf(this.element);
    if (width === null || height === null || width >= 44 || height >= 44 || width < 8 || height < 8) return;
    const [x, y] = [Math.floor((44 - width) / 2), Math.floor((44 - height) / 2)];
    const crowded = this.hasNeighbours();
    const sides = object(crowded ? [['top', t.numericLiteral(y)], ['bottom', t.numericLiteral(y)]] : [['top', t.numericLiteral(y)], ['bottom', t.numericLiteral(y)], ['left', t.numericLiteral(x)], ['right', t.numericLiteral(x)]]);
    this.props.set('hitSlop', !crowded && x === y ? t.numericLiteral(x) : sides);
  }

  /** Whether another control stands beside it, whose touches a wider area would take. */
  private hasNeighbours(): boolean {
    const around = this.view.parentOf(this.element);
    if (!around) return false;
    const listed = this.element.path.findParent((p) => p.isJSXElement() || p.isCallExpression());
    if (listed?.isCallExpression()) return true;
    return this.view.elements.some((e) => e.node !== this.node && this.view.parentOf(e) === around && (e.tag === null || ['button', 'a', 'input'].includes(e.tag)));
  }
}
