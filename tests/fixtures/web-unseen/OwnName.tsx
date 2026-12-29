import * as React from 'react';
export function OwnName() {
  const [n, setN] = React.useState(0);
  const [useTransition, start] = React.useTransition();
  return <button onClick={() => start(() => setN(n + 1))}>{n} {String(useTransition)}</button>;
}
