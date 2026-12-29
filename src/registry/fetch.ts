import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { MorphError } from '../utils/errors.js';
import { classifyAddress } from './ip.js';

/**
 * The registry fetcher's SSRF guard (v0.3 Milestone B). A registry item is fetched only over HTTPS, from a host name
 * whose every address is public: loopback, private, link-local (169.254.169.254 too), unique-local, unspecified,
 * multicast, reserved and documentation addresses are refused, for IPv4 and IPv6 and for IPv6 forms that carry an IPv4
 * address. The host name is resolved once, every answer is checked, and the request connects to the checked address
 * itself (the TLS name check still uses the host name), so a second DNS answer cannot swap it. A redirect is followed
 * only to another HTTPS URL, at most 3 times, and each hop goes through the same checks. The whole request has a
 * deadline, and the body is cut off as soon as it passes the size cap. Only the URL as written is requested: no
 * credentials, no cookie, no query parameter or header of the user's beyond Accept and User-Agent; a URL that holds a
 * user name or password is refused.
 */

export const MAX_REGISTRY_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const MAX_URL = 2048;

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface RegistryFetchOptions {
  /** the whole request, redirects included (default 15000 ms) */
  timeoutMs?: number;
  /** the largest body read (default and upper bound: 2 MB) */
  maxBytes?: number;
  signal?: AbortSignal;
  /**
   * TESTS ONLY, programmatic only (no CLI flag, no environment variable, never read from registry content or the MCP
   * server): also allow loopback addresses (127.0.0.0/8, ::1), and plain http to a loopback address, so a test can
   * serve items from a local server. Every other refused range stays refused.
   */
  allowLoopback?: boolean;
  /** TESTS ONLY: a stand-in for DNS resolution (default: the system resolver, every address). */
  resolve?: (host: string) => Promise<ResolvedAddress[]>;
}

export interface FetchedText {
  /** the URL the body came from, after redirects */
  url: string;
  text: string;
}

const systemResolve = async (host: string): Promise<ResolvedAddress[]> => dnsLookup(host, { all: true, verbatim: true });

/** Parses and checks a URL the way every hop is checked; returns it, or throws a MorphError naming why. */
export function checkRegistryUrl(raw: string, allowLoopback = false): URL {
  if (raw.length > MAX_URL) throw new MorphError('registry-url', `The URL is over ${MAX_URL} characters.`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MorphError('registry-url', `Not a URL: ${raw.slice(0, 200)}`);
  }
  if (url.protocol !== 'https:' && !(allowLoopback && url.protocol === 'http:')) throw new MorphError('registry-url', `Only https:// registry URLs are fetched, not ${url.protocol}//.`);
  if (url.username || url.password) throw new MorphError('registry-url', 'A registry URL may not hold a user name or password.');
  if (!url.hostname) throw new MorphError('registry-url', 'The URL has no host.');
  return url;
}

/** The address to connect to for `url`: every resolved address checked, the first one pinned. */
async function pinAddress(url: URL, options: RegistryFetchOptions, deadline: AbortSignal): Promise<ResolvedAddress> {
  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  const literal = isIP(host);
  const lookup = (): Promise<ResolvedAddress[]> =>
    (options.resolve ?? systemResolve)(host).catch((error: unknown) => {
      throw new MorphError('registry-dns', `${host} could not be resolved: ${error instanceof Error ? error.message : String(error)}`);
    });
  // the resolution is bound by the same deadline (and abort) as the request: a resolver that never answers ends there
  const answers = literal ? [{ address: host, family: literal }] : await untilDeadline(lookup(), deadline, options, url);
  if (!answers.length) throw new MorphError('registry-dns', `${host} has no address.`);
  for (const a of answers) {
    const kind = classifyAddress(a.address);
    if (kind.kind === 'blocked') throw new MorphError('registry-blocked', `Refused ${url.host}: it resolves to ${a.address}, ${kind.reason}.`);
    if (kind.kind === 'loopback' && !options.allowLoopback) throw new MorphError('registry-blocked', `Refused ${url.host}: it resolves to ${a.address}, a loopback address.`);
  }
  const pinned = answers[0];
  if (!pinned) throw new MorphError('registry-dns', `${host} has no address.`);
  // plain http is a test-only path to a loopback server
  if (url.protocol === 'http:' && classifyAddress(pinned.address).kind !== 'loopback') throw new MorphError('registry-url', 'Only https:// registry URLs are fetched.');
  return pinned;
}

interface Hop {
  status: number;
  location: string | null;
  text: string;
}

