/**
 * The MCP server's tools run in a thread of their own: the server hears a ping and a cancel while a component compiles,
 * a cancelled call stops and gives its place back, and the thread ends (with the memory it holds) once nothing asks for it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { runMcpServer } from '../../src/mcp/server.js';
import { ToolThread, type ToolThreadOptions } from '../../src/mcp/tool-thread.js';
import { MorphError } from '../../src/utils/errors.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

const BADGE = 'export function Badge({ text = "New" }: { text?: string }) {\n  return <span className="badge">{text}</span>;\n}\n';
const MODERN = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

type Msg = { id?: number | null; result?: { isError?: boolean; content?: { text: string }[] } };

/** The server in this process, over two streams. */
function serve(root: string): { send: (msg: object) => void; replies: Msg[]; reply: (id: number) => Promise<Msg>; end: () => Promise<void> } {
  const input = new PassThrough();
  const output = new PassThrough();
  const replies: Msg[] = [];
  const waiting: (() => void)[] = [];
  let buffer = '';
  output.setEncoding('utf8');
  output.on('data', (chunk: string) => {
    buffer += chunk;
    for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
      replies.push(JSON.parse(buffer.slice(0, nl)) as Msg);
      buffer = buffer.slice(nl + 1);
    }
    for (const look of waiting.splice(0)) look();
  });
  const served = runMcpServer({ root, input, output, log: () => undefined, maxConcurrent: 1 });
  return {
    send: (msg) => input.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`),
    replies,
    reply: (id) =>
      new Promise((done) => {
        const look = (): void => {
          const found = replies.find((m) => m.id === id);
          if (found) done(found);
          else waiting.push(look);
        };
        look();
      }),
    end: async () => {
      input.end();
      await served;
    },
  };
}

const convert = (id: number, args: object): object => ({ id, method: 'tools/call', params: { _meta: MODERN, name: 'morph_convert', arguments: { file: 'Badge.tsx', ...args } } });

test('the server is free while a component compiles, and answers a ping', { timeout: 120_000 }, async () => {
  const p = tempProject({ 'Badge.tsx': BADGE });
  const s = serve(p.dir);
  try {
    // (the thread is up, and nothing it needs is parsed yet)
    s.send(convert(1, { targets: ['react-native'] }));
    await s.reply(1);
    const before = performance.eventLoopUtilization();
    s.send(convert(2, { targets: ['vue', 'svelte'] }));
    setTimeout(() => s.send({ id: 3, method: 'ping', params: { _meta: MODERN } }), 100);
    assert.equal((await s.reply(2)).result?.isError, false);
    // the server shares this test's thread: compiling in it, it would be busy nearly all of the time
    const { utilization } = performance.eventLoopUtilization(before);
    assert.ok(utilization < 0.5, `busy ${Math.round(utilization * 100)}% of the time`);
    await s.reply(3);
    assert.deepEqual(s.replies.map((m) => m.id), [1, 3, 2]);
  } finally {
    await s.end();
    p.remove();
  }
});

test('a cancelled call stops before it has written anything, is not answered, and gives its place back', { timeout: 120_000 }, async () => {
  const p = tempProject({ 'Badge.tsx': BADGE });
  const s = serve(p.dir);
  try {
    s.send(convert(1, { out: 'cancelled' }));
    s.send({ method: 'notifications/cancelled', params: { requestId: 1, reason: 'the user pressed stop' } });
    // the one place there is comes free without the first call being finished
    let second: Msg;
    let id = 2;
    do {
      await new Promise((done) => setTimeout(done, 50));
      s.send(convert(id, { out: 'kept', targets: ['vue'] }));
      second = await s.reply(id++);
    } while (/already running/.test(second.result?.content?.[0]?.text ?? ''));
    assert.equal(second.result?.isError, false, second.result?.content?.[0]?.text);
    assert.ok(readdirSync(p.file('kept')).length > 0);
    assert.equal(existsSync(p.file('cancelled')), false);
  } finally {
    await s.end();
    p.remove();
  }
  assert.equal(s.replies.some((m) => m.id === 1), false);
});

/** A thread with the options given, and the lines it logged. */
function toolThread(options: Omit<ToolThreadOptions, 'log'>): { tools: ToolThread; logged: string[] } {
  const logged: string[] = [];
  return { tools: new ToolThread({ ...options, log: (line) => logged.push(line) }), logged };
}

const never = new AbortController().signal;
const until = async (met: () => boolean): Promise<void> => {
  while (!met()) await new Promise((done) => setTimeout(done, 20));
};

test('the thread is kept between calls, and ends when none has come for a while or when it holds a lot', { timeout: 120_000 }, async () => {
  const p = tempProject({ 'Badge.tsx': BADGE });
  const call = (tools: ToolThread): Promise<unknown> => tools.run('morph_convert', { file: 'Badge.tsx', targets: ['vue'], typecheck: false }, never);
  const kept = toolThread({ root: p.dir, idleMs: 60_000 }).tools;
  const idle = toolThread({ root: p.dir, idleMs: 50 }).tools;
  const full = toolThread({ root: p.dir, fullMb: 1 }).tools;
  try {
    const first = await call(kept);
    assert.deepEqual(await call(kept), first);
    assert.equal(kept.started, 1);
    assert.equal(kept.alive, true);
    for (const tools of [idle, full]) {
      assert.deepEqual(await call(tools), first);
      await until(() => !tools.alive);
      assert.deepEqual(await call(tools), first);
      assert.equal(tools.started, 2);
    }
  } finally {
    for (const tools of [kept, idle, full]) await tools.close();
    p.remove();
  }
  assert.equal(kept.alive, false);
});

test('the thread is kept while most of its memory is waste', { timeout: 240_000 }, async () => {
  // after these four about 600 MB are in use and under 300 are held (parsed libraries, and what the compilers keep)
  const { tools } = toolThread({ root: join(PACKAGE_ROOT, 'benchmark'), fullMb: 400 });
  try {
    for (const name of ['accordion', 'dialog', 'select', 'tag-input']) await tools.run('morph_convert', { file: `components/${name}.tsx`, targets: ['vue', 'svelte'] }, never);
    assert.equal(tools.started, 1);
  } finally {
    await tools.close();
  }
});

test('closing the server stops the calls that run', { timeout: 120_000 }, async () => {
  const p = tempProject({ 'Badge.tsx': BADGE });
  const { tools } = toolThread({ root: p.dir });
  try {
    const call = assert.rejects(tools.run('morph_convert', { file: 'Badge.tsx', out: 'out' }, never), (error) => error instanceof MorphError && error.code === 'cancelled');
    await tools.close();
    await call;
    assert.equal(existsSync(p.file('out')), false);
    assert.equal(tools.alive, false);
  } finally {
    p.remove();
  }
});

/** A stand-in for the thread's program that does what the call's `file` says. It hears a cancel, and stops no call. */
const STAND_IN = `
import { parentPort } from 'node:worker_threads';
const answer = (id, text) => parentPort.postMessage({ id, output: { text, structured: null } });
parentPort.on('message', (m) => {
  if (m.close) process.exit(0);
  if ('cancel' in m) parentPort.postMessage({ notice: 'heard' });
  if (!m.args) return;
  if (m.args.file === 'loop') for (;;);
  if (m.args.file === 'soon') setTimeout(answer, 500, m.id, 'soon');
  if (m.args.file === 'busy') {
    // one long step, as a compile has, then others that let messages through
    for (const until = Date.now() + 900; Date.now() < until; );
    setTimeout(answer, 2400, m.id, 'busy');
  }
  if (m.args.file === 'throw') setImmediate(() => { throw new Error('a fault in the background'); });
  if (m.args.file === 'print') {
    console.log('said on stdout');
    console.error('said on stderr');
    answer(m.id, 'printed');
  }
});
`;

test('a cancelled call that is stuck is ended with its thread though another call is open, which is told to call again', { timeout: 60_000 }, async () => {
  const p = tempProject({ 'stand-in.mjs': STAND_IN });
  const { tools } = toolThread({ root: p.dir, entry: pathToFileURL(p.file('stand-in.mjs')), cancelGraceMs: 100 });
  try {
    const stop = new AbortController();
    const reason = new Error('the user pressed stop');
    const stuck = tools.run('morph_convert', { file: 'loop' }, stop.signal);
    const behind = tools.run('morph_convert', { file: 'soon' }, never);
    setTimeout(() => stop.abort(reason), 200);
    await Promise.all([
      assert.rejects(stuck, (error) => error === reason),
      assert.rejects(behind, (error) => error instanceof MorphError && error.code === 'tool-stopped' && /Call again/.test(error.message)),
    ]);
    // both places are free, and the call works when it is made again
    assert.deepEqual(await tools.run('morph_convert', { file: 'soon' }, never), { text: 'soon', structured: null });
    assert.equal(tools.started, 2);
  } finally {
    await tools.close();
    p.remove();
  }
});

test('a cancelled call that does not stop costs no other call that goes on, and is ended once it is the last', { timeout: 60_000 }, async () => {
  const p = tempProject({ 'stand-in.mjs': STAND_IN });
  // (a thread is given up after six times 300 ms of silence: the other call takes longer than that and is silent for less)
  const { tools } = toolThread({ root: p.dir, entry: pathToFileURL(p.file('stand-in.mjs')), cancelGraceMs: 300 });
  try {
    // (the thread is up before anything is timed)
    await tools.run('morph_convert', { file: 'soon' }, never);
    const stop = new AbortController();
    const reason = new Error('the user pressed stop');
    let ended = false;
    const deaf = assert.rejects(tools.run('morph_convert', { file: 'nothing' }, stop.signal), (error) => error === reason).finally(() => (ended = true));
    const other = tools.run('morph_convert', { file: 'busy' }, never);
    stop.abort(reason);
    assert.deepEqual(await other, { text: 'busy', structured: null });
    assert.equal(ended, false);
    assert.equal(tools.started, 1);
    await deaf;
    assert.equal(tools.alive, false);
  } finally {
    await tools.close();
    p.remove();
  }
});

test('a call that cannot be stopped is ended with its thread, a thread that fails costs its own calls, and what it prints is logged', { timeout: 60_000 }, async () => {
  const p = tempProject({ 'stand-in.mjs': STAND_IN });
  const { tools, logged } = toolThread({ root: p.dir, entry: pathToFileURL(p.file('stand-in.mjs')), cancelGraceMs: 100 });
  const written = process.stdout.write.bind(process.stdout);
  let onStdout = '';
  try {
    const stop = new AbortController();
    const reason = new Error('the user pressed stop');
    setTimeout(() => stop.abort(reason), 300);
    await assert.rejects(tools.run('morph_convert', { file: 'loop' }, stop.signal), (error) => error === reason);
    assert.equal(tools.alive, false);

    await assert.rejects(tools.run('morph_convert', { file: 'throw' }, never), (error) => error instanceof MorphError && error.code === 'tool-crash' && /a fault in the background/.test(error.message));

    process.stdout.write = ((chunk: string | Uint8Array) => {
      onStdout += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    assert.deepEqual(await tools.run('morph_convert', { file: 'print' }, never), { text: 'printed', structured: null });
    await until(() => logged.length === 2);
    assert.deepEqual([...logged].sort(), ['said on stderr', 'said on stdout']);
    assert.doesNotMatch(onStdout, /said on/);
    assert.equal(tools.started, 3);
  } finally {
    process.stdout.write = written;
    await tools.close();
    p.remove();
  }
});
