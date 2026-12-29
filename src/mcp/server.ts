import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { ANY_TARGETS } from '../cli/any.js';
import { TARGETS } from '../types.js';
import { MorphError, errorMessage } from '../utils/errors.js';
import { packageVersion } from '../utils/version.js';
import { envSecrets, redact } from '../ai/provider.js';
import { STATES, WEB, isObject, type Json, type JsonObject, type ToolName } from './common.js';
import { ToolThread } from './tool-thread.js';

/**
 * `antheo-morph mcp` (v0.3 Milestone A): a small Model Context Protocol server on stdio with five tools, morph_convert,
 * morph_prove, morph_verify, morph_gate and morph_learn, which call morph's own functions and nothing else (no shell, no other program, no
 * network; verify and gate start the sandboxed headless Chrome morph always uses).
 *
 * Protocol facts (notes v03/web-facts.md, read 4 Dec 2026 from modelcontextprotocol.io):
 * - stdio: one JSON-RPC 2.0 message per line, UTF-8, no embedded newline; nothing but protocol messages on stdout
 *   (every log goes to stderr); exit when stdin ends.
 * - two eras, both served ("dual-era", which the spec allows): the current revision 2026-07-28 has no handshake: every
 *   request carries `params._meta["io.modelcontextprotocol/protocolVersion"]` and `.../clientCapabilities`, results carry
 *   `resultType`, and `server/discover` is mandatory. The previous revision 2025-11-25 opens with `initialize` and
 *   `notifications/initialized` and has `ping`. An unsupported modern version gets -32022 with `supported`/`requested`.
 * - NOT CONFIRMED there: which real clients still open with `initialize` today (so both are served); and the exact
 *   behaviour a modern client expects for a 2025-era version number in `_meta` (refused here with -32022, which names
 *   the versions served, so a mismatch fails loudly rather than silently).
 */

export const MODERN_VERSION = '2026-07-28';
export const LEGACY_VERSION = '2025-11-25';
export const SUPPORTED_VERSIONS = [MODERN_VERSION, LEGACY_VERSION] as const;
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPS = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';

let serverInfo: { name: string; version: string } | null = null;
const SERVER_INFO = (): { name: string; version: string } => (serverInfo ??= { name: 'antheo-morph', version: packageVersion() });
const INSTRUCTIONS =
  'morph converts a React component file to Vue 3, Svelte 5, Angular or React Native (morph_convert), compares a file you wrote with its original part by part, without a browser, and names the line of each part that is not the same (morph_prove), compares the output with the React original in a headless browser (morph_verify), and runs the four gates on a candidate file you wrote (morph_gate: compiler, strict type check, browser match of 99% in every state and step, unmount check). When morph_convert says unsupported, morph_learn gives you the smallest piece it refuses; you write a rule for it, and morph keeps the rule only when it is proved. Paths are relative to the server root. Never weaken or skip a gate: report the gate that fails. A part morph_prove calls open is not proved.';

/** The largest message read (one line); a longer one is refused with a JSON-RPC error and discarded. */
export const MAX_MESSAGE_BYTES = 256 * 1024;
/** At most this many tool calls run at once; another is answered at once with a tool error. */
export const MAX_CONCURRENT_CALLS = 2;
const MAX_PROPS_BYTES = 64 * 1024;
const MAX_RULE_BYTES = 32 * 1024;
const MAX_PATH = 1024;

type Id = string | number;

// ---------- the five tools: one field list per tool gives both its JSON schema and its own validation ----------

type Field =
  | { kind: 'path'; description: string; required?: boolean }
  | { kind: 'string'; description: string; max: number; pattern?: RegExp; required?: boolean }
  | { kind: 'boolean'; description: string }
  | { kind: 'enum'; description: string; values: readonly string[]; required?: boolean }
  | { kind: 'enumList'; description: string; values: readonly string[] }
  | { kind: 'pathList'; description: string; min: number; max: number; required?: boolean }
  | { kind: 'object'; description: string; maxBytes: number };

