import { useState } from 'react';
import styles from './bar-chart-css.module.css';

const week = { Mon: 12, Tue: 30, Wed: 18, Thu: 22, Fri: 8 };

export default function BarChart() {
  const [day, setDay] = useState('Mon');
  const top = Math.max(...Object.values(week));
  return (
    <div className={styles.chart}>
      <p className={styles.value}>{week[day]} orders on {day}</p>
      <div className={styles.bars}>
        {Object.entries(week).map(([d, v]) => (
          <button key={d} aria-label={d} className={styles.column} onClick={() => setDay(d)}>
            <span className={`${styles.bar} ${d === day ? styles.current : ''}`} style={{ '--h': `${(v / top) * 100}%` }} />
            <span className={styles.label}>{d}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
