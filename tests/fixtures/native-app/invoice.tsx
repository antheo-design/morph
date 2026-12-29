import { useState } from 'react';
import styles from './invoice.module.css';

const ITEMS = [
  { what: 'Design work', hours: 12, rate: 90 },
  { what: 'Prototype', hours: 6, rate: 90 },
  { what: 'Hosting, one year', hours: null, rate: 120 },
];

export function Invoice({ number = 'INV-0042', items = ITEMS, onPaid }: { number?: string; items?: typeof ITEMS; onPaid?: (number: string) => void }) {
  const [paid, setPaid] = useState(false);
  const total = items.reduce((sum, item) => sum + (item.hours ?? 1) * item.rate, 0);
  return (
    <article className={styles.invoice}>
      <div className={styles.top}>
        <div>
          <h1>Invoice</h1>
          <p>
            No. <strong>{number}</strong>
          </p>
        </div>
        <span className={styles.status} data-paid={paid}>{paid ? 'Paid' : 'Due 31 January'}</span>
      </div>
      <address className={styles.address}>
        Studio North
        <br />
        12 Canal Street
        <br />
        Leeds
      </address>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Description</th>
            <th>Hours</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.what}>
              <td>{item.what}</td>
              <td>{item.hours ?? '–'}</td>
              <td>£{(item.hours ?? 1) * item.rate}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Total</td>
            <td>£{total}</td>
          </tr>
        </tfoot>
      </table>
      {!paid && (
        <button
          type="button"
          onClick={() => {
            setPaid(true);
            onPaid?.(number);
          }}
        >
          Mark as paid
        </button>
      )}
    </article>
  );
}
