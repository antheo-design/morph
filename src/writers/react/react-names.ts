/**
 * React's spelling of attributes and events. The form has HTML and DOM names (types.ts); JSX wants React's, which are the DOM
 * property names where those exist and camel case for every hyphenated SVG attribute React knows.
 */

/** Attributes React writes with a capital somewhere. HTML reads them without case, so the form has them in lower case. */
const CAPITALS =
  'acceptCharset accessKey allowFullScreen autoCapitalize autoComplete autoCorrect autoFocus autoPlay autoSave cellPadding cellSpacing charSet classID colSpan contentEditable ' +
  'contextMenu controlsList crossOrigin dateTime disablePictureInPicture disableRemotePlayback encType enterKeyHint fetchPriority formAction formEncType formMethod formNoValidate formTarget ' +
  'frameBorder hrefLang imageSizes imageSrcSet inputMode itemID itemProp itemRef itemScope itemType keyParams keyType marginHeight marginWidth maxLength mediaGroup minLength noModule noValidate ' +
  'playsInline popoverTarget popoverTargetAction radioGroup readOnly referrerPolicy rowSpan spellCheck srcDoc srcLang srcSet tabIndex useMap';

/** Hyphenated names React has a camel case name for. Any other hyphen (`data-id`, `aria-label`, one of the author's own) stays. */
const HYPHENS =
  'accept-charset http-equiv accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering ' +
  'dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name ' +
  'glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start mask-type overline-position ' +
  'overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset ' +
  'stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering transform-origin underline-position underline-thickness unicode-bidi ' +
  'unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode x-height xlink:actuate xlink:arcrole ' +
  'xlink:href xlink:role xlink:show xlink:title xlink:type xml:base xml:lang xml:space xmlns:xlink';

const REACT_NAME = new Map<string, string>([
  ...CAPITALS.split(' ').map((n) => [n.toLowerCase(), n] as const),
  ...HYPHENS.split(' ').map((n) => [n, n.replace(/[-:](.)/g, (_, c: string) => c.toUpperCase())] as const),
  ['class', 'className'],
  ['for', 'htmlFor'],
]);

export const SVG_TAGS: ReadonlySet<string> = new Set(
  ('svg g path circle ellipse line polyline polygon rect text tspan textPath defs symbol use marker mask pattern clipPath linearGradient radialGradient stop filter feBlend feColorMatrix ' +
    'feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode ' +
    'feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence foreignObject image switch view desc metadata animate animateMotion animateTransform mpath set').split(' '),
);

/** Names an SVG element shares with HTML ones; its others keep the case they are written in (`viewBox`, `gradientUnits`). */
const ANYWHERE = new Set(['class', 'tabindex', 'crossorigin']);

/** The name of an attribute in JSX. */
export function reactAttribute(name: string, tag: string): string {
  // a custom element gets its attributes as they are written, and React sets `class` for `className` there too
  if (tag.includes('-')) return name === 'class' ? 'className' : name;
  if (SVG_TAGS.has(tag) && !/[-:]/.test(name) && !ANYWHERE.has(name)) return name;
  return REACT_NAME.get(name) ?? name;
}

/** React's event props, by the DOM event each one listens to. `change` and `input` depend on the element (reactEvent). */
const EVENTS = new Map(
  (
    'click dblclick=DoubleClick contextmenu=ContextMenu auxclick=AuxClick mousedown=MouseDown mouseup=MouseUp mousemove=MouseMove mouseenter=MouseEnter mouseleave=MouseLeave mouseover=MouseOver mouseout=MouseOut ' +
    'pointerdown=PointerDown pointerup=PointerUp pointermove=PointerMove pointerenter=PointerEnter pointerleave=PointerLeave pointerover=PointerOver pointerout=PointerOut pointercancel=PointerCancel ' +
    'gotpointercapture=GotPointerCapture lostpointercapture=LostPointerCapture touchstart=TouchStart touchend=TouchEnd touchmove=TouchMove touchcancel=TouchCancel wheel scroll scrollend=ScrollEnd ' +
    'keydown=KeyDown keyup=KeyUp keypress=KeyPress beforeinput=BeforeInput input submit reset invalid focusin=Focus focusout=Blur copy cut paste compositionstart=CompositionStart compositionupdate=CompositionUpdate ' +
    'compositionend=CompositionEnd select drag dragstart=DragStart dragend=DragEnd dragenter=DragEnter dragleave=DragLeave dragover=DragOver dragexit=DragExit drop load error toggle beforetoggle=BeforeToggle ' +
    'play pause ended playing waiting seeking seeked stalled suspend abort emptied encrypted progress timeupdate=TimeUpdate volumechange=VolumeChange ratechange=RateChange durationchange=DurationChange ' +
    'loadedmetadata=LoadedMetadata loadeddata=LoadedData loadstart=LoadStart canplay=CanPlay canplaythrough=CanPlayThrough close cancel resize animationstart=AnimationStart animationend=AnimationEnd ' +
    'animationiteration=AnimationIteration animationcancel=AnimationCancel transitionstart=TransitionStart transitionrun=TransitionRun transitionend=TransitionEnd transitioncancel=TransitionCancel'
  )
    .split(' ')
    .map((entry): [string, string] => {
      const [name = '', reactName] = entry.split('=');
      return [name, `on${reactName ?? name.charAt(0).toUpperCase() + name.slice(1)}`];
    }),
);

/** What is known of a field's kind: its `type` where that is written, null where only the program knows. */
export type FieldType = string | null | undefined;

/**
 * The prop that hears a DOM event, or null when React has none that hears exactly that.
 *
 * On a text field `onChange` is the DOM's `input`. A select and a file field call it on `change`, a checkbox and a radio on
 * the click that sends both. The DOM's own `change` of a text field, which comes when it is left, has no prop.
 */
export function reactEvent(name: string, tag: string, type: FieldType, capture = false): string | null {
  let prop = EVENTS.get(name) ?? null;
  if (name === 'input' && (tag === 'textarea' || (tag === 'input' && type !== 'file'))) prop = 'onChange';
  if (name === 'change') prop = tag === 'select' || (tag === 'input' && /^(checkbox|radio|file)$/.test(type ?? '')) ? 'onChange' : null;
  return prop && capture ? `${prop}Capture` : prop;
}
