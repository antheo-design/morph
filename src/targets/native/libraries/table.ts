import { LUCIDE_NAMES } from './names.generated.js';

/** What each package people import on the web is on the phone. */

export type Library =
  /** a helper of the output with the same names; those in `moved` are in another one */
  | {
      kind: 'helper';
      piece: string;
      moved?: Readonly<Record<string, string>>;
      /** what takes the place of the names that have no form here */
      looked?: string;
      /** names that say less than on the web, and what is lost */
      less?: Readonly<Record<string, string>>;
    }
  /** a package with the same names, but for those `has` says no to */
  | { kind: 'package'; to: string; has?: (name: string) => boolean; says?: string; /** a name the other package lacks is an icon that can be drawn from this one */ icons?: true; /** types that have another name there */ types?: Readonly<Record<string, string>> }
  /** plain JavaScript, or made for phones: kept as it is. `without` are the names that ask for a browser, with what to do */
  | { kind: 'kept'; without?: Readonly<Record<string, string>> }
  /** icons for the web, which draw an SVG and ask for nothing of a page: kept, and drawn by the lib-icons helper */
  | { kind: 'icons' }
  /** nothing takes its place; `looked` says what was considered */
  | { kind: 'none'; looked: string };

/** Packages of Radix, and their names in the `radix-ui` package, by the helper each becomes. */
export const RADIX: Readonly<Record<string, readonly [string, string]>> = {
  accordion: ['Accordion', 'lib-accordion'],
  'alert-dialog': ['AlertDialog', 'lib-alert-dialog'],
  'aspect-ratio': ['AspectRatio', 'lib-aspect-ratio'],
  avatar: ['Avatar', 'lib-avatar'],
  checkbox: ['Checkbox', 'lib-checkbox'],
  collapsible: ['Collapsible', 'lib-collapsible'],
  'context-menu': ['ContextMenu', 'lib-context-menu'],
  dialog: ['Dialog', 'lib-dialog'],
  direction: ['Direction', 'lib-direction'],
  'dropdown-menu': ['DropdownMenu', 'lib-dropdown-menu'],
  'hover-card': ['HoverCard', 'lib-hover-card'],
  label: ['Label', 'lib-label'],
  menubar: ['Menubar', 'lib-menubar'],
  'navigation-menu': ['NavigationMenu', 'lib-navigation-menu'],
  popover: ['Popover', 'lib-popover'],
  progress: ['Progress', 'lib-progress'],
  'radio-group': ['RadioGroup', 'lib-radio-group'],
  'scroll-area': ['ScrollArea', 'lib-scroll-area'],
  select: ['Select', 'lib-select'],
  separator: ['Separator', 'lib-separator'],
  slider: ['Slider', 'lib-slider'],
  slot: ['Slot', 'lib-slot'],
  switch: ['Switch', 'lib-switch'],
  tabs: ['Tabs', 'lib-tabs'],
  toast: ['Toast', 'lib-toast'],
  toggle: ['Toggle', 'lib-toggle'],
  'toggle-group': ['ToggleGroup', 'lib-toggle-group'],
  tooltip: ['Tooltip', 'lib-tooltip'],
  'visually-hidden': ['VisuallyHidden', 'lib-visually-hidden'],
};

const helper = (piece: string): Library => ({ kind: 'helper', piece });
const KEPT: Library = { kind: 'kept' };
const none = (looked: string): Library => ({ kind: 'none', looked });

/** Every icon has three names: `Heart`, `HeartIcon` and `LucideHeart`. */
function isLucideName(name: string): boolean {
  return [name, name.replace(/Icon$/, ''), name.replace(/^Lucide/, '')].some((one) => LUCIDE_NAMES.has(one));
}

