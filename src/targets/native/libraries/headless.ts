import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { attributeOf, callsChildren, valueOfAttribute } from '../elements/file.js';
import { jsxNameOf } from '../tree.js';
import { called, isFunction } from './written.js';

/**
 * Headless UI, written the way the other libraries with parts are before any pass reads the file. There every part is an
 * element of its own (`<Menu.Items>` is `<MenuItems>`), a part that is another element (`as={Fragment}`, `as={Link}`) says
 * so with `asChild`, and a class that hangs on what the part is in (`className={({ selected }) => …}`, `enterFrom="…"`) asks
 * `$part`, which the look pass knows as a state of that element.
 */

const PACKAGE = /^@headlessui\/react$/;

/** The name a style asks for what its own part is in: `$part.open`. */
export const PART = '$part';

export const asksPart = (node: t.Node): node is t.MemberExpression & { property: t.Identifier } => t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object, { name: PART }) && t.isIdentifier(node.property);

/** Whether some code asks what a part is in. */
export function mentionsPart(code: t.Node): boolean {
  let does = false;
  t.traverseFast(code, (node) => void (does ||= t.isIdentifier(node, { name: PART })));
  return does;
}

interface Kind {
  /** what it draws when `as` says nothing; null for a part that is only its child */
  tag: string | null;
  /** it holds what its parts know and draws a box only where that is given a class or an `as` */
  holds?: true;
  /** what the names of its render function are among the states of a part; false for what never happens on a phone */
  bag?: Readonly<Record<string, string | false>>;
}

const NEVER = { hover: false, focus: false, autofocus: false, focusVisible: false } as const;
const BUTTON = { ...NEVER, open: 'open', active: 'open', disabled: 'disabled' } as const;
const ITEM = { focus: 'pressed', active: 'pressed', hover: false, selected: 'selected', disabled: 'disabled', selectedOption: false } as const;
const CONTROL = { ...NEVER, checked: 'checked', indeterminate: 'indeterminate', active: 'pressed', disabled: 'disabled', changing: false } as const;
const SHOWS = { open: 'open' } as const;

const KINDS: Readonly<Record<string, Kind>> = {
  Menu: { tag: null, holds: true, bag: SHOWS }, MenuButton: { tag: 'button', bag: BUTTON }, MenuItems: { tag: 'div', bag: SHOWS }, MenuItem: { tag: null, bag: ITEM },
  MenuSection: { tag: 'div' }, MenuHeading: { tag: 'header' }, MenuSeparator: { tag: 'div' },
  Listbox: { tag: null, holds: true, bag: SHOWS }, ListboxButton: { tag: 'button', bag: BUTTON }, ListboxOptions: { tag: 'div', bag: SHOWS }, ListboxOption: { tag: 'div', bag: ITEM },
  Combobox: { tag: null, holds: true, bag: SHOWS }, ComboboxButton: { tag: 'button', bag: BUTTON }, ComboboxInput: { tag: 'input', bag: BUTTON }, ComboboxOptions: { tag: 'div', bag: SHOWS }, ComboboxOption: { tag: 'div', bag: ITEM },
  Dialog: { tag: 'div', bag: SHOWS }, DialogPanel: { tag: 'div', bag: SHOWS }, DialogTitle: { tag: 'h2', bag: SHOWS }, DialogBackdrop: { tag: 'div', bag: SHOWS },
  Disclosure: { tag: null, holds: true, bag: SHOWS }, DisclosureButton: { tag: 'button', bag: BUTTON }, DisclosurePanel: { tag: 'div', bag: SHOWS },
  Popover: { tag: 'div', holds: true, bag: SHOWS }, PopoverButton: { tag: 'button', bag: BUTTON }, PopoverPanel: { tag: 'div', bag: SHOWS }, PopoverGroup: { tag: 'div' },
  Transition: { tag: 'div' }, TransitionChild: { tag: 'div' },
  TabGroup: { tag: null, holds: true }, TabList: { tag: 'div' }, Tab: { tag: 'button', bag: { ...NEVER, selected: 'selected', active: 'pressed', disabled: 'disabled' } }, TabPanels: { tag: 'div' }, TabPanel: { tag: 'div', bag: { ...NEVER, selected: 'selected' } },
  Switch: { tag: 'button', bag: CONTROL }, Checkbox: { tag: 'span', bag: CONTROL },
  RadioGroup: { tag: 'div' }, Radio: { tag: 'span', bag: { ...CONTROL, active: false } }, RadioGroupOption: { tag: 'div', bag: { ...CONTROL, active: false } },
  Field: { tag: 'div', bag: { disabled: 'disabled' } }, Label: { tag: 'label', bag: { disabled: 'disabled' } }, Description: { tag: 'p', bag: { disabled: 'disabled' } }, CloseButton: { tag: 'button' },
  // of ours: what a plain control in a Field is told by it
  FieldControl: { tag: null, holds: true },
};

