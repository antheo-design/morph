import * as t from '@babel/types';
import { asWrite } from '../../form/names.js';
import type { At, FormAttr, FormComponent, FormEvent, FormMotion, FormNode, FormStep, FormUnit, Unread } from '../../form/types.js';
import { walkComponent, walkUnit } from '../../form/walk.js';
import { attributeName, domEvent } from '../../readers/react/attributes.js';
import { isMotionProp } from '../../readers/react/motion.js';
import { knownPackage } from '../libraries.js';
import { drawing, ends, isLook, NAMED, withoutLook } from './page.js';
import { helperFile, librariesOf, MAKES_MOVING, type Meaning, NATIVE_EVENTS, partOf, PRESSES, RENAMED, SAME_COMPONENT, TAKES_ATTRIBUTES } from './parts.js';
import { eachMarkup, pressesReach } from './press.js';
import { besideParts, type ComponentNode, type LeftOut, part, reduceComponent } from './reduce.js';
import { drawingOf } from './sketch.js';
import { PAGE_EVENT, withoutWraps } from './wraps.js';

/**
 * A React Native file in the words both sides share. `web`: the names the React component of the same name declares.
 * `unpaint` takes out the looks that stand in attributes, before what only they read is looked for.
 */
export function nativeSide(unit: FormUnit, left: LeftOut, web: (component: string) => ReadonlySet<string>, unpaint: (own: FormComponent) => void): FormUnit {
  const parts = new Parts(unit);
  const unread: Unread[] = [];
  const change = (node: FormNode): FormNode => (node.kind === 'component' ? parts.read(node, left, unread) : node);
  for (const c of unit.components) {
    withoutPlaces(c, parts);
    withoutWraps(c, (name) => parts.helperOf(name));
  }
  for (const c of unit.components) pressesReach(c, { handler: (n) => parts.pressed(n), hears: (n) => parts.hears(n), lets: (h) => parts.letsThrough(h) });
  for (const c of unit.components) {
    rows(c, parts);
    withoutOwnLooks(c, web(c.name));
  }
  const components = unit.components.map((c) => {
    const reduced = besideParts(reduceComponent(c, change));
    unpaint(reduced);
    return withoutLooks(reduced, web(c.name), parts);
  });
  return { ...unit, components, unread: [...unit.unread, ...unread] };
}

/** What a field of React Native is asked to type by its keyboard, and to hide: `type="email"`, `type="password"`. */
function typeAsked(props: readonly FormAttr[]): string | null {
  const of = (name: string): FormAttr['value'] | undefined => props.find((p) => p.name === name)?.value;
  const [mode, secret] = [of('inputMode'), of('secureTextEntry')];
  if (secret === true || t.isBooleanLiteral(secret as t.Node, { value: true })) return 'password';
  return t.isStringLiteral(mode as t.Node) && /^(?:search|tel|email|url)$/.test((mode as t.StringLiteral).value) ? (mode as t.StringLiteral).value : null;
}

/** `onChangeText={setName}` is given the text itself: `(event) => setName(event.target.value)`. */
function ofTyped(handler: t.Expression): t.Expression {
  const event = t.identifier('event');
  return t.arrowFunctionExpression([event], t.callExpression(handler, [t.memberExpression(t.memberExpression(t.cloneNode(event), t.identifier('target')), t.identifier('value'))]));
}

/** A helper that is a row makes an item of each run of words by itself, without the white space at its ends. */
function rows(own: FormComponent, parts: Parts): void {
  eachMarkup(own, (n) => {
    if (n.kind !== 'component' || !parts.isHelper(n.name) || !n.props.some((p) => p.name === 'row' && p.value === true)) return;
    for (const slot of n.slots) if (slot.name === 'children') slot.children = ends(slot.children);
  });
}

/**
 * `props.className` is read where a page hands all of `props` on: a phone looks the class up, and joins the style. What a
 * component is given for its looks is no more compared than the looks it has, so it stays among the props nobody names.
 */
function withoutOwnLooks(own: FormComponent, web: ReadonlySet<string>): void {
  const { rest } = own;
  const looks = new Set(own.props.flatMap((p) => (isLook(p.name) && !web.has(p.name) ? [p.name] : [])));
  if (rest === null || !looks.size) return;
  own.props = own.props.filter((p) => !looks.has(p.name));
  const isLookOf = (p: t.Node): boolean => t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key) && looks.has(p.key.name);
  eachMarkup(own, (n) => {
    if (n.kind !== 'component' && n.kind !== 'element') return;
    for (const p of n.kind === 'component' ? n.props : n.attrs) {
      if (p.name !== '...' || p.value === true || !t.isObjectExpression(p.value)) continue;
      const left = p.value.properties.filter((one) => !isLookOf(one));
      const [only, ...others] = left;
      if (left.length < p.value.properties.length) p.value = !others.length && t.isSpreadElement(only) ? only.argument : { ...p.value, properties: left };
    }
  });
}

