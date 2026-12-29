import { useEffect, useState } from 'react';

const KEY = 'cookie-consent';
const kinds = ['Necessary', 'Analytics', 'Marketing'] as const;

export function CookieBanner() {
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const [on, setOn] = useState<Record<string, boolean>>({ Necessary: true });
  useEffect(() => { setSaved(localStorage.getItem(KEY)); setReady(true); }, []);
  const save = (value: Record<string, boolean>) => {
    const v = kinds.filter((k) => value[k]).join('+');
    localStorage.setItem(KEY, v);
    setSaved(v);
  };
  if (!ready) return null;
  if (saved) return <p>Cookies: {saved}</p>;
  return (
    <div className="fixed inset-x-4 bottom-4 rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-black/5 md:left-auto md:w-96">
      <h2 className="font-semibold">Cookies</h2>
      <p className="mt-1 text-sm text-gray-600">We use a few. You decide which.</p>
      {custom && <div className="mt-3 space-y-1">{kinds.map((k) => <label key={k} className="flex gap-2 text-sm"><input type="checkbox" disabled={k === 'Necessary'} checked={!!on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked })} />{k}</label>)}</div>}
      <div className="mt-4 flex gap-2">
        {custom ? <button onClick={() => save(on)}>Save choice</button> : <button onClick={() => setCustom(true)}>Choose</button>}
        <button onClick={() => save({ Necessary: true, Analytics: true, Marketing: true })}>Accept all</button>
      </div>
    </div>
  );
}
