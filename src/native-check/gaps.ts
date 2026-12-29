import type { Severity } from '../types.js';

/**
 * Where a browser name is used, so that a name of the author's own is never mistaken for it: each use is recognised
 * from what the name is bound to, not from its text.
 *
 *   global    a name nothing in the output declares: `document`, `window.document`, `globalThis.document`
 *   member    a member of a global that a phone has, but without this member: `navigator.clipboard`
 *   node      a member of a mounted native element: `ref.current.classList`, `event.currentTarget.style`
 *   event     a field of the event a native element's handler is given: `onPress={(e) => e.clientX}`
 *   prop      a prop of a native element: `<View onPointerMove={…}>`
 *   module    an import of a package that only runs in a browser
 */
export type GapUse =
  | { on: 'global'; names: readonly string[] }
  | { on: 'member'; of: string; names: readonly string[] }
  | { on: 'node'; names: readonly string[]; access: 'any' | 'write' }
  | { on: 'event'; names: readonly string[] }
  | { on: 'prop'; names: readonly string[] }
  | { on: 'module'; names: readonly (string | RegExp)[] };

/**
 * One thing a browser has and a phone has not. The message a user reads is `<what> <effect>. <instead>`, so `effect`
 * says what happens on the phone and `instead` what to write.
 */
export interface PhoneGap {
  use: GapUse;
  effect: string;
  instead: string;
  /** `error` when the code crashes or works out a wrong value; `warning` when a part of the behaviour is lost */
  severity: Severity;
  /**
   * A plain value every browser has (a size, a language, `onLine`). Testing one reads it: `!navigator.onLine` is true on
   * every phone. Testing for the rest only asks whether they exist, and gets the right answer.
   */
  value?: true;
}

const crash = (use: GapUse, effect: string, instead: string): PhoneGap => ({ use, effect, instead, severity: 'error' });
const value = (use: GapUse, effect: string, instead: string): PhoneGap => ({ ...crash(use, effect, instead), value: true });
const lost = (use: GapUse, effect: string, instead: string): PhoneGap => ({ use, effect, instead, severity: 'warning' });

/** Icons made for a page: each gives an `<svg>`, which only the lib-icons helper of the output can draw. */
const WEB_ICONS = /^(?:react-icons|@heroicons\/react|@radix-ui\/react-icons|@phosphor-icons\/react|phosphor-react|@tabler\/icons-react|react-feather|react-bootstrap-icons|@remixicon\/react|@hugeicons\/react|iconoir-react|@fortawesome\/react-fontawesome)(?:\/|$)/;

/**
 * The names that do not exist on a phone (React Native 0.88 and 0.89, stable release level, iOS and Android, read from
 * the published packages). To add one, add an entry or a name to an entry: `check` finds every use of it.
 */
