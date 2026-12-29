import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { StandIn } from '../phone.js';
import { componentTable, kindProblem } from '../prop-kinds.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { coreTable } from './core-props.js';
import { readSvg } from './skia-svg.js';

const NAME = '@shopify/react-native-skia';
const FROM = 'lib/module/';
const TYPES = `${NAME}/lib/typescript/src/renderer/components/index.d.ts`;

/** Skia itself, compiled to WebAssembly: one for the process, for it is large and holds nothing of a component. */
let skiaCode: unknown = null;

/** Skia's C++ is slow to start and starts only asynchronously, so a render that imports it waits for it first. */
async function start(root: string): Promise<void> {
  if (skiaCode) return;
  const script = join(root, 'node_modules', 'canvaskit-wasm', 'bin', 'full', 'canvaskit.js');
  if (!existsSync(script)) throw new RenderError('load', `The render check runs ${NAME} on canvaskit-wasm, which is not installed in ${root}.`);
  const load = createRequire(script)(script) as (options: object) => Promise<unknown>;
  const made = (await load({ locateFile: (file: string) => join(script, '..', file) })) as { Shader: Record<string, (...args: unknown[]) => unknown> };
  for (const [name, gradient] of Object.entries(made.Shader)) if (/^Make\w*Gradient$/.test(name)) made.Shader[name] = (...args) => gradient.apply(made.Shader, args.map(coloursHere));
  skiaCode = made;
}

/**
 * A gradient takes a list of colours only if it is an `instanceof Array` of `Float32Array`. The code of a component runs in
 * a world of its own, whose lists are neither to this one; on a phone there is one world, and any list of colours will do.
 */
const coloursHere = (value: unknown): unknown => (Array.isArray(value) && value.length && value.every((one) => ArrayBuffer.isView(one)) ? Array.from(value as Float32Array[], (one) => Float32Array.from(one)) : value);

/** A shared value, or one key of one (`select(data, 'x')`), either of which a drawing takes in place of a value. */
type Moving = { value: unknown; _value: unknown } | { __sv: { _value: Record<string, unknown> }; __key: string };
const isMoving = (value: unknown): value is Moving => typeof value === 'object' && value !== null && ('__sv' in value || '_isReanimatedSharedValue' in value);
/** `_value` is where Reanimated keeps it: reading `value` while React renders is a fault of the reader. */
const nowOf = (value: Moving): unknown => ('__sv' in value ? value.__sv._value[value.__key] : value._value);

/**
 * @shopify/react-native-skia. Its own code runs on Skia's own C++ compiled to WebAssembly (canvaskit-wasm, which the
 * package brings): a path that does not parse gives null, a shader that does not compile gives its error, and a path
 * measures what it measures on a phone. Nothing is painted: what is in a Canvas stands in the tree as it was written
 * (`Circle`, `LinearGradient`), with moving values as they are now.
 *
 * On a phone the inside of a Canvas is drawn by a renderer of its own, which does not pass on the contexts around the
 * Canvas. Here it does, so a component inside a Canvas that reads such a context is not caught.
 */