/** The names of the first version, by those of the second. */
const DOTTED: Readonly<Record<string, string>> = {
  'Dialog.Overlay': 'DialogBackdrop', 'Dialog.Description': 'Description', 'Dialog.Close': 'CloseButton', 'Listbox.Label': 'Label', 'Combobox.Label': 'Label', 'RadioGroup.Label': 'Label', 'RadioGroup.Description': 'Description',
  'Switch.Group': 'Field', 'Switch.Label': 'Label', 'Switch.Description': 'Description', 'Tab.Group': 'TabGroup', 'Tab.List': 'TabList', 'Tab.Panels': 'TabPanels', 'Tab.Panel': 'TabPanel',
  'Transition.Root': 'Transition', SwitchGroup: 'Field', DialogDescription: 'Description', ListboxLabel: 'Label', ComboboxLabel: 'Label', RadioGroupLabel: 'Label', RadioGroupDescription: 'Description', SwitchLabel: 'Label', SwitchDescription: 'Description', DialogOverlay: 'DialogBackdrop',
};
const flat = (name: string): string => DOTTED[name] ?? name.replace('.', '');

/** Parts that are an element of the page with a name for what a finger does to it, and that element. */
const PLAIN: Readonly<Record<string, string>> = { Button: 'button', Input: 'input', Textarea: 'textarea', Select: 'select', Fieldset: 'fieldset', Legend: 'div', DataInteractive: '' };
/** `data-hover:` of such an element, as CSS has it for any. */
const PSEUDO: Readonly<Record<string, string>> = { hover: 'hover', focus: 'focus-visible', active: 'active', disabled: 'disabled', autofocus: 'autofocus' };
/** The same for what is drawn in the place of an item, which a finger highlights as long as it is on it. */
const OF_ITEM: Readonly<Record<string, string>> = { focus: 'active', active: 'active' };

/** Parts that come and go, and can play that themselves. */
const COMES = /^(?:Dialog|DialogPanel|DialogBackdrop|MenuItems|ListboxOptions|ComboboxOptions|PopoverPanel|DisclosurePanel)$/;
/** What a part of the library is told besides what an element is. */
const LOGIC = /^(?:as|key|show|appear|unmount|static|transition|before(?:Enter|Leave)|after(?:Enter|Leave)|value|defaultValue|checked|defaultChecked|indeterminate|onChange|onClose|open|defaultOpen|multiple|by|name|form|horizontal|vertical|manual|selectedIndex|defaultIndex|disabled|invalid|immediate|virtual|nullable|activationMode|order|anchor|portal|modal|focus|__demoMode|initialFocus|displayValue|children)$/;