/** `ref={place.ref(own)}` tells a hook of the looks which element it is asked about, and hands the element on to its own ref. */
function withoutPlaces(own: FormComponent, parts: Parts): void {
  const places = new Set(own.steps.flatMap((s) => (s.kind === 'hook' && t.isIdentifier(s.call.callee) && (parts.helper(s.call.callee.name, 'usePlace') || parts.helper(s.call.callee.name, 'useHand')) ? s.names : [])));
  eachMarkup(own, (n) => {
    // `<AtPlace>{(place) => …}</AtPlace>` asks where there is no room for a hook
    if (n.kind === 'component' && (parts.helper(n.name, 'AtPlace') || parts.helper(n.name, 'Handed'))) for (const slot of n.slots) for (const name of slot.args) places.add(name);
    if (n.kind !== 'component' && n.kind !== 'element') return;
    // `ref={cell}` marks a box that lays out what stands in the element around it
    if (t.isIdentifier(n.ref) && parts.helper(n.ref.name, 'cell')) n.ref = null;
    const drawing = t.isCallExpression(n.ref) && t.isIdentifier(n.ref.callee) && parts.helper(n.ref.callee.name, 'svgView') ? n.ref : null;
    const asked = drawing ? drawing.arguments[0] : n.ref;
    // `ref={hand.ref}`: an element without a ref of its own, held for what code writes to it
    if (!drawing && t.isMemberExpression(asked) && t.isIdentifier(asked.object) && places.has(asked.object.name) && t.isIdentifier(asked.property, { name: 'ref' })) return void (n.ref = null);
    if (!t.isCallExpression(asked) || !t.isMemberExpression(asked.callee)) return;
    const { object, property } = asked.callee;
    const [other] = asked.arguments;
    if (!t.isIdentifier(object) || !places.has(object.name) || !t.isIdentifier(property) || !/^ref(?:With)?$/.test(property.name)) return;
    n.ref = !t.isExpression(other) ? null : drawing ? { ...drawing, arguments: [other] } : other;
  });
}

/** The parts of a file, by the names it knows them by. */
class Parts {
  /** `View` is what a helper is that is told nothing else */
  private readonly named = new Map<string, Meaning>([['View', partOf('react-native', 'View')!]]);
  private readonly helpers = new Map<string, { file: string; imported: string }>();
  private readonly icons = new Set<string>();
  /** `Animated` of Reanimated, whose members are React Native's parts */
  private readonly animated = new Set<string>();
  /** a Label of the helpers gives the field it belongs to its name when it runs */
  private readonly hasLabels: boolean;

  constructor(unit: FormUnit) {
    this.hasLabels = unit.imports.some((i) => helperFile(i.from) === 'form-label');
    for (const i of unit.imports) {
      const meaning = partOf(i.from, i.imported);
      if (meaning) this.named.set(i.local, meaning);
      const file = helperFile(i.from) ?? (i.from.startsWith('react-native') ? i.from : null);
      if (file) this.helpers.set(i.local, { file, imported: i.imported });
      if (i.from === 'react-native-reanimated' && i.imported === 'default') this.animated.add(i.local);
      if (knownPackage(i.from, i.imported)?.family === 'lucide') this.icons.add(i.local);
    }
    for (const s of unit.module) {
      const made = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (!t.isVariableDeclaration(made)) continue;
      for (const d of made.declarations) if (t.isIdentifier(d.id) && t.isCallExpression(d.init)) this.moving(d.id.name, d.init);
    }
  }

  /** `const MovingButton = createMoving(Button)` is the button itself, which can move. */
  private moving(name: string, call: t.CallExpression): void {
    const { callee, arguments: [host] } = call;
    const from = t.isIdentifier(callee) ? this.helpers.get(callee.name) : null;
    const wraps = from ? MAKES_MOVING[from.file]?.has(from.imported) || (from.file === 'react-native-reanimated' && from.imported === 'createAnimatedComponent') : t.isMemberExpression(callee) && t.isIdentifier(callee.object) && this.animated.has(callee.object.name) && t.isIdentifier(callee.property, { name: 'createAnimatedComponent' });
    if (!wraps || !t.isIdentifier(host)) return;
    const meaning = this.named.get(host.name);
    if (meaning) this.named.set(name, meaning);
    if (this.icons.has(host.name)) this.icons.add(name);
  }

  helperOf(name: string): { file: string; imported: string } | null {
    return this.helpers.get(name) ?? null;
  }

