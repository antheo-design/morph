import * as t from '@babel/types';
import { copy } from '../../form/rename.js';
import type { FormComponent, FormHook, FormUnit } from '../../form/types.js';
import { inScope } from '../../form/scope.js';
import { walkUnit } from '../../form/walk.js';
import { browserNames, nativeSide, PAGE_EVENTS, SAME_NAME } from './native.js';
import { withFallthrough, withNamedOnRoot } from '../fallthrough.js';
import { samePath } from '../libraries.js';
import { asObjects, withModule } from './held-markup.js';
import { paintOf, withoutPaint } from './paint.js';
import { pageSide, SOURCES } from './page.js';
import { helperFile, librariesOf } from './parts.js';
import { type LeftOut, nothingLeft } from './reduce.js';
import { withoutUnread } from './tables.js';
import { asHandWrites, namesByHand } from './hand.js';
import { asPageWrites, pageWrites } from './writes.js';
import { inWebViews, isShownInWebView } from './web.js';

export interface OnPhone {
  react: FormUnit[];
  output: FormUnit[];
  /** what the comparison says nothing about, one sentence each */
  outside: string[];
}

/**
 * A page and a phone do not show the same elements, so a React file and its React Native file are both reduced to what
 * they have in common before they are compared: the texts, pictures, fields and components in their order, what each one
 * means to a screen reader, what it does when it is used, how it moves, and the conditions and lists around them. State,
 * effects, functions and hooks are compared as they are. The boxes around it all and the looks are left out, and the
 * report says so.
 */
export function onPhone(react: readonly FormUnit[], output: readonly FormUnit[]): OnPhone {
  const left = nothingLeft();
  left.drags = output.some((u) => u.imports.some((i) => helperFile(i.from) === 'element-drag'));
  const views = inWebViews(output);
  for (const v of views) left.web.add(v.component);
  const isShell = (u: FormUnit): boolean => views.some((v) => v.shells.has(u));
  const names = new Map<string, Set<string>>();
  for (const c of react.flatMap((u) => u.components)) names.set(c.name, new Set([...(names.get(c.name) ?? []), ...c.names.keys()]));
  const paint = paintOf(react);
  const writes = pageWrites(react);
  const byHand = namesByHand(output);
  const none: ReadonlySet<string> = new Set();
  const packages = new Set(react.flatMap((u) => u.imports.map((i) => i.from)));
  // the code beside a component in its web view is the page's own too
  const isPage = (u: FormUnit): boolean => /(^|\/)morph-web\//.test(u.file);
  const own = react.map((u) => {
    if (isShownInWebView(views, u)) return u;
    const made = ownCopy(u);
    made.components = made.components.map((c) => withRootProps(c, u, output));
    pageEvents(made);
    onScreen(made, ['window', 'document'], left);
    asHandWrites(made, byHand, left.written);
    const page = withModule(made, (u) => pageSide(u, left));
    withoutUnread(page);
    asObjects(page);
    return page;
  });
  const other = output.flatMap((u) => {
    if (isShell(u) || isPage(u)) return [];
    const made = ownCopy(u);
    browserNames(made);
    onScreen(made, ['window'], left);
    asPageWrites(made, writes);
    asHandWrites(made, byHand, left.written);
    const phone = withModule(made, (u) => nativeSide(u, left, (c) => names.get(c) ?? none, (c) => withoutPaint(c, paint.get(c.name), left)));
    withoutUnread(phone);
    asObjects(phone);
    asLibraries(phone, packages, left);
    return [phone];
  });
  const isThere = (file: string): boolean => other.some((u) => samePath(u.file, file));
  const beside = views.length ? output.filter((u) => isPage(u) && !isShell(u) && !views.some((v) => samePath(v.own.file, u.file)) && !isThere(u.file)) : [];
  return { react: own, output: [...other, ...views.map((v) => v.own), ...beside], outside: sentences(left) };
}

/**
 * Vue puts what a parent gives beyond the props on the root element, without a word in the file. That is written down while
 * the root is still there: a box that says nothing is left out of the comparison, and one that takes such props is not.
 */
function withRootProps(own: FormComponent, unit: FormUnit, output: readonly FormUnit[]): FormComponent {
  const other = own.fallthrough ? output.flatMap((u) => u.components).find((c) => c.name === own.name) : undefined;
  if (!other?.rest) return own;
  const landed = withNamedOnRoot(own, other, unit.source);
  // a prop that cannot be written on the root stays a doubt of the comparison itself
  if (landed.left.length) return own;
  const { fallthrough: _, ...written } = withFallthrough(landed.of, other);
  return written;
}

