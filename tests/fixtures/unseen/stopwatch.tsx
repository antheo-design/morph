import { useEffect, useRef, useState } from 'react';

function useInterval(callback: () => void, delay: number | null) {
  const saved = useRef(callback);
  useEffect(() => { saved.current = callback; });
  useEffect(() => {
    if (delay === null) return;
    const id = setInterval(() => saved.current(), delay);
    return () => clearInterval(id);
  }, [delay]);
}

const format = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;
};

export function Stopwatch() {
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(false);
  const [laps, setLaps] = useState<number[]>([]);
  useInterval(() => setElapsed((e) => e + 100), running ? 100 : null);
  return (
    <div className="flex flex-col items-center gap-4 p-8">
      <time className="text-5xl font-light tabular-nums">{format(elapsed)}</time>
      <div className="flex gap-3">
        <button onClick={() => setRunning((r) => !r)} className={running ? 'bg-red-500 text-white' : 'bg-green-500 text-white'}>{running ? 'Stop' : 'Start'}</button>
        {running ? <button onClick={() => setLaps([...laps, elapsed])}>Lap</button> : <button onClick={() => { setElapsed(0); setLaps([]); }}>Reset</button>}
      </div>
      {laps.map((l, i) => <p key={i}>Lap {i + 1}: {format(l - (laps[i - 1] ?? 0))}</p>)}
    </div>
  );
}
