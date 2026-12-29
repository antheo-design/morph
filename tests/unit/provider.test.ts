import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROVIDERS, complete, providerName, redact, type ProviderOptions } from '../../src/ai/provider.js';
import { cliArgs, resolveExecutable } from '../../src/ai/cli-provider.js';
import { MorphError } from '../../src/utils/errors.js';
import { PACKAGE_ROOT } from '../helpers.js';

// v0.3 Milestone A providers. No test calls a real provider, a real vendor CLI or an outside host: the HTTPS providers
// get a fetch stand-in, the CLI providers a stand-in program (tests/fixtures/cli-standin/standin.mjs) run as this Node
// binary with a script path through the programmatic `executable` option, which no flag or file can set.

const GEMINI_KEY = 'AIzaSyTESTKEY0123456789abcdefghijklmn';
const OR_KEY = 'sk-or-v1-TESTKEY0123456789abcdefghijklmnop';
const XAI_KEY = 'xai-TESTKEY0123456789abcdefghijklmnop';
const STANDIN = join(PACKAGE_ROOT, 'tests', 'fixtures', 'cli-standin', 'standin.mjs');
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');

interface Call {
  url: string;
  body: string;
  headers: Record<string, string>;
}

function mockFetch(reply: unknown, status = 200): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: String(init?.body ?? ''), headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetch: fn, calls };
}

const rejects = async (p: Promise<unknown>, code: string, pattern?: RegExp): Promise<MorphError> => {
  let caught: unknown = null;
  try {
    await p;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof MorphError, `expected a MorphError ${code}, got ${String(caught)}`);
  assert.equal(caught.code, code, caught.message);
  if (pattern) assert.match(caught.message, pattern);
  return caught;
};

test('every provider name is known; the new ones are listed', () => {
  for (const name of ['gemini', 'openrouter', 'xai', 'claude-cli', 'codex-cli', 'gemini-cli']) assert.equal(providerName(name), name);
  assert.ok(PROVIDERS.includes('anthropic'));
  assert.throws(() => providerName('claude'), (e: Error) => e instanceof MorphError && /claude-cli, codex-cli, gemini-cli/.test(e.message));
});

test('gemini: generateContent, the key in x-goog-api-key and never in the URL, thought parts left out', async () => {
  const mock = mockFetch({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking...', thought: true }, { text: '```vue\nA\n```' }] } }] });
  const text = await complete({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl: mock.fetch }, 'SYS', 'USER');
  assert.equal(text, '```vue\nA\n```');
  const call = mock.calls[0];
  assert.ok(call);
  assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent');
  assert.equal(call.url.includes(GEMINI_KEY), false);
  assert.equal(call.headers['x-goog-api-key'], GEMINI_KEY);
  const body = JSON.parse(call.body) as { system_instruction: { parts: { text: string }[] }; contents: { parts: { text: string }[] }[]; generationConfig: { maxOutputTokens: number } };
  assert.equal(body.system_instruction.parts[0]?.text, 'SYS');
  assert.equal(body.contents[0]?.parts[0]?.text, 'USER');
  assert.equal(body.generationConfig.maxOutputTokens, 16000);
  assert.equal(call.body.includes(GEMINI_KEY), false);
});

test('gemini: a blocked prompt, a safety stop, thought-only text, an HTTP error (redacted), no key, a bad model id', async () => {
  await rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl: mockFetch({ promptFeedback: { blockReason: 'SAFETY' } }).fetch }, 's', 'u'), 'ai-refusal', /blocked the prompt \(SAFETY\)/);
  await rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl: mockFetch({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }).fetch }, 's', 'u'), 'ai-refusal', /finishReason SAFETY/);
  await rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl: mockFetch({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'x', thought: true }] } }] }).fetch }, 's', 'u'), 'ai-response', /only thought parts/);
  const e = await rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl: mockFetch({ error: { message: `API key ${GEMINI_KEY} not valid` } }, 400).fetch }, 's', 'u'), 'ai-http');
  assert.equal(e.message.includes(GEMINI_KEY), false);
  assert.match(e.message, /\[redacted\]/);
  const saved = process.env['GEMINI_API_KEY'];
  delete process.env['GEMINI_API_KEY'];
  try {
    await rejects(complete({ provider: 'gemini', fetchImpl: mockFetch({}).fetch }, 's', 'u'), 'ai-no-key', /GEMINI_API_KEY/);
  } finally {
    if (saved !== undefined) process.env['GEMINI_API_KEY'] = saved;
  }
  await rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, model: '../x?key=1', fetchImpl: mockFetch({}).fetch }, 's', 'u'), 'ai-no-model');
});

