import { onAbort } from '../utils/abort.js';
import { MorphError } from '../utils/errors.js';
// the CLI providers (v0.3 Milestone A)
import { CLI_PROVIDERS, completeCli, isCliProvider, type CliExecutable, type CliProviderName } from './cli-provider.js';

export type { CliExecutable, CliProviderName } from './cli-provider.js';
/** Providers reached over HTTPS with an API key (ollama: a local server, no key). */
export const HTTP_PROVIDERS = ['anthropic', 'openai', 'ollama', 'gemini', 'openrouter', 'xai'] as const;
export type HttpProviderName = (typeof HTTP_PROVIDERS)[number];
/** every provider: the HTTPS ones, then the user's own installed official CLIs (personal local use) */
export const PROVIDERS = [...HTTP_PROVIDERS, ...CLI_PROVIDERS] as const;
export type ProviderName = HttpProviderName | CliProviderName;

/** A provider name from user input, or a MorphError naming the ones that exist (a typo never falls through to another). */
export function providerName(value: string): ProviderName {
  const found = PROVIDERS.find((p): p is ProviderName => p === value);
  if (!found) throw new MorphError('ai-provider', `Unknown provider "${value}" (expected ${PROVIDERS.join(', ')}).`);
  return found;
}

export interface ProviderOptions {
  provider: ProviderName;
  /**
   * default: claude-opus-5-5 for anthropic, gemini-4-hydrogen for gemini, grok-4.7 for xai, the CLI's own default for a
   * CLI provider; required for openai, ollama and openrouter
   */
  model?: string;
  /**
   * default: ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY / XAI_API_KEY from the environment; ollama and
   * the CLI providers need none (a CLI uses its own sign-in, which morph never reads)
   */
  apiKey?: string;
  /** default: the provider's public endpoint (ollama: http://127.0.0.1:11434) */
  baseUrl?: string;
  /** for tests: a stand-in for fetch */
  fetchImpl?: typeof fetch;
  /** for tests only (programmatic, never a flag): the program run in place of a CLI provider's vendor CLI */
  executable?: CliExecutable;
  timeoutMs?: number;
  /** ends the request (or the CLI): it rejects with the signal's reason */
  signal?: AbortSignal;
}

const ENV_KEYS: Record<HttpProviderName, string | null> = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', ollama: null, gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY', xai: 'XAI_API_KEY' };

/** every API key in the environment that a provider reads, redacted from anything morph prints. */
export function envSecrets(): (string | undefined)[] {
  return Object.values(ENV_KEYS).map((name) => (name ? process.env[name] : undefined));
}

/** Replaces every secret (and anything shaped like an API key or bearer token) in a message. */
export function redact(text: string, secrets: (string | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join('[redacted]');
  return out
    .replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, '[redacted]')
    // xAI API keys
    .replace(/xai-[A-Za-z0-9_-]{16,}/g, '[redacted]')
    // Google API keys (Gemini) and their header
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, '[redacted]')
    .replace(/(Bearer|x-api-key[":\s]+|x-goog-api-key[":\s]+)\s*[A-Za-z0-9._-]{12,}/gi, '$1 [redacted]');
}

// keyed by the HTTPS provider (the CLI providers have no key)
function keyFor(provider: HttpProviderName, opts: ProviderOptions): string | undefined {
  const env = ENV_KEYS[provider];
  return opts.apiKey ?? (env ? process.env[env] : undefined);
}