function sentences(left: LeftOut): string[] {
  const list = (names: Iterable<string>): string => [...names].sort().map((n) => `\`${n}\``).join(', ');
  return [
    'How it looks and which boxes its parts stand in: classes and styles become React Native styles in a step of their own, which this proof does not compare.',
    ...(left.hover ? ["What happens while a pointer rests on something: nothing rests on a phone's screen."] : []),
    ...(left.keys ? ['Keys pressed on parts that are no text field: a phone has no keys there.'] : []),
    ...(left.drop ? ["Files dragged over it from another window: that does not happen on a phone's screen."] : []),
    ...(left.capture ? ['Holding on to a pointer (`setPointerCapture`): a finger stays with the part it went down on by itself.'] : []),
    ...(left.paint ? ['The paint of drawings that the page has from a class (`fill`, `stroke` and the like): a phone takes it as attributes, and it is a look on both sides.'] : []),
    ...(left.spaces ? ['The space between two parts of one line, such as a button and the word before it: on a phone it is a gap of the line, and a look.'] : []),
    ...(left.server ? ['What it does on a server, where there is no `window`: an app runs on the phone alone.'] : []),
    ...(left.written.size ? [`What code writes to ${list(left.written)}: when and on which part it is written was compared, and what it does to the looks was not.`] : []),
    ...(left.attributes.size ? [`Attributes a phone has no word for: ${list(left.attributes)}.`] : []),
    ...(left.libraries.size ? [`What parts of ${list(left.libraries)} do by themselves: a phone has Morph's own in their place, which are taken to do the same. What each is given was compared.`] : []),
    ...(left.web.size ? [`${list(left.web)} runs as the page's own code in a web view. That code was compared; how it is put on the screen, and what goes in and out of the web view, was not.`] : []),
  ];
}

/** What a helper stands in for is imported from the package itself, as the page does. */
function asLibraries(unit: FormUnit, packages: ReadonlySet<string>, left: LeftOut): void {
  unit.imports = unit.imports.map((i) => {
    const all = librariesOf(helperFile(i.from) ?? '');
    const from = all.find((one) => packages.has(one)) ?? all[0];
    if (!from) return i;
    if (!i.typeOnly) left.libraries.add(from);
    return { ...i, from };
  });
}

function ownCopy(unit: FormUnit): FormUnit {
  // the map of names is no tree of code, so it is taken over beside the copy
  const own = <T extends FormComponent | FormHook>({ names, ...of }: T): T => Object.assign(copy(of), { names: new Map(names) }) as unknown as T;
  return { ...copy({ ...unit, components: [], hooks: [] }), components: unit.components.map(own), hooks: unit.hooks.map(own) };
}

/**
 * `typeof window === 'undefined'` asks whether the code runs on a server. A page and an app both have a window,
 * and what a helper of the phone's file stands in for.
 */
function onScreen(unit: FormUnit, there: readonly string[], left: LeftOut): void {
  walkUnit(unit, {
    leave(n, place) {
      // `window.matchMedia` is `matchMedia`, which is how a phone's file has it
      if (t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object, { name: 'window' }) && !inScope(place.scope, 'window') && t.isIdentifier(n.property) && SAME_NAME.has(n.property.name) && !inScope(place.scope, n.property.name)) return place.replace({ ...t.identifier(n.property.name), loc: n.loc });
      const known = t.isLogicalExpression(n) && t.isBooleanLiteral(n.left) ? n.left.value : null;
      // `true && x` and `false || x` are x
      if (known !== null && t.isLogicalExpression(n) && n.operator !== '??') return place.replace(known === (n.operator === '&&') ? n.right : n.left);
      // a helper stands in for it on every phone
      if (t.isBinaryExpression(n, { operator: 'in' }) && t.isStringLiteral(n.left) && SAME_NAME.has(n.left.value) && t.isIdentifier(n.right, { name: 'window' }) && !inScope(place.scope, 'window')) return place.replace({ ...t.booleanLiteral(true), loc: n.loc });
      if (!t.isBinaryExpression(n) || !/^[!=]==?$/.test(n.operator)) return;
      const asks = (x: t.Node, y: t.Node): boolean => t.isUnaryExpression(x, { operator: 'typeof' }) && t.isIdentifier(x.argument) && (there.includes(x.argument.name) || SAME_NAME.has(x.argument.name)) && !inScope(place.scope, x.argument.name) && t.isStringLiteral(y, { value: 'undefined' });
      if (!asks(n.left, n.right) && !asks(n.right, n.left)) return;
      left.server = true;
      place.replace({ ...t.booleanLiteral(n.operator.startsWith('!')), loc: n.loc });
    },
  });
}

/** `window.addEventListener(…)` and `document.addEventListener(…)` listen to the same events for an app. */
function pageEvents(unit: FormUnit): void {
  walkUnit(unit, {
    enter(n, place) {
      if (!t.isCallExpression(n) || !t.isMemberExpression(n.callee) || !t.isIdentifier(n.callee.object) || !t.isIdentifier(n.callee.property)) return;
      const { object, property } = n.callee;
      if (SOURCES.has(object.name) && !inScope(place.scope, object.name) && /^(add|remove)EventListener$/.test(property.name)) n.callee.object = { ...t.identifier(PAGE_EVENTS), loc: object.loc };
    },
  });
}