  isHelper(name: string): boolean {
    return this.helpers.has(name);
  }

  helper(name: string, imported: string): boolean {
    return this.helpers.get(name)?.imported === imported;
  }

  private meaning(name: string): Meaning | null {
    const [root, member] = name.split('.');
    if (member !== undefined && this.animated.has(root!)) return partOf('react-native', member);
    return this.named.get(name) ?? null;
  }

  /** Whether an event of a part never happens: a View has no `onPress`, and takes one without a word. */
  private isDeafTo(part: string, event: string): boolean {
    const meaning = this.meaning(part);
    return PRESSES.has(event) && meaning !== null && 'deaf' in meaning && meaning.deaf === true;
  }

  read(node: ComponentNode, left: LeftOut, unread: Unread[]): FormNode {
    const meaning = this.meaning(node.name);
    if (!meaning) {
      const helper = this.helpers.get(node.name.split('.')[0]!);
      if (helper && !this.icons.has(node.name) && !SAME_COMPONENT.test(helper.file)) unread.push({ code: 'native-part', message: `<${node.name}> has no counterpart in the checker's list of native parts, so what it shows was not compared.`, at: node.at });
      return withoutLook(node, node.picks !== null || this.icons.has(node.name), helper && librariesOf(helper.file).length ? LOOKS_OF_LIBRARY : undefined);
    }
    const children = node.slots.find((s) => s.name === 'children' && !s.args.length)?.children ?? [];
    switch (meaning.kind) {
      case 'as':
        return this.shownAs(node, left, unread);
      case 'nothing':
        return { kind: 'group', children: [], at: node.at };
      case 'sketch':
        return this.sketched(node, left, unread);
      case 'html': {
        const html = node.props.find((p) => p.name === 'html')?.value;
        if (!html || html === true) break;
        const { attrs, ...given } = this.given({ ...node, props: node.props.filter((p) => p.name !== 'html' && p.name !== 'css') }, 'div', left);
        return part({ tag: null, role: null, attrs, ...given, children: [{ kind: 'html', value: html, at: node.at }], at: node.at }, { ...left, attributes: new Set() });
      }
      case 'presence':
        return { kind: 'presence', attrs: node.props, children, at: node.at };
    }
    if (meaning.kind === 'html') return node;
    const tag = meaning.kind === 'box' ? null : meaning.kind === 'element' && node.props.some((p) => p.name === 'multiline') ? 'textarea' : meaning.tag;
    const kind = meaning.kind === 'element' ? meaning.is?.type : undefined;
    const given = this.given(node, tag ?? 'div', left, kind);
    if (meaning.kind === 'drawing') return drawing({ kind: 'element', tag: meaning.tag, ...given, children, at: node.at }, left);
    // a phone's field shows what it is given, as React's does: the platform puts it back after each edit
    const is: FormAttr[] = [...Object.entries(meaning.is ?? {}).map(([name, value]) => ({ name, value: t.stringLiteral(value), at: node.at })), ...(tag ? [{ name: '$controlled', value: true as const, at: node.at }] : [])];
    const moved = <T extends { after?: number }>(e: T): T => ({ ...e, after: (e.after ?? 0) + is.length });
    // what others see of it by itself belongs to the platform, which the component says nothing about
    const aside: LeftOut = { ...left, attributes: new Set() };
    const made = part({ tag, role: meaning.kind === 'box' ? (meaning.role ?? (meaning.link && given.attrs.some((a) => a.name === 'href') ? 'link' : null)) : null, ...given, attrs: [...is, ...given.attrs], events: given.events.map(moved), motion: given.motion && { props: given.motion.props.map(moved) }, children, at: node.at }, aside);
    for (const why of ['hover', 'keys', 'drop'] as const) left[why] ||= aside[why];
    return made;
  }

  /** `<Sketch svg="<svg>…</svg>" />` shows the drawing in its text. */
  private sketched(node: ComponentNode, left: LeftOut, unread: Unread[]): FormNode {
    const text = node.props.find((p) => p.name === 'svg')?.value;
    const svg = text && text !== true ? drawingOf(text, node.at) : null;
    if (!svg) {
      unread.push({ code: 'native-drawing', message: 'The text of this drawing could not be read as SVG, so what it shows was not compared.', at: node.at });
      return { kind: 'group', children: [], at: node.at };
    }
    const { attrs, ...given } = this.given({ ...node, props: node.props.filter((p) => p.name !== 'svg') }, 'svg', left);
    const reduced = (n: FormNode): FormNode => (n.kind === 'element' ? drawing({ ...n, children: n.children.map(reduced) }, left) : n.kind === 'when' ? { ...n, branches: n.branches.map((b) => ({ ...b, children: b.children.map(reduced) })) } : n);
    return drawing({ ...svg, ...given, attrs: [...svg.attrs, ...attrs.filter((a) => a.name !== NAMED)], children: svg.children.map(reduced) }, left);
  }

