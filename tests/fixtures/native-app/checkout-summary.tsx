import { useReducer, useState } from 'react';
import styles from './checkout-summary.module.css';

interface Line {
  id: string;
  name: string;
  cents: number;
  quantity: number;
}

type Action = { type: 'more'; id: string } | { type: 'less'; id: string };

const LINES: Line[] = [
  { id: 'beans', name: 'Coffee beans', cents: 1450, quantity: 2 },
  { id: 'filter', name: 'Paper filters', cents: 600, quantity: 1 },
];

function reducer(lines: Line[], action: Action): Line[] {
  switch (action.type) {
    case 'more':
      return lines.map((l) => (l.id === action.id ? { ...l, quantity: l.quantity + 1 } : l));
    case 'less':
      return lines.map((l) => (l.id === action.id ? { ...l, quantity: l.quantity - 1 } : l)).filter((l) => l.quantity > 0);
  }
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = (cents: number) => usd.format(cents / 100);

export function CheckoutSummary({ initial = LINES, onPay }: { initial?: Line[]; onPay?: (order: { total: number; coupon: string | null }) => void }) {
  const [lines, dispatch] = useReducer(reducer, initial);
  const [code, setCode] = useState('');
  const [coupon, setCoupon] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  const subtotal = lines.reduce((sum, l) => sum + l.cents * l.quantity, 0);
  const discount = coupon ? Math.round(subtotal * 0.1) : 0;
  const total = subtotal - discount;

  return (
    <div className={styles.box}>
      <h2>Your order</h2>
      {lines.map((line) => (
        <div key={line.id} className={styles.line}>
          <div className={styles.grow}>{line.name}</div>
          <div className={styles.qty}>
            <button type="button" aria-label={`Fewer ${line.name}`} onClick={() => dispatch({ type: 'less', id: line.id })}>−</button>
            <span>{line.quantity}</span>
            <button type="button" aria-label={`More ${line.name}`} onClick={() => dispatch({ type: 'more', id: line.id })}>+</button>
          </div>
          <div>{money(line.cents * line.quantity)}</div>
        </div>
      ))}
      {lines.length === 0 && <p>Your basket is empty.</p>}
      <form
        className={styles.coupon}
        onSubmit={(e) => {
          e.preventDefault();
          if (code.toUpperCase() === 'SAVE10') {
            setCoupon('SAVE10');
            setProblem('');
          } else setProblem(`"${code}" is not a code we know.`);
        }}
      >
        <input name="coupon" placeholder="Coupon code" value={code} onChange={(e) => setCode(e.target.value)} />
        <button type="submit">Apply</button>
      </form>
      {problem && <p role="alert" style={{ color: '#b91c1c', marginTop: 0 }}>{problem}</p>}
      <dl className={styles.totals}>
        <div>
          <dt>Subtotal</dt>
          <dd>{money(subtotal)}</dd>
        </div>
        {coupon && (
          <div>
            <dt>Discount ({coupon})</dt>
            <dd>−{money(discount)}</dd>
          </div>
        )}
        <div className={styles.sum}>
          <dt>Total</dt>
          <dd>{money(total)}</dd>
        </div>
      </dl>
      <button type="button" className={styles.pay} disabled={!lines.length} onClick={() => onPay?.({ total, coupon })}>
        Pay {money(total)}
      </button>
    </div>
  );
}
