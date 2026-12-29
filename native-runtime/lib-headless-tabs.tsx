import { createContext, use, useCallback, useId, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { filled, UNTOUCHED, usePressed, type Filled, type HeadlessProps } from './lib-headless';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';
import { Content } from './text-content';

/** Headless UI's TabGroup: the tabs and the panels belong together by the order they stand in. */

interface Tabs {
  index: number;
  set: (index: number) => void;
  tabs: Order;
  panels: Order;
}

interface Order {
  ids: readonly string[];
  join: (id: string) => () => void;
}

const Around = createContext<Tabs | null>(null);

function useTabs(): Tabs {
  const tabs = use(Around);
  if (!tabs) throw new Error('A tab stands outside its TabGroup');
  return tabs;
}

/** What stands in a group, in the order it came. */
function useOrder(): Order {
  const [ids, setIds] = useState<readonly string[]>([]);
  const join = useCallback((id: string) => {
    setIds((all) => (all.includes(id) ? all : [...all, id]));
    return () => setIds((all) => all.filter((one) => one !== id));
  }, []);
  return useMemo(() => ({ ids, join }), [ids, join]);
}

/** The place of an element among its kind; -1 until it is known, before anything is drawn. */
function usePlaceIn({ ids, join }: Order): number {
  const id = useId();
  useLayoutEffect(() => join(id), [join, id]);
  return ids.indexOf(id);
}

export interface TabGroupProps {
  children?: Filled<{ selectedIndex: number }>;
  selectedIndex?: number | null;
  defaultIndex?: number;
  onChange?: (index: number) => void;
  vertical?: boolean;
  manual?: boolean;
}

export function TabGroup({ children, selectedIndex, defaultIndex = 0, onChange, vertical: _vertical, manual: _manual }: TabGroupProps): ReactNode {
  const [index, set] = useControlled(selectedIndex ?? undefined, defaultIndex, onChange);
  const [tabs, panels] = [useOrder(), useOrder()];
  return <Around value={{ index, set, tabs, panels }}><Content>{filled(children, { selectedIndex: index })}</Content></Around>;
}

export function TabList({ children, ...props }: HeadlessProps<{ selectedIndex: number }>): ReactNode {
  return <Part role="tablist" {...props}>{filled(children, { selectedIndex: useTabs().index })}</Part>;
}

export interface TabBag {
  selected: boolean;
  hover: boolean;
  focus: boolean;
  active: boolean;
  autofocus: boolean;
  disabled: boolean;
}

export function Tab({ children, disabled, ...props }: HeadlessProps<TabBag>): ReactNode {
  const { index, set, tabs } = useTabs();
  const place = usePlaceIn(tabs);
  const [pressed, touches] = usePressed();
  const selected = place === index;
  return <Part role="tab" {...props} {...touches} disabled={disabled} aria-selected={selected} state={{ selected, pressed }} act={() => set(place)}>{filled(children, { ...UNTOUCHED, selected, active: pressed, disabled: !!disabled })}</Part>;
}

export function TabPanels({ children, ...props }: HeadlessProps<{ selectedIndex: number }>): ReactNode {
  return <Part {...props}>{filled(children, { selectedIndex: useTabs().index })}</Part>;
}

/** Shown while its tab is the chosen one; `unmount={false}` keeps it, and what is in it, out of sight. */
export function TabPanel({ children, unmount = true, static: always, ...props }: Omit<PartProps, 'children'> & { children?: Filled<{ selected: boolean; focus: boolean }>; unmount?: boolean; static?: boolean }): ReactNode {
  const { index, panels } = useTabs();
  const selected = usePlaceIn(panels) === index;
  if (!selected && unmount && !always) return null;
  return <Part role="tabpanel" {...props} hidden={!selected && !always} state={{ selected }}>{filled(children, { selected, focus: false })}</Part>;
}
