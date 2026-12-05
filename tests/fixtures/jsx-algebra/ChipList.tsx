import { useState, type ReactNode } from 'react';

const TAGS = ['red', 'green', 'blue'];

/** A child component with one static root element: written without a host element on Angular. */
export function Chip({ label, on, onPick }: { label: string; on: boolean; onPick: () => void }) {
  return (
    <button type="button" className={on ? 'chip chip-on' : 'chip'} aria-pressed={on} onClick={onPick} style={{ padding: '2px 8px' }}>
      {label}
    </button>
  );
}

/**
 * Chips, a child component, pushed by a loop with separators between them, and one written in the markup: on Angular
 * the child has no host element, in the template and in the banked markup alike.
 */
export default function ChipList() {
  const [picked, setPicked] = useState('green');
  const row: ReactNode[] = [];
  for (const tag of TAGS) {
    if (row.length) row.push(<span key={`sep-${tag}`}> | </span>);
    row.push(<Chip key={tag} label={tag} on={picked === tag} onPick={() => setPicked(tag)} />);
  }
  return (
    <div style={{ fontFamily: 'sans-serif', padding: 12 }}>
      <div className="row">
        <Chip label="none" on={picked === ''} onPick={() => setPicked('')} />
        {row}
      </div>
      <p>
        Picked: <b>{picked}</b>
      </p>
    </div>
  );
}
