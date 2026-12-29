import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { shown } from './shown.js';

test('what a call gave is asked by its name: an attribute that styles read does not call it again', needsKit, async () => {
  const { screen, said } = await shown({
    'src.tsx': `import { useState } from 'react';
let calls = 0;
function useGone(on: boolean) {
  calls += 1;
  const [n, setN] = useState(0);
  return { isGone: n > 0 && on, bump: () => setN(n + 1) };
}
const take = (on: boolean) => ({ isOff: ((calls += 1), !on) });
export function App() {
  const { isGone, bump } = useGone(true);
  const { isOff } = take(true);
  return <div><button onClick={bump}>Go {calls}</button><p hidden={isGone || undefined}>Here</p><p hidden={isOff || undefined}>There</p></div>;
}`,
  });
  assert.deepEqual(said, []);
  assert.match(screen.text(), /Go 2/);
  await screen.press({ role: 'button', name: 'Go 2' });
  assert.match(screen.text(), /Go 4/);
  await screen.unmount();
});
