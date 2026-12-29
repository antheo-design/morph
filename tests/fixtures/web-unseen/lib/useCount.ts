import { useState } from 'react';
export default function useCount(from = 0) {
  const [at, setAt] = useState(from);
  return { at, up: () => setAt((n) => n + 1) };
}