function oneRequest(url: URL, pinned: ResolvedAddress, maxBytes: number, deadline: AbortSignal): Promise<Hop> {
  return new Promise<Hop>((done, fail) => {
    const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
    const make = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = make({
      // the checked address itself: no second resolution at connect time
      host: pinned.address,
      family: pinned.family,
      port: url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      // TLS: SNI and the certificate check use the host name the user wrote (an IP literal has no SNI)
      ...(url.protocol === 'https:' && !isIP(host) ? { servername: host } : {}),
      headers: { host: url.host, accept: 'application/json', 'user-agent': 'antheo-morph' },
      agent: false,
      signal: deadline,
    });
    req.on('error', (error: Error) => fail(deadline.aborted ? new MorphError('registry-timeout', `${url.host} did not answer in time.`) : new MorphError('registry-network', `${url.host}: ${error.message}`)));
    req.on('response', (res: IncomingMessage) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        // its body is nothing we asked for: read to its end, a server that never ends it would keep sending
        res.destroy();
        const location = res.headers.location;
        done({ status, location: typeof location === 'string' ? location : null, text: '' });
        return;
      }
      const declared = Number(res.headers['content-length'] ?? '0');
      if (declared > maxBytes) {
        res.destroy();
        fail(new MorphError('registry-too-large', `${url.host} sent ${declared} bytes; the limit is ${maxBytes}.`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          res.destroy();
          req.destroy();
          fail(new MorphError('registry-too-large', `The registry item from ${url.host} is over ${maxBytes} bytes.`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', (error: Error) => fail(new MorphError('registry-network', `${url.host}: ${error.message}`)));
      res.on('end', () => {
        if (size > maxBytes) return;
        let text: string;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        } catch {
          fail(new MorphError('registry-json', `The registry item from ${url.host} is not UTF-8 text.`));
          return;
        }
        done({ status, location: null, text });
      });
    });
    req.end();
  });
}

/** The error for a deadline that passed: an abort of the caller's, or the timeout. */
function stopped(options: RegistryFetchOptions, url: URL): MorphError {
  return options.signal?.aborted ? new MorphError('aborted', 'The fetch was stopped.') : new MorphError('registry-timeout', `${url.host} did not answer in time.`);
}

/** `work`, or the deadline's error as soon as the deadline passes (or the caller aborts). */
function untilDeadline<T>(work: Promise<T>, deadline: AbortSignal, options: RegistryFetchOptions, url: URL): Promise<T> {
  if (deadline.aborted) return Promise.reject(stopped(options, url));
  return new Promise<T>((done, fail) => {
    const onAbort = (): void => fail(stopped(options, url));
    deadline.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        deadline.removeEventListener('abort', onAbort);
        done(value);
      },
      (error: unknown) => {
        deadline.removeEventListener('abort', onAbort);
        fail(error);
      },
    );
  });
}

/** Fetches a registry item's JSON text through the SSRF guard. */
export async function fetchRegistryText(raw: string, options: RegistryFetchOptions = {}): Promise<FetchedText> {
  const maxBytes = Math.max(1, Math.min(options.maxBytes ?? MAX_REGISTRY_BYTES, MAX_REGISTRY_BYTES));
  // a timer of our own (AbortSignal.timeout's does not keep the process alive while only a DNS lookup is pending)
  const clock = new AbortController();
  const timer = setTimeout(() => clock.abort(new MorphError('registry-timeout', 'deadline')), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const deadline = options.signal ? AbortSignal.any([clock.signal, options.signal]) : clock.signal;
  try {
    return await fetchWithin(raw, options, maxBytes, deadline);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithin(raw: string, options: RegistryFetchOptions, maxBytes: number, deadline: AbortSignal): Promise<FetchedText> {
  let url = checkRegistryUrl(raw, options.allowLoopback === true);
  for (let hop = 0; ; hop++) {
    if (deadline.aborted) throw stopped(options, url);
    const pinned = await pinAddress(url, options, deadline);
    const r = await oneRequest(url, pinned, maxBytes, deadline).catch((error: unknown) => {
      throw options.signal?.aborted ? new MorphError('aborted', 'The fetch was stopped.') : error;
    });
    if (r.status >= 300 && r.status < 400) {
      if (!r.location) throw new MorphError('registry-http', `${url.host} answered ${r.status} with no Location.`);
      if (hop >= MAX_REDIRECTS) throw new MorphError('registry-http', `More than ${MAX_REDIRECTS} redirects from ${raw.slice(0, 200)}.`);
      // every hop is checked again from the start: scheme, credentials, host, every address
      url = checkRegistryUrl(new URL(r.location, url).href, options.allowLoopback === true);
      continue;
    }
    if (r.status < 200 || r.status >= 300) throw new MorphError('registry-http', `${url.host} answered ${r.status} for ${url.pathname.slice(0, 200)}.`);
    return { url: url.href, text: r.text };
  }
}