/** The parts of Headless UI by the helper they are in; the names of the first version are written as those of the second (headless.ts). */
const HEADLESS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    menu: ['Menu', 'MenuButton', 'MenuItems', 'MenuItem', 'MenuSection', 'MenuHeading', 'MenuSeparator'],
    listbox: ['Listbox', 'ListboxButton', 'ListboxOptions', 'ListboxOption', 'ListboxSelectedOption'],
    combobox: ['Combobox', 'ComboboxButton', 'ComboboxInput', 'ComboboxOptions', 'ComboboxOption'],
    dialog: ['Dialog', 'DialogPanel', 'DialogTitle', 'DialogBackdrop'],
    disclosure: ['Disclosure', 'DisclosureButton', 'DisclosurePanel'],
    popover: ['Popover', 'PopoverButton', 'PopoverPanel', 'PopoverGroup'],
    transition: ['Transition', 'TransitionChild'],
    tabs: ['TabGroup', 'TabList', 'Tab', 'TabPanels', 'TabPanel'],
    controls: ['Switch', 'Checkbox', 'RadioGroup', 'Radio', 'RadioGroupOption'],
  }).flatMap(([piece, names]) => names.map((name) => [name, `lib-headless-${piece}`])),
);

const ROUTES = 'expo-router, whose routes are files: links and the hooks that read an address are converted, and each route becomes a file in `app/`';
/** What an app of react-router that brings its routes along is made of. */
const OWN_ROUTES: Readonly<Record<string, string>> = Object.fromEntries(['BrowserRouter', 'HashRouter', 'MemoryRouter', 'Routes', 'Route', 'useRoutes', 'createRoutesFromElements', 'createRoutesFromChildren', 'RouteObject', 'RouteProps'].map((name) => [name, 'lib-react-router-app']));
const LAYOUT = 'it tells the parts of the whole address here, as it does in the root layout: in a layout further down compare usePathname() instead';

