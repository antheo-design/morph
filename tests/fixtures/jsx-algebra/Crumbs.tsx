import { useState, type ReactNode } from 'react';

const PATH = ['home', 'docs', 'guides', 'morph'];

/**
 * Markup built by `.reduce()` into a local the template renders: separators and keyed crumbs whose handlers close over
 * the index of the render that built them; the last crumb is text, not a button.
 */
export default function Crumbs() {
  const [depth, setDepth] = useState(PATH.length);
  const shown = PATH.slice(0, depth);
  const crumbs = shown.reduce<ReactNode[]>((acc, name, i) => {
    if (i > 0) acc.push(<span key={`sep-${i}`} className="sep"> / </span>);
    acc.push(
      i === shown.length - 1 ? (
        name
      ) : (
        <button key={name} type="button" className="crumb" onClick={() => setDepth(i + 1)}>
          {name}
        </button>
      ),
    );
    return acc;
  }, []);
  return (
    <div style={{ fontFamily: 'sans-serif', padding: 12 }}>
      <nav aria-label="Path">{crumbs}</nav>
      <button type="button" onClick={() => setDepth(PATH.length)}>
        Back to the end
      </button>
    </div>
  );
}
