import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { classifyAddress } from '../../src/registry/ip.js';
import { checkRegistryUrl, fetchRegistryText, type ResolvedAddress } from '../../src/registry/fetch.js';
import { loadRegistryItems } from '../../src/registry/load.js';
import { MorphError } from '../../src/utils/errors.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { json, startRegistry } from '../registry-server.js';

// The registry fetcher's SSRF guard (v0.3 Milestone B, src/registry/fetch.ts and ip.ts). Nothing here reaches an outside
// host: refused addresses are refused before any connection, and the one server is a local one on 127.0.0.1, reached
// only through the programmatic, test-only allowLoopback option.

const rejects = async (p: Promise<unknown>, code: string, pattern?: RegExp): Promise<MorphError> => {
  let caught: unknown = null;
  try {
    await p;
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof MorphError, `expected MorphError ${code}, got ${String(caught)}`);
  assert.equal(caught.code, code, caught.message);
  if (pattern) assert.match(caught.message, pattern);
  return caught;
};

test('address classes: every refused IPv4 and IPv6 range, and the IPv6 forms that carry an IPv4 address', () => {
  const blocked = [
    '0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '100.64.0.1', '169.254.169.254', '169.254.0.1', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1',
    '192.168.1.1', '198.18.0.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '::', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '::ffff:0.0.0.0', '::10.0.0.1', '64:ff9b::a00:1', '64:ff9b::169.254.169.254', '64:ff9b:1::1', '2002:a00:1::1', '2002:a9fe:a9fe::',
    'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'fec0::1', 'ff02::1', 'ff05::2', '2001:db8::1', '2001::1', '100::1', '2001:10::1', '3fff::1', '3fff:0fff:ffff::1', '[fd00::1]', '::2', '4000::1', 'fe80::1%eth0',
    'not-an-ip', '1.2.3', '256.1.1.1',
  ];
  for (const a of blocked) assert.equal(classifyAddress(a).kind, 'blocked', a);
  for (const a of ['127.0.0.1', '127.1.2.3', '::1', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:0:0:1', '64:ff9b::7f00:1', '2002:7f00:1::1']) assert.equal(classifyAddress(a).kind, 'loopback', a);
  for (const a of ['8.8.8.8', '1.1.1.1', '151.101.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450::1', '3fff:1000::1', '3ff0::1', '::ffff:8.8.8.8', '64:ff9b::808:808']) assert.equal(classifyAddress(a).kind, 'public', a);
});

test('URLs: https only; no user name or password; literal IPs in every spelling are refused before any connection', async () => {
  for (const bad of ['http://example.com/x.json', 'ftp://example.com/x.json', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url']) await rejects(fetchRegistryText(bad), 'registry-url');
  await rejects(fetchRegistryText('https://user:secret@example.com/x.json'), 'registry-url', /user name or password/);
  await rejects(fetchRegistryText('https://token@example.com/x.json'), 'registry-url', /user name or password/);
  const literals: [string, RegExp][] = [
    ['https://127.0.0.1/x.json', /loopback/],
    ['https://2130706433/x.json', /loopback/],
    ['https://0x7f.0.0.1/x.json', /loopback/],
    ['https://0177.0.0.1/x.json', /loopback/],
    ['https://[::1]/x.json', /loopback/],
    ['https://[::ffff:127.0.0.1]/x.json', /loopback/],
    ['https://169.254.169.254/latest/meta-data', /link-local/],
    ['https://[::ffff:169.254.169.254]/latest', /IPv4-mapped IPv6 of 169\.254\.169\.254/],
    ['https://[64:ff9b::a9fe:a9fe]/x', /NAT64/],
    ['https://10.0.0.1/x.json', /private/],
    ['https://192.168.0.10/x.json', /private/],
    ['https://172.20.1.1/x.json', /private/],
    ['https://[fd00::1]/x.json', /unique-local/],
    ['https://[fe80::1]/x.json', /link-local/],
    ['https://0.0.0.0/x.json', /unspecified/],
    ['https://[::]/x.json', /unspecified/],
    ['https://224.0.0.251/x.json', /multicast/],
    ['https://[ff02::fb]/x.json', /multicast/],
  ];
  for (const [url, why] of literals) await rejects(fetchRegistryText(url, { timeoutMs: 2000 }), 'registry-blocked', why);
  // the switch for tests opens loopback only: private and link-local stay refused
  await rejects(fetchRegistryText('https://169.254.169.254/x', { allowLoopback: true }), 'registry-blocked');
  await rejects(fetchRegistryText('http://10.0.0.1/x', { allowLoopback: true }), 'registry-blocked');
  assert.throws(() => checkRegistryUrl('http://127.0.0.1/x.json'), /Only https/);
});

test('host names: every DNS answer is checked; a name that resolves to a refused address is refused', async () => {
  const resolveTo = (...answers: ResolvedAddress[]) => async () => answers;
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: resolveTo({ address: '10.1.2.3', family: 4 }) }), 'registry-blocked', /resolves to 10\.1\.2\.3, private/);
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: resolveTo({ address: '169.254.169.254', family: 4 }) }), 'registry-blocked', /169\.254\.169\.254/);
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: resolveTo({ address: '::ffff:192.168.0.1', family: 6 }) }), 'registry-blocked', /IPv4-mapped/);
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: resolveTo({ address: 'fd00::5', family: 6 }) }), 'registry-blocked', /unique-local/);
  // one public answer among refused ones does not get through: every answer must be public
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: resolveTo({ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }) }), 'registry-blocked', /loopback/);
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: async () => [] }), 'registry-dns');
  // the system resolver: localhost is loopback
  await rejects(fetchRegistryText('https://localhost/x.json'), 'registry-blocked', /loopback/);
});

