import type { Phone } from '../../phone.js';
import type { Exports, Props } from '../../react.js';
import { REANIMATED_STYLE } from '../../../style-table.js';
import { LIVE, styleParts } from '../../styles.js';
import { CssMotion } from './css.js';
import { Entrances } from './entrances.js';
import { isHandle, type Handle, type LiveValues } from './live.js';

/** A view, as far as its place is asked for here. */
interface Place {
  tagName: string;
  getBoundingClientRect(): { x: number; y: number; width: number; height: number };
  parentElement: Place | null;
}

/** Where a view is in the one around it, which is what native code tells an animation. */
function placeOf(view: Place | null): { x: number; y: number; width: number; height: number } | null {
  if (!view) return null;
  const { x, y, width, height } = view.getBoundingClientRect();
  const around = view.parentElement?.getBoundingClientRect() ?? { x: 0, y: 0 };
  return { x: x - around.x, y: y - around.y, width, height };
}

type Values = Record<string, unknown>;
type Load = (file: string) => Exports;

/** Reanimated's own props of an animated component, which no view is given. */
const OWN = new Set(['ref', 'style', 'animatedProps', 'entering', 'exiting', 'layout', 'sharedTransitionTag', 'sharedTransitionStyle']);
const CSS_CALLBACK = /^onCSS(?:Animation|Transition)/;

/** Values with the shared ones among them read: `{ opacity: sv }`, also inside a transform. */
function read(value: unknown, isShared: (v: unknown) => v is { _value: unknown }): unknown {
  if (isShared(value)) return value._value;
  if (Array.isArray(value)) return value.map((v) => read(v, isShared));
  if (typeof value === 'object' && value !== null && !('$$typeof' in value) && Object.getPrototypeOf(Object.getPrototypeOf(value) ?? {}) === null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, read(v, isShared)]));
  return value;
}

/**
 * createAnimatedComponent: the component with everything animated about it worked out at the moment the tree is read.
 * Animated styles and props, shared values written into a style, CSS transitions and animations, entrances and exits.
 */
