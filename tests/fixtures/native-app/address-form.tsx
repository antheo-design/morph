import { useReducer, useState, type ChangeEvent } from 'react';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';

const COUNTRIES = [
  { code: 'GB', name: 'United Kingdom', postcode: 'Postcode' },
  { code: 'US', name: 'United States', postcode: 'ZIP code' },
  { code: 'DE', name: 'Germany', postcode: 'Postleitzahl' },
];

interface Values {
  name: string;
  country: string;
  postcode: string;
  kind: 'home' | 'work';
  notes: string;
  gift: boolean;
}

const EMPTY: Values = { name: '', country: 'GB', postcode: '', kind: 'home', notes: '', gift: false };

function patch(state: Values, change: Partial<Values>): Values {
  return { ...state, ...change };
}

export function AddressForm({ onSave }: { onSave?: (values: Values) => void }) {
  const [values, set] = useReducer(patch, EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({});
  const country = COUNTRIES.find((c) => c.code === values.country) ?? COUNTRIES[0]!;

  const text = (key: 'name' | 'postcode') => ({
    value: values[key],
    onChange: (e: ChangeEvent<HTMLInputElement>) => set({ [key]: e.target.value }),
    error: errors[key],
  });

  const save = () => {
    const found: typeof errors = {};
    if (!values.name.trim()) found.name = 'Tell us your name.';
    if (!values.postcode.trim()) found.postcode = `Enter a ${country.postcode.toLowerCase()}.`;
    setErrors(found);
    if (!Object.keys(found).length) onSave?.(values);
  };

  return (
    <div className="space-y-4">
      <Field label="Full name" autoComplete="name" {...text('name')} />
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="country" className="text-sm font-medium text-zinc-900">Country</label>
          <select id="country" value={values.country} onChange={(e) => set({ country: e.target.value })} className="h-10 rounded-md border border-zinc-300 px-2 text-sm">
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>{c.name}</option>
            ))}
          </select>
        </div>
        <Field label={country.postcode} {...text('postcode')} />
      </div>
      <fieldset className="flex gap-6">
        <legend className="mb-2 text-sm font-medium">Kind of address</legend>
        {(['home', 'work'] as const).map((kind) => (
          <label key={kind} className="flex items-center gap-2 text-sm capitalize">
            <input type="radio" name="kind" value={kind} checked={values.kind === kind} onChange={() => set({ kind })} />
            {kind}
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="notes" className="text-sm font-medium">Notes for the courier</label>
        <textarea id="notes" rows={3} maxLength={120} value={values.notes} onChange={(e) => set({ notes: e.target.value })} className="mt-1.5 block w-full rounded-md border border-zinc-300 p-3 text-sm" />
        <p className="mt-1 text-right text-xs text-zinc-500">{values.notes.length}/120</p>
      </div>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1" checked={values.gift} onChange={(e) => set({ gift: e.target.checked })} />
        <span>
          <span className="block text-sm font-medium">This is a gift</span>
          <span className="block text-sm text-zinc-500">We leave the price off the note.</span>
        </span>
      </label>
      <Button onClick={save}>Save address</Button>
    </div>
  );
}
