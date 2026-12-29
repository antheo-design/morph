import { TmplAstBoundAttribute, TmplAstBoundEvent, TmplAstElement, TmplAstText, TmplAstTextAttribute } from '@angular/compiler';
import * as t from '@babel/types';
import { BOOLEAN_ATTRIBUTES, componentProp } from '../../form/live/attributes.js';
import { together } from '../../form/live/listeners.js';
import { capitalize } from '../../form/live/attributes.js';
import { id, keyOf } from '../../form/live/tree.js';
import { isVoidFunction } from '../../form/live/types.js';
import { propLocal } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormAttr, FormEvent, FormNode } from '../../form/types.js';
import { isTemplate } from './component-setup.js';
import { isItsDefault } from './handed-rest.js';
import { asText, givenOn, handlerOf, Tag } from './element.js';
import { isBoxless, selected } from './host.js';
import { slotOf } from './templates.js';
import { domEventProp } from './names.js';
import { BINDING, EVENT, kindOf, type Given, type NgNode } from './nodes.js';
import type { ClassFacts, Match } from './project.js';
import type { Around, View } from './view.js';

type Slots = Extract<FormNode, { kind: 'component' }>['slots'];

/** Events of the page that go up through the elements around the one they happen on. */
const BUBBLES = new Set(
  ('click dblclick mousedown mouseup mousemove mouseover mouseout contextmenu keydown keyup keypress input change submit reset focusin focusout pointerdown pointerup pointermove pointerover ' +
    'pointerout pointercancel touchstart touchend touchmove touchcancel dragstart drag dragend dragenter dragleave dragover drop wheel copy cut paste compositionstart compositionupdate compositionend beforeinput ' +
    'animationstart animationend animationiteration transitionend select').split(' '),
);

/** Attributes that mean something on any element. */
const GLOBAL = /^(?:id|title|lang|dir|hidden|inert|role|tabindex|draggable|contenteditable|translate|slot|part|is|popover|aria-.+)$/i;

