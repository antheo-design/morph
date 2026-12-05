import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile, repair } from '../../src/index.js';
import { PROVIDERS, complete, providerName, redact, type ProviderOptions } from '../../src/ai/provider.js';
import { MorphError } from '../../src/utils/errors.js';
import { FIXTURES, tempProject } from '../helpers.js';

const SECRET = 'sk-ant-api03-TESTSECRETKEY0123456789abcdef';

/** A fetch stand-in that answers each call with the next reply, recording what was asked. */
function mockFetch(replies: string[]): { fetch: typeof fetch; calls: { url: string; body: string; headers: Record<string, string> }[] } {
  const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
  let i = 0;
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: String(init?.body ?? ''), headers: (init?.headers ?? {}) as Record<string, string> });
    const text = replies[i++] ?? replies[replies.length - 1] ?? '';
    return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetch: fn, calls };
}

const UNSUPPORTED = { 'Bad.tsx': "export function Bad({ render }: { render: (n: number) => React.ReactNode }) { return <ul>{[1, 2].map((n) => { console.log(n); return <li key={n}>{render(n)}</li>; })}</ul>; }\n" };

test('no repair (and no request) when the conversion has nothing blocking', async () => {
  const mock = mockFetch(['```\nnever\n```']);
  const r = await repair(join(FIXTURES, 'PressButton.tsx'), { target: 'vue', provider: 'anthropic', apiKey: SECRET, fetchImpl: mock.fetch });
  assert.equal(r.triggered, false);
  assert.equal(mock.calls.length, 0);
});

test('assisted mode through the provider: never "better than before", only every gate; stops after 3 rounds', async () => {
  const p = tempProject(UNSUPPORTED);
  try {
    // replies a scorer used to rank (A worse, B better): none is a Vue file, so the compiler gate rejects each
    const mock = mockFetch(['```\nA\n```', '```\nB\n```', '```\nC\n```', '```\nD\n```']);
    const own = (await compile(p.file('Bad.tsx'), { targets: ['vue'] })).targets[0];
    const r = await repair(p.file('Bad.tsx'), { target: 'vue', provider: 'anthropic', apiKey: SECRET, fetchImpl: mock.fetch });
    assert.equal(r.triggered, true);
    assert.equal(mock.calls.length, 3, 'capped at 3 iterations');
    assert.deepEqual(r.attempts.map((a) => a.accepted), [false, false, false]);
    assert.deepEqual(r.attempts.map((a) => a.failedGate), ['compiler', 'compiler', 'compiler']);
    assert.equal(r.accepted, false);
    assert.deepEqual(r.files, own?.files, "the compiler's output, unchanged");
    // the request is a raw fetch to the Messages API with the key in its header, never in the body
    assert.equal(mock.calls[0]?.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(mock.calls[0]?.headers['x-api-key'], SECRET);
    assert.doesNotMatch(mock.calls[0]?.body ?? '', /sk-ant/);
    assert.match(mock.calls[0]?.body ?? '', /"model":"claude-opus-5-5"/);
  } finally {
    p.remove();
  }
});

test('secrets never reach error messages', async () => {
  const leaky = (async () => new Response(`{"error":"bad key ${SECRET}"}`, { status: 401 })) as typeof fetch;
  await assert.rejects(complete({ provider: 'anthropic', apiKey: SECRET, fetchImpl: leaky }, 's', 'u'), (e: Error) => {
    assert.doesNotMatch(e.message, /TESTSECRETKEY/);
    assert.match(e.message, /\[redacted\]/);
    return true;
  });
  assert.equal(redact(`Bearer abcdefghijklmnopqrstuvwxyz and sk-proj-${'x'.repeat(30)}`), 'Bearer [redacted] and [redacted]');
  const p = tempProject(UNSUPPORTED);
  try {
    const r = await repair(p.file('Bad.tsx'), { target: 'vue', provider: 'anthropic', apiKey: SECRET, fetchImpl: leaky });
    assert.equal(r.attempts.length, 3);
    for (const a of r.attempts) assert.doesNotMatch(a.reason, /TESTSECRETKEY/);
    assert.deepEqual(r.attempts.map((a) => a.failedGate), ['provider', 'provider', 'provider']);
    assert.equal(r.accepted, false);
  } finally {
    p.remove();
  }
});

test('openai and ollama need an explicit model; no key means a clear error, no request', async () => {
  const mock = mockFetch(['x']);
  await assert.rejects(complete({ provider: 'openai', apiKey: 'k'.repeat(20), fetchImpl: mock.fetch }, 's', 'u'), /--model is required/);
  await assert.rejects(complete({ provider: 'anthropic', apiKey: '', fetchImpl: mock.fetch }, 's', 'u'), /No API key/);
  assert.equal(mock.calls.length, 0);
});

test('an unknown provider is refused by name and never falls through to another endpoint', async () => {
  assert.throws(() => providerName('antropic'), (e: Error) => e instanceof MorphError && e.code === 'ai-provider' && /anthropic, openai, ollama/.test(e.message));
  for (const name of PROVIDERS) assert.equal(providerName(name), name);
  // an API caller passing a bad name at runtime gets the same error, with no request made
  const mock = mockFetch(['x']);
  const options = JSON.parse('{"provider":"antropic","model":"m","apiKey":"kkkkkkkkkkkkkkkkkkkk"}') as ProviderOptions;
  await assert.rejects(complete({ ...options, fetchImpl: mock.fetch }, 's', 'u'), (e: Error) => e instanceof MorphError && e.code === 'ai-provider');
  assert.equal(mock.calls.length, 0);
});
