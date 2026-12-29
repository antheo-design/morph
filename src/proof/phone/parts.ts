/**
 * What stands for what between a page and a phone. A phone has no tags: a box is a View, words are a Text, and what an
 * element means is said by its role. So both files are reduced to the same few kinds of parts, and these tables say how.
 *
 * They are written from the documentation of React Native, of HTML and of ARIA in HTML, and from what each helper file
 * says it does. Nothing here is taken from the writer that makes the files.
 */

/**
 * What a part is once it is reduced. `box`: only holds other parts, unless it has a role, an event or a state. `deaf`: React
 * Native has no press for it, so an `onPress` written there never runs.
 */
export type Meaning =
  /** `link`: it is one for a screen reader once it has an address */
  | { kind: 'box'; role?: string; link?: true; /** props the part has by itself */ is?: Readonly<Record<string, string>>; deaf?: true }
  | { kind: 'element'; tag: string; is?: Readonly<Record<string, string>>; deaf?: true }
  | { kind: 'presence' }
  /** shows the component it is given as `as` */
  | { kind: 'as' }
  /** a part of a drawing, by the tag SVG has for it */
  | { kind: 'drawing'; tag: string }
  /** a drawing that is handed over as its text, in the prop `svg` */
  | { kind: 'sketch' }
  /** the markup that a text holds, in the prop `html` */
  | { kind: 'html' }
  /** there for the platform only: it shows nothing of the component */
  | { kind: 'nothing' };

const box: Meaning = { kind: 'box' };
const deafBox: Meaning = { kind: 'box', deaf: true };
const element = (tag: string, is?: Record<string, string>): Meaning => ({ kind: 'element', tag, ...(is ? { is } : {}) });
const deaf = (part: ReturnType<typeof element>): Meaning => ({ ...part, deaf: true }) as Meaning;

const NATIVE: Record<string, Meaning> = {
  View: deafBox, Text: box, Pressable: box, ScrollView: deafBox, SafeAreaView: deafBox, KeyboardAvoidingView: deafBox, TouchableOpacity: box, TouchableWithoutFeedback: box,
  TextInput: element('input'), Image: deaf(element('img')), ImageBackground: deaf(element('img')), Switch: deaf(element('input', { type: 'checkbox' })),
};

/** The helper files that go with a component, by file and export. */
const HELPERS: Record<string, Record<string, Meaning>> = {
  'element-box': { Box: box },
  'element-image': { Image: element('img'), Picture: element('img') },
  'element-image-at': { PictureAt: element('img') },
  'element-anchor': { Anchor: { kind: 'box', link: true } },
  'element-any': { Element: { kind: 'as' } },
  'element-sketch': { Sketch: { kind: 'sketch' } },
  'canvas-2d': { Canvas2D: element('canvas') },
  'canvas-any': { Canvas: element('canvas') },
  // code of the page makes it, so its markup has none, and that is what the two differ in
  'canvas-made': { CanvasesIn: element('canvas') },
  'canvas-webgl': { WebGLCanvas: element('canvas') },
  'element-canvas': { Canvas: element('canvas'), CanvasView: element('canvas') },
  'element-gradient': { LinearSpread: { kind: 'drawing', tag: 'linearGradient' }, RadialSpread: { kind: 'drawing', tag: 'radialGradient' } },
  'element-details': { Details: box, Summary: { kind: 'box', role: 'button' } },
  'element-drawing': { Drawing: { kind: 'drawing', tag: 'svg' } },
  'element-dialog': { Dialog: { kind: 'box', role: 'dialog' } },
  'element-list': { List: { kind: 'box', role: 'list' } },
  'element-media': { Video: element('video'), Audio: element('audio') },
  'element-meter': { Meter: { kind: 'box', role: 'progressbar' } },
  'element-web': { Frame: element('iframe'), Html: { kind: 'html' } },
  'browser-press': { OutsidePress: { kind: 'nothing' } },
  'browser-scroll': { PageScroll: box },
  'text-scope': { TextScope: box, ScopedText: box, ScopedInput: element('input'), ScopedIcon: { kind: 'as' } },
  'text-content': { Content: box },
  'look-overlay': { Overlay: box, OverlayHost: box },
  'look-grid': { Grid: box, Cell: box },
  'look-table': { Cols: box, Col: box },
  'look-mask-layers': { MaskCover: { kind: 'nothing' } },
  'look-frames': { StyleFrames: { kind: 'nothing' } },
  'skin-paint': { Sweep: { kind: 'nothing' } },
  'skin-layers': { Layers: { kind: 'nothing' } },
  'skin-frost': { Frost: { kind: 'nothing' } },
  'skin-wipe': { Wipe: { kind: 'nothing' } },
  'motion-elements': { MotionView: deafBox, MotionAutoView: deafBox, MotionText: box, MotionPressable: box, MotionScrollView: deafBox, MotionImage: deaf(element('img')), MotionTextInput: element('input') },
  'motion-press': { MovingPressable: box },
  'motion-ref': { MovingView: box, MovingText: box, MovingImage: element('img'), MovingScrollView: box },
  'motion-row': { MovingRow: box },
  'motion-drag': { DragSurface: box },
  'motion-scroll': { MotionScroll: box },
  'motion-presence': { AnimatePresence: { kind: 'presence' } },
  'motion-svg': { MovingSvg: { kind: 'as' } },
  'form-form': { Button: { kind: 'box', role: 'button' }, Form: { kind: 'box', role: 'form' }, Fieldset: { kind: 'box', role: 'group' } },
  'form-text': { TextField: element('input') },
  'form-input': { Input: element('input'), TextArea: element('textarea') },
  'form-date': { DateField: element('input') },
  'form-choice': { Checkbox: element('input', { type: 'checkbox' }), Radio: element('input', { type: 'radio' }) },
  'form-range': { Range: element('input', { type: 'range' }) },
  'form-file': { FileField: element('input', { type: 'file' }) },
  'form-hidden': { Hidden: element('input', { type: 'hidden' }) },
  'form-select': { Select: element('select'), Option: element('option'), OptionGroup: element('optgroup') },
  'form-label': { Label: box },
};