/** A component of the project: `<ui-button variant="ghost" (pressed)="save()">Save</ui-button>`. */
export function componentNode(n: TmplAstElement, match: Extract<Match, { is: 'class' }>, around: Around, view: View): FormNode[] {
  const { report } = view;
  const { site } = view.o;
  const { facts } = match;
  const props: FormAttr[] = [];
  const events: FormEvent[] = [];
  const slots: Slots = [];
  /** what the parent says of the children: whether there are any (ClassFacts.given) */
  let said: t.Expression | null = null;
  let saidIn: t.Expression | null = null;
  /** whether the element around the component is given a box here */
  let hostBox = false;
  for (const m of view.matches(n)) {
    if (m.is !== 'class' || m.facts !== facts) report.loseAll('angular-directive', 'A directive stands on this component, which the form has no word for.', n);
  }
  // a function given as an input stays a value: the component calls it and can use what it gives, which it cannot with an output
  const put = (name: string, value: t.Expression | true, at: Given): void => void props.push({ name, value, at: view.at(at) });
  for (const a of givenOn(n)) {
    report.took(a);
    if (a instanceof TmplAstBoundEvent) listener(a);
    else given(a);
  }
  if (around.spaces && isBoxless(facts) && !hostBox) {
    report.lose('angular-host-spacing', `${around.spaces} spaces what stands straight inside its element. Here that is the element Angular puts around ${facts.name}, which has no box to take the space; give it one with [style.display]="'block'".`, n);
  }
  for (const r of n.references) report.loseAll('angular-component-reference', `#${r.name} stands on a component here, and gives the class itself with everything in it.`, r);
  const node: FormNode = { kind: 'component', name: match.local, picks: null, props, events: together(events, site.table.taken), ref: null, slots: [...slots, ...givenContent()], at: view.at(n) };
  return [node];

  /** What stands between the tags, there while the parent says so. */
  function givenContent(): Slots {
    const content = contentOf(n, facts, around, view);
    const [only] = content;
    if (!facts.given || !only || !said) {
      if (facts.given && !only && !t.isBooleanLiteral(said, { value: false })) report.loseAll('angular-given-children', `Nothing stands inside <${n.name}>, and ${facts.name} is not told so; write [${facts.given.name}]="false".`, n);
      else if (saidIn) report.leftOut(saidIn);
      return content;
    }
    const test = unwrap(said);
    const [shown] = only.children;
    // its own children handed on, with what it was told of them
    if (t.isBooleanLiteral(test, { value: true }) || (t.isIdentifier(test, { name: propLocal('children') }) && only.children.length === 1 && shown?.kind === 'slot' && shown.name === 'children')) return content;
    return [{ ...only, children: [{ kind: 'when', branches: [{ test: said, children: only.children }], at: view.at(n) }] }];
  }

  function given(a: TmplAstTextAttribute | TmplAstBoundAttribute): void {
    // `<span uiAvatar>`: what makes Angular put the component there
    if (a instanceof TmplAstTextAttribute && !a.value && selected(facts.selector)?.attributes.includes(a.name)) return;
    const input = facts.inputs.find((i) => i.name === a.name);
    const isInput = input && (a instanceof TmplAstTextAttribute || a.type === BINDING.property || a.type === BINDING.twoWay);
    if (!isInput) return onHost(a);
    if (input === facts.given && a instanceof TmplAstBoundAttribute) return void ((said = view.value(a.value, around)), (saidIn = view.o.template.code.expression(a.value)));
    if (a instanceof TmplAstTextAttribute) {
      // Angular leaves an attribute that is written out on the element too, beside giving it to the input
      if (GLOBAL.test(a.name)) report.loseAll('angular-input-attribute', `${a.name} is an input of ${facts.name}, and written out like this it stands on the element Angular puts around it as well; write [${a.name}]="'…'" to give it to the input alone.`, a);
      else if (!isBoxless(facts)) report.trust('angular-input-attribute', `${a.name} is an input of ${facts.name}, and stands on its element as an attribute too, where it says nothing to the browser.`, a);
      return put(input.react, t.stringLiteral(a.value), a);
    }
    if (input === facts.rest) return rest(a);
    const handed = view.o.handed.get(a);
    if (handed) {
      const code = view.o.template.code.expression(a.value);
      if (code) report.leftOut(code);
      // the spread brings it; what is written here for when a parent gave nothing stands before the spread
      if (handed.under && !isItsDefault(handed.under, input)) props.unshift({ name: input.react, value: view.rewrite(copy(handed.under), around), at: view.at(a) });
      return;
    }
    if (input.type && isTemplate(input.type.type)) {
      const slot = slotOf(input, a, around, view);
      return slot ? void slots.push({ ...slot, after: props.length }) : void report.loseAll('angular-template-value', `${a.name} takes a template, and what it is given here is not one that stands beside this tag under a name.`, a);
    }
    const pieces = view.o.template.code.pieces(a.value);
    if (pieces) return void report.loseAll('angular-text-input', `${a.name} is given text with values in it here; put it in one expression.`, a);
    if (isVoidFunction(input.type?.type ?? null)) return put(input.react, view.value(a.value, around, true), a);
    put(input.react, (a.type === BINDING.twoWay && signalOf(a)?.read()) || view.value(a.value, around), a);
  }

  /** `[(now)]="text"`: a signal is bound as it is, and Angular reads it for the part and sets it from there. */
  function signalOf(a: TmplAstBoundAttribute): { read(): t.Expression; write(name: string): t.Expression } | null {
    const target = view.o.template.code.expression(a.value);
    if (!target || view.meaning(target, around)?.is !== 'ref') return null;
    return {
      read: () => view.rewrite(t.callExpression(target, []), around),
      write: (name) => view.rewrite(t.callExpression(t.memberExpression(copy(target), id('set')), [id(name)]), { ...around, locals: new Map(around.locals).set(name, { is: 'plain', name }) }),
    };
  }

  /** `[restProps]="{ 'aria-label': 'Close' }"`: attributes the component has no name for, each under its own. */
  function rest(a: TmplAstBoundAttribute): void {
    const value = view.value(a.value, around);
    const object = unwrap(value);
    report.trust('angular-rest-input', `The members of ${a.name} are read as attributes given to ${facts.name}, which spreads them on an element of its own.`, a);
    if (!t.isObjectExpression(object) || object.properties.some((p) => !t.isSpreadElement(p) && (!t.isObjectProperty(p) || keyOf(p) === null))) return void props.push({ name: '...', value, at: view.at(a) });
    report.took(value, object);
    for (const p of object.properties as (t.ObjectProperty | t.SpreadElement)[]) {
      if (t.isSpreadElement(p)) {
        report.took(p);
        props.push({ name: '...', value: p.argument, at: view.at(a) });
        continue;
      }
      report.took(p, p.key);
      put(componentProp(keyOf(p)!), p.value as t.Expression, a);
    }
  }

  /**
   * What is no input of the component stands on the element Angular puts around it. That element has no box of its own when
   * its host says `display: contents`, and a style of `display` gives it one again.
   */
  function onHost(a: TmplAstTextAttribute | TmplAstBoundAttribute): void {
    if (!isBoxless(facts) && (a instanceof TmplAstTextAttribute || a.type === BINDING.attribute)) {
      // the element around the component is its root in the form, and takes what a parent gives beyond the props
      return put(componentProp(a.name), a instanceof TmplAstTextAttribute ? t.stringLiteral(a.value) : asText(view.value(a.value, around), view, around), a);
    }
    const display = displayGiven(a);
    if (display) {
      hostBox = display !== 'contents';
      return report.trust('angular-host-display', `The element Angular puts around ${facts.name} is given display: ${display} here, so that it takes the place its content has in React; the form leaves that element out.`, a);
    }
    report.loseAll('angular-host-attribute', `${a.name} is no input of ${facts.name}, so it stands on the element Angular puts around it, which the form leaves out.`, a);
  }

  /** `[style.display]="'block'"` and `style="display: block"` */
  function displayGiven(a: TmplAstTextAttribute | TmplAstBoundAttribute): string | null {
    if (a instanceof TmplAstTextAttribute) return a.name === 'style' ? (/^\s*display:\s*([\w-]+)\s*;?\s*$/.exec(a.value)?.[1] ?? null) : null;
    if (a.type !== BINDING.style || a.name !== 'display' || a.unit) return null;
    const value = view.o.template.code.expression(a.value);
    const text = value && unwrap(value);
    if (!t.isStringLiteral(text)) return null;
    report.leftOut(value);
    return text.value;
  }

  function listener(a: TmplAstBoundEvent): void {
    const output = facts.outputs.find((o) => o.name === a.name);
    const model = facts.inputs.find((i) => i.model && `${i.name}Change` === a.name);
    if (a.type === EVENT.twoWay) return bothWays(a);
    if (output || model) {
      const name = output ? output.react : `on${capitalize(model!.react)}Change`;
      return void events.push({ name, handler: handlerOf(a, around, view, false), capture: false, passive: false, first: [], after: props.length, at: view.at(a) });
    }
    // no output of that name: Angular listens on the element around the component
    const root = site.project.restRoot(facts);
    const stops = /\bstop(?:Immediate)?Propagation\b/.test(site.files.text(facts.file) ?? '');
    if (a.target || !root || stops || !BUBBLES.has(a.name)) return void report.loseAll('angular-host-listener', `${facts.name} has no output ${a.name}, so this listens on the element around it, and nothing shows that the same reaches the element inside.`, a);
    report.trust('angular-host-listener', `${facts.name} has no output ${a.name}, so this listens on the element around it. Its only element inside takes what it is given beyond its inputs, and the event goes up from there, so it is read as a listener given to that.`, a);
    events.push({ name: domEventProp(a.name), handler: handlerOf(a, around, view, true), capture: false, passive: false, first: [], after: props.length, at: view.at(a) });
  }

  /** `[(open)]="menuOpen"`: the value goes in, and what comes back is written. */
  function bothWays(a: TmplAstBoundEvent): void {
    const member = n.inputs.find((i) => i.type === BINDING.twoWay && `${i.name}Change` === a.name);
    const target = member && view.o.template.code.expression(member.value);
    const prop = facts.outputs.find((o) => o.name === a.name)?.react ?? (facts.inputs.some((i) => i.model && `${i.name}Change` === a.name) ? `on${capitalize(a.name)}` : null);
    if (!target || !prop) return void report.loseAll('angular-two-way', `${facts.name} has nothing that tells of a new ${a.name.replace(/Change$/, '')}.`, a);
    const value = view.local('value', around);
    const written = signalOf(member)?.write(value) ?? view.code.assign(copy(target), id(value), { world: 'template', locals: around.locals });
    if (!written) return void report.loseAll('angular-two-way', 'What is bound here cannot be written.', a);
    events.push({ name: prop, handler: t.arrowFunctionExpression([id(value)], t.blockStatement([t.expressionStatement(written)])), capture: false, passive: false, first: [], after: props.length, at: view.at(a) });
  }
}

