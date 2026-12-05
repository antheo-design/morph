import { useState } from 'react';

type Status = 'ok' | 'warn' | 'off';

/** A module-level lookup table of elements, one per status; `off` renders nothing. */
const ICON: Record<Status, JSX.Element | null> = {
  ok: (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="5" fill="seagreen" />
    </svg>
  ),
  warn: (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M6 1l5 10H1z" fill="darkorange" />
    </svg>
  ),
  off: null,
};

const NEXT: Record<Status, Status> = { ok: 'warn', warn: 'off', off: 'ok' };

const SERVICES = ['api', 'web', 'jobs'];

/** Rows render the table entry their status picks; clicking a row moves its status on. */
export default function StatusBoard() {
  const [states, setStates] = useState<Record<string, Status>>({ api: 'ok', web: 'warn', jobs: 'off' });
  return (
    <ul style={{ fontFamily: 'sans-serif', listStyle: 'none', padding: 12, margin: 0 }}>
      {SERVICES.map((name) => (
        <li key={name} style={{ display: 'flex', gap: 6, alignItems: 'center', height: 24 }}>
          {ICON[states[name] ?? 'off']}
          <button type="button" onClick={() => setStates({ ...states, [name]: NEXT[states[name] ?? 'off'] })}>
            {name}
          </button>
        </li>
      ))}
    </ul>
  );
}
