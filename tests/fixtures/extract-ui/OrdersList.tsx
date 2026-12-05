import { getOrders } from './data';

export default async function OrdersList({ heading }: { heading: string }) {
  const orders = await getOrders();
  return (
    <section className="p-4 font-sans text-sm">
      <h2 className="font-semibold">{heading}</h2>
      <ul>
        {orders.map((order) => (
          <li key={order.id}>
            {order.id}: {order.total}
          </li>
        ))}
      </ul>
    </section>
  );
}
