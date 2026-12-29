import { Children, isValidElement, useState, type ReactElement, type ReactNode } from 'react';
import s from './tabs.module.css';
export function Tab({ children }: { title: string; count?: number; children: ReactNode }) { return <>{children}</>; }
function Tabs({ children }: { children: ReactNode }) {
  const tabs = Children.toArray(children).filter(isValidElement) as ReactElement<{ title: string; count?: number }>[];
  const [at, setAt] = useState(0);
  return (
    <div>
      <div className={s.tabs} role="tablist">{tabs.map((t, i) => <button key={t.props.title} role="tab" aria-selected={i === at} className={`${s.tab} ${i === at ? s.active : ''}`} onClick={() => setAt(i)}>{t.props.title}{t.props.count !== undefined && <span className={s.count}>{t.props.count}</span>}</button>)}</div>
      <div className={s.panel} role="tabpanel">{tabs[at]}</div>
    </div>
  );
}
export function Account() { return <Tabs><Tab title="Orders" count={3}><p>Three orders</p><p>Last one in May</p></Tab><Tab title="Address"><p>12 High St</p></Tab></Tabs>; }