  /** What a native part is given, in the words of a page. */
  private given(node: ComponentNode, tag: string, left: LeftOut, kind?: string): { attrs: FormAttr[]; events: FormEvent[]; ref: t.Expression | null; motion: FormMotion | null } {
    const attrs: FormAttr[] = [];
    const events: FormEvent[] = [];
    const motion: FormMotion['props'] = [];
    const place: number[] = [];
    let ref = node.ref;
    const type = (): FormAttr['value'] | undefined => (kind ? t.stringLiteral(kind) : attrs.find((a) => a.name === 'type')?.value);
    /** an attribute under the name a page has for it, or the React name of a prop */
    const one = (name: string, value: FormAttr['value'], at: At, isWeb: boolean): void => {
      if (!OWN_EVENTS.test(name) && isMotionProp(name)) motion.push({ name, value: value === true ? t.booleanLiteral(true) : value, after: attrs.length, at });
      else if (/^on[A-Z]/.test(name) && value !== true) {
        const e: FormEvent = { name, handler: value, capture: false, passive: false, first: [], after: attrs.length, at };
        const made = isWeb ? [{ ...e, ...domEvent(name, tag, type()) }] : this.event(e, tag, type());
        events.push(...made);
      } else if (isWeb ? name !== 'children' && !isLook(name) : !LOOKS.has(name) && !isLook(name)) attrs.push(attribute({ name, value, at }, tag));
    };
    const spread = (p: FormAttr): void => {
      const call = p.value !== true && t.isCallExpression(p.value) && t.isIdentifier(p.value.callee) ? p.value : null;
      const helper = call && this.helpers.get((call.callee as t.Identifier).name)?.imported;
      const [first, second] = call?.arguments ?? [];
      if (helper === 'whileTouched') left.hover = true;
      else if (helper === 'pressArea' && t.isExpression(first)) {
        events.push({ name: 'click', handler: first, capture: false, passive: false, first: [], after: attrs.length, at: p.at });
        if (t.isExpression(second)) ref = second;
      } else if (helper && TAKES_ATTRIBUTES.has(helper) && t.isExpression(first)) {
        if (helper === 'linkProps') attrs.push({ name: 'role', value: t.stringLiteral('link'), at: p.at });
        if (!t.isObjectExpression(first)) attrs.push({ ...p, value: first });
        else for (const m of first.properties) {
          if (t.isSpreadElement(m)) attrs.push({ ...p, value: m.argument });
          else if (t.isObjectProperty(m) && !m.computed && t.isExpression(m.value) && (t.isIdentifier(m.key) || t.isStringLiteral(m.key))) one(t.isIdentifier(m.key) ? m.key.name : m.key.value, m.value, p.at, true);
          else attrs.push({ ...p, value: t.objectExpression([m]) });
        }
      } else attrs.push(p);
    };
    for (const p of node.props) {
      place.push(attrs.length);
      if (p.name === '...') spread(p);
      else one(p.name, p.value, p.at, false);
    }
    place.push(attrs.length);
    const at = (after: number | undefined): number => place[after ?? 0] ?? 0;
    for (const m of node.motion?.props ?? []) motion.push({ ...m, after: at(m.after) });
    for (const e of node.events) {
      if (e.name.startsWith(PAGE_EVENT)) events.push({ ...e, name: e.name.slice(PAGE_EVENT.length), after: at(e.after) });
      else if (!OWN_EVENTS.test(e.name) && isMotionProp(e.name)) motion.push({ name: e.name, value: e.handler, after: at(e.after), at: e.at });
      else if (!this.isDeafTo(node.name, e.name)) for (const made of this.event(e, tag, type())) {
        // a press on the words of a label goes to the field they belong to
        if (made.name === LABEL) attrs.push({ name: 'for', value: made.handler, at: made.at });
        if (made.name === LABEL) continue;
        const link = made.name === 'click' ? this.address(made.handler) : null;
        if (link) attrs.push({ name: 'href', value: link.href, at: node.at });
        if (!link || link.rest) events.push({ ...made, handler: link?.rest ?? made.handler, after: at(e.after) });
      }
    }
    if (t.isCallExpression(ref) && t.isIdentifier(ref.callee)) {
      // `hearPresses(handler, ref)`, `readOut('polite', ref)`, `svgView(ref)`: the ref is what is left of it
      const name = this.helpers.get(ref.callee.name)?.imported;
      const [first, second] = ref.arguments;
      const live = name === 'readOut' && t.isExpression(first) ? first : null;
      if (live) attrs.push({ name: 'aria-live', value: live, at: node.at });
      if (name === 'hearPresses' && t.isExpression(first) && !events.some((e) => e.name === 'click')) events.push({ name: 'click', handler: first, capture: false, passive: false, first: [], after: attrs.length, at: node.at });
      if (name) ref = t.isExpression(name === 'svgView' ? first : second) ? ((name === 'svgView' ? first : second) as t.Expression) : null;
    }
    // a helper that is a field takes the type itself
    const asked = tag === 'input' && !this.helpers.get(node.name)?.file.startsWith('form-') && !attrs.some((a) => a.name === 'type') ? typeAsked(node.props) : null;
    if (asked) attrs.push({ name: 'type', value: t.stringLiteral(asked), at: node.at });
    // the name a screen reader says, where a page has it from a label beside the part
    if (this.hasLabels || attrs.some((a) => a.name === 'aria-label' || a.name === 'aria-labelledby')) attrs.push({ name: NAMED, value: true, at: node.at });
    return { attrs, events: events.sort((x, y) => (x.after ?? 0) - (y.after ?? 0)), ref, motion: motion.length ? { props: motion } : null };
  }

