import { useState, type ReactNode } from 'react';
const PanelRoot = ({ children }: { children: ReactNode }) => <section>{children}</section>;
const PanelTitle = ({ children }: { children: ReactNode }) => <h4>{children}</h4>;
function PanelBody({ children, open = false }: { children: ReactNode; open?: boolean }) {
  const [isOpen, setOpen] = useState(open);
  return <div><button onClick={() => setOpen(!isOpen)}>{isOpen ? 'Hide' : 'Show'}</button>{isOpen && <p>{children}</p>}</div>;
}
const Panel = { Root: PanelRoot, Title: PanelTitle, Body: PanelBody } as const;
export default Panel;
