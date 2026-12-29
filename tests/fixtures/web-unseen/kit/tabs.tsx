import { createContext, memo, useContext, useMemo, useState, type ReactNode } from 'react';
interface TabsValue { value: string; pick: (value: string) => void }
const TabsContext = createContext<TabsValue>({ value: '', pick: () => {} });
function List({ children }: { children: ReactNode }) { return <div role="tablist">{children}</div>; }
export default function Tabs({ start, children }: { start: string; children: ReactNode }) {
  const [value, pick] = useState(start);
  const given = useMemo(() => ({ value, pick }), [value]);
  return <TabsContext.Provider value={given}><div>{children}</div></TabsContext.Provider>;
}
Tabs.List = List;
Tabs.Tab = memo(function Tab({ value, children }: { value: string; children: ReactNode }) {
  const tabs = useContext(TabsContext);
  return <button role="tab" aria-selected={tabs.value === value} onClick={() => tabs.pick(value)}>{children}</button>;
});
Tabs.Panel = ({ value, children }: { value: string; children: ReactNode }) => {
  const tabs = useContext(TabsContext);
  return tabs.value === value ? <div role="tabpanel">{children}</div> : null;
};
Tabs.displayName = 'Tabs';
