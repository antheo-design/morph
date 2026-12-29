import { useId, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import './form.css';
function Field({ label, hint, error, ...props }: { label: string; hint?: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return <div className={['field', error && 'invalid'].filter(Boolean).join(' ')}><label htmlFor={id}>{label}{props.required && <span className="req"> *</span>}</label><input id={id} {...props} />{(error || hint) && <span className="hint">{error ?? hint}</span>}</div>;
}
export default function Contact({ onSend }: { onSend: (v: { name: string; mail: string }) => void }) {
  const [v, setV] = useState({ name: '', mail: '' });
  const [errors, setErrors] = useState<Partial<typeof v>>({});
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Partial<typeof v> = {};
    if (!v.name.trim()) next.name = 'Tell us your name';
    if (!/^\S+@\S+$/.test(v.mail)) next.mail = 'That is no address';
    setErrors(next);
    if (!Object.keys(next).length) onSend(v);
  };
  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Name" required value={v.name} error={errors.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
      <Field label="Mail" type="email" hint="We never share it" value={v.mail} error={errors.mail} onChange={(e) => setV({ ...v, mail: e.target.value })} />
      <div className="actions"><button type="button" onClick={() => { setV({ name: '', mail: '' }); setErrors({}); }}>Clear</button><button type="submit">Send</button></div>
    </form>
  );
}