const EXACT: Readonly<Record<string, Library>> = {
  // the marks of companies are no longer in the newest Lucide: those are drawn from the version the project has
  'lucide-react': { kind: 'package', to: 'lucide-react-native', has: isLucideName, icons: true, types: { Icon: 'LucideIcon' } },
  'react-router': { kind: 'helper', piece: 'lib-react-router', moved: OWN_ROUTES, looked: ROUTES },
  'react-router-dom': { kind: 'helper', piece: 'lib-react-router', moved: OWN_ROUTES, looked: ROUTES },
  '@tanstack/react-router': { kind: 'helper', piece: 'lib-tanstack-router', looked: ROUTES },
  'next/link': helper('lib-next-link'),
  'next/image': helper('lib-next-image'),
  'next/navigation': { kind: 'helper', piece: 'lib-next-navigation', moved: { redirect: 'lib-next-redirect', permanentRedirect: 'lib-next-redirect', RedirectType: 'lib-next-redirect', notFound: 'lib-next-redirect' }, less: { useSelectedLayoutSegment: LAYOUT, useSelectedLayoutSegments: LAYOUT } },
  'next/form': helper('lib-next-form'),
  'next/dynamic': helper('lib-next-dynamic'),
  'next-themes': helper('lib-next-themes'),
  sonner: helper('lib-sonner'),
  vaul: helper('lib-drawer'),
  'input-otp': helper('lib-input-otp'),
  // nanoid itself asks for `crypto`, which the engine of a phone does not have
  nanoid: { kind: 'package', to: 'nanoid/non-secure', has: (name) => name === 'nanoid' || name === 'customAlphabet', says: 'The ids of nanoid come from Math.random on a phone: they tell things apart and keep no secret.' },
  uuid: helper('lib-uuid'),
  'zustand/middleware': helper('lib-zustand'),
  'jotai/utils': { kind: 'kept', without: { atomWithStorage: 'a phone has no localStorage at the start: keep the atom plain and save it with AsyncStorage, or use zustand with persist, which is converted' } },
  'react-dom/client': none('expo-router or registerRootComponent, which start the app'),
  'react-dom/server': none('nothing: a phone makes no HTML'),
  'lottie-react': none('lottie-react-native, whose component takes its animation by another name'),
  recharts: none('victory-native, whose charts are written another way'),
  cmdk: helper('lib-command'),
  '@shadcn/react/message-scroller': none('a list that stays at its end, which is not written yet'),
  'react-day-picker': helper('lib-day-picker'),
  '@ui-sdk/react/primitive': helper('sdk-parts'),
  '@ui-sdk/react/agent': helper('sdk-agent'),
  '@ui-sdk/react': none('its core, @ui-sdk/core, whose primitive of the same name createParts gives an element for each part'),
  'react-resizable-panels': helper('lib-resizable'),
  '@base-ui/react': none('Radix, whose parts are converted'),
  '@headlessui/react': { kind: 'helper', piece: 'lib-headless-field', moved: HEADLESS },
  '@tanstack/react-virtual': none('FlashList, which draws its own rows and has no hook'),
  'react-window': none('FlashList, whose rows are given another way'),
  'react-hot-toast': helper('lib-hot-toast'),
  'react-markdown': none('a Markdown renderer for React Native'),
  'react-player': none('expo-video, which plays files but not the video sites'),
  'canvas-confetti': none('a confetti made with Reanimated or Skia'),
  'react-confetti': none('a confetti made with Reanimated or Skia'),
  // the box and the field are written as an element that is pressed first (dropzone.ts)
  'react-dropzone': helper('lib-dropzone'),
  'react-hotkeys-hook': none('nothing: a phone has no keyboard for shortcuts'),
  hotkeys: none('nothing: a phone has no keyboard for shortcuts'),
  gsap: none('react-native-reanimated: GSAP moves elements of a page'),
  '@gsap/react': none('react-native-reanimated: GSAP moves elements of a page'),
  animejs: none('react-native-reanimated: it moves elements of a page'),
  '@react-spring/web': none('@react-spring/native, whose elements are made another way'),
  '@formkit/auto-animate/react': none('the layout animations of react-native-reanimated'),
  'chart.js': none('victory-native, whose charts are written another way'),
  'react-chartjs-2': none('victory-native, whose charts are written another way'),
  leaflet: none('react-native-maps or expo-maps'),
  'react-leaflet': none('react-native-maps or expo-maps'),
  // the box and the row of a carousel are told of it in the source first (embla.ts)
  'embla-carousel-react': helper('lib-embla'),
  'embla-carousel': helper('lib-embla-core'),
  'embla-carousel-autoplay': helper('lib-embla-autoplay'),
  'react-select': none('the select of this output, or a list of your own'),
  // the boxes Swiper builds are written into the source first (swiper.ts)
  swiper: helper('lib-swiper-core'),
  'swiper/types': helper('lib-swiper-core'),
  'swiper/modules': helper('lib-swiper-core'),
  'swiper/react': helper('lib-swiper'),
  '@dnd-kit/core': none('react-native-gesture-handler with react-native-reanimated'),
  '@dnd-kit/sortable': none('react-native-gesture-handler with react-native-reanimated'),
  '@hello-pangea/dnd': none('react-native-gesture-handler with react-native-reanimated'),
  'react-beautiful-dnd': none('react-native-gesture-handler with react-native-reanimated'),
  '@floating-ui/react': none('@floating-ui/react-native, which measures views another way'),
  '@floating-ui/react-dom': none('@floating-ui/react-native, which measures views another way'),
  'react-intersection-observer': none('an IntersectionObserver in an effect of your own, which is converted'),
  'js-cookie': none('localStorage, which is converted: a phone has no cookies'),
  html2canvas: none('react-native-view-shot'),
  '@monaco-editor/react': none('a web view'),
  '@tiptap/react': none('a web view: a phone has no contentEditable'),
  'next/head': none('nothing: an app has no <head>'),
  'next/script': none('nothing: a phone runs no scripts of a page'),
  'next/headers': none('nothing: a phone has no request to read'),
  'next/server': none('nothing: a phone has no server'),
  'next/router': helper('lib-next-router'),
  'next/font/google': none('expo-font, which needs the font files in the project'),
  'next/font/local': none('expo-font, which loads the files when the app starts'),
};