export const skia: StandIn = (phone) => {
  const { React, realm } = phone;
  const inCanvas = phone.canvas;
  const SkiaPictureView = (props: Props): unknown => phone.view('SkiaPictureView', { $kind: 'SkiaPictureView' }, new Map([...coreTable(phone, 'View'), ...OPEN('picture', 'mode', 'debug', 'opaque', 'highBitDepth', 'androidWarmup')]), props);

  const Canvas = (props: Props): unknown => {
    const { ref, children, onSize, onLayout, ...rest } = props;
    if (onLayout !== undefined) throw new RenderError('prop', 'onLayout of <Canvas> is never called on a phone. Use onSize or useCanvasSize().');
    const view = React.useRef<{ measure(done: (...frame: number[]) => void): void; measureInWindow(done: (...frame: number[]) => void): void } | null>(null);
    React.useImperativeHandle(ref, () => ({
      measure: (done: (...frame: number[]) => void) => view.current?.measure(done),
      measureInWindow: (done: (...frame: number[]) => void) => view.current?.measureInWindow(done),
      redraw: () => {},
      getNativeId: () => 1,
      makeImageSnapshot: () => refusePixels('makeImageSnapshot'),
      makeImageSnapshotAsync: () => refusePixels('makeImageSnapshotAsync'),
    }));
    React.useLayoutEffect(() => {
      if (!isMoving(onSize) || '__sv' in onSize) return;
      const size = onSize;
      view.current?.measure((_x, _y, width, height) => phone.soon(() => phone.worklet(() => void (size.value = { width, height }))));
    }, [onSize]);
    const table = new Map([...coreTable(phone, 'View'), ...OPEN('debug', 'opaque', 'colorSpace', 'highBitDepth', 'android', 'androidWarmup')]);
    return phone.view('SkiaCanvas', { $kind: 'Canvas' }, table, { ...rest, ref: view }, React.createElement(inCanvas.Provider, { value: true }, children));
  };

  /** A component that draws: its own code runs, and what it would hand to Skia's renderer stands in the tree instead. */
  const drawn = (name: string, real: (props: Props) => unknown) => {
    const table = componentTable(phone.root, TYPES, name);
    if (!table) return real;
    const Drawn = (props: Props): unknown => {
      for (const [prop, value] of Object.entries(props)) {
        const kind = table.get(prop);
        if (!kind) {
          if (value !== undefined && prop !== 'children') phone.ignored.add(`${name} ${prop}`);
          continue;
        }
        const problem = prop === 'children' ? null : kindProblem(kind, isMoving(value) ? nowOf(value) : value);
        if (problem) throw new RenderError('prop', `${prop} of <${name}> is ${problem}.`);
      }
      const element = real(props);
      if (!React.isValidElement(element) || typeof element.type !== 'string' || !element.type.startsWith('sk')) return element;
      if (!React.use(inCanvas)) throw new RenderError('element', `<${name}> stands outside a <Canvas>, where React Native has no such view and crashes.`);
      const { children, ...own } = element.props;
      const live = (): Props => Object.fromEntries(Object.entries(own).map(([prop, value]) => [prop, isMoving(value) ? nowOf(value) : value]));
      return React.createElement(`S${element.type.slice(1)}`, { ...own, $kind: name, $live: live }, children);
    };
    return Object.assign(Drawn, { displayName: name });
  };

  const real = realm.library({
    name: NAME,
    entry: `${FROM}index.js`,
    files: {
      [`${FROM}skia/NativeSetup.js`]: () => ({}),
      [`${FROM}skia/Skia.js`]: (load) => {
        const { Host } = load(`${FROM}skia/web/Host.js`) as { Host: { prototype: object } & (new () => object) };
        phone.worklets.passes((value) => value instanceof Host);
        Object.defineProperty(Host.prototype, 'toJSON', { value: described });
        const made = (load(`${FROM}skia/web/JsiSkia.js`)['JsiSkApi'] as (skia: unknown) => Exports)(skiaCode);
        // the fonts of the system are the phone's: any family is there, and its letters have no width here
        const system = { countFamilies: () => 1, getFamilyName: () => 'System', matchFamilyStyle: () => undefined, dispose: () => {} };
        const fonts = Object.assign(Object.create(made['FontMgr'] as object) as object, { System: () => system });
        // the web version asks a page to read an SVG
        const SVG = {
          MakeFromData: (data: unknown): unknown => (made['SVG'] as { MakeFromData(data: unknown): unknown }).MakeFromData(data),
          MakeFromString: (text: string): unknown => {
            const read = readSvg(text);
            for (const tag of read?.strange ?? []) phone.ignored.add(`Skia.SVG <${tag}>`);
            return read && Object.assign(new Host(), { __typename__: 'SVG', source: text, width: () => 0, height: () => 0, dispose: () => {} });
          },
        };
        return { Skia: phone.worklets.shared({ ...made, FontMgr: fonts, SVG }) };
      },
      [`${FROM}renderer/Offscreen.js`]: (_, own) => ({ ...own(), isOnMainThread: () => phone.thread === 'ui' }),
      [`${FROM}renderer/Canvas.js`]: (_, own) => ({ ...own(), Canvas }),
      [`${FROM}specs/SkiaPictureViewNativeComponent.js`]: () => ({ default: 'SkiaCanvas' }),
      [`${FROM}views/SkiaPictureView.js`]: () => ({ SkiaPictureView }),
      [`${FROM}renderer/components/index.js`]: (_, own) => {
        const all = own();
        return Object.fromEntries(Object.keys(all).map((name) => [name, /^[A-Z]/.test(name) && typeof all[name] === 'function' ? drawn(name, all[name] as (props: Props) => unknown) : all[name]]));
      },
    },
  });
  return Object.fromEntries(Object.keys(real).map((name) => [name, real[name]]));
};
skia.ready = start;

const refusePixels = (what: string): never => {
  throw new RenderError('stand-in', `The render check paints nothing, so ${what} of <Canvas> has no picture to give.`);
};

/** Props that are taken as they are: their types are the type check's to hold. */
const OPEN = (...names: string[]) => names.map((name) => [name, { kinds: new Set(['any'] as const), words: new Set<string>() }] as const);

/** What an object of Skia is, as plain data for the tree: a path says its shape, the rest their kind. */
function described(this: { __typename__?: string; source?: string; toSVGString?: () => string; x?: unknown; y?: unknown; width?: unknown; height?: unknown }): unknown {
  if (typeof this.source === 'string') return { [this.__typename__ ?? 'SVG']: this.source };
  if (typeof this.toSVGString === 'function') return { [this.__typename__ ?? 'Path']: this.toSVGString() };
  const at = Object.fromEntries((['x', 'y', 'width', 'height'] as const).filter((name) => typeof this[name] === 'number').map((name) => [name, this[name]]));
  return Object.keys(at).length ? at : { [this.__typename__ ?? 'Skia']: 'native' };
}