interface ToolSpec {
  name: ToolName;
  title: string;
  description: string;
  fields: Record<string, Field>;
  readOnly: boolean;
}

const EXPORT_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const render = {
  exportName: { kind: 'string', description: 'The named export to render (default: the default export, else the first exported component).', max: 128, pattern: EXPORT_NAME },
  props: { kind: 'object', description: 'Props to render with (JSON object, at most 64 KB).', maxBytes: MAX_PROPS_BYTES },
  states: { kind: 'enumList', description: 'States to compare (default: idle, hover, active).', values: STATES },
  steps: { kind: 'path', description: 'A steps JSON file (scripted user actions) inside the root.' },
  autoSteps: { kind: 'boolean', description: 'Without steps: discover a script on the React page and compare it in the target.' },
} as const satisfies Record<string, Field>;

export const TOOLS: readonly ToolSpec[] = [
  {
    name: 'morph_convert',
    title: 'Convert a component',
    description: 'Compiles a component file (and the local files it imports) to Vue 3, Svelte 5, Angular, React Native or React. The file is React, Vue, Svelte, Angular or a saved .morph file; which one is read from the file itself. Returns each target\'s status (clean, partial, unsupported), its diagnostics, its files and how much of it is proved the same as the original. With `out`, also writes the files under out/<target>/ inside the root.',
    fields: {
      file: { kind: 'path', description: 'The component file, inside the root.', required: true },
      targets: { kind: 'enumList', description: 'Targets (default: react, vue and svelte, without the one the file is written in).', values: ANY_TARGETS },
      out: { kind: 'path', description: 'A folder inside the root to write the output to.' },
      typecheck: { kind: 'boolean', description: 'Run the strict type check of Vue, Svelte and React Native output (default true). React Native output is never clean without it.' },
    },
    readOnly: false,
  },
  {
    name: 'morph_prove',
    title: 'Prove a file does the same as its original',
    description: 'Compares files you wrote with the component they stand for, part by part and with no browser: every state, handler, effect and piece of markup. Each part is proved the same, differs (with the case and both lines) or open (not decided, never counted as proved). Use it after every edit of a hand-written conversion; morph_verify then compares the pixels.',
    fields: {
      file: { kind: 'path', description: 'The original component (React, Vue or Svelte), inside the root.', required: true },
      candidates: { kind: 'pathList', description: 'The files that stand for it in another framework, inside the root. The local files they import are read too.', min: 1, max: 16, required: true },
      framework: { kind: 'enum', description: 'What the candidates are written in, when their names and imports do not tell.', values: ['react', ...TARGETS] },
    },
    readOnly: true,
  },
  {
    name: 'morph_verify',
    title: 'Verify against React in a browser',
    description: 'Renders the React original and the compiler\'s output in a sandboxed headless Chrome and compares them pixel by pixel in each state (and each step), optionally with the unmount leak check.',
    fields: {
      file: { kind: 'path', description: 'The React component file, inside the root.', required: true },
      targets: { kind: 'enumList', description: 'Web targets (default: vue, svelte).', values: WEB },
      ...render,
      unmount: { kind: 'boolean', description: 'Also unmount and report what is left running that React does not leave.' },
    },
    readOnly: true,
  },
  {
    name: 'morph_gate',
    title: 'Run the four gates on a candidate',
    description: 'Runs the four gates on candidate files you wrote for one web target: the target\'s real compiler (and no "not converted" mark), the strict type check, the browser harness against the React original (99% in every state and step, no DOM fact that differs, no page error) and the unmount check. passed is true only when all four pass; otherwise failedGate and reason name the first that failed.',
    fields: {
      file: { kind: 'path', description: 'The React original, inside the root.', required: true },
      candidates: { kind: 'pathList', description: 'The candidate files, inside the root; each replaces the output file with the same name.', min: 1, max: 16, required: true },
      target: { kind: 'enum', description: 'The web target the candidates are written for.', values: WEB, required: true },
      ...render,
    },
    readOnly: true,
  },
  {
    name: 'morph_learn',
    title: 'Teach morph what it refuses',
    description: 'For a React file morph_convert calls unsupported. Call it with the file alone: it returns the smallest piece that is refused and how a rule is written. Then write the rule yourself and call it again with `rule`. The rule is kept, in .morph/rules, only when both its sides are proved the same for any code it may stand for and the file converts with it; otherwise the answer says why, and you may correct it, at most three times. morph_convert uses kept rules from then on. No model is called.',
    fields: {
      file: { kind: 'path', description: 'The React file that is refused, inside the root.', required: true },
      targets: { kind: 'enumList', description: 'The targets it has to convert to (default: vue, svelte).', values: TARGETS },
      rule: { kind: 'object', description: 'The rule you wrote, as the first answer describes it (JSON object, at most 32 KB).', maxBytes: MAX_RULE_BYTES },
    },
    readOnly: false,
  },
];

