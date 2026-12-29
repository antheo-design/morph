import * as t from '@babel/types';
import { moduleScope, walkCode, walkComponent, walkHook, type CodeVisitor } from '../../form/walk.js';
import { declaringScope, namesOf, type Scope } from '../../form/scope.js';
import { codeText } from '../../form/text.js';
import type { FormAttr, FormComponent, FormHook, FormImport, FormNode, FormUnit } from '../../form/types.js';
import { radixPackageOf } from '../../ir/radix.js';
import type { Instrumented } from './index.js';

type Staying = Instrumented['skipped'][number];
type ComponentNode = Extract<FormNode, { kind: 'component' }>;

/** One line for the terminal or the page. */
export const stayingLine = ({ owner, name, why }: Staying): string => (name ? `${owner} ${name} does not travel: ${why}.` : why);

/** React's hooks that hold something no other hook of the component has. A transition and a deferred value settle by themselves. */
const REACT_HOLDS: Readonly<Record<string, string>> = {
  useActionState: 'React keeps the result of the action, and nothing but the action sets it',
  useFormState: 'React keeps the result of the action, and nothing but the action sets it',
  useOptimistic: 'React keeps it until the action that is running ends, and the action does not travel',
  useSyncExternalStore: 'it is read from a store outside the component',
};

/** Hooks of packages that only read something every page has itself. */
const HOLDS_NOTHING = /^(?:useReducedMotion|useReducedMotionConfig)$/;
/** Packages whose components only draw: icons, and what Next puts in place of a link or a picture. */
const DRAWS = /^(?:next(?:\/|$)|react(?:-dom)?(?:\/|$)|framer-motion$|motion(?:\/|$))|lucide|icon|phosphor|tabler/;
const REACT = /^react(?:-dom)?$/;
const NEXT = /^next(?:\/|$)/;
const UNSEEN = 'what a package keeps is not to be seen from outside';

/** What a part of Radix keeps when its props do not give it, by package. Its other parts have it from the root. */
const RADIX: Readonly<Record<string, readonly (keyof typeof HELD)[]>> = {
  accordion: ['value'],
  'alert-dialog': ['open'],
  checkbox: ['checked'],
  collapsible: ['open'],
  'context-menu': ['open'],
  dialog: ['open'],
  'dropdown-menu': ['open'],
  'hover-card': ['open'],
  menubar: ['value'],
  'navigation-menu': ['value'],
  'one-time-password-field': ['value'],
  popover: ['open'],
  'radio-group': ['value'],
  select: ['value', 'open'],
  slider: ['value'],
  switch: ['checked'],
  tabs: ['value'],
  toast: ['open'],
  toggle: ['pressed'],
  'toggle-group': ['value'],
  tooltip: ['open'],
};
const HELD = { open: 'whether it is open', value: 'its value', checked: 'whether it is checked', pressed: 'whether it is pressed' } as const;

