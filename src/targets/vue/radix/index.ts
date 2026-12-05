import * as t from '@babel/types';
import type { AttrNode, ComponentIR, ElementNode } from '../../../ir/model.js';
import type { RadixPartMap, RadixTarget } from '../../../ir/radix.js';
import type { PackageMap, RekaPartMap } from './part.js';
import { accordion } from './accordion.js';
import { alertDialog } from './alert-dialog.js';
import { aspectRatio } from './aspect-ratio.js';
import { avatar } from './avatar.js';
import { checkbox } from './checkbox.js';
import { collapsible } from './collapsible.js';
import { contextMenu } from './context-menu.js';
import { dialog } from './dialog.js';
import { direction } from './direction.js';
import { dropdownMenu } from './dropdown-menu.js';
import { hoverCard } from './hover-card.js';
import { label } from './label.js';
import { menubar } from './menubar.js';
import { navigationMenu } from './navigation-menu.js';
import { popover } from './popover.js';
import { progress } from './progress.js';
import { radioGroup } from './radio-group.js';
import { scrollArea } from './scroll-area.js';
import { select } from './select.js';
import { separator } from './separator.js';
import { slider } from './slider.js';
import { switchMap } from './switch.js';
import { tabs } from './tabs.js';
import { toggle } from './toggle.js';
import { toggleGroup } from './toggle-group.js';
import { tooltip } from './tooltip.js';

/**
 * Every Radix package Vue maps, by its kebab-case name, to reka-ui's parts. Radix's Slot is not here: picked by
 * `asChild` it converts natively (ir/as-child, targets/vue/slot), and rendered as a tag it stays refused, since reka-ui's
 * Slot runs a handler both set in the other order (the slot's first; Radix runs the child's first).
 */
export const VUE_RADIX: Readonly<Record<string, PackageMap>> = {
  dialog,
  popover,
  'dropdown-menu': dropdownMenu,
  tabs,
  accordion,
  switch: switchMap,
  checkbox,
  select,
  tooltip,
  slider,
  progress,
  avatar,
  separator,
  label,
  'aspect-ratio': aspectRatio,
  toggle,
  collapsible,
  'radio-group': radioGroup,
  'toggle-group': toggleGroup,
  'alert-dialog': alertDialog,
  'hover-card': hoverCard,
  'scroll-area': scrollArea,
  direction,
  'context-menu': contextMenu,
  menubar,
  'navigation-menu': navigationMenu,
};

/**
 * Mapped packages whose browser proof (tests/visual/radix.test.ts) has not passed on Vue: their maps stay in VUE_RADIX
 * (checked against the type declarations), but they are not claimed, so each is refused, with what was measured, until
 * its proof passes.
 */
export const VUE_GATED: Readonly<Record<string, string>> = {
  menubar:
    'mapped, browser proof not passed: when a click opens a menu, Radix moves focus into the menu and reka-ui keeps it on the trigger, so ArrowRight from the open menu leaves File open in reka-ui where Radix opens Edit (0.00% from that step, with the keys held as a person holds them; 48.95% to 58.23% on the later click steps)',
  'navigation-menu':
    "mapped, browser proof not passed: a click on the open trigger the pointer is over closes the menu in Radix, while reka-ui ignores a click for 300 ms after the pointer moved over the trigger, so it stays open (0.00% on that step; Enter, Escape, Tab, hover, leave and the first click matched at 100%), and reka-ui has no prop that changes this",
};

/**
 * The CSS variables reka-ui sets on the parts of the mapped packages, under `--reka-` where Radix sets the same values
 * under `--radix-` (tests/unit/radix-vue-map checks each against reka-ui's code).
 */
export const REKA_CSS_VARIABLES: ReadonlySet<string> = new Set([
  ...['accordion', 'collapsible'].flatMap((p) => [`${p}-content-height`, `${p}-content-width`]),
  ...['context-menu', 'dropdown-menu', 'hover-card', 'menubar', 'popover', 'select', 'tooltip'].flatMap((p) => [`${p}-content-available-height`, `${p}-content-available-width`, `${p}-content-transform-origin`, `${p}-trigger-height`, `${p}-trigger-width`]),
  'slider-thumb-transform',
  ...['corner-height', 'corner-width', 'thumb-height', 'thumb-width'].map((v) => `scroll-area-${v}`),
  'navigation-menu-viewport-height',
  'navigation-menu-viewport-width',
]);