const IMPORTED = /['"]@headlessui\/react['"]/;

/** Whether a `<Field>` of Headless UI is anywhere in a conversion. */
export const holdsFields = (codes: readonly string[]): boolean => codes.some((code) => IMPORTED.test(code) && /\bField\b/.test(code));

/** Writes the parts of Headless UI in a file. `hasFields`: its plain controls may stand in a `<Field>`. */
export function writeHeadless(ast: t.File, code: string, hasFields: boolean): void {
  if (!IMPORTED.test(code)) return;
  const writer = new Writer(ast, hasFields);
  const parts = writer.name();
  for (const part of parts) writer.write(part);
  writer.finish();
}

interface HeadlessPart {
  path: NodePath<t.JSXElement>;
  name: string;
}

class Writer {
  private readonly locals = new Map<string, string>();
  private readonly added = new Set<string>();
  private readonly folded = new Set<t.Node>();
  private count = 0;

  constructor(private readonly ast: t.File, private readonly hasFields: boolean) {}

  /** Gives every part its own name, the outer ones first. */
  name(): HeadlessPart[] {
    const parts: HeadlessPart[] = [];
    const imports = new Map<string, string>();
    traverse(this.ast, {
      ImportDeclaration: ({ node }) => {
        if (!PACKAGE.test(node.source.value)) return;
        for (const s of node.specifiers) {
          const name = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : '*';
          imports.set(s.local.name, name);
          if (flat(name) === name) this.locals.set(name, s.local.name);
        }
      },
      JSXElement: (path) => {
        const { openingElement, closingElement } = path.node;
        const [first = '', ...members] = jsxNameOf(openingElement.name).split('.');
        const from = path.scope.getBinding(first)?.kind === 'module' ? imports.get(first) : undefined;
        if (from === undefined) return;
        const name = flat([...(from === '*' ? [] : [from]), ...members].join('.'));
        if (!KINDS[name] && !(name in PLAIN)) return;
        parts.push({ path, name });
        if (name in PLAIN || (name === from && !members.length)) return;
        const { start, end, loc } = openingElement.name;
        for (const tag of [openingElement, closingElement]) if (tag) tag.name = Object.assign(t.jsxIdentifier(this.local(name, path)), { start, end, loc });
      },
    });
    return parts;
  }

  /** The name a part has in this file, imported if it is not. */
  private local(name: string, path: NodePath): string {
    let local = this.locals.get(name);
    if (!local) {
      this.locals.set(name, (local = path.scope.hasBinding(name) || path.scope.getProgramParent().hasBinding(name) ? `Headless${name}` : name));
      this.added.add(name);
    }
    return local;
  }

  finish(): void {
    const statement = this.ast.program.body.find((one): one is t.ImportDeclaration => t.isImportDeclaration(one) && one.importKind !== 'type' && PACKAGE.test(one.source.value));
    if (statement && !statement.specifiers.some((s) => t.isImportNamespaceSpecifier(s))) for (const name of this.added) statement.specifiers.push(t.importSpecifier(t.identifier(this.locals.get(name) ?? name), t.identifier(name)));
    else if (this.added.size) this.ast.program.body.unshift(t.importDeclaration([...this.added].map((name) => t.importSpecifier(t.identifier(this.locals.get(name) ?? name), t.identifier(name))), t.stringLiteral('@headlessui/react')));
    traverse(this.ast, { Program: (path) => path.scope.crawl() });
  }

  write(part: HeadlessPart): void {
    const { path, name } = part;
    const { node } = path;
    if (this.folded.has(node)) return;
    if (name in PLAIN) {
      this.plain(node, PLAIN[name] ?? '');
      if (this.hasFields && /^(?:Input|Textarea|Select)$/.test(name)) this.inField(path);
      return;
    }
    const kind = KINDS[name];
    if (!kind) return;
    if (/^Transition/.test(name) && this.fold(node)) return;
    if (kind.holds) return this.hold(node, kind);
    this.bag(node, kind);
    this.become(node, name, kind);
    if (name === 'MenuItem') for (const child of node.children) restate(child, OF_ITEM);
    if (/Option$|^MenuItem$/.test(name)) for (const child of node.children) restate(child, OF_ITEM, 'group-');
    if (attributeOf(node, 'anchor')) this.gap(node);
  }

  /** `<Button className="data-hover:bg-blue-500">` is a `<button>` with `hover:bg-blue-500`. */
  private plain(node: t.JSXElement, tag: string): void {
    const { openingElement, closingElement } = node;
    const as = attributeOf(node, 'as');
    const said = as && valueOfAttribute(as);
    const [only, ...more] = shownIn(node);
    if (isFragment(said) || !tag) {
      if (!t.isJSXElement(only) || more.length) return;
      restate(only, PSEUDO);
      node.openingElement = only.openingElement;
      node.closingElement = only.closingElement;
      node.children = only.children;
      return;
    }
    const name = t.isStringLiteral(said) ? t.jsxIdentifier(said.value) : t.isIdentifier(said) ? t.jsxIdentifier(said.name) : as ? null : t.jsxIdentifier(tag);
    if (!name || node.children.some((child) => t.isJSXExpressionContainer(child) && isFunction(child.expression))) return;
    openingElement.attributes = openingElement.attributes.filter((one) => one !== as);
    const invalid = attributeOf(node, 'invalid');
    if (invalid) invalid.name = t.jsxIdentifier('aria-invalid');
    const written = attributeOf(node, 'className');
    const value = written && valueOfAttribute(written);
    if (written && isFunction(value)) {
      written.value = t.jsxExpressionContainer(answered(called(value, PART), () => false));
    }
    restateOn(node, tag === 'input' || tag === 'textarea' || tag === 'select' ? { ...PSEUDO, focus: 'focus' } : PSEUDO);
    if (tag === 'button' && !attributeOf(node, 'type')) openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('type'), t.stringLiteral('button')));
    for (const one of [openingElement, closingElement]) if (one) one.name = Object.assign(t.cloneNode(name), { start: openingElement.name.start, end: openingElement.name.end });
  }

  /** `<Input>` in a `<Field>`: the field gives its control a name, and turns it off. */
  private inField(path: NodePath<t.JSXElement>): void {
    const { node } = path;
    const control = Object.assign(t.jsxElement(node.openingElement, node.closingElement, node.children), { start: node.start, end: node.end, loc: node.loc });
    Object.assign(node, this.element(t.jsxIdentifier(this.local('FieldControl', path)), [], [control], node));
  }

  /** What a render function and a class that is one are told. */
  private bag(node: t.JSXElement, { bag = {} }: Kind): void {
    if (node.children.some((child) => t.isJSXExpressionContainer(child) && isFunction(child.expression))) callsChildren(node);
    const written = attributeOf(node, 'className');
    const value = written && valueOfAttribute(written);
    if (!written || !value || !(isFunction(value) || (t.isIdentifier(value) && /^[a-z]\w*(?:Class|ClassName|Classes|Styles?)$/.test(value.name) && this.isFunctionHere(value.name)))) return;
    written.value = t.jsxExpressionContainer(answered(called(value, PART), (name) => bag[name]));
  }

  private isFunctionHere(name: string): boolean {
    return this.ast.program.body.some((one) => (t.isFunctionDeclaration(one) && one.id?.name === name) || (t.isVariableDeclaration(one) && one.declarations.some((d) => t.isIdentifier(d.id, { name }) && isFunction(d.init))));
  }

  /** `<Menu as="div" className="relative">`: what knows of its parts stands around the box, which is one like any other. */
  private hold(node: t.JSXElement, kind: Kind): void {
    const { openingElement } = node;
    if (node.children.some((child) => t.isJSXExpressionContainer(child) && isFunction(child.expression))) callsChildren(node);
    const as = attributeOf(node, 'as');
    const said = as && valueOfAttribute(as);
    const own = openingElement.attributes.filter((one) => !(t.isJSXAttribute(one) && LOGIC.test(String(one.name.name))) && !(t.isJSXSpreadAttribute(one)));
    openingElement.attributes = openingElement.attributes.filter((one) => one !== as && !own.includes(one));
    const drawn = isFragment(said) ? null : (nameOf(said) ?? (kind.tag || own.length ? t.jsxIdentifier(kind.tag ?? 'div') : null));
    if (!drawn) return;
    const box = (children: t.JSXElement['children']): t.JSXElement => this.element(drawn, own, children, node);
    const [only, ...more] = shownIn(node);
    if (!more.length && t.isJSXExpressionContainer(only) && isFunction(only.expression)) {
      const made = returnedBy(only.expression);
      if (made) return made((value) => box(inside(value)));
    }
    node.children = [box(node.children)];
  }

  /** `as={Fragment}`, `as={Link}`, and a part that is its child by itself: its place is that of the element in it. */
  private become(node: t.JSXElement, name: string, kind: Kind): void {
    const { openingElement } = node;
    const as = attributeOf(node, 'as');
    const said = as && valueOfAttribute(as);
    if (as) openingElement.attributes = openingElement.attributes.filter((one) => one !== as);
    if (t.isStringLiteral(said)) return drawAs(node, said.value);
    const itself = (): void => void openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('asChild')));
    const [only, ...more] = shownIn(node);
    const fn = !more.length && t.isJSXExpressionContainer(only) && isFunction(only.expression) ? returnedBy(only.expression) : null;
    if (as && !isFragment(said)) {
      const tag = nameOf(said);
      if (!tag) return void openingElement.attributes.push(as);
      const own = openingElement.attributes.filter((one) => t.isJSXSpreadAttribute(one) || !LOGIC.test(String(one.name.name)));
      openingElement.attributes = openingElement.attributes.filter((one) => !own.includes(one));
      itself();
      if (fn) return fn((value) => this.element(tag, own, inside(value), node));
      node.children = [this.element(tag, own, node.children, node)];
      return;
    }
    if (!isFragment(said) && kind.tag !== null) return;
    // a part that is given a class of its own and no element to put it on draws a box
    let isElement = t.isJSXElement(only) && !more.length;
    if (fn) {
      isElement = true;
      fn((value) => {
        isElement &&= t.isJSXElement(value);
        return value;
      });
    }
    if (isElement || (isFragment(said) && name !== 'MenuItem')) itself();
  }

  /**
   * `<Transition enter="…" enterFrom="…">`: how a part comes and goes is said by the part itself. A Transition around one
   * is that part, one around a plain element is that element, and any other draws its own box.
   */
  private fold(node: t.JSXElement): boolean {
    const { openingElement } = node;
    const as = attributeOf(node, 'as');
    const said = as && valueOfAttribute(as);
    this.spell(node);
    const [child, ...more] = shownIn(node);
    const isBare = isFragment(said) || (!as && !attributeOf(node, 'className'));
    if (!isBare || more.length || !t.isJSXElement(child)) {
      if (t.isStringLiteral(said)) drawAs(node, said.value);
      openingElement.attributes = openingElement.attributes.filter((one) => one !== as || !(t.isStringLiteral(said) || isFragment(said)));
      if (isFragment(said) && t.isJSXElement(child) && !more.length) openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('asChild')));
      return true;
    }
    openingElement.attributes = openingElement.attributes.filter((one) => one !== as);
    const childName = jsxNameOf(child.openingElement.name);
    const part = [...this.locals].find(([, local]) => local === childName)?.[0];
    const show = attributeOf(node, 'show');
    if (part && COMES.test(part)) {
      if (show && part === 'Dialog') {
        child.openingElement.attributes = child.openingElement.attributes.filter((one) => !(t.isJSXAttribute(one) && one.name.name === 'open'));
        show.name = t.jsxIdentifier('open');
      }
      const { start, end, loc } = child.openingElement;
      this.merge(openingElement, child.openingElement);
      Object.assign(node, { openingElement: Object.assign(t.jsxOpeningElement(child.openingElement.name, openingElement.attributes), { start, end, loc }), closingElement: child.closingElement, children: child.children });
      this.folded.add(child);
      const kind = KINDS[part];
      const text = attributeOf(node, 'transition');
      if (!text) openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('transition')));
      if (kind) this.write({ path: { node } as NodePath<t.JSXElement>, name: part });
      return true;
    }
    if (/^[a-z][a-z\d]*$/.test(childName)) {
      this.merge(openingElement, child.openingElement);
      node.children = child.children;
      if (!node.children.length) [openingElement.selfClosing, node.closingElement] = [true, null];
      drawAs(node, childName);
      return true;
    }
    openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('asChild')));
    return true;
  }

  /** The classes of the first version, each with when it is there. */
  private spell({ openingElement }: t.JSXElement): void {
    const state = (name: string): t.Expression => t.memberExpression(t.identifier(PART), t.identifier(name));
    const no = (test: t.Expression): t.Expression => t.unaryExpression('!', test);
    const both = (left: t.Expression, right: t.Expression): t.Expression => t.logicalExpression('&&', left, right);
    const WHEN: Readonly<Record<string, () => t.Expression>> = {
      enter: () => state('enter'), enterFrom: () => both(state('enter'), state('closed')), enterTo: () => both(state('enter'), no(state('closed'))),
      entered: () => both(no(state('enter')), no(state('leave'))), leave: () => state('leave'), leaveTo: () => state('leave'),
    };
    const pieces: t.Expression[] = [];
    openingElement.attributes = openingElement.attributes.filter((one) => {
      if (!t.isJSXAttribute(one)) return true;
      const name = String(one.name.name);
      const when = WHEN[name];
      if (when) pieces.push(t.conditionalExpression(when(), valueOfAttribute(one), t.stringLiteral('')));
      // what it leaves from is how it stands there
      return !when && name !== 'leaveFrom';
    });
    if (!pieces.length) return;
    const own = openingElement.attributes.find((one): one is t.JSXAttribute => t.isJSXAttribute(one) && one.name.name === 'className');
    const value = t.jsxExpressionContainer(joinedClasses([...(own ? [valueOfAttribute(own)] : []), ...pieces]));
    if (own) own.value = value;
    else openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('className'), value));
  }

  /** What is said of an element comes to what is said of the one around it; both have their classes. */
  private merge(outer: t.JSXOpeningElement, inner: t.JSXOpeningElement): void {
    const named = (from: t.JSXOpeningElement): t.JSXAttribute | undefined => from.attributes.find((one): one is t.JSXAttribute => t.isJSXAttribute(one) && one.name.name === 'className');
    const [around, own] = [named(outer), named(inner)];
    outer.attributes = [...outer.attributes, ...inner.attributes.filter((one) => one !== own || !around)];
    if (!around || !own) return;
    const value = valueOfAttribute(own);
    // the class of a part may be a function of its state
    const asked = isFunction(value) ? called(value, PART) : value;
    around.value = t.jsxExpressionContainer(joinedClasses([asked, valueOfAttribute(around)]));
  }

  /** `[--anchor-gap:8px]` among the classes of what hangs on a button. */
  private gap(node: t.JSXElement): void {
    const written = attributeOf(node, 'className');
    if (!written) return;
    const found = new Map<string, number>();
    eachText(valueOfAttribute(written), (text) =>
      text.replace(/(?:^|\s)\[--anchor-(gap|offset|padding):([^\]]+)\](?=\s|$)/g, (whole, which: string, said: string) => {
        const [, step] = /^(?:--spacing\((-?[\d.]+)\)|var\(--spacing-(-?[\d.]+)\)|theme\(spacing\.([\d.]+)\))$/.exec(said) ?? [];
        const points = step ? Number(step) * 4 : /^-?[\d.]+(?:px)?$/.test(said) ? Number.parseFloat(said) : /^-?[\d.]+rem$/.test(said) ? Number.parseFloat(said) * 16 : null;
        if (points === null) return whole;
        found.set(which, points);
        return '';
      }),
    );
    for (const [which, points] of found) node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(which), t.jsxExpressionContainer(points < 0 ? t.unaryExpression('-', t.numericLiteral(-points)) : t.numericLiteral(points))));
  }

  /** A new element, with a place of its own among those of the source. */
  private element(name: t.JSXOpeningElement['name'], attributes: t.JSXOpeningElement['attributes'], children: t.JSXElement['children'], near: t.JSXElement): t.JSXElement {
    const { start, end, loc } = near.openingElement;
    this.count++;
    const opening = Object.assign(t.jsxOpeningElement(t.cloneNode(name), attributes), { start: (start ?? 0) + this.count / 4096, end, loc });
    return Object.assign(t.jsxElement(opening, t.jsxClosingElement(t.cloneNode(name)), children), { loc: near.loc });
  }
}