export function animatedComponents(phone: Phone, live: LiveValues, load: Load) {
  const { React } = phone;
  const isShared = (v: unknown): v is { _value: unknown } => typeof v === 'object' && v !== null && '_isReanimatedSharedValue' in v;
  const holdsShared = (v: unknown): boolean => isShared(v) || (Array.isArray(v) ? v.some(holdsShared) : typeof v === 'object' && v !== null && !('$$typeof' in v) && !isHandle(v) && Object.values(v).some(holdsShared));
  /** A style worked out when it is asked for. */
  const part = (now: () => Values): object => ({ [LIVE]: now });
  const parts = new WeakMap<Handle, object>();

  return (Component: unknown): unknown => {
    const named = Component as { displayName?: string; name?: string };
    const Animated = (props: Props): unknown => {
      const element = React.useRef<Place | null>(null);
      const tag = React.useRef<object>({}).current;
      const attached = React.useRef(new Set<Handle>()).current;
      const css = React.useRef<CssMotion | null>(null);
      const entrances = React.useRef<Entrances | null>(null);
      const skip = React.useContext(load('component/LayoutAnimationConfig.js')['SkipEnteringContext'] as { Provider: unknown; Consumer: unknown }) as { current: boolean } | null;
      css.current ??= new CssMotion(phone, load);
      entrances.current ??= new Entrances(phone, load);

      const given = styleParts(props['style']);
      const handles = given.filter(isHandle);
      const written = given.filter((s): s is Values => typeof s === 'object' && s !== null && !isHandle(s) && !Array.isArray(s));
      const flat = Object.assign({}, ...written) as Values;
      const animatedProps = styleParts(props['animatedProps']);
      const propHandles = animatedProps.filter(isHandle);
      const plainProps = Object.assign({}, ...animatedProps.filter((p) => !isHandle(p)).map((p) => read(p, isShared))) as Values;
      // a shape has no style: CSS in its animatedProps moves the props it is drawn with, unless a style is there as well
      const drawn = !written.length && Object.keys(plainProps).some((name) => REANIMATED_STYLE.has(name));
      const cssStyle = (): Values => (drawn ? { ...Object.fromEntries(Object.entries(props).filter(([name, value]) => !OWN.has(name) && /^(?:string|number)$/.test(typeof value))), ...plainProps } : (read(flat, isShared) as Values));
      const callbacks = Object.fromEntries(Object.entries(props).filter(([name]) => CSS_CALLBACK.test(name)));

      const latest = React.useRef(props);
      latest.current = props;
      const first = React.useRef(true);
      if (first.current && props['entering'] && skip?.current !== true) entrances.current.prepare(props['entering']);

      React.useLayoutEffect(() => {
        first.current = false;
        // views are mounted after the layout effects of a render and what those send to the UI thread
        phone.soon(() => phone.soon(() => entrances.current?.enter(latest.current['entering'], placeOf(element.current))));
        return () => {
          for (const handle of attached) handle.viewDescriptors.remove(tag);
          attached.clear();
          css.current?.stop();
          entrances.current?.leave(latest.current['exiting'], placeOf(element.current));
        };
      }, []);
      React.useLayoutEffect(() => {
        if (props['layout']) phone.soon(() => phone.soon(() => entrances.current?.move(latest.current['layout'], placeOf(element.current))));
      });
      React.useLayoutEffect(() => {
        css.current?.update(cssStyle(), callbacks, element.current?.tagName ?? '');
        const wanted = new Set([...handles, ...propHandles]);
        for (const handle of attached) if (!wanted.has(handle)) handle.viewDescriptors.remove(tag);
        for (const handle of wanted) if (!attached.has(handle)) handle.viewDescriptors.add({ tag }, handle.styleUpdaterContainer);
        attached.clear();
        for (const handle of wanted) attached.add(handle);
      });

      // Reanimated hands its own ref to the view, and that one never changes: a ref given to it is attached when the view
      // comes and let go of when it leaves, and one that is another function in a later render is not called in between
      const letGo = React.useRef<(() => void) | null>(null);
      const joined = React.useRef((instance: typeof element.current): void => {
        element.current = instance;
        const undo = letGo.current;
        letGo.current = null;
        if (!instance && undo) return undo();
        const ref = latest.current['ref'];
        if (typeof ref === 'function') {
          const cleanup: unknown = (ref as (e: unknown) => unknown)(instance);
          if (instance && typeof cleanup === 'function') letGo.current = cleanup as () => void;
        } else if (ref) (ref as { current: unknown }).current = instance;
      }).current;

      const shown: Props = { ref: joined };
      for (const [name, value] of Object.entries(props)) {
        if (OWN.has(name) || CSS_CALLBACK.test(name)) continue;
        const events = typeof value === 'object' && value !== null && 'workletEventHandler' in value ? (value.workletEventHandler as { listeners: Record<string, unknown> }).listeners : null;
        if (events) Object.assign(shown, events);
        else shown[name] = isShared(value) ? value._value : value;
      }
      const isMoving = Object.keys(flat).some((name) => REANIMATED_STYLE.has(name));
      if (props['style'] !== undefined || props['entering'] || props['layout']) {
        shown['style'] = [
          ...given.map((style) => {
            if (isHandle(style)) {
              let made = parts.get(style);
              if (!made) parts.set(style, (made = part(() => live.of(style))));
              return made;
            }
            return holdsShared(style) ? part(() => read(style, isShared) as Values) : style;
          }),
          ...(isMoving ? [part(() => css.current?.now() ?? {})] : []),
          ...(props['entering'] || props['layout'] ? [part(() => entrances.current?.now() ?? {})] : []),
        ];
      }
      if (animatedProps.length) {
        const asProps = (values: Values): Values => Object.fromEntries(Object.entries(values).filter(([name]) => !REANIMATED_STYLE.has(name)));
        const now = (): Values => Object.assign({}, ...animatedProps.map((p) => (isHandle(p) ? live.of(p) : asProps(read(p, isShared) as Values))), drawn ? css.current?.now() : {}) as Values;
        Object.assign(shown, Object.assign({}, ...animatedProps.map((p) => (isHandle(p) ? p.initial.value : asProps(read(p, isShared) as Values)))));
        shown['$live'] = now;
      }
      return React.createElement(Component, shown);
    };
    return Object.assign(Animated, { displayName: `Animated(${named.displayName ?? named.name ?? 'Component'})` });
  };
}
