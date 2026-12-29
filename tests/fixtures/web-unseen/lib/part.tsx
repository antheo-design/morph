import { useState } from 'react';
export default function Main() { const [n, setN] = useState(0); return <button onClick={() => setN(n + 1)}>Main {n}</button>; }
export function Notes() { return <p>Notes</p>; }
export const Extra = ({ n = 1 }: { n?: number }) => <b>Extra {n}</b>;