/** An expression of a class with what it asks of its part by the names of the states here, and `false` for what never is. */
function answered(asked: t.Expression, stateOf: (name: string) => string | false | undefined): t.Expression {
  t.traverseFast(asked, (one) => {
    if (!asksPart(one)) return;
    const state = stateOf(one.property.name);
    if (state === false) Object.assign(one, { type: 'BooleanLiteral', value: false });
    else if (state) one.property.name = state;
  });
  return asked;
}

const drawn = new WeakMap<t.Node, string>();
/** Says which tag an element of a library is drawn as: `<Menu.Items as="ul">`. */
const drawAs = (node: t.JSXElement, tag: string): void => void drawn.set(node, tag);

/** The tag a part draws; null for one that draws nothing itself. */
export const tagOfHeadless = (part: string, node: t.Node): string | null => drawn.get(node) ?? KINDS[part]?.tag ?? null;

/** Parts that only hold what their parts know. */
export const holdsHeadless = (part: string): boolean => !!KINDS[part]?.holds;

const isFragment = (node: t.Node | null | undefined): boolean => t.isIdentifier(node, { name: 'Fragment' }) || (t.isMemberExpression(node) && t.isIdentifier(node.property, { name: 'Fragment' }));

/** The element that `as` names, when it is one name. */
function nameOf(said: t.Node | null | undefined): t.JSXIdentifier | t.JSXMemberExpression | null {
  if (t.isStringLiteral(said)) return t.jsxIdentifier(said.value);
  if (t.isIdentifier(said)) return /^[A-Z]/.test(said.name) ? t.jsxIdentifier(said.name) : null;
  if (t.isMemberExpression(said) && !said.computed && t.isIdentifier(said.object) && t.isIdentifier(said.property)) return t.jsxMemberExpression(t.jsxIdentifier(said.object.name), t.jsxIdentifier(said.property.name));
  return null;
}

