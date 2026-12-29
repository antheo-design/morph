import { useId, useLayoutEffect, useMemo } from 'react';
import type { CSSAnimationKeyframes, CSSKeyframesRule } from 'react-native-reanimated';
import { cssColor, cssFilter, cssLength, cssNumber, cssTransform, type Css } from './look-css';

/**
 * `@keyframes` of a `<style>` whose text is put together when the app runs. The `<style>` stands in the markup as a
 * StyleFrames, which reads them; what is animated by one of their names has the name, and is played by a Playing
 * (element-play.tsx), which is drawn after it.
 */

type Style = { [property: string]: unknown };

/** One step: its place from 0 to 1, and what it says, as it is written. */
interface Written {
  at: number;
  says: [property: string, value: string][];
}

interface Sheet {
  frames: Map<string, Written[]>;
  /** what becomes of the animations for people who asked for less motion */
  calm: 'paused' | 'none' | null;
}

/** All that stand in the app now, by who drew them, and who asked for keyframes that were not there yet. */
const sheets = new Map<string, Sheet>();
const waiting = new Set<() => void>();

function readSheet(css: string): Sheet {
  const sheet: Sheet = { frames: new Map(), calm: null };
  const text = css.replace(/\/\*[^]*?\*\//g, ' ');
  for (const { prelude, body } of blocksOf(text)) {
    const [, name] = /^@(?:-webkit-)?keyframes\s+['"]?([^\s'"]+)/.exec(prelude) ?? [];
    if (name) sheet.frames.set(name, blocksOf(body).flatMap(({ prelude: places, body: own }) => places.split(',').map((place) => ({ at: placeOf(place.trim()), says: saidIn(own) }))).sort((a, b) => a.at - b.at));
    else if (/prefers-reduced-motion\s*:\s*reduce/.test(prelude)) sheet.calm = /animation\s*:\s*none/.test(body) ? 'none' : /animation(?:-play-state)?\s*:[^;}]*paused/.test(body) ? 'paused' : null;
  }
  return sheet;
}

const placeOf = (text: string): number => (text === 'from' ? 0 : text === 'to' ? 1 : Number.parseFloat(text) / 100);

/** `a { … } b { … }`: what stands before each brace, and in it. */
function blocksOf(text: string): { prelude: string; body: string }[] {
  const found: { prelude: string; body: string }[] = [];
  let from = 0;
  for (let open = text.indexOf('{'); open >= 0; open = text.indexOf('{', from)) {
    let [end, depth] = [open + 1, 1];
    for (; end < text.length && depth; end++) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0;
    found.push({ prelude: text.slice(from, open).replace(/^[\s;]+/, '').trim(), body: text.slice(open + 1, end - 1) });
    from = end;
  }
  return found;
}

const saidIn = (body: string): Written['says'] =>
  body.split(';').flatMap((one): Written['says'] => {
    const colon = one.indexOf(':');
    return colon > 0 ? [[one.slice(0, colon).trim().toLowerCase(), one.slice(colon + 1).trim()]] : [];
  });

/** A number is one of points; one without a unit comes as a text. */
const inText = (value: Css): string | undefined => (typeof value === 'number' ? `${value}px` : value ? String(value) : undefined);

/** `var(--u)` with what it is where the element stands. */
function filled(text: string, vars: { readonly [name: string]: Css }): string {
  let out = text;
  for (let round = 0; round < 8 && out.includes('var('); round++) out = out.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (_, name: string, otherwise = '') => inText(vars[name]) ?? otherwise);
  return out;
}

const READ: { readonly [property: string]: [string, (text: string) => unknown] } = {
  opacity: ['opacity', cssNumber], color: ['color', cssColor], 'background-color': ['backgroundColor', cssColor], 'border-color': ['borderColor', cssColor], filter: ['filter', cssFilter],
  width: ['width', cssLength], height: ['height', cssLength], top: ['top', cssLength], right: ['right', cssLength], bottom: ['bottom', cssLength], left: ['left', cssLength], 'border-radius': ['borderRadius', cssLength],
  'animation-timing-function': ['animationTimingFunction', (text) => text],
};
const MOVES = ['translate', 'rotate', 'scale', 'transform'];