/** What a part is that only stands around another one, or is one with more to it. */
export type HeldAs =
  /** it shows what stands in it; `setter`: that is told yes or no by a function it is given */
  | { kind: 'around'; setter?: true }
  /** it is the part named in this prop, or a View when none is; `drops`: what is said about its looks alone */
  | { kind: 'host'; prop: string; usual: string | null; drops?: ReadonlySet<string> }
  /** it shows the value in this prop */
  | { kind: 'value'; prop: string }
  /** HTML's drag and drop for the element in it, in the prop `drag` */
  | { kind: 'drags' };

const around: HeldAs = { kind: 'around' };
const host = (prop: string, usual: string | null = null): HeldAs => ({ kind: 'host', prop, usual });
const shape: HeldAs = { kind: 'host', prop: 'as', usual: null, drops: new Set(['origin', 'box', 'parts', 'runs', 'changes', 'change']) };

const HELD: Record<string, Record<string, HeldAs>> = {
  'element-drag': { Drags: { kind: 'drags' } },
  'element-hand': { Handed: around },
  'element-known': { Known: around },
  'element-made': { MadeList: around },
  'element-play': { Playing: around },
  'element-showing': { Showing: around },
  'element-stroke': { StrokeFirst: around },
  'element-words': { WrittenWords: around },
  'look-calm': { Calm: around },
  'look-contain': { ContainerScope: around },
  'look-deep': { Deep: host('is', 'View') },
  'look-grid': { Ordered: around },
  'look-group': { GroupScope: around, AskHere: around },
  'look-holds': { HoldScope: around, Holdable: around },
  'look-held': { Held: { kind: 'around', setter: true } },
  'look-line': { MeasuredLine: shape },
  'look-mask': { Faded: around, GradientText: around },
  'look-mask-layers': { MaskLayers: around },
  'look-now': { Now: around },
  'look-place': { AtPlace: around },
  'look-reflect': { Reflected: around },
  'look-shape': { PlacedShape: shape, MovingShape: shape, TurningShape: shape },
  'look-snap': { SnapScroll: host('of', 'ScrollView') },
  'look-spare': { Spared: host('spared', 'View') },
  'look-sticky': { Sticky: host('of', 'View') },
  'look-table': { MeasuredTable: host('of', 'View'), MeasuredRow: host('of', 'View'), MeasuredCell: host('of', 'View') },
  'look-vars': { VarScope: around },
  'look-zoom': { Zoomed: host('of', 'View') },
  'motion-element': { MotionNumber: { kind: 'value', prop: 'value' } },
  'skin-backed': { Backed: host('scroll') },
  'skin-box': { Skin: host('of') },
  'skin-filter': { Filtered: host('filtered') },
  'skin-filter-moves': { MovingFiltered: host('of') },
  'skin-lines': { PerLine: host('of') },
  'skin-mask': { Masked: host('of') },
  'skin-moves': { MovingMasked: host('of'), MovingWords: host('of') },
  'skin-outline': { Outlined: host('lettered') },
  'skin-paint': { Glow: host('of') },
  'skin-shape': { Shape: around },
  'text-scope': { AskText: around, PageText: around },
};