export const PHONE_GAPS: readonly PhoneGap[] = [
  // globals: reading one that is not declared throws "Property 'document' doesn't exist"
  crash({ on: 'global', names: ['document'] }, 'does not exist on a phone, so reading it throws', 'Use refs, Dimensions, Keyboard or a Modal for what the document did.'),
  crash({ on: 'global', names: ['matchMedia'] }, 'does not exist on a phone, so calling it throws', 'Use useWindowDimensions, useColorScheme or AccessibilityInfo.isReduceMotionEnabled.'),
  value({ on: 'global', names: ['innerWidth', 'innerHeight', 'outerWidth', 'outerHeight'] }, 'is undefined on a phone, so arithmetic with it gives NaN', 'Use useWindowDimensions or Dimensions.'),
  crash({ on: 'global', names: ['visualViewport', 'screen'] }, 'is undefined on a phone, so reading a size from it throws', 'Use useWindowDimensions or Dimensions.'),
  value({ on: 'global', names: ['devicePixelRatio'] }, 'is undefined on a phone, so arithmetic with it gives NaN', 'Use PixelRatio.get().'),
  value({ on: 'global', names: ['scrollX', 'scrollY', 'pageXOffset', 'pageYOffset'] }, 'is undefined on a phone, so arithmetic with it gives NaN', "Read the offset from the ScrollView's onScroll, or useScrollOffset."),
  crash({ on: 'global', names: ['scrollTo', 'scrollBy', 'scroll'] }, 'does not exist on a phone, so calling it throws', "Call scrollTo on the ScrollView's ref."),
  crash({ on: 'global', names: ['addEventListener', 'removeEventListener', 'dispatchEvent', 'postMessage'] }, 'does not exist on a phone, so calling it throws', 'Use Dimensions, AppState, Keyboard or BackHandler listeners, or a gesture for pointer events.'),
  crash({ on: 'global', names: ['getComputedStyle', 'getSelection'] }, 'does not exist on a phone, so calling it throws', 'Keep the value in state or a shared value.'),
  crash({ on: 'global', names: ['localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore'] }, 'does not exist on a phone, so reading it throws', 'Use AsyncStorage, SecureStore or expo-sqlite.'),
  crash({ on: 'global', names: ['ResizeObserver', 'ResizeObserverEntry'] }, 'does not exist on a phone, so creating one throws', 'Use onLayout.'),
  crash({ on: 'global', names: ['IntersectionObserver', 'IntersectionObserverEntry'] }, 'does not exist on a phone, so creating one throws', 'Compare the scroll offset with the position from onLayout.'),
  crash({ on: 'global', names: ['MutationObserver'] }, 'does not exist on a phone, so creating one throws', 'React owns the tree: react to the state change itself.'),
  crash({ on: 'global', names: ['location', 'history', 'open', 'close', 'print', 'focus', 'blur'] }, 'does not exist on a phone', 'Use Linking, expo-web-browser or the router.'),
  crash({ on: 'global', names: ['confirm', 'prompt'] }, 'does not exist on a phone, so calling it throws', 'Use Alert.alert with buttons.'),
  crash({ on: 'global', names: ['Image', 'Audio', 'AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'SpeechSynthesisUtterance', 'speechSynthesis', 'MediaRecorder'] }, 'does not exist on a phone, so using it throws', 'Use expo-image, expo-audio or expo-speech.'),
  crash({ on: 'global', names: ['OffscreenCanvas', 'Path2D', 'ImageData', 'ImageBitmap', 'createImageBitmap', 'WebGLRenderingContext', 'WebGL2RenderingContext', 'CanvasRenderingContext2D'] }, 'does not exist on a phone, so using it throws', 'Draw with React Native Skia or expo-gl.'),
  crash({ on: 'global', names: ['HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'HTMLDivElement', 'HTMLImageElement', 'HTMLCanvasElement', 'HTMLVideoElement', 'HTMLDialogElement', 'SVGElement', 'DocumentFragment', 'ShadowRoot'] }, 'does not exist on a phone, so an instanceof test on it throws', 'Test the state the component keeps instead of the element.'),
  crash({ on: 'global', names: ['KeyboardEvent', 'MouseEvent', 'PointerEvent', 'TouchEvent', 'WheelEvent', 'FocusEvent', 'InputEvent', 'DragEvent', 'ClipboardEvent'] }, 'does not exist on a phone, so using it throws', "Call the handler itself, or use the element's own event."),
  crash({ on: 'global', names: ['ClipboardItem', 'DataTransfer', 'Notification', 'FontFace', 'DOMParser', 'XMLSerializer', 'XPathEvaluator', 'customElements', 'CSS', 'CSSStyleSheet', 'Range', 'Selection', 'Animation', 'KeyframeEffect'] }, 'does not exist on a phone, so using it throws', 'Use the Expo module for it (expo-clipboard, expo-notifications, expo-font), or remove it.'),
  crash({ on: 'global', names: ['crypto', 'WebAssembly', 'Worker', 'SharedWorker', 'ServiceWorker', 'BroadcastChannel', 'MessageChannel', 'EventSource', 'WebTransport', 'RTCPeerConnection', 'SharedArrayBuffer', 'Atomics', 'Temporal', 'CompressionStream', 'DecompressionStream'] }, 'does not exist in the JavaScript engine of a phone, so using it throws', 'Use an Expo module (expo-crypto for random values) or plain JavaScript.'),

  // members of globals that do exist
  crash({ on: 'member', of: 'navigator', names: ['clipboard'] }, 'is undefined on a phone, so writing to it throws', 'Use Clipboard.setStringAsync from expo-clipboard.'),
  crash({ on: 'member', of: 'navigator', names: ['mediaDevices', 'geolocation', 'serviceWorker', 'permissions', 'storage', 'locks', 'credentials', 'gpu', 'getGamepads', 'getBattery', 'wakeLock'] }, 'is undefined on a phone, so using it throws', 'Use the Expo module for it (expo-camera, expo-location, expo-keep-awake).'),
  crash({ on: 'member', of: 'navigator', names: ['vibrate', 'share', 'canShare', 'sendBeacon', 'setAppBadge'] }, 'is undefined on a phone, so calling it throws', 'Use expo-haptics, Share from react-native, or fetch.'),
  value({ on: 'member', of: 'navigator', names: ['userAgent', 'platform', 'maxTouchPoints', 'vendor'] }, 'is undefined on a phone', 'Use Platform.OS.'),
  crash({ on: 'member', of: 'navigator', names: ['userAgentData'] }, 'is undefined on a phone', 'Use Platform.OS.'),
  value({ on: 'member', of: 'navigator', names: ['language', 'languages'] }, 'is undefined on a phone', 'Use getLocales from expo-localization.'),
  value({ on: 'member', of: 'navigator', names: ['onLine'] }, 'is undefined on a phone', 'Use expo-network.'),
  crash({ on: 'member', of: 'navigator', names: ['connection'] }, 'is undefined on a phone', 'Use expo-network.'),
  // Hermes has Collator, DateTimeFormat, NumberFormat and getCanonicalLocales, and no more (doc/IntlAPIs.md of Hermes)
  crash({ on: 'member', of: 'Intl', names: ['RelativeTimeFormat', 'ListFormat', 'PluralRules', 'Segmenter', 'DisplayNames', 'DurationFormat', 'Locale', 'supportedValuesOf'] }, 'is undefined in the JavaScript engine of a phone, so using it throws', 'Load a polyfill for it before the app starts (@formatjs has one for most of them), or write the words out.'),

  // a mounted native element: what its ref does not have
  crash({ on: 'node', names: ['style'], access: 'any' }, 'does not exist on a native element, so writing a style through the ref throws', 'Use a shared value with useAnimatedStyle, or state.'),
  crash({ on: 'node', names: ['scrollTop', 'scrollLeft'], access: 'write' }, 'is read only on a native element, so setting it throws', "Call scrollTo on the ScrollView's ref."),
  crash({ on: 'node', names: ['classList', 'className', 'dataset', 'attributes', 'part'], access: 'any' }, 'does not exist on a native element, so using it throws or gives undefined', 'Choose the style from state.'),
  crash({ on: 'node', names: ['setAttribute', 'getAttribute', 'hasAttribute', 'removeAttribute', 'toggleAttribute'], access: 'any' }, 'does not exist on a native element, so calling it throws', 'Pass the value as a prop.'),
  crash({ on: 'node', names: ['querySelector', 'querySelectorAll', 'getElementsByClassName', 'getElementsByTagName', 'closest', 'matches'], access: 'any' }, 'does not exist on a native element, so calling it throws', 'Keep a ref to the element you need.'),
  crash({ on: 'node', names: ['addEventListener', 'removeEventListener', 'dispatchEvent'], access: 'any' }, 'is undefined on a native element, so calling it throws', "Use the element's props, or a gesture."),
  crash({ on: 'node', names: ['appendChild', 'removeChild', 'insertBefore', 'replaceChildren', 'append', 'prepend', 'before', 'after', 'remove', 'replaceWith', 'cloneNode', 'insertAdjacentHTML', 'insertAdjacentElement', 'attachShadow'], access: 'any' }, 'does not exist on a native element, so calling it throws', 'Render the change from state.'),
  crash({ on: 'node', names: ['innerHTML', 'outerHTML', 'innerText'], access: 'any' }, 'does not exist on a native element', 'Render the content from state.'),
  crash({ on: 'node', names: ['textContent', 'nodeValue', 'id'], access: 'write' }, 'is read only on a native element, so setting it does nothing or throws', 'Render the text from state, or drive it with a shared value.'),
  crash({ on: 'node', names: ['scrollIntoView', 'scrollBy', 'scroll'], access: 'any' }, 'does not exist on a native element, so calling it throws', "Measure the element and call scrollTo on the ScrollView's ref."),
  crash({ on: 'node', names: ['animate', 'getAnimations'], access: 'any' }, 'does not exist on a native element, so calling it throws', 'Animate a shared value with Reanimated.'),
  crash({ on: 'node', names: ['getContext', 'toDataURL', 'toBlob', 'transferControlToOffscreen'], access: 'any' }, 'does not exist on a native element, so calling it throws', 'Draw with React Native Skia or expo-gl.'),
  crash({ on: 'node', names: ['click', 'select', 'setSelectionRange', 'selectionStart', 'selectionEnd', 'checkValidity', 'reportValidity', 'setCustomValidity', 'requestSubmit', 'showModal', 'showPicker', 'showPopover', 'hidePopover', 'togglePopover', 'requestFullscreen'], access: 'any' }, 'does not exist on a native element', 'Call the handler itself, or drive the component from state.'),
  crash({ on: 'node', names: ['value', 'checked', 'files', 'disabled'], access: 'any' }, 'does not exist on a native element: the ref of an input does not hold what was typed', 'Keep it in state from onChangeText.'),

  // the event a native handler is given
  crash({ on: 'event', names: ['clientX', 'clientY', 'pageX', 'pageY', 'screenX', 'screenY', 'offsetX', 'offsetY', 'movementX', 'movementY', 'deltaX', 'deltaY'] }, "is undefined on a native event, so arithmetic with it gives NaN", 'Read nativeEvent.locationX, pageX and pageY, or use a gesture.'),
  crash({ on: 'event', names: ['key', 'code', 'keyCode', 'shiftKey', 'metaKey', 'ctrlKey', 'altKey', 'button', 'buttons', 'detail', 'pointerId', 'pointerType'] }, 'is undefined on a native event, so every test on it is false', 'Read nativeEvent.key for a text input; a press has no keys or buttons.'),
  crash({ on: 'event', names: ['dataTransfer', 'clipboardData', 'touches', 'changedTouches', 'relatedTarget'] }, 'is undefined on a native event, so using it throws', 'Use a gesture, or the Expo module for files and the clipboard.'),

  // props of native elements: typed, and never called
  lost({ on: 'prop', names: ['onPointerDown', 'onPointerDownCapture', 'onPointerMove', 'onPointerMoveCapture', 'onPointerUp', 'onPointerUpCapture', 'onPointerCancel', 'onPointerEnter', 'onPointerLeave', 'onPointerOver', 'onPointerOut', 'onGotPointerCapture', 'onLostPointerCapture'] }, 'is typed, but React Native does not send pointer events on iOS or Android', 'Use a gesture (Gesture.Pan, Gesture.Tap) or onPressIn and onPressOut.'),
  lost({ on: 'prop', names: ['onHoverIn', 'onHoverOut', 'onMouseEnter', 'onMouseLeave'] }, 'is never called on a phone', "Put the look in Reanimated's :hover, or show it on press."),
  lost({ on: 'prop', names: ['onKeyDown', 'onKeyUp', 'onKeyDownCapture', 'onKeyUpCapture'] }, 'is never called on a phone', 'Use onKeyPress and onSubmitEditing on a TextInput; for Escape use onRequestClose or BackHandler.'),
  crash({ on: 'prop', names: ['onClick', 'onClickCapture', 'onDoubleClick', 'onContextMenu', 'onMouseDown', 'onMouseUp', 'onMouseMove', 'onMouseOver', 'onMouseOut', 'onWheel'] }, 'is not called when a phone is touched', 'Use onPress, onLongPress or a gesture.'),
  crash({ on: 'prop', names: ['onDrag', 'onDragStart', 'onDragEnd', 'onDragEnter', 'onDragLeave', 'onDragOver', 'onDrop', 'onPaste', 'onCopy', 'onCut', 'onInput', 'onBeforeInput', 'onSubmit', 'onReset', 'onInvalid', 'onAnimationStart', 'onAnimationEnd', 'onTransitionEnd', 'onToggle'] }, 'does not exist on a native element', 'Use a gesture, onSubmitEditing, or the callback of the animation.'),
  crash({ on: 'prop', names: ['dangerouslySetInnerHTML'] }, 'does not exist on a native element, so the markup is lost', 'Render the content as elements, or in a WebView.'),
  crash({ on: 'prop', names: ['htmlFor', 'colSpan', 'rowSpan', 'contentEditable', 'draggable', 'hidden', 'popover', 'popoverTarget'] }, 'does nothing on a native element', 'Give the behaviour with state and native props.'),

  // packages that need a browser
  crash({ on: 'module', names: ['react-dom', /^react-dom\//] }, 'does not run on a phone', 'Use a Modal or a root host for portals.'),
  crash({ on: 'module', names: ['framer-motion', 'motion/react', 'motion/react-client', 'motion/react-m'] }, 'draws HTML elements, so it does not run on a phone', 'Use react-native-reanimated.'),
  crash({ on: 'module', names: ['lucide-react'] }, 'draws HTML SVG elements, so it does not run on a phone', 'Import the icon from lucide-react-native.'),
  crash({ on: 'module', names: [WEB_ICONS] }, 'draws HTML SVG elements, so it does not run on a phone', 'Hand each icon to iconOf of morph-native/lib-icons, which draws it with react-native-svg.'),
  crash({ on: 'module', names: [/^next(\/|$)/] }, 'belongs to a web server or a browser, so it does not run on a phone', 'Use expo-router, expo-image or expo-font.'),
  crash({ on: 'module', names: [/^@radix-ui\/(?!react-icons$)/, 'radix-ui', 'vaul', 'cmdk', 'sonner', 'react-day-picker', 'embla-carousel-react', 'recharts', 'react-resizable-panels', 'input-otp', '@floating-ui/react', '@floating-ui/react-dom'] }, 'draws HTML elements, so it does not run on a phone', 'Use its native counterpart (@rn-primitives, @gorhom/bottom-sheet, sonner-native, victory-native).'),
  crash({ on: 'module', names: [/\.(css|scss|sass|less)$/] }, 'is a stylesheet, which React Native does not apply', 'Move its rules into style objects.'),
];
