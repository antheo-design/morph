import type { HostInstance } from 'react-native';
import { keepTexts, keepWritten } from './element-kept';
import { asSeen, towards } from './look-depth';

/** One step of a transform of React Native: `{ translateX: 4 }`. */
export type Step = { [name: string]: string | number | number[] };
type Written = { readonly [property: string]: string | number };

const NUMBERS = /^(?:opacity|zIndex)$/;

/** `12px` as 12; a share stays the text it is, as React Native reads it too. */
function lengthOf(text: string): string | number {
  return text.trim().endsWith('%') ? text.trim() : parseFloat(text);
}

const DEGREES: { readonly [unit: string]: number } = { deg: 1, grad: 0.9, turn: 360, rad: 180 / Math.PI };

function angleOf(text: string): string {
  const [, value = '0', unit = 'deg'] = /^\s*(-?[\d.]+(?:e[-+]?\d+)?)([a-z]*)/.exec(text) ?? [];
  return `${Number(value) * (DEGREES[unit] ?? 1)}deg`;
}

/** `1.2` or `120%` */
const factorOf = (text: string): number => (text.trim().endsWith('%') ? parseFloat(text) / 100 : Number(text));

/** One function of a CSS `transform` as the steps React Native has for it. */
export function stepsOf(name: string, given: readonly string[]): Step[] {
  const [first = '0', second, third] = given;
  switch (name) {
    case 'translate':
    case 'translate3d':
      return [{ translateX: lengthOf(first) }, { translateY: lengthOf(second ?? '0') }, ...towards(parseFloat(third ?? '0'))];
    case 'translateZ':
      return towards(parseFloat(first));
    case 'translateX':
    case 'translateY':
    case 'perspective':
      return [{ [name]: lengthOf(first) }];
    case 'scale':
    case 'scale3d':
      return second === undefined ? [{ scale: factorOf(first) }] : [{ scaleX: factorOf(first) }, { scaleY: factorOf(second) }];
    case 'scaleX':
    case 'scaleY':
      return [{ [name]: factorOf(first) }];
    case 'skew':
      return [{ skewX: angleOf(first) }, ...(second === undefined ? [] : [{ skewY: angleOf(second) }])];
    case 'rotate':
    case 'rotateX':
    case 'rotateY':
    case 'rotateZ':
    case 'skewX':
    case 'skewY':
      return [{ [name]: angleOf(first) }];
    default:
      return [];
  }
}

const FUNCTION = /([a-zA-Z0-9]+)\(([^)]*)\)/g;

/** A CSS `transform` as React Native's list of steps; `none` is an empty one. */
export const transformSteps = (text: string): Step[] => [...text.matchAll(FUNCTION)].flatMap(([, name = '', given = '']) => stepsOf(name, given.split(/\s*,\s*|\s+/).filter(Boolean)));

/**
 * `element.style.transform = 'translate(4px, 50%)'` for an element of a phone. Nothing is drawn again: the view is told,
 * as `style` of a browser's element tells it, and keeps what was written until the component itself gives it another
 * value for the same property.
 */
export function writeStyle(element: HostInstance | null | undefined, written: Written): void {
  if (!element) return;
  const style: { [property: string]: unknown } = {};
  for (const [property, value] of Object.entries(written)) {
    // a browser leaves out a value it cannot read
    if (/NaN|Infinity/.test(String(value))) continue;
    if (property === 'transform') {
      const steps = transformSteps(String(value));
      if (!steps.some((step) => Object.values(step).some(Number.isNaN))) style['transform'] = steps;
    }
    else if (/color$/i.test(property) || typeof value === 'number') style[property] = value;
    else style[property] = NUMBERS.test(property) ? Number(value) : lengthOf(value);
  }
  keepTexts(element, written);
  keepWritten(element, style);
  element.setNativeProps({ style: asSeen(element, style) });
}
