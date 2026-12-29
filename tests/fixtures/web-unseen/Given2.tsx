import { useState, type Dispatch, type SetStateAction } from 'react';
export function Step({ value, onStep, pick }: { value: number; onStep: Dispatch<SetStateAction<number>>; pick: (n: number) => void }) {
  return <p>{value}<button onClick={() => onStep((n) => n + 1)}>up</button><button onClick={() => onStep(0)}>zero</button><button onClick={() => pick(7)}>seven</button></p>;
}
export function Given2() {
  const [a, setA] = useState(1);
  return <div><Step value={a} onStep={setA} pick={setA} /><Step value={a} onStep={(n) => setA(n)} pick={(n) => setA(n * 2)} /></div>;
}