/** Methods that change a list, a Set, a Map or an object that a module made. */
const CHANGES = new Set(['add', 'set', 'delete', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);

interface Use {
  node: ComponentNode;
  /** the component it stands in */
  by: FormComponent | FormHook;
}

/**
 * State that no version can hand on, whatever it was converted to: what a package keeps inside itself, and variables of a
 * file that the component writes to. It is found in the React files, once for every version. `own` tells an import of the
 * project from one of a package.
 */
export function outsideOf(units: readonly FormUnit[], own: (from: string) => boolean): Staying[] {
  const found = new Outside(units, own);
  const all = units.flatMap((unit) => [...found.hooks(unit), ...found.parts(unit), ...variables(unit)]);
  return all.filter((a, i) => i === all.findIndex((b) => b.owner === a.owner && b.name === a.name));
}

class Outside {
  /** every use of a component of the project, by the component's name */
  private readonly uses = new Map<string, Use[]>();
  private readonly named = new Set<string>();

  constructor(
    private readonly units: readonly FormUnit[],
    private readonly own: (from: string) => boolean,
  ) {
    for (const unit of units) for (const use of usesIn(unit)) this.uses.set(use.node.name, [...(this.uses.get(use.node.name) ?? []), use]);
  }

  hooks(unit: FormUnit): Staying[] {
    return [...unit.components, ...unit.hooks].flatMap((of) =>
      of.steps.flatMap((step): Staying[] => {
        // a hook that gives nothing back has nothing to show
        const why = step.kind === 'hook' && step.names.length ? this.heldBy(step.call.callee as t.Expression, unit) : null;
        return step.kind === 'hook' && why ? [{ owner: of.name, name: codeText(step.call.callee), why }] : [];
      }),
    );
  }

  /** Why what a hook gives does not travel; null for a hook of the project, whose own states are named, and one that holds nothing. */
  private heldBy(callee: t.Expression, unit: FormUnit): string | null {
    const [root, last] = [rootOf(callee), lastName(callee)];
    const from = unit.imports.find((i) => i.local === root);
    if (from && !this.own(from.from) && !REACT.test(from.from)) return HOLDS_NOTHING.test(last) || NEXT.test(from.from) ? null : `it is a hook of \`${from.from}\`, and ${UNSEEN}`;
    // one that is no function of the project was made by a call (`create((set) => …)`), and what it gives lives there
    const name = !from || from.imported === 'default' ? root : from.imported;
    const made = this.units.some((u) => u.module.flatMap(variablesOf).some((d) => t.isIdentifier(d.id, { name }) && t.isCallExpression(d.init)));
    return made ? 'what it gives is kept where the hook was made, and not in a component' : !from || REACT.test(from.from) ? (REACT_HOLDS[last] ?? null) : null;
  }

  /** Components of packages. What a part of Radix keeps is known; of any other package one line says that it may keep something. */
  parts(unit: FormUnit): Staying[] {
    return usesIn(unit).flatMap(({ node, by }): Staying[] => {
      const part = this.partOf(node.name, unit);
      if (!part) return [];
      const { from, radix } = part;
      if (radix) {
        if (radix.part !== 'Root') return radix.part === 'Sub' && !this.gives(node, by, 'open') ? [this.held(by, node, from, 'open')] : [];
        return (RADIX[radix.name] ?? []).filter((prop) => !this.gives(node, by, prop)).map((prop) => this.held(by, node, from, prop));
      }
      if (DRAWS.test(from) || this.named.has(from) || Object.keys(HELD).some((prop) => this.gives(node, by, prop))) return [];
      this.named.add(from);
      return [{ owner: by.name, name: `<${node.name}>`, why: `it is a component of \`${from}\`, and ${UNSEEN}` }];
    });
  }

  private held(by: Use['by'], node: ComponentNode, from: string, prop: keyof typeof HELD): Staying {
    return { owner: by.name, name: `<${node.name}> \`${prop}\``, why: `${HELD[prop]} is kept inside \`${from}\`. Keep it in a state of your own and give it as \`${prop}\`, and it does` };
  }

  /** The package a tag comes from, also through a constant of the project (`const Dialog = DialogPrimitive.Root`). */
  private partOf(tag: string, unit: FormUnit, depth = 0): { from: string; radix: { name: string; part: string } | null } | null {
    const [root = '', ...members] = tag.split('.');
    const from = unit.imports.find((i) => i.local === root && !i.typeOnly);
    if (from && !this.own(from.from)) return { from: from.from, radix: radixPart(from, members) };
    if (depth > 4 || unit.components.some((c) => c.name === root)) return null;
    const places = from ? this.units : [unit];
    const name = from ? from.imported : root;
    for (const place of places) {
      const made = place.module.flatMap(variablesOf).find((d) => t.isIdentifier(d.id, { name }))?.init;
      const text = made ? pathOf(made) : null;
      if (text) return this.partOf([text, ...members].join('.'), place, depth + 1);
    }
    return null;
  }

  /** Whether a prop is always given: written there with a value, or handed on from the component's own props by everyone who uses it. */
  private gives(node: ComponentNode, by: Use['by'], prop: string, depth = 0): boolean {
    const props = 'props' in by ? by.props : [];
    const handed = (): boolean => {
      const uses = this.uses.get(by.name) ?? [];
      return depth < 6 && uses.length > 0 && uses.every((use) => use.by !== by && this.gives(use.node, use.by, prop, depth + 1));
    };
    const attr = node.props.find((a) => a.name === prop);
    if (!attr) return node.props.some((a) => a.name === '...' && a.value !== true) && !props.some((p) => p.name === prop) && handed();
    const optional = passedOn(attr, props);
    return !optional || optional.name !== prop || handed();
  }
}

/** The prop of the component itself that an attribute hands on as it is, when a parent may leave it out. */
function passedOn({ value }: FormAttr, props: FormComponent['props']): FormComponent['props'][number] | undefined {
  return t.isIdentifier(value as t.Node) ? props.find((p) => p.optional && !p.fallback && p.name === (value as t.Identifier).name) : undefined;
}

function radixPart({ from, imported }: FormImport, members: readonly string[]): { name: string; part: string } | null {
  const single = radixPackageOf(from);
  if (!single && from !== 'radix-ui') return null;
  const [first = 'Root', second] = imported === '*' ? members : [imported, ...members];
  const name = single ?? first.replace(/[A-Z]/g, (c, i: number) => (i ? '-' : '') + c.toLowerCase());
  const pascal = name.replace(/(?:^|-)([a-z])/g, (_, c: string) => c.toUpperCase());
  const part = single ? first : (second ?? 'Root');
  return { name, part: part === pascal ? 'Root' : part.startsWith(pascal) ? part.slice(pascal.length) : part };
}

function usesIn(unit: FormUnit): Use[] {
  const uses: Use[] = [];
  const scope = moduleScope(unit);
  const visitor = (by: Use['by']): CodeVisitor => ({ node: (node) => void (node.kind === 'component' && !node.picks && uses.push({ node, by })) });
  for (const c of unit.components) walkComponent(c, visitor(c), scope);
  for (const h of unit.hooks) walkHook(h, visitor(h), scope);
  return uses;
}

/** Variables of the file that are written to once it has been loaded: by a component, a hook, or a function they may call. */
function variables(unit: FormUnit): Staying[] {
  const declared = new Map(unit.module.flatMap(variablesOf).flatMap((d) => namesOf(d.id).map((name) => [name, d.init ?? null] as const)));
  if (!declared.size) return [];
  const written = new Set<string>();
  const outer = moduleScope(unit);
  let inside = 0;
  const write = (e: t.Node, scope: Scope, how: 'itself' | 'content'): void => {
    const name = rootOf(e);
    // the file's variable, and not one of that name in the function or the component around it
    if (!inside || !declared.has(name) || declaringScope(scope, name) !== outer) return;
    if (how === 'itself' || isCollection(declared.get(name))) written.add(name);
  };
  const visitor: CodeVisitor = {
    enter(node, { scope }) {
      if (t.isFunction(node)) inside++;
      if (t.isAssignmentExpression(node) && t.isMemberExpression(node.left)) write(node.left, scope, 'itself');
      if ((t.isUpdateExpression(node) || t.isUnaryExpression(node, { operator: 'delete' })) && t.isMemberExpression(node.argument)) write(node.argument, scope, 'itself');
      if (t.isCallExpression(node) && t.isMemberExpression(node.callee) && CHANGES.has(lastName(node.callee))) write(node.callee, scope, 'content');
    },
    leave: (node) => void (t.isFunction(node) && inside--),
    name: (node, { role, scope }) => void (role === 'write' && t.isIdentifier(node) && write(node, scope, 'itself')),
  };
  for (const s of unit.module) walkCode(s, visitor, outer);
  // everything in a component or a hook runs after the file has
  inside = 1;
  for (const h of unit.hooks) walkHook(h, visitor, outer);
  for (const c of unit.components) walkComponent(c, visitor, outer);
  return [...written].map((name) => ({ owner: unit.file, name, why: 'it is a variable of the file and no state of a component, so every version has its own' }));
}

/** A list, an object, a Set or a Map: something whose methods change it, and not the client of a package that has a `delete`. */
const isCollection = (init: t.Node | null | undefined): boolean => t.isArrayExpression(init) || t.isObjectExpression(init) || (t.isNewExpression(init) && t.isIdentifier(init.callee) && /^(?:Weak)?(?:Set|Map)$|^Array$/.test(init.callee.name));

const variablesOf = (statement: t.Node): t.VariableDeclarator[] => {
  const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
  return t.isVariableDeclaration(declaration) ? declaration.declarations : [];
};

function rootOf(e: t.Node): string {
  let node = e;
  for (;;) {
    if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) node = node.object;
    else if (t.isTSNonNullExpression(node) || t.isTSAsExpression(node) || t.isParenthesizedExpression(node)) node = node.expression;
    else return t.isIdentifier(node) ? node.name : '';
  }
}

const lastName = (e: t.Node): string => (t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.property) ? e.property.name : t.isIdentifier(e) ? e.name : '');

/** `DialogPrimitive.Root`, or null for anything but a plain chain of names. */
function pathOf(e: t.Node): string | null {
  if (t.isIdentifier(e)) return e.name;
  const object = t.isMemberExpression(e) && !e.computed ? pathOf(e.object) : null;
  return object && lastName(e) ? `${object}.${lastName(e)}` : null;
}
