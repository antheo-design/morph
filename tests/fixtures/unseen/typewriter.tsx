import { useEffect, useState } from 'react';

export function Typewriter({ text = 'Hello, world', speed = 50 }: { text?: string; speed?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n >= text.length) return;
    const t = setTimeout(() => setN((x) => x + 1), speed);
    return () => clearTimeout(t);
  }, [n, text, speed]);
  return (
    <div>
      <h1 className="font-mono text-2xl" aria-label={text}>{text.slice(0, n)}<span className="animate-pulse" aria-hidden="true">|</span></h1>
      <button onClick={() => setN(0)}>Again</button>
    </div>
  );
}
