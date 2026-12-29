import { useEffect, useState } from 'react';

const TRACKS = [
  { title: 'Night Bus', artist: 'Low Tide', seconds: 6 },
  { title: 'Paper Moon', artist: 'Low Tide', seconds: 185 },
  { title: 'Glasshouse', artist: 'Ines Vale', seconds: 242 },
];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function MusicPlayer({ tracks = TRACKS }: { tracks?: typeof TRACKS }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const track = tracks[index]!;

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setAt((now) => now + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [playing, index]);

  useEffect(() => {
    if (at < track.seconds) return;
    setAt(0);
    setIndex((i) => (i + 1) % tracks.length);
  }, [at, track.seconds, tracks.length]);

  const pick = (i: number) => {
    setIndex(i);
    setAt(0);
    setPlaying(true);
  };

  return (
    <div className="w-80 rounded-3xl bg-gradient-to-br from-zinc-800 to-zinc-950 p-5 text-zinc-100">
      <div className="flex items-center gap-4">
        <div className="h-16 w-16 shrink-0 rounded-xl bg-[conic-gradient(from_45deg,#f97316,#ec4899,#8b5cf6,#f97316)]" />
        <div className="min-w-0">
          <div className="truncate font-semibold">{track.title}</div>
          <div className="truncate text-sm text-zinc-400">{track.artist}</div>
        </div>
      </div>
      <input type="range" aria-label="Seek" min={0} max={track.seconds} value={at} onChange={(e) => setAt(Number(e.target.value))} className="mt-5 w-full accent-orange-500" />
      <div className="flex justify-between text-xs tabular-nums text-zinc-400">
        <span>{clock(at)}</span>
        <span>-{clock(track.seconds - at)}</span>
      </div>
      <div className="mt-2 flex items-center justify-center gap-6">
        <button aria-label="Previous track" onClick={() => pick((index - 1 + tracks.length) % tracks.length)}>⏮</button>
        <button aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)} className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-xl text-black active:scale-95">
          {playing ? '❚❚' : '▶'}
        </button>
        <button aria-label="Next track" onClick={() => pick((index + 1) % tracks.length)}>⏭</button>
      </div>
      <ol className="mt-4 text-sm">
        {tracks.map((t, i) => (
          <li key={t.title}>
            <button onClick={() => pick(i)} className={`flex w-full justify-between rounded-lg px-2 py-1.5 ${i === index ? 'bg-white/10 font-medium' : 'text-zinc-400'}`}>
              <span>{i + 1}. {t.title}</span>
              <span>{clock(t.seconds)}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