  /** `<MovingSvg as={Check} size={16} />` shows the icon it is given. */
  private shownAs(node: ComponentNode, left: LeftOut, unread: Unread[]): FormNode {
    const given = (name: string): FormAttr['value'] | undefined => node.props.find((p) => p.name === name)?.value;
    const outer = given('as');
    // `<MovingSvg as={ScopedIcon} icon={Svg}>`: the one that moves shows one that takes its colour from around it
    const inner = t.isIdentifier(outer as t.Node) && this.helper((outer as t.Identifier).name, 'ScopedIcon') ? given('icon') : undefined;
    const as = inner ?? outer;
    const rest = { ...node, props: node.props.filter((p) => p.name !== 'as' && !(inner && p.name === 'icon') && !LOOKS.has(p.name)) };
    if (!t.isIdentifier(as as t.Node)) return withoutLook(rest, true);
    const shown = { ...rest, name: (as as t.Identifier).name };
    return this.meaning(shown.name) ? this.read(shown, left, unread) : withoutLook(shown, true);
  }

  /** Whether a press goes on to the parts around the one it is on: only what is wrapped in `press(…)` passes it up. */
  letsThrough(handler: t.Expression): boolean {
    return t.isCallExpression(handler) && t.isIdentifier(handler.callee) && ['press', 'doublePress', 'holdPress'].includes(this.helpers.get(handler.callee.name)?.imported ?? '');
  }

  /** What a part does with a press, as it is written. */
  pressed(n: FormNode): t.Expression | null {
    if (n.kind !== 'component') return null;
    return n.events.find((e) => (e.name === 'onPress' || e.name === 'onClick') && !this.isDeafTo(n.name, e.name))?.handler ?? this.area(n);
  }

  private area(n: ComponentNode): t.Expression | null {
    for (const p of n.props) if (p.name === '...' && p.value !== true && t.isCallExpression(p.value) && t.isIdentifier(p.value.callee) && this.helper(p.value.callee.name, 'pressArea')) return p.value;
    return null;
  }

  /** Whether a part hears the presses on what is inside it. */
  hears(n: FormNode): boolean {
    if (n.kind !== 'component') return false;
    return this.area(n) !== null || (t.isCallExpression(n.ref) && t.isIdentifier(n.ref.callee) && this.helper(n.ref.callee.name, 'hearPresses'));
  }