const shownIn = ({ children }: t.JSXElement): t.JSXElement['children'] => children.filter((one) => !(t.isJSXText(one) && !one.value.trim()) && !(t.isJSXExpressionContainer(one) && t.isJSXEmptyExpression(one.expression)));

/** What a render function gives, for something else to be written in its place; null where that is not one thing. */
function returnedBy(fn: t.ArrowFunctionExpression | t.FunctionExpression): ((change: (value: t.Expression) => t.Expression) => void) | null {
  const bare = (node: t.Expression): t.Expression => (t.isParenthesizedExpression(node) ? bare(node.expression) : node);
  if (!t.isBlockStatement(fn.body)) {
    const { body } = fn;
    return (change) => void (fn.body = change(bare(body)));
  }
  const last = fn.body.body[fn.body.body.length - 1];
  let returns = 0;
  t.traverseFast(fn.body, (node) => void (t.isReturnStatement(node) && returns++));
  return t.isReturnStatement(last) && last.argument && returns === 1 ? (change) => void (last.argument = change(bare(last.argument as t.Expression))) : null;
}

/** An expression as what stands in an element. */
const inside = (value: t.Expression): t.JSXElement['children'] => (t.isJSXFragment(value) ? value.children : t.isJSXElement(value) ? [value] : [t.jsxExpressionContainer(value)]);