/** What stands between the tags of a component. Angular drops it when the component shows no content. */
function contentOf(n: TmplAstElement, facts: ClassFacts, around: Around, view: View): Slots {
  const { report } = view;
  const written = n.children.filter((c) => !(c instanceof TmplAstText && !c.value.trim()));
  if (!written.length) {
    report.took(...(n.children.filter((c) => kindOf(c) !== null) as NgNode[]));
    return [];
  }
  const places = view.o.site.project.contentPlaces(facts);
  if (!places.length || places.some((p) => p !== '*')) {
    report.loseAll('angular-content', places.length ? `${facts.name} takes what stands inside it apart by selectors, which this reader has no reading for.` : `${facts.name} shows nothing of what stands inside it.`, written[0] as NgNode);
    return [];
  }
  return [{ name: 'children', args: [], children: view.nodes(n.children, { ...around, inBlock: true }) }];
}

/** An icon of Lucide, which in Angular is written on the `<svg>` it draws. */
class IconTag extends Tag {
  protected override named(name: string): string {
    return componentProp(name);
  }
}

export function iconNode(n: TmplAstElement, matches: readonly Match[], around: Around, view: View): FormNode[] {
  const { report } = view;
  const icon = matches.find((m) => m.is === 'icon');
  const tag = new IconTag(n, matches.filter((m) => m.is !== 'icon' && m.is !== 'picked-icon'), around, view, 'icon');
  if (tag.motion.props.length) report.loseAll('angular-icon-motion', 'An icon is animated here, which the form has no place for.', n);
  if (n.children.some((c) => !(c instanceof TmplAstText && !c.value.trim()))) report.loseAll('angular-icon-content', 'Something stands inside this icon, which draws its own content.', n);
  else report.took(...(n.children as NgNode[]));
  const events = tag.events.map((e) => ({ ...e, name: domEventProp(e.name) }));
  let picks: t.Expression | null = null;
  let name = icon?.is === 'icon' ? icon.local : 'Icon';
  if (!icon) {
    const given = n.inputs.find((i) => i.name === 'lucideIcon')!;
    picks = view.value(given.value, around);
    if (t.isIdentifier(picks)) name = picks.name;
  }
  // an attribute that is on or off is text on an icon, which hands it on to its <svg>
  const props = tag.attrs.map((a) => (a.value === true && !BOOLEAN_ATTRIBUTES.has(a.name.toLowerCase()) ? { ...a, value: t.stringLiteral('') } : a));
  return [{ kind: 'component', name, picks, props, events, ref: tag.ref, slots: [], at: view.at(n) }];
}