  private event(e: FormEvent, tag: string, type: FormAttr['value'] | undefined): FormEvent[] {
    if (OWN_EVENTS.test(e.name)) return [];
    const { handler } = e;
    // a press beside a field takes the focus from it, which a browser does by itself
    if (t.isIdentifier(handler) && this.helper(handler.name, 'leaveField')) return [];
    if (e.name === 'onChangeText') return [{ ...e, name: 'input', capture: false, passive: false, handler: ofTyped(handler) }];
    const call = t.isCallExpression(handler) && t.isIdentifier(handler.callee) ? handler : null;
    const helper = call && this.helpers.get((call.callee as t.Identifier).name)?.imported;
    const plain = { ...e, capture: false, passive: false };
    const as = (name: string, node: unknown): FormEvent[] => (t.isExpression(node as t.Node) && !t.isNullLiteral(node as t.Node) ? [{ ...plain, name, handler: node as t.Expression }] : []);
    const named = NATIVE_EVENTS[e.name];
    if (call && helper) {
      const [first, second] = call.arguments;
      const said = t.isStringLiteral(first) ? first.value : null;
      switch (helper) {
        // `pointer('pointerdown', onPointerDown)` hears a finger as the page heard the pointer
        case 'pointer':
        case 'touch':
          return said ? as(said, second) : [];
        case 'focus':
          return said ? as(said === 'focus' ? 'focusin' : 'focusout', second) : [];
        // a touch stands for a pointer, a mouse and a finger event at once
        case 'each':
          return call.arguments.flatMap((a) => (t.isExpression(a) ? this.event({ ...e, handler: a }, tag, type) : []));
        // the first is the part's own; the others belong to the parts around it
        case 'upward':
          return t.isExpression(first) ? this.event({ ...e, handler: first }, tag, type) : [];
        case 'press':
          return this.opens(second, this.clicks(first).flatMap(({ handler: h, capture }) => as('click', h).map((x) => ({ ...x, capture }))), e);
        case 'whenScrolled':
          return as('scroll', first);
        case 'holdPress':
          return as('contextmenu', first);
        case 'doublePress':
          return [...as('click', second), ...as('dblclick', first)];
        case 'pressLabel':
          return e.name === 'onPress' ? as(LABEL, first) : [];
      }
    }
    return [named ? { ...plain, name: named } : { ...e, ...domEvent(e.name, tag, type) }];
  }

  /** `inTurn(first, then)`: what hears a press on its way in, and what hears it on its way out. */
  private clicks(handler: unknown): { handler: unknown; capture: boolean }[] {
    if (!t.isCallExpression(handler as t.Node)) return [{ handler, capture: false }];
    const { callee, arguments: [first, then] } = handler as t.CallExpression;
    return t.isIdentifier(callee) && this.helper(callee.name, 'inTurn') ? [{ handler: first, capture: true }, { handler: then, capture: false }] : [{ handler, capture: false }];
  }

  /** `press(onClick, () => openLink(href))`: what the element itself does after its handler, as a browser follows a link. */
  private opens(afterwards: t.Node | undefined, own: FormEvent[], e: FormEvent): FormEvent[] {
    if (!t.isExpression(afterwards)) return own;
    return [...own, { ...e, name: 'click', handler: afterwards, capture: false, passive: false }];
  }

  /** The address a press opens, and what else the press does; null for a press that opens nothing. */
  private address(handler: t.Expression): { href: t.Expression; rest: t.Expression | null } | null {
    // `jumpTo('prices')`: a link to a place on the page itself
    if (t.isCallExpression(handler) && t.isIdentifier(handler.callee) && this.helper(handler.callee.name, 'jumpTo')) {
      const [to] = handler.arguments;
      return t.isStringLiteral(to) ? { href: t.stringLiteral(`#${to.value}`), rest: null } : null;
    }
    if (!t.isArrowFunctionExpression(handler) && !t.isFunctionExpression(handler)) return null;
    const opened = (n: t.Node): t.Expression | null => {
      const call = t.isExpressionStatement(n) ? n.expression : n;
      const inner = t.isUnaryExpression(call, { operator: 'void' }) || t.isAwaitExpression(call) ? call.argument : call;
      if (!t.isCallExpression(inner) || !t.isIdentifier(inner.callee) || !this.helper(inner.callee.name, 'openLink')) return null;
      const [to] = inner.arguments;
      return t.isExpression(to) ? to : null;
    };
    if (!t.isBlockStatement(handler.body)) {
      const href = opened(handler.body);
      return href && { href, rest: null };
    }
    // the browser follows a link last, after what the page's own handler did
    const last = handler.body.body.at(-1);
    const href = last ? opened(last) : null;
    if (!href) return null;
    const body = handler.body.body.slice(0, -1);
    return { href, rest: body.length ? { ...handler, body: { ...handler.body, body } } : null };
  }
}

/** Props that only say how a native part looks, or that tell the platform how to treat it. */
/** What only a part for a phone is told about its looks: its placeholder has no style, `moving` draws what moves, and `gap` is how far it stands from its button. */
const LOOKS_OF_LIBRARY: ReadonlySet<string> = new Set(['moving', 'gap', 'placeholderTextColor', 'numberOfLines', 'ellipsizeMode']);
const LOOKS = new Set(
  ('style textStyle contentContainerStyle row bare cover as size color placeholderTextColor numberOfLines ellipsizeMode adjustsFontSizeToFit hitSlop pressRetentionOffset accessible importantForAccessibility ' +
    'accessibilityElementsHidden accessibilityHint aria-description pointerEvents multiline resizeMode contentFit horizontal showsHorizontalScrollIndicator showsVerticalScrollIndicator nestedScrollEnabled keyboardShouldPersistTaps ' +
    'cursorColor selectionColor underlineColorAndroid android_ripple collapsable focusable tabIndex columns').split(' '),
);

