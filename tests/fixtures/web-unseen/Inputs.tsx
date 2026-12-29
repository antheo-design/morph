import { useState, type ChangeEvent, type ComponentProps, type InputHTMLAttributes, type TextareaHTMLAttributes, type SelectHTMLAttributes, type KeyboardEventHandler, type ChangeEventHandler } from 'react';
function Plain({ value, onChange }: { value: string; onChange: (e: ChangeEvent<HTMLInputElement>) => void }) { return <input aria-label="Plain" value={value} onChange={onChange} />; }
function Handler({ value, onChange, onKeyDown }: { value: string; onChange: ChangeEventHandler<HTMLInputElement>; onKeyDown?: KeyboardEventHandler<HTMLInputElement> }) { return <input aria-label="Handler" value={value} onChange={onChange} onKeyDown={onKeyDown} />; }
interface LabelledProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'size'> { label: string; size?: 'sm' | 'lg'; onChange: (value: string) => void }
function Labelled({ label, size = 'sm', onChange, className, ...rest }: LabelledProps) { return <label className={className}>{label}<input data-size={size} onChange={(e) => onChange(e.target.value)} {...rest} /></label>; }
function Area(props: TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea {...props} className={`area ${props.className ?? ''}`} />; }
function Pick({ options, ...props }: { options: string[] } & SelectHTMLAttributes<HTMLSelectElement>) { return <select {...props}>{options.map((o) => <option key={o}>{o}</option>)}</select>; }
function Both({ multiline, onChange, value }: { multiline?: boolean; value: string; onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void }) { return multiline ? <textarea aria-label="Many" value={value} onChange={onChange} /> : <input aria-label="One" value={value} onChange={onChange} />; }
function Check({ onCheckedChange, ...props }: Omit<ComponentProps<'input'>, 'type' | 'onChange'> & { onCheckedChange?: (on: boolean) => void }) { return <input type="checkbox" onChange={(e) => onCheckedChange?.(e.target.checked)} {...props} />; }
export function Inputs() {
  const [v, setV] = useState({ a: '', b: '', c: '', d: '', e: 'x', f: '', g: '', h: false });
  const set = (key: 'a' | 'f' | 'g') => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((o) => ({ ...o, [key]: e.target.value }));
  const enter: KeyboardEventHandler<HTMLInputElement> = (e) => { if (e.key === 'Enter') setV({ ...v, b: e.currentTarget.value.toUpperCase() }); };
  return <div>
    <Plain value={v.a} onChange={set('a')} />
    <Handler value={v.b} onChange={(e) => setV({ ...v, b: e.target.value })} onKeyDown={enter} />
    <Labelled label="Name" size="lg" value={v.c} onChange={(c) => setV({ ...v, c })} className="named" placeholder="p" />
    <Area aria-label="Area" value={v.d} onChange={(e) => setV({ ...v, d: e.target.value })} rows={3} />
    <Pick aria-label="Pick" options={['x', 'y']} value={v.e} onChange={(e) => setV({ ...v, e: e.target.value })} />
    <Both value={v.f} onChange={set('f')} /><Both multiline value={v.g} onChange={set('g')} />
    <Check aria-label="Check" checked={v.h} onCheckedChange={(h) => setV({ ...v, h })} />
    <p>{JSON.stringify(v)}</p>
  </div>;
}
