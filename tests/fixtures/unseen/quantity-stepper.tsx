import { useEffect, useState } from 'react';

function Quantity({ value, min = 1, max = 99, onChange }: { value: number; min?: number; max?: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const commit = () => {
    const n = parseInt(draft, 10);
    onChange(Number.isNaN(n) ? value : clamp(n));
  };
  return (
    <div className="inline-flex items-center rounded-md border">
      <button aria-label="Decrease" disabled={value <= min} onClick={() => onChange(clamp(value - 1))} className="px-3 py-1">−</button>
      <input aria-label="Quantity" className="w-12 text-center" value={draft} onChange={(e) => { setDraft(e.target.value); const n = Number(e.target.value); if (n) onChange(clamp(n)); }} onBlur={commit} onFocus={(e) => e.target.select()} />
      <button aria-label="Increase" disabled={value >= max} onClick={() => onChange(clamp(value + 1))} className="px-3 py-1">+</button>
    </div>
  );
}

export function QuantityDemo({ onChange }: { onChange?: (n: number) => void }) {
  const [n, setN] = useState(1);
  return <div><Quantity value={n} onChange={(v) => { setN(v); onChange?.(v); }} /><p>Total £{(n * 7.5).toFixed(2)}</p></div>;
}
