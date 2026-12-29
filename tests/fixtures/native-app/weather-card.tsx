import { useState } from 'react';

type Unit = 'C' | 'F';
interface Hour {
  time: string;
  celsius: number;
  sky: 'sun' | 'cloud' | 'rain';
}

const ICONS: Record<Hour['sky'], string> = { sun: '☀️', cloud: '☁️', rain: '🌧️' };
const HOURS: Hour[] = [
  { time: 'Now', celsius: 18, sky: 'sun' },
  { time: '14:00', celsius: 19, sky: 'sun' },
  { time: '15:00', celsius: 17, sky: 'cloud' },
  { time: '16:00', celsius: 15, sky: 'rain' },
  { time: '17:00', celsius: 14, sky: 'rain' },
];

const styles = {
  card: { width: 300, padding: 20, borderRadius: 24, color: 'white', background: 'linear-gradient(180deg, #38bdf8, #1d4ed8)', boxShadow: '0 12px 30px -10px rgba(29, 78, 216, .6)' },
  row: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  hours: { display: 'flex', gap: 16, overflowX: 'auto', paddingTop: 16, borderTop: '1px solid rgba(255,255,255,.25)' },
  hour: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, fontSize: 13, flexShrink: 0 },
} satisfies Record<string, React.CSSProperties>;

export function WeatherCard({ city = 'Lisbon', hours = HOURS }: { city?: string; hours?: Hour[] }) {
  const [unit, setUnit] = useState<Unit>('C');
  const show = (celsius: number) => `${Math.round(unit === 'C' ? celsius : (celsius * 9) / 5 + 32)}°`;
  const now = hours[0]!;
  return (
    <div style={styles.card}>
      <div style={styles.row}>
        <strong style={{ fontSize: 18 }}>{city}</strong>
        <button onClick={() => setUnit(unit === 'C' ? 'F' : 'C')} aria-label={`Show °${unit === 'C' ? 'F' : 'C'}`} style={{ background: 'rgba(255,255,255,.2)', color: 'inherit', border: 'none', borderRadius: 8, padding: '4px 10px' }}>
          °{unit}
        </button>
      </div>
      <div style={{ fontSize: 64, fontWeight: 200, lineHeight: 1.1 }}>{show(now.celsius)}</div>
      <p style={{ margin: '4px 0 16px', opacity: 0.85 }}>
        High {show(Math.max(...hours.map((h) => h.celsius)))}, low {show(Math.min(...hours.map((h) => h.celsius)))}
      </p>
      <div style={styles.hours}>
        {hours.map((hour) => (
          <div key={hour.time} style={styles.hour}>
            <span>{hour.time}</span>
            <span role="img" aria-label={hour.sky} style={{ fontSize: 20 }}>{ICONS[hour.sky]}</span>
            <span>{show(hour.celsius)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
