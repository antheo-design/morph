import { I18nManager, Platform, useColorScheme, useWindowDimensions, type TextStyle } from 'react-native';
import type { Vars } from './look-vars';

/** When a style holds: every part that is given has to be so. */
export interface When {
  dark?: boolean;
  /** the window is at least this wide, or less wide than this */
  width?: number;
  below?: number;
  height?: number;
  shorter?: number;
  portrait?: boolean;
  rtl?: boolean;
  ios?: boolean;
}

/** A style, or what works it out where the class is used: a share of a container is one of the container there. */
export type Said = TextStyle | ((vars: Vars) => TextStyle);

/** The style of a class, or of each condition it has one for. */
export type Row = Said | readonly (readonly [When, Said])[];

export interface ClassTable {
  /** in the order of the style sheet: of two classes that set the same thing the later row wins */
  classes: Readonly<Record<string, Row>>;
  /** classes that say something together that none of them says alone (`ring-2 ring-red-500`) */
  together?: readonly (readonly [string, Row])[];
  /** classes that are known to change nothing on a phone */
  silent?: string;
}

type Classes = string | number | boolean | null | undefined;

export interface Look {
  /** the style of a class string that is only known now; `vars` are the variables around the element, where a class is a share of its container */
  (classes: Classes, vars?: Vars): TextStyle | undefined;
  /** the part of it that the text inside a box takes over */
  text: (classes: Classes, vars?: Vars) => TextStyle | undefined;
}

type Style = Record<string, unknown>;

const sides = (name: string, end = ''): string[] => ['Top', 'Right', 'Bottom', 'Left'].map((side) => `${name}${side}${end}`);
/** What a short name stands for. Written out, a later class can replace one side of an earlier one. */
const LONG: Readonly<Record<string, readonly string[]>> = {
  margin: sides('margin'), marginVertical: ['marginTop', 'marginBottom'], marginHorizontal: ['marginLeft', 'marginRight'],
  padding: sides('padding'), paddingVertical: ['paddingTop', 'paddingBottom'], paddingHorizontal: ['paddingLeft', 'paddingRight'],
  borderWidth: sides('border', 'Width'), borderColor: sides('border', 'Color'),
  borderRadius: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'],
  inset: ['top', 'right', 'bottom', 'left'], gap: ['rowGap', 'columnGap'],
};
const OF_TEXT = /^(?:color|font|lineHeight$|letterSpacing$|text)/;

function long(style: TextStyle): Style {
  const out: Style = {};
  for (const [name, value] of Object.entries(style)) for (const each of LONG[name] ?? [name]) out[each] = value;
  return out;
}

const isList = (row: Row): row is readonly (readonly [When, Said])[] => Array.isArray(row);

/**
 * The hook a component reads classes with that are only known when it runs, from the styles the compiler worked out for
 * them. Every answer is kept, so the same class string gives the same object again.
 */
export function classTable({ classes, together = [], silent = '' }: ClassTable): () => Look {
  const rows = new Map(Object.entries(classes).map(([name, row], at) => [name, { at, parts: written(row) }]));
  const joint = together.map(([names, row]) => ({ names: names.split(' '), parts: written(row) }));
  const quiet = new Set(silent.split(' '));
  const asked = [...rows.values(), ...joint].flatMap(({ parts }) => parts.map(([when]) => when)).filter((when) => Object.keys(when).length > 0);
  const looks = new Map<string, Look>();
  const lookFor = (holds: (when: When) => boolean): Look => {
    const key = asked.map((when) => Number(holds(when))).join('');
    let look = looks.get(key);
    if (!look) looks.set(key, (look = resolver(rows, joint, quiet, holds)));
    return look;
  };
  if (!asked.length) {
    const look = lookFor(() => true);
    return () => look;
  }
  return function useLook() {
    const dark = useColorScheme() === 'dark';
    const { width, height } = useWindowDimensions();
    return lookFor(
      (when) =>
        (when.dark ?? dark) === dark &&
        width >= (when.width ?? 0) &&
        width < (when.below ?? Infinity) &&
        height >= (when.height ?? 0) &&
        height < (when.shorter ?? Infinity) &&
        (when.portrait ?? height >= width) === height >= width &&
        (when.rtl ?? I18nManager.isRTL) === I18nManager.isRTL &&
        (when.ios ?? Platform.OS === 'ios') === (Platform.OS === 'ios'),
    );
  };
}

type Parts = readonly (readonly [When, Style | ((vars: Vars) => Style)])[];
const said = (one: Said): Parts[number][1] => (typeof one === 'function' ? (vars) => long(one(vars)) : long(one));
const written = (row: Row): Parts => (isList(row) ? row.map(([when, one]) => [when, said(one)] as const) : [[{}, said(row)]]);

/** Without any variables around it an element is in no container. */
const NOTHING: Vars = {};

function resolver(rows: ReadonlyMap<string, { at: number; parts: Parts }>, joint: readonly { names: string[]; parts: Parts }[], quiet: ReadonlySet<string>, holds: (when: When) => boolean): Look {
  interface Found {
    all: TextStyle;
    text: TextStyle;
  }
  const known = new Map<string, Found>();
  // what is worked out from the variables of a place is kept for as long as those are
  const placed = new WeakMap<Vars, Map<string, Found>>();
  const read = (value: Classes, vars: Vars = NOTHING): Found | undefined => {
    if (typeof value !== 'string' || value === '') return undefined;
    let found = known.get(value) ?? placed.get(vars)?.get(value);
    if (found) return found;
    let isPlaced = false;
    const names = new Set(value.split(/\s+/).filter(Boolean));
    const style: Style = {};
    const put = (parts: Parts): void => {
      for (const [when, part] of parts) {
        if (!holds(when)) continue;
        isPlaced ||= typeof part === 'function';
        Object.assign(style, typeof part === 'function' ? part(vars) : part);
      }
    };
    const own = [...names].map((name) => rows.get(name)).filter((row) => row !== undefined);
    for (const { parts } of own.sort((a, b) => a.at - b.at)) put(parts);
    for (const { names: needed, parts } of joint) if (needed.every((name) => names.has(name))) put(parts);
    if (__DEV__) for (const name of names) if (!rows.has(name) && !quiet.has(name)) warn(name);
    found = { all: style as TextStyle, text: Object.fromEntries(Object.entries(style).filter(([name]) => OF_TEXT.test(name))) as TextStyle };
    let kept = known;
    if (isPlaced) {
      kept = placed.get(vars) ?? new Map<string, Found>();
      placed.set(vars, kept);
    }
    kept.set(value, found);
    return found;
  };
  return Object.assign((value: Classes, vars?: Vars) => read(value, vars)?.all, { text: (value: Classes, vars?: Vars) => read(value, vars)?.text });
}

const warned = new Set<string>();

function warn(name: string): void {
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(`The class "${name}" has no style here. Morph writes the styles of the classes it sees while it converts: convert the component that passes this one together with those that get it, or give a style instead.`);
}