/** Plain JavaScript that asks for nothing only a browser has. A module of one that does ask is in the table above. */
const PLAIN = /^(?:@ui-sdk\/core|react|react-dom|clsx|classnames|@t3-oss\/env-(?:core|nextjs)|class-variance-authority|tailwind-merge|tailwind-variants|cn|cnfast|prop-types|zod|yup|valibot|joi|superstruct|ajv|ramda|remeda|moment|numeral|qs|big\\.js|bignumber\\.js|currency\\.js|pluralize|slugify|reselect|mitt|eventemitter3|tiny-invariant|invariant|react-is|react-fast-compare|dequal|use-context-selector|use-sync-external-store|hoist-non-react-statics|js-yaml|react-hook-form|@hookform\/resolvers|@tanstack\/(?:react-query|query-core|react-table|table-core|react-form)|zustand|jotai|redux|@reduxjs\/toolkit|react-redux|swr|date-fns|dayjs|luxon|lodash|lodash-es|immer|nanoid|axios|ky|i18next|react-i18next|framer-motion|motion|next|xstate|@xstate\/(?:react|store)|valtio|mobx|mobx-react-lite|rxjs|use-immer|nanostores|@nanostores\/react|formik|es-toolkit|decimal\.js|use-debounce|ts-pattern|fuse\.js|superjson|klona|deepmerge|deepmerge-ts|fast-deep-equal|react-error-boundary|d3-(?:array|color|ease|format|interpolate|path|scale|shape|time|time-format))(?:\/|$)/;

/** Made for a phone already. */
const PHONE = /^(?:expo(?:-[\w-]+)?|@expo\/|react-native(?:-[\w-]+)?|@react-native(?:-[\w-]+)?\/|@react-navigation\/|@rn-primitives\/|@shopify\/|@gorhom\/|lucide-react-native|sonner-native|victory-native|lottie-react-native|phosphor-react-native)/;

const ICONS = /^(?:react-icons|@heroicons\/react|@radix-ui\/react-icons|@phosphor-icons\/react|phosphor-react|@tabler\/icons-react|react-feather|react-bootstrap-icons|@remixicon\/react|@hugeicons\/react|iconoir-react|@fortawesome\/react-fontawesome)(?:\/|$)/;

/** What a package is on a phone, or null for one this table does not know. */
export function libraryOf(from: string): Library | null {
  const exact = EXACT[from];
  if (exact) return exact;
  // `swiper/css`, `@base-ui/react/dialog`: a part of a package that has no form here has none either
  const whole = EXACT[from.split('/').slice(0, from.startsWith('@') ? 2 : 1).join('/')];
  if (whole?.kind === 'none') return whole;
  const radix = /^@radix-ui\/react-(.+)$/.exec(from)?.[1];
  if (radix && RADIX[radix]) return helper(RADIX[radix][1]);
  if (ICONS.test(from)) return { kind: 'icons' };
  if (radix) return none('@rn-primitives and a part of its own');
  if (PHONE.test(from) || PLAIN.test(from)) return KEPT;
  return null;
}

/** What is lost with a prop that a part does not take, and how much that matters. */
interface Lost {
  prop: RegExp;
  on: RegExp;
  severity: 'info' | 'warning';
  why: string;
}

/**
 * Which props do nothing is read from the helpers (takes.ts); here is why, by the prop and the helper, the first that
 * fits. A prop with no row is told about too, in general words.
 */