test('pinning: the name is resolved once and the request goes to the checked address, with the name only in Host', { timeout: 60_000 }, async () => {
  const server = await startRegistry({ '/r/a.json?style=x': json(() => ({ name: 'a', type: 'registry:ui' })) });
  try {
    let calls = 0;
    // a resolver whose second answer would be a refused address: only the first, checked answer is ever used
    const resolve = async (): Promise<ResolvedAddress[]> => {
      calls++;
      return calls === 1 ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '10.0.0.1', family: 4 }];
    };
    const r = await fetchRegistryText(`http://registry.test:${server.port}/r/a.json?style=x`, { allowLoopback: true, resolve });
    assert.equal(calls, 1, 'resolved once');
    assert.match(r.text, /"name":"a"/);
    const seen = server.seen[0];
    assert.ok(seen);
    assert.equal(seen.url, '/r/a.json?style=x', 'the path and query exactly as written');
    assert.equal(seen.headers['host'], `registry.test:${server.port}`);
    assert.deepEqual(Object.keys(seen.headers).sort(), ['accept', 'connection', 'host', 'user-agent']);
  } finally {
    await server.close();
  }
});

test('redirects: each hop is checked again; a hop to a refused address or to http is refused; at most 3', { timeout: 60_000 }, async () => {
  const redirect = (to: (base: string) => string) => (res: import('node:http').ServerResponse, base: string): void => {
    res.writeHead(302, { location: to(base) });
    res.end();
  };
  const server = await startRegistry({
    '/to-metadata': redirect(() => 'https://169.254.169.254/latest/meta-data/'),
    '/to-private': redirect(() => 'https://10.0.0.1/x.json'),
    '/to-mapped': redirect(() => 'https://[::ffff:192.168.1.1]/x.json'),
    '/to-http': redirect(() => 'http://example.com/x.json'),
    '/to-creds': redirect(() => 'https://u:p@example.com/x.json'),
    '/to-file': redirect(() => 'file:///etc/passwd'),
    '/loop': redirect((base) => `${base}/loop`),
    '/to-ok': redirect(() => '/ok.json'),
    '/ok.json': json(() => ({ name: 'ok', type: 'registry:ui' })),
  });
  try {
    const opts = { allowLoopback: true };
    await rejects(fetchRegistryText(`${server.base}/to-metadata`, opts), 'registry-blocked', /169\.254\.169\.254/);
    await rejects(fetchRegistryText(`${server.base}/to-private`, opts), 'registry-blocked', /private/);
    await rejects(fetchRegistryText(`${server.base}/to-mapped`, opts), 'registry-blocked', /IPv4-mapped/);
    await rejects(fetchRegistryText(`${server.base}/to-creds`, opts), 'registry-url', /user name or password/);
    await rejects(fetchRegistryText(`${server.base}/to-file`, opts), 'registry-url');
    await rejects(fetchRegistryText(`${server.base}/loop`, opts), 'registry-http', /More than 3 redirects/);
    assert.equal(server.seen.filter((s) => s.url === '/loop').length, 4);
    // plain http to a public host is refused even with the test switch (it opens http to loopback only)
    await rejects(fetchRegistryText(`${server.base}/to-http`, { ...opts, resolve: async () => [{ address: '93.184.216.34', family: 4 }] }), 'registry-url', /Only https/);
    const ok = await fetchRegistryText(`${server.base}/to-ok`, opts);
    assert.equal(ok.url, `${server.base}/ok.json`);
  } finally {
    await server.close();
  }
});

