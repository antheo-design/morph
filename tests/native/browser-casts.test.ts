import assert from 'node:assert/strict';
import test from 'node:test';
import { needsKit } from '../native.js';
import { checked } from './library-app.js';

/** `navigator as Navigator & { … }`: what a source says the browser has more than TypeScript knows is asked for on a phone as well. */

test('the browser\'s own objects under a type with more in it', needsKit, async () => {
  const { diagnostics, files } = await checked({
    'App.tsx': `import { useEffect, useState } from 'react';
type Eager = Window & { requestSoon?: (task: () => void) => void };
const memory = typeof navigator === 'undefined' ? 4 : (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
export function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
    const eager = window as Eager;
    const same = window as Window & { requestSoon?: (task: () => void) => void };
    if (eager.requestSoon && same.requestSoon && active) eager.requestSoon(() => setReady(true));
    else setReady(true);
  }, []);
  return <p>{ready ? memory : 'Wait'}</p>;
}`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.doesNotMatch(files.map((f) => f.contents).join('\n'), /\b(?:Window|Navigator)\b/);
});
