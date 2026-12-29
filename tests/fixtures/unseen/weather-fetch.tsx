import { useEffect, useState } from 'react';

type Report = { temp: number; sky: 'clear' | 'snow' | 'rain' };
const icon: Record<Report['sky'], string> = { clear: '☀️', snow: '❄️', rain: '🌧️' };

export function Weather() {
  const [city, setCity] = useState('Oslo');
  const [unit, setUnit] = useState<'C' | 'F'>('C');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let ignore = false;
    setReport(null);
    fetch(`https://api.example.com/weather?${new URLSearchParams({ city })}`)
      .then((r) => r.json())
      .then((r: Report) => { if (!ignore) setReport(r); })
      .catch(() => { if (!ignore) setError('No weather today'); });
    return () => { ignore = true; };
  }, [city]);
  const temp = report && Math.round(unit === 'C' ? report.temp : report.temp * 1.8 + 32);
  return (
    <div className="w-60 rounded-3xl bg-gradient-to-b from-sky-400 to-sky-600 p-6 text-white shadow-xl">
      <div className="flex justify-between">{['Oslo', 'Lima'].map((c) => <button key={c} aria-pressed={c === city} className={c === city ? 'font-bold' : 'opacity-70'} onClick={() => setCity(c)}>{c}</button>)}</div>
      {error ? <p>{error}</p> : report ? <p className="text-6xl font-thin">{temp}°<span className="text-2xl">{icon[report.sky]}</span></p> : <p>…</p>}
      <button onClick={() => setUnit(unit === 'C' ? 'F' : 'C')}>{unit === 'C' ? '°F' : '°C'}</button>
    </div>
  );
}