/** reka-ui's part for a Radix part (undefined: none). */
function rekaPartOf(pkg: string, part: string): RekaPartMap | undefined {
  const parts = VUE_RADIX[pkg];
  return parts && Object.hasOwn(parts, part) ? parts[part] : undefined;
}

/** Vue's map of Radix (ir/radix): reka-ui, the Vue library modelled on Radix. */
export const vueRadix: RadixTarget = {
  label: 'Vue',
  library: 'reka-ui',
  packages: new Set(Object.keys(VUE_RADIX).filter((pkg) => !Object.hasOwn(VUE_GATED, pkg))),
  refusal: (pkg) => (Object.hasOwn(VUE_GATED, pkg) ? VUE_GATED[pkg] : undefined),
  mapRadixPart: rekaPartOf,
  cssVariable(name) {
    const suffix = name.startsWith('--radix-') ? name.slice('--radix-'.length) : null;
    return suffix !== null && REKA_CSS_VARIABLES.has(suffix) ? `--reka-${suffix}` : undefined;
  },
};

/** A Radix callback prop printed as the reka-ui event it maps to (`onOpenChange` → `@update:open`). */
export interface VueRadixEvent {
  /** the Vue event (`update:open`) */
  event: string;
  /** a name for a handler function the emitter writes (`OpenChange`) */
  label: string;
  handler: Extract<AttrNode, { kind: 'event' }>['handler'];
  /** a type the handler names, imported from reka-ui (`SliderRootEmits`) */
  typeImport?: string;
}

/**
 * The keys a part's props arrive under when a wrapper spreads its rest props onto it (`<SwitchPrimitive.Root
 * {...props}>`): every React name the map renames, to reka's prop name or to the listener of the event it maps to
 * (`onCheckedChange` → `onUpdate:modelValue`), printed as an object literal; '' when the map renames nothing.
 */
export function vueRadixRenames(map: RadixPartMap): string {
  const pairs: string[] = [];
  for (const [react, target] of Object.entries(map.props)) if (typeof target === 'string' && target !== react && /^[A-Za-z]\w*$/.test(react)) pairs.push(`${react}: '${target}'`);
  for (const [react, event] of Object.entries(map.events)) {
    const listener = `on${event.charAt(0).toUpperCase()}${event.slice(1)}`;
    if (listener !== react) pairs.push(`${react}: '${listener}'`);
  }
  return pairs.length ? `{ ${pairs.join(', ')} }` : '';
}

/** The helper `radixProps` (one per file that needs it): the spread props with Radix's names renamed as reka-ui names them. */
export const RADIX_PROPS_SOURCE = [
  "/** Props given under Radix's names, renamed as reka-ui names them (`checked` is its `modelValue`); any other key as it is. */",
  'function radixProps(attrs: Record<string, unknown>, names: Record<string, string>): Record<string, unknown> {',
  '  const out: Record<string, unknown> = {};',
  '  for (const [key, value] of Object.entries(attrs)) out[names[key] ?? key] = value;',
  '  return out;',
  '}',
].join('\n');

/** Radix's own focus on a left press (RadixPartMap.pressFocus), as a listener on the reka-ui part. */
export const PRESS_FOCUS_LISTENER = '@mousedown.left="focusOnPress"';

/** The helper `focusOnPress` (one per file that needs it): Radix focuses the pressed part itself, skipping Ctrl-clicks. */
export const PRESS_FOCUS_SOURCE = [
  '/** A left press focuses the part itself, as Radix does (a clicked tab then shows its focus ring); Ctrl-clicks do not. */',
  'function focusOnPress(event: MouseEvent): void {',
  '  if (!event.ctrlKey && event.currentTarget instanceof HTMLElement) event.currentTarget.focus();',
  '}',
].join('\n');

/** `DialogPrimitive.Content` from a type query's name. */
function entityName(n: t.TSEntityName): string {
  return t.isIdentifier(n) ? n.name : t.isTSQualifiedName(n) ? `${entityName(n.left)}.${n.right.name}` : '';
}

/**
 * The reka-ui props type a wrapper's rest props are, when React typed them as this very part's props
 * (`{ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>`, spread onto `<TabsPrimitive.Trigger>`):
 * `TabsTriggerProps`. Vue keeps such props in the wrapper's attrs, typed as a plain record, so a part with a required
 * prop (`value`) would not see it; the spread is typed as what React's types already knew. Null when the rest is typed
 * any other way.
 */
