import { useState } from 'react';
import clsx from 'clsx';
import styles from './order-timeline.module.css';

interface Event {
  title: string;
  at: string;
  done: boolean;
  details?: string[];
}

const EVENTS: Event[] = [
  { title: 'Order placed', at: 'Mon 09:14', done: true },
  { title: 'Shipped', at: 'Tue 16:40', done: true, details: ['Left the warehouse', 'Arrived at the sorting centre'] },
  { title: 'Out for delivery', at: 'Expected Wed', done: false },
];

export function OrderTimeline({ events = EVENTS }: { events?: Event[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ol className={styles.timeline}>
      {events.map((event) => (
        <li key={event.title} className={clsx(styles.item, event.done && styles.done)}>
          <span className={styles.marker}>{event.done ? '✓' : null}</span>
          <div className={styles.title}>{event.title}</div>
          <div className={styles.meta}>{event.at}</div>
          {event.details && (
            <button className={styles.more} onClick={() => setOpen(open === event.title ? null : event.title)}>
              {open === event.title ? 'Hide details' : `Show ${event.details.length} updates`}
            </button>
          )}
          {open === event.title && event.details?.map((line) => <div key={line} className={styles.meta}>{line}</div>)}
        </li>
      ))}
    </ol>
  );
}
