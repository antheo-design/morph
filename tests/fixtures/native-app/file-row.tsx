import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';

type Status = 'uploading' | 'done' | 'failed';

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function FileRow({ name = 'brand-guidelines-final-v3.pdf', bytes = 4_404_019, failAt = 60, onDone }: { name?: string; bytes?: number; failAt?: number; onDone?: () => void }) {
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<Status>('uploading');
  const [attempt, setAttempt] = useState(1);

  useEffect(() => {
    if (status !== 'uploading') return;
    const timer = setInterval(() => setProgress((p) => Math.min(100, p + 20)), 500);
    return () => clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (progress >= 100) {
      setStatus('done');
      onDone?.();
    } else if (attempt === 1 && progress >= failAt) setStatus('failed');
  }, [progress, attempt, failAt, onDone]);

  return (
    <div className="flex items-center gap-3 rounded-lg border border-slate-200 p-3">
      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded text-[10px] font-bold uppercase text-white', status === 'failed' ? 'bg-red-500' : 'bg-slate-700')}>{name.split('.').pop()}</div>
      <div className="min-w-0 grow">
        <div className="flex justify-between gap-2 text-sm">
          <span className="truncate font-medium text-slate-800">{name}</span>
          <span className="shrink-0 text-slate-500">{status === 'uploading' ? `${progress}%` : size(bytes)}</span>
        </div>
        {status === 'uploading' && (
          <div role="progressbar" aria-label={`Uploading ${name}`} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-sky-500 transition-[width] duration-300" style={{ width: `${progress}%` }} />
          </div>
        )}
        {status === 'failed' && <p className="mt-1 text-xs text-red-600">Upload failed. Check your connection.</p>}
        {status === 'done' && <p className="mt-1 text-xs text-emerald-600">Uploaded</p>}
      </div>
      {status === 'failed' && (
        <button
          type="button"
          onClick={() => {
            setAttempt((a) => a + 1);
            setProgress(0);
            setStatus('uploading');
          }}
          className="text-sm font-medium text-sky-700"
        >
          Retry
        </button>
      )}
    </div>
  );
}
