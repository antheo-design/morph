import { useEffect, useRef, useState, type ReactNode } from 'react';

function Elapsed({ paused }: { paused?: boolean }) {
  const [ticks, setTicks] = useState(0);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => {
    const id = setInterval(() => {
      if (!pausedRef.current) setTicks((t) => t + 1);
    }, 1000);
    return () => clearInterval(id);
  }, []);
  return <span className="time">{ticks}</span>;
}

export function Frame({ paused, label, children }: { paused?: boolean; label: string; children?: ReactNode }) {
  return (
    <div className="frame" data-paused={paused ? '' : undefined}>
      <div className="stage">{children}</div>
      <span className="label">{label}</span>
      <Elapsed paused={paused} />
    </div>
  );
}