/** Stands for `pressLabel(id)` until it is written as the `for` of a label. */
const LABEL = '$label';

/** Events that native parts have for themselves. */
const OWN_EVENTS = /^on(Checked|Layout|Responder\w+|(Start|Move)ShouldSetResponder(Capture)?|ContentSizeChange|Pressed)$/;

function attribute(p: FormAttr, tag: string): FormAttr {
  const name = attributeName(p.name, tag);
  // a drawing keeps the case of its attributes
  return { ...p, name: RENAMED[name.toLowerCase()] ?? name };
}

/**
 * CSS knows by itself whether something inside has the focus or a box is ticked; a phone's file keeps that in state of its
 * own. State that nothing but the looks reads is no state of the component, so it goes, with what writes it.
 */
function withoutLooks(own: FormComponent, web: ReadonlySet<string>, parts: Parts): FormComponent {
  const read = namesRead(own);
  const cells = new Set(own.steps.flatMap((s) => (s.kind === 'cell' && !read.has(s.name) && !web.has(s.name) ? [s.name] : [])));
  const isOfPhone = (s: FormStep): s is Extract<FormStep, { kind: 'hook' }> => s.kind === 'hook' && t.isIdentifier(s.call.callee) && parts.isHelper(s.call.callee.name);
  const asked = new Set(own.steps.flatMap((s) => (isOfPhone(s) ? s.names : [])));
  const gone = new Set(cells);
  const made: FormComponent = { ...own, steps: own.steps.filter((s) => s.kind !== 'cell' || !cells.has(s.name)) };
  // one may be there for another one: `const scheme = useColorScheme(); const dark = scheme === 'dark';`
  for (let before = -1; before !== made.steps.length; ) {
    before = made.steps.length;
    const still = namesRead(made);
    made.steps = made.steps.filter((s) => {
      const names = isOfPhone(s) ? s.names : s.kind === 'derived' && !web.has(s.name) && asksThePhone(s.value, parts, asked) ? [s.name] : null;
      if (!names || names.some((n) => still.has(n))) return true;
      for (const n of names) gone.add(n);
      return false;
    });
  }
  made.names = new Map([...own.names].filter(([n]) => !gone.has(n)));
  if (!cells.size) return made;
  const ofLooks = (n: t.Node | null | undefined): boolean => cells.has(asWrite(t.isExpressionStatement(n) ? n.expression : n)?.cell ?? '');
  walkComponent(made, {
    enter(n) {
      if (t.isBlockStatement(n)) n.body = n.body.filter((s) => !ofLooks(s));
      if (t.isArrowFunctionExpression(n) && ofLooks(n.body)) n.body = t.blockStatement([]);
    },
    node(n) {
      if (n.kind === 'element' || n.kind === 'component') n.events = n.events.filter((e) => !(t.isArrowFunctionExpression(e.handler) && (ofLooks(e.handler.body) || (t.isBlockStatement(e.handler.body) && e.handler.body.body.length > 0 && e.handler.body.body.every(ofLooks)))));
    },
  });
  return made;
}

/** The names a component reads; writing a cell does not read it. */
function namesRead(own: FormComponent): Set<string> {
  const read = new Set<string>();
  walkComponent(own, {
    enter(n, place) {
      const write = asWrite(place.parent);
      if (write && place.key === 'arguments' && t.isIdentifier(n, { name: write.cell }) && (place.parent as t.CallExpression).arguments[0] === n) return false;
      return undefined;
    },
    name(n, place) {
      if (place.role !== 'declare') read.add(n.name);
    },
  });
  return read;
}

/** Whether a value is worked out with nothing but what a phone says of itself. */
function asksThePhone(value: t.Node, parts: Parts, asked: ReadonlySet<string>): boolean {
  let [asks, more] = [false, false];
  t.traverseFast(value, (n) => {
    if (t.isIdentifier(n) && asked.has(n.name)) asks = true;
    if (t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n)) more = true;
    if (!t.isCallExpression(n) && !t.isOptionalCallExpression(n)) return;
    if (t.isIdentifier(n.callee) && parts.isHelper(n.callee.name)) asks = true;
    else more = true;
  });
  return asks && !more;
}

/** The objects a phone's file listens on, which stand for the page's window and document. */
export const EVENT_SOURCES: ReadonlySet<string> = new Set(['keyEvents', 'watchedKeyEvents', 'pressEvents', 'windowEvents', 'scrollEvents', 'networkEvents', 'appEvents', 'unheardEvents', 'customEvents']);