export const heldAs = (file: string, imported: string): HeldAs | null => HELD[file]?.[imported] ?? null;

/** Components of a library that go by the same name on both sides, and are compared as the components they are. */
export const SAME_COMPONENT = /^(?:lib-|motion-(?:config|layout)$)/;

const RADIX = new Set(
  'accordion alert-dialog aspect-ratio avatar checkbox collapsible context-menu dialog direction dropdown-menu hover-card label menubar navigation-menu popover progress radio-group scroll-area select separator slider slot switch tabs toast toggle toggle-group tooltip visually-hidden'.split(' '),
);
const LIBRARIES: Readonly<Record<string, readonly string[]>> = {
  command: ['cmdk'], drawer: ['vaul'], sonner: ['sonner'], 'hot-toast': ['react-hot-toast'], 'input-otp': ['input-otp'], 'day-picker': ['react-day-picker'], dropzone: ['react-dropzone'],
  resizable: ['react-resizable-panels'], embla: ['embla-carousel-react'], 'embla-autoplay': ['embla-carousel-autoplay'], swiper: ['swiper/react'], uuid: ['uuid'],
  'next-link': ['next/link'], 'next-image': ['next/image', 'next/legacy/image'], 'next-navigation': ['next/navigation'], 'next-router': ['next/router'], 'next-themes': ['next-themes'],
  'next-dynamic': ['next/dynamic'], 'next-form': ['next/form'], 'react-router': ['react-router-dom', 'react-router'], 'react-router-app': ['react-router-dom', 'react-router'], 'tanstack-router': ['@tanstack/react-router'],
};

/**
 * The packages of the web that a helper file is for: it has their names, with the same props. That it does what they do
 * is taken on trust, and the report says so.
 */
export function librariesOf(file: string): readonly string[] {
  const name = file.replace(/^lib-/, '');
  if (name === file) return [];
  return name.startsWith('headless') ? ['@headlessui/react'] : RADIX.has(name) ? [`@radix-ui/react-${name}`] : (LIBRARIES[name] ?? []);
}

const HELPER_FILE = /(?:^|\/)morph-native\/([\w-]+?)(?:\.tsx?)?$/;

/** The helper file an import leads to, by its name; null for any other import. */
export const helperFile = (from: string): string | null => HELPER_FILE.exec(from)?.[1] ?? null;

/** What a part imported by this name is; null when the tables have no word for it. */
export function partOf(from: string, imported: string): Meaning | null {
  if (from === 'react-native') return NATIVE[imported] ?? null;
  if (from === 'react-native-svg') return { kind: 'drawing', tag: imported === 'default' ? 'svg' : imported[0]!.toLowerCase() + imported.slice(1) };
  const file = helperFile(from);
  if (file) return HELPERS[file]?.[imported] ?? null;
  return null;
}

/** `createMotion(View)` and its like give the same part, which can move now. */
export const MAKES_MOVING: Record<string, ReadonlySet<string>> = {
  'motion-element': new Set(['createMotion']),
  'motion-press': new Set(['createMoving']),
  'motion-shape': new Set(['createMotionShape']),
};

/** Helpers that turn an object of HTML attributes into the props of a native part: what they are given is what the element has. */
export const TAKES_ATTRIBUTES: ReadonlySet<string> = new Set(['textProps', 'viewProps', 'scrollProps', 'pressableProps', 'imageProps', 'linkProps', 'given', 'accessibility', 'svgProps', 'svgTextProps', 'shapeProps']);

/** The attribute that says how many of the parts around one hear a press on it as well; the reduction writes it. */
export const REACHES = 'press-also-reaches';