function joinedClasses(pieces: readonly t.Expression[]): t.Expression {
  const text = (raw: string, tail = false): t.TemplateElement => t.templateElement({ raw, cooked: raw }, tail);
  return t.templateLiteral([text(''), ...pieces.slice(1).map(() => text(' ')), text('', true)], pieces.map((piece) => (t.isLiteral(piece) || t.isConditionalExpression(piece) ? piece : t.logicalExpression('??', piece, t.stringLiteral('')))));
}

/** Changes the texts in an expression of classes. */
function eachText(value: t.Expression, change: (text: string) => string): void {
  t.traverseFast(value, (one) => {
    if (t.isStringLiteral(one)) one.value = change(one.value);
    else if (t.isTemplateElement(one)) one.value = { raw: change(one.value.raw), cooked: change(one.value.cooked ?? one.value.raw) };
  });
}

/** `data-focus:` and `data-[focus]:` among the classes of an element, as what CSS asks of any. */
function restateOn(node: t.JSXElement, names: Readonly<Record<string, string>>, before = ''): void {
  const written = attributeOf(node, 'className');
  if (!written) return;
  const value = valueOfAttribute(written);
  eachText(value, (text) => text.replace(/(^|[\s:!])(group-)?data-(?:\[([\w-]+)\]|([\w-]+))(?=:)/g, (whole, lead: string, group: string | undefined, bracketed: string | undefined, bare: string | undefined) => {
    const pseudo = names[bracketed ?? bare ?? ''];
    return pseudo && (group ?? '') === before ? `${lead}${before}${pseudo}` : whole;
  }));
  if (t.isStringLiteral(written.value) && t.isStringLiteral(value)) written.value = t.stringLiteral(value.value);
}