/** What stands between two commas, with the brackets in it. */
const ARG = String.raw`(?:[^(),]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*`;
const IN_THREE = new RegExp(String.raw`translate3d\((${ARG}),(${ARG}),(${ARG})\)`, 'g');
const FAR = new RegExp(String.raw`translateZ\((${ARG})\)`, 'g');

/** `translateZ(0)` has no step on a phone, and a step that is missing at one place cannot be on its way there. */
const deep = (text: string): string => text.replace(IN_THREE, 'translate($1,$2) translateZ($3)').replace(FAR, (_, by: string) => `translateZ(${/^\s*0(?:px)?\s*$/.test(by) ? '0.01px' : `calc(${by} + 0.01px)`})`);

function styleOf(says: Written['says'], vars: { readonly [name: string]: Css }): Style {
  const style: Style = {};
  const moves: { [name: string]: string } = {};
  for (const [property, value] of says) {
    const text = filled(value, vars);
    if (MOVES.includes(property)) moves[property] = property === 'transform' ? text : text === 'none' ? '' : `${property}(${text.split(/\s+/).join(', ')})`;
    const read = READ[property];
    const made = read?.[1](text);
    if (read && made !== undefined) style[read[0]] = made;
  }
  const all = MOVES.map((name) => moves[name] ?? '').join(' ').trim();
  if (Object.keys(moves).length) style['transform'] = cssTransform(deep(all) || 'none');
  return style;
}

const made = new Map<string, { [place: string]: Style }>();

/** `@keyframes` asked for by a name that only the running app knows: what they are is read when they are played. */
export class NamedFrames implements CSSKeyframesRule {
  constructor(
    readonly name: string,
    private readonly vars: { readonly [name: string]: Css } = {},
  ) {}

  /** The steps as Reanimated takes them, the same object for as long as they say the same. */
  get cssRules(): CSSAnimationKeyframes {
    const written = this.sheet?.frames.get(this.name);
    if (!written) return {};
    const key = JSON.stringify([written, this.vars]);
    const known = made.get(key) ?? Object.fromEntries(written.map(({ at, says }) => [`${at * 100}%`, styleOf(says, this.vars)]));
    // what the size of a box was on the way to the size it has is not asked for again
    if (!made.has(key) && made.size > 400) made.clear();
    made.set(key, known);
    return known as CSSAnimationKeyframes;
  }

  get cssText(): string {
    return JSON.stringify(this.cssRules);
  }

  get length(): number {
    return Object.keys(this.cssRules).length;
  }

  get calm(): Sheet['calm'] {
    return this.sheet?.calm ?? null;
  }

  private get sheet(): Sheet | undefined {
    return [...sheets.values()].findLast((sheet) => sheet.frames.has(this.name));
  }

  /** Tells when the `<style>` that has them comes after what asks for them; gives back how to stop. */
  wait(tell: () => void): (() => void) | undefined {
    if (this.sheet) return undefined;
    waiting.add(tell);
    return () => void waiting.delete(tell);
  }
}

/** `animation: ${name} 2s`: a name that no `<style>` has is no animation. */
export const namedFrames = (name: string | null | undefined, vars?: { readonly [name: string]: Css }): NamedFrames => new NamedFrames(name?.trim() ?? '', vars);

/** A `<style>` with `@keyframes`. It reads them as it is drawn, so that what is drawn after it finds them. */
export function StyleFrames({ css }: { css: string }): null {
  const id = useId();
  const sheet = useMemo(() => readSheet(css), [css]);
  sheets.set(id, sheet);
  useLayoutEffect(() => {
    sheets.set(id, sheet);
    for (const tell of [...waiting]) tell();
    return () => void sheets.delete(id);
  }, [id, sheet]);
  return null;
}
