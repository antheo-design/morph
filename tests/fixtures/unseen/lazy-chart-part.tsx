export default function Chart({ values }: { values: number[] }) {
  const max = Math.max(...values);
  return (
    <div className="flex h-40 items-end gap-2" role="img" aria-label="Weekly sales">
      {values.map((v, i) => <div key={i} className="w-8 rounded-t bg-teal-500" style={{ height: `${(v / max) * 100}%` }} />)}
    </div>
  );
}
export function Notes() {
  return <p>Three weeks, {3 + 7 + 5} sales</p>;
}
