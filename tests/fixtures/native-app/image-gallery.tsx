import { useState } from 'react';
import { cn } from '@/lib/cn';

const PHOTOS = [
  { src: 'https://example.com/1.jpg', alt: 'Harbour at dawn' },
  { src: 'https://example.com/2.jpg', alt: 'Market street' },
  { src: 'https://example.com/3.jpg', alt: 'Old town roofs' },
];

export function ImageGallery({ photos = PHOTOS }: { photos?: { src: string; alt: string }[] }) {
  const [index, setIndex] = useState(0);
  const photo = photos[index];
  const step = (by: number) => setIndex((i) => (i + by + photos.length) % photos.length);
  if (!photo) return null;

  return (
    <div className="w-full max-w-xl">
      <div className="group relative aspect-video overflow-hidden rounded-2xl bg-black">
        <img src={photo.src} alt={photo.alt} className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 text-white">
          <p className="text-sm font-medium">{photo.alt}</p>
          <p className="text-xs opacity-75">{index + 1} / {photos.length}</p>
        </div>
        <button type="button" onClick={() => step(-1)} aria-label="Previous photo" className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 shadow">←</button>
        <button type="button" onClick={() => step(1)} aria-label="Next photo" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 shadow">→</button>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {photos.map((p, i) => (
          <button key={p.src} type="button" aria-label={`Show ${p.alt}`} aria-current={i === index} onClick={() => setIndex(i)} className={cn('aspect-square overflow-hidden rounded-lg', i === index ? 'ring-2 ring-blue-600 ring-offset-2' : 'opacity-60')}>
            <img src={p.src} alt="" className="size-full object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}
