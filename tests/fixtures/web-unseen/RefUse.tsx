import { forwardRef, useEffect, useRef, useState, type ComponentPropsWithoutRef, type RefObject } from 'react';
const Box = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>((props, ref) => <div ref={ref} {...props} />);
const Field = forwardRef<HTMLInputElement, { label: string }>(({ label }, ref) => <label>{label}<input ref={ref} aria-label={label} /></label>);
function useOutside(ref: RefObject<HTMLElement | null>, run: () => void) {
  useEffect(() => {
    const on = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) run(); };
    document.addEventListener('click', on);
    return () => document.removeEventListener('click', on);
  }, [ref, run]);
}
const describe = (el: HTMLElement | null) => (el ? el.tagName : 'none');
export function RefUse() {
  const box = useRef<HTMLDivElement>(null);
  const plain = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [out, setOut] = useState(0);
  const [said, setSaid] = useState('');
  useOutside(box, () => setOut((n) => n + 1));
  return (
    <div>
      <Box ref={box} id="b"><button>In</button></Box>
      <Box ref={plain} id="p">Plain</Box>
      <Field ref={field} label="Name" />
      <button onClick={() => setSaid(describe(plain.current))}>What</button>
      <button onClick={() => setSaid(field.current?.value ?? '')}>Read</button>
      <p>{out} {said}</p>
    </div>
  );
}