/** The same for an element that is drawn in the place of a part, or with `group-` for all that is in it. */
function restate(node: t.Node, names: Readonly<Record<string, string>>, before = ''): void {
  if (t.isJSXElement(node)) {
    restateOn(node, names, before);
    if (before) for (const child of node.children) restate(child, names, before);
  } else if (t.isJSXFragment(node)) for (const child of node.children) restate(child, names, before);
  else if (t.isJSXExpressionContainer(node)) restate(node.expression, names, before);
  else if (isFunction(node)) restate(node.body, names, before);
  else if (t.isParenthesizedExpression(node)) restate(node.expression, names, before);
  else if (t.isLogicalExpression(node)) restate(node.right, names, before);
  else if (t.isConditionalExpression(node)) [node.consequent, node.alternate].forEach((one) => restate(one, names, before));
  else if (t.isBlockStatement(node)) for (const one of node.body) if (t.isReturnStatement(one) && one.argument) restate(one.argument, names, before);
}

/** What a class asks of a part by an attribute (`data-focus:`), as one of its states: false for what a phone never has, null for none of its names. */
export function stateOfHeadless(part: string, attribute: string): string | false | null {
  if (!attribute.startsWith('data-')) return null;
  const name = attribute.slice('data-'.length);
  if (/^(?:closed|enter|leave|transition)$/.test(name)) return name;
  const state = name === 'headlessui-state' ? undefined : (KINDS[part]?.bag?.[name] ?? ({ open: 'open', ...NEVER } as Readonly<Record<string, string | false>>)[name]);
  return state ?? null;
}
