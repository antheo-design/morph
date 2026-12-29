/**
 * The names of attributes and events: a form gives a component's public names in React's spelling (`className`, `onKeyDown`)
 * and an element's attributes in HTML's (`class`, `tabindex`). Frameworks write them in either.
 */
export function camelize(name: string): string {
  return name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
}

export function hyphenate(name: string): string {
  return name.replace(/\B([A-Z])/g, '-$1').toLowerCase();
}

export function capitalize(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** HTML and SVG attributes whose React prop is not the attribute in lower case. */
const REACT_ATTRIBUTES: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  'accept-charset': 'acceptCharset',
  'http-equiv': 'httpEquiv',
  ...Object.fromEntries(
    (
      'accessKey allowFullScreen autoCapitalize autoComplete autoCorrect autoFocus autoPlay cellPadding cellSpacing charSet classID ' +
      'colSpan contentEditable contextMenu controlsList crossOrigin dateTime encType enterKeyHint fetchPriority formAction ' +
      'formEncType formMethod formNoValidate formTarget frameBorder hrefLang inputMode itemID itemProp itemRef itemScope itemType ' +
      'keyParams keyType marginHeight marginWidth maxLength mediaGroup minLength noModule noValidate playsInline popoverTarget ' +
      'popoverTargetAction radioGroup readOnly referrerPolicy rowSpan spellCheck srcDoc srcLang srcSet tabIndex useMap'
    )
      .split(' ')
      .map((name) => [name.toLowerCase(), name]),
  ),
};

const HTML_ATTRIBUTES = new Map(Object.entries(REACT_ATTRIBUTES).map(([html, react]) => [react, html]));

/** The React prop for an attribute given to a component (`tabindex`, `stroke-width`, `aria-label`, `data-id`). */
export function componentProp(name: string): string {
  const known = REACT_ATTRIBUTES[name];
  if (known) return known;
  return /^(aria|data)-/.test(name) ? name : camelize(name);
}

/** The HTML attribute for a name written on an element, where Vue also takes the DOM property (`:className`, `:tabIndex`). */
export function elementAttribute(name: string): string {
  const html = HTML_ATTRIBUTES.get(name);
  if (html) return html;
  // Vue sets `:ariaLabel` through the DOM property of that name, which reflects aria-label
  return /^aria[A-Z]/.test(name) ? `aria-${name.slice(4).toLowerCase()}` : name;
}

/** Attributes that are on or off: written bare they are on, whatever text they hold. */
export const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set(
  ('allowfullscreen async autofocus autoplay checked controls default defer disabled disablepictureinpicture disableremoteplayback formnovalidate ' +
    'hidden inert ismap itemscope loop multiple muted nomodule novalidate open playsinline readonly required reversed scoped seamless selected').split(' '),
);

/** Events of the page whose React name has more capitals than the event: `keydown` is `onKeyDown`. */
export const REACT_EVENTS: ReadonlyMap<string, string> = new Map(
  (
    'KeyDown KeyUp KeyPress MouseDown MouseUp MouseMove MouseEnter MouseLeave MouseOver MouseOut ContextMenu PointerDown PointerUp PointerMove PointerEnter PointerLeave ' +
    'PointerOver PointerOut PointerCancel GotPointerCapture LostPointerCapture TouchStart TouchEnd TouchMove TouchCancel DragStart DragEnd DragEnter DragLeave DragOver ' +
    'AnimationStart AnimationEnd AnimationIteration TransitionEnd CompositionStart CompositionEnd CompositionUpdate BeforeInput TimeUpdate VolumeChange LoadedData LoadedMetadata'
  )
    .split(' ')
    .map((name): [string, string] => [name.toLowerCase(), `on${name}`]),
).set('dblclick', 'onDoubleClick');

/** The name of a component that has only a file: `price-card.vue` and `PriceCard.svelte` are both PriceCard. */
export function componentName(file: string): string {
  const base = (file.split(/[\\/]/).pop() ?? '').replace(/\.\w+$/, '');
  const folder = file.split(/[\\/]/).at(-2) ?? '';
  const words = (base === 'index' && folder ? folder : base).split(/[^A-Za-z0-9]+/).filter(Boolean);
  const name = words.map(capitalize).join('');
  return /^[A-Z]/.test(name) ? name : `Component${name}`;
}