test('xai: Grok chat completions with a Bearer header, grok-4.7 by default; no text is an error; the key is redacted', async () => {
  const ok = mockFetch({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'G', reasoning_content: 'thinking, not the answer' } }] });
  assert.equal(await complete({ provider: 'xai', apiKey: XAI_KEY, fetchImpl: ok.fetch }, 'S', 'U'), 'G');
  const call = ok.calls[0];
  assert.ok(call);
  assert.equal(call.url, 'https://api.x.ai/v1/chat/completions');
  assert.equal(call.url.includes(XAI_KEY), false);
  assert.equal(call.headers['authorization'], `Bearer ${XAI_KEY}`);
  const body = JSON.parse(call.body) as { model: string; max_completion_tokens: number; max_tokens?: number; messages: { role: string; content: string }[] };
  assert.equal(body.model, 'grok-4.7');
  // the endpoint's current name for the limit; max_tokens is deprecated there
  assert.equal(body.max_completion_tokens, 16000);
  assert.equal('max_tokens' in body, false);
  assert.deepEqual(body.messages, [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }]);
  // a model named by the caller is sent as given
  const named = mockFetch({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] });
  await complete({ provider: 'xai', apiKey: XAI_KEY, model: 'grok-4.6', fetchImpl: named.fetch }, 's', 'u');
  assert.equal((JSON.parse(named.calls[0]?.body ?? '{}') as { model: string }).model, 'grok-4.6');
  // never an empty answer: no choice, and a reply cut before any text
  await rejects(complete({ provider: 'xai', apiKey: XAI_KEY, fetchImpl: mockFetch({ choices: [] }).fetch }, 's', 'u'), 'ai-response', /no choice/);
  await rejects(complete({ provider: 'xai', apiKey: XAI_KEY, fetchImpl: mockFetch({ choices: [{ finish_reason: 'length', message: { content: null, reasoning_content: 'long thought' } }] }).fetch }, 's', 'u'), 'ai-response', /no text \(finish_reason length\)/);
  // an HTTP error carries the status, never the key (the key's own shape is redacted too)
  const e = await rejects(complete({ provider: 'xai', apiKey: XAI_KEY, fetchImpl: mockFetch(`bad key ${XAI_KEY}`, 400).fetch }, 's', 'u'), 'ai-http', /xai returned 400/);
  assert.equal(e.message.includes(XAI_KEY), false);
  assert.equal(redact('key xai-ABCDEFGHIJKLMNOPQRSTUVWX'), 'key [redacted]');
  // no key: says which variable to set
  const saved = process.env['XAI_API_KEY'];
  delete process.env['XAI_API_KEY'];
  try {
    await rejects(complete({ provider: 'xai', fetchImpl: mockFetch({}).fetch }, 's', 'u'), 'ai-no-key', /XAI_API_KEY/);
  } finally {
    if (saved !== undefined) process.env['XAI_API_KEY'] = saved;
  }
});

