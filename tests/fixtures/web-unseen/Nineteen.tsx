import { createContext, use, useState, type ReactNode, type Ref } from 'react';
const Accent = createContext('blue');
function Label({ show }: { show: boolean }) {
  if (!show) return null;
  const accent = use(Accent);
  return <b>{accent}</b>;
}
function Field({ ref, label, ...rest }: { ref?: Ref<HTMLInputElement>; label: string } & React.ComponentProps<'input'>) {
  return <label>{label}<input ref={ref} {...rest} /></label>;
}
export function Nineteen({ children }: { children?: ReactNode }) {
  const [c, setC] = useState('red');
  const [el, setEl] = useState<HTMLInputElement | null>(null);
  return (
    <Accent value={c}>
      <title>{`Accent ${c}`}</title>
      <Label show={c !== 'green'} />
      <Field ref={setEl} label="Name" name="n" defaultValue="x" />
      <button onClick={() => { setC((x) => (x === 'red' ? 'green' : 'red')); el?.focus(); }}>swap</button>
      {children}
    </Accent>
  );
}