const LOST: readonly Lost[] = [
  { prop: /^modal$/, on: /./, severity: 'warning', why: 'what hangs over the app always takes its touches on a phone' },
  { prop: /^onOpenAutoFocus$/, on: /./, severity: 'info', why: 'a phone does not move the focus when something opens' },
  { prop: /^onCloseAutoFocus$/, on: /./, severity: 'info', why: 'a phone does not move the focus when something closes' },
  { prop: /^onFocusOutside$/, on: /./, severity: 'info', why: 'there is no focus that leaves on a phone' },
  { prop: /^(?:loop|rovingFocus|activationMode|onKey\w+|tabIndex|accessKey|vimBindings|disablePointerSelection)$/, on: /./, severity: 'info', why: 'a phone has no keys to move with' },
  { prop: /^(?:delayDuration|skipDelayDuration|openDelay|closeDelay|disableHoverableContent|delayMs)$/, on: /./, severity: 'info', why: 'it is about a pointer that rests, which a finger does not' },
  { prop: /^collisionBoundary$/, on: /./, severity: 'warning', why: 'it is kept inside the screen, not inside another box' },
  { prop: /^(?:sticky|hideWhenDetached|updatePositionStrategy)$/, on: /./, severity: 'info', why: 'it does not follow a page that scrolls while it is open' },
  { prop: /^(?:container|portalProps)$/, on: /./, severity: 'info', why: 'what hangs over the app stands in a layer of its own' },
  { prop: /^textValue$/, on: /./, severity: 'info', why: 'it is for finding an item by typing' },
  { prop: /^position$/, on: /^lib-select$/, severity: 'info', why: 'the list always hangs under its trigger' },
  { prop: /^(?:name|value|form)$/, on: /^lib-(?:checkbox|switch|radio-group|select|slider)$/, severity: 'warning', why: 'a form does not collect the value of this control: read it from its state' },
  { prop: /^required$/, on: /^lib-(?:checkbox|switch|radio-group|select)$/, severity: 'warning', why: 'a form does not check this control' },
  { prop: /^(?:snapPoints|activeSnapPoint|setActiveSnapPoint|fadeFromIndex|snapToSequentialPoint)$/, on: /^lib-drawer$/, severity: 'warning', why: 'the drawer has one height, that of its content: dragged, it goes or comes back' },
  { prop: /^(?:shouldScaleBackground|setBackgroundColorOnScale|handleOnly|repositionInputs|noBodyStyles|scrollLockTimeout)$/, on: /^lib-drawer$/, severity: 'info', why: 'it is about how the drawer is dragged over a page' },
  { prop: /^captionLayout$/, on: /^lib-day-picker$/, severity: 'warning', why: 'the month is changed with the two buttons beside its name' },
  { prop: /^(?:locale|timeZone|dir|numerals|ISOWeek|showWeekNumber|dateLib)$/, on: /^lib-day-picker$/, severity: 'warning', why: 'the calendar has English names and the days of the phone\'s own time zone' },
  { prop: /^(?:classNames|components|formatters|labels|modifiers\w*|styles)$/, on: /^lib-day-picker$/, severity: 'warning', why: 'the calendar draws itself' },
  { prop: /^(?:hotkey|label)$/, on: /^lib-toast$/, severity: 'info', why: 'a phone has no key for it, and a screen reader reads the toast itself' },
  { prop: /^toastOptions$/, on: /^lib-sonner$/, severity: 'warning', why: 'sonner-native has names of its own for the parts of a toast' },
  { prop: /^(?:expand|hotkey|swipeDirections|dir|mobileOffset|containerAriaLabel)$/, on: /^lib-sonner$/, severity: 'info', why: 'sonner-native stacks and swipes toasts in its own way' },
  { prop: /^(?:attribute|value|enableColorScheme|nonce|scriptProps|disableTransitionOnChange)$/, on: /^lib-next-themes$/, severity: 'info', why: 'it is about the page: here the theme is the colour scheme of the app' },
  { prop: /^storageKey$/, on: /^lib-next-themes$/, severity: 'warning', why: 'the chosen theme is not kept after the app closes' },
  { prop: /^autoSaveId$/, on: /^lib-resizable$/, severity: 'warning', why: 'the sizes are not kept after the app closes' },
  { prop: /^collapsible$/, on: /^lib-resizable$/, severity: 'warning', why: 'dragging the line does not fold the panel up; `collapse()` of its ref does' },
  { prop: /^(?:order|tagName|hitAreaMargins|keyboardResizeBy|onDragging|storage)$/, on: /^lib-resizable$/, severity: 'info', why: 'the panels keep the order they are written in' },
  { prop: /^(?:prefetch|scroll|shallow|passHref|legacyBehavior|rel|target|locale|as)$/, on: /^lib-next-link$/, severity: 'info', why: 'a phone has every screen already, and one window' },
  { prop: /^(?:relative|reloadDocument|preventScrollReset|viewTransition|discover|preload|preloadDelay|resetScroll|caseSensitive|rel|target)$/, on: /^lib-(?:react|tanstack)-router$/, severity: 'info', why: 'a phone has every screen already, and one window' },
  { prop: /^(?:sizes|unoptimized|loading|decoding|fetchPriority|overrideSrc)$/, on: /^lib-next-image$/, severity: 'info', why: 'expo-image loads the picture in the size it is given' },
  { prop: /ClassName$/, on: /./, severity: 'warning', why: 'only `className` itself becomes a style: write these classes on the element they are for' },
  { prop: /^ssr$/, on: /./, severity: 'info', why: 'a phone has no server' },
  { prop: /^onWheel|^onDrag|^onCopy$|^onCut$|^onPaste$|^draggable$/, on: /./, severity: 'info', why: 'a finger does not do that' },
  { prop: /^aria-(?:label|labelledby|describedby)$/, on: /./, severity: 'warning', why: 'a screen reader is not told of this part: name what is inside it' },
  { prop: /^aria-/, on: /./, severity: 'info', why: 'a screen reader is not told of this part' },
  { prop: /^on(?:Mouse|Pointer)(?:Enter|Leave|Over|Out|Move)$/, on: /./, severity: 'info', why: 'a phone has no hover' },
  { prop: /^on(?:Click|DoubleClick|ContextMenu|Pointer\w+|Mouse\w+|Touch\w+|Focus|Blur)$/, on: /./, severity: 'warning', why: 'this part hears no touches: put it on what is inside it' },
];