test('openrouter: chat completions with a Bearer header; a 200 that carries an error is an error (redacted)', async () => {
  const ok = mockFetch({ choices: [{ finish_reason: 'stop', message: { content: 'B' } }] });
  assert.equal(await complete({ provider: 'openrouter', apiKey: OR_KEY, model: 'openai/gpt-6.2-sol', fetchImpl: ok.fetch }, 'S', 'U'), 'B');
  const call = ok.calls[0];
  assert.ok(call);
  assert.equal(call.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(call.url.includes(OR_KEY), false);
  assert.equal(call.headers['authorization'], `Bearer ${OR_KEY}`);
  assert.equal(call.headers['X-OpenRouter-Title'], 'antheo-morph');
  const body = JSON.parse(call.body) as { model: string; messages: { role: string; content: string }[] };
  assert.equal(body.model, 'openai/gpt-6.2-sol');
  assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user']);
  const e = await rejects(complete({ provider: 'openrouter', apiKey: OR_KEY, model: 'm/x', fetchImpl: mockFetch({ error: { code: 402, message: `credits low for ${OR_KEY}` } }).fetch }, 's', 'u'), 'ai-http', /error 402/);
  assert.equal(e.message.includes(OR_KEY), false);
  await rejects(complete({ provider: 'openrouter', apiKey: OR_KEY, model: 'm/x', fetchImpl: mockFetch({ choices: [{ finish_reason: 'error', message: { content: '' } }] }).fetch }, 's', 'u'), 'ai-response');
  await rejects(complete({ provider: 'openrouter', apiKey: OR_KEY, fetchImpl: ok.fetch }, 's', 'u'), 'ai-no-model');
});

test('https providers: a provider that does not answer in time is stopped (timeoutMs), and the error carries no key', async () => {
  // a fetch that answers only when the signal aborts, as a real request that hangs does (an open socket keeps the
  // process alive; here a timer stands in for it, since AbortSignal.timeout's own timer does not)
  const hanging = (async (_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const socket = setTimeout(() => reject(new Error('the stand-in request was never aborted')), 30_000);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(socket);
        reject(new Error(`aborted (${String(init.signal?.reason)}) key ${GEMINI_KEY}`));
      });
    })) as typeof fetch;
  const started = Date.now();
  const e = await rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, timeoutMs: 300, fetchImpl: hanging }, 's', 'u'), 'ai-network', /gemini request failed/);
  assert.ok(Date.now() - started < 5000, 'stopped near the timeout');
  assert.equal(e.message.includes(GEMINI_KEY), false);
  await rejects(complete({ provider: 'openrouter', apiKey: OR_KEY, model: 'm/x', timeoutMs: 300, fetchImpl: hanging }, 's', 'u'), 'ai-network', /openrouter request failed/);
});

test('https providers: a stop ends the request with its own reason, and an answer that never ends is stopped in time', { timeout: 10_000 }, async () => {
  // the headers arrive, the text never does
  const endless = (async (_url: string | URL | Request, init: RequestInit = {}) =>
    new Response(new ReadableStream({ start: (stream) => init.signal?.addEventListener('abort', () => stream.error(init.signal?.reason), { once: true }) }))) as typeof fetch;
  const keepAlive = setTimeout(() => undefined, 30_000);
  try {
    const stop = new AbortController();
    const reason = new Error('the user pressed stop');
    setTimeout(() => stop.abort(reason), 20);
    await assert.rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl: endless, signal: stop.signal }, 's', 'u'), (error) => error === reason);
    await rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, timeoutMs: 100, fetchImpl: endless }, 's', 'u'), 'ai-network', /gemini request failed/);
    const { fetch: unused, calls } = mockFetch('{}');
    await assert.rejects(complete({ provider: 'gemini', apiKey: GEMINI_KEY, fetchImpl: unused, signal: stop.signal }, 's', 'u'), (error) => error === reason);
    assert.equal(calls.length, 0, 'nothing is asked once the signal has aborted');
  } finally {
    clearTimeout(keepAlive);
  }
});