function schemaOf(spec: ToolSpec): JsonObject {
  const properties: JsonObject = {};
  const required: string[] = [];
  for (const [name, f] of Object.entries(spec.fields)) {
    if ('required' in f && f.required) required.push(name);
    if (f.kind === 'path') properties[name] = { type: 'string', minLength: 1, maxLength: MAX_PATH, description: f.description };
    else if (f.kind === 'string') properties[name] = { type: 'string', minLength: 1, maxLength: f.max, ...(f.pattern ? { pattern: f.pattern.source } : {}), description: f.description };
    else if (f.kind === 'boolean') properties[name] = { type: 'boolean', description: f.description };
    else if (f.kind === 'enum') properties[name] = { type: 'string', enum: [...f.values], description: f.description };
    else if (f.kind === 'enumList') properties[name] = { type: 'array', items: { type: 'string', enum: [...f.values] }, minItems: 1, maxItems: f.values.length, uniqueItems: true, description: f.description };
    else if (f.kind === 'pathList') properties[name] = { type: 'array', items: { type: 'string', minLength: 1, maxLength: MAX_PATH }, minItems: f.min, maxItems: f.max, uniqueItems: true, description: f.description };
    else properties[name] = { type: 'object', description: f.description };
  }
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties, required, additionalProperties: false };
}

/** Checks every argument against the tool's fields (types, lengths, enums, no unknown key); throws a protocol error. */
function validate(spec: ToolSpec, args: JsonObject): void {
  const bad = (msg: string): never => {
    throw new RpcError(-32602, `${spec.name}: ${msg}`);
  };
  // own keys only: "constructor" or "__proto__" is an unknown argument, not one inherited from Object
  for (const key of Object.keys(args)) if (!Object.hasOwn(spec.fields, key)) bad(`unknown argument "${key.slice(0, 64)}"`);
  for (const [name, f] of Object.entries(spec.fields)) {
    const v = args[name];
    if (v === undefined) {
      if ('required' in f && f.required) bad(`"${name}" is required`);
      continue;
    }
    if (f.kind === 'path' || f.kind === 'string') {
      const max = f.kind === 'path' ? MAX_PATH : f.max;
      if (typeof v !== 'string' || !v.length || v.length > max) bad(`"${name}" must be a string of 1 to ${max} characters`);
      if (typeof v === 'string' && (v.includes('\u0000') || (f.kind === 'string' && f.pattern && !f.pattern.test(v)))) bad(`"${name}" is not valid`);
    } else if (f.kind === 'boolean') {
      if (typeof v !== 'boolean') bad(`"${name}" must be true or false`);
    } else if (f.kind === 'enum') {
      if (typeof v !== 'string' || !f.values.includes(v)) bad(`"${name}" must be one of ${f.values.join(', ')}`);
    } else if (f.kind === 'enumList') {
      if (!Array.isArray(v) || !v.length || v.length > f.values.length || v.some((x) => typeof x !== 'string' || !f.values.includes(x)) || new Set(v).size !== v.length) bad(`"${name}" must be a list of distinct values from ${f.values.join(', ')}`);
    } else if (f.kind === 'pathList') {
      if (!Array.isArray(v) || v.length < f.min || v.length > f.max || v.some((x) => typeof x !== 'string' || !x.length || x.length > MAX_PATH || x.includes('\u0000')) || new Set(v).size !== v.length) bad(`"${name}" must be a list of ${f.min} to ${f.max} distinct paths`);
    } else if (!isObject(v) || Buffer.byteLength(JSON.stringify(v), 'utf8') > f.maxBytes) bad(`"${name}" must be a JSON object of at most ${f.maxBytes / 1024} KB`);
  }
}

