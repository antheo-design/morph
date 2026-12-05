import { useCart } from './cart-store';

export function CartBadge({ label }: { label: string }) {
  const { count, clear } = useCart();
  return (
    <button type="button" className="rounded-full bg-neutral-100 px-3 py-1 text-sm" onClick={clear}>
      {label} ({count})
    </button>
  );
}