test('DNS: a resolver that never answers ends at the deadline with the timeout error, and an abort ends it at once', { timeout: 30_000 }, async () => {
  const never = (): Promise<ResolvedAddress[]> => new Promise<ResolvedAddress[]>(() => undefined);
  let started = Date.now();
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: never, timeoutMs: 600 }), 'registry-timeout', /did not answer in time/);
  const took = Date.now() - started;
  assert.ok(took >= 500 && took < 3000, `ended at the deadline (${took} ms)`);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 100);
  started = Date.now();
  await rejects(fetchRegistryText('https://registry.example/x.json', { resolve: never, signal: ac.signal }), 'aborted', /stopped/);
  assert.ok(Date.now() - started < 2000, 'ended by the abort, not by the 15 s deadline');
});

test('limits: a body over 2 MB is cut off while it is read; a server that does not answer meets the deadline', { timeout: 60_000 }, async () => {
  const server = await startRegistry({
    '/huge': (res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      const chunk = 'x'.repeat(64 * 1024);
      let sent = 0;
      const pump = (): void => {
        while (sent < 4 * 1024 * 1024) {
          sent += chunk.length;
          if (!res.write(chunk)) return void res.once('drain', pump);
        }
        res.end();
      };
      pump();
    },
    '/silent': () => undefined,
  });
  try {
    const started = Date.now();
    await rejects(fetchRegistryText(`${server.base}/huge`, { allowLoopback: true }), 'registry-too-large', /over 2097152 bytes/);
    await rejects(fetchRegistryText(`${server.base}/huge`, { allowLoopback: true, maxBytes: 1000 }), 'registry-too-large', /over 1000 bytes/);
    await rejects(fetchRegistryText(`${server.base}/silent`, { allowLoopback: true, timeoutMs: 800 }), 'registry-timeout', /did not answer in time/);
    assert.ok(Date.now() - started < 20_000);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 200);
    await rejects(fetchRegistryText(`${server.base}/silent`, { allowLoopback: true, signal: ac.signal }), 'aborted', /stopped/);
  } finally {
    await server.close();
  }
});

test('registry content cannot make morph read a local file or fetch another scheme; the root on loopback is refused by default', { timeout: 60_000 }, async () => {
  const server = await startRegistry({
    '/root.json': json(() => ({ name: 'root', type: 'registry:ui', registryDependencies: ['../../../../etc/passwd.json', './sibling.json', 'secrets.json'], files: [] })),
    '/scheme.json': json(() => ({ name: 'scheme', type: 'registry:ui', registryDependencies: ['file:///etc/passwd'], files: [] })),
  });
  try {
    // with the switch off (the CLI's only setting) a loopback root is refused, over http and over https
    await rejects(loadRegistryItems(`${server.base}/root.json`), 'registry-url', /Only https/);
    await rejects(loadRegistryItems(`${server.base.replace('http:', 'https:')}/root.json`), 'registry-blocked', /loopback/);
    // with it on (tests only), local paths named by a fetched item are never read
    const r = await loadRegistryItems(`${server.base}/root.json`, { allowLoopback: true });
    assert.equal(r.items.length, 1);
    assert.equal(r.skipped.length, 3);
    for (const s of r.skipped) assert.match(s, /a local path named by an item fetched from a URL is not read/);
    assert.equal(server.seen.length, 1);
    await rejects(loadRegistryItems(`${server.base}/scheme.json`, { allowLoopback: true }), 'registry-url', /Only https/);
  } finally {
    await server.close();
  }
});

test('the test-only switches are not reachable: no CLI flag, no environment variable, not in the MCP server', () => {
  const src = join(PACKAGE_ROOT, 'src');
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.ts')) files.push(full);
    }
  };
  walk(src);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    const rel = f.slice(src.length + 1).split('\\').join('/');
    if (rel.startsWith('registry/')) {
      assert.doesNotMatch(text, /process\.env/, `${rel} reads the environment`);
      continue;
    }
    for (const word of ['allowLoopback', 'builtinUrl', 'onTempDir']) assert.equal(text.includes(word), false, `${rel} mentions ${word}`);
  }
});
