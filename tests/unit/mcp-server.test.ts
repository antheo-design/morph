import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { runMcpServer } from '../../src/mcp/server.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { WRAPPED } from '../learns/rules.js';
import { saveMorph } from '../../src/morph-file/index.js';

// `antheo-morph mcp` driven as a child process over stdio, as an MCP client drives it: both openings (the 2025-11-25
// initialize handshake and the 2026-07-28 per-request _meta), tools/list, a successful call, a path outside the root
// (refused as a tool error), malformed and oversized messages (JSON-RPC errors). Every stdout line must be JSON-RPC.
const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'cli.js');
const MODERN = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

type Msg = { jsonrpc: string; id?: string | number | null; result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } };

interface Server {
  child: ChildProcessWithoutNullStreams;
  lines: string[];
  send: (msg: unknown) => void;
  raw: (text: string) => void;
  /** the next reply with this id (or, for null, the next reply with a null id) */
  reply: (id: string | number | null) => Promise<Msg>;
  close: () => Promise<number | null>;
}

function startServer(root: string): Server {
  const child = spawn(process.execPath, [CLI, 'mcp', '--root', root], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines: string[] = [];
  const messages: Msg[] = [];
  const waiters: { id: string | number | null; done: (m: Msg) => void }[] = [];
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      lines.push(line);
      const msg = JSON.parse(line) as Msg;
      const w = waiters.findIndex((x) => x.id === (msg.id ?? null));
      if (w !== -1) waiters.splice(w, 1)[0]?.done(msg);
      else messages.push(msg);
    }
  });
  child.stderr.resume();
  return {
    child,
    lines,
    send: (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`),
    raw: (text) => child.stdin.write(text),
    reply: (id) =>
      new Promise<Msg>((done, fail) => {
        const i = messages.findIndex((m) => (m.id ?? null) === id);
        if (i !== -1) return done(messages.splice(i, 1)[0] as Msg);
        const timer = setTimeout(() => fail(new Error(`no reply for id ${String(id)}`)), 120_000);
        waiters.push({ id, done: (m) => (clearTimeout(timer), done(m)) });
      }),
    close: () =>
      new Promise((done) => {
        child.once('exit', (code) => done(code));
        child.stdin.end();
      }),
  };
}

function project(): { root: string; remove: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'morph-mcp-'));
  const root = join(base, 'root');
  mkdirSync(root);
  writeFileSync(join(root, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true } }\n');
  writeFileSync(join(root, 'Button.tsx'), 'export function Button() { return <button type="button" className="rounded px-3 py-1">Go</button>; }\n');
  writeFileSync(join(base, 'Outside.tsx'), 'export function Outside() { return <p>secret</p>; }\n');
  return { root, remove: () => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

const text = (m: Msg): string => ((m.result?.['content'] as { text: string }[] | undefined)?.[0]?.text ?? '');

test('mcp (2025-11-25 opening): initialize, tools/list, a call that converts, a path outside the root refused, bad messages', { timeout: 300_000 }, async () => {
  const p = project();
  const s = startServer(p.root);
  try {
    // before the handshake, a request with no _meta is refused
    s.send({ jsonrpc: '2.0', id: 0, method: 'tools/list' });
    assert.equal((await s.reply(0)).error?.code, -32602);
    s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    const init = await s.reply(1);
    assert.equal(init.result?.['protocolVersion'], '2025-11-25');
    assert.deepEqual(init.result?.['capabilities'], { tools: {} });
    assert.equal((init.result?.['serverInfo'] as { name: string }).name, 'antheo-morph');
    s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    s.send({ jsonrpc: '2.0', id: 'p', method: 'ping' });
    assert.deepEqual((await s.reply('p')).result, {});

    s.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const list = await s.reply(2);
    const tools = list.result?.['tools'] as { name: string; inputSchema: { type: string; additionalProperties: boolean; required: string[] } }[];
    assert.deepEqual(tools.map((t) => t.name), ['morph_convert', 'morph_prove', 'morph_verify', 'morph_gate', 'morph_learn']);
    for (const t of tools) {
      assert.equal(t.inputSchema.type, 'object');
      assert.equal(t.inputSchema.additionalProperties, false);
    }
    assert.deepEqual(tools[1]?.inputSchema.required, ['file', 'candidates']);
    assert.deepEqual(tools[3]?.inputSchema.required, ['file', 'candidates', 'target']);

    s.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'morph_convert', arguments: { file: 'Button.tsx', targets: ['vue'], typecheck: false } } });
    const ok = await s.reply(3);
    assert.equal(ok.result?.['isError'], false, text(ok));
    const structured = ok.result?.['structuredContent'] as { status: string; targets: { target: string; proof: { verdict: string; proved: number; of: number; unproved: unknown[] }; files: { path: string; contents?: string }[] }[] };
    assert.equal(structured.status, 'clean');
    assert.ok(structured.targets[0]?.files.some((f) => f.path.endsWith('.vue') && (f.contents ?? '').includes('<button')));
    assert.match(text(ok), /Button\.tsx: clean/);
    const { proof } = structured.targets[0]!;
    assert.ok(proof.of > 0 && proof.proved === proof.of && proof.verdict === 'proved', JSON.stringify(proof));
    assert.match(text(ok), new RegExp(`${proof.of} of ${proof.of} parts proved the same as the React file`));

    for (const [id, file] of [[4, '../Outside.tsx'], [5, join(p.root, '..', 'Outside.tsx')]] as const) {
      s.send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'morph_convert', arguments: { file } } });
      const out = await s.reply(id);
      assert.equal(out.result?.['isError'], true);
      assert.match(text(out), /path-traversal: Refused a path outside the project root/);
      assert.doesNotMatch(JSON.stringify(out), /secret/);
    }
    s.send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'morph_gate', arguments: { file: 'Button.tsx', candidates: ['../Outside.tsx'], target: 'vue' } } });
    assert.equal((await s.reply(6)).result?.['isError'], true);

    // arguments that do not match the schema, an unknown tool, an unknown method: JSON-RPC errors
    s.send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'morph_convert', arguments: { file: 'Button.tsx', targets: ['vue', 'cobol'] } } });
    assert.equal((await s.reply(7)).error?.code, -32602);
    s.send({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'morph_convert', arguments: { file: 'Button.tsx', shell: 'rm -rf /' } } });
    assert.match((await s.reply(8)).error?.message ?? '', /unknown argument "shell"/);
    // a key every object inherits is still an unknown argument
    s.send({ jsonrpc: '2.0', id: 81, method: 'tools/call', params: { name: 'morph_convert', arguments: { file: 'Button.tsx', constructor: 'x' } } });
    assert.match((await s.reply(81)).error?.message ?? '', /unknown argument "constructor"/);
    // a steps file outside the root is refused like any other path
    s.send({ jsonrpc: '2.0', id: 82, method: 'tools/call', params: { name: 'morph_verify', arguments: { file: 'Button.tsx', steps: '../Outside.tsx' } } });
    const steps = await s.reply(82);
    assert.equal(steps.result?.['isError'], true);
    assert.match(text(steps), /path-traversal/);
    s.send({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'morph_gate', arguments: { file: 'Button.tsx', candidates: [], target: 'vue' } } });
    assert.equal((await s.reply(9)).error?.code, -32602);
    s.send({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'run_shell', arguments: {} } });
    assert.match((await s.reply(10)).error?.message ?? '', /Unknown tool: run_shell/);
    s.send({ jsonrpc: '2.0', id: 11, method: 'resources/list' });
    assert.equal((await s.reply(11)).error?.code, -32601);
    s.send({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'morph_verify', arguments: { file: 'Button.tsx', props: [1, 2] } } });
    assert.equal((await s.reply(12)).error?.code, -32602);

    // a line that is not JSON, a batch, a null id, an oversized message: errors with a null id, and the server goes on
    s.raw('{"jsonrpc": "2.0", "id": 13, "method": \n');
    assert.equal((await s.reply(null)).error?.code, -32700);
    s.send([{ jsonrpc: '2.0', id: 14, method: 'ping' }]);
    assert.equal((await s.reply(null)).error?.code, -32600);
    s.send({ jsonrpc: '2.0', id: null, method: 'ping' });
    assert.equal((await s.reply(null)).error?.code, -32600);
    s.raw(`${JSON.stringify({ jsonrpc: '2.0', id: 15, method: 'tools/call', params: { name: 'morph_convert', arguments: { file: 'x'.repeat(300 * 1024) } } })}\n`);
    const big = await s.reply(null);
    assert.equal(big.error?.code, -32600);
    assert.match(big.error?.message ?? '', /over 256 KB/);
    s.send({ jsonrpc: '2.0', id: 16, method: 'ping' });
    assert.deepEqual((await s.reply(16)).result, {});
  } finally {
    const code = await s.close();
    assert.equal(code, 0, 'the server exits when its input ends');
    for (const line of s.lines) assert.equal((JSON.parse(line) as Msg).jsonrpc, '2.0', `stdout holds only JSON-RPC: ${line.slice(0, 80)}`);
    p.remove();
  }
});

test('mcp: a file an agent wrote by hand is proved, or its wrong line is named', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-mcp-prove-'));
  const root = join(dir, 'app');
  mkdirSync(root);
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'Counter.tsx'), "import { useState } from 'react';\nexport function Counter({ step = 1 }: { step?: number }) {\n  const [count, setCount] = useState(0);\n  return <button type=\"button\" onClick={() => setCount(count + step)}>{count}</button>;\n}\n");
  const vue = (sign: string): string => `<script setup lang="ts">\nimport { ref } from 'vue';\nconst { step = 1 } = defineProps<{ step?: number }>();\nconst count = ref(0);\n</script>\n\n<template>\n  <button type="button" @click="count = count ${sign} step">{{ count }}</button>\n</template>\n`;
  writeFileSync(join(root, 'Right.vue'), vue('+'));
  writeFileSync(join(root, 'Wrong.vue'), vue('-'));
  writeFileSync(join(dir, 'Secret.vue'), vue('+'));
  const s = startServer(root);
  try {
    s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    await s.reply(1);
    s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const prove = async (id: number, candidate: string): Promise<Msg> => {
      s.send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'morph_prove', arguments: { file: 'Counter.tsx', candidates: [candidate] } } });
      return s.reply(id);
    };
    type Proof = { proof: { verdict: string; unproved: { verdict: string; original: { line: number } | null; output: { file: string; line: number } | null }[] } };
    const right = await prove(2, 'Right.vue');
    assert.equal((right.result?.['structuredContent'] as Proof).proof.verdict, 'proved', text(right));
    const wrong = await prove(3, 'Wrong.vue');
    const { proof } = wrong.result?.['structuredContent'] as Proof;
    assert.equal(proof.verdict, 'differs', text(wrong));
    const part = proof.unproved.find((p) => p.verdict === 'differs');
    assert.equal(part?.original?.line, 4);
    assert.deepEqual([part?.output?.file, part?.output?.line], ['Wrong.vue', 8]);
    assert.match(text(await prove(4, '../Secret.vue')), /path-traversal/);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mcp: a Vue file and a .morph file convert too, and a file name that is nearly right is named', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-mcp-any-'));
  const root = join(dir, 'app');
  mkdirSync(root);
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'Step.vue'), `<script setup lang="ts">\nimport { ref } from 'vue';\nconst { step = 1 } = defineProps<{ step?: number }>();\nconst count = ref(0);\n</script>\n\n<template>\n  <button type="button" @click="count += step">{{ count }}</button>\n</template>\n`);
  writeFileSync(join(root, 'Button.tsx'), 'export function Button() { return <button type="button">Go</button>; }\n');
  const saved = await saveMorph(join(root, 'Button.tsx'));
  assert.ok(saved.text);
  writeFileSync(join(root, 'Kept.morph'), saved.text);
  const s = startServer(root);
  try {
    s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    await s.reply(1);
    s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const convert = async (id: number, args: Record<string, unknown>): Promise<Msg> => {
      s.send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'morph_convert', arguments: { typecheck: false, ...args } } });
      return s.reply(id);
    };
    type Out = { framework: string; status: string; targets: { target: string; proof: { verdict: string } | null; files: { path: string; contents?: string }[] }[] };
    const out = (m: Msg): Out => m.result?.['structuredContent'] as Out;

    const vue = await convert(2, { file: 'Step.vue', targets: ['react', 'svelte'] });
    assert.equal(vue.result?.['isError'], false, text(vue));
    assert.deepEqual([out(vue).framework, out(vue).status, out(vue).targets.map((t) => t.target)], ['vue', 'clean', ['react', 'svelte']]);
    for (const t of out(vue).targets) assert.equal(t.proof?.verdict, 'proved', text(vue));
    assert.ok(out(vue).targets[0]?.files.some((f) => /useState/.test(f.contents ?? '')));
    assert.match(text(vue), /parts proved the same as the Vue file/);

    const kept = await convert(3, { file: 'Kept.morph', targets: ['vue'] });
    assert.equal(kept.result?.['isError'], false, text(kept));
    assert.deepEqual([out(kept).status, out(kept).targets[0]?.proof?.verdict], ['clean', 'proved']);

    assert.match(text(await convert(4, { file: 'Button.tsx', targets: ['react'] })), /This component is React already/);
    assert.match(text(await convert(5, { file: 'Buton.tsx' })), /not found: Buton\.tsx\. Did you mean Button\.tsx\?/);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mcp: the agent that calls writes the rule, a wrong one is refused with its reason, and convert uses the one that is kept', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-mcp-learn-'));
  const root = join(dir, 'app');
  mkdirSync(root);
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'Rows.tsx'), 'export function Rows({ list }: { list: string[] }) { let row = <li>{list[0]}</li>; if (list.length > 1) row = <b title="secret">{row}</b>; return <ul>{row}</ul>; }\n');
  writeFileSync(join(root, 'Fine.tsx'), 'export const Fine = () => <p>fine</p>;\n');
  writeFileSync(join(dir, 'Outside.tsx'), 'export const Outside = () => <p>no</p>;\n');
  const s = startServer(root);
  let id = 1;
  const call = async (name: string, args: Record<string, unknown>): Promise<Msg> => {
    s.send({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
    return s.reply(id);
  };
  const data = (m: Msg): Record<string, unknown> => m.result?.['structuredContent'] as Record<string, unknown>;
  const status = async (): Promise<unknown> => data(await call('morph_convert', { file: 'Rows.tsx', targets: ['vue'], typecheck: false }))['status'];
  try {
    s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    await s.reply(1);
    s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(await status(), 'unsupported');
    const asked = await call('morph_learn', { file: 'Rows.tsx' });
    assert.equal(data(asked)['refused'], true, text(asked));
    assert.match(text(asked), /A rule is one JSON object[\s\S]*if \(name\d\.length > 1\) name\d = <b[\s\S]*call morph_learn again/);
    assert.doesNotMatch(text(asked), /secret/);
    // the same rule with the two branches the other way round: it has the shape of a rule, and is not the same
    const wrong = { ...WRAPPED, name: 'wrapped-other-way', to: 'const inside = $inner; const $x = $test ? inside : $wrapped(inside);' };
    const no = await call('morph_learn', { file: 'Rows.tsx', rule: wrong });
    assert.equal(data(no)['kept'], false, text(no));
    assert.match(text(no), /^Not kept: ./);
    assert.equal(existsSync(join(root, '.morph')), false);
    const yes = await call('morph_learn', { file: 'Rows.tsx', rule: WRAPPED });
    assert.deepEqual([data(yes)['kept'], data(yes)['path']], [true, '.morph/rules/wrapped-if.json'], text(yes));
    assert.equal(await status(), 'clean');
    assert.deepEqual(data(await call('morph_learn', { file: 'Fine.tsx' })), { refused: false });
    assert.match(text(await call('morph_learn', { file: '../Outside.tsx', rule: WRAPPED })), /path-traversal/);
    assert.equal((await call('morph_learn', { file: 'Rows.tsx', rule: 'x' })).error?.code, -32602);
    // a rule somebody made wrong by hand is not used, and the answer says so
    writeFileSync(join(root, '.morph/rules/wrapped-if.json'), JSON.stringify(wrong));
    const after = await call('morph_convert', { file: 'Rows.tsx', targets: ['vue'], typecheck: false });
    assert.equal(data(after)['status'], 'unsupported');
    assert.match(text(after), /rule-not-used \.morph\/rules\/wrapped-if\.json/);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('mcp (2026-07-28 opening): server/discover and tools/list with _meta, resultType and caching hints; version and capability checks', { timeout: 300_000 }, async () => {
  const p = project();
  const s = startServer(p.root);
  try {
    s.send({ jsonrpc: '2.0', id: 'd', method: 'server/discover', params: { _meta: MODERN } });
    const d = await s.reply('d');
    assert.equal(d.result?.['resultType'], 'complete');
    assert.deepEqual(d.result?.['supportedVersions'], ['2026-07-28']);
    assert.deepEqual(d.result?.['capabilities'], { tools: {} });
    assert.equal(typeof d.result?.['ttlMs'], 'number');
    assert.equal(d.result?.['cacheScope'], 'public');
    assert.deepEqual((d.result?.['_meta'] as Record<string, unknown>)['io.modelcontextprotocol/serverInfo'], { name: 'antheo-morph', version: (JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { version: string }).version });

    s.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: MODERN } });
    const list = await s.reply(1);
    assert.equal(list.result?.['resultType'], 'complete');
    assert.equal(list.result?.['cacheScope'], 'public');
    assert.equal((list.result?.['tools'] as unknown[]).length, 5);

    s.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { _meta: MODERN, name: 'morph_convert', arguments: { file: 'Button.tsx', targets: ['svelte'], typecheck: false } } });
    const call = await s.reply(2);
    assert.equal(call.result?.['resultType'], 'complete');
    assert.equal(call.result?.['isError'], false, text(call));

    s.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { _meta: MODERN, name: 'morph_convert', arguments: { file: '../Outside.tsx' } } });
    assert.equal((await s.reply(3)).result?.['isError'], true);

    s.send({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: { _meta: { ...MODERN, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } });
    const v = await s.reply(4);
    assert.equal(v.error?.code, -32022);
    assert.deepEqual(v.error?.data, { supported: ['2026-07-28', '2025-11-25'], requested: '2099-01-01' });
    s.send({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } });
    assert.equal((await s.reply(5)).error?.code, -32602);
    // no handshake happened and this request has no _meta: refused
    s.send({ jsonrpc: '2.0', id: 6, method: 'tools/list' });
    assert.equal((await s.reply(6)).error?.code, -32602);
  } finally {
    const code = await s.close();
    assert.equal(code, 0);
    for (const line of s.lines) assert.equal((JSON.parse(line) as Msg).jsonrpc, '2.0');
    p.remove();
  }
});

test('mcp: a file inside the root cannot import a file outside it, even when its project folder is above the root', { timeout: 300_000 }, async () => {
  const p = project();
  // the server serves root/inner; the nearest tsconfig.json of inner/Leak.tsx is root's, which is outside what is
  // served, and root/Sibling.tsx is inside that project folder but outside the served root
  const inner = join(p.root, 'inner');
  mkdirSync(inner);
  writeFileSync(join(p.root, 'Sibling.tsx'), 'export function Sibling() { return <p>secret</p>; }\n');
  writeFileSync(join(inner, 'Leak.tsx'), "import { Sibling } from '../Sibling';\nexport function Leak() { return <div><Sibling /></div>; }\n");
  const s = startServer(inner);
  try {
    s.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { _meta: MODERN, name: 'morph_convert', arguments: { file: 'Leak.tsx', targets: ['vue'], typecheck: false } } });
    const r = await s.reply(1);
    assert.doesNotMatch(JSON.stringify(r), /secret/, 'the outside file was not read into the output');
    const structured = r.result?.['structuredContent'] as { status: string } | undefined;
    assert.ok(r.result?.['isError'] === true || structured?.status === 'unsupported', text(r));
  } finally {
    assert.equal(await s.close(), 0);
    p.remove();
  }
});

test('mcp refuses a --root that is not a folder, and flags that are not its own', async () => {
  const r = spawn(process.execPath, [CLI, 'mcp', '--root', join(tmpdir(), 'morph-no-such-folder-va')], { stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  let out = '';
  r.stderr.on('data', (c: Buffer) => (err += c.toString()));
  r.stdout.on('data', (c: Buffer) => (out += c.toString()));
  const code = await new Promise<number | null>((done) => r.once('exit', done));
  assert.equal(code, 1);
  assert.match(err, /--root is not a folder/);
  assert.equal(out, '');
  const t = spawn(process.execPath, [CLI, 'mcp', '--target', 'vue'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let terr = '';
  t.stderr.on('data', (c: Buffer) => (terr += c.toString()));
  assert.equal(await new Promise<number | null>((done) => t.once('exit', done)), 1);
  assert.match(terr, /--target applies to [\w, ]*, not mcp/);
});

test('mcp caps the calls that run at once: one over the cap is answered at once with a tool error', { timeout: 120_000 }, async () => {
  const p = project();
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: string[] = [];
  output.setEncoding('utf8');
  let buffer = '';
  output.on('data', (c: string) => {
    buffer += c;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      lines.push(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  });
  const logs: string[] = [];
  const served = runMcpServer({ root: p.root, input, output, log: (l) => logs.push(l), maxConcurrent: 1 });
  try {
    const call = (id: number): string => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { _meta: MODERN, name: 'morph_convert', arguments: { file: 'Button.tsx', targets: ['vue'], typecheck: false } } });
    // both lines arrive together: the second is read while the first runs
    input.write(`${call(1)}\n${call(2)}\n`);
    input.end();
    await served;
    const replies = lines.map((l) => JSON.parse(l) as Msg);
    const byId = (id: number): Msg | undefined => replies.find((m) => m.id === id);
    assert.equal(byId(1)?.result?.['isError'], false);
    assert.equal(byId(2)?.result?.['isError'], true);
    assert.match(text(byId(2) as Msg), /already running 1 call \(at most 1\)/);
  } finally {
    p.remove();
  }
});
