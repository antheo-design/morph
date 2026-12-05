import { useState, type ReactNode } from 'react';

const WORDS = ['react', 'vue', 'svelte', 'angular'];
const QUERIES = ['an', 'e', 'svelte', ''];
const TEXT = 'Morph turns react into vue, svelte and angular, then checks every pixel.';

/**
 * Markup built imperatively: a while loop pushes text and highlighted <mark>s into one array, a for loop pushes
 * interactive chips whose handlers close over the values of the render that built them. ArrowRight on a chip reverses
 * the chips: React moves each by its key, so the focused chip keeps the focus.
 */
export default function Highlighter() {
  const [q, setQ] = useState(0);
  const [picked, setPicked] = useState<string[]>(['vue']);
  const [reversed, setReversed] = useState(false);
  const query = QUERIES[q] ?? '';

  const parts: ReactNode[] = [];
  let at = 0;
  if (query) {
    let i = TEXT.indexOf(query, at);
    while (i >= 0) {
      if (i > at) parts.push(TEXT.slice(at, i));
      parts.push(
        <mark key={i} className="hl">
          {query}
        </mark>,
      );
      at = i + query.length;
      i = TEXT.indexOf(query, at);
    }
  }
  parts.push(TEXT.slice(at));

  const chips: ReactNode[] = [];
  const words = reversed ? [...WORDS].reverse() : WORDS;
  for (const word of words) {
    const on = picked.includes(word);
    if (chips.length) chips.push(<i key={`sep-${word}`} className="sep">·</i>);
    chips.push(
      <button
        key={word}
        type="button"
        className={on ? 'chip chip-on' : 'chip'}
        aria-pressed={on}
        onClick={() => setPicked(on ? picked.filter((p) => p !== word) : [...picked, word])}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') setReversed(!reversed);
        }}
      >
        {word}
        {on ? <span className="tick">✓</span> : null}
      </button>,
    );
  }

  return (
    <div className="hl-root" style={{ padding: 16, fontFamily: 'sans-serif', width: 360 }}>
      <p className="hl-text" style={{ lineHeight: 1.6 }}>
        {parts}
      </p>
      <div className="chips" style={{ display: 'flex', gap: 6 }}>
        {chips}
      </div>
      <button type="button" className="next" onClick={() => setQ((q + 1) % QUERIES.length)}>
        Next query
      </button>
      <span className="count">{picked.length} picked</span>
    </div>
  );
}