test('every provider key from the environment is redacted from errors, for every HTTPS provider', async () => {
  const keys: Record<string, string> = {
    ANTHROPIC_API_KEY: 'sk-ant-api03-ENVKEY0123456789abcdefghij',
    OPENAI_API_KEY: 'proj_ENVKEY0123456789abcdefghijklmn',
    GEMINI_API_KEY: 'AIzaSyENVKEY0123456789abcdefghijklmnop',
    OPENROUTER_API_KEY: 'orkey_ENVKEY0123456789abcdefghijklmnop',
    XAI_API_KEY: 'grokkey_ENVKEY0123456789abcdefghijklmn',
  };
  const saved = Object.fromEntries(Object.keys(keys).map((k) => [k, process.env[k]]));
  Object.assign(process.env, keys);
  try {
    const every = Object.values(keys).join(' ');
    for (const provider of ['anthropic', 'openai', 'gemini', 'openrouter', 'xai'] as const) {
      const e = await rejects(complete({ provider, model: 'm', fetchImpl: mockFetch(`echo: ${every}`, 401).fetch }, 's', 'u'), 'ai-http');
      for (const key of Object.values(keys)) assert.equal(e.message.includes(key), false, `${provider}: ${e.message}`);
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('redact covers Google keys and their header', () => {
  assert.equal(redact(`key ${GEMINI_KEY}`), 'key [redacted]');
  assert.doesNotMatch(redact('x-goog-api-key: abcdefghijklmnopqrstuvwxyz'), /abcdefghijklmnop/);
});

function scratch(): { dir: string; record: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'morph-provider-'));
  return { dir, record: join(dir, 'record.json'), remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

const standin = (mode: string, record: string): NonNullable<ProviderOptions['executable']> => ({ file: process.execPath, args: [STANDIN, mode, record] });

for (const provider of ['claude-cli', 'codex-cli', 'gemini-cli'] as const) {
  test(`${provider}: the prompt goes on stdin only, never in an argument; a fresh empty working folder; the answer is stdout`, async () => {
    const s = scratch();
    try {
      const system = 'SYSTEM-TEXT-7d1f';
      const user = 'USER-TEXT-91ac with `code` and "quotes" & | > ; $(x)';
      const text = await complete({ provider, model: 'some-model', executable: standin('answer', s.record) }, system, user);
      assert.match(text, /```vue\n<template><p>ok<\/p><\/template>\n```/);
      const seen = JSON.parse(readFileSync(s.record, 'utf8')) as { args: string[]; stdin: string; cwd: string };
      assert.equal(seen.stdin, `${system}\n\n${user}\n`);
      for (const a of seen.args) {
        assert.equal(a.includes('SYSTEM-TEXT'), false, `argument ${a} holds prompt text`);
        assert.equal(a.includes('USER-TEXT'), false, `argument ${a} holds prompt text`);
      }
      assert.deepEqual(seen.args, cliArgs(provider, 'some-model'));
      assert.equal(seen.args.includes('--bare'), false, 'no flag that changes how the CLI signs in');
      assert.ok(seen.args.includes('some-model'));
      assert.notEqual(seen.cwd, process.cwd());
      assert.equal(existsSync(seen.cwd), false, 'the working folder is removed after the run');
    } finally {
      s.remove();
    }
  });
}

test('cli providers: exact arguments per the facts file (claude -p with tools off, codex exec - read-only, gemini -p)', () => {
  assert.deepEqual(cliArgs('claude-cli'), ['-p', 'Follow the instructions given on standard input. Reply with text only.', '--output-format', 'text', '--tools', '', '--disallowedTools', 'mcp__*', '--no-session-persistence']);
  assert.deepEqual(cliArgs('codex-cli'), ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-']);
  assert.deepEqual(cliArgs('gemini-cli'), ['-p', 'Follow the instructions given on standard input. Reply with text only.', '--output-format', 'text']);
});

test('cli providers: a failing CLI is a MorphError with its exit code, and what it printed is redacted', async () => {
  const s = scratch();
  try {
    const e = await rejects(complete({ provider: 'claude-cli', executable: standin('fail', s.record) }, 's', 'u'), 'ai-cli-exit', /Claude Code exited with code 7/);
    assert.doesNotMatch(e.message, /STANDINSECRET|AIzaSyStandIn/);
    assert.match(e.message, /run "claude" once yourself to sign in/);
    await rejects(complete({ provider: 'gemini-cli', executable: standin('exit42', s.record) }, 's', 'u'), 'ai-cli-exit', /code 42 \(input error\)/);
    await rejects(complete({ provider: 'codex-cli', executable: standin('silent', s.record) }, 's', 'u'), 'ai-response', /printed no answer/);
    await rejects(complete({ provider: 'codex-cli', model: '--dangerously-bypass-approvals-and-sandbox', executable: standin('answer', s.record) }, 's', 'u'), 'ai-no-model');
  } finally {
    s.remove();
  }
});

test('cli providers: output over the cap stops the run', async () => {
  const s = scratch();
  try {
    await rejects(complete({ provider: 'codex-cli', executable: standin('flood', s.record) }, 's', 'u'), 'ai-cli-output', /more than 4 MB/);
  } finally {
    s.remove();
  }
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
};

test('cli providers: the timeout ends the CLI and the processes it started', { timeout: 60_000 }, async () => {
  const s = scratch();
  try {
    await rejects(complete({ provider: 'gemini-cli', timeoutMs: 2500, executable: standin('hang', s.record) }, 's', 'u'), 'ai-cli-timeout', /did not answer within 3 s/);
    const seen = JSON.parse(readFileSync(s.record, 'utf8')) as { grandchild: number | null };
    assert.ok(seen.grandchild, 'the stand-in started a grandchild');
    const until = Date.now() + 5000;
    while (alive(seen.grandchild) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.equal(alive(seen.grandchild), false, 'the grandchild was ended with its parent');
  } finally {
    s.remove();
  }
});

test('cli providers: a stop ends the CLI and the processes it started, and rejects with its own reason', { timeout: 60_000 }, async () => {
  const s = scratch();
  try {
    const stop = new AbortController();
    const reason = new Error('the user pressed stop');
    const call = complete({ provider: 'gemini-cli', executable: standin('hang', s.record), signal: stop.signal }, 's', 'u');
    // (left unhandled until it is looked at below)
    call.catch(() => undefined);
    const started = (): number | null => (existsSync(s.record) ? ((JSON.parse(readFileSync(s.record, 'utf8') || '{}') as { grandchild?: number | null }).grandchild ?? null) : null);
    while (started() === null) await new Promise((r) => setTimeout(r, 50));
    const grandchild = started() ?? 0;
    const stoppedAt = Date.now();
    stop.abort(reason);
    await assert.rejects(call, (error) => error === reason);
    assert.ok(Date.now() - stoppedAt < 5000, 'it did not wait for the CLI to answer');
    while (alive(grandchild) && Date.now() - stoppedAt < 5000) await new Promise((r) => setTimeout(r, 100));
    assert.equal(alive(grandchild), false, 'the grandchild was ended with its parent');
  } finally {
    s.remove();
  }
});

test('cli providers: a helper the CLI leaves running holds up neither the answer nor the time limit', { timeout: 60_000 }, async () => {
  for (const [mode, timeoutMs, longest] of [['leftover', 30_000, 12_000], ['leftover-quiet', 1_500, 8_000]] as const) {
    const s = scratch();
    const started = Date.now();
    let helper: number | null = null;
    try {
      const call = complete({ provider: 'claude-cli', timeoutMs, executable: standin(mode, s.record) }, 's', 'u');
      if (mode === 'leftover') assert.match(await call, /<p>ok<\/p>/);
      else await rejects(call, 'ai-cli-timeout', /did not answer within 2 s/);
      const took = Date.now() - started;
      helper = (JSON.parse(readFileSync(s.record, 'utf8')) as { grandchild: number | null }).grandchild;
      assert.ok(helper !== null && alive(helper), `${mode}: the helper, which has the output open, still runs`);
      assert.ok(took < longest, `${mode}: settled after ${took} ms`);
    } finally {
      if (helper !== null && alive(helper)) process.kill(helper);
      s.remove();
    }
  }
});

test('cli providers: a CLI that ends before the program it left the answer to has printed it is waited for', { timeout: 60_000 }, async () => {
  const s = scratch();
  try {
    assert.match(await complete({ provider: 'claude-cli', timeoutMs: 40_000, executable: standin('handover', s.record) }, 's', 'u'), /<p>late<\/p>/);
  } finally {
    s.remove();
  }
});

test('cli providers: a CLI missing from PATH names what to install (nothing is started)', async () => {
  const empty = scratch();
  const saved = { PATH: process.env['PATH'], Path: process.env['Path'] };
  process.env['PATH'] = empty.dir;
  if (saved.Path !== undefined) process.env['Path'] = empty.dir;
  try {
    await rejects(complete({ provider: 'claude-cli' }, 's', 'u'), 'ai-cli-missing', /Claude Code \("claude"\) was not found on PATH\. Install it: https:\/\/code\.claude\.com\/docs\/en\/setup/);
    await rejects(complete({ provider: 'codex-cli' }, 's', 'u'), 'ai-cli-missing', /npm install -g @openai\/codex/);
    await rejects(complete({ provider: 'gemini-cli' }, 's', 'u'), 'ai-cli-missing', /npm install -g @google\/gemini-cli.*Antigravity CLI/);
  } finally {
    if (saved.PATH !== undefined) process.env['PATH'] = saved.PATH;
    if (saved.Path !== undefined) process.env['Path'] = saved.Path;
    empty.remove();
  }
});

test('resolveExecutable: PATH and PATHEXT order, .exe direct, an npm .cmd shim run as Node with its script, any other script refused', () => {
  const s = scratch();
  try {
    const a = join(s.dir, 'a');
    const b = join(s.dir, 'b with space');
    mkdirSync(a);
    mkdirSync(join(b, 'node_modules', 'pkg', 'bin'), { recursive: true });
    writeFileSync(join(a, 'tool.cmd'), '@echo off\r\nsomething.exe %*\r\n');
    writeFileSync(join(b, 'tool.exe'), '');
    writeFileSync(join(b, 'npmtool.cmd'), '@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\pkg\\bin\\cli.js" %*\r\n');
    writeFileSync(join(b, 'node_modules', 'pkg', 'bin', 'cli.js'), '');
    writeFileSync(join(b, 'escape.cmd'), '"%_prog%"  "%dp0%\\..\\evil.js" %*\r\n');
    writeFileSync(join(s.dir, 'evil.js'), '');
    const env = { platform: 'win32' as const, path: `"${b}";${a}`, pathExt: '.COM;.EXE;.BAT;.CMD', nodePath: 'NODE' };
    // b comes first on PATH, and .EXE before .CMD within it
    assert.deepEqual(resolveExecutable('tool', env), { file: join(b, 'tool.exe'), args: [], found: join(b, 'tool.exe') });
    // a folder earlier on PATH wins over an extension earlier in PATHEXT
    assert.throws(() => resolveExecutable('tool', { ...env, path: `${a};${b}` }), (e: Error) => e instanceof MorphError && e.code === 'ai-cli-shim' && /only start through a shell/.test(e.message));
    assert.deepEqual(resolveExecutable('npmtool', env), { file: 'NODE', args: [join(b, 'node_modules', 'pkg', 'bin', 'cli.js')], found: join(b, 'npmtool.cmd') });
    // the shim's own node.exe when it has one
    writeFileSync(join(b, 'node.exe'), '');
    assert.equal(resolveExecutable('npmtool', env)?.file, join(b, 'node.exe'));
    assert.throws(() => resolveExecutable('escape', env), (e: Error) => e instanceof MorphError && e.code === 'ai-cli-shim');
    assert.equal(resolveExecutable('absent', env), null);
    // elsewhere: the bare name on PATH
    writeFileSync(join(a, 'posixtool'), '');
    assert.equal(resolveExecutable('posixtool', { platform: 'linux', path: a, pathExt: '', nodePath: 'NODE' })?.file, join(a, 'posixtool'));
  } finally {
    s.remove();
  }
});

test('the stand-in option is programmatic only: the CLI has no flag for it; the CLI providers spawn without a shell', () => {
  const r = spawnSync(process.execPath, [CLI, 'convert', 'x.tsx', '--ai', '--provider', 'claude-cli', '--executable', process.execPath], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown option --executable/);
  const source = readFileSync(join(PACKAGE_ROOT, 'src', 'ai', 'cli-provider.ts'), 'utf8');
  assert.match(source, /shell: false/);
  // no file under src starts a program through a shell
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|mts|js|mjs)$/.test(name)) files.push(full);
    }
  };
  walk(join(PACKAGE_ROOT, 'src'));
  assert.ok(files.length > 50, `src was read (${files.length} files)`);
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /shell:\s*true/, `${f} starts a program through a shell`);
});
