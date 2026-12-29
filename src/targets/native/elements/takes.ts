import type { Host } from './hosts.js';

/**
 * The web attributes each helper component does something with. What is not listed is lost there, and said to be (lost.ts),
 * instead of being handed to a component that would drop it in silence. A test compares this with the helpers' own types.
 */

/** A name, a state, a finger on it: what `viewProps` makes of an element's attributes. */
const SHARED = [
  'id', 'title', 'lang', 'role', 'data-testid', 'onFocus', 'onBlur', 'onPointerDown', 'onPointerMove', 'onPointerUp', 'onPointerCancel', 'onPointerEnter', 'onPointerLeave',
  'onMouseDown', 'onMouseMove', 'onMouseUp', 'onMouseEnter', 'onMouseLeave', 'onTouchStart', 'onTouchMove', 'onTouchEnd', 'onTouchCancel',
];
const CLICKS = ['onClick', 'onDoubleClick', 'onContextMenu'];
const FIELD = [...SHARED, 'name', 'disabled', 'required', 'onChange', 'onInput', 'onClick'];
const VALUE = ['value', 'defaultValue'];
const MEDIA = [...SHARED, 'src', 'autoPlay', 'controls', 'loop', 'muted', 'onPlay', 'onPlaying', 'onPause', 'onEnded', 'onTimeUpdate', 'onDurationChange', 'onLoadedMetadata', 'onLoadedData', 'onCanPlay', 'onVolumeChange', 'onRateChange', 'onError'];

const CANVAS = [...SHARED, 'width', 'height'];

export const TAKES: Readonly<Record<string, readonly string[]>> = {
  Box: [...SHARED, ...CLICKS],
  Button: [...SHARED, ...CLICKS, 'type', 'disabled', 'name', 'value', 'form', 'formAction', 'formNoValidate'],
  Anchor: [...SHARED, ...CLICKS, 'href'],
  Element: [...SHARED, ...CLICKS, 'type', 'disabled', 'name', 'value', 'href', 'form', 'formAction', 'formNoValidate'],
  Picture: [...SHARED, ...CLICKS, 'src', 'srcSet', 'alt', 'width', 'height', 'crossOrigin', 'referrerPolicy', 'onLoad', 'onError'],
  Label: [...SHARED, ...CLICKS, 'htmlFor'],
  List: [...SHARED, 'start'],
  Summary: [...SHARED, ...CLICKS],
  Details: [...SHARED, 'open', 'name', 'onToggle'],
  Dialog: [...SHARED, 'open', 'onClick', 'onCancel', 'onClose'],
  Form: [...SHARED, 'onSubmit', 'onReset', 'action', 'method', 'noValidate'],
  Fieldset: [...SHARED, 'disabled'],
  Meter: [...SHARED, 'value', 'min', 'max'],
  Video: [...MEDIA, 'onClick', 'poster', 'width', 'height'],
  Audio: MEDIA,
  Canvas: CANVAS,
  Canvas2D: CANVAS,
  CanvasView: CANVAS,
  WebGLCanvas: CANVAS,
  Frame: [...SHARED, 'src', 'srcDoc', 'width', 'height', 'allowFullScreen', 'onLoad'],
  Html: [...SHARED, 'html'],
  TextField: [
    ...FIELD, ...VALUE, 'type', 'placeholder', 'readOnly', 'maxLength', 'minLength', 'pattern', 'min', 'max', 'rows', 'autoFocus', 'autoComplete', 'autoCapitalize', 'autoCorrect', 'spellCheck',
    'inputMode', 'enterKeyHint', 'onKeyDown', 'onKeyUp', 'onSelect', 'onPaste',
  ],
  Checkbox: [...FIELD, 'value', 'checked', 'defaultChecked', 'readOnly'],
  Radio: [...FIELD, 'value', 'checked', 'defaultChecked', 'readOnly'],
  Range: [...FIELD, ...VALUE, 'min', 'max', 'step'],
  DateField: [...FIELD, ...VALUE, 'type', 'min', 'max', 'readOnly', 'placeholder'],
  FileField: [...FIELD, 'accept', 'multiple'],
  Select: [...FIELD, ...VALUE, 'multiple'],
  Option: ['value', 'label', 'disabled', 'hidden'],
  OptionGroup: ['label', 'disabled'],
  Hidden: ['name', 'value', 'defaultValue', 'disabled'],
};

/** What a React Native component is given through a helper's function, when the source hands it a spread. */
const NATIVE: Readonly<Record<string, readonly string[]>> = {
  Pressable: [...SHARED, ...CLICKS, 'disabled', 'href'],
  Text: ['id', 'title', 'lang', 'role', 'data-testid', 'href', ...CLICKS],
  View: SHARED,
  ScrollView: [...SHARED, 'onScroll'],
};

/** ARIA the helpers read (`accessibility` in element-props). */
export const ARIA_TAKEN: readonly string[] = [
  'aria-current', 'aria-selected', 'aria-pressed', 'aria-checked', 'aria-description', 'aria-label', 'aria-labelledby', 'aria-live', 'aria-modal', 'aria-hidden', 'aria-busy', 'aria-disabled',
  'aria-expanded', 'aria-valuemax', 'aria-valuemin', 'aria-valuenow', 'aria-valuetext',
];

export function takes(host: Host, name: string): boolean {
  if (name.startsWith('aria-')) return ARIA_TAKEN.includes(name) && !/^(?:Option|OptionGroup|Hidden)$/.test(host.name);
  return (host.web ? TAKES[host.name] : NATIVE[host.name])?.includes(name) ?? false;
}
