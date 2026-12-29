import { useReducer, useState } from 'react';

type State = { count: number; items: string[]; page: { size: number } };
type Action = { type: 'add'; text: string } | { type: 'clear' };

function reducer(state: State, action: Action): State {
  return action.type === 'add' ? { ...state, count: state.count + 1, items: [...state.items, action.text] } : { ...state, count: 0, items: [] };
}

function useRange(first: number) {
  const [range, setRange] = useState<[number, number]>([first, first + 10]);
  return { range, move: (by: number) => setRange(([a, b]) => [a + by, b + by]), info: { label: `from ${range[0]}` } };
}

export function Pat({ start = 1 }: { start?: number }) {
  const [{ count, items, page: { size } }, dispatch] = useReducer(reducer, { count: 0, items: [], page: { size: 5 } });
  const [[from, to], setPair] = useState<[number, number]>([start, 2]);
  const { range: [low, high], move, info: { label } } = useRange(3);
  return (
    <section>
      <p>{count} of {size}: {items.join(', ')}</p>
      <p data-testid="pair">{from}-{to}</p>
      <p>{label} {low}-{high}</p>
      <button onClick={() => dispatch({ type: 'add', text: `n${count}` })}>add</button>
      <button onClick={() => setPair(([a, b]) => [b, a + b])}>next</button>
      <button onClick={() => move(from)}>move</button>
    </section>
  );
}
