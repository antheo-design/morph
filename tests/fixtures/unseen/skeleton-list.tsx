import { useEffect, useState } from 'react';

const Bone = ({ className = '' }: { className?: string }) => <div className={`animate-pulse rounded bg-gray-200 ${className}`} />;

export function SkeletonList() {
  const [items, setItems] = useState<{ title: string; sub: string }[]>();
  useEffect(() => {
    let live = true;
    void new Promise((r) => setTimeout(r, 1000)).then(() => { if (live) setItems([{ title: 'Kyoto', sub: 'Japan' }, { title: 'Porto', sub: 'Portugal' }]); });
    return () => { live = false; };
  }, []);
  return (
    <ul className="space-y-4" aria-busy={!items}>
      {items?.map((i) => <li key={i.title}><p className="font-medium">{i.title}</p><p className="text-sm text-gray-500">{i.sub}</p></li>) ??
        Array.from({ length: 3 }).map((_, i) => <li key={i} className="flex gap-3"><Bone className="h-10 w-10 rounded-full" /><div className="flex-1 space-y-2"><Bone className="h-4 w-3/4" /><Bone className="h-3 w-1/2" /></div></li>)}
    </ul>
  );
}