/** Helpers that go by the browser's own name, or by a member of one of its objects. */
const BROWSER: Record<string, string> = { geolocation: 'navigator', share: 'navigator', vibrate: 'navigator', randomUUID: 'crypto' };
/** Calls on a module of Expo that do what a call on the browser's own object does. */
const MODULES: Record<string, Record<string, [string, string]>> = { 'expo-clipboard': { setStringAsync: ['clipboard', 'writeText'], getStringAsync: ['clipboard', 'readText'] } };
/** Helpers under the name the browser has for them. */
export const SAME_NAME: ReadonlySet<string> = new Set(['localStorage', 'sessionStorage', 'matchMedia', 'confirm', 'Audio', 'ResizeObserver', 'IntersectionObserver', 'speechSynthesis', 'SpeechSynthesisUtterance', 'scrollX', 'scrollY']);

/** Functions that say whether the app is on the screen, and the member of `document` each one stands for. */
const SHOWN: Record<string, string> = { pageHidden: 'hidden', visibilityState: 'visibilityState' };

/** What React Native says of the screen, by module, and what a browser calls it. */
const SCREEN: Record<string, (call: t.CallExpression, member: string | null) => string | null> = {
  PixelRatio: (_, member) => (member ? null : 'devicePixelRatio'),
  Dimensions: (call, member) => (t.isStringLiteral(call.arguments[0], { value: 'window' }) ? (({ width: 'innerWidth', height: 'innerHeight' }) as Record<string, string>)[member ?? ''] ?? null : null),
};

/** `PixelRatio.get()` and `Dimensions.get('window').width` as the browser's own names. */
function screenValue(n: t.Node, native: ReadonlyMap<string, (typeof SCREEN)[string]>): string | null {
  const member = t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.property) ? n.property.name : null;
  const call = member ? (n as t.MemberExpression).object : n;
  if (!t.isCallExpression(call) || !t.isMemberExpression(call.callee) || !t.isIdentifier(call.callee.property, { name: 'get' }) || !t.isIdentifier(call.callee.object)) return null;
  return native.get(call.callee.object.name)?.(call, member) ?? null;
}

/** Writes the phone's stand-ins for things of the browser as the browser's own. Changes the unit, which is a copy. */
export function browserNames(unit: FormUnit): void {
  const stands = new Map<string, () => t.Expression>();
  const modules = new Map(unit.imports.filter((i) => i.imported === '*' && MODULES[i.from]).map((i) => [i.local, MODULES[i.from]!]));
  unit.imports = unit.imports.filter((i) => {
    const file = helperFile(i.from);
    if (!file?.startsWith('browser-') || i.typeOnly) return true;
    if (EVENT_SOURCES.has(i.imported)) stands.set(i.local, () => t.identifier(PAGE_EVENTS));
    else if (SAME_NAME.has(i.imported)) stands.set(i.local, () => t.identifier(i.imported));
    else if (BROWSER[i.imported]) stands.set(i.local, () => t.memberExpression(t.identifier(BROWSER[i.imported]!), t.identifier(i.imported)));
    else return true;
    return false;
  });
  const shown = new Map(unit.imports.filter((i) => helperFile(i.from) === 'browser-app' && SHOWN[i.imported]).map((i) => [i.local, SHOWN[i.imported]!]));
  const native = new Map(unit.imports.filter((i) => i.from === 'react-native' && !i.typeOnly && SCREEN[i.imported]).map((i) => [i.local, SCREEN[i.imported]!]));
  if (!stands.size && !modules.size && !native.size && !shown.size) return;
  walkUnit(unit, {
    enter(n, place) {
      if (t.isCallExpression(n) && t.isIdentifier(n.callee) && shown.has(n.callee.name)) {
        place.replace({ ...t.memberExpression(t.identifier('document'), t.identifier(shown.get(n.callee.name)!)), loc: n.loc });
        return false;
      }
      const asked = screenValue(n, native);
      if (asked) {
        place.replace({ ...t.identifier(asked), loc: n.loc });
        return false;
      }
      if (!t.isMemberExpression(n) || !t.isIdentifier(n.object) || !t.isIdentifier(n.property) || n.computed) return undefined;
      const to = modules.get(n.object.name)?.[n.property.name];
      if (to) [n.object, n.property] = [t.memberExpression(t.identifier('navigator'), t.identifier(to[0])), t.identifier(to[1])];
      return undefined;
    },
    name(n, place) {
      const make = t.isIdentifier(n) && place.role === 'read' ? stands.get(n.name) : undefined;
      if (make) place.replace({ ...make(), loc: n.loc });
    },
  });
}

/** One name for what a page and a phone listen on. */
export const PAGE_EVENTS = '$events';
