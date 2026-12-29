import { useEffect, useState } from 'react';

export function UploadRing({ size = 64 }: { size?: number }) {
  const [progress, setProgress] = useState(0);
  const [going, setGoing] = useState(false);
  useEffect(() => {
    if (!going) return;
    const id = setInterval(() => setProgress((p) => {
      if (p >= 100) { clearInterval(id); return 100; }
      return p + 10;
    }), 100);
    return () => clearInterval(id);
  }, [going]);
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div>
      <svg width={size} height={size} role="progressbar" aria-label="Upload" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#eee" strokeWidth={8} fill="transparent" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#22c55e" strokeWidth={8} fill="transparent" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - progress / 100)} style={{ transition: 'stroke-dashoffset 0.1s linear', transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }} />
      </svg>
      <p>{progress === 100 ? 'Done' : `${progress}%`}</p>
      <button disabled={going} onClick={() => setGoing(true)}>Start upload</button>
    </div>
  );
}