/** a model id that goes into a URL path (gemini): letters, digits and . _ - only. */
const URL_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** One completion over raw fetch (no LLM SDK); errors never carry the key. */
export async function complete(opts: ProviderOptions, system: string, user: string): Promise<string> {
  // API callers can pass any string at runtime: check before choosing an endpoint
  const provider = providerName(opts.provider);
  // the user's own installed official CLI, run as a separate program (src/ai/cli-provider.ts)
  if (isCliProvider(provider)) {
    const secrets = [opts.apiKey, ...envSecrets()];
    return completeCli({ provider, ...(opts.model ? { model: opts.model } : {}), ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}), ...(opts.executable ? { executable: opts.executable } : {}), ...(opts.signal ? { signal: opts.signal } : {}), redact: (t) => redact(t, secrets) }, system, user);
  }
  const doFetch = opts.fetchImpl ?? fetch;
  const key = keyFor(provider, opts);
  if (provider !== 'ollama' && !key) throw new MorphError('ai-no-key', `No API key for ${provider}: set ${ENV_KEYS[provider] ?? 'apiKey'}.`);
  if (provider !== 'anthropic' && provider !== 'gemini' && provider !== 'xai' && !opts.model) throw new MorphError('ai-no-model', `--model is required for ${provider}.`);
  // one signal for the request and the reading of its answer: the time limit, or the caller's stop
  const stop = new AbortController();
  const { signal } = stop;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  let url: string;
  let init: RequestInit;
  if (opts.provider === 'anthropic') {
    url = `${opts.baseUrl ?? 'https://api.anthropic.com'}/v1/messages`;
    init = {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
      // a policy decline is re-run on a fallback model inside the same call
      body: JSON.stringify({ model: opts.model ?? 'claude-opus-5-5', max_tokens: 16000, system, messages: [{ role: 'user', content: user }], fallbacks: 'default' }),
    };
  } else if (provider === 'gemini') {
    // Gemini API generateContent; the key goes in the x-goog-api-key header, never in the URL
    const model = opts.model ?? 'gemini-4-hydrogen';
    if (!URL_MODEL.test(model)) throw new MorphError('ai-no-model', `"${model}" is not a Gemini model id (letters, digits, . _ -).`);
    url = `${opts.baseUrl ?? 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    init = {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key ?? '' },
      body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { maxOutputTokens: 16000 } }),
    };
  } else if (provider === 'openrouter') {
    // OpenRouter chat completions; Bearer key in the header
    url = `${opts.baseUrl ?? 'https://openrouter.ai'}/api/v1/chat/completions`;
    init = {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key ?? ''}`, 'X-OpenRouter-Title': 'antheo-morph' },
      body: JSON.stringify({ model: opts.model, max_tokens: 16000, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    };
  } else if (provider === 'xai') {
    // xAI (Grok) chat completions, the OpenAI-compatible endpoint; Bearer key in the header; the system prompt is a message
    url = `${opts.baseUrl ?? 'https://api.x.ai'}/v1/chat/completions`;
    init = {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key ?? ''}` },
      body: JSON.stringify({ model: opts.model ?? 'grok-4.7', max_completion_tokens: 16000, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    };
  } else if (opts.provider === 'openai') {
    url = `${opts.baseUrl ?? 'https://api.openai.com'}/v1/chat/completions`;
    init = { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${key ?? ''}` }, body: JSON.stringify({ model: opts.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) };
  } else {
    url = `${opts.baseUrl ?? 'http://127.0.0.1:11434'}/api/chat`;
    init = { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: opts.model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) };
  }
  let res: Response;
  let text: string;
  const timer = setTimeout(() => stop.abort(new Error(`no answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
  const release = onAbort(opts.signal, (reason) => stop.abort(reason));
  try {
    signal.throwIfAborted();
    res = await doFetch(url, init);
    text = await res.text();
  } catch (error) {
    opts.signal?.throwIfAborted();
    throw new MorphError('ai-network', redact(`${opts.provider} request failed: ${error instanceof Error ? error.message : String(error)}`, [key, ...envSecrets()]));
  } finally {
    clearTimeout(timer);
    release();
  }
  if (!res.ok) throw new MorphError('ai-http', redact(`${opts.provider} returned ${res.status}: ${text.slice(0, 300)}`, [key, ...envSecrets()]));
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new MorphError('ai-response', `${opts.provider} returned a response that is not JSON.`);
  }
  if (opts.provider === 'anthropic') {
    const msg = body as { stop_reason?: string; content?: { type: string; text?: string }[] };
    if (msg.stop_reason === 'refusal') throw new MorphError('ai-refusal', 'The model declined the request.');
    return (msg.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
  }
  if (provider === 'gemini') return geminiText(body);
  if (provider === 'openrouter') return openRouterText(body, key);
  if (provider === 'xai') return xaiText(body);
  if (opts.provider === 'openai') return (body as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? '';
  return (body as { message?: { content?: string } }).message?.content ?? '';
}

/**
 * the text of a Gemini generateContent reply. A blocked prompt (`promptFeedback.blockReason`) or a candidate that
 * stopped without text (`finishReason` SAFETY, RECITATION ...) is a MorphError naming the reason, never an empty answer.
 * Parts marked `thought: true` are left out (NOT CONFIRMED as the exact rule in the docs read: a reply holding only
 * such parts fails clearly instead of being used).
 */
function geminiText(body: unknown): string {
  const b = body as { promptFeedback?: { blockReason?: string }; candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
  if (b.promptFeedback?.blockReason) throw new MorphError('ai-refusal', `gemini blocked the prompt (${b.promptFeedback.blockReason}).`);
  const candidate = b.candidates?.[0];
  if (!candidate) throw new MorphError('ai-response', 'gemini returned no candidate.');
  const parts = candidate.content?.parts ?? [];
  const text = parts.filter((p) => p.thought !== true && typeof p.text === 'string').map((p) => p.text ?? '').join('');
  if (!text) {
    const why = candidate.finishReason && candidate.finishReason !== 'STOP' ? ` (finishReason ${candidate.finishReason})` : parts.length ? ' (only thought parts)' : '';
    const refused = candidate.finishReason === 'SAFETY' || candidate.finishReason === 'PROHIBITED_CONTENT' || candidate.finishReason === 'BLOCKLIST';
    throw new MorphError(refused ? 'ai-refusal' : 'ai-response', `gemini returned no text${why}.`);
  }
  return text;
}

/**
 * the text of an OpenRouter chat completion. A 200 can still carry an `error` object, and a choice can end with
 * `finish_reason: "error"`: both are MorphErrors (redacted), never an empty answer.
 */
function openRouterText(body: unknown, key: string | undefined): string {
  const b = body as { error?: { code?: number; message?: string }; choices?: { finish_reason?: string; message?: { content?: string | null } }[] };
  if (b.error) throw new MorphError('ai-http', redact(`openrouter returned an error${b.error.code ? ` ${b.error.code}` : ''}: ${String(b.error.message ?? '').slice(0, 300)}`, [key, ...envSecrets()]));
  const choice = b.choices?.[0];
  if (!choice) throw new MorphError('ai-response', 'openrouter returned no choice.');
  if (choice.finish_reason === 'error') throw new MorphError('ai-response', 'openrouter: the model stopped with an error.');
  if (choice.finish_reason === 'content_filter' && !choice.message?.content) throw new MorphError('ai-refusal', 'openrouter: the reply was filtered.');
  return choice.message?.content ?? '';
}

/**
 * the text of an xAI chat completion (`choices[0].message.content`; `reasoning_content` is not the answer and is left
 * out). No choice, or a choice with no text (a reply cut at the token limit, `finish_reason: "length"`), is a MorphError
 * naming the reason, never an empty answer.
 */
function xaiText(body: unknown): string {
  const b = body as { choices?: { finish_reason?: string | null; message?: { content?: string | null } }[] };
  const choice = b.choices?.[0];
  if (!choice) throw new MorphError('ai-response', 'xai returned no choice.');
  const text = choice.message?.content ?? '';
  if (!text) throw new MorphError('ai-response', `xai returned no text${choice.finish_reason ? ` (finish_reason ${choice.finish_reason})` : ''}.`);
  return text;
}
