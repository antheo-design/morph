import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { PixelRatio, StyleSheet, View, type HostInstance, type ViewStyle } from 'react-native';
import { Shown, SkiaScreen } from './canvas-2d';
import type { CanvasLike } from './canvas-element';
import { fingersFor } from './canvas-listeners';
import { OffScreen } from './canvas-offscreen';
import { sizeIn } from './element-canvas';
import { readCss } from './element-written';
import type { Css } from './look-css';

let made = 0;
const camel = (name: string): string => name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** One property of a canvas's style as a view has it. */
function viewStyle(name: string, value: Css): { [property: string]: unknown } {
  const text = String(value ?? '').trim();
  if (name === 'inset') {
    const [top = '', right = top, bottom = top, left = right] = text.split(/\s+/);
    return { ...readCss('top', top), ...readCss('right', right), ...readCss('bottom', bottom), ...readCss('left', left) };
  }
  if (name === 'position') return { position: /^(?:absolute|fixed)$/.test(text) ? 'absolute' : 'relative' };
  if (name === 'display') return { display: text === 'none' ? 'none' : 'flex' };
  if (name === 'opacity') return { opacity: text === '' ? 1 : Number(text) };
  if (name === 'pointerEvents') return { pointerEvents: text === 'none' ? 'none' : 'auto' };
  return readCss(name, value);
}

/** What code writes to `canvas.style`. */
type Written = { [property: string]: Css } & { cssText: string; setProperty(name: string, value: string | null): void; removeProperty(name: string): void };

/** What code has put into an element of the page. */
class Inside {
  private all: readonly Made[] = [];
  private readonly listeners = new Set<() => void>();
  readonly shown = (): readonly Made[] => this.all;
  readonly hear = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  set(all: readonly Made[]): void {
    this.all = all;
    for (const listener of [...this.listeners]) listener();
  }
}

const insides = new WeakMap<object, Inside>();
/** The canvases of an element, which come before or after the part that shows them. */
function insideOf(element: object): Inside {
  let inside = insides.get(element);
  if (!inside) insides.set(element, (inside = new Inside()));
  return inside;
}

const NOWHERE = new Inside();

/** `document.createElement('canvas')` for one that is put into the page. It draws as one on no screen does, and shows it in a view. */
class Made extends OffScreen {
  readonly id = ++made;
  readonly screen = new Shown();
  readonly fingers = fingersFor(this.events);
  node: HostInstance | null = null;
  place: Inside | null = null;
  private box: { width: number; height: number } | null = null;
  private said: { readonly [property: string]: unknown } = {};
  private readonly watchers = new Set<() => void>();
  readonly styled = (): { readonly [property: string]: unknown } => this.said;
  readonly watch = (told: () => void): (() => void) => {
    this.watchers.add(told);
    return () => void this.watchers.delete(told);
  };

  private write(name: string, value: Css): void {
    if (name === 'cssText') {
      this.said = {};
      for (const one of String(value ?? '').split(/;(?![^(]*\))/)) {
        const at = one.indexOf(':');
        if (at > 0) this.write(camel(one.slice(0, at).trim()), one.slice(at + 1).replace(/!\s*important\s*$/, '').trim());
      }
    }
    // the size of the drawing is that of the box too, where no style says another
    this.said = { ...this.said, ...(name === 'cssText' || !name ? null : viewStyle(name, value)) };
    for (const told of [...this.watchers]) told();
  }

  readonly style = new Proxy({} as Written, {
    get: (held, name: string) => (name === 'setProperty' || name === 'removeProperty' ? (property: string, value: string | null = '') => this.write(camel(property), value) : (held[name] ?? '')),
    set: (held, name: string, value: Css) => {
      held[name] = value;
      this.write(name, value);
      return true;
    },
  });

  override get width(): number {
    return super.width;
  }
  override set width(width: number) {
    super.width = width;
    this.write('', null);
  }
  override get height(): number {
    return super.height;
  }
  override set height(height: number) {
    super.height = height;
    this.write('', null);
  }

  override get clientWidth(): number {
    return Math.round(this.box?.width ?? 0);
  }
  override get clientHeight(): number {
    return Math.round(this.box?.height ?? 0);
  }
  override get isConnected(): boolean {
    return this.place !== null;
  }
  override getBoundingClientRect(): ReturnType<CanvasLike['getBoundingClientRect']> {
    return this.node?.getBoundingClientRect() ?? super.getBoundingClientRect();
  }

  setBox(width: number, height: number): void {
    this.box = { width, height };
    this.context?.paper.changed();
  }

  protected override show(): void {
    const { box } = this;
    if (box && this.context) this.screen.draw(this.context, { width: PixelRatio.getPixelSizeForLayoutSize(box.width), height: PixelRatio.getPixelSizeForLayoutSize(box.height) });
  }

  remove(): void {
    const { place } = this;
    this.place = null;
    place?.set(place.shown().filter((one) => one !== this));
  }
}

/** A canvas that code makes and puts into an element of the page. */
export type MadeCanvas = CanvasLike & Pick<Made, 'style' | 'remove'>;
export const makeCanvas = (): MadeCanvas => new Made() as unknown as MadeCanvas;

/** `host.appendChild(canvas)`, and `host.prepend(canvas)` for one that comes before the others. */
export function putCanvas(element: object | null | undefined, given: MadeCanvas, isFirst = false): void {
  const canvas = given as unknown as Made;
  if (!element) return;
  canvas.remove();
  const inside = insideOf(element);
  canvas.place = inside;
  inside.set(isFirst ? [canvas, ...inside.shown()] : [...inside.shown(), canvas]);
}

/** The place in an element, held by a ref, for the canvases that code puts into it. */
export function CanvasesIn({ of }: { of: { readonly current: object | null } }): ReactNode {
  const [inside, setInside] = useState(NOWHERE);
  // the ref of what is around this is there once all of it is
  useEffect(() => {
    setInside(of.current ? insideOf(of.current) : NOWHERE);
  });
  return useSyncExternalStore(inside.hear, inside.shown).map((canvas) => <OneCanvas key={canvas.id} canvas={canvas} />);
}

function OneCanvas({ canvas }: { canvas: Made }): ReactNode {
  const said = useSyncExternalStore(canvas.watch, canvas.styled) as ViewStyle;
  const { width, height } = canvas;
  return (
    <View
      {...canvas.fingers}
      ref={(node) => {
        canvas.node = node;
      }}
      onLayout={({ nativeEvent: { layout } }) => canvas.setBox(layout.width, layout.height)}
      style={[styles.canvas, sizeIn(said, { width, height }), said]}
    >
      <SkiaScreen screen={canvas.screen} />
    </View>
  );
}

const styles = StyleSheet.create({ canvas: { overflow: 'hidden' } });