export function vueRadixRestType(comp: ComponentIR, el: ElementNode): string | null {
  const map = vueRadixPart(el)?.map;
  if (!map || !comp.rest) return null;
  let found = false;
  for (const type of [comp.propsType, ...comp.propsHeritage]) {
    if (!type) continue;
    t.traverseFast(type, (n) => {
      if (t.isTSTypeQuery(n) && !t.isTSImportType(n.exprName) && entityName(n.exprName) === el.tag) found = true;
    });
  }
  return found ? (map.propsType ?? `${map.name}Props`) : null;
}

/** `(value) => value !== undefined && handler(value)`: the callback with a value only (RadixPartMap.definedPayload). */
function definedOnly(handler: t.Expression, emits: string, event: string): t.Expression {
  const value = (): t.Identifier => t.identifier('value');
  // typed as reka's payload (`SliderRootEmits['update:modelValue'][0]`): a function the emitter moves into the script
  // keeps its parameter's type
  const param = value();
  param.typeAnnotation = t.tsTypeAnnotation(t.tsIndexedAccessType(t.tsIndexedAccessType(t.tsTypeReference(t.identifier(emits)), t.tsLiteralType(t.stringLiteral(event))), t.tsLiteralType(t.numericLiteral(0))));
  return t.arrowFunctionExpression([param], t.blockStatement([t.ifStatement(t.binaryExpression('!==', value(), t.identifier('undefined')), t.expressionStatement(t.callExpression(handler, [value()])))]));
}

/** `defaultOpen` → `default-open`: props in a Vue template, as Vue's style guide writes them. */
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/**
 * The element as the reka-ui part its Radix part maps to: the component to import, the attributes with Radix's prop
 * names renamed (`checked` → `model-value`, `asChild` → `as-child`, `className` stays `class`, `data-*` and `aria-*`
 * as they are) and Radix's callback props taken out as the events they map to. Null when the part is not mapped (the
 * pipeline's claimRadix reported it and left the import to the React-library guard).
 */
export function vueRadixPart(el: ElementNode): { map: RekaPartMap; attrs: AttrNode[]; events: VueRadixEvent[] } | null {
  const part = el.radix;
  const map = part ? rekaPartOf(part.pkg, part.part) : undefined;
  if (!map) return null;
  const attrs: AttrNode[] = [];
  const events: VueRadixEvent[] = [];
  const rename = (name: string): string | null => {
    if (name === 'asChild') return map.asChild ?? null;
    const target = Object.hasOwn(map.props, name) ? map.props[name] : name;
    return typeof target === 'string' ? (target === name && !Object.hasOwn(map.props, name) ? name : kebab(target)) : null;
  };
  for (const a of el.attrs) {
    if (a.kind === 'event' && Object.hasOwn(map.events, a.react)) {
      // `update:modelValue` → `update:model-value`, as Vue's style guide writes listeners in a template
      const event = (map.events[a.react] ?? a.react).split(':').map(kebab).join(':');
      const guarded = map.definedPayload?.includes(a.react) ?? false;
      const emits = `${map.name}Emits`;
      events.push({ event, label: a.react.slice(2), handler: guarded ? definedOnly(a.handler, emits, map.events[a.react] ?? a.react) : a.handler, ...(guarded ? { typeImport: emits } : {}) });
      continue;
    }
    if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') {
      // Radix renders no element for this part: a data-* attribute lands nowhere in React, so it is not printed here
      if (!map.element && /^data-/.test(a.name)) continue;
      const name = rename(a.name);
      if (name !== null) attrs.push({ ...a, name });
      continue;
    }
    attrs.push(a);
  }
  // Radix's element takes no focus where reka-ui's is tabindex="0" unless given one (RekaPartMap.noFocus): with no
  // tabindex in the source and nothing spread that could carry one, the part is given an undefined tabindex
  const named = (a: AttrNode): boolean => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && /^tab-?index$/i.test(a.name);
  if (map.noFocus && !el.attrs.some(named)) {
    if (!el.attrs.some((a) => a.kind === 'spread')) attrs.push({ kind: 'expr', name: 'tabindex', expr: t.identifier('undefined') });
    else {
      // a spread may carry a tabindex, so reka-ui's own stays unless it does: said where the part is used
      const said = `${map.name} renders tabindex="0" unless given one, where Radix's part takes no focus, and the props spread here may or may not give one, so a click inside may focus it and show a focus ring Radix does not`;
      return { map: { ...map, differs: map.differs ? `${map.differs}; ${said}` : said }, attrs, events };
    }
  }
  return { map, attrs, events };
}
