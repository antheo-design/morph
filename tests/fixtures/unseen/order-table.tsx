import './order-table.css';
interface Order { id: string; who: string; total: number; late?: boolean }
const money = (n: number) => `$${n.toFixed(2)}`;
export function OrderTable({ orders }: { orders: Order[] }) {
  const sum = orders.reduce((a, o) => a + o.total, 0);
  return (
    <table className="orders">
      <thead><tr><th>Order</th><th>Customer</th><th className="amount">Total</th></tr></thead>
      <tbody>
        {orders.map((o) => <tr key={o.id} className={o.late ? 'late' : undefined}><td>{o.id}</td><td>{o.who}</td><td className="amount">{money(o.total)}</td></tr>)}
        <tr><td>All</td><td></td><td className="amount">{money(sum)}</td></tr>
      </tbody>
    </table>
  );
}
