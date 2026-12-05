'use client';

/** A component that never finishes rendering: the verify sandbox must time out and clean up. */
export default function Hung() {
  let spins = 0;
  for (;;) spins++;
  return <div>{spins}</div>;
}
