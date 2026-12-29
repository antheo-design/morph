import { originListProblem, parsedFieldProblem } from '../parsed-styles.js';
import { REANIMATED_STYLE, STYLE_RULES, styleValueProblem, transformProblem } from '../style-table.js';
import { RenderError } from './errors.js';

/** On a style an animated component plays: gives the values it has at this moment. */
export const LIVE = Symbol('animated style');

type Style = Record<string, unknown>;
interface LiveStyle {
  [LIVE]: () => Style;
}

export const isLive = (value: unknown): value is LiveStyle => typeof value === 'object' && value !== null && LIVE in value;

/** The style objects a style prop holds, in order, lists in lists included. */
export function styleParts(style: unknown): unknown[] {
  if (Array.isArray(style)) return style.flatMap(styleParts);
  return style === null || style === undefined || style === false || style === true || style === '' ? [] : [style];
}

/** The first field of a shadow, a filter or a gradient written as objects that makes React Native drop all of it. */
function fieldProblem(property: string, value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  for (const [field, held] of Array.isArray(value) ? value.map((v): [null, unknown] => [null, v]) : Object.entries(value)) {
    if (typeof held === 'number' && !Number.isFinite(held)) return `${field ?? 'a part'} is ${held}`;
    const problem = field !== null && (typeof held === 'string' || typeof held === 'number') ? parsedFieldProblem(property, field, held) : fieldProblem(field === 'dropShadow' ? field : property, held);
    if (problem) return field === null ? problem : `${field}: ${problem}`;
  }
  return null;
}

/**
 * Holds a style to what React Native reads. A value it would drop, or one of the wrong kind, throws; the names of
 * properties it does not have are given to `ignored`, because a phone runs on without them.
 */
export function checkStyle(where: string, style: Style, ignored: (property: string) => void): void {
  const wrong = (problem: string): never => {
    throw new RenderError('prop', `The style of ${where} is wrong: ${problem}.`);
  };
  for (const [property, value] of Object.entries(style)) {
    if (value === undefined || value === null || REANIMATED_STYLE.has(property)) continue;
    if (!STYLE_RULES[property]) {
      ignored(property);
      continue;
    }
    if (typeof value === 'function') wrong(`${property} is a function`);
    if (typeof value === 'boolean' && STYLE_RULES[property] !== 'boolean') wrong(`${property} is ${value}, which is no style value`);
    if (typeof value === 'number' || typeof value === 'string') {
      const problem = styleValueProblem(property, value);
      if (problem) wrong(`${property}: ${problem}`);
      continue;
    }
    if (property !== 'transform' && !isStates(value)) {
      const problem = property === 'transformOrigin' && Array.isArray(value) ? originListProblem(value.map((part: unknown) => part ?? 'nothing')) : fieldProblem(property, value);
      if (problem) wrong(`${property}: ${problem}`);
    }
    if (property !== 'transform' || !Array.isArray(value)) continue;
    for (const step of value as unknown[]) {
      const entries = typeof step === 'object' && step !== null ? Object.entries(step) : [];
      if (entries.length !== 1) wrong('each step of transform is an object with one transform');
      for (const [name, amount] of entries) {
        if (typeof amount === 'number' && !Number.isFinite(amount)) wrong(`transform: ${name} is ${amount}`);
        const problem = typeof amount === 'number' || typeof amount === 'string' ? transformProblem(name, amount) : name === 'matrix' ? null : `${name} is ${typeof amount}`;
        if (problem) wrong(`transform: ${problem}`);
      }
    }
  }
}

/** Reanimated 4's states of one property: `{ default: '#fff', ':active': '#eee' }`. */
const isStates = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && 'default' in value && Object.keys(value).every((k) => k === 'default' || k.startsWith(':'));

/** One flat style: later parts win, animated parts as they are now, states chosen by what is happening to the view. */
export function resolveStyle(style: unknown, states: { pressed: boolean; focused: boolean } = { pressed: false, focused: false }): Style {
  const flat: Style = {};
  for (const part of styleParts(style)) Object.assign(flat, isLive(part) ? part[LIVE]() : part);
  for (const [property, value] of Object.entries(flat)) {
    if (value === undefined) delete flat[property];
    else if (isStates(value)) flat[property] = (states.pressed ? value[':active'] : undefined) ?? (states.focused ? (value[':focus'] ?? value[':focus-visible']) : undefined) ?? value['default'];
  }
  return flat;
}
