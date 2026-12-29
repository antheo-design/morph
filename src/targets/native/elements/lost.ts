import * as t from '@babel/types';
import { ARIA_WITHOUT_USE } from './access.js';
import { isDragTaken } from './drags.js';
import { attributeName, attributeOf, textOfAttribute, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import { tagRule } from './tags.js';

/** Attributes a phone does nothing with, and what is said about each: most only matter to a browser and are left out in silence. */

/** They are for the browser's page, its network or its search engines, or are read from the source by another pass. */
const WITHOUT_USE = new Set([
  'suppressHydrationWarning', 'suppressContentEditableWarning', 'target', 'rel', 'download', 'ping', 'hrefLang', 'media', 'referrerPolicy', 'loading', 'decoding', 'fetchPriority', 'sizes',
  'formTarget', 'formEncType', 'popoverTargetAction', 'nonce', 'slot', 'part', 'is', 'itemProp', 'itemScope', 'itemType', 'itemID', 'itemRef', 'property', 'typeof',
  'dateTime', 'cite', 'scope', 'headers', 'abbr', 'cellPadding', 'cellSpacing', 'border', 'summary', 'type', 'start', 'reversed', 'translate', 'enterKeyHint', 'accessKey', 'htmlFor', 'name', 'value', 'autoFocus', 'spellCheck',
  'autoComplete', 'acceptCharset', 'encType', 'method', 'preload', 'playsInline', 'allow', 'sandbox', 'frameBorder', 'scrolling', 'size', 'cols', 'wrap', 'list', 'capture', 'selected', 'low', 'high', 'optimum', 'closedby',
  'colSpan', 'span', 'width', 'height', 'crossOrigin', 'controlsList', 'disablePictureInPicture', 'disableRemotePlayback', 'data-lpignore', 'data-1p-ignore',
]);

/** The handler Reanimated has for a CSS event of the web: `onCSSTransitionEnd` for `onTransitionEnd`. */
export function cssEventOf(name: string): string | null {
  return /^on(?:Transition(?:Run|Start|End|Cancel)|Animation(?:Start|End|Iteration|Cancel))$/.test(name) ? `onCSS${name.slice(2)}` : null;
}

/** Handlers with nothing to run them on a phone, and why. */
const NEVER: readonly [RegExp, 'info' | 'warning' | 'error', string][] = [
  [/^onKey/, 'info', 'only text fields send keys on a phone'],
  [/^onWheel/, 'info', 'a phone has no wheel'],
  [/^onPaste/, 'warning', 'a phone pastes only into a text field: put the handler on one, or read the clipboard with expo-clipboard when a button is pressed'],
  [/^on(?:Copy|Cut)/, 'warning', 'a phone does not tell an app about them; expo-clipboard reads and writes the clipboard when asked'],
  [/^onAuxClick/, 'info', 'a finger has one button'],
  [/^on(?:GotPointerCapture|LostPointerCapture)/, 'info', 'a finger always stays with the element it went down on'],
  // what waits for the end never happens; a start is mostly only told
  [/^on(?:Animation|Transition)End/, 'error', 'this element has no CSS transition or animation of its own here that would send it, so what waits for it never happens'],
  [/^on(?:Animation|Transition)/, 'warning', 'this element has no CSS transition or animation of its own here that would send it'],
  [/^on(?:Mouse|Pointer|Touch|Click|DoubleClick|ContextMenu|Focus|Blur)/, 'warning', 'what it becomes on a phone hears no touches: put the handler on a <div> around it'],
];

/** Says what an attribute that was left out did, when that is worth knowing. `scrolls` is for an element whose own scrolling is heard. */
export function reportLost(view: FileView, element: SourceElement, attribute: t.JSXAttribute): void {
  const name = attributeName(attribute);
  const { ctx } = view;
  const { tag } = element;
  // the element itself was reported
  if (tag && tagRule(tag)?.kind === 'none') return;
  // the motion pass has it told by Reanimated
  if (ctx.plan(element.node).attrs.has(cssEventOf(name) ?? '') || ctx.plan(element.node).told?.has(cssEventOf(name) ?? '')) return;
  if (isDragTaken(attribute)) return;
  const on = `<${tag ?? element.name}>`;
  if (/^data-/.test(name) || WITHOUT_USE.has(name) || ARIA_WITHOUT_USE.has(name)) return;
  const say = (severity: 'info' | 'warning' | 'error', message: string, code = 'native-attribute'): void => ctx.report(code, severity, message, attribute);
  switch (name) {
    case 'tabIndex':
      return say('info', 'tabIndex is left out: a phone has no Tab key, and its screen readers go through the screen in order.', 'native-tab-order');
    case 'rowSpan':
      return say('warning', 'rowSpan is left out: rows on a phone do not share cells.', 'native-table');
    case 'dir':
      // `ltr` and `rtl` are read with the style of the element
      if (textOfAttribute(element.node, name) === 'auto') say('info', 'dir="auto" is left out: a phone goes by the first letter of a text by itself, and a box has the direction of the app.');
      return;
    case 'aria-invalid':
      return say('info', 'React Native has no state for a wrong value: a screen reader hears what is wrong only from the words that say so.');
    case 'draggable':
      if (!isOff(attribute)) say('warning', 'draggable moves nothing on a phone: use the drag of a gesture (react-native-gesture-handler) instead.', 'native-event');
      return;
    case 'contentEditable':
      if (!isOff(attribute)) say('error', 'This element cannot be typed in on a phone (contentEditable): use a <textarea>, which becomes a TextInput.', 'native-editable');
      return;
    case 'form':
      if (/^(?:input|select|textarea)$/.test(tag ?? '')) say('warning', `form is left out: on a phone this ${on} is sent with the form it stands in, and with none outside one: put it inside its form.`, 'native-form');
      return;
    case 'formAction':
    case 'formNoValidate':
      // on a button that sends nothing it does nothing in a browser either
      return;
    case 'formMethod':
      if (textOfAttribute(element.node, name) === 'dialog') say('warning', 'formMethod="dialog" is left out: write method="dialog" on the form, or close the dialog in the onClick of this button.', 'native-form');
      return;
    case 'popover':
      return say('error', `popover hides nothing on a phone, so this ${on} is always there: keep whether it is open in state, and show it with a condition.`, 'native-popover');
    case 'popoverTarget':
      return say('error', `popoverTarget opens nothing on a phone, so this ${on} does nothing: open the popover in its onClick, with state.`, 'native-popover');
    case 'onScroll':
      return say('warning', `onScroll does not run: this ${on} does not scroll on a phone (it has no overflow-auto or overflow-scroll).`, 'native-event');
    default:
  }
  if (/^onDrag|^onDrop/.test(name)) return dragged(view, element, attribute);
  if (/^on(?:Key(?:Down|Up)|Paste)$/.test(name) && hasFieldInside(view, element)) return;
  if (!/^on[A-Z]/.test(name)) return say('info', `${name} on ${on} has no counterpart on a phone.`);
  const [, severity, why] = NEVER.find(([pattern]) => pattern.test(name)) ?? [null, 'warning' as const, 'this element does not send it on a phone'];
  say(severity, `${name} on ${on} does not run: ${why}.`, 'native-event');
}

const isOff = (attribute: t.JSXAttribute): boolean => t.isBooleanLiteral(valueOfAttribute(attribute), { value: false }) || t.isStringLiteral(attribute.value, { value: 'false' });

/** The handlers of one drag are one loss, said once; a drop zone that also opens a picker when pressed loses nothing a phone has. */
function dragged(view: FileView, element: SourceElement, attribute: t.JSXAttribute): void {
  const { attributes } = element.node.openingElement;
  if (attributes.find((a) => t.isJSXAttribute(a) && /^onDrag|^onDrop/.test(attributeName(a))) !== attribute) return;
  const pressed = !!attributeOf(element.node, 'onClick');
  const instead = pressed ? '; pressing it still works' : '. Offer a button that picks the file or moves the item';
  view.ctx.report('native-event', pressed ? 'info' : 'warning', `${attributeName(attribute)} on <${element.tag ?? element.name}> does not run: a phone does not drag files into an app, and nothing here can be dragged${instead}.`, attribute);
}

/** Whether a text field stands inside an element: it runs the element's key handlers itself (attributes.ts). */
function hasFieldInside(view: FileView, element: SourceElement): boolean {
  return view.elements.some((e) => {
    if (e.tag !== 'input' && e.tag !== 'textarea') return false;
    for (let around = view.parentOf(e); around; around = view.parentOf(around)) if (around.node === element.node) return true;
    return false;
  });
}
