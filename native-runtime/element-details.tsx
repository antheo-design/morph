import { Children, createContext, isValidElement, use, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import type { HostInstance } from 'react-native';
import { syntheticEvent, withFields, type EventHandler, type SyntheticEvent } from './element-events';
import { attach } from './element-ref';
import type { ElementAttributes, RefTo } from './element-types';
import { Part, type PartProps } from './lib-part';
import { ScopedText } from './text-scope';

/** What a ref to a `<details>` gives: whether it is open, which can be set. */
export interface DetailsElement extends HostInstance {
  open: boolean;
}

export type ToggleEvent = SyntheticEvent<DetailsElement> & { readonly newState: 'open' | 'closed' };

export interface DetailsAttributes extends ElementAttributes {
  open?: boolean;
  /** of the details with the same name only one is open */
  name?: string;
  onToggle?: EventHandler<ToggleEvent>;
}

/** Its `style` may ask whether it is open, and so may that of its Summary. */
type Own = Omit<PartProps, 'style'> & { style?: PartProps['style'] | ElementAttributes['style'] };

export interface DetailsProps extends Omit<DetailsAttributes, 'style'>, Pick<Own, 'style' | 'textStyle' | 'moving' | 'onState'> {
  ref?: RefTo<DetailsElement>;
}

const Opened = createContext<{ open: boolean; toggle(): void }>({ open: false, toggle: () => {} });
const named = new Map<string, Set<() => void>>();

/** A `<details>`: its Summary is always shown, and a press on that shows or hides the rest. */
export function Details({ ref, open: asked = false, name, onToggle, children, ...props }: DetailsProps): ReactNode {
  const [open, setOpen] = useState(asked);
  const [before, setBefore] = useState(asked);
  if (before !== asked) {
    setBefore(asked);
    setOpen(asked);
  }
  useEffect(() => {
    if (!name || !open) return undefined;
    const others = named.get(name) ?? new Set();
    const close = (): void => setOpen(false);
    others.forEach((other) => other());
    named.set(name, others.add(close));
    return () => void others.delete(close);
  }, [name, open]);
  const toggle = (): void => setOpen(!open);
  const node = useRef<DetailsElement>(null);
  const latest = useRef({ open, onToggle });
  useLayoutEffect(() => {
    latest.current = { open, onToggle };
  });
  // as in a browser, whatever opened or closed it: a press, its attribute, code
  const told = useRef(open);
  useEffect(() => {
    if (told.current === open || !node.current) return;
    told.current = open;
    latest.current.onToggle?.(withFields(syntheticEvent('toggle', node.current, null), { newState: open ? ('open' as const) : ('closed' as const) }));
  }, [open]);
  const take = useCallback(
    (view: HostInstance | null) => {
      if (!view) return undefined;
      node.current = Object.defineProperty(view, 'open', { configurable: true, get: () => latest.current.open, set: setOpen }) as DetailsElement;
      return attach(ref as Ref<DetailsElement> | undefined, node.current);
    },
    [ref],
  );
  const parts = Children.toArray(children);
  const isSummary = (part: ReactNode): part is ReactElement => isValidElement(part) && part.type === Summary;
  return (
    <Opened value={{ open, toggle }}>
      <Part role="group" {...(props as PartProps)} ref={take} state={{ open }}>
        {parts.find(isSummary) ?? <Summary marker>Details</Summary>}
        {open && parts.filter((part) => !isSummary(part))}
      </Part>
    </Opened>
  );
}

export type SummaryProps = Own & {
  /** the small triangle a browser puts before it */
  marker?: boolean;
};

/** The `<summary>` of a Details: the part that is always there and opens the rest. */
export function Summary({ children, marker = false, ...props }: SummaryProps): ReactNode {
  const { open, toggle } = use(Opened);
  return (
    <Part role="button" {...(props as PartProps)} aria-expanded={open} state={{ open }} act={toggle} {...(marker && { base: { flexDirection: 'row' } })}>
      {/* with plain words after it, it is one text with them, so the space is one of that */}
      {marker && <ScopedText aria-hidden>{open ? '\u25be ' : '\u25b8 '}</ScopedText>}
      {children}
    </Part>
  );
}
