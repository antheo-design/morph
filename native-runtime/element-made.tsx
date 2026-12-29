import { cloneElement, Fragment, useLayoutEffect, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import type { HostInstance } from 'react-native';
import { animate, animationsOf, type Keyframes, type PlayOptions } from './element-play';
import { matrixOf, writeShape } from './element-shape';

type Listener = () => unknown;
type Style = { readonly [property: string]: unknown };
type Shape = Parameters<typeof writeShape>[0];
type View = HostInstance | NonNullable<Shape>;
type Drawing = ReactElement<{ ref?: unknown; style?: unknown }>;

/** Those who want to hear of a change. */
class Heard {
  private readonly listeners = new Set<Listener>();
  readonly hear = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  protected tellAll(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

/** The steps of React Native's `transform` as the text of an SVG's, for a shape that is turned about the corner of its drawing. */
const textOf = (steps: readonly Style[]): string =>
  steps.flatMap((step) => Object.entries(step)).map(([name, value]) => {
    const number = parseFloat(String(value)) || 0;
    if (name === 'translateX' || name === 'translateY') return `translate(${name === 'translateX' ? `${number} 0` : `0 ${number}`})`;
    if (name === 'scaleX' || name === 'scaleY') return `scale(${name === 'scaleX' ? `${number} 1` : `1 ${number}`})`;
    return name === 'rotateZ' ? `rotate(${number})` : `${name}(${number})`;
  }).join(' ');

/** What an animation says of a shape, as the attributes of one. */
const attributesOf = ({ transform, ...style }: Style): { [name: string]: string } =>
  Object.fromEntries([...(Array.isArray(transform) ? [['transform', `matrix(${matrixOf(textOf(transform as Style[])).join(' ')})`] as const] : []), ...Object.entries(style).filter(([, value]) => value !== null).map(([name, value]) => [name, String(value)] as const)]);

let count = 0;

/**
 * What `document.createElement('span')` gives here. The markup it stands for is written in the element it is put into,
 * and shows for as long as this is in there; code goes on writing to it, animating it and taking it out as it did.
 */
export class MadeElement extends Heard {
  readonly id = `made-${++count}`;
  /** what code has said about it so far */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the markup takes what the code it came from wrote
  now: { readonly [name: string]: any } = {};
  /** the view it is drawn by, once it is */
  node: View | null = null;
  /** how an animation has it look, also before there is a view to tell */
  moved: Style | null = null;
  private place: MadeList | null = null;
  private readonly inside = new Map<string, MadeList>();
  private readonly handlers = new Map<string, Set<Listener>>();

  constructor(private readonly isShape: boolean) {
    super();
  }

  get isConnected(): boolean {
    return this.place !== null;
  }

  readonly hold = (node: object | null): void => {
    this.node = node as View | null;
    if (node && this.moved) this.tellView(this.moved);
  };

  set(said: { readonly [name: string]: unknown }): void {
    this.now = { ...this.now, ...said };
    if (this.place) this.tellAll();
  }

  /** What a copy of an element shows (element-copy.ts); one that is made anew has its words in its markup. */
  copy(_isSeen?: boolean): ReactNode {
    return null;
  }

  /** The list of what is put into it, by the name it has in the code. */
  at(name: string): MadeList {
    let list = this.inside.get(name);
    if (!list) this.inside.set(name, (list = new MadeList()));
    return list;
  }

  putIn(place: MadeList): void {
    if (this.place !== place) this.remove();
    this.place = place;
  }

  remove(): void {
    const { place } = this;
    this.place = null;
    place?.leave(this);
  }

  animate(keyframes: Keyframes, options?: number | PlayOptions): ReturnType<typeof animate> {
    return animate(this, keyframes, options);
  }

  getAnimations(): ReturnType<typeof animationsOf> {
    return animationsOf(this);
  }

  /** An animation of it ends once, so that a listener that hears one time only is not told apart. */
  addEventListener(type: string, handler: Listener, _options?: unknown): void {
    this.handlers.set(type, (this.handlers.get(type) ?? new Set<Listener>()).add(handler));
  }

  /** What happened to its view, told to the code that listens. */
  tell(type: string): void {
    for (const handler of [...(this.handlers.get(type) ?? [])]) handler();
  }

  /** How `animate` draws a frame (element-play.tsx). */
  setNativeProps({ style }: { style?: unknown }): void {
    this.moved = { ...this.moved, ...(style as Style) };
    if (this.node) this.tellView(style as Style);
  }

  private tellView(style: Style): void {
    if (this.isShape) writeShape(this.node as Shape, attributesOf(style));
    else this.node?.setNativeProps({ style } as never);
  }

  /** Its markup as it looks now, so that it is not seen for a moment where the animation did not have it yet. */
  drawn(markup: Drawing): Drawing {
    if (!this.moved || markup.props.ref !== this.hold) return markup;
    if (!this.isShape) return cloneElement(markup, { style: [markup.props.style, this.moved] });
    const { transform, ...said } = attributesOf(this.moved);
    return cloneElement(markup as ReactElement<{ [name: string]: unknown }>, { ...said, ...(transform ? { transform: matrixOf(transform) } : {}) }) as Drawing;
  }
}

export const makeElement = (): MadeElement => new MadeElement(false);
export const makeShape = (): MadeElement => new MadeElement(true);

/** What code has put into an element, in order. */
export class MadeList extends Heard {
  private all: readonly MadeElement[] = [];
  readonly shown = (): readonly MadeElement[] => this.all;

  show(one: MadeElement): void {
    one.putIn(this);
    this.all = [...this.all.filter((other) => other !== one), one];
    this.tellAll();
  }

  leave(one: MadeElement): void {
    this.all = this.all.filter((other) => other !== one);
    this.tellAll();
  }

  /** Draws each of them, and nothing else again when one comes or goes. */
  map(draw: (one: MadeElement) => ReactElement): ReactElement {
    return <All of={this} draw={draw} />;
  }
}

type Draw = { draw: (one: MadeElement) => ReactElement };

function All({ of, draw }: Draw & { of: MadeList }): ReactNode {
  return useSyncExternalStore(of.hear, of.shown, of.shown).map((one) => <One key={one.id} one={one} draw={draw} />);
}

function One({ one, draw }: Draw & { one: MadeElement }): ReactNode {
  const now = (): unknown => one.now;
  useSyncExternalStore(one.hear, now, now);
  return <Fragment>{one.drawn(draw(one) as Drawing)}</Fragment>;
}

/** The place in an element for what code makes and puts into it. It is empty again when its component goes. */
export function useMade(): MadeList {
  const [list] = useState(() => new MadeList());
  useLayoutEffect(() => () => list.shown().forEach((one) => one.remove()), [list]);
  return list;
}
