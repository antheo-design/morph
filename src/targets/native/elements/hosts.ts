import * as t from '@babel/types';
import type { ElementPlan } from '../plan.js';
import { bare, attributeOf, hasSpread, textOfAttribute, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import { isNothing, isWords, shownIn, type Shown } from './shows.js';
import { inputHost } from './controls.js';
import { isLabelHeard } from './describe.js';
import { handlerFacts } from './handlers.js';
import { askedOf, kindOfTag } from './nodes.js';
import { ANY, mayBeTag } from './dynamic.js';
import { isInSketch, sketchOf } from './sketches.js';
import { isSvgPart, svgHost } from './svg.js';
import { tagOfPart } from '../libraries/drawn.js';
import { tagRule, type TagKind } from './tags.js';

/** A component the output has in the place of a web element. */
export interface Host {
  name: string;
  /** a package, or `helper:<piece>` for one of morph's own (native-runtime/) */
  from: string;
  /** it takes the web's own attributes and translates them when it runs, because some are only known then */
  web: boolean;
  isText: boolean;
}

/** Hosts that do something else than scroll: what is in them stands in a ScrollView of its own when they scroll on the web. */
const HOLDS_SCROLL = /^(?:Form|Fieldset|Dialog|Details|Label|Button|Pressable|List)$/;
/** The same for the part of a library's component that holds its content; the list of a select scrolls by itself. */
const PART_HOLDS_SCROLL = /^helper:lib-(?!select$)[\w-]+#(?:\w+\.)?(?:(?:Sub)?Content|(?:Menu|Listbox|Combobox)(?:Items|Options)|\w*Panel|Dialog)$/;

const native = (name: string, isText = false): Host => ({ name, from: 'react-native', web: false, isText });
const helper = (piece: string, name: string): Host => ({ name, from: `helper:${piece}`, web: true, isText: false });

/** Decides what every web element of a file is, those around first: an element inside a Text is part of its sentence. */
export function decideHosts(view: FileView): Map<t.Node, Host> {
  const shown = shownIn(view);
  const hosts = new Map<t.Node, Host>();
  for (const element of view.elements) {
    const part = view.ctx.elements.get(element.node.start ?? -1);
    const holds = part?.host && (part.host.from === 'helper:sdk-parts' ? element.node.children.length > 0 : PART_HOLDS_SCROLL.test(`${part.host.from}#${part.host.part}`));
    if (part && holds && !attributeOf(element.node, 'asChild')) part.scroll = shown.factsOf(element).scroll;
    if (part?.host && tagRule(tagOfPart(view, element) ?? '')?.kind === 'link' && isInText(view, element, hosts) && shown.canBeText(element)) {
      part.isText = true;
    }
    if (element.tag === null && !mayBeTag(view, element)) continue;
    if (isInSketch(view, element)) continue;
    const plan = view.ctx.plan(element.node);
    const inText = isInText(view, element, hosts);
    const host = element.tag === null ? ANY : hostOf(view, shown, element, plan, inText);
    // a tag the libraries pass took over keeps what that pass said
    if (plan.host || !host) continue;
    hosts.set(element.node, host);
    plan.host = { name: host.name, from: host.from, form: host.from === 'react-native-webview' || host.name === 'Frame' ? 'web-view' : host.from === 'expo-video' ? 'module' : 'native' };
    plan.isText = host.isText;
    plan.inSentence = inText && !host.isText;
    if (HOLDS_SCROLL.test(host.name) && !plan.inSentence) plan.scroll = shown.factsOf(element).scroll;
  }
  return hosts;
}

/** Whether the element stands directly inside a Text, with nothing between but fragments and components that only pass on. */
function isInText(view: FileView, element: SourceElement, hosts: Map<t.Node, Host>): boolean {
  for (let around = view.parentOf(element); around; around = view.parentOf(around)) {
    if (around.tag !== null) {
      const rule = tagRule(around.tag);
      if (rule?.kind === 'children') continue;
      return hosts.get(around.node)?.isText ?? false;
    }
    // a link of a router among words is a Text itself
    if (view.ctx.elements.get(around.node.start ?? -1)?.isText) return true;
    if (!/^(?:React\.)?(?:Fragment|Suspense|StrictMode)$|\.Provider$|^AnimatePresence$/.test(around.name)) return false;
  }
  return false;
}

function hostOf(view: FileView, shown: Shown, element: SourceElement, plan: ElementPlan, inText: boolean): Host | null {
  const { node } = element;
  const tag = element.tag ?? '';
  if (isSvgPart(view, element)) return svgHost(tag);
  const kind = tagRule(tag)?.kind;
  if (kind === undefined || kind === 'none') return native('View');
  const facts = shown.factsOf(element);
  const open = hasSpread(node);
  if (attributeOf(node, 'dangerouslySetInnerHTML')) return helper('element-web', 'Html');

  switch (kind) {
    case 'nothing':
    case 'children':
    case 'break':
    case 'soft-break':
      return null;
    // the skin pass names the one that draws as the code does
    case 'canvas':
      return helper('element-canvas', 'CanvasView');
    case 'cols':
      return helper('look-table', 'Cols');
    case 'col':
      for (const name of ['width', 'span']) {
        const written = attributeOf(node, name);
        if (written) plan.attrs.set(name, valueOfAttribute(written));
      }
      return helper('look-table', 'Col');
    case 'input':
    case 'textarea':
      return inputHost(view, element);
    case 'select':
      return helper('form-select', 'Select');
    case 'option':
      return helper('form-select', 'Option');
    case 'option-group':
      return helper('form-select', 'OptionGroup');
    case 'form':
      return helper('form-form', 'Form');
    case 'fieldset':
      return attributeOf(node, 'disabled') || open ? helper('form-form', 'Fieldset') : native('View');
    case 'meter':
      return helper('element-meter', 'Meter');
    case 'details':
      return helper('element-details', 'Details');
    case 'summary':
      return helper('element-details', 'Summary');
    case 'dialog':
      return helper('element-dialog', 'Dialog');
    case 'video':
      return helper('element-media', 'Video');
    case 'audio':
      return helper('element-media', 'Audio');
    case 'frame':
      return helper('element-web', 'Frame');
    case 'svg':
      return sketchOf(view, element) ? { ...helper('element-sketch', 'Sketch'), web: false } : svgHost('svg');
    case 'image':
      return open || isPressed(node) || !hasBothSizes(node, facts.sized) || isAsked(view, element) || readsEvent(view, element, ['onLoad', 'onError']) ? helper('element-image', 'Picture') : native('Image');
    case 'list':
      if (facts.marker !== 'disc' && facts.marker !== 'decimal') return flowHost(shown, element, plan, inText, kind, open);
      return helper('element-list', 'List');
    case 'label':
      return labelHost(view, shown, element, open);
    case 'button':
      if (isAsked(view, element)) return helper('form-form', 'Button');
      if (shown.words.has(node) && !open) return native('Text', true);
      return open || sendsForm(view, element) || isLabelled(view, element) ? helper('form-form', 'Button') : native('Pressable');
    default:
      return flowHost(shown, element, plan, inText, kind, open);
  }
}

/** Boxes and text: everything that is only a place for what is in it. */
function flowHost(shown: Shown, element: SourceElement, plan: ElementPlan, inText: boolean, kind: TagKind, open: boolean): Host {
  const { node } = element;
  const facts = shown.factsOf(element);
  const inside = shown.children(node, element.scope);
  const phrase = kind === 'phrase' || kind === 'inline' || kind === 'link';
  const words = kind !== 'cell' && shown.canBeText(element, inText) && (isWords(inside) ? !inside.open || phrase || inText : inside.open && (phrase || inText));
  // an inline element with nothing in it is nothing either
  if (words || (isNothing(inside) && !facts.styled && inText)) return native('Text', true);
  // a ScrollView hears no press; one whose node is asked to scroll has to be it all the same
  if (facts.scroll && !inText && (!isPressed(node) || attributeOf(node, 'ref'))) {
    plan.scroll = facts.scroll;
    return native('ScrollView');
  }
  // what is in a link that hands on all it is given can be words
  if (kind === 'link') return inside.open && !node.children.length && !attributeOf(node, 'children') ? helper('element-anchor', 'Anchor') : native('Pressable');
  if (open) return helper('element-box', 'Box');
  return native(isPressed(node) ? 'Pressable' : 'View');
}

/** Whether code may ask the element's node for what React Native's own does not have: a button for `click()`, a picture for its size. */
function isAsked(view: FileView, element: SourceElement): boolean {
  return !!attributeOf(element.node, 'ref') && askedOf(view.ctx.conversion).has(kindOfTag(element.tag ?? ''));
}

/** Whether one of these handlers does something with its event. */
function readsEvent(view: FileView, element: SourceElement, names: readonly string[]): boolean {
  return names.some((name) => {
    const handler = attributeOf(element.node, name);
    return handler && !handlerFacts(view, valueOfAttribute(handler), element.scope).plain;
  });
}

/** Whether the element has a handler a press starts. */
export function isPressed(node: t.JSXElement): boolean {
  return ['onClick', 'onDoubleClick', 'onContextMenu'].some((name) => attributeOf(node, name));
}

/**
 * A label that is only words needs no box; one around its control passes a press on to it, and one whose control is in
 * another component tells it its words when it runs.
 */
function labelHost(view: FileView, shown: Shown, element: SourceElement, open: boolean): Host {
  const inside = shown.children(element.node, element.scope);
  if (attributeOf(element.node, 'htmlFor') && !isLabelHeard(view, element)) return helper('form-label', 'Label');
  return !open && isWords(inside) && !inside.open && !inside.atom && shown.canBeText(element, false) ? native('Text', true) : helper('form-label', 'Label');
}

/** Whether a label elsewhere names a button by its id: a press on the label is then a press on the button. */
function isLabelled(view: FileView, element: SourceElement): boolean {
  const own = attributeOf(element.node, 'id');
  if (!own) return false;
  const code = (a: t.JSXAttribute): string => view.ctx.code.slice(a.value?.start ?? 0, a.value?.end ?? 0);
  return view.elements.some((e) => {
    const names = e.tag === 'label' ? attributeOf(e.node, 'htmlFor') : undefined;
    return !!names && code(names) === code(own);
  });
}

/** Whether a button may send or reset a form: its type says so, or it has none and the conversion has a form it can be in. */
function sendsForm(view: FileView, element: SourceElement): boolean {
  const type = attributeOf(element.node, 'type');
  const written = textOfAttribute(element.node, 'type');
  if (written !== null) return written !== 'button';
  if (attributeOf(element.node, 'form') || attributeOf(element.node, 'formAction')) return true;
  if (type) return !t.isIdentifier(bare(valueOfAttribute(type)), { name: 'undefined' });
  for (const ctx of view.ctx.conversion.files.values()) if (/<form\b|\.form\b/.test(ctx.code)) return true;
  return false;
}

/** A picture whose box is known before it has loaded. */
function hasBothSizes(node: t.JSXElement, styled: { width: boolean; height: boolean }): boolean {
  return (['width', 'height'] as const).every((name) => styled[name] || attributeOf(node, name));
}
