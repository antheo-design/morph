import { useState } from 'react';

function Sun({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="4" fill="orange" />
    </svg>
  );
}

function Moon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M11 2a6 6 0 1 0 3 9A5 5 0 0 1 11 2z" fill="slateblue" />
    </svg>
  );
}

const ICONS = { sun: Sun, moon: Moon };

/**
 * Render helpers a template cannot write in place: `icon` renders a component it picks from its arguments, `badge`
 * computes a value it reads twice and is called outside a loop.
 */
export default function Toolbar() {
  const [mode, setMode] = useState<'sun' | 'moon'>('sun');
  const [count, setCount] = useState(98);
  const icon = (name: 'sun' | 'moon', size: number) => {
    const Icon = ICONS[name];
    return <Icon size={size} />;
  };
  const badge = (n: number) => {
    const shown = n > 99 ? '99+' : String(n);
    return (
      <b className="badge" title={shown} style={{ marginLeft: 6 }}>
        {shown}
      </b>
    );
  };
  return (
    <div style={{ display: 'flex', gap: 8, fontFamily: 'sans-serif', padding: 12 }}>
      <button type="button" onClick={() => setMode(mode === 'sun' ? 'moon' : 'sun')}>
        {icon(mode, 16)} Theme
      </button>
      <button type="button" onClick={() => setCount(count + 1)}>
        Add{badge(count)}
      </button>
    </div>
  );
}