/** Roles the tags have by themselves (ARIA in HTML). */
export const ROLES: Readonly<Record<string, string>> = {
  button: 'button', nav: 'navigation', ul: 'list', ol: 'list', menu: 'list', li: 'listitem', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
  header: 'banner', footer: 'contentinfo', aside: 'complementary', main: 'main', article: 'article', form: 'form', fieldset: 'group', hr: 'separator', dialog: 'dialog', output: 'status',
  table: 'table', caption: 'caption', thead: 'rowgroup', tbody: 'rowgroup', tfoot: 'rowgroup', tr: 'row', th: 'columnheader', td: 'cell', progress: 'progressbar', meter: 'meter', search: 'search',
  // no role of ARIA, but every browser has it pressed as one
  summary: 'button',
};

/** Tags that stay what they are; every other one is a box. */
export const KEPT_TAGS: ReadonlySet<string> = new Set(['input', 'textarea', 'select', 'option', 'optgroup', 'img', 'video', 'audio', 'canvas', 'iframe']);

/** Roles a phone's screen reader says or acts on. The others tell it nothing, so a file may leave them out. */
export const SPOKEN: ReadonlySet<string> = new Set(['alert', 'button', 'checkbox', 'combobox', 'heading', 'img', 'link', 'list', 'menu', 'menubar', 'menuitem', 'progressbar', 'radio', 'radiogroup', 'scrollbar', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'tablist', 'timer', 'toolbar', 'grid']);

/** Attributes of a field that a phone's field takes too: it keeps the browser's names for them. */
export const FIELD_PROPS: ReadonlySet<string> = new Set(['type', 'value', 'checked', 'defaultvalue', 'defaultchecked', 'disabled', 'readonly', 'placeholder', 'name', 'required', 'min', 'max', 'step', 'minlength', 'maxlength', 'pattern', 'multiple', 'accept', 'rows', 'autofocus', 'autocomplete', 'id', 'label', 'selected', 'src', 'alt', 'hidden']);

/** Attributes any other part has on both sides. */
export const PART_PROPS: ReadonlySet<string> = new Set(['disabled', 'aria-label', 'aria-hidden', 'aria-expanded', 'aria-checked', 'aria-selected', 'aria-busy', 'aria-disabled', 'aria-modal', 'aria-live', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext', 'href', 'for', REACHES]);

/** React Native's older names. */
export const RENAMED: Readonly<Record<string, string>> = { accessibilitylabel: 'aria-label', accessibilityrole: 'role', nativeid: 'id', editable: 'readonly', source: 'src' };

/** What only a part that takes presses calls. A finger itself (`onTouchStart`) reaches every part. */
export const PRESSES: ReadonlySet<string> = new Set(['onPress', 'onLongPress', 'onPressIn', 'onPressOut']);

/** How a phone says the events of a page. */
export const NATIVE_EVENTS: Readonly<Record<string, string>> = { onPress: 'click', onLongPress: 'contextmenu', onPressIn: 'touchstart', onPressOut: 'touchend', onTouchStart: 'touchstart', onTouchMove: 'touchmove', onTouchEnd: 'touchend', onTouchCancel: 'touchcancel' };

/** One finger is a pointer, a mouse and a touch at once, so on both sides these are the same event. */
export const FINGER: Readonly<Record<string, string>> = {
  pointerdown: 'touchstart', mousedown: 'touchstart', pointermove: 'touchmove', mousemove: 'touchmove', pointerup: 'touchend', mouseup: 'touchend', pointercancel: 'touchcancel', lostpointercapture: 'touchend',
};
/** Keys on a part that is no text field: a phone has none to press there. */
export const KEYS: ReadonlySet<string> = new Set(['keydown', 'keyup', 'keypress']);
/** Files and text dragged over from another window. */
export const DRAGGED_OVER: ReadonlySet<string> = new Set(['dragenter', 'dragover', 'dragleave', 'drop']);

/** Nothing rests on a phone's screen, so these never happen there. */
export const HOVER: ReadonlySet<string> = new Set(['mouseenter', 'mouseleave', 'mouseover', 'mouseout', 'pointerenter', 'pointerleave', 'pointerover', 'pointerout']);
export const HOVER_MOTION: ReadonlySet<string> = new Set(['whileHover', 'onHoverStart', 'onHoverEnd']);
