/** The Web Worker entry of the browser build, driven in Node through a stand-in for the worker's own scope. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

interface Answer {
  type: string;
  id?: number;
  outcome?: { ok: boolean; error?: { code: string; message: string } };
}

test('a result that cannot be posted is answered as a failure, and the requests after it are still handled', async () => {
  const answers: Answer[] = [];
  let listener: ((event: { data: unknown }) => void) | undefined;
  let refusals = 1;
  Object.assign(globalThis, {
    addEventListener: (_type: string, on: typeof listener) => (listener = on),
    postMessage: (message: Answer) => {
      // as structured clone refuses a value it cannot copy
      if (message.type === 'result' && refusals-- > 0) throw new DOMException('() => {} could not be cloned.', 'DataCloneError');
      answers.push(message);
    },
  });
  await import('../../src/browser/worker.js');
  assert.deepEqual(answers, [{ type: 'ready' }]);
  assert.ok(listener);
  const request = (id: number): unknown => ({ type: 'convert', id, files: { 'src/A.tsx': 'export const A = () => <p>a</p>;\n' }, entry: 'src/A.tsx', targets: ['vue'] });
  listener({ data: request(1) });
  listener({ data: request(2) });
  const until = Date.now() + 20_000;
  while (answers.length < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(answers.slice(1).map((a) => a.id), [1, 2]);
  assert.equal(answers[1]?.outcome?.ok, false);
  assert.equal(answers[1]?.outcome?.error?.code, 'result-not-sent');
  assert.match(answers[1]?.outcome?.error?.message ?? '', /could not be cloned/);
  assert.notEqual(answers[2]?.outcome?.error?.code, 'result-not-sent');
});