class RpcError extends Error {
  readonly code: number;
  readonly data: Json | undefined;
  constructor(code: number, message: string, data?: Json) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

// ---------- the server ----------

export interface McpServerOptions {
  /** every path argument must resolve inside it (default: the working directory) */
  root?: string;
  input?: Readable;
  output?: Writable;
  /** where logs go (default: stderr) */
  log?: (line: string) => void;
  /** at most this many tool calls at once (default and upper bound: MAX_CONCURRENT_CALLS) */
  maxConcurrent?: number;
  /** how long the tools' thread is kept with no call running, ms (default: 5 minutes) */
  idleMs?: number;
}

/**
 * Serves MCP on stdio until the input ends, then waits for the calls in flight. The tools run in a thread of their own
 * (tool-thread.ts), so a message is read while a component compiles: a ping is answered, and a call the client cancels
 * is stopped, its browser closed and its place free. stdout carries protocol messages only:
 * console output is sent to stderr while the server runs.
 */
export async function runMcpServer(options: McpServerOptions = {}): Promise<void> {
  const root = resolve(options.root ?? process.cwd());
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new MorphError('not-found', `--root is not a folder: ${options.root ?? root}`);
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const log = options.log ?? ((line: string) => process.stderr.write(`antheo-morph mcp: ${line}\n`));
  const secrets = envSecrets();
  const maxConcurrent = Math.max(1, Math.min(options.maxConcurrent ?? MAX_CONCURRENT_CALLS, MAX_CONCURRENT_CALLS));
  // stdout is the protocol's: while the server runs, anything else that writes to stdout (process.stdout.write, or
  // console.log and its kin) is sent to stderr, and only `send` writes to the real stdout
  const stdoutWrite = process.stdout.write;
  const write: (text: string) => void = output === process.stdout ? (text) => stdoutWrite.call(process.stdout, text) : (text) => output.write(text);
  if (output === process.stdout) process.stdout.write = process.stderr.write.bind(process.stderr);
  const send = (msg: JsonObject): void => {
    write(`${JSON.stringify(msg)}\n`);
  };
  const error = (id: Id | null, code: number, message: string, data?: Json): void => send({ jsonrpc: '2.0', id, error: { code, message: redact(message, secrets), ...(data !== undefined ? { data } : {}) } });

  const saved = { log: console.log, info: console.info, debug: console.debug };
  const toStderr = (...parts: unknown[]): void => log(parts.map((p) => (typeof p === 'string' ? p : String(p))).join(' '));
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;

  let initialized = false;
  let running = 0;
  const inFlight = new Set<Promise<void>>();
  // the tool calls running now, each with what stops it (no reply is sent for one the client cancelled)
  const active = new Map<Id, AbortController>();
  const tools = new ToolThread({ root, log, ...(options.idleMs !== undefined ? { idleMs: options.idleMs } : {}) });

  const modernResult = (result: JsonObject): JsonObject => ({ ...result, resultType: 'complete', _meta: { [META_SERVER]: SERVER_INFO() } });

  const toolsList = (modern: boolean): JsonObject => {
    const tools: Json[] = TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: schemaOf(t), annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: true, openWorldHint: false } }));
    return modern ? modernResult({ tools, ttlMs: 3_600_000, cacheScope: 'public' }) : { tools };
  };

  const callTool = async (id: Id, params: JsonObject, modern: boolean): Promise<void> => {
    const name = params['name'];
    if (typeof name !== 'string') throw new RpcError(-32602, 'tools/call needs a tool name.');
    const spec = TOOLS.find((t) => t.name === name);
    if (!spec) throw new RpcError(-32602, `Unknown tool: ${name.slice(0, 128)}`);
    const args = params['arguments'] ?? {};
    if (!isObject(args)) throw new RpcError(-32602, `${spec.name}: arguments must be a JSON object.`);
    validate(spec, args);
    const reply = (result: JsonObject): void => send({ jsonrpc: '2.0', id, result: modern ? modernResult(result) : result });
    if (running >= maxConcurrent) {
      reply({ content: [{ type: 'text', text: `The server is already running ${running} call${running === 1 ? '' : 's'} (at most ${maxConcurrent}); call again when one has finished.` }], isError: true });
      return;
    }
    running++;
    const call = new AbortController();
    active.set(id, call);
    try {
      const out = await tools.run(spec.name, args, call.signal);
      if (!call.signal.aborted) reply({ content: [{ type: 'text', text: out.text }], structuredContent: out.structured, isError: false });
    } catch (e) {
      if (call.signal.aborted) return;
      // a tool that ran and failed (a path outside the root, a missing file, a compile that threw) is a tool result
      const code = e instanceof MorphError ? `${e.code}: ` : '';
      reply({ content: [{ type: 'text', text: redact(`${code}${errorMessage(e)}`, secrets) }], isError: true });
      if (!(e instanceof MorphError)) log(`${spec.name} failed: ${redact(errorMessage(e), secrets)}`);
    } finally {
      running--;
      if (active.get(id) === call) active.delete(id);
    }
  };

  const handle = async (msg: JsonObject): Promise<void> => {
    const hasId = 'id' in msg;
    const rawId = msg['id'];
    if (hasId && !(typeof rawId === 'string' || (typeof rawId === 'number' && Number.isInteger(rawId)))) return error(null, -32600, 'Invalid request: id must be a string or an integer.');
    const id: Id | null = hasId && (typeof rawId === 'string' || typeof rawId === 'number') ? rawId : null;
    const method = msg['method'];
    if (typeof method !== 'string') {
      // a response from the client (this server sends no requests): nothing to answer
      if ('result' in msg || 'error' in msg) return;
      return error(id, -32600, 'Invalid request: no method.');
    }
    const rawParams = msg['params'];
    if (rawParams !== undefined && !isObject(rawParams)) return id === null ? undefined : error(id, -32602, 'params must be an object.');
    const params: JsonObject = rawParams ?? {};
    if (id === null) {
      // notifications: never answered
      if (method === 'notifications/initialized') initialized = true;
      else if (method === 'notifications/cancelled') {
        const req = params['requestId'];
        if (typeof req === 'string' || typeof req === 'number') active.get(req)?.abort(new MorphError('cancelled', 'The call was cancelled.'));
      }
      return;
    }
    const meta = params['_meta'];
    const modern = isObject(meta) && META_VERSION in meta;
    try {
      if (method === 'initialize') {
        const requested = params['protocolVersion'];
        if (typeof requested !== 'string') throw new RpcError(-32602, 'initialize needs a protocolVersion.');
        initialized = true;
        // the 2025-era opening: the version asked for when served, else the 2025-era version served (the client decides)
        send({ jsonrpc: '2.0', id, result: { protocolVersion: LEGACY_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO(), instructions: INSTRUCTIONS } });
        return;
      }
      if (method === 'ping') {
        send({ jsonrpc: '2.0', id, result: modern ? modernResult({}) : {} });
        return;
      }
      if (modern) {
        const version = meta[META_VERSION];
        if (typeof version !== 'string') throw new RpcError(-32602, `params._meta["${META_VERSION}"] must be a string.`);
        if (version !== MODERN_VERSION) throw new RpcError(-32022, 'Unsupported protocol version', { supported: [...SUPPORTED_VERSIONS], requested: version.slice(0, 64) });
        if (!isObject(meta[META_CAPS])) throw new RpcError(-32602, `params._meta["${META_CAPS}"] is required (an object, may be empty).`);
      } else if (!initialized) {
        throw new RpcError(-32602, `Send initialize first (protocol ${LEGACY_VERSION}), or put "${META_VERSION}": "${MODERN_VERSION}" and "${META_CAPS}" in params._meta (protocol ${MODERN_VERSION}).`);
      }
      if (method === 'server/discover') {
        if (!modern) throw new RpcError(-32602, `server/discover needs params._meta with "${META_VERSION}".`);
        send({ jsonrpc: '2.0', id, result: modernResult({ supportedVersions: [MODERN_VERSION], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ttlMs: 3_600_000, cacheScope: 'public' }) });
        return;
      }
      if (method === 'tools/list') {
        send({ jsonrpc: '2.0', id, result: toolsList(modern) });
        return;
      }
      if (method === 'tools/call') return await callTool(id, params, modern);
      throw new RpcError(-32601, `Method not found: ${method.slice(0, 128)}`);
    } catch (e) {
      if (e instanceof RpcError) return error(id, e.code, e.message, e.data);
      log(`internal error in ${method.slice(0, 64)}: ${redact(errorMessage(e), secrets)}`);
      return error(id, -32603, 'Internal error.');
    }
  };

  const onLine = (line: string): void => {
    const text = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (!text.trim()) return;
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      error(null, -32700, 'Parse error: each line must hold one JSON-RPC message.');
      return;
    }
    if (Array.isArray(msg)) return error(null, -32600, 'Invalid request: batches are not supported; send one message per line.');
    if (!isObject(msg as Json) || (msg as JsonObject)['jsonrpc'] !== '2.0') return error(null, -32600, 'Invalid request: not a JSON-RPC 2.0 message.');
    const p = handle(msg as JsonObject).catch((e: unknown) => log(`unhandled: ${redact(errorMessage(e), secrets)}`));
    inFlight.add(p);
    void p.finally(() => inFlight.delete(p));
  };

  log(`serving ${root} (MCP ${MODERN_VERSION} and ${LEGACY_VERSION}, stdio)`);
  try {
    await new Promise<void>((done, fail) => {
      let pending: Buffer[] = [];
      let pendingBytes = 0;
      let oversized = false;
      input.on('data', (chunk: Buffer | string) => {
        let buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        for (;;) {
          const nl = buf.indexOf(0x0a);
          const part = nl === -1 ? buf : buf.subarray(0, nl);
          if (!oversized) {
            pendingBytes += part.length;
            if (pendingBytes > MAX_MESSAGE_BYTES) {
              oversized = true;
              pending = [];
            } else pending.push(part);
          }
          if (nl === -1) break;
          if (oversized) error(null, -32600, `Invalid request: a message is over ${MAX_MESSAGE_BYTES / 1024} KB.`);
          else onLine(Buffer.concat(pending).toString('utf8'));
          pending = [];
          pendingBytes = 0;
          oversized = false;
          buf = buf.subarray(nl + 1);
        }
      });
      input.on('end', () => {
        if (!oversized && pending.length) onLine(Buffer.concat(pending).toString('utf8'));
        done();
      });
      input.on('error', fail);
    });
    await Promise.all([...inFlight]);
  } finally {
    await tools.close();
    if (output === process.stdout) process.stdout.write = stdoutWrite;
    console.log = saved.log;
    console.info = saved.info;
    console.debug = saved.debug;
  }
}
