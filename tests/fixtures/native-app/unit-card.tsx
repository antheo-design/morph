import { useState } from 'react';

const KG_IN_LB = 0.45359237;

export function UnitCard() {
  const [kilos, setKilos] = useState('70');
  const pounds = kilos === '' || Number.isNaN(Number(kilos)) ? '' : (Number(kilos) / KG_IN_LB).toFixed(1);
  const bmi = Number(kilos) / 1.75 ** 2;

  return (
    <div className="rounded-xl bg-white p-6 shadow dark:bg-zinc-900 dark:text-zinc-100">
      <h2 className="text-sm font-medium uppercase tracking-widest text-zinc-500 dark:text-zinc-400">Weight</h2>
      <div className="mt-4 flex items-center gap-2">
        <button onClick={() => setKilos(String(Number(kilos) - 1))} aria-label="One less" className="size-10 rounded-full border border-zinc-300 text-xl dark:border-zinc-700">−</button>
        <input type="number" inputMode="decimal" aria-label="Kilograms" value={kilos} onChange={(e) => setKilos(e.target.value)} className="w-24 bg-transparent text-center text-3xl font-light" />
        <button onClick={() => setKilos(String(Number(kilos) + 1))} aria-label="One more" className="size-10 rounded-full border border-zinc-300 text-xl dark:border-zinc-700">+</button>
      </div>
      <p className="mt-4 text-zinc-600 dark:text-zinc-300">
        {kilos || '0'} kg {pounds && <>is <strong className="text-zinc-900 dark:text-white">{pounds} lb</strong></>}
      </p>
      {bmi > 25 ? <p className="text-amber-600">Above the middle range</p> : null}
      <progress value={Math.min(150, Number(kilos))} max={150} className="mt-4 w-full" />
    </div>
  );
}