/** What is said of a prop that does nothing. */
export function lossOf(piece: string, prop: string): Pick<Lost, 'severity' | 'why'> {
  return LOST.find((l) => l.prop.test(prop) && l.on.test(piece)) ?? { severity: 'warning', why: 'this part has nothing for it on a phone' };
}

/** What a whole library behaves differently in, said once where it is imported. */
export const NOTES: Readonly<Record<string, { severity: 'info' | 'warning'; says: string }>> = {
  'lib-day-picker': { severity: 'warning', says: 'The calendar draws itself: its `classNames`, `components` and `formatters` are not applied.' },
  'lib-uuid': { severity: 'info', says: 'The ids of uuid come from Math.random on a phone: they tell things apart and keep no secret.' },
  'lib-zustand': { severity: 'info', says: 'A store with `persist` is read from the phone\'s storage a moment after the app starts: until then it has its first values.' },
  'lib-hot-toast': { severity: 'info', says: 'Toasts are shown by <Toaster />, which goes once at the root of the app, as on the web.' },
  'lib-sonner': { severity: 'info', says: 'Toasts are shown by <Toaster />, which goes once at the root of the app, as on the web.' },
  'lib-dropzone': { severity: 'info', says: 'Nothing is dropped on a phone: a press on the box asks for files, and `isDragActive` is never true.' },
  'lib-tooltip': { severity: 'info', says: 'A tooltip opens with a long press.' },
  'lib-hover-card': { severity: 'info', says: 'A hover card opens with a long press: a finger has no hover.' },
  'lib-next-themes': { severity: 'info', says: 'The chosen theme is not kept after the app closes.' },
};
