import { useState, type CSSProperties, type ReactNode } from 'react';

interface PanelProps {
  title: string;
  children: ReactNode;
  style?: CSSProperties;
  bodyStyle?: CSSProperties;
}

/** A box whose look its user may change, as inline styles do it. */
function Panel({ title, children, style, bodyStyle = { padding: '1rem' } }: PanelProps) {
  return (
    <section style={{ border: '1px solid #e5e7eb', borderRadius: 12, background: 'white', ...style }}>
      <h3 style={{ margin: 0, padding: '0.75rem 1rem', fontSize: '0.875rem', fontWeight: 600 }}>{title}</h3>
      <div style={bodyStyle}>{children}</div>
    </section>
  );
}

const tones: Record<string, CSSProperties> = {
  low: { background: '#22c55e' },
  high: { background: '#ef4444', boxShadow: '0 0 0 2px #fecaca' },
};

const barStyle = (share: number, isOn: boolean): CSSProperties => ({
  width: `${share}%`,
  height: isOn ? '0.75rem' : '0.5rem',
  borderRadius: '6px',
  ...(isOn && { border: '1px solid black' }),
});

export interface Usage {
  name: string;
  used: number;
  limit: number;
}

export function UsageBars({ rows, onPick }: { rows: Usage[]; onPick?: (name: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [isTight, setIsTight] = useState(false);
  return (
    <Panel title="Usage this month" style={{ maxWidth: 420, margin: '0 auto' }} bodyStyle={isTight ? { padding: '4px 8px' } : undefined}>
      <button type="button" onClick={() => setIsTight(!isTight)} aria-pressed={isTight}>
        {isTight ? 'Roomy' : 'Tight'}
      </button>
      {rows.map(({ name, used, limit }) => {
        const share = Math.round((used / limit) * 100);
        const level = share > 80 ? 'high' : 'low';
        return (
          <button
            key={name}
            type="button"
            style={{ display: 'block', width: '100%', textAlign: 'left' }}
            onClick={() => {
              setPicked(name);
              onPick?.(name);
            }}
          >
            <span>{name}</span>
            <span style={{ display: 'block', ...barStyle(share, picked === name), ...tones[level] }} />
            {picked === name && <span>{`${used} of ${limit} used, ${share}%`}</span>}
          </button>
        );
      })}
    </Panel>
  );
}
